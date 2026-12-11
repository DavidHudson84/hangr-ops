/* Hangr Ops: commercial account health (module A3, admin only).
   Weekly ex-GST sales per Xero contact (Jim Hudson Family Trust) loaded each morning by finance_pull.py into
   fin_account_weekly; account_health() compares each account's recent weeks with its own run-rate and last year.
   Owner, note and watch are edited here (accounts table). */

const ACC_STATUS = {
  stopped: ['Gone quiet', 'bad', 'no invoice for 5+ weeks (9+ for monthly billers) after regular work'],
  down: ['Down', 'bad', 'more than 25% below its own run-rate'],
  lost: ['Lost', 'bad', 'billed $2,000+ in the last year, nothing in the last 16 weeks (32 for monthly billers)'],
  new: ['New', 'brass', 'first invoice in the last 16 weeks'],
  up: ['Up', 'ok', 'more than 25% above its run-rate'],
  steady: ['Steady', '', ''],
  dormant: ['Dormant', '', 'nothing in either window'],
};
const ACC_ORDER = ['stopped', 'down', 'lost', 'new', 'up', 'steady', 'dormant'];
// SameDay service on the same account (step 6c): visits and linen counts from linked SameDay customers.
const SVC = { stopped: ['Pickups stopped', 'bad', 'regular visits before, none done in the last 2 weeks'],
  down: ['Fewer visits', 'warn', 'visits in the last 4 weeks are 40%+ below usual'],
  problems: ['Problems', 'warn', '2 or more problem stops in the last 4 weeks'], ok: ['', '', ''] };
function crmCell(c) {
  if (!c || !(c.open || c.followups_due || c.driver_new)) return '<span class="mu">–</span>';
  return [c.open ? `<span class="chip ${c.overdue ? 'bad' : 'warn'}">${c.open} open${c.overdue ? `, ${c.overdue} overdue` : ''}</span>` : '',
    c.followups_due ? `<span class="chip brass">follow-up due</span>` : '', c.driver_new ? `<span class="chip">${c.driver_new} driver report${c.driver_new > 1 ? 's' : ''}</span>` : ''].filter(Boolean).join(' ');
}
function svcCell(v) {
  if (!v) return '<span class="mu">–</span>';
  const s = SVC[v.service] || SVC.ok, bits = [];
  if (v.stops) bits.push(`${v.done4} visit${v.done4 === 1 ? '' : 's'} <span class="mu">(usual ${v.usual4})</span>`);
  if (v.counts && v.pcs4 != null) bits.push(`${num(v.pcs4)} pcs <span class="mu">(usual ${v.pcs_usual4 != null ? num(v.pcs_usual4) : '–'})</span>`);
  if (v.issues4) bits.push(`${v.issues4} problem${v.issues4 === 1 ? '' : 's'}`);
  return `${s[0] ? `<span class="chip ${s[1]}" title="${esc(s[2])}">${s[0]}</span><br>` : ''}<span style="white-space:nowrap">${bits.join(' · ') || '<span class="mu">no visits</span>'}</span>`;
}
const per4 = (v, win) => win ? v * 4 / win : v;

function spark(points, lastw) {
  if (!points?.length) return '';
  const start = addDays(lastw, -175), weeks = [...Array(26)].map((_, i) => addDays(start, i * 7));
  const m = Object.fromEntries(points.map(p => [p.w, +p.a]));
  const vals = weeks.map(w => Math.max(0, m[w] || 0)), mx = Math.max(...vals, 1);
  return `<svg width="104" height="22" viewBox="0 0 104 22" aria-hidden="true">${vals.map((v, i) => `<rect x="${i * 4}" y="${22 - Math.max(v ? 1 : 0, v / mx * 22)}" width="3" height="${Math.max(v ? 1 : 0, v / mx * 22)}" fill="${i >= 22 ? 'var(--bar-hi)' : 'var(--bar)'}"/>`).join('')}</svg>`;
}

async function accountsView(filter = 'commercial') {
  if (filter === 'links') return accountLinksView();
  if (filter === 'work') return crmWorkView();
  if (filter === 'drivers') return crmDriversView();
  if (filter === 'a') return crmAccountView(decodeURIComponent(location.hash.split('/')[3] || ''));
  app.innerHTML = '<p class="note">Loading accounts…</p>';
  const [{ data, error }, svcRes, linkRes, crmRes] = await Promise.all([sb.rpc('account_health', { p_org: S.org.id }),
    sb.rpc('account_service', { p_org: S.org.id }), sb.from('account_links').select('status, contact_id').eq('org_id', S.org.id),
    sb.rpc('crm_overview', { p_org: S.org.id })]);
  if (error) { app.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const all = data.rows || [], lastw = data.last_week_end;
  const svc = Object.fromEntries(((svcRes.data || {}).rows || []).map(v => [v.contact_id, v]));
  const toCheck = (linkRes.data || []).filter(l => l.status === 'suggested').length;
  const crm = Object.fromEntries(((crmRes.data || {}).rows || []).map(v => [v.contact_id, v]));
  const crmTot = crmRes.data || {};
  all.forEach(r => { r.svc = svc[r.contact_id] || null; r.crm = crm[r.contact_id] || null; });
  const owners = [...new Set(['Jess', 'Peri', 'Baburam', 'David', ...all.map(r => r.owner).filter(Boolean)])];
  const st = { stream: filter, owner: '', status: '', q: '' };
  const render = () => {
    let rows = all.filter(r => (st.stream === 'all' || r.stream === st.stream) && (!st.owner || (st.owner === '(none)' ? !r.owner : r.owner === st.owner))
      && (!st.status || (st.status === 'crm:open' ? r.crm?.open : st.status === 'crm:fu' ? r.crm?.followups_due : st.status.startsWith('svc:') ? r.svc?.service === st.status.slice(4) : r.status === st.status)) && (!st.q || r.name.toLowerCase().includes(st.q.toLowerCase())));
    rows.forEach(r => { r.r4 = per4(r.recent, r.win); r.n4 = per4(r.norm, r.win); r.gap = r.n4 - r.r4; });
    rows.sort((a, b) => ACC_ORDER.indexOf(a.status) - ACC_ORDER.indexOf(b.status) || ((['down', 'stopped'].includes(a.status) ? b.gap - a.gap : b.r52 - a.r52)));
    const scope = all.filter(r => st.stream === 'all' || r.stream === st.stream);
    const risk = scope.filter(r => r.watch && ['down', 'stopped'].includes(r.status));
    const lost4 = risk.reduce((a, r) => a + per4(r.norm - r.recent, r.win), 0);
    const r12 = scope.reduce((a, r) => a + r.r12, 0), ly12 = scope.reduce((a, r) => a + r.ly12, 0);
    $('#accBody').innerHTML = `
    <div class="tiles">
      <div class="tile"><div class="l">Accounts billed in the last year</div><div class="v">${num(scope.filter(r => r.r52 > 0).length)}</div><div class="d mu">${money(scope.reduce((a, r) => a + r.r52, 0))} over 52 weeks</div></div>
      <div class="tile"><div class="l">12 weeks vs last year</div><div class="v">${pctTxt(ly12 ? r12 / ly12 - 1 : null)}</div><div class="d mu">${money(r12)} vs ${money(ly12)}</div></div>
      <div class="tile"><div class="l">Down or gone quiet</div><div class="v ${risk.length ? 'dn' : ''}">${risk.length}</div><div class="d mu">${money(lost4)} a month below their usual</div></div>
      <div class="tile"><div class="l">Lost this year</div><div class="v">${scope.filter(r => r.watch && r.status === 'lost').length}</div><div class="d mu">${money(scope.filter(r => r.watch && r.status === 'lost').reduce((a, r) => a + r.r52, 0))} billed in the last 52 weeks</div></div>
      <div class="tile"><div class="l">New</div><div class="v">${scope.filter(r => r.status === 'new').length}</div><div class="d mu">${money(scope.filter(r => r.status === 'new').reduce((a, r) => a + per4(r.recent, r.win), 0))} a month</div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="scroll"><table>
      <tr><th>Account</th><th>Status</th><th>Problems</th><th>SameDay, last 4 weeks</th><th>Last 26 weeks</th><th>Recent, a month</th><th>Usual, a month</th><th>Change</th><th>12 wks vs LY</th><th>52 weeks</th><th>Last invoice</th><th>Owner</th><th>Watch</th><th style="text-align:left">Note</th></tr>
      ${rows.map(r => { const s = ACC_STATUS[r.status] || [r.status, '', '']; return `<tr>
        <td style="white-space:normal;min-width:180px"><a href="#/accounts/a/${encodeURIComponent(r.contact_id)}">${esc(r.name)}</a><div class="note">${esc(r.segment || '')}${st.stream === 'all' ? ' · ' + esc(r.stream) : ''}${r.win === 8 ? ' · billed monthly or irregularly' : ''}</div></td>
        <td><span class="chip ${s[1]}" title="${esc(s[2])}">${s[0]}</span></td>
        <td>${crmCell(r.crm)}</td>
        <td style="text-align:left">${svcCell(r.svc)}</td>
        <td>${spark(r.spark, lastw)}</td><td>${money(r.r4)}</td><td>${r.n4 ? money(r.n4) : '–'}</td>
        <td>${r.n4 ? pctTxt(r.r4 / r.n4 - 1) : '–'}</td><td>${r.ly12 ? pctTxt(r.r12 / r.ly12 - 1) : '<span class="mu">–</span>'}</td>
        <td>${money(r.r52)}</td><td>${r.last_week ? fmtD(r.last_week) : '–'}</td>
        <td><select data-own="${esc(r.contact_id)}"><option value="">–</option>${owners.map(o => `<option ${o === r.owner ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></td>
        <td><input type="checkbox" data-watch="${esc(r.contact_id)}" ${r.watch ? 'checked' : ''}></td>
        <td style="text-align:left"><input data-note="${esc(r.contact_id)}" value="${esc(r.note || '')}" placeholder="e.g. called 2 Dec" style="width:170px"></td></tr>`; }).join('')}
    </table></div>
    <p class="note">From Xero (Jim Hudson Family Trust), ex GST, by invoice date, weeks to ${fmtD(lastw)}. "Usual" is the account's own average over the 12 weeks before the recent 4 (or the 24 before the recent 8 for accounts billed monthly or irregularly), so a monthly invoice doesn't read as a drop. Restoration and Dr Drapes lines are split out by account code, so one customer can appear under more than one stream. Untick Watch for one-off or finished accounts (events, Dennison's) so they stop counting as at risk. The Monday email lists the watched commercial accounts that are down or gone quiet. SameDay shows the delivery visits done and linen pieces counted for the SameDay customers linked to the account (Link SameDay customers, above), against its usual 4 weeks.</p></div>`;
    const save = async (id, patch) => { const { error } = await sb.from('accounts').update({ ...patch, updated_at: new Date().toISOString() }).eq('org_id', S.org.id).eq('contact_id', id); if (error) alert(error.message); else all.filter(r => r.contact_id === id).forEach(r => Object.assign(r, patch)); };
    app.querySelectorAll('[data-own]').forEach(e => e.onchange = () => save(e.dataset.own, { owner: e.value || null }));
    app.querySelectorAll('[data-watch]').forEach(e => e.onchange = () => { save(e.dataset.watch, { watch: e.checked }).then(render); });
    app.querySelectorAll('[data-note]').forEach(e => e.onchange = () => save(e.dataset.note, { note: e.value.trim() || null }));
  };
  app.innerHTML = `
  <div class="row ph"><h1 class="pt"><small>Accounts</small>Account health</h1><span class="sp"></span>
    <select id="fStream"><option value="commercial">Commercial</option><option value="restoration">Restoration</option><option value="dr_drapes">Dr Drapes</option><option value="all">All streams</option></select>
    <select id="fOwner"><option value="">Every owner</option>${owners.map(o => `<option>${esc(o)}</option>`).join('')}<option>(none)</option></select>
    <select id="fStatus"><option value="">Every status</option>${ACC_ORDER.map(k => `<option value="${k}">${ACC_STATUS[k][0]}</option>`).join('')}${['stopped', 'down', 'problems'].map(k => `<option value="svc:${k}">SameDay: ${SVC[k][0]}</option>`).join('')}<option value="crm:open">Open problems</option><option value="crm:fu">Follow-up due</option></select>
    <input id="fQ" placeholder="Search" style="width:150px">
    <a class="btn" href="#/accounts/work">To do${crmTot.followups_due ? ` (${crmTot.followups_due} due)` : ''}</a>
    <a class="btn ghost" href="#/accounts/drivers">Driver reports${crmTot.driver_new ? ` (${crmTot.driver_new})` : ''}</a>
    <a class="btn ghost" href="#/accounts/links">Link SameDay customers${toCheck ? ` (${toCheck} to check)` : ''}</a></div>
  <div id="accBody"></div>`;
  $('#fStream').value = st.stream;
  $('#fStream').onchange = e => { st.stream = e.target.value; render(); };
  $('#fOwner').onchange = e => { st.owner = e.target.value; render(); };
  $('#fStatus').onchange = e => { st.status = e.target.value; render(); };
  $('#fQ').oninput = e => { st.q = e.target.value; render(); };
  render();
}

/* ---------- Link SameDay customers to Xero accounts (step 6c) ----------
   account_links_refresh adds any SameDay delivery customer or linen count account not yet listed and suggests the
   Xero account with the closest name. An admin confirms, changes, or marks "No Xero account" (stores, ended).
   Several SameDay customers can share one account (e.g. police stations billed separately, hotel groups). */
async function accountLinksView() {
  app.innerHTML = '<p class="note">Matching SameDay customers…</p>';
  const ref = await sb.rpc('account_links_refresh', { p_org: S.org.id });
  if (ref.error) { app.innerHTML = `<div class="card err">${esc(ref.error.message)}</div>`; return; }
  const [{ data: links, error }, { data: ah }] = await Promise.all([
    sb.from('account_links').select('*').eq('org_id', S.org.id).order('ext_name'),
    sb.rpc('account_health', { p_org: S.org.id })]);
  if (error) { app.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const accts = [...new Map((ah?.rows || []).filter(r => r.r52 > 0 || links.some(l => l.contact_id === r.contact_id)).map(r => [r.contact_id, r])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = id => accts.find(a => a.contact_id === id)?.name || '';
  let tab = links.some(l => l.status === 'suggested') ? 'suggested' : 'all';
  const LBL = { suggested: ['To check', 'brass'], confirmed: ['Confirmed', 'ok'], none: ['No Xero account', ''] };
  const opts = cur => `<option value="">– not linked –</option><option value="none" ${cur === 'none' ? 'selected' : ''}>No Xero account (store, ended, internal)</option>`
    + accts.map(a => `<option value="${esc(a.contact_id)}" ${a.contact_id === cur ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const draw = () => {
    const rows = links.filter(l => tab === 'all' || l.status === tab);
    const strong = links.filter(l => l.status === 'suggested' && l.contact_id && l.score >= 0.75);
    $('#lkBody').innerHTML = `<div class="card"><div class="scroll"><table>
      <tr><th style="text-align:left">SameDay</th><th>Kind</th><th style="text-align:left">Xero account</th><th>Match</th><th>Status</th><th></th></tr>
      ${rows.map(l => `<tr data-k="${l.kind}" data-id="${l.ext_id}"><td style="text-align:left">${esc(l.ext_name)}${l.suburb ? `<div class="note">${esc(l.suburb)}</div>` : ''}</td>
        <td>${l.kind === 'stop' ? 'Deliveries' : 'Linen counts'}</td>
        <td style="text-align:left"><select class="lkSel" style="max-width:300px">${opts(l.status === 'none' ? 'none' : l.contact_id)}</select></td>
        <td>${l.status === 'suggested' && l.score != null ? (l.contact_id ? Math.round(l.score * 100) + '%' : '<span class="mu">no match</span>') : ''}</td>
        <td><span class="chip ${LBL[l.status][1]}">${LBL[l.status][0]}</span></td>
        <td>${l.status === 'suggested' ? `<button class="btn sm" data-ok>Confirm</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="note">Nothing here.</td></tr>'}
    </table></div>
    ${tab === 'suggested' && strong.length ? `<div class="row" style="margin-top:10px"><button class="btn ghost" id="lkStrong">Confirm the ${strong.length} close matches (75%+)</button><span class="note">Check the list first: a close name isn't always the same business.</span></div>` : ''}
    <p class="note">Pick the Xero account each SameDay customer is billed under. Several can share one (each police station, each Kempe site). Confirmed links show visits and linen pieces next to the account's sales on Account health. New SameDay customers appear here as To check.</p></div>`;
    const save = async (tr, patch) => {
      const { error } = await sb.from('account_links').update({ ...patch, updated_by: S.user.id, updated_at: new Date().toISOString() }).eq('kind', tr.dataset.k).eq('ext_id', tr.dataset.id);
      if (error) { alert(error.message); return false; }
      Object.assign(links.find(l => l.kind === tr.dataset.k && l.ext_id === tr.dataset.id), patch); return true;
    };
    const val = tr => { const v = $('.lkSel', tr).value; return v === 'none' ? { status: 'none', contact_id: null } : v ? { status: 'confirmed', contact_id: v } : { status: 'suggested', contact_id: null, score: 0 }; };
    app.querySelectorAll('.lkSel').forEach(e => e.onchange = async () => { const tr = e.closest('tr'); if (await save(tr, val(tr))) { toastMsg('Saved.'); draw(); counts(); } });
    app.querySelectorAll('[data-ok]').forEach(b => b.onclick = async () => { const tr = b.closest('tr'), v = val(tr);
      if (v.status === 'suggested') return alert('Pick the Xero account, or No Xero account.');
      if (await save(tr, v)) { draw(); counts(); } });
    if ($('#lkStrong')) $('#lkStrong').onclick = async () => {
      if (!confirm(`Confirm ${strong.length} links as suggested?`)) return;
      const { error } = await sb.from('account_links').update({ status: 'confirmed', updated_by: S.user.id, updated_at: new Date().toISOString() })
        .eq('org_id', S.org.id).eq('status', 'suggested').gte('score', 0.75).not('contact_id', 'is', null);
      if (error) return alert(error.message);
      strong.forEach(l => l.status = 'confirmed'); draw(); counts();
    };
  };
  const counts = () => app.querySelectorAll('[data-tab]').forEach(b => { const k = b.dataset.tab;
    b.textContent = `${k === 'all' ? 'All' : LBL[k][0]} (${links.filter(l => k === 'all' || l.status === k).length})`; b.classList.toggle('on', k === tab); });
  app.innerHTML = `<div class="row ph"><h1 class="pt"><small>Accounts</small>Link SameDay customers</h1><span class="sp"></span>
    <a class="btn ghost" href="#/accounts">Back to account health</a></div>
    <div class="seg" style="margin-bottom:10px">${['suggested', 'confirmed', 'none', 'all'].map(k => `<button data-tab="${k}"></button>`).join('')}</div>
    <div id="lkBody"></div>`;
  app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; counts(); draw(); });
  counts(); draw();
}
function toastMsg(m) { if (typeof toast === 'function') toast(m); }
