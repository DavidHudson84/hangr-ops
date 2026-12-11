// mkt-social: Claude writes social posts for a Hangr Marketing client (step 4, 11 Dec 2026; migration 0096).
// Called from Workroom > Social by Hangr's own marketing staff (platform owner or marketing_staff). Two modes:
//   {mode:'plan', org_id, brand_id, month:'YYYY-MM', count, channels[], notes}  -> writes a month of DRAFT posts
//   {mode:'rewrite', post_id, instruction}                                      -> rewrites one caption (returned, not saved)
// Nothing goes to the client or to SocialPilot from here: drafts are checked in the Workroom, sent to the client to
// approve, then exported as SocialPilot's bulk CSV. Every call's cost is logged in mkt_ai_log.
// 'plan' also takes {key: HANGR_WORKER_KEY} instead of a login, so a scheduled job can draft a month.
// The Anthropic key is the one already in Vault for Hangr Consultant (consultant.config()), as for ops-ask.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });

const MODEL = "claude-opus-5-5";
const PRICE = { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 }; // US$ per million tokens
const TOPICS = ["care tip", "stain of the week", "before and after", "team", "seasonal", "offer", "review", "news", "service spotlight"];
const CHANNELS = ["facebook", "instagram", "google", "linkedin"];

const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
let cachedKey = "";
async function anthropicKey(): Promise<string> {
  if (cachedKey) return cachedKey;
  const { data, error } = await admin.schema("consultant").rpc("config");
  const k = (data as Record<string, unknown> | null)?.anthropic_key;
  if (error || !k) throw new Error("AI key not configured");
  cachedKey = String(k);
  return cachedKey;
}
const cost = (u: any) => !u ? 0 : ((u.input_tokens ?? 0) * PRICE.in + (u.output_tokens ?? 0) * PRICE.out +
  (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite) / 1e6;

// Melbourne wall-clock date + time -> ISO instant (handles daylight saving)
function melIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const guess = new Date(`${date}T${time}:00Z`);
  const off = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", timeZoneName: "longOffset" })
    .formatToParts(guess).find((p) => p.type === "timeZoneName")?.value ?? "GMT+10:00";
  const m = off.match(/GMT([+-]\d{2}):?(\d{2})?/);
  const iso = `${date}T${time}:00${m ? `${m[1]}:${m[2] ?? "00"}` : "+10:00"}`;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

const VOICE = `Writing rules for every caption:
- Australian English and spelling. Plain, warm and specific, like a good local business owner talking. No corporate language.
- No AI tells: never use "elevate", "delve", "unlock", "game-changer", "seamless", "look no further", "whether you're ... or ...", "we've got you covered", rhetorical questions as openers, or em dashes.
- One clear idea per post and a reason to care. End with a simple next step (drop in, book, call, visit the website) using only the stores, phone and website given.
- 30 to 110 words. At most two emoji, often none. Up to three plain hashtags at the end, only when they help locally (e.g. #Melbourne suburb tags); none on posts that include Google.
- Never invent prices, discounts, awards, years, staff names, customer names or results. Only use facts in the brand kit, the notes, or the client's own news.
- Care tips must be accurate and safe; when in doubt, tell people to bring it in rather than try it at home.`;

function brandBlock(b: any): string {
  const stores = (Array.isArray(b.stores) ? b.stores : []).map((s: any) => typeof s === "string" ? s : [s.name, s.address, s.phone].filter(Boolean).join(", ")).filter(Boolean);
  return [`Brand: ${b.name}`, b.tagline && `Tagline: ${b.tagline}`, b.tone && `Tone of voice: ${b.tone}`, b.photo_rules && `Photo rules: ${b.photo_rules}`,
    b.phone && `Phone: ${b.phone}`, b.website && `Website: ${b.website}`, stores.length && `Stores: ${stores.join("; ")}`, b.notes && `Notes: ${b.notes}`]
    .filter(Boolean).join("\n");
}

async function callClaude(client: Anthropic, system: string, user: string, schema: Record<string, unknown>, maxTokens: number) {
  const res: any = await client.beta.messages.stream({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    system: [{ type: "text", text: system }],
    messages: [{ role: "user", content: user }],
  } as any).finalMessage();
  if (res.stop_reason === "refusal") throw new Error("Claude declined to write this one. Try different notes.");
  if (res.stop_reason === "max_tokens") throw new Error("The answer was cut off. Ask for fewer posts.");
  const text = (res.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  return { out: JSON.parse(text), usage: res.usage, model: res.model ?? MODEL };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let p: any;
  try { p = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }

  // Either a Workroom login (mkt_workroom() returns the clients it may work on, empty for everyone else), or
  // Hangr's worker key (HANGR_WORKER_KEY, the hangr-workers Actions) for 'plan' only, across every marketing client.
  let u: { user: { id: string | null } };
  let allowed: Set<string>;
  if (p?.key) {
    const { data: ok } = await admin.rpc("mkt_worker_check", { p_key: String(p.key) });
    if (ok !== true || p.mode !== "plan") return json({ error: "worker key not valid" }, 401);
    const { data: mods } = await admin.from("org_modules").select("org_id").eq("module", "marketing").eq("active", true);
    allowed = new Set((mods ?? []).map((r: any) => r.org_id));
    u = { user: { id: null } };
  } else {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
    const sb = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: ud, error: uErr } = await sb.auth.getUser();
    if (uErr || !ud?.user) return json({ error: "Sign in first." }, 401);
    u = { user: { id: ud.user.id } };
    const { data: clients, error: wErr } = await sb.rpc("mkt_workroom");
    if (wErr) return json({ error: wErr.message }, 403);
    allowed = new Set((clients ?? []).map((c: any) => c.org_id));
  }

  let key: string;
  try { key = await anthropicKey(); } catch { return json({ error: "AI key not configured" }, 500); }
  const client = new Anthropic({ apiKey: key });
  const log = (org: string, kind: string, usage: any, model: string, status: string) =>
    admin.from("mkt_ai_log").insert({ org_id: org, user_id: u.user.id, kind, model, status,
      input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null, cost_usd: Number(cost(usage).toFixed(4)) });

  if (p.mode === "rewrite") {
    const { data: post } = await admin.from("mkt_social_posts").select("*").eq("id", String(p.post_id ?? "")).maybeSingle();
    if (!post || !allowed.has(post.org_id)) return json({ error: "Not allowed." }, 403);
    const { data: brand } = post.brand_id ? await admin.from("mkt_brands").select("*").eq("id", post.brand_id).maybeSingle() : { data: null };
    const instruction = String(p.instruction ?? "").trim().slice(0, 1000) || "Make it better: clearer, warmer, more specific.";
    try {
      const { out, usage, model } = await callClaude(client,
        `You write social media posts for a small Melbourne business, managed by Hangr Marketing.\n\n${brand ? brandBlock(brand) : ""}\n\n${VOICE}`,
        `Rewrite this post.\nTopic: ${post.topic ?? ""}\nChannels: ${(post.channels ?? []).join(", ")}\nCurrent caption:\n${post.caption}\n\nWhat to change: ${instruction}`,
        { type: "object", additionalProperties: false, required: ["caption"], properties: { caption: { type: "string" } } }, 4000);
      await log(post.org_id, "rewrite", usage, model, "ok");
      return json({ caption: String(out.caption ?? "").trim(), cost_usd: Number(cost(usage).toFixed(4)) });
    } catch (e) {
      await log(post.org_id, "rewrite", null, MODEL, "error");
      return json({ error: (e as Error).message }, 500);
    }
  }

  if (p.mode !== "plan") return json({ error: "Unknown mode" }, 400);
  const org = String(p.org_id ?? ""), month = String(p.month ?? "");
  if (!allowed.has(org)) return json({ error: "Not allowed." }, 403);
  if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: "Pick a month." }, 400);
  const count = Math.max(1, Math.min(31, Number(p.count) || 12));
  const channels = (Array.isArray(p.channels) ? p.channels : ["facebook", "instagram"]).filter((c: string) => CHANNELS.includes(c));
  const notes = String(p.notes ?? "").trim().slice(0, 3000);
  const { data: brand } = await admin.from("mkt_brands").select("*").eq("id", String(p.brand_id ?? "")).eq("org_id", org).maybeSingle();
  if (!brand) return json({ error: "Pick the brand kit first." }, 400);

  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`, last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const since = new Date(Date.UTC(y, m - 3, 1)).toISOString();
  const [{ data: recent }, { data: drops }, { data: offers }, { data: taken }] = await Promise.all([
    admin.from("mkt_social_posts").select("post_at,topic,caption").eq("org_id", org).eq("brand_id", brand.id).gte("post_at", since).lt("post_at", `${first}T00:00:00+10:00`).order("post_at").limit(60),
    admin.from("mkt_dropbox").select("id,note,files,created_at").eq("org_id", org).eq("status", "new").order("created_at", { ascending: false }).limit(15),
    admin.from("offer_cycles").select("theme,starts_on,ends_on,status").eq("org_id", org).neq("status", "cancelled").lte("starts_on", last).gte("ends_on", first),
    admin.from("mkt_social_posts").select("post_at").eq("org_id", org).eq("brand_id", brand.id).gte("post_at", `${first}T00:00:00+11:00`).lte("post_at", `${last}T23:59:59+10:00`)]);

  const ctx = [
    brandBlock(brand),
    `Month: ${first} to ${last} (Melbourne). Write ${count} posts, spread sensibly across the month (weekdays mostly, the odd Saturday morning), at times locals scroll (7:30, 12:15, 18:30). Mix the topics; no two of the same topic in a row.`,
    `Channels for each post, choose from: ${channels.join(", ")}. Use all of them unless a post doesn't suit one (Google suits store news, services and offers, not team or memes).`,
    (taken ?? []).length ? `Days that already have a post this month (avoid): ${[...new Set((taken ?? []).map((t: any) => new Date(t.post_at).toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" })))].join(", ")}` : "",
    (offers ?? []).length ? `Seasonal themes the business is running this month (texted to customers with codes; mention the theme, never the discount): ${(offers ?? []).map((o: any) => o.theme).join("; ")}` : "",
    (drops ?? []).length ? `News and photos the client sent us (use where they fit; say which in image_idea, e.g. "client photo: ..."):\n${(drops ?? []).map((d: any) => `- ${(d.note || "(photos only)").slice(0, 400)}${(d.files ?? []).length ? ` [${(d.files ?? []).length} file(s)]` : ""}`).join("\n")}` : "",
    (recent ?? []).length ? `Recent posts (don't repeat these ideas or openings):\n${(recent ?? []).map((r: any) => `- ${r.topic ?? ""}: ${String(r.caption).slice(0, 140).replace(/\s+/g, " ")}`).join("\n")}` : "",
    notes ? `Notes from Hangr for this month:\n${notes}` : "",
    `Think about what's happening in Melbourne this month (weather, school holidays, events, public holidays) and what people need cleaned. For each post suggest the picture in image_idea: a real photo the store can take, or "design: ..." for a branded graphic.`,
  ].filter(Boolean).join("\n\n");

  const schema = {
    type: "object", additionalProperties: false, required: ["posts"],
    properties: {
      posts: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["date", "time", "topic", "caption", "channels", "image_idea"],
          properties: {
            date: { type: "string", description: "YYYY-MM-DD within the month" },
            time: { type: "string", description: "HH:MM 24-hour, Melbourne" },
            topic: { type: "string", enum: TOPICS },
            caption: { type: "string" },
            channels: { type: "array", items: { type: "string", enum: channels.length ? channels : CHANNELS } },
            image_idea: { type: "string" },
          },
        },
      },
    },
  };
  try {
    const { out, usage, model } = await callClaude(client,
      `You plan and write a month of social media posts for a small Melbourne business, managed by Hangr Marketing. Hangr checks every post and the business owner approves them before anything goes out.\n\n${VOICE}`,
      ctx, schema, 24000);
    const rows = (out.posts ?? []).map((q: any) => {
      const at = melIso(String(q.date), String(q.time));
      if (!at || q.date < first || q.date > last) return null;
      return { org_id: org, brand_id: brand.id, post_at: at, topic: q.topic, caption: String(q.caption).trim(),
        channels: (q.channels ?? []).filter((c: string) => CHANNELS.includes(c)), image_idea: q.image_idea, source: "claude", created_by: u.user.id };
    }).filter(Boolean);
    const { error: iErr } = rows.length ? await admin.from("mkt_social_posts").insert(rows) : { error: null };
    if (iErr) throw iErr;
    await log(org, "plan", usage, model, "ok");
    return json({ added: rows.length, skipped: (out.posts ?? []).length - rows.length, cost_usd: Number(cost(usage).toFixed(4)) });
  } catch (e) {
    await log(org, "plan", null, MODEL, "error");
    return json({ error: (e as Error).message }, 500);
  }
});
