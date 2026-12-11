// mkt-video: Hangr Marketing reels and short videos (11 Dec 2026; migration 0106; reels.js in the Workroom).
//   {mode:'script', video_id, notes?}   Workroom login: Claude writes the 15-60 second script for the video from its
//                                       source (a service page, a blog post, the client's photos and news, or an idea),
//                                       looking at the client's own photos so each scene gets a matching picture.
//                                       Saves script + title on the video and logs the cost in mkt_ai_log.
//   {mode:'jobs', key}                  renderer (hangr-workers video/render.py, HANGR_WORKER_KEY): queued videos with
//                                       signed links to their photos and clips and signed upload links for the outputs
//   {mode:'done', key, id, files|error, log}  renderer reports back; files were uploaded straight to the bucket
// Rules in every script: Australian English, never prices, no invented facts, only facts from the source and brand kit.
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
const WORDS_PER_SEC = 2.4;                                          // William at +5% rate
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
const isImg = (f: any) => /^image\//.test(f?.type || "") || /\.(png|jpe?g|webp)$/i.test(f?.name || f?.path || "");
const isClip = (f: any) => /^video\//.test(f?.type || "") || /\.(mp4|mov|m4v|webm)$/i.test(f?.name || f?.path || "");

function brandBlock(b: any): string {
  const stores = (Array.isArray(b.stores) ? b.stores : []).map((s: any) => typeof s === "string" ? s : [s.name, s.address, s.phone].filter(Boolean).join(", ")).filter(Boolean);
  return [`Brand: ${b.name}`, b.tagline && `Tagline: ${b.tagline}`, b.tone && `Tone of voice: ${b.tone}`,
    b.phone && `Phone: ${b.phone}`, b.website && `Website: ${b.website}`, stores.length && `Stores: ${stores.join("; ")}`, b.notes && `Notes: ${b.notes}`]
    .filter(Boolean).join("\n");
}
const htmlText = (h: string) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<footer[\s\S]*?<\/footer>|<header[\s\S]*?<\/header>/gi, " ")
  .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#8217;|&rsquo;/g, "'").replace(/&#[0-9]+;/g, " ").replace(/\s+/g, " ").trim();

const SYSTEM = `You write short vertical videos (Instagram Reels, TikTok, YouTube Shorts) for a local Australian business, in its brand voice.
The video is built from the business's own photos and clips plus branded text cards, with an Australian male voiceover and burned-in subtitles.

Rules:
- Australian English and spelling. Spoken, warm, plain and specific, like the owner talking. Short sentences that are easy to say aloud.
- Open with a hook in the first scene (under 3 seconds of speech) that names a problem or moment the viewer recognises. No "Did you know", no "Are you tired of".
- Never mention prices, discounts, specials or dollar amounts, even if the source has them.
- No invented facts. Use only facts in the brand kit, the source and the notes: no made-up years, awards, numbers, staff or customer names, guarantees or turnaround times.
- Only describe what a photo really shows. If no photo fits a scene, use a text card.
- No AI tells: never "elevate", "delve", "unlock", "game-changer", "seamless", "look no further", "we've got you covered", "whether you're", em dashes.
- Write numbers and the website the way they should be said, e.g. "drdrapes dot com dot au".
- The last scene is the end card ("end"): a simple next step using only the phone, website or stores given.
- on_screen is the big headline shown on that scene: 2 to 6 words, or empty when the subtitles are enough. The end card's on_screen is the call to action.
- caption is the post caption: 30 to 90 words, at most two emoji, no hashtags inside it. hashtags: up to 4 plain local tags.`;

const SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["title", "scenes", "caption", "hashtags"],
  properties: {
    title: { type: "string" },
    scenes: { type: "array", items: { type: "object", additionalProperties: false, required: ["say", "on_screen", "visual"],
      properties: { say: { type: "string" }, on_screen: { type: "string" }, visual: { type: "string" } } } },
    caption: { type: "string" },
    hashtags: { type: "array", items: { type: "string" } },
  },
};

async function writeScript(client: Anthropic, v: any, brand: any, notes: string) {
  // the source
  let source = "";
  if (v.source_kind === "blog" && v.source_ref) {
    const { data: p } = await admin.from("mkt_blog_posts").select("title,body_md,faq,cta").eq("id", v.source_ref).maybeSingle();
    if (p) source = `Blog post: ${p.title}\n\n${String(p.body_md || "").slice(0, 7000)}\n\n${(p.faq || []).map((f: any) => `Q: ${f.q}\nA: ${f.a}`).join("\n")}`;
  } else if (v.source_kind === "drop" && v.source_ref) {
    const { data: d } = await admin.from("mkt_dropbox").select("note,created_at").eq("id", v.source_ref).maybeSingle();
    if (d) source = `The client's own news (sent ${String(d.created_at).slice(0, 10)}): ${d.note || "(photos only, no words)"}`;
  } else if (v.source_kind === "service" && v.source_ref) {
    const { data: prof } = await admin.from("mkt_blog_profiles").select("services").eq("brand_id", v.brand_id).maybeSingle();
    const svc = (prof?.services || []).find((s: any) => s.name === v.source_ref) || { name: v.source_ref };
    let page = "";
    if (svc.url && /^https:\/\//.test(svc.url)) {
      try { const r = await fetch(svc.url, { signal: AbortSignal.timeout(12000) }); if (r.ok) page = htmlText(await r.text()).slice(0, 6000); } catch { /* the name alone will do */ }
    }
    source = `Service: ${svc.name}${svc.notes ? `\nNotes: ${svc.notes}` : ""}${page ? `\nThe service page on their website (facts to use, ignore any prices):\n${page}` : ""}`;
  }
  const media: any[] = Array.isArray(v.media) ? v.media : [];
  const imgs = media.map((f, i) => ({ f, i })).filter((x) => isImg(x.f)).slice(0, 12);
  const signed: Record<string, string> = {};
  if (imgs.length) {
    const { data } = await admin.storage.from("marketing").createSignedUrls(imgs.map((x) => x.f.path), 900);
    for (const s of data || []) if (s.signedUrl && s.path) signed[s.path] = s.signedUrl;
  }
  const words = Math.round(v.seconds * WORDS_PER_SEC);
  const scenesHint = Math.max(4, Math.min(10, Math.round(v.seconds / 4.5)));
  const list = media.map((f, i) => `media:${i} ${isClip(f) ? "video clip" : "photo"} "${f.name || ""}"${f.note ? ` (note: ${f.note})` : ""}`).join("\n") || "(no photos or clips: use text cards)";
  const content: any[] = [{ type: "text", text:
    `${brandBlock(brand)}\n\n${source ? `SOURCE\n${source}\n\n` : ""}${v.brief ? `IDEA / NOTES FROM HANGR\n${v.brief}\n\n` : ""}${notes ? `EXTRA INSTRUCTIONS\n${notes}\n\n` : ""}` +
    `Write a ${v.seconds}-second video: about ${words} spoken words in total (never more than ${Math.round(words * 1.1)}), in about ${scenesHint} scenes.\n` +
    `visual for each scene is one of: "media:N" (one of the client's photos or clips below; use each at most once, prefer them over cards), "card" (a branded text card), or "end" (the last scene only).\n` +
    `Photos and clips available:\n${list}` }];
  for (const x of imgs) if (signed[x.f.path]) {
    content.push({ type: "text", text: `media:${x.i}` });
    content.push({ type: "image", source: { type: "url", url: signed[x.f.path] } });
  }
  const res: any = await client.beta.messages.stream({
    model: MODEL, max_tokens: 4000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: [{ type: "text", text: SYSTEM }], messages: [{ role: "user", content }],
  } as any).finalMessage();
  if (res.stop_reason === "refusal") throw new Error("Claude declined to write this one. Try different notes.");
  const out = JSON.parse((res.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join(""));
  // tidy: valid visuals, each media used once, exactly one end card last
  const used = new Set<number>();
  const scenes = (out.scenes || []).filter((s: any) => String(s.say || s.on_screen || "").trim()).map((s: any) => {
    let vis = String(s.visual || "card").trim();
    const m = vis.match(/^media:(\d+)$/);
    if (m) { const n = Number(m[1]); vis = n < media.length && !used.has(n) ? (used.add(n), `media:${n}`) : "card"; }
    else if (vis !== "end") vis = "card";
    return { say: String(s.say || "").replace(/\s*—\s*/g, ", ").trim(), on_screen: String(s.on_screen || "").trim(), visual: vis };
  });
  scenes.forEach((s: any, i: number) => { if (s.visual === "end" && i < scenes.length - 1) s.visual = "card"; });
  if (scenes.length && scenes[scenes.length - 1].visual !== "end") {
    scenes.push({ say: brand.website ? `Visit ${String(brand.website).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "").replace(/\./g, " dot ")}.` : "", on_screen: brand.website ? "Book online" : brand.name, visual: "end" });
  }
  const hashtags = (out.hashtags || []).map((h: string) => "#" + String(h).replace(/^#+/, "").replace(/\s+/g, "")).filter((h: string) => h.length > 1).slice(0, 4);
  return { script: { scenes, caption: String(out.caption || "").trim(), hashtags }, title: String(out.title || "").trim(), usage: res.usage, model: res.model ?? MODEL };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let p: any;
  try { p = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }
  try {
    // ---------- the renderer ----------
    if (p.mode === "jobs" || p.mode === "done") {
      const key = String(p.key || "");
      const { data: ok } = await admin.rpc("mkt_worker_check", { p_key: key });
      if (ok !== true) return json({ error: "worker key not valid" }, 401);
      if (p.mode === "jobs") {
        const { data, error } = await admin.rpc("mkt_video_jobs", { p_key: key });
        if (error) return json({ error: error.message }, 500);
        const jobs = (data || []) as any[];
        for (const j of jobs) {
          const paths = (j.media || []).map((f: any) => f.path).filter((x: string) => typeof x === "string" && x.startsWith(j.org_id + "/"));
          const urls: Record<string, string> = {};
          if (paths.length) {
            const { data: s } = await admin.storage.from("marketing").createSignedUrls(paths, 7200);
            for (const x of s || []) if (x.signedUrl && x.path) urls[x.path] = x.signedUrl;
          }
          j.media = (j.media || []).map((f: any) => ({ ...f, url: urls[f.path] || null }));
          j.uploads = {};
          for (const fmt of j.formats || []) for (const ext of ["mp4", "jpg"]) {
            const path = `${j.org_id}/videos/${j.id}/${fmt}.${ext}`;
            const { data: u, error: uErr } = await admin.storage.from("marketing").createSignedUploadUrl(path, { upsert: true });
            if (uErr) return json({ error: uErr.message }, 500);
            j.uploads[`${fmt}.${ext}`] = { path, url: u.signedUrl };
          }
        }
        return json({ jobs });
      }
      const id = String(p.id || "");
      const { data: v } = await admin.from("mkt_videos").select("id, org_id").eq("id", id).maybeSingle();
      if (!v) return json({ error: "video not found" }, 404);
      if (p.error) {
        const { error } = await admin.rpc("mkt_video_done", { p_key: key, p_id: id, p_files: null, p_error: String(p.error).slice(0, 500), p_log: p.log ? String(p.log) : null });
        return error ? json({ error: error.message }, 500) : json({ ok: true });
      }
      const pre = `${v.org_id}/videos/${id}/`;
      const files = (p.files || []).filter((f: any) => typeof f.path === "string" && f.path.startsWith(pre)).slice(0, 8)
        .map((f: any) => ({ path: f.path, name: String(f.name || f.path.split("/").pop()), type: f.type === "image/jpeg" ? "image/jpeg" : "video/mp4",
          format: String(f.format || ""), size: Number(f.size) || null, seconds: Number(f.seconds) || null }));
      const { error } = await admin.rpc("mkt_video_done", { p_key: key, p_id: id, p_files: files, p_error: null, p_log: p.log ? String(p.log) : null });
      return error ? json({ error: error.message }, 500) : json({ ok: true, files });
    }

    // ---------- the Workroom ----------
    if (p.mode !== "script") return json({ error: "unknown mode" }, 400);
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
    const sb = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: ud, error: uErr } = await sb.auth.getUser();
    if (uErr || !ud?.user) return json({ error: "Sign in first." }, 401);
    const { data: clients, error: wErr } = await sb.rpc("mkt_workroom");
    if (wErr) return json({ error: wErr.message }, 403);
    const allowed = new Set((clients ?? []).map((c: any) => c.org_id));
    const { data: v } = await admin.from("mkt_videos").select("*").eq("id", String(p.video_id ?? "")).maybeSingle();
    if (!v || !allowed.has(v.org_id)) return json({ error: "Not allowed." }, 403);
    if (["queued", "rendering"].includes(v.status)) return json({ error: "It's rendering; wait for it to finish first." }, 409);
    const { data: brand } = await admin.from("mkt_brands").select("*").eq("id", v.brand_id).maybeSingle();
    if (!brand) return json({ error: "Brand kit not found." }, 404);
    let key: string;
    try { key = await anthropicKey(); } catch { return json({ error: "AI key not configured" }, 500); }
    const r = await writeScript(new Anthropic({ apiKey: key }), v, brand, String(p.notes ?? "").slice(0, 1500));
    const c = Number(cost(r.usage).toFixed(4));
    await admin.from("mkt_ai_log").insert({ org_id: v.org_id, user_id: ud.user.id, kind: "video-script", model: r.model, status: "ok",
      input_tokens: r.usage?.input_tokens ?? null, output_tokens: r.usage?.output_tokens ?? null, cost_usd: c });
    const { error } = await admin.from("mkt_videos").update({ script: r.script, title: v.title || r.title || null,
      cost_usd: Number(v.cost_usd || 0) + c, status: v.status === "failed" ? "draft" : v.status, updated_at: new Date().toISOString() }).eq("id", v.id);
    if (error) return json({ error: error.message }, 500);
    return json({ script: r.script, title: v.title || r.title, cost_usd: c });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
