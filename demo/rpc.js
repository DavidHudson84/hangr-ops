/* Hangr Ops demo: every RPC and Edge Function the app calls, computed from the tables data.js built.
   Read RPCs aggregate the same rows the views hold, so a figure agrees wherever it shows (group = sum of
   stores, store screen = labour screens). Mutating RPCs change the in-memory tables and return the shape the
   app expects; nothing is sent or saved. */
(function () {
  'use strict';

  function create(T, M) {
    const { isoOf, dn, dow, weekEnd, ASOF, TODAY, STORES, SERVICES } = M;
    const r2 = x => Math.round(x * 100) / 100;
    const GST = 1.1;
    const SVC = Object.fromEntries(SERVICES.map((s, i) => [s.name, { ...s, i }]));
    const storeById = Object.fromEntries(STORES.map(s => [s.id, s]));
    const storeName = id => storeById[id]?.name || '';
    const custById = () => { const m = new Map(); for (const c of T.v_customers) m.set(c.id, c); return m; };
    let CB = custById();
    const cache = new Map();
    const memo = (key, f) => { if (!cache.has(key)) cache.set(key, f()); return cache.get(key); };
    const ordersOf = id => M.internalByCust.get(id) || [];
    const isRetailCust = id => { const c = CB.get(id); return c && !c.is_commercial; };
    const sumBy = (a, f) => a.reduce((s, x) => s + f(x), 0);
    const fmtShort = d => { const x = new Date(d * 864e5); return `${x.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][x.getUTCMonth()]}`; };
    const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

    /* ---------- sales from the weekly view ---------- */
    const weeklyBy = (pred, val = r => r.sales_gross) => { const m = new Map(); for (const r of T.v_sales_week) if (pred(r)) m.set(r.week_end, (m.get(r.week_end) || 0) + val(r)); return m; };
    const sumWeeks = (m, from, to) => { let s = 0; for (let w = from; w <= to; w += 7) s += m.get(isoOf(w)) || 0; return s; };

    /* ---------- marketing outcomes: each text gets the customer's orders inside its window, cut at their next text ---------- */
    const sendDaysByCust = memo('sendDays', () => { const m = new Map(); for (const s of T.sms_sends) if (s.customer_id && s._d != null && s.category !== 'test' && !['pending', 'queued', 'cancelled'].includes(s.status)) { const a = m.get(s.customer_id) || []; a.push(s._d); m.set(s.customer_id, a); } for (const a of m.values()) a.sort((x, y) => x - y); return m; });
    const purposeOf = () => Object.fromEntries(T.discount_types.map(d => [d.name, d.purpose]));
    function outcome(s) {
      if (s._out) return s._out;
      const D = s._d, W = s._window || 14;
      const later = (sendDaysByCust.get(s.customer_id) || []).find(d => d > D);
      const to = Math.min(D + W, later != null ? later : Infinity);
      const purpose = purposeOf();
      let orders = 0, sales = 0, first = null, redeemed = false, disc = 0; const names = [];
      for (const o of ordersOf(s.customer_id)) {
        if (o.d <= D || o.d > to) continue;
        orders++; sales += o.sales; if (first == null) first = o.d;
        if (o.dname && purpose[o.dname] === 'marketing') { redeemed = true; disc += o.discount; names.push(o.dname); }
      }
      return (s._out = { orders, sales, first, redeemed, disc, names, to });
    }
    const RESULT_CATS = new Set(['offer', 'welcome', 'winback', 'lapsing', 'custom', 'referral', 'review', 'uncollected', 'loyalty']);
    function smsResults(fromIso, toIso) {
      const from = dn(fromIso), to = toIso ? dn(toIso) : ASOF;
      const g = new Map();
      for (const s of T.sms_sends) {
        if (!RESULT_CATS.has(s.category) || s._d < from || s._d > to || !['sent', 'held'].includes(s.status)) continue;
        const k = (s.campaign_id || '-') + '|' + s._resultKey;
        let r = g.get(k);
        if (!r) { r = { campaign_id: s.campaign_id, category: s.category, template_key: s.template_key, sent: 0, sent_ordered: 0, sent_sales: 0, held: 0, held_ordered: 0, cost: 0, sent_orders: 0, held_orders: 0, held_sales: 0, sent_redeemed: 0, held_redeemed: 0, discount_given: 0, first_at: s.created_at, _d: s._d }; g.set(k, r); }
        const o = outcome(s);
        if (s.is_control) { r.held++; if (o.orders) r.held_ordered++; r.held_orders += o.orders; r.held_sales += o.sales; if (o.redeemed) r.held_redeemed++; }
        else { r.sent++; if (o.orders) r.sent_ordered++; r.sent_orders += o.orders; r.sent_sales += o.sales; if (o.redeemed) { r.sent_redeemed++; r.discount_given += o.disc; } r.cost += +s.cost; }
        if (s._d < r._d) { r._d = s._d; r.first_at = s.created_at; }
      }
      return [...g.values()].sort((a, b) => b._d - a._d).map(({ _d, ...r }) => ({ ...r, sent_sales: r2(r.sent_sales), held_sales: r2(r.held_sales), cost: r2(r.cost), discount_given: r2(r.discount_given) }));
    }

    /* ---------- discount lines and the rules in Admin > Discounts ---------- */
    function discountRows(fromIso, toIso) {
      const from = dn(fromIso), to = dn(toIso), rules = Object.fromEntries(T.discount_types.map(d => [d.name, d]));
      const reviews = new Map(T.discount_reviews.map(r => [r.receipt + '|' + r.discount_name, r]));
      return T.discount_lines.filter(x => x.o.d >= from && x.o.d <= to).map(({ o, prev }) => {
        const full = r2(o.sales + o.discount), pct = full ? Math.round(o.discount / full * 1000) / 10 : 0, R = rules[o.dname] || {};
        const flags = [];
        if (full > 0 && o.discount >= full - .005) flags.push('full');
        else if (R.max_pct != null && pct > +R.max_pct + .5) flags.push('over_pct');
        if (R.max_amount != null && o.discount > +R.max_amount + .005) flags.push('over_amount');
        if (R.expected_pct != null && Math.abs(pct - R.expected_pct) > 1.5 && !flags.includes('full')) flags.push('wrong_pct');
        if (R.min_order != null && full < R.min_order) flags.push('under_min');
        if (R.min_gap_days != null && prev != null && o.d - prev < R.min_gap_days) flags.push('recent_customer');
        if (o.unknownCustomer) flags.push('customer_unknown');
        if (o.addedLater) flags.push('added_later');
        const rv = reviews.get(o.id + '|' + o.dname);
        const emp = M.STAFF_BY_ID[o.emp];
        return { o, flags, full, pct, purpose: R.purpose || 'unsorted', rv, emp: emp ? emp.name.split(' ')[0] + ' ' + emp.name.split(' ')[1][0] : null, prev };
      });
    }

    /* ---------- the forecast behind the roster plan and the yearly comparison ---------- */
    const STREAM_SECS = { shirts: ['shirts'], dry_cleaning: ['dc_production', 'pressing'], wash_fold: ['wash_fold'] };
    function labourWeeks(pred) { const m = new Map(); for (const r of T.v_labour_week) if (pred(r)) { const o = m.get(r.week_end) || { h: 0, c: 0, sal: 0 }; o.h += +r.hours; o.c += +r.cost; o.sal += +r.salaried_cost; m.set(r.week_end, o); } return m; }
    const last4 = weekMap => ({ value: sumWeeks(weekMap, ASOF - 21, ASOF) / 4, base: 0, trend: 1 });
    function forecast(weekMap, weekEndDay) {
      const lyWe = weekEndDay - 364;
      const five = [-14, -7, 0, 7, 14].map(k => weekMap.get(isoOf(lyWe + k)) || 0);
      const base = median(five);
      const recent = sumWeeks(weekMap, ASOF - 77, ASOF), ly = sumWeeks(weekMap, ASOF - 77 - 364, ASOF - 364);
      const tr = ly ? recent / ly : 1;
      return { value: base * tr, base, trend: tr };
    }

    /* ---------- account health from the weekly invoices ---------- */
    function accountHealth() {
      const byAcc = new Map();
      for (const x of M.accWeekly) { const a = byAcc.get(x.contact_id) || new Map(); a.set(x.week_end, (a.get(x.week_end) || 0) + x.amount); byAcc.set(x.contact_id, a); }
      const W = ASOF, rows = [];
      for (const a of T.accounts) {
        const m = byAcc.get(a.contact_id) || new Map();
        const sum = (f, t) => { let s = 0; for (const [w, v] of m) if (w > f && w <= t) s += v; return s; };
        const billed26 = [...m.keys()].filter(w => w > W - 182 && w <= W).length;
        const win = billed26 < 10 ? 8 : 4;
        const recent = sum(W - win * 7, W), prior = sum(W - win * 7 * 4, W - win * 7), norm = prior / 3;
        const r12 = sum(W - 84, W), ly12 = sum(W - 84 - 364, W - 364), r52 = sum(W - 364, W);
        const weeks = [...m.keys()].filter(w => w <= W && m.get(w) > 0).sort((x, y) => x - y);
        const first = weeks[0], lastW = weeks[weeks.length - 1];
        let status = 'steady';
        if (!recent && !prior) status = r52 >= 2000 ? 'lost' : 'dormant';
        else if (first != null && first > W - 112) status = 'new';
        else if (!recent && norm > 0) status = 'stopped';
        else if (norm >= 500 / (win === 8 ? 1 : 1) && recent < norm * .75) status = 'down';
        else if (norm >= 500 && recent > norm * 1.25) status = 'up';
        const stream = T.accounts.find(x => x.contact_id === a.contact_id) && M.accWeekly.find(x => x.contact_id === a.contact_id)?.stream || 'commercial';
        rows.push({ contact_id: a.contact_id, name: a.name, segment: a.segment, stream, status, owner: a.owner, watch: a.watch, note: a.note, recent: r2(recent), norm: r2(norm), win, r12: r2(r12), ly12: r2(ly12), r52: r2(r52), last_week: lastW != null ? isoOf(lastW) : null,
          spark: [...m.entries()].filter(([w]) => w > W - 182 && w <= W).map(([w, v]) => ({ w: isoOf(w), a: r2(v) })) });
      }
      return { rows, last_week_end: isoOf(W) };
    }

    /* ---------- audience for one-off campaigns and offer periods ---------- */
    function custServices(id, from, to) {
      const g = new Map();
      for (const o of ordersOf(id)) {
        if (o.d < from || o.d > to) continue;
        const seen = new Set();
        for (const l of o.lines) {
          const grp = SERVICES[l.svc].group; if (!grp) continue;
          const x = g.get(grp) || { grp, orders: 0, sales: 0, first: o.d, last: o.d };
          if (!seen.has(grp)) { x.orders++; seen.add(grp); }
          x.sales += l.sales; x.first = Math.min(x.first, o.d); x.last = Math.max(x.last, o.d); g.set(grp, x);
        }
      }
      return g;
    }
    const suppressed = () => new Set(T.sms_suppression.map(s => s.mobile));
    const dnc = () => new Set(T.do_not_contact.map(d => d.customer_id));
    function audience(f = {}) {
      const sup = suppressed(), no = dnc();
      let out = T.v_customers.filter(c => !c.is_commercial && c.mobile && !sup.has('+61' + c.mobile.slice(1)) && (f.announcement || !no.has(c.id)));
      if (f.stores?.length) out = out.filter(c => f.stores.includes(c.store_id));
      if (f.tiers?.length) out = out.filter(c => f.tiers.includes(c.tier));
      if (f.quadrants?.length) out = out.filter(c => f.quadrants.includes(c.quadrant));
      if (f.max_days) out = out.filter(c => c.days_since <= f.max_days);
      const avg = c => c.orders_12m ? c.spend_12m / c.orders_12m : c.lifetime_spend / c.order_count;
      if (f.max_avg_ticket) out = out.filter(c => avg(c) < f.max_avg_ticket);
      if (f.min_avg_ticket) out = out.filter(c => avg(c) >= f.min_avg_ticket);
      if (!f.announcement) out = out.filter(c => c.order_count >= 3 || dn(c.first_order) < ASOF - 120);
      if (f.uses || f.never_uses || f.only_uses) {
        const from = ASOF - (f.service_days || 365) + 1;
        out = out.filter(c => {
          const g = custServices(c.id, from, ASOF); if (!g.size) return false;
          if (f.uses && !f.uses.some(x => g.has(x))) return false;
          if (f.never_uses && f.never_uses.some(x => g.has(x))) return false;
          if (f.only_uses && [...g.keys()].some(x => !f.only_uses.includes(x))) return false;
          return true;
        });
      }
      if (f.limit) out = out.slice(0, f.limit);
      return out;
    }
    const segs = t => { const n = [...t].length; return n <= 160 ? 1 : Math.ceil(n / 153); };
    const renderFor = (body, c) => (body || '').replace(/\{first_name\}/g, c?.first_name || 'there').replace(/\{store\}/g, storeName(c?.store_id) || 'Main Street').replace(/\{ends\}/g, fmtShort(TODAY + 30)).replace(/\{code\}/g, c ? M.refCode(c.id) : 'K7QX2M').replace(/\{review_url\}/g, 'g.page/r/mainstdc/review').replace(/\{ready_date\}/g, fmtShort(TODAY - 14)).replace(/\{month\}/g, 'October')
      .replace(/^(Hi [^,]+,)\s*/, `$1 ${T.sms_settings[0].header} `) + ' ' + T.sms_settings[0].footer;

    /* ---------- email previews (Admin > Monday reports, Marketing > Report) ---------- */
    const INK = '#16202E', PAPER = '#F4F0E7', LINE = '#E3DCCD', ACCENT = '#8E6B38', BRASS = '#B0894F', MUTE = '#4B4E58', GREEN = '#2F7A4C', RED = '#B4402E';
    const SERIF = "Georgia,'Times New Roman',serif", SANS = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const money = (v, dp = 0) => v == null || isNaN(v) ? '–' : (v < 0 ? '−$' : '$') + Math.abs(+v).toLocaleString('en-AU', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    const pctS = (a, b) => b ? `<span style="color:${a >= b ? GREEN : RED}">${a >= b ? '▲ +' : '▼ '}${((a / b - 1) * 100).toFixed(1)}%</span>` : '<span style="color:' + MUTE + '">–</span>';
    const cell = (s, x = '') => `<td style="padding:7px 8px;border-bottom:1px solid ${LINE};${x}">${s}</td>`;
    const ncell = (s, x = '') => cell(s, 'text-align:right;white-space:nowrap;' + x);
    const head = cols => `<tr>${cols.map((c, i) => `<th style="padding:6px 8px;border-bottom:1px solid ${LINE};font-size:11px;color:${MUTE};text-align:${i ? 'right' : 'left'}">${c}</th>`).join('')}</tr>`;
    const h3 = t => `<div style="font-family:${SERIF};font-size:17px;font-weight:600;margin:22px 0 8px">${t}</div>`;
    function frame(o) {
      return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background:${PAPER}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:720px">
<tr><td style="background:${INK};border-radius:12px 12px 0 0;padding:16px 22px"><table role="presentation" width="100%"><tr><td width="40"><img src="../email/hangr-mark.png" width="36" height="36" alt="" style="display:block"></td>
<td style="padding-left:10px"><div style="font-family:${SERIF};font-size:24px;font-weight:600;color:#FAF8F2">Hangr<span style="color:${BRASS}">.</span><span style="color:${BRASS};font-weight:500;margin-left:4px">Ops</span></div><div style="font-family:${SANS};font-size:12px;color:#8E99A8;margin-top:3px">Main St Dry Cleaners</div></td>
<td align="right" style="font-family:${SANS};font-size:12px;color:#C9CFD8">${o.right || ''}</td></tr></table></td></tr>
<tr><td style="background:#fff;border:1px solid ${LINE};border-top:0;border-radius:0 0 12px 12px;padding:24px 22px;font-family:${SANS};color:${INK};font-size:14px;line-height:1.5">
<div style="font-size:11px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:${ACCENT}">${o.eyebrow}</div>
<div style="font-family:${SERIF};font-size:26px;font-weight:600;line-height:1.15;margin:4px 0 0">${o.title}</div>${o.body}
<table role="presentation" style="margin-top:22px"><tr><td style="background:${INK};border-radius:8px"><a href="#" style="display:inline-block;padding:10px 18px;font-family:${SANS};font-size:14px;font-weight:600;color:#fff;text-decoration:none">Open in Hangr Ops</a></td></tr></table>
</td></tr><tr><td align="center" style="padding:14px 10px 4px;font-family:${SANS};font-size:11px;color:#8E8676">Sent by Hangr Ops for Main St Dry Cleaners · demo, made-up data</td></tr></table></td></tr></table></body></html>`;
    }
    function storeReport(storeId, weekIso, withLabour) {
      const st = storeById[storeId], wk = dn(weekIso || isoOf(ASOF));
      const ret = weeklyBy(r => r.store_id === storeId && r.channel === 'retail');
      const cur = ret.get(isoOf(wk)) || 0, last = ret.get(isoOf(wk - 7)) || 0, ly = ret.get(isoOf(wk - 364)) || 0;
      const avg12 = sumWeeks(ret, wk - 77, wk) / 12;
      let run = 0; { const dir = cur >= last ? 1 : -1; for (let w = wk; ; w -= 7) { const a = ret.get(isoOf(w)) || 0, b = ret.get(isoOf(w - 7)) || 0; if ((a - b) * dir >= 0 && b) run++; else break; if (run > 12) break; } }
      const svc = new Map(), svc12 = new Map();
      for (const r of T.v_sales_week) if (r.store_id === storeId && r.channel === 'retail') { const w = dn(r.week_end); if (w === wk) svc.set(r.service, (svc.get(r.service) || 0) + r.sales_gross); if (w > wk - 84 && w <= wk) svc12.set(r.service, (svc12.get(r.service) || 0) + r.sales_gross / 12); }
      const orders = M.orders.filter(o => o.st.id === storeId && !o.cust.commercial && o.d > wk - 7 && o.d <= wk);
      const custs = new Set(orders.map(o => o.cust.id));
      const fresh = [...custs].filter(id => ordersOf(id)[0].d > wk - 7).length;
      const back = [...custs].filter(id => { const os = ordersOf(id); const i = os.findIndex(o => o.d > wk - 7); return i > 0 && os[i].d - os[i - 1].d >= 182; }).length;
      const labour = T.v_labour_week.filter(r => r.store_id === storeId && r.week_end === isoOf(wk) && r.section === 'store_service').reduce((a, r) => a + +r.cost, 0);
      const pts = [];
      pts.push(`Retail ${money(cur)}, ${cur >= avg12 ? 'above' : 'below'} the 12-week average of ${money(avg12)}.`);
      if (ly) pts.push(`${cur >= ly ? 'Up' : 'Down'} ${Math.abs((cur / ly - 1) * 100).toFixed(1)}% on the same week last year.`);
      if (run >= 2) pts.push(`${run} weeks in a row ${cur >= last ? 'rising' : 'falling'}.`);
      const best = [...svc.entries()].map(([k, v]) => [k, v, svc12.get(k) || 0]).filter(x => x[2] > 100).sort((a, b) => (b[1] / b[2]) - (a[1] / a[2]));
      if (best[0]) pts.push(`${best[0][0]} had the strongest week against its average (${pctS(best[0][1], best[0][2]).replace(/<[^>]+>/g, '')}).`);
      const body = `
        <table role="presentation" width="100%" style="margin-top:16px;border-collapse:collapse"><tr>
          ${[['Retail sales', money(cur), ''], ['vs last week', money(last), pctS(cur, last)], ['vs same week last year', money(ly), pctS(cur, ly)], ['12-week average', money(avg12), pctS(cur, avg12)]].map(([l, v, d]) => `<td style="padding:10px;border:1px solid ${LINE};border-radius:8px;vertical-align:top"><div style="font-size:12px;color:${MUTE}">${l}</div><div style="font-family:${SERIF};font-size:22px;font-weight:600">${v}</div><div style="font-size:12px">${d}</div></td>`).join('')}
        </tr></table>
        ${h3('Key points')}<ul style="margin:0;padding-left:18px">${pts.map(p => `<li>${p}</li>`).join('')}</ul>
        ${h3('Last 12 weeks')}<table width="100%" style="border-collapse:collapse;font-size:13px">${head(['Week ending', 'Retail', 'Last year', 'Change'])}
          ${[...Array(12)].map((_, i) => wk - i * 7).map(w => { const a = ret.get(isoOf(w)) || 0, b = ret.get(isoOf(w - 364)) || 0; const mx = Math.max(...[...Array(12)].map((_, j) => ret.get(isoOf(wk - j * 7)) || 0)); return `<tr>${cell(fmtShort(w))}${ncell(`<span style="display:inline-block;width:${Math.round(a / mx * 120)}px;height:8px;background:${BRASS};border-radius:2px;margin-right:6px"></span>${money(a)}`)}${ncell(money(b))}${ncell(pctS(a, b))}</tr>`; }).join('')}</table>
        ${h3('Services this week')}<table width="100%" style="border-collapse:collapse;font-size:13px">${head(['Service', 'This week', '12-week average', 'Change'])}
          ${[...svc.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr>${cell(esc(k))}${ncell(money(v))}${ncell(money(svc12.get(k)))}${ncell(pctS(v, svc12.get(k)))}</tr>`).join('')}</table>
        ${h3('Customers')}<p style="margin:0">${custs.size} customers served, ${fresh} new, ${back} back after six months or more. ${orders.length} tickets at ${money(sumBy(orders, o => o.sales) / (orders.length || 1), 2)} on average.</p>
        ${withLabour ? `${h3('Counter wages')}<p style="margin:0">${money(labour)} on ${money(cur / GST)} retail ex GST: <b>${cur ? (labour / (cur / GST) * 100).toFixed(1) : '–'}%</b> (target 25%).</p>` : ''}`;
      return { subject: `${st.name}: week ending ${fmtShort(wk)}, retail ${money(cur)}`, html: frame({ eyebrow: `${esc(st.name)} · weekly report`, title: `Week ending ${fmtShort(wk)}`, right: 'Monday report', body }) };
    }
    function marketingReport(weekIso) {
      const wk = dn(weekIso || isoOf(ASOF));
      const win = (from, to) => smsResults(isoOf(from), isoOf(to));
      // per message, against each message's own held-back customers (messages with 20+ held back), then added up
      const tot = rows => rows.reduce((t, r) => { const a = r.sent ? r.sent_sales / r.sent : 0, h = r.held ? r.held_sales / r.held : 0, ok = r.held >= 20;
        return { sent: t.sent + r.sent, cost: t.cost + r.cost, ordered: t.ordered + r.sent_ordered, held: t.held + r.held, hord: t.hord + r.held_ordered, inc: t.inc + (ok ? (a - h) * r.sent : 0), mcost: t.mcost + (ok ? r.cost : 0), msent: t.msent + (ok ? r.sent : 0), hsent: t.hsent + (r.held ? r.sent : 0) }; }, { sent: 0, cost: 0, ordered: 0, held: 0, hord: 0, inc: 0, mcost: 0, msent: 0, hsent: 0 });
      const t13 = tot(win(wk - 90, wk)), t4 = tot(win(wk - 27, wk));
      // four weeks is too few held-back customers to measure on its own, so it's valued at the 13-week rate per text
      const per = t13.msent ? t13.inc / t13.msent : 0; t4.inc = per * t4.hsent;
      const rows = win(wk - 90, wk);
      const pc = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '–';
      const body = `
        <table role="presentation" width="100%" style="margin-top:16px;border-collapse:collapse"><tr>
          ${[['Texts sent, 4 weeks', t4.sent.toLocaleString('en-AU'), money(t4.cost, 2) + ' in SMS'], ['Ordered after a text', pc(t4.ordered, t4.sent), 'held back: ' + pc(t4.hord, t4.held)], ['Extra sales caused', money(t4.inc), '4 weeks, at the 13-week rate'], ['Return per $1 of SMS', t13.mcost ? money(t13.inc / t13.mcost, 2) : '–', 'last 13 weeks, against the held back']].map(([l, v, d]) => `<td style="padding:10px;border:1px solid ${LINE};vertical-align:top"><div style="font-size:12px;color:${MUTE}">${l}</div><div style="font-family:${SERIF};font-size:22px;font-weight:600">${v}</div><div style="font-size:12px;color:${MUTE}">${d}</div></td>`).join('')}
        </tr></table>
        ${h3('By message, last 13 weeks')}<table width="100%" style="border-collapse:collapse;font-size:13px">${head(['Message', 'Sent', 'Ordered', 'Held back ordered', 'Extra sales', 'Per $1'])}
          ${rows.map(r => { const a = r.sent ? r.sent_sales / r.sent : 0, h = r.held ? r.held_sales / r.held : 0, inc = r.held >= 20 ? (a - h) * r.sent : null; return `<tr>${cell(esc(r.template_key))}${ncell(r.sent)}${ncell(pc(r.sent_ordered, r.sent))}${ncell(pc(r.held_ordered, r.held))}${ncell(inc == null ? '<span style="color:' + MUTE + '">too few held back</span>' : money(inc))}${ncell(inc == null || !r.cost ? '–' : money(inc / r.cost, 2))}</tr>`; }).join('')}</table>
        <p style="font-size:12px;color:${MUTE};margin-top:12px">Each text is credited with the customer's orders inside its window, against the 10% held back. Sales include GST.</p>`;
      return { subject: `Marketing results: week ending ${fmtShort(wk)}`, html: frame({ eyebrow: 'Marketing results', title: `Week ending ${fmtShort(wk)}`, right: 'Monday report', body }) };
    }

    /* ================================ the RPCs ================================ */
    /* ---------- made-up rows for the VA's daily jobs (built once, changed in place by the screens) ---------- */
    const vaRng = M.makeRng('va-jobs');
    const recentRetail = () => M.customers.filter(c => !c.commercial && c.row && c.row.days_since < 365);
    const demoReplies = () => memo('replies', () => {
      const texted = T.sms_sends.filter(s => s.customer_id && s.status === 'sent' && s._d >= TODAY - 20 && s._d <= TODAY).sort((a, b) => b._d - a._d);
      const BODIES = [['reply', 'Thanks! Is the 20% off good on doonas too?'], ['reply', 'Hi, can I pick up after 6 on Thursday?'], ['stop', 'STOP'], ['reply', 'Lovely, thank you. My suit came up beautifully.'], ['reply', 'Wrong number, sorry. I don\'t know a Matilda'], ['reply', 'Do you do wedding dress preservation? Need a quote'], ['reply', 'Is Kangaroo Flat open on Sunday?'], ['reply', 'Thank you!']];
      return BODIES.map(([kind, body], i) => { const s = texted[(i * 7) % texted.length]; const c = s && CB.get(s.customer_id); const at = (s ? s._d : TODAY - 1) + (i % 2);
        return { id: 'rp' + i, customer_id: s?.customer_id || null, customer: c?.full_name || null, store: s ? storeName(c?.store_id) : '', from: s ? s.mobile.replace(/^\+61/, '0') : '0491570001', received_at: M.stamp(Math.min(at, TODAY), 9 + i, 5 * i), kind, dnc: false, body,
          our_text: s?.body || null, our_text_at: s ? M.stamp(s._d, 11, 4) : null, status: i < 5 && kind === 'reply' ? 'open' : 'done', note: i >= 5 ? 'Rang back, booked in for Friday' : null, handled_at: i >= 5 ? M.stamp(Math.min(at + 1, TODAY), 10, 30) : null }; });
    });
    const demoFixups = () => memo('fixups', () => {
      const rows = recentRetail().filter(c => !c.mobile || vaRng() < .006).slice(0, 23).map((c, i) => ({ customer_id: c.id, name: c.full, store: c.st.name, last_order: c.row.last_order, orders_12m: c.row.orders_12m ?? c.row.order_count, problem: !c.mobile ? (i % 4 === 0 ? 'bad_mobile' : 'no_mobile') : 'text_failed', shown: !c.mobile ? (i % 4 === 0 ? '5443 2210' : '') : c.mobile, detail: c.mobile ? 'Twilio: number not in service' : null }));
      return { total: rows.length, rows };
    });
    const demoCodes = () => memo('codes', () => ({
      discounts: [{ name: 'Staff family 15%', first_seen: isoOf(ASOF - 6), uses: 4, amount: 38.6, purpose: 'unsorted', va_note: '' }, { name: 'Formal 20% (Spring)', first_seen: isoOf(ASOF - 13), uses: 19, amount: 214.5, purpose: 'unsorted', va_note: 'Spring racing text offer, October' }, ...T.discount_types.slice(0, 3).map(d => ({ name: d.name, first_seen: d.first_seen, uses: 20 + d.name.length, amount: r2(d.name.length * 11.3), purpose: d.purpose, va_note: '' }))],
      services: [{ name: 'Sneaker clean', channel: 'retail', lines: 11, sales: 418, confirmed: false, va_note: '' }, { name: 'Gown preservation box', channel: 'retail', lines: 2, sales: 330, confirmed: false, va_note: 'Wedding dress boxed after cleaning' }, ...SERVICES.map(s => ({ name: s.name, channel: s.channel, lines: 0, sales: 0, confirmed: true, va_note: '' }))],
    }));

    const R = {
      security_settings: () => ({ require_mfa: false }),

      dash_weeks: ({ p_from }) => memo('weeks', () => {
        const m = new Map();
        for (const r of T.v_sales_week) {
          if (r.channel === 'other') continue;
          const k = r.store_id + '|' + r.week_end + '|' + r.channel;
          const o = m.get(k) || { store_id: r.store_id, week_end: r.week_end, channel: r.channel, sales: 0, discounts: 0, orders: 0, pieces: 0 };
          o.sales += r.sales_gross; o.discounts += r.discounts; o.orders += r.orders; o.pieces += r.pieces; m.set(k, o);
        }
        return [...m.values()].map(o => ({ ...o, sales: r2(o.sales), discounts: r2(o.discounts) }));
      }).filter(r => !p_from || r.week_end >= p_from),

      dash_months: () => memo('months', () => {
        const m = new Map();
        for (const r of T.v_sales_month) {
          if (r.channel === 'other') continue;
          const k = r.store_id + '|' + r.month_start + '|' + r.channel;
          const o = m.get(k) || { store_id: r.store_id, month_start: r.month_start, channel: r.channel, sales: 0, orders: 0, pieces: 0 };
          o.sales += r.sales_gross; o.orders += r.orders; o.pieces += r.pieces; m.set(k, o);
        }
        return [...m.values()].map(o => ({ ...o, sales: r2(o.sales) }));
      }),

      dash_customer_tiers: () => memo('tiers', () => {
        const m = new Map();
        for (const c of T.v_customers) { const k = c.store_id + '|' + c.tier + '|' + c.is_commercial; const o = m.get(k) || { store_id: c.store_id, tier: c.tier, is_commercial: c.is_commercial, customers: 0, spend_12m: 0 }; o.customers++; o.spend_12m += c.spend_12m; m.set(k, o); }
        return [...m.values()].map(o => ({ ...o, spend_12m: r2(o.spend_12m) }));
      }),

      dash_once_only: () => STORES.map(s => { const cs = T.v_customers.filter(c => c.store_id === s.id && !c.is_commercial); return { store_id: s.id, one_visit: cs.filter(c => c.order_count === 1).length, total: cs.length }; }),

      dash_ticket_weeks: ({ p_from }) => memo('tickets', () => {
        const m = new Map();
        for (const o of M.orders) {
          if (o.cust.commercial || o.sales <= 0) continue;
          const we = isoOf(weekEnd(o.d)), k = o.st.id + '|' + we;
          const x = m.get(k) || { store_id: o.st.id, week_end: we, orders: 0, sales: 0 }; x.orders++; x.sales += o.sales; m.set(k, x);
        }
        return [...m.values()].map(x => ({ ...x, sales: r2(x.sales) }));
      }).filter(r => !p_from || r.week_end >= p_from),

      dash_order_mix: ({ p_days = 84 }) => memo('mix' + p_days, () => {
        const BANDS = [[20, 'Under $20'], [30, '$20 to $30'], [50, '$30 to $50'], [100, '$50 to $100'], [Infinity, '$100 and over']];
        const TIERS = ['VIP', 'Regular', 'Casual', 'Lapsed'];
        const m = new Map();
        const add = (store, kind, period, label, sort, sales) => { const k = [store, kind, period, label].join('|'); const x = m.get(k) || { store_id: store, kind, period, label, sort, orders: 0, sales: 0 }; x.orders++; x.sales += sales; m.set(k, x); };
        for (const o of M.orders) {
          if (o.cust.commercial || o.sales <= 0) continue;
          const cur = o.d > ASOF - p_days, ly = o.d > ASOF - p_days - 364 && o.d <= ASOF - 364;
          if (!cur && !ly) continue;
          const b = BANDS.findIndex(x => o.sales < x[0]);
          add(o.st.id, 'band', cur ? 'cur' : 'ly', BANDS[b][1], b + 1, o.sales);
          if (cur) { const t = CB.get(o.cust.id)?.tier || 'Casual'; add(o.st.id, 'tier', 'cur', t, TIERS.indexOf(t) + 1, o.sales); }
        }
        return [...m.values()].map(x => ({ ...x, sales: r2(x.sales) }));
      }),

      dash_customers_period: ({ p_days = 30 }) => memo('cp' + p_days, () => {
        const from = ASOF - p_days + 1;
        return STORES.map(s => {
          const o = { store_id: s.id, customers: 0, vip: 0, regular: 0, casual: 0, new_customers: 0, came_back: 0, one_order: 0, orders: 0, sales: 0, win_from: isoOf(from), win_to: isoOf(ASOF) };
          for (const c of T.v_customers) {
            if (c.store_id !== s.id || c.is_commercial || dn(c.last_order) < from) continue;
            const os = ordersOf(c.id); const inWin = os.filter(x => x.d >= from && x.d <= ASOF); if (!inWin.length) continue;
            o.customers++; o.orders += inWin.length; o.sales += sumBy(inWin, x => x.sales);
            if (c.lifetime_spend >= 2000) o.vip++; else if (c.lifetime_spend >= 500) o.regular++; else o.casual++;
            if (os[0].d >= from) o.new_customers++;
            const i = os.indexOf(inWin[0]); if (i > 0 && inWin[0].d - os[i - 1].d >= 182) o.came_back++;
            if (c.order_count === 1) o.one_order++;
          }
          o.sales = r2(o.sales); return o;
        });
      }),

      customer_services_period: ({ p_customer, p_days = 365 }) => {
        const to = ASOF, from = Math.max(M.D0, to - p_days + 1);
        return [...custServices(p_customer, from, to).values()].map(x => ({ grp: x.grp, orders: x.orders, sales: r2(x.sales), first_used: isoOf(x.first), last_used: isoOf(x.last), win_from: isoOf(from), win_to: isoOf(to) }));
      },

      service_mix: ({ p_days = 365 }) => memo('svcmix' + p_days, () => {
        const from = ASOF - p_days + 1, rows = new Map(), profiles = new Map();
        for (const c of T.v_customers) {
          if (c.is_commercial || dn(c.last_order) < from) continue;
          const g = custServices(c.id, from, ASOF); if (!g.size) continue;
          profiles.set(c.store_id, (profiles.get(c.store_id) || 0) + 1);
          for (const grp of Object.keys({ shirts: 1, dry_cleaning: 1, household: 1, wash_fold: 1, repairs: 1, curtains: 1, formal: 1, shoes_leather: 1 })) {
            const k = grp + '|' + c.store_id; const x = rows.get(k) || { grp, store_id: c.store_id, used: 0, not_used: 0 };
            if (g.has(grp)) x.used++; else x.not_used++; rows.set(k, x);
          }
        }
        return { from: isoOf(from), to: isoOf(ASOF), profiles: [...profiles.values()].reduce((a, b) => a + b, 0), rows: [...rows.values()] };
      }),

      customer_marketing_history: ({ p_customer }) => {
        const texts = T.sms_sends.filter(s => s.customer_id === p_customer && s.category !== 'test' && ['sent', 'held'].includes(s.status)).sort((a, b) => b._d - a._d).map(s => {
          const o = outcome(s);
          return { at: s.created_at, template: s.template_key, category: s.category, held_back: s.is_control, orders: o.orders, first_order: o.first != null ? isoOf(o.first) : null, window_to: isFinite(o.to) ? isoOf(o.to) : 'infinity', sales: r2(o.sales), redeemed: o.redeemed, discounts: o.names.join(', '), discount: r2(o.disc) };
        });
        const discounts = ordersOf(p_customer).filter(o => o.dname).reverse().map(o => ({ date: isoOf(o.d), name: o.dname, discount: o.discount, sales: r2(o.sales + o.discount), store: o.st.name, employee: M.STAFF_BY_ID[o.emp]?.name.split(' ')[0] || null }));
        return { texts, discounts };
      },

      referral_code: ({ p_customer }) => M.refCode(p_customer),
      referral_lookup: ({ p_code }) => {
        const codes = memo('refcodes', () => { const m = new Map(); for (const c of T.v_customers) if (!c.is_commercial) m.set(M.refCode(c.id), c); return m; });
        const c = codes.get(String(p_code).toUpperCase()); if (!c) return [];
        return [{ customer_id: c.id, full_name: c.full_name, store: storeName(c.store_id), last_order: c.last_order, referrals: T.referrals.filter(r => r.referrer_customer_id === c.id).length }];
      },
      referral_report: () => ({
        credit: T.sms_settings[0].referral_credit, invites_sent: T.sms_sends.filter(s => s._resultKey === 'referral_invite' && s.status === 'sent').length,
        rows: T.referrals.slice().sort((a, b) => a.created_at < b.created_at ? 1 : -1).map(r => {
          const ref = CB.get(r.referrer_customer_id), since = dn(String(r.created_at).slice(0, 10));
          const os = r.referee_customer_id ? ordersOf(r.referee_customer_id).filter(o => o.d >= since) : [];
          return { ...r, referrer: ref?.full_name, referrer_store: storeName(ref?.store_id), referee_orders: os.length, referee_sales: r2(sumBy(os, o => o.sales)) };
        }),
      }),
      review_report: ({ p_days = 90 }) => STORES.map(s => {
        const from = TODAY - p_days;
        const asks = T.sms_sends.filter(x => x.category === 'review' && x.store_id === s.id && x._d > from && x.status === 'sent').length;
        const rv = T.reviews_log.filter(x => x.store_id === s.id && dn(String(x.created_at).slice(0, 10)) > from);
        const st = T.stores.find(x => x.id === s.id);
        return { store_id: s.id, store: s.name, url: st?.google_review_url || null, asks: st?.google_review_url ? asks : 0, asks_queued: st?.google_review_url ? 3 : 0, reviews: rv.length, avg_rating: rv.length ? (sumBy(rv, x => x.rating) / rv.length).toFixed(1) : null };
      }),

      sms_results: ({ p_from }) => smsResults(p_from),
      offer_ab_results: () => {
        const cy = M.CYCLES.find(c => c.cycle_no === 5), off = M.OFFERS.find(o => o.b);
        const rows = ['A', 'B'].map(ab => {
          const ss = T.sms_sends.filter(s => s.ab === ab && s.status === 'sent' && s.campaign_id === cy.campaign_id);
          const out = ss.map(outcome);
          return { cycle: M.cycleName(cy), slot: off.slot, offer: off.name, ab_label: off.ab, ab, sent: ss.length, ordered: out.filter(o => o.orders).length, redeemed: out.filter(o => o.redeemed).length, sales: r2(sumBy(out, o => o.sales)), opted_out: ab === 'B' ? 2 : 1, still_counting: false };
        });
        return rows.filter(r => r.sent);
      },
      message_catalogue: () => [
        ...T.offer_library.flatMap(o => Object.entries(o.variants).map(([v, x]) => ({ grp: 'Offers', name: `Offer ${o.slot}: ${o.name} (${v})`, body: x.body }))),
        { grp: 'Offers', name: 'Low spenders', body: T.sms_settings[0].low_spender_body },
        ...T.sms_templates.map(t => ({ grp: 'Flows and templates', name: t.name, body: t.body })),
        ...T.marketing_programs.map(p => ({ grp: p.kind === 'yearly' ? 'Yearly campaigns' : 'Service reminders', name: p.name, body: p.body })),
      ],
      offer_preview: ({ p_cycle }) => {
        const cy = T.offer_cycles.find(c => c.id === p_cycle); const i = T.offer_cycles.slice().sort((a, b) => a.starts_on < b.starts_on ? -1 : 1).indexOf(cy);
        const aud = audience({ max_days: 365 }).filter(c => c.order_count >= 3);
        const by_offer = {}, by_wave = {}; let low = 0;
        for (const c of aud) {
          const avg = c.orders_12m ? c.spend_12m / c.orders_12m : c.lifetime_spend / c.order_count;
          if (avg < 30) { low++; continue; }
          const slot = ((i + M.hashStr(c.id) % 6) % 6) + 1, name = M.OFFERS[slot - 1].name;
          by_offer[`${slot}. ${name}`] = (by_offer[`${slot}. ${name}`] || 0) + 1; by_wave['Wave ' + slot] = (by_wave['Wave ' + slot] || 0) + 1;
        }
        return { total: aud.length, by_offer, low_spenders: low, by_wave, est_cost: r2(aud.length * .9 * .15), held_back_pct: 10 };
      },
      offer_approve: ({ p_cycle }) => { const cy = T.offer_cycles.find(c => c.id === p_cycle); const n = audience({ max_days: 365 }).length; if (cy) { cy.status = 'queued'; cy.approved_by = M.USER_ID; cy.approved_at = new Date().toISOString(); } return { queued: Math.round(n * .9), skipped_cap: Math.round(n * .03) }; },
      campaign_cancel: ({ p_campaign }) => { let n = 0; for (const s of T.sms_sends) if (s.campaign_id === p_campaign && ['pending', 'queued'].includes(s.status)) { s.status = 'cancelled'; n++; } const c = T.campaigns.find(x => x.id === p_campaign); if (c && c.kind !== 'offer') c.status = 'cancelled'; const cy = T.offer_cycles.find(x => x.campaign_id === p_campaign); if (cy) cy.status = 'draft'; return n; },
      campaign_preview: ({ p_filters = {}, p_body = '' }) => { const a = audience(p_filters); const sample = renderFor(p_body || 'Hi {first_name}, …', a[0]); const sg = segs(sample); return { recipients: a.length, segments: sg, est_cost: r2(a.length * (p_filters.announcement ? 1 : .9) * sg * .075), sample }; },
      campaign_create: ({ p_name, p_filters = {}, p_body }) => { const id = 'c' + Date.now().toString(36); T.campaigns.push({ id, org_id: M.ORG_ID, kind: p_filters.announcement ? 'announcement' : 'custom', name: p_name, status: 'draft', template_key: null, body: p_body, segment: p_filters, notes: null, created_by: M.USER_ID, created_at: new Date().toISOString(), approved_by: null, approved_at: null, starts_on: null, program_id: null }); return id; },
      campaign_schedule: ({ p_campaign, p_date, p_time }) => { const c = T.campaigns.find(x => x.id === p_campaign); if (!c || c.status !== 'draft') throw new Error('only drafts can be rescheduled'); if (p_time && (p_time < '09:00' || p_time >= '19:00')) throw new Error('texts can only go between 9:00am and 7:00pm'); c.starts_on = p_date || null; c.send_time = p_time || null; return new Date().toISOString(); },
      campaign_counts: ({ p_ids = [] }) => p_ids.map(id => { const c = T.campaigns.find(x => x.id === id); if (!c) return null; const n = audience(c.segment || {}).length; return { campaign_id: id, recipients: n, waiting: c.status === 'approved' ? n : 0, sent: 0, failed: 0, held: 0, cancelled: 0, parts: Math.max(1, Math.ceil(((c.body || '').length + 60) / 153)) }; }).filter(Boolean),
      campaign_update: ({ p_campaign, p_name, p_filters = {}, p_body }) => { const c = T.campaigns.find(x => x.id === p_campaign); if (!c || c.status !== 'draft') throw new Error('only drafts can be changed'); Object.assign(c, { name: p_name, body: p_body, segment: p_filters, kind: p_filters.announcement ? 'announcement' : 'custom' }); return audience(p_filters).length; },
      campaign_approve: ({ p_campaign }) => { const c = T.campaigns.find(x => x.id === p_campaign); if (c) { c.status = 'approved'; c.approved_by = M.USER_ID; c.approved_at = new Date().toISOString(); } let n = 0; for (const s of T.sms_sends) if (s.campaign_id === p_campaign && s.status === 'pending') { s.status = 'queued'; n++; } return n || audience(c?.segment || {}).length; },
      preview_flows: () => ({ as_of: isoOf(ASOF), dry_run: true, onboarding: 7, lapsing: 3, winback: 2, uncollected: 1, review: 5 }),
      run_flows_admin: () => ({ as_of: isoOf(ASOF), dry_run: false, onboarding: 0, lapsing: 0, winback: 0, uncollected: 0, review: 0, note: 'already ran today' }),
      program_switch: ({ p_program, p_on }) => { const p = T.marketing_programs.find(x => x.id === p_program); if (p) { p.enabled = !!p_on; p.approved_by = p_on ? M.USER_ID : null; p.approved_at = p_on ? new Date().toISOString() : null; } return true; },
      program_preview: ({ p_program }) => {
        const p = T.marketing_programs.find(x => x.id === p_program); if (!p) throw new Error('Not found');
        if (p.kind === 'yearly') { let y = 2026; let d = dn(`${y}-${String(p.start_month).padStart(2, '0')}-${String(p.start_day).padStart(2, '0')}`); if (d < TODAY) d = dn(`${y + 1}-${String(p.start_month).padStart(2, '0')}-${String(p.start_day).padStart(2, '0')}`); const n = audience({ max_days: p.filters?.max_days || 730 }).length; return { starts_on: isoOf(d), audience: n, est_cost: r2(n * .9 * .15) }; }
        let due = 0, next30 = 0, hist = 0;
        for (const c of T.v_customers) { if (c.is_commercial) continue; const g = custServices(c.id, M.D0, ASOF).get(p.service_grp); if (!g) continue; hist++; const at = g.last + p.after_days; if (at <= TODAY && at > TODAY - 7) due++; else if (at > TODAY && at <= TODAY + 30) next30++; }
        return { due_now: due, next_30_days: next30, with_history: hist, history_to: isoOf(ASOF) };
      },
      program_prepare_now: ({ p_program }) => { const p = T.marketing_programs.find(x => x.id === p_program); const pv = R.program_preview({ p_program }); if (p?.campaign_id) return { already: true }; const id = R.campaign_create({ p_name: `${p.name} ${pv.starts_on.slice(0, 4)}`, p_filters: p.filters || {}, p_body: p.body }); const c = T.campaigns.find(x => x.id === id); c.starts_on = pv.starts_on; c.program_id = p.id; p.campaign_id = id; return { messages: Math.round(pv.audience * .9), starts_on: pv.starts_on }; },
      send_test_sms: ({ p_mobile, p_body, p_first_name, p_store }) => {
        const d = String(p_mobile || '').replace(/\D/g, ''); if (!/^04\d{8}$/.test(d) && !/^614\d{8}$/.test(d)) throw new Error('That doesn\'t look like an Australian mobile.');
        if (!String(p_body || '').trim()) throw new Error('Type a message first.');
        const body = renderFor(p_body, null).replace(/^(Hi )there,/, `$1${p_first_name || 'Jen'},`).replace(/Main Street store/g, `${p_store || 'Main Street'} store`);
        const to = d.startsWith('04') ? '+61' + d.slice(1) : '+' + d;
        T.sms_sends.push({ id: 't' + Date.now(), org_id: M.ORG_ID, store_id: null, customer_id: null, campaign_id: null, category: 'test', template_key: null, mobile: to, body, is_marketing: false, is_control: false, status: 'queued', scheduled_for: null, provider: null, provider_sid: null, cost: 0, error: null, created_at: new Date().toISOString(), sent_at: null, legacy_id: null, service_group: null, ab: null, _d: TODAY, _window: 0 });
        return { to, in_hours: true, length: [...body].length, texts: segs(body), body };
      },
      loyalty_prepare: () => ({ waiting: 'November isn\'t over yet. Its picks appear on 1 December once the month\'s orders are loaded. October\'s picks are below.' }),
      loyalty_redraw: ({ p_pick }) => { const p = T.loyalty_picks.find(x => x.id === p_pick); if (!p) return false; const ms = dn(p.month), me = ms + 30; const pool = T.v_customers.filter(c => c.store_id === p.store_id && !c.is_commercial && c.id !== p.customer_id && ordersOf(c.id).filter(o => o.d >= ms && o.d <= me).length >= 2); p.customer_id = pool[(p.redraws * 7 + 3) % pool.length].id; p.redraws++; return true; },
      loyalty_confirm: ({ p_pick }) => { const p = T.loyalty_picks.find(x => x.id === p_pick); if (p) { p.status = 'confirmed'; p.confirmed_by = M.USER_ID; p.confirmed_at = new Date().toISOString(); } return true; },

      discount_report: ({ p_from, p_to }) => {
        const rows = discountRows(p_from, p_to);
        const sentDays = new Map(); for (const s of T.sms_sends) if (s.customer_id && s.status === 'sent' && s._d != null) { const a = sentDays.get(s.customer_id) || []; a.push(s._d); sentDays.set(s.customer_id, a); }
        const byD = new Map(), byS = new Map();
        for (const x of rows) {
          const k = x.o.dname; const d = byD.get(k) || { name: k, purpose: x.purpose, orders: 0, _c: new Set(), _t: new Set(), unmatched: 0, discount: 0, sales: 0 };
          d.orders++; d.discount += x.o.discount; d.sales += x.full;
          if (x.o.unknownCustomer) d.unmatched++; else { d._c.add(x.o.cust.id); if ((sentDays.get(x.o.cust.id) || []).some(sd => sd < x.o.d && sd >= x.o.d - 30)) d._t.add(x.o.cust.id); }
          byD.set(k, d);
          const sk = x.o.st.name + '|' + k; const s = byS.get(sk) || { store: x.o.st.name, name: k, orders: 0, discount: 0 }; s.orders++; s.discount += x.o.discount; byS.set(sk, s);
        }
        return { by_discount: [...byD.values()].sort((a, b) => b.discount - a.discount).map(({ _c, _t, ...d }) => ({ ...d, customers: _c.size, texted_customers: _t.size, discount: r2(d.discount), sales: r2(d.sales) })), by_store: [...byS.values()].map(s => ({ ...s, discount: r2(s.discount) })) };
      },
      discount_checks: ({ p_from, p_to }) => {
        const rows = discountRows(p_from, p_to);
        const flagged = rows.filter(x => x.flags.length).sort((a, b) => b.o.d - a.o.d).map(x => ({ date: isoOf(x.o.d), store: x.o.st.name, receipt: x.o.id, order_no: x.o.no, discount_name: x.o.dname, discount: x.o.discount, full_price: x.full, pct: x.pct, employee: x.emp, customer_id: x.o.unknownCustomer ? null : x.o.cust.id, customer: x.o.unknownCustomer ? null : x.o.cust.full, prev_order: x.prev != null ? isoOf(x.prev) : null, flags: x.flags, outcome: x.rv?.outcome || null, note: x.rv?.note || null, reviewed_by: x.rv?.reviewed_email || null, reviewed_at: x.rv?.reviewed_at || null }));
        const from = dn(p_from), to = dn(p_to);
        const taken = new Map(); for (const o of M.orders) if (!o.cust.commercial && o.d >= from && o.d <= to) { const k = o.emp + '|' + o.st.id; taken.set(k, (taken.get(k) || 0) + 1); }
        const emp = new Map();
        for (const x of rows) {
          const k = x.o.emp + '|' + x.o.st.id; const e = emp.get(k) || { employee: x.emp, store: x.o.st.name, orders_taken: taken.get(k) || 0, discounted: 0, discount: 0, counter_orders: 0, counter_discount: 0, _cp: [], flagged: 0, to_check: 0, misuse: 0, misuse_amount: 0, full_off: 0, added_later: 0 };
          e.discounted++; e.discount += x.o.discount;
          if (x.purpose === 'counter') { e.counter_orders++; e.counter_discount += x.o.discount; e._cp.push(x.pct); }
          if (x.flags.length && !(x.flags.length === 1 && x.flags[0] === 'customer_unknown')) { e.flagged++; if (!x.rv || x.rv.outcome === 'checking') e.to_check++; }
          if (x.rv?.outcome === 'misuse') { e.misuse++; e.misuse_amount += x.o.discount; }
          if (x.flags.includes('full')) e.full_off++; if (x.flags.includes('added_later')) e.added_later++;
          emp.set(k, e);
        }
        const by_employee = [...emp.values()].map(({ _cp, ...e }) => ({ ...e, discount: r2(e.discount), counter_discount: r2(e.counter_discount), misuse_amount: r2(e.misuse_amount), counter_avg_pct: _cp.length ? Math.round(_cp.reduce((a, b) => a + b, 0) / _cp.length * 10) / 10 : null })).sort((a, b) => a.store.localeCompare(b.store) || b.discounted - a.discounted);
        const store_norms = STORES.map(s => { const cp = rows.filter(x => x.o.st === s && x.purpose === 'counter').map(x => x.pct); return { store: s.name, counter_avg_pct: cp.length ? Math.round(cp.reduce((a, b) => a + b, 0) / cp.length * 10) / 10 : null }; });
        const periods = [...new Set(rows.map(x => isoOf(weekEnd(x.o.d))))].sort();
        return { periods, flagged, by_employee, store_norms };
      },

      // one order behind a discount check (17 Dec 2026): opens from the flagged lists in a new window
      discount_order: ({ p_receipt }) => {
        const all = discountRows('2000-01-01', isoOf(ASOF + 7)), hit = all.filter(x => x.o.id === p_receipt);
        if (!hit.length) return { discounts: [], customer: null, services: [], orders_before: [], other_discounts: [] };
        const { o } = hit[0], rules = Object.fromEntries(T.discount_types.map(d => [d.name, d]));
        const emp = id => { const e = M.STAFF_BY_ID[id]; return e ? e.name.split(' ')[0] + ' ' + e.name.split(' ')[1][0] : null; };
        const discounts = hit.map(x => { const R = rules[x.o.dname] || {}; return { date: isoOf(o.d), store: o.st.name, order_no: o.no, status: 'Collected', full_price: x.full, sales: r2(o.sales), pieces: o.pieces, pct: x.pct, employee: x.emp, taken_by: x.emp, collected_by: emp(o.emp), prev_order: x.prev != null ? isoOf(x.prev) : null,
          discount_name: x.o.dname, purpose: x.purpose, discount: r2(x.o.discount), intake_known: true, intake_discount: x.flags.includes('added_later') ? 0 : r2(x.o.discount), max_pct: R.max_pct ?? null, max_amount: R.max_amount ?? null, expected_pct: R.expected_pct ?? null, min_order: R.min_order ?? null, min_gap_days: R.min_gap_days ?? null,
          flags: x.flags, outcome: x.rv?.outcome || null, note: x.rv?.note || null }; });
        const cu = o.unknownCustomer ? null : o.cust;
        const services = o.lines.map(l => ({ service: SERVICES[l.svc].name, pieces: l.pieces, sales: r2(l.sales), discount: null, date: isoOf(o.d), time: o.time, taken_by: emp(o.emp), collected_by: emp(o.emp), status: 'Collected' }));
        const orders_before = cu ? ordersOf(cu.id).filter(x => x.d < o.d && x.d >= o.d - 180).sort((a, b) => b.d - a.d).map(x => ({ date: isoOf(x.d), store: x.st.name, sales: r2(x.sales), pieces: x.pieces, status: 'Collected' })) : [];
        const other_discounts = cu ? all.filter(x => x.o.cust === cu && x.o.id !== p_receipt && x.o.d >= o.d - 365).sort((a, b) => b.o.d - a.o.d).map(x => ({ date: isoOf(x.o.d), receipt: x.o.id, order_no: x.o.no, discount_name: x.o.dname, discount: r2(x.o.discount), employee: x.emp, flags: x.flags })) : [];
        return { discounts, customer: cu ? { id: cu.id, name: cu.full } : null, services, orders_before, other_discounts };
      },
      // WeddingDay (16 Dec 2026): a few made-up gowns on customer pages; WeddingDay itself isn't in the demo
      customer_gowns: ({ p_customer }) => {
        const c = CB.get(p_customer); if (!c || c.is_commercial) return [];
        const h = M.hashStr(String(p_customer)); if (h % 113) return [];
        const stages = ['received', 'spotted', 'cleaned', 'pressed', 'ready', 'collected'], st = stages[h % stages.length];
        const booked = ASOF - 4 - (h % 14);
        return [{ no: 'WD-' + (1040 + h % 60), docket: null, service: h % 2 ? 'Clean, press and box' : 'Clean and press', fulfil: 'pickup', store: storeName(c.store_id), booked: isoOf(booked), due: isoOf(booked + 21), stage: st, overdue: false, hold: null, cancelled: false, url: '#/customer/' + p_customer }];
      },
      account_health: () => memo('acc', accountHealth),

      // forecast accuracy: made-up 52-week results for each series and method (the real one is logged weekly)
      mfa_fresh: () => true,
      // Hangr Marketing: Main St is a client (client pages only; the Workroom is Hangr's own staff)
      // account CRM (11 Dec 2026): the demo has no SameDay, so no driver reports or stop links
      account_service: () => ({ rows: [] }),
      crm_overview: () => ({ rows: [], followups_due: 0, driver_new: 0 }),
      crm_timeline: () => [],
      crm_driver_reports: () => [],
      crm_driver_review: () => true,
      account_links_refresh: () => 0,
      // customer email (11 Dec 2026): nothing sent yet in the demo
      email_results: () => [],
      email_campaign_preview: () => ({ customers: 412, signups: 18, held_back: 43, with_email: 1268 }),
      people_starters: () => [],
      mkt_me: () => ({ marketer: false, client_orgs: [T.orgs[0].id], actor_orgs: [T.orgs[0].id] }),
      mkt_decide: ({ p_item, p_decision, p_note }) => { const i = T.mkt_items.find(x => x.id === p_item); if (i) { i.status = p_decision; i.client_note = p_note || i.client_note; i.updated_at = new Date().toISOString(); } return true; },
      mkt_set_standing: ({ p_on }) => { T.mkt_settings[0].standing_approval = !!p_on; return true; },
      mkt_drop: ({ p_note, p_files }) => { T.mkt_dropbox.unshift({ id: 'd' + Date.now(), org_id: T.orgs[0].id, created_at: new Date().toISOString(), created_by_email: 'karen@example.com.au', note: p_note, files: p_files || [], status: 'new', used_note: null }); return true; },
      mkt_enquiry_done: ({ p_id, p_done }) => { const e = T.mkt_enquiries.find(x => x.id === p_id); if (e) e.status = p_done ? 'done' : 'new'; return true; },
      mkt_client_brands: () => T.mkt_brands.map(b => ({ id: b.id, name: b.name })),
      mkt_blog_suggest: ({ p_kind, p_idea, p_brand }) => { T.mkt_blog_ideas.unshift({ id: 'i' + Date.now(), org_id: T.orgs[0].id, brand_id: p_brand, source: 'client', kind: p_kind, idea: p_idea, status: 'new', hangr_note: null, created_at: new Date().toISOString(), created_by_email: 'karen@example.com.au' }); return true; },
      forecast_accuracy: () => {
        const SER = { retail_total: [11.8, 8.9, 13.4, 9.6, 8.7], pcs_shirts: [9.4, 7.2, 12.1, 7.9, 7.0], pcs_dry_cleaning: [12.6, 9.1, 15.8, 11.2, 9.8], pcs_wash_fold: [31.5, 24.8, 33.0, 27.4, 25.9], main_st: [12.9, 10.1, 14.2, 10.4, 9.9], kangaroo_flat: [14.8, 11.6, 16.9, 12.3, 11.4], strathdale: [22.4, 15.7, 24.9, 19.6, 17.0] };
        const METH = ['last_week', 'last_4_weeks', 'same_week_ly', 'ly_x_trend', 'blend'];
        const out = [];
        for (const [series, miss] of Object.entries(SER)) METH.forEach((method, i) => { const m = miss[i]; out.push({ series, method, avg_miss_pct: m, within_10_pct: Math.max(8, Math.round(100 - m * 3.4)), bias_pct: +(((series.length + i) % 5 - 2) * 0.9).toFixed(1), weeks: 52, live_weeks: 1 }); });
        return out;
      },
      // the repairs team works from Main Street: every store's repair sales against repair wages, totals only
      repairs_totals: ({ p_from, p_to }) => {
        const isRep = r => SVC[r.service]?.section === 'alterations';
        const wk = new Map(), bs = new Map();
        for (const r of T.v_sales_week) if (isRep(r) && r.week_end >= p_from && r.week_end <= p_to) { const o = wk.get(r.week_end) || { week_end: r.week_end, sales: 0, pieces: 0, hours: 0, cost: 0 }; o.sales += r.sales_gross / GST; o.pieces += r.pieces; wk.set(r.week_end, o); bs.set(r.store_id, (bs.get(r.store_id) || 0) + r.sales_gross / GST); }
        for (const r of T.v_labour_week) if (r.section === 'alterations' && r.week_end >= p_from && r.week_end <= p_to) { const o = wk.get(r.week_end) || { week_end: r.week_end, sales: 0, pieces: 0, hours: 0, cost: 0 }; o.hours += +r.hours; o.cost += +r.cost; wk.set(r.week_end, o); }
        return { weeks: [...wk.values()].sort((a, b) => a.week_end < b.week_end ? -1 : 1).map(w => ({ ...w, sales: r2(w.sales), hours: r2(w.hours), cost: r2(w.cost) })), by_store: [...bs.entries()].map(([id, v]) => ({ store: storeName(id), sales: r2(v) })).sort((a, b) => b.sales - a.sales) };
      },

      /* ---------- reviews, replies and the VA's daily jobs ---------- */
      review_recent: ({ p_limit = 60 }) => T.reviews_log.slice().sort((a, b) => a.created_at < b.created_at ? 1 : -1).slice(0, p_limit).map(v => ({ ...v, store: storeName(v.store_id), customer: v.customer_id ? CB.get(v.customer_id)?.full_name || '' : '', sms: v.sms || null })),
      review_match: ({ p_store, p_q }) => {
        const q = String(p_q || '').toLowerCase().trim(); if (q.length < 2) return [];
        const asked = new Set(T.sms_sends.filter(s => s.category === 'review' && s._d >= TODAY - 60).map(s => s.customer_id));
        return M.customers.filter(c => !c.commercial && c.row && c.full.toLowerCase().includes(q)).map(c => ({ id: c.id, name: c.full, store: c.st.name, mobile: c.mobile ? c.mobile.slice(0, 4) + ' ••• ' + c.mobile.slice(-3) : null, last_order: c.row.last_order, asked: asked.has(c.id), _s: (asked.has(c.id) ? 0 : 2) + (c.st.id === p_store ? 0 : 1) }))
          .sort((a, b) => a._s - b._s || (a.last_order < b.last_order ? 1 : -1)).slice(0, 8).map(({ _s, ...c }) => c);
      },
      review_log: ({ p_store, p_rating, p_reviewer, p_review_date, p_link, p_notes, p_customer, p_thank }) => {
        const c = p_customer ? M.customers.find(x => x.id === p_customer) : null;
        const thanks = p_thank && c ? (c.mobile ? 'queued' : 'no_mobile') : null;
        T.reviews_log.push({ id: 'rv' + Date.now(), org_id: M.ORG_ID, store_id: p_store, customer_id: p_customer || null, rating: p_rating, reviewer: p_reviewer, review_date: p_review_date, thanks, link: p_link, notes: p_notes, logged_by: M.USER_ID, created_at: new Date().toISOString() });
        return { thanks };
      },
      data_health: () => {
        const ls = isoOf(ASOF), wk = k => isoOf(ASOF - k * 7);
        const R = M.customers.filter(c => !c.commercial && c.row && c.row.days_since < 365);
        return {
          last_sunday: ls, replies_open: demoReplies().filter(r => r.status === 'open' && r.kind === 'reply').length,
          reviews_7d: T.reviews_log.filter(v => String(v.created_at).slice(0, 10) >= isoOf(TODAY - 7)).length,
          fixups: demoFixups().rows.length, codes_open: demoCodes().discounts.filter(d => !d.va_note).length + demoCodes().services.filter(s => !s.confirmed && !s.va_note).length,
          referrals_uncredited: T.referrals.filter(r => r.status === 'logged').length, draw_pending: 0,
          feeds: [
            { label: 'Sales Incoming by service and order', loaded_to: ls, last_upload: '2026-11-23T10:12:00+11:00', missing: [] },
            { label: 'Customer Orders', loaded_to: ls, last_upload: '2026-11-23T10:31:00+11:00', missing: [] },
            { label: 'Coupons and Discounts', loaded_to: wk(1), last_upload: '2026-11-16T11:05:00+11:00', missing: [wk(10)] },
          ],
          thin_weeks: [], failed_uploads: [{ at: '2026-11-23T10:24:00+11:00', kind: 'discounts', file: 'Coupons and Discounts 16-22 Nov.xlsx', notes: 'Discounts ticked but the Paid + Active filter was off: re-run the report with both ticked.' }],
          _n: R.length,
        };
      },
      replies_list: ({ p_status = 'open' }) => { const sup = new Set(T.sms_suppression.map(o => o.mobile)); return demoReplies().filter(r => p_status === 'all' || r.status === p_status).map(r => ({ ...r, opted_out: sup.has('+61' + String(r.from).replace(/\D/g, '').replace(/^61/, '0').slice(1)) })); },
      reply_set: ({ p_id, p_status, p_note }) => { const r = demoReplies().find(x => x.id === p_id); if (r) { r.status = p_status; r.note = p_note || r.note; r.handled_at = p_status === 'done' ? new Date().toISOString() : null; } return true; },
      va_optouts: () => ({
        optouts: T.sms_suppression.slice().sort((a, b) => a.opted_out_at < b.opted_out_at ? 1 : -1).map(o => ({ mobile: o.mobile.replace(/^\+61/, '0'), customer: M.customers.find(c => c.mobile && '+61' + c.mobile.slice(1) === o.mobile)?.full || '', at: o.opted_out_at, reason: o.reason })),
        dnc: T.do_not_contact.map(d => { const c = M.customers.find(x => x.id === d.customer_id); return { customer: c?.full || '', store: c?.st.name || '', at: d.logged_at, reason: d.reason }; }),
      }),
      va_optout_add: ({ p_mobile, p_reason }) => { const d = String(p_mobile || '').replace(/\D/g, '').replace(/^614/, '04'); if (!/^04\d{8}$/.test(d)) throw new Error('That doesn\'t look like an Australian mobile.'); if (T.sms_suppression.some(o => o.mobile === '+61' + d.slice(1))) return true; T.sms_suppression.push({ org_id: M.ORG_ID, mobile: '+61' + d.slice(1), reason: p_reason || 'Added by hand', source: 'admin', opted_out_at: new Date().toISOString() }); return true; },
      va_dnc_add: ({ p_customer, p_reason }) => { if (!T.do_not_contact.some(d => d.customer_id === p_customer)) T.do_not_contact.push({ org_id: M.ORG_ID, customer_id: p_customer, reason: p_reason || null, logged_by: 'karen@example.com.au', logged_at: new Date().toISOString() }); demoReplies().forEach(r => { if (r.customer_id === p_customer) r.dnc = true; }); return true; },
      customer_fixups: () => demoFixups(),
      customer_fixup_skip: ({ p_customer }) => { const f = demoFixups(); f.rows = f.rows.filter(r => r.customer_id !== p_customer); f.total = f.rows.length; return true; },
      va_codes: () => demoCodes(),
      va_code_note: ({ p_kind, p_name, p_note }) => { const d = demoCodes(); const row = (p_kind === 'discount' ? d.discounts : d.services).find(x => x.name === p_name); if (row) row.va_note = p_note; return true; },
      store_labour_totals: (a) => { const m = new Map();
        for (const r of T.v_labour_week) if (r.store_id === a.p_store && r.section !== 'alterations' && r.week_end >= a.p_from && r.week_end <= a.p_to) { const o = m.get(r.week_end) || { week_end: r.week_end, cost: 0, hours: 0 }; o.cost += +r.cost; o.hours += +r.hours; m.set(r.week_end, o); }
        return [...m.values()].sort((x, y) => x.week_end < y.week_end ? -1 : 1); },
      sales_yoy: () => memo('yoy', () => {
        const W = ASOF, rows = [];
        const add = (stream, m) => rows.push({ stream, w1: r2(sumWeeks(m, W, W)), w1ly: r2(sumWeeks(m, W - 364, W - 364)), w4: r2(sumWeeks(m, W - 21, W)), w4ly: r2(sumWeeks(m, W - 21 - 364, W - 364)), w12: r2(sumWeeks(m, W - 77, W)), w12ly: r2(sumWeeks(m, W - 77 - 364, W - 364)) });
        for (const s of STORES) add('retail:' + s.pre, weeklyBy(r => r.store_id === s.id && r.channel === 'retail', r => r.sales_gross / GST));
        add('commercial', weeklyBy(r => r.channel === 'commercial', r => r.sales_gross / GST));
        return { rows, last_week_end: isoOf(W) };
      }),

      roster_plan: ({ p_week }) => {
        const wStart = dn(p_week), wEnd = wStart + 6;
        const tg = Object.fromEntries(T.roster_targets.map(r => [r.key, +r.value]));
        const locById = Object.fromEntries(T.labour_locations.map(l => [l.eh_location_id, l]));
        const pros = {};
        for (const r of T.labour_roster) {
          const d = dn(r.work_date); if (d < wStart || d > wEnd) continue;
          const l = locById[r.eh_location_id]; if (!l || l.store_id) continue;
          const st = ['dc_production', 'pressing'].includes(l.section) ? 'dry_cleaning' : l.section;
          const o = pros[st] ||= { h: 0, unpub: 0 }; o.h += +r.hours; if (!r.published) o.unpub++;
        }
        const prosH = st => pros[st] ? r2(pros[st].h) : null;
        const streams = Object.entries(STREAM_SECS).map(([stream, secs]) => {
          const pcs = weeklyBy(r => SVC[r.service]?.section === stream, r => r.pieces), sal = weeklyBy(r => SVC[r.service]?.section === stream, r => r.sales_gross / GST);
          const useL4 = stream === 'dry_cleaning'; const fp = useL4 ? last4(pcs) : forecast(pcs, wEnd), fs = useL4 ? last4(sal) : forecast(sal, wEnd);
          const lab = labourWeeks(r => secs.includes(r.section) && !r.store_id);
          const l4 = [0, 7, 14, 21].map(k => lab.get(isoOf(ASOF - k)) || { h: 0, c: 0 }), last = lab.get(isoOf(ASOF)) || { h: 0, c: 0 };
          const h4 = sumBy(l4, x => x.h) / 4, c4 = sumBy(l4, x => x.c) / 4;
          const pn = tg['pph_normal_' + stream], pt = tg['pph_target_' + stream];
          return { stream, fc_method: useL4 ? 'last_4_weeks' : 'ly_x_trend', basis: useL4 ? `average of the last 4 weeks, ${Math.round(fp.value).toLocaleString('en-AU')} pieces` : `same week last year ${Math.round(fp.base).toLocaleString('en-AU')} pieces, ${fp.trend >= 1 ? '+' : ''}${((fp.trend - 1) * 100).toFixed(0)}% trend`, pieces: Math.round(fp.value), sales: r2(fs.value), pph_normal: pn, pph_target: pt, need_normal: r2(fp.value / pn), need_target: r2(fp.value / pt), h4: r2(h4), hl: r2(last.h), cph: h4 ? r2(c4 / h4) : null, rostered: prosH(stream), rostered_unpublished: pros[stream] ? pros[stream].unpub : null };
        });
        const overhead = ['plant_shared', 'delivery', 'admin'].map(st => { const lab = labourWeeks(r => r.section === st && !r.store_id); const l4 = [0, 7, 14, 21].map(k => lab.get(isoOf(ASOF - k)) || { h: 0, c: 0 }); const h4 = sumBy(l4, x => x.h) / 4; return { st, h4: r2(h4), hl: r2((lab.get(isoOf(ASOF)) || { h: 0 }).h), cph: h4 ? r2(sumBy(l4, x => x.c) / 4 / h4) : 0, rostered: prosH(st) }; });
        const locs = T.labour_locations;
        const stores = STORES.map(s => {
          const sl4 = s.key === 'strath', sw = weeklyBy(r => r.store_id === s.id && r.channel === 'retail', r => r.sales_gross / GST), sal = sl4 ? last4(sw) : forecast(sw, wEnd);
          const myLocs = locs.filter(l => l.store_id === s.id && l.section === 'store_service').map(l => l.eh_location_id);
          const rost = T.labour_roster.filter(r => myLocs.includes(r.eh_location_id) && dn(r.work_date) >= wStart && dn(r.work_date) <= wEnd);
          const sh = T.v_labour_shift.filter(r => r.store_id === s.id && r.section === 'store_service' && dn(r.work_date) > ASOF - 28 && !r.flag);
          const nc = T.v_labour_nonclock.filter(r => r.store_id === s.id && r.section === 'store_service' && dn(r.work_date) > ASOF - 28);
          const h4 = sumBy(sh, r => +r.hours) / 4, c4 = sumBy(sh, r => +r.cost) / 4, salaried = sumBy(nc, r => +r.cost) / 4;
          const cph = h4 ? c4 / h4 : 32, budget = sal.value * (tg.store_wage_pct || 25) / 100 - salaried;
          return { store_id: s.id, name: s.name, fc_method: sl4 ? 'last_4_weeks' : 'ly_x_trend', sales_fc: r2(sal.value), rostered: rost.length ? r2(sumBy(rost, r => +r.hours)) : null, h4: r2(h4), affordable: r2(Math.max(0, budget / cph)), salaried: salaried ? r2(salaried) : null, cph: r2(cph) };
        });
        const intake = {}, wh = {};
        const oFrom = ASOF - 55;
        let tot = 0; for (const o of M.orders) if (!o.cust.commercial && o.d >= oFrom) { const k = ((dow(o.d) + 6) % 7) + 1; intake[k] = (intake[k] || 0) + 1; tot++; }
        for (const k in intake) intake[k] = r2(intake[k] / tot * 100);
        const PLANT = ['shirts', 'dc_production', 'pressing', 'wash_fold', 'plant_shared', 'admin', 'delivery'];
        for (const r of T.v_labour_shift) if (!r.store_id && PLANT.includes(r.section) && dn(r.work_date) >= oFrom) { const k = ((dow(dn(r.work_date)) + 6) % 7) + 1; wh[k] = (wh[k] || 0) + +r.hours; }
        const pt = Object.keys(pros).length ? r2(sumBy(Object.values(pros), x => x.h)) : null;
        return { week_start: isoOf(wStart), sales_loaded_to: isoOf(ASOF), targets: tg, streams, overhead, stores, weekday_intake: intake, weekday_hours: wh, plant_rostered: pt };
      },

      eh_link_status: () => ({ linked: true, write_enabled: !!T.eh_link?.[0]?.write_enabled, key_set: true }),

      upload_check: ({ p_kind }) => ({ expected: [], existing: [], locked: false, history: [], period_sales: p_kind === 'orders' ? STORES.map(s => ({ store: s.name, sales: 0 })) : [] }),
      upload_begin: ({ p_kind, p_file, p_grain, p_from, p_to }) => { const id = 'u' + Date.now().toString(36); T.uploads.unshift({ id, org_id: M.ORG_ID, kind: p_kind, file_name: p_file, grain: p_grain, date_from: p_from, date_to: p_to, store_ids: [], rows_in: 0, status: 'loading', notes: 'demo: nothing is saved', uploaded_by: 'karen@example.com.au', uploaded_via: 'web', created_at: new Date().toISOString(), finished_at: null }); return id; },
      ingest_sales: ({ p_upload, p_rows }) => { const u = T.uploads.find(x => x.id === p_upload); if (u) u.rows_in += p_rows.length; return { inserted: p_rows.length }; },
      ingest_orders: ({ p_upload, p_rows }) => R.ingest_sales({ p_upload, p_rows }),
      ingest_order_lines: ({ p_upload, p_rows }) => R.ingest_sales({ p_upload, p_rows }),
      ingest_discounts: ({ p_upload, p_rows }) => R.ingest_sales({ p_upload, p_rows }),
      ingest_service_totals: ({ p_rows }) => ({ stores_written: [...new Set((p_rows || []).map(r => r.store))], checked: [] }),
      upload_finish: ({ p_upload }) => { const u = T.uploads.find(x => x.id === p_upload); if (u) { u.status = 'done'; u.finished_at = new Date().toISOString(); } return true; },
      unlock_period: ({ p_lock, p_reason }) => { const l = T.data_locks.find(x => x.id === p_lock); if (l) { l.unlocked_at = new Date().toISOString(); l.unlocked_by = M.USER_ID; l.unlock_reason = p_reason; } return true; },
    };

    /* ---------- Edge Functions ---------- */
    const FN = {
      // Ask Hangr: the demo has no AI behind it, so it says so and points to the screen that has the answer
      'ops-ask': body => body.action === 'status'
        ? { me: { role: 'admin', org_name: 'Main St Dry Cleaners', spent_usd: 1.84, cap_usd: 20 } }
        : { answer: 'This is the demo, so Ask Hangr has no AI behind it here. On your own login it answers from your own figures: sales by store, wage %, customers and accounts, the same numbers you see on the screens. For "' + String(body.question || '').slice(0, 120) + '", try the Group, Stores or Labour screens in this demo.', spent_usd: 1.84, cap_usd: 20 },
      'admin-users': body => {
        if (body.action !== 'list') return { message: body.action === 'invite' ? `Invite ready for ${body.email || 'them'}. (Demo: no email is sent.)` : 'Done. (Demo: nothing is sent.)' };
        const sid = k => STORES.find(s => s.key === k).id;
        return {
          can_reset_2fa: true,
          owners: [{ email: 'karen@example.com.au', two_factor: true, last_sign_in: '2026-11-24T08:52:00+11:00' }],
          members: [
            { id: 'm1', user_id: 'u1', full_name: 'Tash Nguyen', email: 'tash@example.com.au', role: 'org_admin', store_id: null, two_factor: true, last_sign_in: '2026-11-23T16:20:00+11:00' },
            { id: 'm2', user_id: 'u2', full_name: 'Priya Sharma', email: 'priya@example.com.au', role: 'store_manager', store_id: sid('kf'), two_factor: true, last_sign_in: '2026-11-23T08:05:00+11:00' },
            { id: 'm3', user_id: 'u3', full_name: 'Ellie Watson', email: 'ellie@example.com.au', role: 'store_manager', store_id: sid('strath'), two_factor: true, last_sign_in: '2026-11-21T09:40:00+11:00' },
            { id: 'm4', user_id: 'u4', full_name: 'Josie Park', email: 'josie@example.com.au', role: 'va', store_id: null, two_factor: true, last_sign_in: '2026-11-23T10:11:00+11:00' },
            { id: 'm5', user_id: 'u5', full_name: 'Raj Patel', email: 'raj@example.com.au', role: 'org_admin', store_id: null, two_factor: false, last_sign_in: null },
          ],
          invites: [{ id: 'i1', email: 'mia@example.com.au', full_name: 'Mia Kowalski', role: 'store_manager', store_id: sid('main') }],
        };
      },
      // roster builder: marks waiting shifts as sent (unpublished) without calling anything
      'eh-roster': body => {
        if (!T.eh_link?.[0]?.write_enabled) return { error: 'Sending to Employment Hero is switched off. Turn it on in the roster builder first.' };
        let sent = 0, updated = 0, sid = 77000 + T.roster_drafts.length;
        for (const d of T.roster_drafts) if (d.week_start === body.week_start && d.scope === body.scope && ['draft', 'edited', 'error'].includes(d.status)) {
          if (d.eh_shift_id) updated++; else { d.eh_shift_id = sid++; sent++; }
          d.status = 'sent'; d.error = null; d.sent_at = new Date().toISOString();
        }
        return { sent, updated, failed: 0, results: [], note: 'Demo: nothing is sent to Employment Hero.' };
      },
      'store-reports': body => {
        if (body.mode === 'test') return { to: ['karen@example.com.au'] };
        if (body.mode === 'page') return { to: String(body.to || '').split(/[,;\s]+/).filter(Boolean), note: 'Demo: nothing is emailed.' };
        return body.kind === 'marketing' ? marketingReport(body.week) : storeReport(body.store_id, body.week, !!body.labour);
      },
    };

    return {
      call(name, params) {
        const f = R[name];
        if (!f) { console.warn('[demo] no RPC', name); return { data: null, error: { message: `${name} isn't part of the demo` } }; }
        try { return { data: f(params), error: null }; } catch (e) { console.error('[demo] rpc', name, e); return { data: null, error: { message: e.message } }; }
      },
      fn(name, body) { const f = FN[name]; if (!f) return { data: null, error: { message: `${name} isn't part of the demo` } }; try { return { data: f(body), error: null }; } catch (e) { console.error(e); return { data: null, error: { message: e.message } }; } },
      invalidate() { cache.delete('tiers'); cache.delete('acc'); CB = custById(); },
    };
  }

  window.DemoRpc = { create, invalidate: () => window.__demo?.RPC?.invalidate() };
})();
