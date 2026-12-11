// mkt-infographic: Claude writes branded infographics for Hangr Marketing (11 Dec 2026; migration 0107).
// Called from Workroom > Infographics (infographic.js) by Hangr's marketing staff only (platform owner or marketing_staff).
//   {mode:'ideas', brand_id, service}                                 -> 6 infographic ideas (returned, not saved)
//   {mode:'draft', brand_id, service, topic, layout, notes}           -> writes the words, saves a DRAFT mkt_infographics row
//   {mode:'rewrite', id, instruction}                                 -> rewrites one draft in place
// Facts (David, 11 Dec 2026): the brand kit, the blog profile's service notes and the brand's own website pages, plus
// well-established fabric care knowledge. Every fact is returned with its source; 'general' ones must be ticked as
// checked in the Workroom before the infographic can go to the client. No prices, ever (David's rule); no statistics
// unless the website states them. Australian English. Costs are logged in mkt_ai_log (kinds info_*).
// The Anthropic key is the one already in Vault for Hangr Consultant (consultant.config()), as for mkt-social.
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
const LAYOUTS: Record<string, string> = {
  steps: "How it works: 3 to 6 numbered steps, each an icon, a short title (2-5 words) and one sentence.",
  tips: "Tips as cards: 3 to 6 tips, each an icon, a short title and one or two short sentences.",
  dos_donts: "Do and don't: 3 to 5 short 'do' lines and 3 to 5 short 'don't' lines (put them in dos and donts, leave items empty). The columns are headed Do and Don't, so don't start the lines with 'Do' or 'Don't'.",
  schedule: "How often: 3 to 7 rows, each an item (title), an optional short note (text) and how often in 'when' (e.g. 'Once a year', 'Every 6 months', 'End of winter').",
  care_symbols: "Care symbols guide: 6 to 16 care-label symbols chosen from the symbol list; for each give the symbol code, leave title empty (the standard meaning is printed for you) and optionally a short practical tip in text.",
  before_after: "Before and after: two photos supplied by the business; write the title and 2 to 4 short points (items) about what changed. Describe only what the notes say was done.",
};
const ICONS = ["hanger", "shirt", "dress", "suit", "curtain", "blind", "bed", "pillow", "rug", "couch", "drop", "stain", "sponge", "bottle", "thermometer", "washer", "iron", "sun", "wind", "snow", "leaf", "clock", "calendar", "truck", "home", "phone", "check", "cross", "warning", "sparkle", "ruler", "scissors", "needle", "magnifier", "hand", "box", "tag", "heart", "shield", "dust", "people", "star", "fire", "wave", "window", "shoe", "key", "tick"];
const SYMBOLS = ["wash-30", "wash-40", "wash-60", "wash-gentle-30", "wash-hand", "wash-no", "bleach-any", "bleach-oxygen", "bleach-no", "tumble-low", "tumble-normal", "tumble-no", "line-dry", "drip-dry", "dry-flat", "dry-shade", "iron-low", "iron-med", "iron-high", "iron-no", "dryclean-p", "dryclean-f", "dryclean-w", "dryclean-no"];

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
const addUsage = (a: any, b: any) => ({ input_tokens: (a?.input_tokens ?? 0) + (b?.input_tokens ?? 0), output_tokens: (a?.output_tokens ?? 0) + (b?.output_tokens ?? 0) });

const VOICE = `Writing rules:
- Australian English and spelling (colour, fibre, organise, mould). Plain, warm, specific, short. Like a good local business owner explaining it at the counter.
- Infographic text is read at a glance: titles 2-6 words in sentence case (only the first word and names capitalised), item text one sentence of at most 16 words. The whole infographic under about 130 words.
- No AI tells: never "elevate", "delve", "unlock", "game-changer", "seamless", "look no further", "we've got you covered", "whether you're", em dashes, or exclamation marks.
- NEVER mention prices, costs, dollar amounts, discounts, "free", "cheap", "affordable" or "value". Not even "from $".
- Never invent facts: no statistics, percentages, years, awards, guarantees, turnaround times, staff names, customer names or results unless the sources below state them word for word. Numbers you may use: care temperatures and how-often guidance that is well-established care knowledge.
- Care advice must be safe and accurate. When unsure, tell people to bring it in or call rather than try it at home. Never tell people to use bleach, solvents or heat on an unknown stain.
- The business's own process (how it works, what it does) must come ONLY from the website pages, service notes or brand kit. If the sources don't describe a step, leave it out rather than guess.`;

function brandBlock(b: any, pr: any, service: string): string {
  const stores = (Array.isArray(b.stores) ? b.stores : []).map((s: any) => typeof s === "string" ? s : s.name).filter(Boolean);
  const svc = (pr?.services ?? []).find((s: any) => s.name === service);
  return [`Brand: ${b.name}`, b.tagline && `Tagline: ${b.tagline}`, b.tone && `Tone of voice: ${b.tone}`, b.phone && `Phone: ${b.phone}`,
    b.website && `Website: ${b.website}`, stores.length && `Stores: ${stores.join("; ")}`, b.notes && `Brand notes: ${b.notes}`,
    pr?.audience && `Audience: ${pr.audience}`, pr?.strengths && `Strengths: ${pr.strengths}`, pr?.avoid && `Never say: ${pr.avoid}`,
    pr?.cta && `Usual call to action: ${pr.cta}`,
    service && `Service: ${service}${svc?.notes ? `\nService notes from Hangr: ${svc.notes}` : ""}`,
    (pr?.services ?? []).length && `All services: ${(pr.services ?? []).map((s: any) => s.name).join(", ")}`]
    .filter(Boolean).join("\n");
}

// a page's readable text, for Claude to take the business's own facts from
const decode = (s: string) => s.replace(/&#8217;|&rsquo;/g, "'").replace(/&#8211;|&ndash;|&#8212;|&mdash;/g, "-").replace(/&#038;|&amp;/g, "&")
  .replace(/&nbsp;|&#160;/g, " ").replace(/&quot;|&#8220;|&#8221;/g, '"').replace(/&#\d+;/g, " ");
async function pageText(url: string): Promise<string> {
  try {
    const r = await fetch(url, { headers: { "user-agent": "HangrMarketing/1.0 (+https://ops.hangr.au)" }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return "";
    let h = await r.text();
    h = h.replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ");
    const main = h.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? h.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? h;
    return decode(main.replace(/<\/(p|h\d|li|div|br)>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 7000);
  } catch { return ""; }
}
async function sources(brand: any, pr: any, service: string, topic: string) {
  const svc = (pr?.services ?? []).find((s: any) => s.name === service);
  const urls: string[] = [];
  if (svc?.url) urls.push(svc.url);
  const words = String(topic || "").toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3 && !["clean", "cleaning", "your", "with", "what", "when", "how", "works"].includes(w));
  const pages = (pr?.site_pages ?? []).filter((p: any) => p?.url && p.type !== "area");
  for (const p of pages) {
    const hay = `${p.title || ""} ${p.url}`.toLowerCase();
    if (urls.length >= 3) break;
    if (!urls.includes(p.url) && (/faq|how-it-works|process|care/.test(hay) || words.some((w) => hay.includes(w)))) urls.push(p.url);
  }
  const out: { url: string; text: string }[] = [];
  for (const u of urls) { const t = await pageText(u); if (t.length > 200) out.push({ url: u, text: t }); }
  return out;
}

// prices and unsupported numbers: the same rule as the blog builder
const PRICE_RE = /\$\s?\d|\bA?\$|\bprice[sd]?\b|\bpricing\b|\bcost(s|ing)?\b|\bcheap|\baffordable|\bdiscount|\bfree\b|\bfrom \$|\bper cent off|% off|\bvalue for money/i;
function textsOf(c: any): string[] {
  return [c.title, c.subtitle, c.intro, c.footer, c.cta, ...(c.items ?? []).flatMap((i: any) => [i.title, i.text, i.when]), ...(c.dos ?? []), ...(c.donts ?? [])]
    .filter((x) => typeof x === "string" && x.trim());
}
function checkContent(c: any, caption: string, srcText: string): { kind: string; text: string }[] {
  const out: { kind: string; text: string }[] = [];
  for (const t of [...textsOf(c), caption || ""]) {
    if (PRICE_RE.test(t)) out.push({ kind: "price", text: `Mentions price or cost: "${t}"` });
    if (/—|–/.test(t)) out.push({ kind: "style", text: `Dash in: "${t}"` });
    for (const n of t.replace(/\(?0\d\)?[\s\d]{8,}/g, " ").match(/\d+(\.\d+)?\s?%|\b\d{2,}\b/g) ?? []) {
      if (/°|degrees/.test(t) || /^(30|40|60|110|150|200)$/.test(n)) continue;
      if (!srcText.includes(n.replace(/\s/g, ""))) out.push({ kind: "number", text: `Number "${n}" isn't in the website text; check it: "${t}"` });
    }
  }
  return out;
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
  if (res.stop_reason === "refusal") throw new Error("Claude declined to write this one. Try a different topic.");
  if (res.stop_reason === "max_tokens") throw new Error("The answer was cut off. Try a shorter brief.");
  const text = (res.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  return { out: JSON.parse(text), usage: res.usage, model: res.model ?? MODEL };
}

const ITEM = {
  type: "object", additionalProperties: false, required: ["icon", "title", "text", "when", "symbol"],
  properties: {
    icon: { type: "string", enum: ICONS }, title: { type: "string" }, text: { type: "string" },
    when: { type: "string", description: "schedule layout only, else empty" },
    symbol: { type: "string", enum: ["", ...SYMBOLS], description: "care_symbols layout only, else empty" },
  },
};
const DRAFT_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["title", "subtitle", "intro", "items", "dos", "donts", "footer", "cta", "caption", "alt_text", "sources"],
  properties: {
    title: { type: "string" }, subtitle: { type: "string" }, intro: { type: "string", description: "one short sentence or empty" },
    items: { type: "array", items: ITEM }, dos: { type: "array", items: { type: "string" } }, donts: { type: "array", items: { type: "string" } },
    footer: { type: "string", description: "a short note at the bottom, e.g. 'If in doubt, bring it in.' or empty" },
    cta: { type: "string", description: "3-6 words, e.g. 'Book a curtain clean'" },
    caption: { type: "string", description: "a 30-80 word social caption to post with the infographic, same rules, ending with a simple next step" },
    alt_text: { type: "string", description: "one or two plain sentences describing the infographic for screen readers and blogs" },
    sources: {
      type: "array", description: "every factual claim in the infographic and where it came from",
      items: {
        type: "object", additionalProperties: false, required: ["claim", "source", "url"],
        properties: {
          claim: { type: "string" }, source: { type: "string", enum: ["website", "service_notes", "brand", "general"] },
          url: { type: "string", description: "the website page it came from, else empty" },
        },
      },
    },
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let p: any;
  try { p = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
  const sb = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: ud, error: uErr } = await sb.auth.getUser();
  if (uErr || !ud?.user) return json({ error: "Sign in first." }, 401);
  const { data: clients, error: wErr } = await sb.rpc("mkt_workroom");
  if (wErr) return json({ error: wErr.message }, 403);
  const allowed = new Set((clients ?? []).map((c: any) => c.org_id));
  const uid = ud.user.id;

  let key: string;
  try { key = await anthropicKey(); } catch { return json({ error: "AI key not configured" }, 500); }
  const client = new Anthropic({ apiKey: key });
  const log = (org: string, kind: string, usage: any, model: string, status: string) =>
    admin.from("mkt_ai_log").insert({ org_id: org, user_id: uid, kind, model, status,
      input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null, cost_usd: Number(cost(usage).toFixed(4)) });

  // the brand (and the draft, for rewrite)
  let g: any = null;
  if (p.mode === "rewrite") {
    const { data } = await admin.from("mkt_infographics").select("*").eq("id", String(p.id ?? "")).maybeSingle();
    g = data;
    if (!g || !allowed.has(g.org_id)) return json({ error: "Not allowed." }, 403);
  }
  const brandId = g ? g.brand_id : String(p.brand_id ?? "");
  const { data: brand } = await admin.from("mkt_brands").select("*").eq("id", brandId).maybeSingle();
  if (!brand || !allowed.has(brand.org_id)) return json({ error: "Pick a brand first." }, 403);
  if (/wheelie/i.test(brand.name)) return json({ error: "Wheelie Bathrooms isn't part of Hangr Marketing." }, 400);
  const { data: prof } = await admin.from("mkt_blog_profiles").select("*").eq("brand_id", brand.id).maybeSingle();
  const service = String(g ? g.service ?? "" : p.service ?? "").slice(0, 200);

  if (p.mode === "ideas") {
    const { data: done } = await admin.from("mkt_infographics").select("topic,layout").eq("brand_id", brand.id).neq("status", "archived").limit(80);
    const src = await sources(brand, prof, service, "");
    const schema = {
      type: "object", additionalProperties: false, required: ["ideas"],
      properties: { ideas: { type: "array", items: { type: "object", additionalProperties: false, required: ["topic", "layout", "why"],
        properties: { topic: { type: "string" }, layout: { type: "string", enum: Object.keys(LAYOUTS) }, why: { type: "string" } } } } },
    };
    try {
      const { out, usage, model } = await callClaude(client,
        `You plan infographics for a small Melbourne business, made by Hangr Marketing. Infographics should be genuinely useful to customers (how it works, care guides, stain first aid, how often to clean things, care labels) and lead naturally to the business's service.\n\n${VOICE}`,
        [brandBlock(brand, prof, service),
          `Layouts available:\n${Object.entries(LAYOUTS).map(([k, v]) => `- ${k}: ${v}`).join("\n")}`,
          src.length ? `The brand's website pages:\n${src.map((s) => `=== ${s.url}\n${s.text.slice(0, 3000)}`).join("\n\n")}` : "",
          (done ?? []).length ? `Already made (don't repeat):\n${(done ?? []).map((d: any) => `- ${d.topic} (${d.layout})`).join("\n")}` : "",
          `Suggest 6 infographic ideas${service ? ` for ${service}` : ""}. Mix the layouts. Avoid before_after unless the business has said it has photos. 'why' is one sentence on why customers would save or share it.`]
          .filter(Boolean).join("\n\n"), schema, 6000);
      await log(brand.org_id, "info_ideas", usage, model, "ok");
      return json({ ideas: out.ideas ?? [], cost_usd: Number(cost(usage).toFixed(4)) });
    } catch (e) {
      await log(brand.org_id, "info_ideas", null, MODEL, "error");
      return json({ error: (e as Error).message }, 500);
    }
  }

  if (p.mode !== "draft" && p.mode !== "rewrite") return json({ error: "Unknown mode" }, 400);
  const layout = g ? g.layout : String(p.layout ?? "steps");
  if (!LAYOUTS[layout]) return json({ error: "Pick a layout." }, 400);
  const topic = (g ? g.topic : String(p.topic ?? "")).trim().slice(0, 300);
  if (!topic) return json({ error: "Say what the infographic is about." }, 400);
  const notes = String(g ? g.notes ?? "" : p.notes ?? "").trim().slice(0, 3000);
  const src = await sources(brand, prof, service, topic);
  const srcText = src.map((s) => s.text).join("\n") + "\n" + [brand.phone, String(brand.phone || "").replace(/\D/g, ""), brand.website, prof?.strengths, prof?.audience, brand.notes, brand.tagline,
    ...(prof?.services ?? []).map((s: any) => s.notes)].filter(Boolean).join("\n");

  const system = `You write branded infographics for a small Melbourne business, made by Hangr Marketing. Hangr checks every fact before the business owner approves it.\n\n${VOICE}\n\nIcons you can use: ${ICONS.join(", ")}. Pick the icon that best matches each item.${layout === "care_symbols" ? `\nCare symbol codes (ISO 3758): ${SYMBOLS.join(", ")}.` : ""}\n\nIn 'sources', list every factual claim: 'website' with the page URL when a website page says it, 'service_notes' or 'brand' when those say it, otherwise 'general' (well-established care knowledge, which Hangr will check). Don't include claims you can't support.`;
  const base = [brandBlock(brand, prof, service),
    src.length ? `The brand's own website pages (the only source for what the business does and how):\n${src.map((s) => `=== ${s.url}\n${s.text}`).join("\n\n")}` : "No website pages could be read; describe the business's process only from the service notes and brand kit.",
    `Layout: ${layout}. ${LAYOUTS[layout]}`,
    `Topic: ${topic}`,
    notes ? `Notes from Hangr:\n${notes}` : "",
    g ? `Current draft:\n${JSON.stringify({ ...g.content, caption: g.caption, alt_text: g.alt_text })}\n\nWhat to change: ${String(p.instruction ?? "").trim().slice(0, 1000) || "Make it clearer and more useful."}` : ""]
    .filter(Boolean).join("\n\n");

  try {
    let usage: any = null, model = MODEL, out: any = null, checks: any[] = [], feedback = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = await callClaude(client, system, base + feedback, DRAFT_SCHEMA, 12000);
      usage = addUsage(usage, r.usage); model = r.model; out = r.out;
      checks = checkContent(out, out.caption, srcText);
      const hard = checks.filter((c) => c.kind === "price" || c.kind === "style");
      if (!hard.length) break;
      feedback = `\n\nYour last draft broke these rules; fix them:\n${hard.map((c) => `- ${c.text}`).join("\n")}`;
    }
    const items = (out.items ?? []).map((i: any) => ({ icon: i.icon || "", title: i.title || "", text: i.text || "", when: i.when || "", symbol: i.symbol || "" }))
      .filter((i: any) => layout === "care_symbols" ? SYMBOLS.includes(i.symbol) : (i.title || i.text));
    const content = { title: out.title, subtitle: out.subtitle, intro: out.intro, items, dos: out.dos ?? [], donts: out.donts ?? [],
      footer: out.footer, cta: out.cta, ...(layout === "dos_donts" ? { do_title: "Do", dont_title: "Don’t" } : {}),
      ...(layout === "before_after" ? { before_label: g?.content?.before_label || "Before", after_label: g?.content?.after_label || "After" } : {}) };
    const srcRows = (out.sources ?? []).map((s: any) => ({ claim: s.claim, source: s.source, url: s.url || "", ok: s.source !== "general" }));
    const c = Number(cost(usage).toFixed(4));
    let id = g?.id;
    if (g) {
      const { error } = await admin.from("mkt_infographics").update({ content, caption: out.caption, alt_text: out.alt_text, sources: srcRows, checks,
        status: "draft", cost_usd: Number(((g.cost_usd ?? 0) + c).toFixed(4)), updated_at: new Date().toISOString() }).eq("id", g.id);
      if (error) throw error;
    } else {
      const { data: row, error } = await admin.from("mkt_infographics").insert({ org_id: brand.org_id, brand_id: brand.id, service: service || null,
        topic, layout, content, caption: out.caption, alt_text: out.alt_text, sources: srcRows, checks, notes: notes || null, cost_usd: c, created_by: uid })
        .select("id").single();
      if (error) throw error;
      id = row.id;
    }
    await log(brand.org_id, g ? "info_rewrite" : "info_draft", usage, model, "ok");
    return json({ id, checks, pages_read: src.map((s) => s.url), cost_usd: c });
  } catch (e) {
    await log(brand.org_id, g ? "info_rewrite" : "info_draft", null, MODEL, "error");
    return json({ error: (e as Error).message }, 500);
  }
});
