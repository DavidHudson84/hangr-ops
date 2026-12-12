/* Hangr Ops: account CRM (single login step 6c, 11 Dec 2026).
   One page per Xero account (#/accounts/a/<contact_id>): open problems with owner and due date, follow-ups, notes,
   contacts, agreed terms, the linked SameDay customers and one timeline (notes, problems, SameDay driver reports,
   weekly visits, weekly invoicing). #/accounts/work lists open problems and follow-ups due across accounts, and
   #/accounts/drivers the SameDay driver reports to review (mark seen, or make a problem in one click).
   Admins, view-only logins and the Account manager role. Data in crm_* tables, RLS by org. */

const PTYPE = { missing: 'Missing item', damage: 'Damage', missed_pickup: 'Missed pickup', late: 'Late', quality: 'Quality', billing: 'Billing', other: 'Other' };
const DREASON = { nobody_home: 'Nobody home', nothing_ready: 'Nothing ready', other: 'Something else', missing: 'Missing item', damage: 'Damage', complaint: 'Customer complaint', access: "Couldn't get in" };
const NKIND = { note: 'Note', call: 'Call', email: 'Email', visit: 'Visit', meeting: 'Meeting' };
/* Owner names come from the business's own data, never from code: first names of its office people (Admin > People;
   admins and view-only logins can read them) plus every owner already used on an account, problem or follow-up
   (which Account manager logins can read). Loaded once per business per page load. */
async function crmOwnerNames() {
  const O = S.org.id;
  if (S._crmOwners?.org === O) return S._crmOwners.names;
  const col = (t) => sb.from(t).select('owner').eq('org_id', O).not('owner', 'is', null).limit(5000);
  const res = await Promise.all([sb.from('people').select('full_name,kind,active,switched_off_at').eq('org_id', O).eq('kind', 'office'),
    col('accounts'), col('crm_problems'), col('crm_followups')]);
  const first = n => String(n || '').trim().split(/\s+/)[0];
  const people = (res[0].data || []).filter(p => p.active !== false && !p.switched_off_at).map(p => first(p.full_name));
  const used = res.slice(1).flatMap(r => (r.data || []).map(x => String(x.owner || '').trim()));
  // an owner already in use as a short name (Jess) stands for the person (Jessica), so the list doesn't show both
  const pf = people.filter(n => !used.some(u => u && u !== n && n.toLowerCase().startsWith(u.toLowerCase())));
  const names = [...new Set([...pf, ...used].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  S._crmOwners = { org: O, names };
  return names;
}
const crmOwners = async (extra = []) => [...new Set([...(await crmOwnerNames()), ...extra.filter(Boolean)])];
const isoToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
const addDaysIso = (n) => { const d = new Date(isoToday() + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const fmtTs = ts => ts ? new Date(ts).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Melbourne' }) : '';
const crmFail = e => alert(e?.message || e);
const ownerSel = (id, cur, owners) => `<select id="${id}"><option value="">–</option>${owners.map(o => `<option ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
const dueTxt = d => { if (!d) return '<span class="mu">no date</span>'; const t = isoToday(); return d < t ? `<span class="chip bad">overdue, ${fmtD(d)}</span>` : d === t ? '<span class="chip warn">today</span>' : fmtD(d); };

async function crmAccountView(cid) {
  app.innerHTML = '<p class="note">Loading the account…</p>';
  const O = S.org.id;
  const q = (t, ord = 'created_at') => sb.from(t).select('*').eq('org_id', O).eq('contact_id', cid).order(ord, { ascending: false });
  const [ah, sv, pr, nt, fu, ct, tm, lk, tl] = await Promise.all([
    sb.rpc('account_health', { p_org: O }), sb.rpc('account_service', { p_org: O }),
    q('crm_problems'), q('crm_notes'), q('crm_followups', 'due_date'), q('crm_contacts', 'is_primary'),
    sb.from('crm_terms').select('*').eq('org_id', O).eq('contact_id', cid).maybeSingle(),
    sb.from('account_links').select('*').eq('org_id', O).eq('contact_id', cid),
    sb.rpc('crm_timeline', { p_org: O, p_contact: cid })]);
  for (const r of [ah, pr, nt, fu, ct, lk, tl]) if (r.error) throw r.error;
  const rows = (ah.data.rows || []).filter(r => r.contact_id === cid);
  const { data: acct } = await sb.from('accounts').select('*').eq('org_id', O).eq('contact_id', cid).maybeSingle();
  const name = acct?.name || rows[0]?.name || 'Account';
  const svc = ((sv.data || {}).rows || []).find(v => v.contact_id === cid);
  const owners = await crmOwners([acct?.owner]);
  const probs = pr.data, notes = nt.data, fups = fu.data, contacts = ct.data, terms = tm.data || {}, links = lk.data, tline = tl.data;
  const open = probs.filter(p => p.status === 'open').sort((a, b) => (a.due_date || '9') < (b.due_date || '9') ? -1 : 1), done = probs.filter(p => p.status !== 'open');
  const sum = k => rows.reduce((a, r) => a + (+r[k] || 0), 0);
  const r4 = rows.reduce((a, r) => a + per4(r.recent, r.win), 0), n4 = rows.reduce((a, r) => a + per4(r.norm, r.win), 0);
  const st = rows.find(r => r.stream === 'commercial') || rows[0];
  const s = st ? ACC_STATUS[st.status] || [st.status, ''] : null;
  const notesFor = pid => notes.filter(n => n.problem_id === pid).sort((a, b) => a.created_at < b.created_at ? -1 : 1);

  const probHtml = p => `<div class="card" style="margin:8px 0;padding:12px" data-pid="${p.id}">
    <div class="row" style="gap:10px;flex-wrap:wrap"><b>${esc(p.title)}</b><span class="chip">${PTYPE[p.type] || p.type}</span>${p.source === 'driver' ? '<span class="chip brass">from a driver</span>' : ''}
      ${p.status === 'open' ? dueTxt(p.due_date) : `<span class="chip ok">resolved ${fmtTs(p.resolved_at)}</span>`}<span class="sp"></span>
      <span class="note">logged by ${esc(p.created_name || '')}, ${fmtTs(p.created_at)}</span></div>
    ${p.detail ? `<p style="margin:6px 0">${esc(p.detail)}</p>` : ''}
    ${notesFor(p.id).map(n => `<div class="note" style="margin:4px 0 0 12px">${fmtTs(n.created_at)} · ${esc(n.created_name || '')}: ${esc(n.body)}</div>`).join('')}
    ${p.status === 'open' ? `<div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
      <span class="note">Owner</span>${ownerSel('po_' + p.id, p.owner, owners)}<span class="note">Due</span><input type="date" id="pd_${p.id}" value="${p.due_date || ''}">
      <input id="pn_${p.id}" placeholder="Add an update" style="flex:1;min-width:180px"><button class="btn sm ghost" data-pnote="${p.id}">Add</button>
      <button class="btn sm" data-pres="${p.id}">Resolve</button></div>`
      : `<p class="note" style="margin:6px 0 0">Fixed: ${esc(p.resolution || '')} (${esc(p.resolved_name || '')}) <button class="btn sm ghost" data-preopen="${p.id}">Reopen</button></p>`}</div>`;

  const tlLabel = e => ({ note: NKIND[e.sub] || 'Note', problem: 'Problem logged', resolved: 'Problem resolved', followup_done: 'Follow-up done',
    driver_issue: 'Stop not done', driver_report: 'Driver report', driver_skip: 'Stop skipped', visits: 'SameDay', sales: 'Invoiced' })[e.kind] || e.kind;
  const tlText = e => e.kind === 'sales' ? `${money(+e.detail)} ex GST${e.sub && e.sub !== 'commercial' ? ' · ' + esc(e.sub.replace('_', ' ')) : ''}`
    : e.kind === 'driver_issue' || e.kind === 'driver_skip' || e.kind === 'driver_report' ? `${esc(e.title || '')}: ${esc(DREASON[e.sub] || (e.sub || '').replace('_', ' '))}${e.detail ? '. ' + esc(e.detail) : ''}`
    : `${e.title ? '<b>' + esc(e.title) + '</b>' + (e.detail ? ': ' : '') : ''}${esc(e.detail || '')}`;

  app.innerHTML = `<div class="row ph"><h1 class="pt"><small><a href="#/accounts">Accounts</a></small>${esc(name)}</h1><span class="sp"></span>
    ${s ? `<span class="chip ${s[1]}">${s[0]}</span>` : ''} <span class="note">Owner</span>${ownerSel('aOwner', acct?.owner, owners)}</div>
  <div class="tiles">
    <div class="tile"><div class="l">Invoiced, last 4 weeks</div><div class="v">${money(r4)}</div><div class="d mu">usual ${n4 ? money(n4) : '–'} · ex GST</div></div>
    <div class="tile"><div class="l">Last 52 weeks</div><div class="v">${money(sum('r52'))}</div><div class="d mu">last invoice ${st?.last_week ? fmtD(st.last_week) : '–'}</div></div>
    <div class="tile"><div class="l">SameDay, last 4 weeks</div><div class="v" style="font-size:16px">${svc ? svcCell(svc) : '<span class="mu">not linked</span>'}</div><div class="d mu">${links.filter(l => l.status === 'confirmed').length} SameDay customer${links.length === 1 ? '' : 's'} linked</div></div>
    <div class="tile"><div class="l">Open problems</div><div class="v ${open.some(p => p.due_date && p.due_date < isoToday()) ? 'dn' : ''}">${open.length}</div><div class="d mu">${done.length} resolved</div></div>
  </div>
  <div class="row" style="gap:8px;margin:14px 0"><button class="btn" id="bProb">Log a problem</button><button class="btn ghost" id="bNote">Add a note</button><button class="btn ghost" id="bFu">Add a follow-up</button></div>
  <div id="crmForm"></div>
  <div class="grid" style="grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:14px;align-items:start">
   <div>
    <div class="card"><h2>Problems</h2>${open.map(probHtml).join('') || '<p class="note">No open problems.</p>'}
      ${done.length ? `<details style="margin-top:8px"><summary class="note">${done.length} resolved</summary>${done.slice(0, 20).map(probHtml).join('')}</details>` : ''}</div>
    <div class="card"><h2>Timeline <small>last 6 months</small></h2>${tline.length ? `<table style="width:100%">${tline.map(e => `<tr><td style="white-space:nowrap;width:110px" class="note">${['sales', 'visits'].includes(e.kind) ? 'w/e ' + fmtD(new Date(new Date(e.at).getTime() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })) : fmtTs(e.at)}</td><td style="width:120px;white-space:nowrap">${tlLabel(e)}</td><td style="text-align:left;white-space:normal">${tlText(e)}${e.who ? ` <span class="mu">· ${esc(e.who)}</span>` : ''}</td></tr>`).join('')}</table>` : '<p class="note">Nothing yet.</p>'}</div>
   </div>
   <div>
    <div class="card"><h2>Follow-ups</h2>${fups.filter(f => !f.done_at).sort((a, b) => a.due_date < b.due_date ? -1 : 1).map(f => `<div class="row" style="gap:8px;margin:6px 0"><span>${dueTxt(f.due_date)}</span><span style="flex:1">${esc(f.what)}${f.owner ? ` <span class="mu">· ${esc(f.owner)}</span>` : ''}</span><button class="btn sm ghost" data-fdone="${f.id}">Done</button></div>`).join('') || '<p class="note">Nothing due.</p>'}
      ${fups.some(f => f.done_at) ? `<details><summary class="note">Done</summary>${fups.filter(f => f.done_at).slice(0, 15).map(f => `<div class="note">${fmtD(f.due_date)} · ${esc(f.what)} · done by ${esc(f.done_name || '')}</div>`).join('')}</details>` : ''}</div>
    <div class="card"><h2>Notes</h2>${notes.filter(n => !n.problem_id).slice(0, 30).map(n => `<div style="margin:0 0 8px"><div class="note">${fmtTs(n.created_at)} · ${NKIND[n.kind] || n.kind} · ${esc(n.created_name || '')}</div>${esc(n.body)}</div>`).join('') || '<p class="note">No notes yet.</p>'}</div>
    <div class="card"><h2>Contacts</h2><table>${contacts.map(c => `<tr data-cc="${c.id}"><td style="text-align:left;white-space:normal"><b>${esc(c.name)}</b>${c.is_primary ? ' <span class="chip brass">main</span>' : ''}<div class="note">${esc(c.role_title || '')}</div></td>
        <td style="text-align:left;white-space:normal">${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a><br>` : ''}${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}${c.notes ? `<div class="note">${esc(c.notes)}</div>` : ''}</td>
        <td><button class="btn sm ghost" data-cdel="${c.id}">Remove</button></td></tr>`).join('') || '<tr><td class="note">No contacts yet.</td></tr>'}</table>
      <details style="margin-top:8px"><summary class="note">Add a contact</summary><div class="fgrid" style="margin-top:8px">
        <div><label>Name</label><input id="cName"></div><div><label>Role</label><input id="cRole" placeholder="e.g. Accounts payable"></div>
        <div><label>Phone</label><input id="cPhone"></div><div><label>Email</label><input id="cEmail" type="email"></div></div>
        <label class="fl">Notes</label><input id="cNotes"><label class="row" style="gap:6px;margin-top:6px"><input type="checkbox" id="cMain">Main contact</label>
        <button class="btn sm" id="cAdd" style="margin-top:8px">Add contact</button></details></div>
    <div class="card"><h2>Agreed terms</h2>${[['pickup', 'Pickup days and times'], ['rates', 'Rates and price list'], ['po', 'Purchase order / reference'], ['minimum', 'Minimums'], ['invoicing', 'Invoicing (how, who to, terms)'], ['other', 'Anything else agreed']]
        .map(([k, l]) => `<label class="fl">${l}</label><textarea id="t_${k}" rows="2">${esc(terms[k] || '')}</textarea>`).join('')}
      <div class="row" style="margin-top:8px"><button class="btn sm" id="tSave">Save terms</button><span class="note">${terms.updated_at ? `Last changed by ${esc(terms.updated_name || '')}, ${fmtTs(terms.updated_at)}` : ''}</span></div></div>
    <div class="card"><h2>SameDay customers</h2>${links.map(l => `<div>${esc(l.ext_name)} <span class="mu">· ${l.kind === 'stop' ? 'deliveries' : 'linen counts'}${l.status !== 'confirmed' ? ' · not confirmed' : ''}</span></div>`).join('') || '<p class="note">None linked.</p>'}
      <p class="note"><a href="#/accounts/links">Link SameDay customers</a></p></div>
   </div></div>`;

  const reload = () => crmAccountView(cid);
  const run = async (p, msg) => { const { error } = await p; if (error) return crmFail(error); reload(); };
  $('#aOwner').onchange = e => run(sb.from('accounts').update({ owner: e.target.value || null, updated_at: new Date().toISOString() }).eq('org_id', O).eq('contact_id', cid));
  const form = html => { $('#crmForm').innerHTML = `<div class="card">${html}</div>`; $('#crmForm').scrollIntoView({ block: 'nearest' }); };
  $('#bProb').onclick = () => {
    form(`<h2>Log a problem</h2><div class="fgrid"><div><label>Type</label><select id="fType">${Object.entries(PTYPE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
      <div><label>What's wrong</label><input id="fTitle" placeholder="e.g. Two aprons missing from Tuesday's bag"></div>
      <div><label>Owner</label>${ownerSel('fOwner', acct?.owner, owners)}</div><div><label>Fix by</label><input type="date" id="fDue" value="${addDaysIso(3)}"></div></div>
      <label class="fl">Detail</label><textarea id="fDetail" rows="3"></textarea><div class="row" style="margin-top:8px;gap:8px"><button class="btn" id="fGo">Log it</button><button class="btn ghost" id="fX">Cancel</button></div>`);
    $('#fX').onclick = () => $('#crmForm').innerHTML = '';
    $('#fGo').onclick = () => { if (!$('#fTitle').value.trim()) return crmFail('Say what the problem is.');
      run(sb.from('crm_problems').insert({ org_id: O, contact_id: cid, type: $('#fType').value, title: $('#fTitle').value.trim(), detail: $('#fDetail').value.trim() || null, owner: $('#fOwner').value || null, due_date: $('#fDue').value || null })); };
  };
  $('#bNote').onclick = () => {
    form(`<h2>Add a note</h2><div class="row" style="gap:8px"><select id="fKind">${Object.entries(NKIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
      <textarea id="fBody" rows="3" style="margin-top:8px" placeholder="What was said or agreed"></textarea><div class="row" style="margin-top:8px;gap:8px"><button class="btn" id="fGo">Save note</button><button class="btn ghost" id="fX">Cancel</button></div>`);
    $('#fX').onclick = () => $('#crmForm').innerHTML = '';
    $('#fGo').onclick = () => { if (!$('#fBody').value.trim()) return; run(sb.from('crm_notes').insert({ org_id: O, contact_id: cid, kind: $('#fKind').value, body: $('#fBody').value.trim() })); };
  };
  $('#bFu').onclick = () => {
    form(`<h2>Add a follow-up</h2><div class="fgrid"><div><label>When</label><input type="date" id="fDue" value="${addDaysIso(7)}"></div><div><label>Who</label>${ownerSel('fOwner', acct?.owner, owners)}</div></div>
      <label class="fl">What</label><input id="fWhat" placeholder="e.g. Call about new year pickup days"><div class="row" style="margin-top:8px;gap:8px"><button class="btn" id="fGo">Add</button><button class="btn ghost" id="fX">Cancel</button></div>`);
    $('#fX').onclick = () => $('#crmForm').innerHTML = '';
    $('#fGo').onclick = () => { if (!$('#fWhat').value.trim() || !$('#fDue').value) return crmFail('Give it a date and say what to do.');
      run(sb.from('crm_followups').insert({ org_id: O, contact_id: cid, due_date: $('#fDue').value, what: $('#fWhat').value.trim(), owner: $('#fOwner').value || null })); };
  };
  app.querySelectorAll('[data-pnote]').forEach(b => b.onclick = () => { const v = $('#pn_' + b.dataset.pnote).value.trim(); if (!v) return;
    run(sb.from('crm_notes').insert({ org_id: O, contact_id: cid, problem_id: b.dataset.pnote, body: v })); });
  app.querySelectorAll('[data-pres]').forEach(b => b.onclick = () => { const v = prompt('What fixed it?'); if (!v) return;
    run(sb.from('crm_problems').update({ status: 'resolved', resolution: v.trim() }).eq('id', b.dataset.pres)); });
  app.querySelectorAll('[data-preopen]').forEach(b => b.onclick = () => run(sb.from('crm_problems').update({ status: 'open' }).eq('id', b.dataset.preopen)));
  open.forEach(p => {
    $('#po_' + p.id).onchange = e => run(sb.from('crm_problems').update({ owner: e.target.value || null }).eq('id', p.id));
    $('#pd_' + p.id).onchange = e => run(sb.from('crm_problems').update({ due_date: e.target.value || null }).eq('id', p.id));
  });
  app.querySelectorAll('[data-fdone]').forEach(b => b.onclick = () => run(sb.from('crm_followups').update({ done_at: new Date().toISOString() }).eq('id', b.dataset.fdone)));
  app.querySelectorAll('[data-cdel]').forEach(b => b.onclick = () => { if (confirm('Remove this contact?')) run(sb.from('crm_contacts').delete().eq('id', b.dataset.cdel)); });
  $('#cAdd').onclick = () => { if (!$('#cName').value.trim()) return crmFail('Give the contact a name.');
    run(sb.from('crm_contacts').insert({ org_id: O, contact_id: cid, name: $('#cName').value.trim(), role_title: $('#cRole').value.trim() || null, phone: $('#cPhone').value.trim() || null,
      email: $('#cEmail').value.trim() || null, notes: $('#cNotes').value.trim() || null, is_primary: $('#cMain').checked })); };
  $('#tSave').onclick = () => { const t = { org_id: O, contact_id: cid }; ['pickup', 'rates', 'po', 'minimum', 'invoicing', 'other'].forEach(k => t[k] = $('#t_' + k).value.trim() || null);
    run(sb.from('crm_terms').upsert(t)); };
}

/* ---------- open problems and follow-ups across accounts ---------- */
async function crmWorkView() {
  app.innerHTML = '<p class="note">Loading…</p>';
  const O = S.org.id;
  const [pr, fu, ac] = await Promise.all([
    sb.from('crm_problems').select('*').eq('org_id', O).eq('status', 'open').order('due_date', { nullsFirst: false }),
    sb.from('crm_followups').select('*').eq('org_id', O).is('done_at', null).lte('due_date', addDaysIso(14)).order('due_date'),
    sb.from('accounts').select('contact_id, name, owner').eq('org_id', O)]);
  for (const r of [pr, fu, ac]) if (r.error) throw r.error;
  const nm = Object.fromEntries(ac.data.map(a => [a.contact_id, a.name]));
  const me = (memFor(O).find(m => m.full_name)?.full_name || '').split(' ')[0];
  const wkOwners = await crmOwners(pr.data.map(p => p.owner).concat(fu.data.map(f => f.owner)));
  let who = wkOwners.includes(me) ? me : '';
  const draw = () => {
    const P = pr.data.filter(p => !who || p.owner === who), F = fu.data.filter(f => !who || f.owner === who);
    $('#wkBody').innerHTML = `<div class="card"><h2>Open problems <small>${P.length}</small></h2><table><tr><th style="text-align:left">Account</th><th style="text-align:left">Problem</th><th>Type</th><th>Owner</th><th>Fix by</th><th>Logged</th></tr>
      ${P.map(p => `<tr><td style="text-align:left"><a href="#/accounts/a/${encodeURIComponent(p.contact_id)}">${esc(nm[p.contact_id] || '?')}</a></td><td style="text-align:left;white-space:normal">${esc(p.title)}</td><td>${PTYPE[p.type]}</td><td>${esc(p.owner || '–')}</td><td>${dueTxt(p.due_date)}</td><td>${fmtTs(p.created_at)}</td></tr>`).join('') || '<tr><td colspan="6" class="note">None open.</td></tr>'}</table></div>
      <div class="card"><h2>Follow-ups due in the next fortnight <small>${F.length}</small></h2><table><tr><th>When</th><th style="text-align:left">Account</th><th style="text-align:left">What</th><th>Who</th><th></th></tr>
      ${F.map(f => `<tr><td>${dueTxt(f.due_date)}</td><td style="text-align:left"><a href="#/accounts/a/${encodeURIComponent(f.contact_id)}">${esc(nm[f.contact_id] || '?')}</a></td><td style="text-align:left;white-space:normal">${esc(f.what)}</td><td>${esc(f.owner || '–')}</td><td><button class="btn sm ghost" data-fdone="${f.id}">Done</button></td></tr>`).join('') || '<tr><td colspan="5" class="note">Nothing due.</td></tr>'}</table></div>`;
    app.querySelectorAll('[data-fdone]').forEach(b => b.onclick = async () => { const { error } = await sb.from('crm_followups').update({ done_at: new Date().toISOString() }).eq('id', b.dataset.fdone);
      if (error) return crmFail(error); fu.data = fu.data.filter(f => f.id !== b.dataset.fdone); draw(); });
  };
  app.innerHTML = `<div class="row ph"><h1 class="pt"><small><a href="#/accounts">Accounts</a></small>To do</h1><span class="sp"></span>
    <select id="wkWho"><option value="">Everyone</option>${wkOwners.map(o => `<option ${o === who ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
    <a class="btn ghost" href="#/accounts/drivers">Driver reports</a></div><div id="wkBody"></div>`;
  $('#wkWho').onchange = e => { who = e.target.value; draw(); };
  draw();
}

/* ---------- SameDay driver reports to review ---------- */
async function crmDriversView() {
  app.innerHTML = '<p class="note">Loading driver reports…</p>';
  const O = S.org.id;
  const { data, error } = await sb.rpc('crm_driver_reports', { p_org: O, p_days: 60 });
  if (error) throw error;
  app.innerHTML = `<div class="row ph"><h1 class="pt"><small><a href="#/accounts">Accounts</a></small>Driver reports to review</h1><span class="sp"></span><a class="btn ghost" href="#/accounts/work">To do</a></div>
  <div class="card"><table><tr><th>Date</th><th style="text-align:left">SameDay customer</th><th style="text-align:left">Account</th><th style="text-align:left">What the driver said</th><th></th></tr>
    ${data.map(d => `<tr data-rs="${d.run_stop_id}"><td>${fmtD(d.date)}</td><td style="text-align:left">${esc(d.customer || '')}</td>
      <td style="text-align:left">${d.contact_id ? `<a href="#/accounts/a/${encodeURIComponent(d.contact_id)}">${esc(d.account || '')}</a>` : '<span class="mu">not linked</span>'}</td>
      <td style="text-align:left;white-space:normal">${d.src === 'issue' ? '<span class="chip warn">stop not done</span> ' : '<span class="chip brass">report</span> '}${esc(DREASON[d.reason] || d.reason || '')}${d.note ? ': ' + esc(d.note) : ''}${d.driver ? ` <span class="mu">· ${esc(d.driver)}</span>` : ''}</td>
      <td style="white-space:nowrap">${d.contact_id ? '<button class="btn sm" data-mk>Make a problem</button> ' : ''}<button class="btn sm ghost" data-seen>Seen</button></td></tr>`).join('') || '<tr><td colspan="5" class="note">Nothing to review.</td></tr>'}</table>
  <p class="note">What drivers flagged in SameDay over the last 60 days: a stop marked Issue (not done), or a problem reported at a stop with Report a problem. Make a problem puts it on the account with the account's owner and a fix-by date; Seen clears it. A customer that isn't linked to its Xero account can be linked on <a href="#/accounts/links">Link SameDay customers</a>.</p></div>`;
  const act = async (tr, outcome) => {
    const { error } = await sb.rpc('crm_driver_review', { p_run_stop: tr.dataset.rs, p_outcome: outcome, p_problem: outcome === 'problem' ? { due_date: addDaysIso(3) } : null });
    if (error) return crmFail(error); tr.remove();
  };
  app.querySelectorAll('[data-mk]').forEach(b => b.onclick = () => act(b.closest('tr'), 'problem'));
  app.querySelectorAll('[data-seen]').forEach(b => b.onclick = () => act(b.closest('tr'), 'seen'));
}
