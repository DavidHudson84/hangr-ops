// weddingday: the server side of Hangr WeddingDay (16 Dec 2026; migration 0110). Deployed with verify_jwt OFF:
// counter staff arrive with a SameDay PIN session, not a Supabase login, so every mode checks the caller itself
// through the public.wd_* functions (run as the caller, with their login or PIN token).
//   {mode:'upload', gown, kind, caption, data, token?} -> store a photo or signature (base64 JPEG/PNG) in the private bucket
//   {mode:'urls', gown, token?}                         -> one-hour signed links for a gown's photos
//   {mode:'public', code}                               -> the customer's own page (no login; the private code is the key)
//   {mode:'send', gown|booking, key, token?}            -> queue the text (Hangr SMS queue) and send the email (Resend)
import { createClient } from "jsr:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const svc = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "weddingday";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "content-type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function asCaller(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  // a PIN session sends the publishable key as its bearer; only pass a real login token through
  const headers: Record<string, string> = auth.split(".").length === 3 ? { Authorization: auth } : {};
  return createClient(URL_, ANON, { global: { headers }, auth: { persistSession: false } });
}

async function sign(paths: string[]) {
  if (!paths.length) return {};
  const { data } = await svc.storage.from(BUCKET).createSignedUrls(paths, 3600);
  const out: Record<string, string> = {};
  for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
  return out;
}

function emailHtml(e: { body: string; from_name: string; link?: string; phone?: string }) {
  const paras = esc(e.body).split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.55">${p.replace(/\n/g, "<br>")}</p>`).join("");
  const btn = e.link ? `<p style="margin:22px 0"><a href="${esc(e.link)}" style="background:#B0894F;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600;display:inline-block">See your gown</a></p>` : "";
  return `<!doctype html><html><body style="margin:0;background:#F4F0E7;font-family:Georgia,'Times New Roman',serif;color:#16202E">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#F4F0E7"><tr><td align="center" style="padding:24px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FAF8F2;border-radius:10px;overflow:hidden">
<tr><td style="background:#16202E;color:#F4F0E7;padding:18px 24px;font-size:20px">${esc(e.from_name)}<span style="color:#B0894F">.</span></td></tr>
<tr><td style="padding:24px;font-family:Helvetica,Arial,sans-serif;font-size:15px">${paras}${btn}</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e6dfcf;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#4B4E58">${esc(e.from_name)}${e.phone ? ` · ${esc(e.phone)}` : ""}<br>You're getting this because your gown is with us.</td></tr>
</table></td></tr></table></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: any;
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  try {
    if (b.mode === "public") {
      if (!/^[0-9a-f]{18}$/.test(String(b.code ?? ""))) return json({ error: "That link isn't right." }, 404);
      const { data, error } = await svc.rpc("wd_public", { p_code: b.code });
      if (error) throw error;
      if (!data) return json({ error: "We couldn't find that gown. Check the link in your text or email." }, 404);
      const urls = await sign((data.photos ?? []).map((p: any) => p.path));
      data.photos = (data.photos ?? []).map((p: any) => ({ kind: p.kind, caption: p.caption, url: urls[p.path] })).filter((p: any) => p.url);
      return json(data);
    }

    const sb = asCaller(req);
    const token = b.token || null;

    if (b.mode === "urls") {
      const { data, error } = await sb.rpc("wd_photo_paths", { p_gown: b.gown, p_token: token });
      if (error) throw error;
      return json({ urls: await sign(data ?? []) });
    }

    if (b.mode === "upload") {
      const m = String(b.data ?? "").match(/^data:image\/(jpeg|png);base64,(.+)$/);
      if (!m) return json({ error: "Not a photo." }, 400);
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > 4_000_000) return json({ error: "That photo is too big." }, 400);
      const { data: slot, error } = await sb.rpc("wd_photo_add", { p_gown: b.gown, p_kind: b.kind, p_caption: b.caption ?? null, p_token: token });
      if (error) throw error;
      const up = await svc.storage.from(BUCKET).upload(slot.path, bytes, { contentType: `image/${m[1]}`, upsert: false });
      if (up.error) { await sb.rpc("wd_photo_remove", { p_photo: slot.id, p_token: token }); throw up.error; }
      return json({ id: slot.id, path: slot.path, url: (await sign([slot.path]))[slot.path] });
    }

    if (b.mode === "send") {
      const { data, error } = await sb.rpc("wd_message_prepare", { p_gown: b.gown ?? null, p_key: b.key, p_booking: b.booking ?? null, p_token: token });
      if (error) throw error;
      const out: Record<string, unknown> = { sms: data.sms ?? null, email: null };
      if (data.email) {
        const e = data.email;
        const { data: key } = await svc.rpc("report_settings_service");
        const { data: es } = await svc.from("email_settings").select("from_local").limit(1).maybeSingle();
        try {
          if (!key?.resend_key) throw new Error("No Resend key");
          const msg: Record<string, unknown> = {
            from: `${String(e.from_name).replace(/[<>"]/g, "")} <${es?.from_local || "news"}@hangr.au>`, to: [e.to], subject: e.subject,
            html: emailHtml(e), text: e.body + (e.link ? `\n\nSee your gown: ${e.link}` : ""), tags: [{ name: "kind", value: "weddingday" }],
          };
          if (e.reply_to) msg.reply_to = e.reply_to;
          const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key.resend_key}`, "Content-Type": "application/json" }, body: JSON.stringify(msg) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(`${r.status}: ${j.message ?? "Resend error"}`);
          await svc.rpc("wd_message_done", { p_id: e.message_id, p_ok: true, p_provider: j.id ?? null, p_error: null });
          out.email = e.to;
        } catch (er) {
          await svc.rpc("wd_message_done", { p_id: e.message_id, p_ok: false, p_provider: null, p_error: String((er as Error).message) });
          out.email_error = String((er as Error).message);
        }
      }
      return json(out);
    }
    return json({ error: "Unknown mode" }, 400);
  } catch (e) {
    return json({ error: (e as { message?: string }).message ?? String(e) }, 400);
  }
});
