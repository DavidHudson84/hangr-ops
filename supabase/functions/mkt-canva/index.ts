// mkt-canva: Canva Connect autofill for Hangr Marketing hero designs (step 5, 11 Dec 2026; migration 0098).
// Hangr's own Canva account (Pro or Teams) holds brand templates with data fields. Workroom > Canva:
//   {mode:'status'}                      -> is the integration set up and connected
//   {mode:'connect'}                     -> platform owner: returns Canva's sign-in URL (OAuth + PKCE)
//   GET ?state=..&code=..                -> Canva sends the browser back here; tokens saved in Vault, back to the Workroom
//   {mode:'disconnect'}                  -> platform owner: forget the tokens
//   {mode:'sync'} (login, or {key: HANGR_WORKER_KEY}) -> pull brand templates with data fields and their fields into mkt_canva_templates
//   {mode:'add', template_id, title} (owner or worker key) -> add a template Canva's list hasn't caught up with
//   {mode:'fill', job_id} (login, or worker key) -> fill a template (mkt_canva_jobs row made by the screen), export PNGs to
//                                           marketing/<org>/canva/<job>/ and, if linked, put the picture on the social post
// Logins: Workroom staff (app.is_marketer); connect/disconnect platform owner only. Deployed with verify_jwt off because
// Canva's redirect carries no login; every POST checks the caller's token itself. Client id/secret and tokens: Vault only.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });

const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const API = "https://api.canva.com/rest/v1";
const REDIRECT = `${URL_}/functions/v1/mkt-canva`;
const APP = "https://ops.hangr.au/#/work/canva";
const SCOPES = "brandtemplate:meta:read brandtemplate:content:read design:meta:read design:content:read design:content:write asset:read asset:write profile:read";

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const rand = (n = 48) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function secrets() {
  const { data, error } = await admin.rpc("mkt_canva_secrets");
  if (error) throw new Error(error.message);
  return (data ?? {}) as { client?: { id: string; secret: string }; tokens?: { access_token: string; refresh_token: string; expires_at: number } };
}

async function tokenCall(form: Record<string, string>) {
  const { client } = await secrets();
  if (!client?.id) throw new Error("The Canva integration isn't set up yet (client ID and secret).");
  const r = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Basic " + btoa(`${client.id}:${client.secret}`) },
    body: new URLSearchParams(form),
  });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.access_token) throw new Error(`Canva sign-in failed: ${t.error_description ?? t.message ?? r.status}`);
  const tokens = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + (Number(t.expires_in ?? 3600) - 120) * 1000 };
  const { error } = await admin.rpc("mkt_canva_save_tokens", { p_tokens: tokens });
  if (error) throw new Error(error.message);
  return tokens;
}

// refresh tokens are single use: one refresh at a time per instance, and the new pair is saved straight away
let refreshing: Promise<string> | null = null;
async function accessToken(): Promise<string> {
  const { tokens } = await secrets();
  if (!tokens?.refresh_token) throw new Error("Canva isn't connected. The platform owner connects it on Workroom > Canva.");
  if (tokens.expires_at > Date.now()) return tokens.access_token;
  refreshing ??= tokenCall({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }).then((t) => t.access_token).finally(() => (refreshing = null));
  return refreshing;
}

async function canva(path: string, init: RequestInit = {}, retry = true): Promise<any> {
  const tok = await accessToken();
  const r = await fetch(path.startsWith("http") ? path : API + path, {
    ...init, headers: { authorization: `Bearer ${tok}`, ...(init.body && typeof init.body === "string" ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  if (r.status === 401 && retry) {           // token expired early: force a refresh once
    const { tokens } = await secrets();
    if (tokens) await admin.rpc("mkt_canva_save_tokens", { p_tokens: { ...tokens, expires_at: 0 } });
    return canva(path, init, false);
  }
  if (r.status === 429) { await sleep(4000); return canva(path, init, retry); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Canva ${r.status}: ${body.message ?? body.code ?? "error"}`);
  return body;
}

async function poll(path: string, done: (j: any) => boolean, tries = 40): Promise<any> {
  for (let i = 0; i < tries; i++) {
    const { job } = await canva(path);
    if (job?.status === "failed") throw new Error(`Canva job failed: ${job.error?.message ?? job.error?.code ?? "unknown"}`);
    if (done(job)) return job;
    await sleep(i < 5 ? 1500 : 3000);
  }
  throw new Error("Canva took too long; try again.");
}

async function fill(jobId: string) {
  const set = (patch: Record<string, unknown>) =>
    admin.from("mkt_canva_jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", jobId);
  try {
    const { data: job } = await admin.from("mkt_canva_jobs").select("*").eq("id", jobId).single();
    const { data: tpl } = await admin.from("mkt_canva_templates").select("*").eq("id", job.template_id).single();
    await set({ status: "filling", error: null });
    const data: Record<string, unknown> = {};
    for (const [field, def] of Object.entries((tpl.dataset ?? {}) as Record<string, { type: string }>)) {
      const v = (job.fields ?? {})[field];
      if (v == null || v === "") continue;
      if (def.type === "text") data[field] = { type: "text", text: String(v) };
      else if (def.type === "image" && typeof v === "object" && v.path) {
        const { data: blob, error } = await admin.storage.from("marketing").download(v.path);
        if (error || !blob) throw new Error(`Couldn't read the photo for ${field}`);
        const up = await canva("/asset-uploads", {
          method: "POST", body: await blob.arrayBuffer(),
          headers: { "content-type": "application/octet-stream", "Asset-Upload-Metadata": JSON.stringify({ name_base64: btoa(String(v.path).split("/").pop()!.slice(0, 50)) }) },
        });
        const done = await poll(`/asset-uploads/${up.job.id}`, (j) => j?.status === "success");
        data[field] = { type: "image", asset_id: done.asset.id };
      }
    }
    const af = await canva("/autofills", { method: "POST", body: JSON.stringify({ brand_template_id: tpl.id, title: (job.title || tpl.title || "Hangr design").slice(0, 255), data }) });
    const aj = await poll(`/autofills/${af.job.id}`, (j) => j?.status === "success");
    const design = aj.result?.design ?? {};
    await set({ status: "exporting", canva_design_id: design.id, edit_url: design.urls?.edit_url ?? design.url ?? null, view_url: design.urls?.view_url ?? null });
    const ex = await canva("/exports", { method: "POST", body: JSON.stringify({ design_id: design.id, format: { type: "png" } }) });
    const ej = await poll(`/exports/${ex.job.id}`, (j) => j?.status === "success");
    const files: { path: string; name: string; type: string }[] = [];
    for (const [i, u] of (ej.urls ?? []).entries()) {
      const r = await fetch(u);
      if (!r.ok) throw new Error("Couldn't download the export from Canva");
      const name = `page-${i + 1}.png`, path = `${job.org_id}/canva/${job.id}/${name}`;
      const { error } = await admin.storage.from("marketing").upload(path, await r.arrayBuffer(), { contentType: "image/png", upsert: true });
      if (error) throw new Error(error.message);
      files.push({ path, name, type: "image/png" });
    }
    await set({ status: "done", files });
    if (job.post_id && files.length) {
      const { data: post } = await admin.from("mkt_social_posts").select("status").eq("id", job.post_id).maybeSingle();
      if (post && ["draft", "changes"].includes(post.status))
        await admin.from("mkt_social_posts").update({ media: files.map(({ path, name }) => ({ path, name })), updated_at: new Date().toISOString() }).eq("id", job.post_id);
    }
  } catch (e) {
    await set({ status: "failed", error: String((e as Error).message ?? e).slice(0, 500) });
  }
}

async function syncTemplates() {
  const seen: string[] = [];
  let cont: string | undefined;
  do {
    const q = new URLSearchParams({ dataset: "non_empty", limit: "100" });
    if (cont) q.set("continuation", cont);
    const page = await canva(`/brand-templates?${q}`);
    for (const t of page.items ?? []) {
      const ds = await canva(`/brand-templates/${t.id}/dataset`);
      await admin.from("mkt_canva_templates").upsert({ id: t.id, title: t.title, thumbnail: t.thumbnail?.url ?? null,
        view_url: t.view_url ?? null, dataset: ds.dataset ?? {}, active: true, synced_at: new Date().toISOString() });
      seen.push(t.id);
    }
    cont = page.continuation;
  } while (cont);
  // Canva's list lags behind newly published templates, so a template missing from it is checked
  // directly: refreshed if Canva still has it, hidden only when Canva says it is gone.
  const { data: known } = await admin.from("mkt_canva_templates").select("id").eq("active", true);
  for (const { id } of known ?? []) {
    if (seen.includes(id)) continue;
    try {
      const ds = await canva(`/brand-templates/${id}/dataset`);
      if (Object.keys(ds.dataset ?? {}).length) {
        await admin.from("mkt_canva_templates").update({ dataset: ds.dataset, synced_at: new Date().toISOString() }).eq("id", id);
        seen.push(id);
        continue;
      }
    } catch (e) {
      if (!/Canva (403|404)/.test(String((e as Error).message))) { seen.push(id); continue; }   // unsure: leave it alone
    }
    await admin.from("mkt_canva_templates").update({ active: false }).eq("id", id);
  }
  return { templates: seen.length };
}

// add one template by id (platform owner or worker key), for templates Canva's list hasn't caught up with
async function addTemplate(id: string, title?: string) {
  const ds = await canva(`/brand-templates/${encodeURIComponent(id)}/dataset`);
  if (!Object.keys(ds.dataset ?? {}).length) throw new Error("That template has no data fields.");
  await admin.from("mkt_canva_templates").upsert({ id, title: title || id, dataset: ds.dataset, active: true,
    view_url: `https://www.canva.com/brand/brand-templates/${id}`, synced_at: new Date().toISOString() });
  return { added: id };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);

  // Canva's redirect back after sign-in
  if (req.method === "GET") {
    const back = (msg: string) => Response.redirect(`${APP}/!${encodeURIComponent(msg)}`, 302);
    const state = url.searchParams.get("state") ?? "", code = url.searchParams.get("code");
    if (!state) return back("missing");
    const { data: st } = await admin.from("mkt_canva_oauth").select("*").eq("state", state).maybeSingle();
    await admin.from("mkt_canva_oauth").delete().or(`state.eq.${state},created_at.lt.${new Date(Date.now() - 3600e3).toISOString()}`);
    if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60e3) return back("expired");
    if (!code) return back(url.searchParams.get("error") ?? "cancelled");
    try {
      await tokenCall({ grant_type: "authorization_code", code, code_verifier: st.verifier, redirect_uri: REDIRECT });
      return back("connected");
    } catch (e) { return back(String((e as Error).message).slice(0, 120)); }
  }

  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let p: any;
  try { p = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }
  // Hangr's worker key (hangr-workers Actions / AIOS) may refresh the template library, add one by id, or run a fill, nothing else
  if (p?.key) {
    const { data: ok } = await admin.rpc("mkt_worker_check", { p_key: String(p.key) });
    if (ok !== true || !["sync", "fill", "add"].includes(p.mode)) return json({ error: "worker key not valid" }, 401);
    try {
      if (p.mode === "sync") return json(await syncTemplates());
      if (p.mode === "add") return json(await addTemplate(String(p.template_id ?? ""), p.title));
      await fill(String(p.job_id ?? ""));   // waits; returns the finished job
      const { data: job } = await admin.from("mkt_canva_jobs").select("id,status,error,files,edit_url").eq("id", String(p.job_id ?? "")).maybeSingle();
      return json(job ?? { error: "no such job" });
    } catch (e) { return json({ error: String((e as Error).message ?? e) }, 500); }
  }
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
  const sb = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: ud } = await sb.auth.getUser();
  if (!ud?.user) return json({ error: "Sign in first." }, 401);
  const { data: status, error: sErr } = await sb.rpc("mkt_canva_status");
  if (sErr || !status) return json({ error: "Not allowed." }, 403);   // null for anyone who isn't Workroom staff

  try {
    switch (p.mode) {
      case "status": return json(status);
      case "connect": {
        if (!status.owner) return json({ error: "Only the platform owner connects Canva." }, 403);
        if (!status.client) return json({ error: "Add the Canva client ID and secret first." }, 400);
        const { client } = await secrets();
        const verifier = rand(48), state = rand(24);
        const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
        const { error } = await admin.from("mkt_canva_oauth").insert({ state, verifier, user_id: ud.user.id });
        if (error) throw new Error(error.message);
        const q = new URLSearchParams({ response_type: "code", client_id: client!.id, redirect_uri: REDIRECT, scope: SCOPES,
          code_challenge: challenge, code_challenge_method: "S256", state });
        return json({ url: `https://www.canva.com/api/oauth/authorize?${q}` });
      }
      case "disconnect": {
        if (!status.owner) return json({ error: "Only the platform owner can do this." }, 403);
        const { tokens, client } = await secrets();
        if (tokens?.refresh_token && client) await fetch(`${API}/oauth/revoke`, { method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Basic " + btoa(`${client.id}:${client.secret}`) },
          body: new URLSearchParams({ token: tokens.refresh_token }) }).catch(() => null);
        await admin.rpc("mkt_canva_save_tokens", { p_tokens: null });
        return json({ ok: true });
      }
      case "sync": return json(await syncTemplates());
      case "add": {
        if (!status.owner) return json({ error: "Only the platform owner can do this." }, 403);
        return json(await addTemplate(String(p.template_id ?? ""), p.title));
      }
      case "fill": {
        // the caller must be able to see the job under their own login (Workroom staff for that client)
        const { data: job } = await sb.from("mkt_canva_jobs").select("id,status").eq("id", String(p.job_id ?? "")).maybeSingle();
        if (!job) return json({ error: "Not allowed." }, 403);
        if (["filling", "exporting"].includes(job.status)) return json({ error: "Already running." }, 409);
        await accessToken();   // fail fast if Canva isn't connected
        await admin.from("mkt_canva_jobs").update({ status: "filling", error: null }).eq("id", job.id);
        EdgeRuntime.waitUntil(fill(job.id));
        return json({ started: true });
      }
      default: return json({ error: "unknown mode" }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
