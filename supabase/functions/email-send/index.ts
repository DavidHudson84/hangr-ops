// email-send: customer email for Hangr Marketing (step 6, 11 Dec 2026; migration 0102). Deployed with verify_jwt OFF;
// each way in checks itself:
//   POST with x-hangr-cron (pg_cron hangr-email-send, every 5 min) -> send queued email_sends through Resend's batch API
//   POST with svix-* headers (Resend webhook)                      -> delivered/opened/clicked/bounced/complained onto the send
//   GET|POST ?u=<token>                                            -> one-click unsubscribe (List-Unsubscribe-Post); GET goes on
//                                                                     to the ops.hangr.au/u/ page
//   POST {mode:'preview', org, campaign} with a login               -> the email's HTML, for the screen's preview
// Rules: email_settings.mode off sends only test copies and sign-up confirmations; test sends campaigns only to
// test_email; live sends everything queued. Unsubscribe list and do-not-contact are re-checked at the moment of sending.
// Every business sends from <from_local>@hangr.au under its own brand name, with its own reply-to (David, 11 Dec 2026).
import { createClient } from "jsr:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const sb = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const FN = `${URL_}/functions/v1/email-send`;
const OPS = "https://ops.hangr.au/";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "content-type": "application/json" } });

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const safeUrl = (u: unknown) => { const s = String(u ?? "").trim(); return /^(https?:|mailto:|tel:)/i.test(s) ? s : ""; };

type Vars = Record<string, string | null | undefined>;
// {first_name}, {store}, {code}, {review_url}; a missing first name reads "there"
function fill(t: string, v: Vars) {
  const fn = (v.first_name ?? "").trim(); const first = /[A-Za-z]{2}/.test(fn) ? fn.charAt(0).toUpperCase() + fn.slice(1).toLowerCase() : "there";
  return t.replace(/\{first_name\}/g, first).replace(/\{store\}/g, v.store ?? "").replace(/\{code\}/g, v.code ?? "").replace(/\{review_url\}/g, v.review_url ?? "");
}
// text: escaped, blank line = new paragraph, **bold**
const para = (t: string, v: Vars, colour: string) => esc(fill(t, v)).split(/\n{2,}/).map((p) =>
  `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:${colour}">${p.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>")}</p>`).join("");

type Brand = { name: string; logo_png?: string; colours?: Record<string, string>; website?: string; phone?: string; reply_to?: string; email?: string };
type Block = { t: string; text?: string; title?: string; code?: string; url?: string; alt?: string; link?: string; note?: string };

export function render(o: { brand: Brand; blocks: Block[]; vars: Vars; preheader?: string; footer?: string; unsub?: string; why?: string }) {
  const c = o.brand.colours ?? {}, ink = c.ink || "#16202E", primary = c.primary || ink, accent = c.accent || primary, paper = "#F4F4F2";
  const font = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
  const body = (o.blocks ?? []).map((b) => {
    switch (b.t) {
      case "heading": return `<h1 style="margin:0 0 12px;font-family:${font};font-size:28px;line-height:1.15;font-weight:800;color:${primary}">${esc(fill(b.text ?? "", o.vars))}</h1>`;
      case "text": return para(b.text ?? "", o.vars, ink);
      case "image": { const u = safeUrl(b.url); if (!u) return ""; const img = `<img src="${esc(u)}" alt="${esc(b.alt ?? "")}" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:8px;margin:0 0 16px">`;
        const l = safeUrl(b.link); return l ? `<a href="${esc(l)}">${img}</a>` : img; }
      case "offer": return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px"><tr><td style="border:2px dashed ${accent};border-radius:10px;padding:18px;text-align:center">
        ${b.title ? `<div style="font-family:${font};font-size:24px;font-weight:800;color:${primary};line-height:1.2">${esc(fill(b.title, o.vars))}</div>` : ""}
        ${b.text ? `<div style="font-family:${font};font-size:15px;color:${ink};margin-top:6px">${esc(fill(b.text, o.vars))}</div>` : ""}
        ${b.code ? `<div style="display:inline-block;margin-top:12px;padding:6px 14px;background:${ink};color:#fff;font-family:Consolas,monospace;font-size:18px;letter-spacing:2px;border-radius:6px">${esc(fill(b.code, o.vars))}</div>` : ""}
        ${b.note ? `<div style="font-family:${font};font-size:12px;color:#777;margin-top:10px">${esc(fill(b.note, o.vars))}</div>` : ""}</td></tr></table>`;
      case "button": { const u = safeUrl(fill(b.url ?? "", o.vars)); if (!u) return "";
        return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td style="background:${primary};border-radius:8px"><a href="${esc(u)}" style="display:inline-block;padding:13px 22px;font-family:${font};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none">${esc(fill(b.text || "Find out more", o.vars))}</a></td></tr></table>`; }
      case "divider": return `<div style="height:4px;width:90px;background:${accent};border-radius:2px;margin:6px 0 18px"></div>`;
      default: return "";
    }
  }).join("\n");
  const site = safeUrl(o.brand.website);
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(o.brand.name)}</title></head>
<body style="margin:0;padding:0;background:${paper}">
${o.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(fill(o.preheader, o.vars))}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${paper}"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="background:#ffffff;border-radius:12px 12px 0 0;border-top:6px solid ${primary};padding:22px 20px 8px">
  ${o.brand.logo_png ? `<img src="${esc(o.brand.logo_png)}" alt="${esc(o.brand.name)}" height="48" style="display:block;height:48px;width:auto;border:0">` : `<div style="font-family:${font};font-size:22px;font-weight:800;color:${primary}">${esc(o.brand.name)}</div>`}
</td></tr>
<tr><td style="background:#ffffff;border-radius:0 0 12px 12px;padding:14px 20px 22px;font-family:${font};color:${ink}">${body}</td></tr>
<tr><td style="padding:16px 14px 4px;font-family:${font};font-size:12px;line-height:1.5;color:#77736A;text-align:center">
  ${esc(o.footer || o.brand.name)}${site ? ` · <a href="${esc(site)}" style="color:#77736A">${esc(site.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a>` : ""}<br>
  ${esc(o.why ?? `You're getting this because you're a customer of ${o.brand.name}.`)}
  ${o.unsub ? `<br><a href="${esc(o.unsub)}" style="color:#77736A">Unsubscribe</a> from ${esc(o.brand.name)} emails.` : ""}
</td></tr></table></td></tr></table></body></html>`;
}
function plain(blocks: Block[], v: Vars, brand: Brand, unsub?: string) {
  const t = (blocks ?? []).map((b) => b.t === "button" ? `${fill(b.text || "Find out more", v)}: ${fill(b.url ?? "", v)}`
    : b.t === "offer" ? [b.title, b.text, b.code && `Code: ${b.code}`, b.note].filter(Boolean).map((x) => fill(String(x), v)).join("\n")
    : b.t === "image" || b.t === "divider" ? "" : fill(b.text ?? "", v).replace(/\*\*/g, "")).filter(Boolean).join("\n\n");
  return `${t}\n\n${brand.name}${brand.website ? " · " + brand.website : ""}${unsub ? `\nUnsubscribe: ${unsub}` : ""}`;
}

async function svixOk(req: Request, raw: string) {
  const { data: sec } = await sb.from("internal_secrets").select("value").eq("key", "resend_webhook").maybeSingle();
  const id = req.headers.get("svix-id"), ts = req.headers.get("svix-timestamp"), sig = req.headers.get("svix-signature");
  if (!sec?.value || !id || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 600) return false;
  const keyBytes = Uint8Array.from(atob(String(sec.value).replace(/^whsec_/, "")), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${raw}`)));
  const want = btoa(String.fromCharCode(...mac));
  return sig.split(" ").some((s) => s.split(",")[1] === want);
}

async function onEvent(ev: any) {
  const id = ev?.data?.email_id; if (!id) return;
  const { data: s } = await sb.from("email_sends").select("id,org_id,email,status").eq("provider_id", id).maybeSingle();
  if (!s) return;
  const now = new Date().toISOString(), t = String(ev.type ?? "");
  await sb.from("email_events").insert({ org_id: s.org_id, send_id: s.id, type: t, data: ev.data ?? null });
  const patch: Record<string, unknown> = {};
  if (t === "email.delivered") { patch.delivered_at = now; if (s.status === "sent") patch.status = "delivered"; }
  else if (t === "email.opened") patch.opened_at = now;
  else if (t === "email.clicked") { patch.clicked_at = now; patch.opened_at = now; }
  else if (t === "email.bounced") { patch.bounced_at = now; patch.status = "bounced"; }
  else if (t === "email.complained") patch.complained_at = now;
  else if (t === "email.failed") { patch.status = "failed"; patch.error = String(ev.data?.failed?.reason ?? "failed").slice(0, 300); }
  // keep the first open and click, not the latest
  if (patch.opened_at || patch.clicked_at) {
    const { data: cur } = await sb.from("email_sends").select("opened_at,clicked_at").eq("id", s.id).single();
    if (cur?.opened_at) delete patch.opened_at; if (cur?.clicked_at) delete patch.clicked_at;
  }
  if (Object.keys(patch).length) await sb.from("email_sends").update(patch).eq("id", s.id);
  if (t === "email.bounced" || t === "email.complained")
    await sb.from("email_suppression").upsert({ org_id: s.org_id, email: s.email, reason: t === "email.bounced" ? "bounced" : "complained", source: "resend" }, { onConflict: "org_id,email", ignoreDuplicates: true });
}

async function sendQueued() {
  const { data: key } = await sb.rpc("report_settings_service");
  const resend = key?.resend_key; if (!resend) return [{ skipped: "no Resend key" }];
  const out: Record<string, unknown>[] = [];
  const { data: sets } = await sb.from("email_settings").select("*");
  for (const s of sets ?? []) {
    let q = sb.from("email_sends").select("*").eq("org_id", s.org_id).eq("status", "queued")
      .or(`scheduled_for.is.null,scheduled_for.lte.${new Date().toISOString()}`).order("scheduled_for", { ascending: true, nullsFirst: true }).limit(400);
    if (s.mode === "off") q = q.in("category", ["test", "confirm"]);
    else if (s.mode === "test") q = s.test_email ? q.or(`category.in.(test,confirm),email.eq."${s.test_email}"`) : q.in("category", ["test", "confirm"]);
    const { data: rows } = await q;
    if (!rows?.length) continue;
    // claim them so two runs can't double send
    const { data: claimed } = await sb.from("email_sends").update({ status: "sending" }).in("id", rows.map((r) => r.id)).eq("status", "queued").select("*");
    const camps = new Map<string, any>(), brands = new Map<string, Brand>();
    const { data: allBrands } = await sb.from("mkt_brands").select("id,name,logo_png,colours,website,phone,reply_to,email,created_at").eq("org_id", s.org_id).order("created_at");
    for (const b of allBrands ?? []) brands.set(b.id, b);
    const defBrand: Brand = allBrands?.[0] ?? { name: "Hangr" };
    let sent = 0, failed = 0, suppressed = 0;
    const msgs: { row: any; msg: any }[] = [];
    for (const r of claimed ?? []) {
      // re-check the unsubscribe list and do-not-contact now
      if (r.category !== "test") {
        const [{ data: sup }, { data: dnc }] = await Promise.all([
          r.category === "confirm" ? Promise.resolve({ data: null }) : sb.from("email_suppression").select("email").eq("org_id", s.org_id).eq("email", r.email).maybeSingle(),
          r.customer_id && r.is_marketing ? sb.from("do_not_contact").select("customer_id").eq("org_id", s.org_id).eq("customer_id", r.customer_id).maybeSingle() : Promise.resolve({ data: null }),
        ]);
        if (sup || dnc) { await sb.from("email_sends").update({ status: "suppressed", error: sup ? "unsubscribed" : "do not contact" }).eq("id", r.id); suppressed++; continue; }
      }
      const unsub = `${OPS}u/?t=${r.token}`;
      let subject: string, html: string, text: string, brand: Brand, replyTo: string | undefined;
      if (r.category === "confirm") {
        brand = (r.vars?.brand_id && brands.get(r.vars.brand_id)) || defBrand;
        const link = `${OPS}join/?c=${r.vars?.confirm_token}`;
        const blocks: Block[] = [{ t: "heading", text: "Please confirm your email" },
          { t: "text", text: `Hi {first_name}, thanks for signing up to hear from ${brand.name}. Press the button to confirm it's you, and we'll send you our offers and news. If you didn't sign up, ignore this email and you won't hear from us.` },
          { t: "button", text: "Yes, sign me up", url: link }];
        subject = `Confirm your email for ${brand.name}`;
        html = render({ brand, blocks, vars: r.vars, footer: s.footer, why: "You're getting this because this address was entered on our sign-up form." });
        text = plain(blocks, r.vars, brand);
        replyTo = brand.reply_to || s.reply_to || brand.email || undefined;
      } else {
        let c = camps.get(r.campaign_id);
        if (!c) { c = (await sb.from("email_campaigns").select("*").eq("id", r.campaign_id).single()).data; camps.set(r.campaign_id, c); }
        brand = (c?.brand_id && brands.get(c.brand_id)) || defBrand;
        subject = (r.category === "test" ? "[Test] " : "") + fill(c.subject, r.vars);
        html = render({ brand, blocks: c.blocks, vars: r.vars, preheader: c.preheader, footer: s.footer, unsub });
        text = plain(c.blocks, r.vars, brand, unsub);
        replyTo = c.reply_to || brand.reply_to || s.reply_to || brand.email || undefined;
      }
      const msg: Record<string, unknown> = {
        from: `${brand.name.replace(/[<>"]/g, "")} <${s.from_local || "news"}@hangr.au>`, to: [r.email], subject, html, text,
        tags: [{ name: "org", value: String(s.org_id).replace(/-/g, "_") }, { name: "kind", value: r.category }],
      };
      if (replyTo) msg.reply_to = replyTo;
      if (r.category !== "confirm") msg.headers = { "List-Unsubscribe": `<${FN}?u=${r.token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
      msgs.push({ row: r, msg });
    }
    for (let i = 0; i < msgs.length; i += 100) {
      const chunk = msgs.slice(i, i + 100);
      try {
        const res = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${resend}`, "Content-Type": "application/json" }, body: JSON.stringify(chunk.map((m) => m.msg)) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`${res.status}: ${j.message ?? j.name ?? "Resend error"}`);
        const ids = (j.data ?? []) as { id: string }[];
        const at = new Date().toISOString();
        await Promise.all(chunk.map((m, k) => sb.from("email_sends").update({ status: "sent", provider_id: ids[k]?.id ?? null, sent_at: at, error: null }).eq("id", m.row.id)));
        sent += chunk.length;
      } catch (e) {
        const err = String((e as Error).message).slice(0, 300);
        await sb.from("email_sends").update({ status: "failed", error: err }).in("id", chunk.map((m) => m.row.id));
        failed += chunk.length;
      }
    }
    out.push({ org: s.org_id, mode: s.mode, sent, failed, suppressed });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);

  // one-click unsubscribe from the mail app, or the link itself
  const u = url.searchParams.get("u");
  if (u) {
    if (/^[0-9a-f-]{36}$/i.test(u)) await sb.rpc("email_unsubscribe", { p_token: u });
    return req.method === "GET" ? Response.redirect(`${OPS}u/?t=${u}&done=1`, 302) : new Response("ok", { headers: cors });
  }
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // pg_cron
  const cron = req.headers.get("x-hangr-cron");
  if (cron) {
    const { data: sec } = await sb.from("internal_secrets").select("value").eq("key", "cron").maybeSingle();
    if (!sec?.value || cron !== sec.value) return new Response("forbidden", { status: 403 });
    return json(await sendQueued());
  }

  const raw = await req.text();
  // Resend webhook
  if (req.headers.get("svix-id")) {
    if (!(await svixOk(req, raw))) return new Response("bad signature", { status: 401 });
    try { await onEvent(JSON.parse(raw)); } catch (_) { /* never make Resend retry forever */ }
    return json({ ok: true });
  }

  // preview for a signed-in user who can see that business's email screens
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
  const user = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  let p: any; try { p = JSON.parse(raw); } catch { return json({ error: "invalid JSON" }, 400); }
  if (p.mode !== "preview") return json({ error: "unknown mode" }, 400);
  const { data: es } = await user.from("email_settings").select("org_id,footer").eq("org_id", String(p.org ?? "")).maybeSingle();
  if (!es) return json({ error: "Not allowed." }, 403);
  const c = p.campaign ?? {};
  const { data: b } = c.brand_id ? await sb.from("mkt_brands").select("name,logo_png,colours,website,phone").eq("id", c.brand_id).eq("org_id", es.org_id).maybeSingle()
    : await sb.from("mkt_brands").select("name,logo_png,colours,website,phone").eq("org_id", es.org_id).order("created_at").limit(1).maybeSingle();
  const vars = { first_name: "Sarah", store: "Albert Park", code: "SARAH75", review_url: "" };
  return json({ subject: fill(String(c.subject ?? ""), vars),
    html: render({ brand: b ?? { name: "Your business" }, blocks: c.blocks ?? [], vars, preheader: c.preheader, footer: es.footer, unsub: `${OPS}u/` }) });
});
