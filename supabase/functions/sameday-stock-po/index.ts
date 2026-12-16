// sameday-stock-po: sends a SameDay supplier order (16 Dec 2026; migrations 0123-0124).
// The office presses Send in SameDay > Stock > Supplier orders. sameday.stock_po_send runs as the caller
// (office login, checked in the database) and marks the order sent: a text is queued in the Hangr SMS queue
// there; online and phone are just marked ordered. For email it hands back the wording, which this sends
// through Resend from <from_local>@hangr.au, reply-to and cc the buyer (Annalise). A failed email puts the
// order back to draft.
//   POST {po, method: 'email'|'sms'|'online'|'phone'}
import { createClient } from "jsr:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const svc = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "content-type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function html(greeting: string, body: string, from: string) {
  const paras = esc(body).split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.55">${p.replace(/\n/g, "<br>")}</p>`).join("");
  return `<!doctype html><html><body style="margin:0;font-family:Helvetica,Arial,sans-serif;font-size:15px;color:#16202E">
<div style="max-width:600px;padding:20px"><p style="margin:0 0 14px">${esc(greeting)}</p>${paras}
<p style="margin:18px 0 0;color:#4B4E58;font-size:13px">${esc(from)}</p></div></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: any;
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const auth = req.headers.get("authorization") ?? "";
  const sb = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  try {
    const { data, error } = await sb.schema("sameday").rpc("stock_po_send", { p_po: b.po, p_method: b.method });
    if (error) throw error;
    if (!data?.email) return json(data ?? {});
    const e = data.email;
    try {
      const { data: key } = await svc.rpc("report_settings_service");
      const { data: es } = await svc.from("email_settings").select("from_local").limit(1).maybeSingle();
      if (!key?.resend_key) throw new Error("No Resend key");
      const msg: Record<string, unknown> = {
        from: `${String(e.from_name).replace(/[<>"]/g, "")} <${es?.from_local || "news"}@hangr.au>`,
        to: [e.to], subject: e.subject, html: html(e.greeting, e.body, e.from_name), text: `${e.greeting}\n\n${e.body}`,
        tags: [{ name: "kind", value: "stock_po" }],
      };
      if (e.reply_to) msg.reply_to = e.reply_to;
      if (e.cc && e.cc !== e.to) msg.cc = [e.cc];
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key.resend_key}`, "Content-Type": "application/json" }, body: JSON.stringify(msg) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${r.status}: ${j.message ?? "Resend error"}`);
      await svc.schema("sameday").rpc("stock_po_email_done", { p_po: e.po, p_ok: true, p_provider: j.id ?? null, p_error: null });
      return json({ email: e.to, cc: e.cc ?? null });
    } catch (er) {
      const m = String((er as Error).message);
      await svc.schema("sameday").rpc("stock_po_email_done", { p_po: e.po, p_ok: false, p_provider: null, p_error: m });
      return json({ error: `The email didn't send (${m}). The order is back to draft.` }, 400);
    }
  } catch (e) {
    return json({ error: (e as { message?: string }).message ?? String(e) }, 400);
  }
});
