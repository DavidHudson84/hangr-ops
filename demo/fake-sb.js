/* Hangr Ops demo: a stand-in for supabase-js that never touches the network.
   - Freezes the clock at Tuesday 24 Nov 2026, 9:00am local time, plus however long the page has been open,
     so the demo reads the same on every load (data runs to Sunday 22 Nov 2026).
   - window.supabase.createClient() returns an in-memory client: a chainable, thenable query builder over the
     tables built by data.js, the RPCs in rpc.js, a signed-in owner (karen@example.com.au) and Edge Function
     stand-ins. Writes change the in-memory tables only; a reload starts fresh.
   Load order: fake-sb.js, data.js, rpc.js, then the app scripts. */
(function () {
  'use strict';

  /* ---------- frozen clock ---------- */
  const RealDate = Date;
  const FROZEN = new RealDate(2026, 10, 24, 9, 0, 0).getTime();
  const OFFSET = FROZEN - RealDate.now();
  function DemoDate(...a) {
    if (!new.target) return new RealDate(RealDate.now() + OFFSET).toString();
    return a.length ? new RealDate(...a) : new RealDate(RealDate.now() + OFFSET);
  }
  DemoDate.prototype = RealDate.prototype;
  DemoDate.now = () => RealDate.now() + OFFSET;
  DemoDate.parse = RealDate.parse;
  DemoDate.UTC = RealDate.UTC;
  window.Date = DemoDate;

  /* ---------- helpers ---------- */
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const same = (a, b) => a === b || (a != null && b != null && String(a) === String(b));
  const cmp = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    if (typeof a === 'boolean' || typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
    const x = String(a), y = String(b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const likeRe = pat => new RegExp('^' + String(pat).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'is');
  const listOf = v => Array.isArray(v) ? v : String(v).replace(/^\(|\)$/g, '').split(',').map(x => x.trim().replace(/^"|"$/g, ''));
  let idSeq = 0;
  const newId = () => { idSeq++; const h = n => ((Math.imul(idSeq + n, 2654435761) >>> 0).toString(16)).padStart(8, '0'); return `${h(1)}-${h(2).slice(0, 4)}-4${h(3).slice(0, 3)}-a${h(4).slice(0, 3)}-${h(5)}${h(6).slice(0, 4)}`; };
  const nowIso = () => new Date().toISOString();

  // columns -> predicate, used by eq/neq/... and by or() strings
  function predicate(col, op, val) {
    switch (op) {
      case 'eq': return r => same(r[col], val);
      case 'neq': return r => !same(r[col], val);
      case 'gt': return r => r[col] != null && cmp(r[col], val) > 0;
      case 'gte': return r => r[col] != null && cmp(r[col], val) >= 0;
      case 'lt': return r => r[col] != null && cmp(r[col], val) < 0;
      case 'lte': return r => r[col] != null && cmp(r[col], val) <= 0;
      case 'in': { const l = listOf(val); return r => l.some(v => same(r[col], v)); }
      case 'is': return val === null || val === 'null' ? r => r[col] == null : r => r[col] === (val === true || val === 'true');
      case 'like': { const re = new RegExp(likeRe(val).source, 's'); return r => r[col] != null && re.test(String(r[col])); }
      case 'ilike': { const re = likeRe(val); return r => r[col] != null && re.test(String(r[col])); }
      case 'contains': return r => Array.isArray(r[col]) ? listOf(val).every(v => r[col].some(x => same(x, v))) : isObj(r[col]) && Object.entries(val).every(([k, v]) => same(r[col][k], v));
      default: console.warn('[demo] unsupported filter', op); return () => true;
    }
  }
  // "full_name.ilike.%jen%,email.ilike.%jen%"
  function orPredicate(str) {
    const parts = []; let depth = 0, cur = '';
    for (const ch of str) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur); cur = ''; } else cur += ch; }
    if (cur) parts.push(cur);
    const preds = parts.map(p => { const a = p.indexOf('.'), b = p.indexOf('.', a + 1); const col = p.slice(0, a), op = p.slice(a + 1, b), val = p.slice(b + 1); return op === 'not' ? (() => true) : predicate(col, op, val); });
    return r => preds.some(f => f(r));
  }

  /* ---------- select parsing: "a,b,c", "*", "*, customers(full_name, mobile)" ---------- */
  function parseSelect(sel) {
    const out = { all: false, cols: [], embeds: [] };
    if (!sel) { out.all = true; return out; }
    let depth = 0, cur = '';
    const parts = [];
    for (const ch of sel) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; } else cur += ch; }
    if (cur.trim()) parts.push(cur.trim());
    for (const p of parts) {
      const m = p.match(/^(\w+)(?:!\w+)?\((.*)\)$/s);
      if (m) out.embeds.push({ rel: m[1], sel: parseSelect(m[2]) });
      else if (p === '*') out.all = true;
      else out.cols.push(p.includes(':') ? p.split(':') : [p, p]);
    }
    return out;
  }

  /* ---------- the client ---------- */
  function createDemoClient() {
    const t0 = performance.now();
    const built = window.DemoData.build();
    const DB = built.T, META = built.meta;
    const RPC = window.DemoRpc.create(DB, META);
    window.__demo = { DB, META, RPC, buildMs: Math.round(performance.now() - t0) };
    // primary keys for upsert
    const PK = { commentary: ['store_id', 'week_end'], sms_suppression: ['mobile'], discount_reviews: ['receipt', 'discount_name'], roster_targets: ['key'], labour_shift_overrides: ['eh_timesheet_id'], sms_templates: ['key'], offer_library: ['slot'], accounts: ['contact_id'], labour_staff: ['eh_employee_id'], labour_locations: ['eh_location_id'] };
    const table = name => { if (!DB[name]) { console.warn('[demo] no table', name); DB[name] = []; } return DB[name]; };
    const fkFor = (rel) => rel.replace(/ies$/, 'y').replace(/s$/, '') + '_id';
    function project(r, sel) {
      let o;
      if (sel.all) { o = {}; for (const k in r) if (k[0] !== '_') o[k] = r[k]; }
      else { o = {}; for (const [k, alias] of sel.cols) o[alias] = r[k]; }
      for (const e of sel.embeds) {
        const fk = r[fkFor(e.rel)];
        const hit = fk == null ? null : table(e.rel).find(x => same(x.id, fk));
        o[e.rel] = hit ? project(hit, e.sel) : null;
      }
      return o;
    }

    class Query {
      constructor(name) { this.name = name; this.preds = []; this.orders = []; this.lim = null; this.rng = null; this.sel = parseSelect('*'); this.op = 'select'; this.payload = null; this.one = null; this.returning = false; this.opts = {}; }
      select(cols = '*', opts) { if (this.op === 'select') this.sel = parseSelect(cols); else { this.returning = true; this.sel = parseSelect(cols); } this.opts = opts || {}; return this; }
      eq(c, v) { this.preds.push(predicate(c, 'eq', v)); return this; }
      neq(c, v) { this.preds.push(predicate(c, 'neq', v)); return this; }
      gt(c, v) { this.preds.push(predicate(c, 'gt', v)); return this; }
      gte(c, v) { this.preds.push(predicate(c, 'gte', v)); return this; }
      lt(c, v) { this.preds.push(predicate(c, 'lt', v)); return this; }
      lte(c, v) { this.preds.push(predicate(c, 'lte', v)); return this; }
      in(c, v) { this.preds.push(predicate(c, 'in', v)); return this; }
      is(c, v) { this.preds.push(predicate(c, 'is', v)); return this; }
      like(c, v) { this.preds.push(predicate(c, 'like', v)); return this; }
      ilike(c, v) { this.preds.push(predicate(c, 'ilike', v)); return this; }
      contains(c, v) { this.preds.push(predicate(c, 'contains', v)); return this; }
      not(c, op, v) { const f = predicate(c, op, v); this.preds.push(r => !f(r)); return this; }
      or(str) { this.preds.push(orPredicate(str)); return this; }
      filter(c, op, v) { this.preds.push(predicate(c, op, v)); return this; }
      match(obj) { for (const [k, v] of Object.entries(obj)) this.eq(k, v); return this; }
      order(c, o = {}) { this.orders.push({ c, asc: o.ascending !== false, nullsFirst: o.nullsFirst ?? o.ascending === false }); return this; }
      limit(n) { this.lim = n; return this; }
      range(a, b) { this.rng = [a, b]; return this; }
      single() { this.one = 'single'; return this; }
      maybeSingle() { this.one = 'maybe'; return this; }
      insert(rows) { this.op = 'insert'; this.payload = rows; return this; }
      update(patch) { this.op = 'update'; this.payload = patch; return this; }
      upsert(rows, o = {}) { this.op = 'upsert'; this.payload = rows; this.conflict = o.onConflict; return this; }
      delete() { this.op = 'delete'; return this; }
      matches() { const t = table(this.name); return this.preds.length ? t.filter(r => this.preds.every(f => f(r))) : t.slice(); }
      run() {
        const t = table(this.name);
        let rows;
        if (this.op === 'select') {
          rows = this.matches();
          if (this.orders.length) rows.sort((a, b) => { for (const o of this.orders) { const x = a[o.c], y = b[o.c]; if (x == null || y == null) { if (x == null && y == null) continue; return (x == null) === o.nullsFirst ? -1 : 1; } const c = cmp(x, y); if (c) return o.asc ? c : -c; } return 0; });
          if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
          if (this.lim != null) rows = rows.slice(0, this.lim);
        } else if (this.op === 'insert') {
          rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map(r => ({ ...defaults(this.name, t), ...r }));
          t.push(...rows);
          window.DemoRpc.invalidate?.();
        } else if (this.op === 'update') {
          rows = this.matches();
          for (const r of rows) Object.assign(r, this.payload);
          window.DemoRpc.invalidate?.();
        } else if (this.op === 'upsert') {
          const keys = this.conflict ? this.conflict.split(',').map(s => s.trim()) : PK[this.name] || ['id'];
          rows = [];
          for (const r of Array.isArray(this.payload) ? this.payload : [this.payload]) {
            const hit = t.find(x => keys.every(k => same(x[k], r[k])));
            if (hit) { Object.assign(hit, r); rows.push(hit); } else { const n = { ...defaults(this.name, t), ...r }; t.push(n); rows.push(n); }
          }
          window.DemoRpc.invalidate?.();
        } else if (this.op === 'delete') {
          rows = this.matches();
          const gone = new Set(rows);
          for (let i = t.length - 1; i >= 0; i--) if (gone.has(t[i])) t.splice(i, 1);
          window.DemoRpc.invalidate?.();
        }
        if (this.op !== 'select' && !this.returning) return this.one ? { data: null, error: null } : { data: null, error: null, count: rows.length, status: 204 };
        const data = rows.map(r => project(r, this.sel));
        if (this.one) {
          if (data.length === 0 && this.one === 'single') return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
          return { data: data[0] ?? null, error: null };
        }
        return { data, error: null, count: this.opts.count ? data.length : null, status: 200 };
      }
      then(res, rej) {
        return Promise.resolve().then(() => { try { return this.run(); } catch (e) { console.error('[demo] query failed', this.name, e); return { data: null, error: { message: e.message } }; } }).then(res, rej);
      }
    }
    // sensible defaults for a new row: an id where the table has one, timestamps
    function defaults(name, t) {
      const d = {};
      const sample = t[0];
      if (!sample || 'id' in sample) d.id = newId();
      if (!sample || 'created_at' in sample) d.created_at = nowIso();
      if (sample && 'org_id' in sample) d.org_id = META.ORG_ID;
      if (name === 'positions') Object.assign(d, { status: 'draft', fte: 1, sort: 100, responsibilities: [], standards: [], kpis: [], purpose: '', section: null, store_id: null, award: null, source: null, plan_fte: null, plan_rate: null, plan_note: null });
      if (name === 'position_holders') Object.assign(d, { share: 1, eh_employee_id: null, ext_name: null, ext_cost_pw: null, ext_hours_pw: null, note: null });
      if (name === 'referrals') Object.assign(d, { status: 'logged', notes: null, referee_customer_id: null, credited_at: null });
      if (name === 'reviews_log') Object.assign(d, { customer_id: null });
      if (name === 'training_reads') { delete d.id; delete d.created_at; Object.assign(d, { user_id: META.USER_ID, email: 'karen@example.com.au', read_at: nowIso() }); }
      if (name === 'roster_drafts') Object.assign(d, { status: 'draft', eh_shift_id: null, error: null });
      return d;
    }

    const SESSION = { access_token: 'demo', token_type: 'bearer', user: { id: META.USER_ID, email: 'karen@example.com.au', aud: 'authenticated', role: 'authenticated' } };
    // resolve after every script on the page has run, so a shim or tour loaded after app.js is in place before boot continues
    const pageReady = () => new Promise(r => { const go = () => setTimeout(r, 0); if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true }); else go(); });
    const ok = data => Promise.resolve({ data, error: null });

    function rpcCall(name, params) {
      const q = {
        _range: null,
        range(a, b) { this._range = [a, b]; return this; },
        single() { return this; }, maybeSingle() { return this; },
        then(res, rej) {
          return Promise.resolve().then(() => {
            let out = RPC.call(name, params || {});
            if (this._range && Array.isArray(out.data)) out = { ...out, data: out.data.slice(this._range[0], this._range[1] + 1) };
            return out;
          }).then(res, rej);
        },
      };
      return q;
    }

    return {
      from: name => new Query(name),
      rpc: rpcCall,
      // private buckets (training screenshots): the demo guides have no pictures, so nothing to sign
      storage: { from: () => ({ createSignedUrls: paths => ok((paths || []).map(p => ({ path: p, signedUrl: null }))), createSignedUrl: () => ok({ signedUrl: null }) }) },
      functions: { invoke: (name, opts = {}) => Promise.resolve().then(() => RPC.fn(name, opts.body || {})) },
      auth: {
        getSession: () => pageReady().then(() => ({ data: { session: SESSION }, error: null })),
        getUser: () => ok({ user: SESSION.user }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() { } } } }),
        signInWithPassword: () => ok({ session: SESSION, user: SESSION.user }),
        signOut: () => ok(null),
        resetPasswordForEmail: () => ok({}),
        updateUser: () => ok({ user: SESSION.user }),
        mfa: {
          getAuthenticatorAssuranceLevel: () => ok({ currentLevel: 'aal2', nextLevel: 'aal2', currentAuthenticationMethods: [] }),
          listFactors: () => ok({ all: [{ id: 'demo-factor', status: 'verified', factor_type: 'totp' }], totp: [{ id: 'demo-factor', status: 'verified' }] }),
          enroll: () => ok({ id: 'demo-factor', totp: { qr_code: '', secret: 'DEMO' } }),
          challengeAndVerify: () => ok({}),
          unenroll: () => ok({}),
        },
      },
      channel: () => ({ on() { return this; }, subscribe() { return this; } }),
      removeChannel: () => { },
    };
  }

  let client = null;
  window.supabase = { createClient: () => client || (client = createDemoClient()) };
})();

// shared/hangr.js (loaded next) fills the app switcher by calling the real Hangr database.
// The demo makes no network calls, so its switcher is swapped for one that does nothing.
(function () {
  let ha;
  Object.defineProperty(window, 'HangrAuth', {
    configurable: true,
    get() { return ha; },
    set(v) { ha = v; if (ha) ha.switcher = async () => {}; }
  });
})();
