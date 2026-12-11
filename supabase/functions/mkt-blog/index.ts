// mkt-blog: SEO blog builder for Hangr Marketing (11 Dec 2026; migration 0103; AIOS plans/2026-12-11-hangr-marketing.md).
// Workroom only (platform owner or marketing_staff, through mkt_workroom()). Modes:
//   {mode:'refresh', brand_id}                         -> reads the brand's site (WordPress REST, else sitemap): pages for
//                                                         internal links, services and suburbs (only if blank), past posts
//                                                         (imported for the sameness check), and seeds keywords
//   {mode:'suggest', brand_id, notes}                  -> Claude offers 5 topics on keywords the brand hasn't covered
//   {mode:'draft', brand_id, idea_id | topic+keyword, notes, publish_at} -> a full post, SEO-checked and checked for
//                                                         sameness against every post of every brand; redone up to twice
//   {mode:'rewrite', post_id, instruction}             -> redoes a draft in place, same checks
//   {mode:'similar', post_id}                          -> re-runs the sameness check after hand edits
// Never publishes anything. Prices are never quoted (David, 11 Dec 2026). Costs go to mkt_ai_log.
// The Anthropic key is the one in Vault for Hangr Consultant (consultant.config()), as for mkt-social.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";
import { blogCheck, sameness } from "./check.js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });

const MODEL = "claude-opus-5-5";
const PRICE = { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 }; // US$ per million tokens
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
const addUsage = (a: any, b: any) => ({ input_tokens: (a?.input_tokens ?? 0) + (b?.input_tokens ?? 0), output_tokens: (a?.output_tokens ?? 0) + (b?.output_tokens ?? 0),
  cache_read_input_tokens: (a?.cache_read_input_tokens ?? 0) + (b?.cache_read_input_tokens ?? 0), cache_creation_input_tokens: (a?.cache_creation_input_tokens ?? 0) + (b?.cache_creation_input_tokens ?? 0) });

const STYLES = ["practical step-by-step guide", "common myths, then what's true", "answers the questions customers ask at the counter",
  "a checklist people can save", "compare the options honestly (home vs professional, this fabric vs that)", "seasonal guide tied to Melbourne's weather and calendar",
  "what actually happens behind the scenes, step by step", "a local guide for one suburb or area, centred on the service", "signs it's time, and what to do about it",
  "how to choose (what to look for, what to ask)"];

const VOICE = `House rules for every word:
- Australian English and spelling. Plain, warm, specific; short sentences (aim for 12-18 words); short paragraphs (2-4 sentences).
- Write like the business's own expert at the counter, not a content agency. Concrete detail beats general claims.
- Never use: elevate, delve, unlock, game-changer, seamless, look no further, "we've got you covered", "in today's fast-paced", tapestry, testament, navigate, unleash, embark, realm, bustling, nestled. No em dashes (use commas, colons or full stops). No rhetorical question as the opening line.
- NEVER mention a price, dollar amount, discount or "cheap"/"cheapest". Say "ask for a quote" or "call us" instead.
- Never invent facts: no made-up years, awards, statistics, staff names, customer names or stories presented as real. Only use facts in the business profile and brand kit. General fabric-care knowledge is fine if accurate and safe; when in doubt, tell people to bring it in.`;

function brandBlock(b: any, pr: any): string {
  const stores = (Array.isArray(b.stores) ? b.stores : []).map((s: any) => typeof s === "string" ? s : [s.name, s.address].filter(Boolean).join(", ")).filter(Boolean);
  const svcs = (pr?.services ?? []).map((s: any) => `${s.name}${s.notes ? ` (${s.notes})` : ""}`);
  return [`Business: ${b.name}`, b.tagline && `Tagline: ${b.tagline}`, b.tone && `Tone of voice: ${b.tone}`,
    b.phone && `Phone: ${b.phone}`, (pr?.site_url || b.website) && `Website: ${pr?.site_url || b.website}`, stores.length && `Stores: ${stores.join("; ")}`,
    svcs.length && `Services: ${svcs.join("; ")}`, pr?.home_suburbs?.length && `Store suburbs: ${pr.home_suburbs.join(", ")}`,
    pr?.suburbs?.length && `Suburbs served: ${pr.suburbs.slice(0, 60).join(", ")}`, pr?.audience && `Customers: ${pr.audience}`,
    pr?.strengths && `What makes them different: ${pr.strengths}`, pr?.avoid && `Never say or do: ${pr.avoid}`,
    pr?.cta && `Preferred call to action: ${pr.cta}`, b.notes && `Notes: ${b.notes}`].filter(Boolean).join("\n");
}

async function callClaude(client: Anthropic, system: string, user: string, schema: Record<string, unknown>, maxTokens: number) {
  const res: any = await client.beta.messages.stream({
    model: MODEL, max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    system: [{ type: "text", text: system }],
    messages: [{ role: "user", content: user }],
  } as any).finalMessage();
  if (res.stop_reason === "refusal") throw new Error("Claude declined to write this one. Try a different topic.");
  if (res.stop_reason === "max_tokens") throw new Error("The answer was cut off. Try again.");
  const text = (res.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  return { out: JSON.parse(text), usage: res.usage, model: res.model ?? MODEL };
}

// ---------- reading a site ----------
const SKIP = /(thank|thanks|login|privacy|terms|cart|checkout|my-account|wp-admin|feed|\/tag\/|\/author\/|\/category\/|sitemap|cookie)/i;
const AREA = /\/(locations|areas-we-serve|area|suburbs|service-areas|service-area)\/([^/]+)\/?$/i;
const SVC = /\/services?\/([^/]+)\/?$/i;
const decode = (s: string) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&#8217;|&rsquo;/g, "'").replace(/&#8211;|&ndash;/g, "-").replace(/&#038;|&amp;/g, "&")
  .replace(/&#8220;|&#8221;|&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&#\d+;/g, " ").replace(/\s+/g, " ").trim();
const titleCase = (s: string) => s.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
function htmlToMd(html: string): string {
  return String(html || "").replace(/\r/g, "")
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_m, t) => `\n\n## ${decode(t)}\n\n`).replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_m, t) => `\n\n### ${decode(t)}\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, t) => `\n- ${decode(t)}`).replace(/<\/p>|<br\s*\/?>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ").replace(/&#8217;|&rsquo;/g, "'").replace(/&amp;|&#038;/g, "&").replace(/&nbsp;/g, " ").replace(/&#\d+;/g, " ")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
}
async function getJson(u: string) {
  const r = await fetch(u, { headers: { "user-agent": "HangrMarketing/1.0 (+https://ops.hangr.au)" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status}`);
  return { data: await r.json(), pages: Number(r.headers.get("x-wp-totalpages") || 1) };
}
async function wpAll(site: string, type: string, fields: string) {
  const out: any[] = [];
  for (let p = 1; p <= 5; p++) {
    const { data, pages } = await getJson(`${site}/wp-json/wp/v2/${type}?per_page=100&page=${p}&_fields=${fields}`);
    out.push(...(data as any[]));
    if (p >= pages) break;
  }
  return out;
}
async function readSite(site: string) {
  try {
    const [pages, posts] = await Promise.all([wpAll(site, "pages", "link,title"), wpAll(site, "posts", "link,title,slug,date,content")]);
    return { kind: "wordpress", pages: pages.map((p) => ({ url: p.link, title: decode(p.title?.rendered) })), posts };
  } catch {
    const r = await fetch(`${site}/sitemap.xml`, { signal: AbortSignal.timeout(20000) });
    const xml = r.ok ? await r.text() : "";
    let locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    if (locs.some((l) => /\.xml$/.test(l))) {
      const subs = await Promise.all(locs.filter((l) => /\.xml$/.test(l)).slice(0, 8).map((l) => fetch(l, { signal: AbortSignal.timeout(20000) }).then((x) => x.ok ? x.text() : "").catch(() => "")));
      locs = subs.flatMap((s) => [...s.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()));
    }
    return { kind: "sitemap", pages: locs.map((u) => ({ url: u, title: titleCase(u.replace(/\/+$/, "").split("/").pop() || "Home") })), posts: [] as any[] };
  }
}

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
  const userId = ud.user.id;

  // the post (for rewrite / similar) or the brand
  let post: any = null;
  if (p.post_id) {
    const { data } = await admin.from("mkt_blog_posts").select("*").eq("id", String(p.post_id)).maybeSingle();
    post = data;
    if (!post || !allowed.has(post.org_id)) return json({ error: "Not allowed." }, 403);
  }
  const brandId = post?.brand_id ?? String(p.brand_id ?? "");
  const { data: brand } = await admin.from("mkt_brands").select("*").eq("id", brandId).maybeSingle();
  if (!brand || !allowed.has(brand.org_id)) return json({ error: "Pick a brand." }, 403);
  const org = brand.org_id;
  let { data: prof } = await admin.from("mkt_blog_profiles").select("*").eq("brand_id", brand.id).maybeSingle();
  const site = String(prof?.site_url || brand.website || "").replace(/\/+$/, "");
  const ctxCheck = () => ({ site, pages: prof?.site_pages ?? [], suburbs: prof?.suburbs ?? [] });

  // every post of every brand (Hangr-wide) for the sameness check
  const allPosts = async () => {
    const { data } = await admin.from("mkt_blog_posts").select("id,brand_id,title,body_md,target_keyword,org_id,mkt_brands(name)").neq("status", "cancelled").limit(3000);
    return (data ?? []).map((r: any) => ({ ...r, brand: r.mkt_brands?.name }));
  };

  // ---------------- refresh ----------------
  if (p.mode === "refresh") {
    if (!site) return json({ error: "Put the website address in the brand kit or blog profile first." }, 400);
    let s;
    try { s = await readSite(site); } catch (e) { return json({ error: `Couldn't read ${site}: ${(e as Error).message}` }, 502); }
    const pages = s.pages.filter((x) => x.url && !SKIP.test(x.url)).map((x) => {
      const type = AREA.test(x.url) ? "area" : SVC.test(x.url) ? "service" : "page";
      return { url: x.url.replace(/\/?$/, "/"), title: x.title || titleCase(x.url.split("/").filter(Boolean).pop() || ""), type };
    });
    const postPages = s.posts.map((x: any) => ({ url: x.link, title: decode(x.title?.rendered), type: "post" }));
    const areaSubs = [...new Set(pages.filter((x) => x.type === "area").map((x) => titleCase((x.url.match(AREA)?.[2] || "").toLowerCase())))].filter(Boolean);
    const svcFromSite = pages.filter((x) => x.type === "service").map((x) => ({ name: x.title.replace(/\s*[|\-–].*$/, "").trim(), url: x.url, notes: "" })).filter((x) => x.name);
    const storeSubs = (Array.isArray(brand.stores) ? brand.stores : []).map((x: any) => typeof x === "string" ? x : x.name).filter(Boolean);
    const row: any = {
      brand_id: brand.id, org_id: org, site_url: site, site_pages: [...pages, ...postPages], pages_refreshed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      post_url_pattern: prof?.post_url_pattern || (s.kind === "wordpress" ? "{site}/{slug}/" : "{site}/blog/{slug}/"),
    };
    if (!prof?.suburbs?.length && areaSubs.length) row.suburbs = areaSubs;
    if (!prof?.home_suburbs?.length && storeSubs.length) row.home_suburbs = storeSubs.filter((x: string) => !/butler|route/i.test(x));
    if (!(prof?.services ?? []).length && svcFromSite.length) row.services = svcFromSite;
    const { data: saved, error: pErr } = await admin.from("mkt_blog_profiles").upsert(row).select().single();
    if (pErr) return json({ error: pErr.message }, 500);
    prof = saved;

    // past posts from the site, for the sameness check and the "don't repeat" list
    let imported = 0;
    if (s.posts.length) {
      await admin.from("mkt_blog_posts").delete().eq("brand_id", brand.id).eq("source", "site");
      const rows = s.posts.map((x: any) => ({ org_id: org, brand_id: brand.id, source: "site", status: "imported", title: decode(x.title?.rendered).slice(0, 300),
        slug: x.slug, url: x.link, published_at: x.date ? new Date(x.date + "+10:00").toISOString() : null, body_md: htmlToMd(x.content?.rendered).slice(0, 60000), created_by: userId }));
      for (let i = 0; i < rows.length; i += 50) { const { error } = await admin.from("mkt_blog_posts").insert(rows.slice(i, i + 50)); if (!error) imported += Math.min(50, rows.length - i); }
    }

    // keywords: each service on its own (+ Melbourne), and each service x suburb; store suburbs first
    const svcs = (prof.services ?? []).map((x: any) => String(x.name || "").toLowerCase().replace(/\s*&\s*/g, " and ").replace(/[,/]+/g, " ").replace(/\s+services?$/, "").replace(/\s+/g, " ").trim()).filter(Boolean);
    const subs: string[] = prof.suburbs ?? [];
    const home = new Set((prof.home_suburbs ?? []).map((x: string) => x.toLowerCase()));
    const kws: any[] = [];
    for (const sv of svcs) {
      kws.push({ org_id: org, brand_id: brand.id, keyword: `${sv} melbourne`, kind: "service", priority: 1 });
      subs.forEach((su, i) => kws.push({ org_id: org, brand_id: brand.id, keyword: `${sv} ${su.toLowerCase()}`, kind: "service_suburb", priority: home.has(su.toLowerCase()) ? 1 : i < 12 ? 2 : 3 }));
    }
    let added = 0;
    for (let i = 0; i < kws.length; i += 300) {
      const { data } = await admin.from("mkt_blog_keywords").upsert(kws.slice(i, i + 300), { onConflict: "brand_id,keyword", ignoreDuplicates: true }).select("id");
      added += (data ?? []).length;
    }
    return json({ kind: s.kind, pages: pages.length, posts_imported: imported, suburbs: (prof.suburbs ?? []).length, services: (prof.services ?? []).length, keywords_added: added });
  }

  let key: string;
  try { key = await anthropicKey(); } catch { return json({ error: "AI key not configured" }, 500); }
  const client = new Anthropic({ apiKey: key });
  const log = (kind: string, usage: any, model: string, status: string) =>
    admin.from("mkt_ai_log").insert({ org_id: org, user_id: userId, kind, model, status,
      input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null, cost_usd: Number(cost(usage).toFixed(4)) });

  if (!prof) return json({ error: "Set up the blog profile first: press 'Read the website'." }, 400);

  // what this brand (and its sister brands) has already published, newest first
  const { data: own } = await admin.from("mkt_blog_posts").select("title,target_keyword,topic_brief,status,created_at").eq("brand_id", brand.id).neq("status", "cancelled").order("created_at", { ascending: false }).limit(200);
  const { data: sisters } = await admin.from("mkt_blog_posts").select("title,mkt_brands(name)").eq("org_id", org).neq("brand_id", brand.id).neq("status", "cancelled").order("created_at", { ascending: false }).limit(120);
  const usedKw = new Set((own ?? []).map((r: any) => String(r.target_keyword || "").toLowerCase()).filter(Boolean));
  const avoidBlock = [
    (own ?? []).length ? `This business's existing posts (never repeat these topics or titles; find a fresh angle):\n${(own ?? []).map((r: any) => `- ${r.title}${r.target_keyword ? ` [${r.target_keyword}]` : ""}`).join("\n")}` : "",
    (sisters ?? []).length ? `Posts by sister brands in the same group (must not overlap or copy):\n${(sisters ?? []).map((r: any) => `- ${r.mkt_brands?.name}: ${r.title}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  // ---------------- suggest ----------------
  if (p.mode === "suggest") {
    const { data: kwRows } = await admin.from("mkt_blog_keywords").select("keyword,kind,priority").eq("brand_id", brand.id).eq("skip", false).order("priority").limit(2000);
    const free = (kwRows ?? []).filter((k: any) => !usedKw.has(k.keyword.toLowerCase()));
    const pick = [...free.filter((k: any) => k.priority === 1), ...free.filter((k: any) => k.priority === 2).sort(() => Math.random() - 0.5).slice(0, 40),
      ...free.filter((k: any) => k.priority === 3).sort(() => Math.random() - 0.5).slice(0, 20)].slice(0, 90);
    const [{ data: ideas }, { data: drops }, { data: audit }] = await Promise.all([
      admin.from("mkt_blog_ideas").select("id,kind,idea,source").eq("org_id", org).eq("status", "new").in("source", ["client", "hangr"]).or(`brand_id.is.null,brand_id.eq.${brand.id}`).order("created_at", { ascending: false }).limit(20),
      admin.from("mkt_dropbox").select("note,created_at").eq("org_id", org).eq("status", "new").not("note", "is", null).order("created_at", { ascending: false }).limit(10),
      admin.from("mkt_seo_audits").select("issues,mkt_sites!inner(url)").eq("org_id", org).ilike("mkt_sites.url", `%${site.replace(/^https?:\/\/(www\.)?/, "")}%`).order("run_at", { ascending: false }).limit(1)]);
    const auditLines = Object.values(audit?.[0]?.issues ?? {}).flat().map((x: any) => String(x).slice(0, 260)).slice(0, 8);
    const ctx = [brandBlock(brand, prof), avoidBlock,
      pick.length ? `Keywords not yet covered (choose from these where you can; you may refine the wording to how people really search):\n${pick.map((k: any) => `- ${k.keyword}`).join("\n")}` : "",
      (prof.gsc_queries ?? []).length ? `Searches that already find the site (Google Search Console):\n${(prof.gsc_queries as any[]).slice(0, 40).map((q: any) => `- ${q.query ?? q}`).join("\n")}` : "",
      (ideas ?? []).length ? `Ideas from the business itself (use at least one if any are usable; give its id in idea_ref):\n${(ideas ?? []).map((i: any) => `- id ${i.id} (${i.kind}): ${String(i.idea).slice(0, 400)}`).join("\n")}` : "",
      (drops ?? []).length ? `Recent news the business sent us:\n${(drops ?? []).map((d: any) => `- ${String(d.note).slice(0, 300)}`).join("\n")}` : "",
      auditLines.length ? `From the latest SEO audit of the site:\n${auditLines.map((x) => `- ${x}`).join("\n")}` : "",
      p.notes ? `Notes from Hangr: ${String(p.notes).slice(0, 2000)}` : "",
      `Today is ${new Date().toLocaleDateString("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "long", year: "numeric" })} in Melbourne. Suggest 5 blog posts that would each win a real local Google search and bring in work. Each must target a different keyword, be clearly different from every existing post above, and suit the season where it helps. target_keyword must be the exact phrase a real person types into Google (e.g. \"leather jacket cleaning melbourne\", \"how to get mould off curtains\"), never a page name or list: no '&', commas or slashes. Mix: at least one local (suburb) post, one answering a question people type into Google, one about a service. Never involve prices.`,
    ].filter(Boolean).join("\n\n");
    const schema = { type: "object", additionalProperties: false, required: ["ideas"], properties: { ideas: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["title_idea", "target_keyword", "related_keywords", "angle", "why", "kind", "idea_ref"],
      properties: { title_idea: { type: "string" }, target_keyword: { type: "string" }, related_keywords: { type: "array", items: { type: "string" } },
        angle: { type: "string", description: "one or two sentences: what the post covers and its shape" }, why: { type: "string", description: "why it should rank and bring in work" },
        kind: { type: "string", enum: ["suburb", "service", "event", "question", "news", "other"] }, idea_ref: { type: "string", description: "id of the business's idea used, or empty" } } } } } };
    try {
      const { out, usage, model } = await callClaude(client, `You are the SEO strategist for Hangr Marketing, planning blog posts for a small Melbourne business.\n\n${VOICE}`, ctx, schema, 6000);
      const existing = [...(own ?? []), ...((sisters ?? []) as any[])];
      const rows = (out.ideas ?? []).filter((i: any) => !usedKw.has(String(i.target_keyword).toLowerCase()))
        .filter((i: any) => !sameness({ title: i.title_idea, body_md: "" }, existing.map((e: any) => ({ title: e.title, body_md: "" }))).too_close)
        .map((i: any) => ({ org_id: org, brand_id: brand.id, kind: i.kind, idea: i.title_idea, keyword: String(i.target_keyword).toLowerCase(), angle: i.angle,
          why: [i.why, (i.related_keywords ?? []).length ? `Related: ${(i.related_keywords ?? []).join(", ")}` : ""].filter(Boolean).join("\n"),
          source: "claude", hangr_note: /^[0-9a-f-]{36}$/.test(String(i.idea_ref || "")) ? `from idea ${i.idea_ref}` : null, created_by: userId }));
      const { data: ins, error } = rows.length ? await admin.from("mkt_blog_ideas").insert(rows).select("id") : { data: [], error: null };
      if (error) throw error;
      await log("blog_suggest", usage, model, "ok");
      return json({ added: (ins ?? []).length, dropped: (out.ideas ?? []).length - rows.length, cost_usd: Number(cost(usage).toFixed(4)) });
    } catch (e) {
      await log("blog_suggest", null, MODEL, "error");
      return json({ error: (e as Error).message }, 500);
    }
  }

  // ---------------- draft / rewrite / similar ----------------
  if (p.mode === "similar") {
    const sim = sameness(post, await allPosts());
    await admin.from("mkt_blog_posts").update({ similarity: sim, updated_at: new Date().toISOString() }).eq("id", post.id);
    return json({ similarity: sim });
  }
  if (p.mode !== "draft" && p.mode !== "rewrite") return json({ error: "Unknown mode" }, 400);
  if (p.mode === "rewrite" && !post) return json({ error: "Pick a post." }, 400);
  if (p.mode === "rewrite" && !["draft", "changes"].includes(post.status)) return json({ error: "Only a draft, or one the client asked to change, can be rewritten." }, 400);

  let idea: any = null;
  if (p.mode === "draft" && p.idea_id) {
    const { data } = await admin.from("mkt_blog_ideas").select("*").eq("id", String(p.idea_id)).eq("org_id", org).maybeSingle();
    idea = data;
  }
  const keyword = String(post?.target_keyword || p.target_keyword || idea?.keyword || "").trim().toLowerCase();
  const topic = String(p.topic || idea?.idea || post?.title || "").trim();
  if (!keyword && !topic) return json({ error: "Pick a topic or a keyword." }, 400);
  if (p.mode === "draft" && keyword && usedKw.has(keyword) && !p.force) return json({ error: `This brand already has a post on "${keyword}". Pick another keyword, or tick 'write it anyway'.` }, 409);

  const recentStyles = (own ?? []).map((r: any) => String(r.topic_brief || "").match(/Style: ([^\n]+)/)?.[1]).filter(Boolean).slice(0, 4);
  const style = post?.topic_brief?.match(/Style: ([^\n]+)/)?.[1] || (STYLES.filter((x) => !recentStyles.includes(x)).sort(() => Math.random() - 0.5)[0] ?? STYLES[0]);
  const pagesList = (prof.site_pages ?? []) as any[];
  const linkable = [...pagesList.filter((x) => x.type === "service"), ...pagesList.filter((x) => x.type === "page").slice(0, 25),
    ...pagesList.filter((x) => x.type === "area").filter((x) => !keyword || keyword.split(" ").some((w: string) => x.url.toLowerCase().includes(w)) || Math.random() < 0.25).slice(0, 25),
    ...pagesList.filter((x) => x.type === "post").slice(0, 15)];
  const brief = [`Topic: ${topic}`, keyword && `Target keyword: ${keyword}`, idea?.angle && `Angle: ${idea.angle}`, `Style: ${style}`, p.notes && `Notes: ${String(p.notes).slice(0, 1500)}`].filter(Boolean).join("\n");

  const schema = { type: "object", additionalProperties: false,
    required: ["title", "meta_description", "slug", "target_keyword", "related_keywords", "suburbs", "body_md", "faq", "cta", "social_caption", "google_caption", "image_idea"],
    properties: {
      title: { type: "string", description: "the H1 and SEO title, 40-58 characters, contains the target keyword near the start" },
      meta_description: { type: "string", description: "130-150 characters, contains the keyword, ends with a reason to click" },
      slug: { type: "string", description: "lowercase-hyphenated, 3-6 words, contains the keyword" },
      target_keyword: { type: "string" }, related_keywords: { type: "array", items: { type: "string" } }, suburbs: { type: "array", items: { type: "string" } },
      body_md: { type: "string", description: "the post body in markdown, WITHOUT the H1" },
      faq: { type: "array", items: { type: "object", additionalProperties: false, required: ["q", "a"], properties: { q: { type: "string" }, a: { type: "string" } } } },
      cta: { type: "string", description: "closing call to action sentence, in the brand voice, with a markdown link to the contact/quote page if listed" },
      social_caption: { type: "string", description: "Facebook/Instagram post sharing the blog: 40-90 words, a hook from the post, no link (added later), up to 3 local hashtags" },
      google_caption: { type: "string", description: "Google Business Profile post: 60-120 words, plain, no hashtags, no link (added later)" },
      image_idea: { type: "string", description: "the hero picture to use: a real photo the business can take, or 'design: ...'" },
    } };
  const rules = `Write one blog post.
- Body: 900 to 1,300 words. At least 4 H2 sections (## ), H3s (### ) only inside an H2. Do not include the H1 in the body.
- If the target keyword reads like a page name rather than a real search (e.g. has '&' or a comma), set target_keyword to the natural phrase people search for and use that.
- The first paragraph is 2-3 sentences and uses the target keyword in its first or second sentence, worded the way a person would say it: small words may be added ("mould treatment in Melbourne", "blind cleaning for South Yarra apartments"). Never jam the bare phrase into a sentence where it reads awkwardly. Use the keyword naturally 3-6 times in all, and the related keywords where they fit. One H2 includes the main words of the keyword.
- Mention 2-4 suburbs or areas the business serves where it reads naturally (Melbourne context), never as a keyword list.
- 2 to 4 internal links in markdown [text](url), using ONLY full URLs from the list of the business's pages below, with descriptive link text (never "click here"). At least one to a service page. No links to any other website.
- Use bullet lists where they help. No tables, images or HTML.
- 4 or 5 FAQ questions people genuinely type into Google, each answered in 2-3 sentences; don't repeat body sentences word for word.
- Shape the post as: ${style}. Open differently from the business's other posts. The title, structure and examples must be clearly different from every existing post listed.`;
  const system = `You are the senior SEO writer for Hangr Marketing, writing blog posts for a small Melbourne business. Hangr checks every post and the business owner approves it before it goes on the website.\n\n${VOICE}`;
  const ctxBase = [brandBlock(brand, prof), avoidBlock,
    `The business's web pages you may link to:\n${linkable.map((x) => `- ${x.url} (${x.type}) ${x.title}`).join("\n")}`,
    (idea && idea.source !== "claude") ? `This idea came from the business itself: ${idea.idea}` : "", brief, rules].filter(Boolean).join("\n\n");

  const others = await allPosts();
  let usage: any = null, model = MODEL, best: any = null, attempts = 0, feedback = "";
  const prior = post ? `Current version of the post (JSON):\n${JSON.stringify({ title: post.title, meta_description: post.meta_description, slug: post.slug, target_keyword: post.target_keyword, body_md: post.body_md, faq: post.faq, cta: post.cta, social_caption: post.social_caption, google_caption: post.google_caption })}\n\nWhat to change: ${String(p.instruction || "Make it better: clearer, more useful, more local.").slice(0, 1500)}\nKeep what works; return the whole post.` : "";
  try {
    for (attempts = 1; attempts <= 3; attempts++) {
      const r = await callClaude(client, system, [ctxBase, prior, feedback].filter(Boolean).join("\n\n"), schema, 16000);
      usage = addUsage(usage, r.usage); model = r.model;
      const d = r.out;
      d.slug = String(d.slug || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      d.target_keyword = String(d.target_keyword || keyword).toLowerCase();
      const chk = blogCheck(d, ctxCheck());
      const sim = sameness({ id: post?.id, title: d.title, body_md: d.body_md }, others);
      const rank = (sim.too_close ? 100 : 0) + chk.fails * 10 + chk.warns;
      if (!best || rank < best.rank) best = { d, chk, sim, rank, n: attempts };
      if (!sim.too_close && chk.fails === 0) break;
      feedback = `Your last draft was rejected. Fix these and return the whole post again:\n` +
        [sim.too_close ? `- Too similar to an existing post${sim.body.title ? ` ("${sim.body.title}"${sim.body.brand ? `, ${sim.body.brand}` : ""})` : ""}${sim.title.score >= 0.6 ? `; the title is too close to "${sim.title.title}"` : ""}. Write it from a different angle with a different title, structure and wording.` : "",
          ...chk.items.filter((i: any) => i.level === "fail").map((i: any) => `- ${i.label}: ${i.detail}`)].filter(Boolean).join("\n");
    }
    const tries = Math.min(attempts, 3);
    const { d, chk, sim } = best;
    const row: any = {
      title: d.title, meta_description: d.meta_description, slug: d.slug, target_keyword: d.target_keyword,
      related_keywords: (d.related_keywords ?? []).slice(0, 12), suburbs: (d.suburbs ?? []).slice(0, 12), body_md: d.body_md, faq: d.faq ?? [], cta: d.cta,
      social_caption: d.social_caption, google_caption: d.google_caption, seo_check: chk, similarity: sim,
      topic_brief: `${brief}\nPicture: ${d.image_idea}`, updated_at: new Date().toISOString(),
      cost_usd: Number(((Number(post?.cost_usd) || 0) + cost(usage)).toFixed(4)), attempts: (post?.attempts ?? 0) + tries,
    };
    let id = post?.id;
    if (post) {
      const { error } = await admin.from("mkt_blog_posts").update(row).eq("id", post.id);
      if (error) throw error;
    } else {
      const publishAt = p.publish_at && !isNaN(Date.parse(p.publish_at)) ? new Date(p.publish_at).toISOString() : null;
      const { data: ins, error } = await admin.from("mkt_blog_posts").insert({ ...row, org_id: org, brand_id: brand.id, source: "claude", status: "draft",
        idea_id: idea?.id ?? null, publish_at: publishAt, created_by: userId }).select("id").single();
      if (error) throw error;
      id = ins.id;
      if (idea) {
        await admin.from("mkt_blog_ideas").update({ status: "used", post_id: id }).eq("id", idea.id);
        const ref = String(idea.hangr_note || "").match(/from idea ([0-9a-f-]{36})/)?.[1];
        if (ref) await admin.from("mkt_blog_ideas").update({ status: "used", post_id: id }).eq("id", ref).eq("org_id", org);
      }
    }
    await log(p.mode === "draft" ? "blog_draft" : "blog_rewrite", usage, model, "ok");
    return json({ id, attempts: tries, kept: best.n, score: chk.score, fails: chk.fails, too_close: sim.too_close, cost_usd: Number(cost(usage).toFixed(4)) });
  } catch (e) {
    await log(p.mode === "draft" ? "blog_draft" : "blog_rewrite", usage, model, "error");
    return json({ error: (e as Error).message }, 500);
  }
});
