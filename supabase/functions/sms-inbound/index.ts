// sms-inbound: Twilio "A message comes in" webhook for the reply number.
// Every reply is saved to sms_replies (via sms_inbound_record) for the Replies page, matched to the customer we
// last texted on that number. STOP / UNSUBSCRIBE / CANCEL / END / QUIT / OPT OUT also adds the number to
// sms_suppression for every org that sends from that number (and cancels anything queued); START / UNSTOP removes it.
// Requests are checked against Twilio's signature.
// Mobile Message posts JSON here too (inbound replies, opt-outs and delivery receipts), signed with
// MOBILEMESSAGE_WEBHOOK_SECRET (X-MM-Signature = hex HMAC-SHA256 of "<X-MM-Timestamp>.<raw body>").
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") ?? "";
const PUBLIC_URL = Deno.env.get("HANGR_INBOUND_URL") ?? `${Deno.env.get("SUPABASE_URL")}/functions/v1/sms-inbound`; // must match the URL set in Twilio

async function validSignature(sig: string | null, params: URLSearchParams) {
  if (!sig || !TOKEN || !PUBLIC_URL) return false;
  const data = PUBLIC_URL + [...params.keys()].sort().map((k) => k + params.get(k)).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(TOKEN), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return btoa(String.fromCharCode(...mac)) === sig;
}
// webhook signing secret: function secret, or internal_secrets key 'mobilemessage' ({"webhook_secret"})
let MM_SECRET = Deno.env.get("MOBILEMESSAGE_WEBHOOK_SECRET") ?? "";
// Mobile Message numbers arrive as 614xxxxxxxx or 04xxxxxxxx; ours are stored +614xxxxxxxx
const e164 = (n: string) => { const d = String(n ?? "").replace(/\D/g, ""); return d.startsWith("61") ? "+" + d : d.startsWith("0") ? "+61" + d.slice(1) : n; };

async function validMM(ts: string | null, sig: string | null, raw: string) {
  if (!MM_SECRET) {
    const { data: k } = await sb.from("internal_secrets").select("value").eq("key", "mobilemessage").maybeSingle();
    try { MM_SECRET = JSON.parse(k?.value ?? "{}").webhook_secret ?? ""; } catch { /* not set */ }
  }
  if (!MM_SECRET || !ts || !sig || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(MM_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${raw}`)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== sig.length) return false;
  let d = 0; for (let i = 0; i < hex.length; i++) d |= hex.charCodeAt(i) ^ sig.toLowerCase().charCodeAt(i);
  return d === 0;
}

async function kindOf(from: string, orgs: string[], raw: string, unsubscribe = false) {
  const body = raw.trim().toUpperCase();
  if (unsubscribe || /^(STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT|OPT ?OUT)\b/.test(body)) {
    for (const org_id of orgs) await sb.from("sms_suppression").upsert({ org_id, mobile: from, reason: `Replied ${body.slice(0, 20) || "STOP"}`, source: "sms-inbound" });
    return "stop";
  }
  // YES is an ordinary answer now that staff text customers back (Hangr Replies, 22 Dec 2026), not an opt-in
  if (/^(START|UNSTOP)\b/.test(body) && body.length <= 8) {
    for (const org_id of orgs) await sb.from("sms_suppression").delete().eq("org_id", org_id).eq("mobile", from);
    return "start";
  }
  return "reply";
}

async function orgsFor(to: string) {
  const { data } = await sb.from("sms_settings").select("org_id,from_number,old_numbers");
  return (data ?? []).filter((o) => o.from_number === to || (o.old_numbers ?? []).includes(to)).map((o) => o.org_id);
}

async function mobileMessage(req: Request) {
  const raw = await req.text();
  if (!(await validMM(req.headers.get("x-mm-timestamp"), req.headers.get("x-mm-signature"), raw))) return new Response("forbidden", { status: 403 });
  const p = JSON.parse(raw || "{}");
  if (p.type === "inbound" || p.type === "unsubscribe") {
    const from = e164(p.sender), to = e164(p.to), body = String(p.message ?? "");
    const kind = await kindOf(from, await orgsFor(to), body, p.type === "unsubscribe");
    // dedupe: the same event can arrive more than once
    const sid = `mm-${from}-${p.received_at ?? ""}-${p.type}`;
    const { error } = await sb.rpc("sms_inbound_record", { p_to: to, p_from: from, p_body: body || (kind === "stop" ? "STOP" : ""), p_sid: sid, p_kind: kind });
    if (error) console.error("sms_inbound_record", error.message);
  } else if (p.message_id && (p.status === "delivered" || p.status === "failed")) {
    // delivery receipt: one per part, so only move a sent text on, never back
    const upd = p.status === "delivered" ? { status: "delivered" } : { status: "failed", error: "Not delivered (Mobile Message)" };
    await sb.from("sms_sends").update(upd).eq("provider", "mobilemessage").eq("provider_sid", String(p.message_id)).eq("status", "sent");
    // answers staff typed in Hangr Replies
    await sb.from("reply_answers").update(upd).eq("provider_sid", String(p.message_id)).eq("status", "sent");
  }
  return Response.json({ ok: true });
}

const twiml = (msg = "") => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${msg ? `<Message>${msg}</Message>` : ""}</Response>`, { headers: { "Content-Type": "text/xml" } });

Deno.serve(async (req) => {
  if ((req.headers.get("content-type") ?? "").includes("application/json")) return mobileMessage(req);
  const params = new URLSearchParams(await req.text());
  if (!(await validSignature(req.headers.get("x-twilio-signature"), params))) return new Response("forbidden", { status: 403 });
  const from = params.get("From") ?? "", to = params.get("To") ?? "", raw = params.get("Body") ?? "";
  const sid = params.get("MessageSid") ?? params.get("SmsSid") ?? crypto.randomUUID();
  const kind = await kindOf(from, await orgsFor(to), raw);
  // save it for the Replies page; a failure here must not stop the opt-out above
  const { error } = await sb.rpc("sms_inbound_record", { p_to: to, p_from: from, p_body: raw, p_sid: sid, p_kind: kind });
  if (error) console.error("sms_inbound_record", error.message);
  return twiml(); // Twilio's own opt-out handling sends the STOP confirmation
});
