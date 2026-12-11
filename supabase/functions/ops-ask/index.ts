// ops-ask: the Ask Hangr page in Hangr Ops (single login step 6, 11 Dec 2026).
// A signed-in login asks a question; Claude answers from that login's own figures.
//
// Rules (David, 11 Dec 2026):
//  * Same access as their screens. Every lookup runs with the caller's own token, so the
//    database's read policies decide what comes back: admins and view-only see the business,
//    store co-ordinators their own store(s). VA logins are turned away.
//  * Customer and account names yes; mobiles, emails and addresses never (no lookup returns them).
//  * The question, answer and cost are logged in ask_log (service role). Each person sees their
//    own; admins see everyone's.
//  * US$20 a month per business (ask_settings), then it pauses until the 1st.
// The Anthropic key is the one already in Vault for Hangr Consultant (consultant.config()).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });

const MODEL = "claude-opus-5-5";
// US$ per million tokens for claude-opus-5-5 (input, output, cache read, cache write).
const PRICE = { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 };
const MAX_ROUNDS = 8;
const MAX_COST_PER_QUESTION = 1.0;
const MAX_RESULT_CHARS = 40000;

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

type Me = {
  role: "admin" | "viewer" | "store_manager" | null; name: string; org_name: string; today: string;
  stores: { id: string; code: string; name: string; channel: string }[];
  cap_usd: number; enabled: boolean; spent_usd: number;
};

const dateProp = (d: string) => ({ type: "string", description: d + " (YYYY-MM-DD)" });
const TOOLS: Anthropic.Tool[] = [
  {
    name: "sales",
    description: "Sales from the POS (GST inclusive), by week ending Sunday. Group by period (week, month or total) and split by store, service, section, channel or none. Optional filter to one store (code or name) or service name. Use this for sales, orders, pieces, discounts and comparisons between periods (call twice for two periods).",
    input_schema: {
      type: "object",
      properties: {
        from: dateProp("First week ending to include"), to: dateProp("Last week ending to include"),
        period: { type: "string", enum: ["week", "month", "total"] },
        by: { type: "string", enum: ["store", "service", "section", "channel", "none"] },
        store: { type: "string", description: "Store code or part of its name. Optional." },
        service: { type: "string", description: "Part of a POS service name, e.g. Shirts. Optional." },
      },
      required: ["from", "to", "period", "by"],
    },
  },
  {
    name: "sales_vs_last_year",
    description: "Sales against last year for last week, last 4 weeks, last 12 weeks and financial year to date: retail by store (from Xero daily cash sales), commercial, restoration and Dr Drapes, ex GST. Admins and view-only logins only.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "labour",
    description: "Labour hours and cost (wages + super, no WorkCover) by week, month or total, split by section (plant work streams, stores, delivery, office) or store. Store labour by section includes Seddon's repairers (section alterations), so for store wage % use store_wage instead. Admins and view-only logins only. Store co-ordinators get their own store's counter labour instead.",
    input_schema: {
      type: "object",
      properties: {
        from: dateProp("First week ending"), to: dateProp("Last week ending"),
        period: { type: "string", enum: ["week", "month", "total"] },
        by: { type: "string", enum: ["section", "store", "none"] },
      },
      required: ["from", "to", "period", "by"],
    },
  },
  {
    name: "store_wage",
    description: "Store counter wage % worked out exactly as the Labour > Stores screen does: each store's labour (repairers at Seddon left out, they are on the Repairs tab) against its retail sales ex GST (shoe repairs left out; Route's sales count with Albert Park). Use this for any store wage % question. Target is 25%. Admins and view-only only; store co-ordinators use labour instead.",
    input_schema: {
      type: "object",
      properties: {
        from: dateProp("First week ending"), to: dateProp("Last week ending"),
        period: { type: "string", enum: ["week", "month", "total"] },
      },
      required: ["from", "to", "period"],
    },
  },
  {
    name: "roster_plan",
    description: "The roster plan for one week: forecast pieces per plant stream and retail sales per store, hours needed at the standard pieces-per-hour, and the Employment Hero roster against it. Admins and view-only only.",
    input_schema: { type: "object", properties: { week_end: dateProp("Sunday the week ends") }, required: ["week_end"] },
  },
  {
    name: "customers",
    description: "Find customers by name or account, or list a store's top customers. Returns name, store, commercial or not, first and last order, days since, orders, 12-month and lifetime spend (GST inclusive) and tier. Never contact details.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Part of the customer's name or account. Optional." },
        store: { type: "string", description: "Store code or name. Optional." },
        order_by: { type: "string", enum: ["spend_12m", "lifetime", "orders_12m", "recent"] },
        limit: { type: "integer", description: "1-50, default 10" },
      },
    },
  },
  {
    name: "customer_counts",
    description: "Retail customer counts per store over the last N days: customers, VIP / regular / casual, new customers, came back, one order only, orders and sales.",
    input_schema: { type: "object", properties: { days: { type: "integer", description: "e.g. 7, 28, 91, 365" } }, required: ["days"] },
  },
  {
    name: "account_health",
    description: "Commercial and Xero-billed accounts: last 4 weeks against each account's own prior 12 and against last year, with status (gone quiet, down, new, up, steady, lost), owner and segment. Ex GST. Admins and view-only only.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "store_notes",
    description: "The weekly notes stores wrote on their screens.",
    input_schema: {
      type: "object",
      properties: { from: dateProp("From week ending"), to: dateProp("To week ending"), store: { type: "string" } },
      required: ["from", "to"],
    },
  },
  {
    name: "report",
    description: "Other Ops reports: data_health (which weekly uploads are loaded or missing), forecast_accuracy (how good the sales and pieces forecasts have been), service_mix (sales by service group, last year), reviews (Google review asks and reviews logged, last 90 days), referrals (referral programme results), marketing_results (texts sent, orders and sales caused against the hold-back, since a date).",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", enum: ["data_health", "forecast_accuracy", "service_mix", "reviews", "referrals", "marketing_results"] },
        from: dateProp("Start date, marketing_results only"),
      },
      required: ["name"],
    },
  },
];

function trim(v: unknown): string {
  const s = JSON.stringify(v ?? null);
  return s.length > MAX_RESULT_CHARS ? s.slice(0, MAX_RESULT_CHARS) + ' …"(cut short: ask for a narrower range)"' : s;
}

async function runTool(sb: SupabaseClient, org: string, me: Me, name: string, input: any): Promise<string> {
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(/admins only|not allowed|permission/i.test(error.message)
      ? "This login can't see that report." : error.message);
    return data;
  };
  switch (name) {
    case "sales":
      return trim(await rpc("ask_sales", { p_org: org, p_from: input.from, p_to: input.to, p_period: input.period,
        p_by: input.by, p_store: input.store ?? null, p_service: input.service ?? null }));
    case "sales_vs_last_year":
      return trim(await rpc("sales_yoy", { p_org: org }));
    case "labour": {
      if (me.role === "store_manager") {
        const out: unknown[] = [];
        for (const s of me.stores) {
          const rows = await rpc("store_labour_totals", { p_store: s.id, p_from: input.from, p_to: input.to });
          out.push({ store: s.name, note: "Counter labour for this store by week (wages + super, no WorkCover).", rows });
        }
        return trim(out);
      }
      return trim(await rpc("ask_labour", { p_org: org, p_from: input.from, p_to: input.to, p_period: input.period, p_by: input.by }));
    }
    case "store_wage":
      if (me.role === "store_manager") return runTool(sb, org, me, "labour", input);
      return trim(await rpc("ask_store_wage", { p_org: org, p_from: input.from, p_to: input.to, p_period: input.period }));
    case "roster_plan":
      return trim(await rpc("roster_plan", { p_org: org, p_week: input.week_end }));
    case "customers":
      return trim(await rpc("ask_customers", { p_org: org, p_name: input.name ?? null, p_store: input.store ?? null,
        p_order: input.order_by ?? "spend_12m", p_limit: input.limit ?? 10 }));
    case "customer_counts": {
      const rows = (await rpc("dash_customers_period", { p_org: org, p_days: input.days })) as any[];
      const names = new Map(me.stores.map((s) => [s.id, s.name]));
      return trim((rows ?? []).filter((r) => names.has(r.store_id)).map((r) => ({ ...r, store: names.get(r.store_id), store_id: undefined })));
    }
    case "account_health":
      return trim(await rpc("account_health", { p_org: org }));
    case "store_notes":
      return trim(await rpc("ask_notes", { p_org: org, p_from: input.from, p_to: input.to, p_store: input.store ?? null }));
    case "report": {
      const map: Record<string, [string, Record<string, unknown>]> = {
        data_health: ["data_health", { p_org: org }],
        forecast_accuracy: ["forecast_accuracy", { p_org: org }],
        service_mix: ["service_mix", { p_org: org }],
        reviews: ["review_report", { p_org: org }],
        referrals: ["referral_report", { p_org: org }],
        marketing_results: ["sms_results", { p_org: org, p_from: input.from ?? new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10) }],
      };
      const m = map[input.name];
      if (!m) throw new Error("Unknown report");
      return trim(await rpc(m[0], m[1]));
    }
  }
  throw new Error("Unknown lookup");
}

function systemPrompt(me: Me): string {
  const scope = me.role === "store_manager"
    ? `They are the store co-ordinator for ${me.stores.map((s) => s.name).join(" and ")} and can only see that store's figures. Labour shows only their own store's counter labour. Don't speculate about other stores.`
    : me.role === "viewer"
    ? "They have a view-only login across the whole business."
    : "They are an admin and can see the whole business.";
  return `You are Ask Hangr, the assistant inside Hangr Ops for ${me.org_name}, an Australian dry cleaning business (Melbourne). You answer questions about the business's own figures by looking them up with the tools.

The person asking is ${me.name}. ${scope}
Stores they can see: ${me.stores.map((s) => `${s.name} (${s.code}, ${s.channel})`).join("; ")}.
Today is ${me.today} (Melbourne). Weeks end on Sunday. The financial year starts 1 July.

How to answer:
- Look the figures up; never guess or invent a number. If the data isn't loaded or this login can't see it, say so plainly.
- Answer first, in a sentence or two, then the supporting figures. Use a small table when comparing several numbers. Keep it short.
- Australian spelling and dollars. Say whether a figure is GST inclusive or ex GST. POS sales are GST inclusive; Xero and labour ratios are ex GST (divide POS sales by 1.1 before working out a wage %).
- For a store's wage %, use store_wage so the figure matches the Labour > Stores screen. Don't build your own from labour and sales.
- Where it helps the decision, frame things in margin, labour cost as a % of sales, and the 12-week trend rather than sales alone.
- Say which weeks or dates the figures cover, and flag weeks still estimated or not yet loaded.
- You can name customers and accounts. You never have phone numbers, emails or addresses; if asked, say they are on the customer's screen in Ops or in My Clean POS.
- You only read figures. You can't change anything, send messages or approve campaigns; point them to the right Ops screen instead.
- Plain business English, no jargon about databases or tools.`;
}

function cost(u: any): number {
  if (!u) return 0;
  return ((u.input_tokens ?? 0) * PRICE.in + (u.output_tokens ?? 0) * PRICE.out +
    (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite) / 1e6;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);
  const sb = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: u, error: uErr } = await sb.auth.getUser();
  if (uErr || !u?.user) return json({ error: "Sign in first." }, 401);

  let payload: any;
  try { payload = await req.json(); } catch { return json({ error: "invalid JSON" }, 400); }
  const org = String(payload.org_id ?? "");
  const question = String(payload.question ?? "").trim().slice(0, 2000);
  if (!org) return json({ error: "No business chosen." }, 400);

  const { data: meData, error: meErr } = await sb.rpc("ask_me", { p_org: org });
  if (meErr) return json({ error: meErr.message }, 500);
  const me = meData as Me;
  if (!me?.role) return json({ error: "Ask Hangr isn't available on this login.", code: "not_allowed" }, 403);
  if (payload.action === "status") return json({ me });
  if (!question) return json({ error: "Type a question first." }, 400);

  if (!me.enabled || me.spent_usd >= me.cap_usd) {
    await admin.from("ask_log").insert({ org_id: org, user_id: u.user.id, user_name: me.name, role: me.role,
      question, status: "capped", answer: null });
    return json({ code: "capped", error: !me.enabled
      ? "Ask Hangr is switched off for this business."
      : `Ask Hangr has used this month's US$${me.cap_usd} allowance, so it's paused until the 1st. David can raise the limit.` }, 402);
  }

  let key: string;
  try { key = await anthropicKey(); } catch { return json({ error: "AI key not configured" }, 500); }
  const client = new Anthropic({ apiKey: key });

  // Earlier turns of this conversation on the page (text only, kept short).
  const history: Anthropic.MessageParam[] = [];
  for (const t of (Array.isArray(payload.history) ? payload.history : []).slice(-6)) {
    if (t?.q && t?.a) {
      history.push({ role: "user", content: String(t.q).slice(0, 2000) });
      history.push({ role: "assistant", content: String(t.a).slice(0, 6000) });
    }
  }
  const messages: any[] = [...history, { role: "user", content: question }];
  const system = [{ type: "text", text: systemPrompt(me), cache_control: { type: "ephemeral" } }];

  const lookups: { tool: string; input: unknown; ok: boolean }[] = [];
  let spent = 0, tin = 0, tout = 0, answer = "", status = "answered";
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res: any = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        system,
        tools: TOOLS,
        messages,
      } as any);
      spent += cost(res.usage);
      tin += (res.usage?.input_tokens ?? 0) + (res.usage?.cache_read_input_tokens ?? 0) + (res.usage?.cache_creation_input_tokens ?? 0);
      tout += res.usage?.output_tokens ?? 0;

      if (res.stop_reason === "refusal") { answer = "Sorry, I can't help with that one."; break; }
      messages.push({ role: "assistant", content: res.content });
      const calls = (res.content as any[]).filter((b) => b.type === "tool_use");
      if (res.stop_reason !== "tool_use" || calls.length === 0) {
        answer = (res.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        if (res.stop_reason === "max_tokens") answer += "\n\n(The answer ran long and was cut short. Try a narrower question.)";
        break;
      }
      if (spent > MAX_COST_PER_QUESTION) { answer = "That question needed more look-ups than allowed. Try a narrower one."; status = "failed"; break; }
      const results = [];
      for (const c of calls) {
        try {
          const out = await runTool(sb, org, me, c.name, c.input ?? {});
          lookups.push({ tool: c.name, input: c.input, ok: true });
          results.push({ type: "tool_result", tool_use_id: c.id, content: out });
        } catch (e) {
          lookups.push({ tool: c.name, input: c.input, ok: false });
          results.push({ type: "tool_result", tool_use_id: c.id, content: String((e as Error).message ?? e), is_error: true });
        }
      }
      messages.push({ role: "user", content: results });
    }
    if (!answer) { answer = "I couldn't finish that one. Try asking it a simpler way."; status = "failed"; }
  } catch (e) {
    status = "failed";
    answer = "Ask Hangr couldn't answer just now. Try again in a minute.";
    console.error("ops-ask", e);
  }

  const { data: row } = await admin.from("ask_log").insert({
    org_id: org, user_id: u.user.id, user_name: me.name, role: me.role, question, answer, lookups,
    model: MODEL, input_tokens: tin, output_tokens: tout, cost_usd: Number(spent.toFixed(4)), status,
  }).select("id, created_at").single();

  return json({ id: row?.id, created_at: row?.created_at, answer, status, cost_usd: Number(spent.toFixed(4)),
    spent_usd: Number((me.spent_usd + spent).toFixed(2)), cap_usd: me.cap_usd });
});
