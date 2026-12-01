// sms-inbound: Twilio "A message comes in" webhook for the reply number.
// Every reply is saved to sms_replies (via sms_inbound_record) for the Replies page, matched to the customer we
// last texted on that number. STOP / UNSUBSCRIBE / CANCEL / END / QUIT / OPT OUT also adds the number to
// sms_suppression for every org that sends from that number (and cancels anything queued); START / UNSTOP removes it.
// Requests are checked against Twilio's signature.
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
const twiml = (msg = "") => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${msg ? `<Message>${msg}</Message>` : ""}</Response>`, { headers: { "Content-Type": "text/xml" } });

Deno.serve(async (req) => {
  const params = new URLSearchParams(await req.text());
  if (!(await validSignature(req.headers.get("x-twilio-signature"), params))) return new Response("forbidden", { status: 403 });
  const from = params.get("From") ?? "", to = params.get("To") ?? "", raw = params.get("Body") ?? "", body = raw.trim().toUpperCase();
  const sid = params.get("MessageSid") ?? params.get("SmsSid") ?? crypto.randomUUID();
  const { data: orgs } = await sb.from("sms_settings").select("org_id").eq("from_number", to);
  const ids = (orgs ?? []).map((o) => o.org_id);
  let kind = "reply";
  if (/^(STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT|OPT ?OUT)\b/.test(body)) {
    kind = "stop";
    for (const org_id of ids) await sb.from("sms_suppression").upsert({ org_id, mobile: from, reason: `Replied ${body.slice(0, 20)}`, source: "sms-inbound" });
  } else if (/^(START|UNSTOP|YES)\b/.test(body) && body.length <= 8) {
    kind = "start";
    for (const org_id of ids) await sb.from("sms_suppression").delete().eq("org_id", org_id).eq("mobile", from);
  }
  // save it for the Replies page; a failure here must not stop the opt-out above
  const { error } = await sb.rpc("sms_inbound_record", { p_to: to, p_from: from, p_body: raw, p_sid: sid, p_kind: kind });
  if (error) console.error("sms_inbound_record", error.message);
  return twiml(); // Twilio's own opt-out handling sends the STOP confirmation
});
