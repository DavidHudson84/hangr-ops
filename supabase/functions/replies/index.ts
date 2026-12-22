// replies: the server half of Hangr Replies (replies.hangr.au), migration 0144. verify_jwt off, checks callers itself.
//   send   (person's login)  text a customer back through Mobile Message
//   pass   (person's login)  hand a conversation to someone and notify them
//   key    (anyone)          the public half of the notification key
//   test   (person's login)  a test notification to this person's own devices
//   notify (cron secret)     a new customer reply arrived (trigger reply_notify on sms_replies)
// Notifications carry a first name, initial and store, never the message, because they show on a locked phone.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const sb = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => Response.json(b, { status, headers: cors });
type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

async function secret(key: string) {
  const { data } = await sb.from("internal_secrets").select("value").eq("key", key).maybeSingle();
  return data?.value as string | undefined;
}
// made once, on first use, and kept in internal_secrets (service role only)
async function vapid() {
  let v = await secret("vapid");
  if (!v) {
    await sb.from("internal_secrets").upsert({ key: "vapid", value: JSON.stringify(webpush.generateVAPIDKeys()) }, { onConflict: "key", ignoreDuplicates: true });
    v = await secret("vapid");
  }
  return JSON.parse(v!) as { publicKey: string; privateKey: string };
}

async function push(subs: Sub[], payload: Record<string, unknown>) {
  if (!subs.length) return 0;
  const k = await vapid();
  const ok = await Promise.all(subs.map(async (s) => {
    try {
      const d = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload),
        { vapidDetails: { subject: "https://hangr.au", publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 14400, urgency: "high" });
      const r = await fetch(d.endpoint, { method: "POST", headers: d.headers as HeadersInit, body: d.body as BodyInit });
      if (r.ok) { await sb.from("push_subs").update({ last_ok_at: new Date().toISOString() }).eq("id", s.id); return true; }
      // the phone removed the app or turned notifications off
      if (r.status === 404 || r.status === 410) await sb.from("push_subs").delete().eq("id", s.id);
      else console.error("push", r.status, (await r.text()).slice(0, 200));
    } catch (e) { console.error("push", (e as Error).message); }
    return false;
  }));
  return ok.filter(Boolean).length;
}
async function notify(org: string, mobile: string, passedBy?: string) {
  const { data: t, error } = await sb.rpc("rp_push_targets", { p_org: org, p_mobile: mobile });
  if (error || !t) { console.error("targets", error?.message); return 0; }
  const store = t.store ? ` (${t.store})` : "";
  return await push(t.subs, { title: passedBy ? `${passedBy} passed you a reply` : "New reply", body: `${t.title}${store}`, waiting: t.waiting, org, mobile, tag: mobile });
}

async function mobileMessage(id: string, to: string, from: string, body: string) {
  const k = JSON.parse((await secret("mobilemessage")) ?? "{}");
  if (!k.username || !k.password) throw new Error("Mobile Message isn't set up.");
  const r = await fetch("https://api.mobilemessage.com.au/v1/messages", {
    method: "POST", signal: AbortSignal.timeout(25000),
    headers: { Authorization: "Basic " + btoa(`${k.username}:${k.password}`), "Content-Type": "application/json", "Idempotency-Key": id },
    body: JSON.stringify({ enable_unicode: true, messages: [{ to, message: body, sender: from, custom_ref: id }] }),
  });
  const j = await r.json().catch(() => ({}));
  const res = j?.results?.[0];
  if (!r.ok) throw new Error(/insufficient credits/i.test(j?.error ?? "") ? "Out of text credits. Tell David." : j?.error ?? `Mobile Message error ${r.status}`);
  if (res?.status === "blocked") throw new Error("This number has opted out of texts. Call them instead.");
  if (res?.status !== "success") throw new Error(res?.error ?? "Not accepted by Mobile Message");
  return { sid: String(res.message_id), parts: Number(res.cost ?? 1) || 1 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const p = await req.json().catch(() => ({}));
  if (p.action === "key") return json({ key: (await vapid()).publicKey });

  const cron = req.headers.get("x-hangr-cron");
  if (p.action === "notify") {
    if (!cron || cron !== (await secret("cron"))) return json({ error: "forbidden" }, 403);
    return json({ sent: await notify(p.org, p.mobile) });
  }

  // everything else runs as the person, so the database checks their login and two-factor
  const auth = req.headers.get("authorization") ?? "";
  const me = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: home, error: he } = await me.rpc("rp_home");
  if (he) return json({ error: he.message }, 401);
  const org = home.orgs.find((o: { id: string }) => o.id === p.org);

  if (p.action === "test") {
    const { data: subs } = await sb.from("push_subs").select("id,endpoint,p256dh,auth").eq("app", "replies").eq("user_id", home.user_id);
    return json({ sent: await push((subs ?? []) as Sub[], { title: "Hangr Replies", body: "Notifications are working on this device.", tag: "test" }) });
  }
  if (!org) return json({ error: "forbidden" }, 403);

  if (p.action === "pass") {
    const { error } = await me.rpc("rp_assign", { p_org: org.id, p_mobile: p.mobile, p_user: p.user ?? null });
    if (error) return json({ error: error.message }, 400);
    const sent = p.user && p.user !== home.user_id ? await notify(org.id, p.mobile, org.me) : 0;
    return json({ ok: true, notified: sent });
  }
  if (p.action === "send") {
    const { data: a, error } = await me.rpc("rp_answer_begin", { p_org: org.id, p_mobile: p.mobile, p_id: p.id, p_body: p.body });
    if (error) return json({ error: error.message }, 400);
    if (!a.new) return a.status === "failed" ? json({ error: "That one didn't send. Try again." }, 400) : json({ ok: true, status: a.status });
    try {
      const r = await mobileMessage(a.id, p.mobile, a.from, a.body);
      const { error: e2 } = await sb.rpc("rp_answer_end", { p_id: a.id, p_ok: true, p_sid: r.sid, p_cost: Number(a.cost) * r.parts, p_error: null });
      if (e2) console.error("answer_end", e2.message);
      return json({ ok: true, status: "sent", parts: r.parts });
    } catch (e) {
      const err = e as Error;
      // no answer in time: it may still have gone, so say so and leave it as sending rather than invite a second text
      if (err.name === "TimeoutError") return json({ error: "Mobile Message was slow to answer, so this may have sent. Check with the customer before sending again." }, 504);
      await sb.rpc("rp_answer_end", { p_id: a.id, p_ok: false, p_sid: null, p_cost: 0, p_error: err.message.slice(0, 300) });
      return json({ error: err.message }, 400);
    }
  }
  return json({ error: "unknown action" }, 400);
});
