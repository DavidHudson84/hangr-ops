// consultant-ai: Hangr Consultant's call to Claude. Moved onto the Hangr database
// 12 Dec 2026 (single login step 4). The Anthropic key stays server-side, in Vault,
// read through consultant.config() (service role only).
//
// Before the move this function answered anyone holding the public page key. Now it
// needs a signed-in login attached to a Consultant business, and owners, admins and
// managers need their authenticator code, the same as every other Consultant function.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });

const DEFAULT_MODEL = "claude-sonnet-5-5";
const MAX_TOKENS_CAP = 16000;

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
let cachedKey = "";
async function anthropicKey(): Promise<string> {
  if (cachedKey) return cachedKey;
  const { data, error } = await admin.schema("consultant").rpc("config");
  const k = (data as Record<string, unknown> | null)?.anthropic_key;
  if (error || !k) throw new Error("AI key not configured");
  cachedKey = String(k);
  return cachedKey;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
  const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } });
  const { data: u, error: uErr } = await caller.auth.getUser();
  if (uErr || !u?.user) return json({ error: "Sign in first." }, 401);
  const { data: access } = await caller.schema("consultant").rpc("my_access");
  const a = (access ?? {}) as Record<string, unknown>;
  if (!a.business_id) return json({ error: "This login is not attached to a business.", code: "no_business" }, 403);
  if (a.mfa_needed) return json({ error: "Enter the code from your authenticator app to carry on.", code: "mfa_required" }, 403);

  let payload: any;
  try { payload = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }

  let key: string;
  try { key = await anthropicKey(); } catch { return json({ error: "AI key not configured" }, 500); }

  if (payload.action === "models") {
    const r = await fetch("https://api.anthropic.com/v1/models", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    });
    return json(await r.json(), r.status);
  }

  const body: any = {
    model: payload.model || DEFAULT_MODEL,
    max_tokens: Math.min(Number(payload.max_tokens) || 1500, MAX_TOKENS_CAP),
    messages: payload.messages || [{ role: "user", content: payload.prompt || "Hello" }],
  };
  if (payload.system) body.system = payload.system;

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) return json({ error: data }, r.status);
  const text = (data.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  // stop_reason is passed through so the caller can tell a finished reply from
  // one that ran out of room. Without it a truncated answer looks complete.
  return json({ text, model: data.model, usage: data.usage, stop_reason: data.stop_reason });
});
