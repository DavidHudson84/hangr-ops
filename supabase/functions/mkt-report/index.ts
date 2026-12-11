// Hangr Marketing monthly report. One page per client per month: what Hangr did, what the texts caused against
// the customers held back, customers won and won back, reviews, Google search health, what's coming.
//   {mode:'cron', secret}                 pg_cron 2nd-5th of the month: drafts last month's report for every client
//                                         that has none yet, then tells David they're ready to check (never sends to clients)
//   {mode:'build', org_id, month, summary?}  workroom login: (re)builds a draft, saving Hangr's summary words
//   {mode:'publish', id}                  workroom login: client can see it; emailed to the client's report_to list
//   {mode:'test', id}                     workroom login: emails it to the logged-in person only
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const URL_ = Deno.env.get('SUPABASE_URL')!, SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const APP = 'https://ops.hangr.au/';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
type R = any;

const MON = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const monthName = (s: string) => { const x = new Date(s + 'T00:00:00Z'); return `${MON[x.getUTCMonth()]} ${x.getUTCFullYear()}`; };
const dShort = (s: string) => { const x = new Date(s); return x.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'Australia/Melbourne' }); };
const money = (n: number | null | undefined, dp = 0) => n == null ? '–' : (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const pc = (x: number | null) => x == null ? '–' : (x * 100).toFixed(1) + '%';
const rate = (a: number, b: number) => b ? a / b : null;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const GREEN = '#2F7A4C', RED = '#B4402E', INK = '#16202E', MUTE = '#4B4E58', LINE = '#E3DCCD', PAPER = '#F4F0E7', ACCENT = '#8E6B38', ACCENT2 = '#B0894F', CLOUD = '#FAF8F2';
const SERIF = "Georgia,'Times New Roman',serif", SANS = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const col = (x: number | null) => x == null ? MUTE : x >= 0 ? GREEN : RED;

function frame(o: { org: string; title: string; right: string; body: string }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600&family=Geist:wght@400;600&display=swap" rel="stylesheet">
<style>@media screen{.hs{font-family:'Fraunces',Georgia,serif!important}.hb{font-family:'Geist',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif!important}}</style></head>
<body style="margin:0;padding:0;background:${PAPER}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:720px">
<tr><td style="background:${INK};border-radius:12px 12px 0 0;padding:16px 22px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  <td width="40" valign="middle"><img src="${APP}email/hangr-mark.png" width="36" height="36" alt="" style="display:block;border:0"></td>
  <td valign="middle" style="padding-left:10px"><div class="hs" style="font-family:${SERIF};font-size:24px;font-weight:600;color:${CLOUD};line-height:1.1;white-space:nowrap">Hangr<span style="color:${ACCENT2}">.</span><span style="color:${ACCENT2};font-weight:500;margin-left:4px">Marketing</span></div>
    <div class="hb" style="font-family:${SANS};font-size:12px;color:#8E99A8;margin-top:3px">${esc(o.org)}</div></td>
  <td align="right" valign="middle" class="hb" style="font-family:${SANS};font-size:12px;color:#C9CFD8;line-height:1.4">${o.right}</td>
</tr></table></td></tr>
<tr><td class="hb" style="background:#ffffff;border:1px solid ${LINE};border-top:0;border-radius:0 0 12px 12px;padding:24px 22px;font-family:${SANS};color:${INK};font-size:14px;line-height:1.5">
  <div style="font-size:11px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:${ACCENT}">Monthly report</div>
  <div class="hs" style="font-family:${SERIF};font-size:26px;font-weight:600;line-height:1.15;color:${INK};margin:4px 0 0">${o.title}</div>
  ${o.body}
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px"><tr><td style="background:${INK};border-radius:8px"><a href="${APP}#/hm/report" style="display:inline-block;padding:10px 18px;font-family:${SANS};font-size:14px;font-weight:600;color:#ffffff;text-decoration:none">Open your reports in Hangr</a></td></tr></table>
</td></tr>
<tr><td align="center" class="hb" style="padding:14px 10px 4px;font-family:${SANS};font-size:11px;color:#8E8676">Prepared by Hangr Marketing for ${esc(o.org)} · <a href="${APP}" style="color:#8E8676">ops.hangr.au</a></td></tr>
</table></td></tr></table></body></html>`;
}

const h2 = (t: string, sub = '') => `<div class="hs" style="font-family:${SERIF};font-size:18px;font-weight:600;color:${INK};margin:28px 0 2px">${t}</div>${sub ? `<div style="color:${MUTE};font-size:13px;margin-bottom:8px">${sub}</div>` : ''}`;
const th = (t: string, right = true) => `<th style="text-align:${right ? 'right' : 'left'};padding:7px 8px;border-bottom:1px solid ${LINE};background:#FAF8F4;color:${MUTE};font-weight:600;font-size:12px;white-space:nowrap">${t}</th>`;
const td = (s: string, right = false, extra = '') => `<td style="padding:7px 8px;border-bottom:1px solid ${LINE};${right ? 'text-align:right;white-space:nowrap;' : ''}${extra}">${s}</td>`;
const table = (head: string, body: string) => `<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;color:${INK}"><tr>${head}</tr>${body}</table>`;
const tile = (label: string, big: string, sub: string) => `<td valign="top" style="width:50%;padding:6px"><div style="border:1px solid ${LINE};border-radius:10px;padding:14px">
  <div style="color:${MUTE};font-size:13px">${label}</div><div class="hs" style="font-family:${SERIF};font-size:25px;font-weight:600;color:${INK};margin:4px 0">${big}</div><div style="font-size:13px;color:${MUTE}">${sub}</div></div></td>`;
const chgN = (a: number, b: number | null | undefined) => b == null ? '' : `<span style="color:${col(a - b)}">${a - b >= 0 ? '▲ +' : '▼ −'}${Math.abs(a - b).toLocaleString('en-AU')}</span>`;
// sales above what the held-back customers spent, scaled to the texts sent; only once 20+ are held back
const extra = (x: R) => x && x.held >= 20 && x.sent ? (x.sales / x.sent - x.held_sales / x.held) * x.sent : null;
const KIND: Record<string, string> = { post: 'Social post', sms: 'Text message', email: 'Email', blog: 'Blog / news', signage: 'Signage', website: 'Website change', other: 'Other' };

export function build(f: R, summary: string | null) {
  const T = f.texts?.this || {}, L = f.texts?.last || {}, C = f.customers?.this || {}, CY = f.customers?.last_year || {};
  const rv = f.reviews || {}, ex = extra(T), roi = ex != null && T.cost > 0 ? ex / T.cost : null;
  const title = `Your marketing, ${monthName(f.month)}`;
  const tiles = [
    tile('Texts sent', String(T.sent ?? 0), T.sent ? `${money(T.cost, 2)} in SMS · ${T.customers} customers${L.sent != null ? ` · last month ${L.sent}` : ''}` : 'none went out this month'),
    tile('Ordered within 30 days', T.sent ? pc(rate(T.ordered, T.sent)) : '–', T.held ? `customers held back: ${pc(rate(T.held_ordered, T.held))}` : 'no customers held back yet'),
    tile('Extra sales the texts caused', ex == null ? '–' : money(ex), ex == null ? (T.sent ? 'shown once 20+ customers are held back' : '') : `above what the held-back customers spent${roi != null ? ` · ${money(roi, 2)} back per $1` : ''}`),
    tile('Google reviews', String(rv.logged ?? 0), `${rv.avg != null ? `average ${rv.avg} stars · ` : ''}${rv.asked ?? 0} review requests sent`),
    tile('New customers', String(C.new ?? 0), CY.new != null ? `${chgN(C.new ?? 0, CY.new)} on ${monthName(f.month).replace(/\d+$/, String(Number(f.month.slice(0, 4)) - 1))} (${CY.new})` : ''),
    tile('Back after 6+ months away', String(C.came_back ?? 0), CY.came_back != null ? `${chgN(C.came_back ?? 0, CY.came_back)} on the same month last year (${CY.came_back})` : ''),
  ];
  const kinds = (f.by_kind as R[]) || [];
  const kindRows = kinds.map(k => { const e = extra(k), a = rate(k.ordered, k.sent), b = rate(k.held_ordered, k.held);
    return `<tr>${td(esc(k.kind))}${td(String(k.sent), true)}${td(pc(a) + (a != null && b != null ? ` <span style="color:${col(a - b)}">(held back ${pc(b)})</span>` : ''), true)}${td(money(k.sales), true)}${td(e == null ? '<span style="color:' + MUTE + '">–</span>' : `<span style="color:${col(e)}">${money(e)}</span>`, true)}${td(money(k.cost, 2), true)}</tr>`; }).join('');
  const seo = (f.seo as R[]) || [];
  const seoRows = seo.filter(s => s.now).map(s => { const d = s.before != null ? s.now.score - s.before : null, fixed = Object.keys(s.now.fixes_done || {}).length;
    return `<tr>${td(`<b>${esc(s.label)}</b><div style="color:${MUTE};font-size:11px">${esc(s.url.replace(/^https?:\/\//, ''))}</div>`)}${td(`<b style="font-size:16px">${Math.round(s.now.score)}</b>/100`, true)}${td(d == null ? 'first month' : `<span style="color:${col(d)}">${d >= 0 ? '▲ +' : '▼ −'}${Math.abs(Math.round(d))}</span>`, true)}${td(esc(s.now.grade || ''), true)}${td(s.now.pages ? String(s.now.pages) : '–', true)}${td(String(fixed), true)}${td(dShort(s.now.run_at), true)}</tr>`; }).join('');
  const done = (f.done as R[]) || [], next = (f.next as R[]) || [];
  const listRow = (i: R, st = '') => `<tr>${td(i.when ? dShort(i.when) : '–', false, 'white-space:nowrap;width:70px')}${td(esc(KIND[i.kind] || i.kind))}${td(esc(i.title) + (i.channels?.length ? ` <span style="color:${MUTE};font-size:11px">${esc(i.channels.join(', '))}</span>` : ''))}${st ? td(st, true) : ''}</tr>`;
  const ST: Record<string, string> = { awaiting: 'waiting for your OK', approved: 'approved', scheduled: 'scheduled', changes: 'being changed' };
  const para = (s: string) => s.split(/\n{2,}/).map(p => `<p style="margin:10px 0 0">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

  const body = `
  ${summary?.trim() ? `<div style="border-left:3px solid ${ACCENT2};background:#FCFAF6;padding:6px 16px 12px;margin-top:18px;border-radius:0 10px 10px 0;font-size:14px;color:#33404f">${para(summary.trim())}</div>` : ''}
  <table style="width:100%;margin:14px -6px 0" cellpadding="0" cellspacing="0"><tr>${tiles[0]}${tiles[1]}</tr><tr>${tiles[2]}${tiles[3]}</tr><tr>${tiles[4]}${tiles[5]}</tr></table>
  ${h2('Texts to your customers', 'Sent this month · orders in the 30 days after each text, against customers we held back from the same message')}
  ${kinds.length ? table(th('Message', false) + th('Sent') + th('Ordered') + th('Sales after') + th('Extra sales') + th('SMS cost'), kindRows)
    : `<p style="color:${MUTE};margin:6px 0">No marketing texts went out this month.</p>`}
  ${T.still_counting ? `<p style="color:${MUTE};font-size:12px;margin:6px 0 0">${T.still_counting} of these texts are less than 30 days old, so their results will still grow.</p>` : ''}
  ${T.opted_out ? `<p style="color:${MUTE};font-size:12px;margin:4px 0 0">${T.opted_out} customers asked for no more texts after one of this month's messages; they won't get marketing texts again.</p>` : ''}
  ${h2('Your customers', `Walk-in customers (not account customers), ${monthName(f.month)} against the same month last year`)}
  ${table(th('', false) + th(monthName(f.month)) + th('Last year') + th('Change'),
    [['New customers', 'new'], ['Back after 6+ months away', 'came_back'], ['Customers who ordered', 'active']].map(([l, k]) =>
      `<tr>${td(l)}${td((C[k] ?? 0).toLocaleString('en-AU'), true)}${td((CY[k] ?? 0).toLocaleString('en-AU'), true)}${td(chgN(C[k] ?? 0, CY[k]), true)}</tr>`).join(''))}
  ${h2('Google search health', 'Hangr checks each website every month and works through what it finds')}
  ${seoRows ? table(th('Website', false) + th('Score') + th('Change') + th('Grade') + th('Pages') + th('Fixes done') + th('Checked'), seoRows) : `<p style="color:${MUTE};margin:6px 0">Website checks start once your site is set up with us.</p>`}
  ${h2('What we did this month')}
  ${done.length ? table(th('When', false) + th('What', false) + th('', false), done.map(i => listRow(i)).join('')) : `<p style="color:${MUTE};margin:6px 0">Texts and website checks above. No posts or printed pieces this month.</p>`}
  ${next.length ? h2('Coming up') + table(th('When', false) + th('What', false) + th('', false) + th('Status'), next.map(i => listRow(i, ST[i.status] || i.status)).join('')) : ''}
  ${(f.drops || f.enquiries || f.referrals?.first_orders) ? h2('From you and your customers') + `<p style="margin:6px 0">${[
      f.drops ? `${f.drops} photo or news drop${f.drops === 1 ? '' : 's'} from you` : '',
      f.enquiries ? `${f.enquiries} website enquir${f.enquiries === 1 ? 'y' : 'ies'}` : '',
      f.referrals?.first_orders ? `${f.referrals.first_orders} referred friend${f.referrals.first_orders === 1 ? '' : 's'} ordered (${money(f.referrals.value)})` : ''].filter(Boolean).join(' · ')}.</p>` : ''}
  <p style="color:${MUTE};font-size:12px;margin-top:26px;line-height:1.5"><b>How it's worked out.</b> Each text is credited with the customer's orders in the 30 days after it. A share of customers is held back from every message and gets nothing; they show what would have happened anyway, so "extra sales" is sales per text minus sales per held-back customer, times the texts sent. Sales include GST and are before the cost of the work. Customers come from your point-of-sale records, loaded to ${f.orders_loaded_to ? dShort(f.orders_loaded_to + 'T00:00:00') : '–'}. Reviews are the ones logged by your team.</p>`;
  return { title, html: frame({ org: f.org, title, right: `<b style="color:#ffffff">${monthName(f.month)}</b>`, body }) };
}

async function sendMail(s: R, to: string[], subject: string, html: string) {
  const res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${s.resend_key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: s.from_address, to, reply_to: s.reply_to || undefined, subject, html }) });
  const b = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(b?.message || `send failed (${res.status})`);
  return b.id as string;
}
const lastMonth = () => { const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Australia/Melbourne' }));
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)); return d.toISOString().slice(0, 10); };

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const svc = createClient(URL_, SRK);
  let p: R = {}; try { p = await req.json(); } catch { /* empty */ }
  try {
    if (p.mode === 'cron') {
      const { data: s } = await svc.rpc('report_settings_for', { p_secret: p.secret || '' });
      if (!s) return json({ error: 'not allowed' }, 401);
      const month = lastMonth();
      const { data: due, error } = await svc.rpc('mkt_reports_due', { p_month: month }); if (error) throw error;
      const made: string[] = [], failed: string[] = [];
      for (const o of due || []) {
        try {
          const { data: f, error: fe } = await svc.rpc('mkt_month_figures', { p_org: o.org_id, p_month: month }); if (fe) throw fe;
          const r = build(f, null);
          const { error: ie } = await svc.from('mkt_reports').insert({ org_id: o.org_id, month, title: r.title, html: r.html, figures: f });
          if (ie) throw ie; made.push(o.name);
        } catch (e) { failed.push(`${o.name}: ${(e as Error).message || e}`); }
      }
      if ((made.length || failed.length) && s.resend_key) {
        await sendMail(s, s.alert_to, `Marketing reports for ${monthName(month)} ready to check`,
          frame({ org: 'Hangr Marketing', title: `${monthName(month)} reports are drafted`, right: '', body: `
            <p style="margin:16px 0 8px">${made.length ? `Drafted: ${made.map(esc).join(', ')}.` : ''} ${failed.length ? `<br><b>Couldn't build:</b> ${failed.map(esc).join('; ')}` : ''}</p>
            <p>Add a few lines on what we did and what's next, check the figures, then Publish in Workroom › Reports. Clients see nothing until you publish.</p>
            <p><a href="${APP}#/work/reports" style="color:${INK}">Open Workroom › Reports</a></p>` }));
      }
      return json({ ok: true, month, made, failed });
    }

    // workroom actions, as the logged-in person
    const auth = req.headers.get('Authorization') || '';
    const user = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await user.auth.getUser(); if (!u?.user) return json({ error: 'log in first' }, 401);
    const { data: me } = await user.rpc('mkt_me'); if (!me?.marketer) return json({ error: 'Workroom only' }, 403);

    if (p.mode === 'build') {
      const month = String(p.month || lastMonth()).slice(0, 7) + '-01';
      const { data: ex } = await user.from('mkt_reports').select('id,summary,published_at').eq('org_id', p.org_id).eq('month', month).maybeSingle();
      if (ex?.published_at && !p.force) return json({ error: 'Already published. Rebuilding changes what the client sees: tick “rebuild anyway”.' }, 409);
      const summary = p.summary !== undefined ? p.summary : ex?.summary ?? null;
      const { data: f, error: fe } = await user.rpc('mkt_month_figures', { p_org: p.org_id, p_month: month }); if (fe) throw fe;
      const r = build(f, summary);
      const row = { org_id: p.org_id, month, title: r.title, html: r.html, figures: f, summary, updated_at: new Date().toISOString() };
      const { data: saved, error: se } = await user.from('mkt_reports').upsert(row, { onConflict: 'org_id,month' }).select('id').single();
      if (se) throw se;
      return json({ ok: true, id: saved.id, html: r.html });
    }
    if (p.mode === 'publish' || p.mode === 'test') {
      const { data: rep, error } = await user.from('mkt_reports').select('*').eq('id', p.id).single(); if (error) throw error;
      const { data: s } = await svc.rpc('report_settings_service');
      if (p.mode === 'test') {
        if (!s?.resend_key) return json({ error: 'The sending key isn’t set up yet.' }, 400);
        await sendMail(s, [u.user.email!], '[Test] ' + rep.title, rep.html); return json({ ok: true, to: [u.user.email] });
      }
      const { data: ms } = await svc.from('mkt_settings').select('report_to').eq('org_id', rep.org_id).maybeSingle();
      const to: string[] = (p.email === false ? [] : (ms?.report_to || [])).filter((x: string) => /@/.test(x));
      let sent: string | null = null, err: string | null = null;
      if (to.length && s?.resend_key) { try { await sendMail(s, to, rep.title, rep.html); sent = new Date().toISOString(); } catch (e) { err = String((e as Error).message || e); } }
      const { error: ue } = await svc.from('mkt_reports').update({ published_at: new Date().toISOString(), published_by: u.user.id,
        sent_at: sent, sent_to: sent ? to : null }).eq('id', rep.id);
      if (ue) throw ue;
      return json({ ok: true, emailed: sent ? to : [], error: err });
    }
    return json({ error: 'unknown mode' }, 400);
  } catch (e) { return json({ error: String((e as Error).message || e) }, 500); }
});
