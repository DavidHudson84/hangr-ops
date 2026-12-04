/* Hangr Ops: Roster builder (Labour > Planning, admins).
   Build a week's roster for one store or the plant, see hours, cost and wage % against the roster plan,
   then send it to Employment Hero as UNPUBLISHED draft shifts (Edge Function eh-roster). Hangr never
   publishes: the store or David checks and publishes in Employment Hero. The EH API can't delete a
   roster shift, so a sent shift is removed in Employment Hero; edits to a sent, unpublished shift are re-sent. */

const RB_PLANT_SECS = ['shirts', 'dc_production', 'pressing', 'wash_fold', 'restoration', 'plant_shared', 'delivery', 'admin'];
const RB_STATUS = { draft: ['', 'not sent'], sent: ['ok', 'in EH, unpublished'], edited: ['warn', 'changed since sent'], error: ['bad', 'not sent: error'], published: ['brass', 'published in EH'] };

// "8:30-17:00", "830-5", "8-4.30", "7am-3:30pm" -> {s:'08:30', e:'17:00'} (an end before the start without am/pm is read as pm)
function rbParse(txt) {
  const t = String(txt || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  const m = t.match(/^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?-(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?$/);
  if (!m) return { bad: true };
  const hm = (h, mi, ap) => { h = +h; mi = +(mi || 0); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; return h * 60 + mi; };
  let s = hm(m[1], m[2], m[3]), e = hm(m[4], m[5], m[6]);
  if (e <= s && !m[6] && e < 12 * 60) e += 12 * 60;
  if (e <= s || e - s > 14 * 60 || s >= 24 * 60 || e > 24 * 60 || +(m[2] || 0) > 59 || +(m[5] || 0) > 59) return { bad: true };
  const f = x => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
  return { s: f(s), e: f(e), min: e - s };
}
const rbTxt = (a, b) => { const f = x => { const [h, m] = x.slice(11, 16).split(':').map(Number); return h + (m ? ':' + String(m).padStart(2, '0') : ''); }; return `${f(a)}-${f(b)}`; };
const rbH = v => v ? (+v).toFixed(1).replace(/\.0$/, '') : '';

async function lbBuild(el, wkSel, scopeSel) {
  const thisMon = monday(iso(new Date()));
  const wk = wkSel && /^\d{4}-\d\d-\d\d$/.test(wkSel) ? monday(wkSel) : addDays(thisMon, 7), wkEnd = addDays(wk, 6);
  const days = [...Array(7)].map((_, i) => addDays(wk, i));
  const DN = days.map(x => new Date(x + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'short' }) + ' ' + new Date(x + 'T00:00:00').getDate());
  const [locs, staff, rates, link] = await Promise.all([
    all(() => sb.from('labour_locations').select('*').eq('org_id', S.org.id)),
    all(() => sb.from('labour_staff').select('eh_employee_id,name,end_date,home_location_id,non_clocking').eq('org_id', S.org.id)),
    all(() => sb.from('labour_rates').select('eh_employee_id,cost_per_hour,period_end').eq('org_id', S.org.id).gte('period_end', addDays(wk, -90))),
    sb.rpc('eh_link_status', { p_org: S.org.id }).then(r => r.data || {})]);
  const locStore = Object.fromEntries(locs.map(l => [l.eh_location_id, l.store_id]));
  const scopes = [...S.stores.filter(s => locs.some(l => l.store_id === s.id && l.section === 'store_service')).map(s => [s.code, s.name]), ['plant', 'Plant']];
  const scope = scopes.some(x => x[0] === scopeSel) ? scopeSel : scopes[0][0];
  const store = S.stores.find(s => s.code === scope);
  const inScope = l => scope === 'plant' ? !l.store_id && RB_PLANT_SECS.includes(l.section) : l.store_id === store.id && ['store_service', 'delivery', 'alterations'].includes(l.section);
  const scopeLocs = locs.filter(inScope).sort((a, b) => a.name.localeCompare(b.name));
  const scopeIds = scopeLocs.map(l => l.eh_location_id);
  const [roster, recent, drafts, planR] = await Promise.all([
    all(() => sb.from('labour_roster').select('*').eq('org_id', S.org.id).gte('work_date', addDays(wk, -7)).lte('work_date', wkEnd)),
    all(() => sb.from('labour_shifts').select('eh_employee_id,work_date,start_at,end_at,hours,break_hours,eh_location_id').eq('org_id', S.org.id).gte('work_date', addDays(wk, -35)).lt('work_date', wk).in('eh_location_id', scopeIds.length ? scopeIds : [-1])),
    all(() => sb.from('roster_drafts').select('*').eq('org_id', S.org.id).eq('week_start', wk).eq('scope', scope)),
    sb.rpc('roster_plan', { p_org: S.org.id, p_week: wk })]);
  const plan = planR.data || {};
  const rate = {}; for (const r of rates.sort((a, b) => a.period_end.localeCompare(b.period_end))) if (+r.cost_per_hour > 0) rate[r.eh_employee_id] = +r.cost_per_hour;
  const sname = Object.fromEntries(staff.map(s => [s.eh_employee_id, s.name]));
  const inWeek = roster.filter(r => r.work_date >= wk && r.work_date <= wkEnd);
  const draftIds = new Set(drafts.map(d => d.eh_shift_id).filter(Boolean));
  const ehOther = inWeek.filter(r => !draftIds.has(r.eh_shift_id));           // shifts in EH not made by this builder
  // most-used location per person in this scope (roster, then clocked), else home location, else the scope's main location
  const useCount = {}; for (const r of [...roster.filter(x => scopeIds.includes(x.eh_location_id)), ...recent]) { const k = r.eh_employee_id; (useCount[k] ||= {})[r.eh_location_id] = (useCount[k][r.eh_location_id] || 0) + 1; }
  const mainLoc = (() => { const c = {}; for (const r of roster.filter(x => scopeIds.includes(x.eh_location_id))) c[r.eh_location_id] = (c[r.eh_location_id] || 0) + 1; const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; return top ? +top[0] : (scopeLocs.find(l => !l.generic && l.section !== 'delivery') || scopeLocs[0])?.eh_location_id; })();
  const defLoc = id => { const c = useCount[id]; if (c) return +Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; const st = staff.find(s => s.eh_employee_id === id); return st && scopeIds.includes(st.home_location_id) ? st.home_location_id : mainLoc; };
  const active = s => !s.end_date || s.end_date >= wk;
  const ppl = new Set([...drafts.map(d => d.eh_employee_id), ...inWeek.filter(r => scopeIds.includes(r.eh_location_id)).map(r => r.eh_employee_id),
    ...recent.map(r => r.eh_employee_id), ...staff.filter(s => active(s) && !s.non_clocking && scopeIds.includes(s.home_location_id)).map(s => s.eh_employee_id)]);
  const extra = (S.cache.rbExtra ||= {})[wk + scope] ||= [];
  for (const id of extra) ppl.add(id);
  const people = [...ppl].filter(id => sname[id]).sort((a, b) => sname[a].localeCompare(sname[b]));
  const dmap = {}; for (const d of drafts) (dmap[d.eh_employee_id] ||= {})[d.work_date] = d;
  const plantNeed = (plan.streams || []).reduce((a, r) => a + (+r.need_normal || 0), 0) + (plan.overhead || []).filter(o => o.st !== 'restoration').reduce((a, o) => a + (+o.h4 || 0), 0);
  const plantSales = (plan.streams || []).reduce((a, r) => a + (+r.sales || 0), 0);
  const sp = store ? (plan.stores || []).find(r => r.name === store.name) : null;
  const need = scope === 'plant' ? plantNeed : sp ? +sp.affordable : null;
  const fcSales = scope === 'plant' ? plantSales : sp ? +sp.sales_fc : null;
  const can = canEdit();
  const weeks = [-7, 0, 7, 14, 21].map(n => addDays(thisMon, n));

  el.innerHTML = `
  <div class="row" style="margin-bottom:12px">
    <select id="rbScope">${scopes.map(([k, n]) => `<option value="${k}" ${k === scope ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    <select id="rbWk">${weeks.map(w => `<option value="${w}" ${w === wk ? 'selected' : ''}>Week of ${fmtD(w)}${w === thisMon ? ' (this week)' : w === addDays(thisMon, 7) ? ' (next week)' : ''}</option>`).join('')}</select>
    <span class="sp"></span>
    <span class="note">Sending to Employment Hero: <b>${link.write_enabled ? 'on' : 'off'}</b>${link.key_set ? '' : ' · <span class="err">no Employment Hero key stored</span>'}</span>
    ${can ? `<button class="btn ghost" id="rbSwitch">${link.write_enabled ? 'Turn off' : 'Turn on'}</button>` : ''}
  </div>
  <div class="tiles" id="rbTiles"></div>
  <div class="card" style="margin-top:14px"><h2>${esc(store ? store.name : 'Plant')}, week of ${fmtD(wk)} <small>type a shift as 8:30-5 or 7am-3:30pm; grey lines are already in Employment Hero</small></h2>
    <div class="row" style="margin-bottom:8px">
      ${can ? `<button class="btn ghost" id="rbCopyR">Fill from last week's roster</button><button class="btn ghost" id="rbCopyW">Fill from hours worked last week</button>
      <label class="note"><input type="checkbox" id="rbBrk" checked> 30 min unpaid break on shifts over 5 hours</label>` : ''}
      <span class="sp"></span>
      <select id="rbAdd"><option value="">+ add a person</option>${staff.filter(s => active(s) && !people.includes(s.eh_employee_id)).sort((a, b) => a.name.localeCompare(b.name)).map(s => `<option value="${s.eh_employee_id}">${esc(s.name)}</option>`).join('')}</select>
    </div>
    <div class="scroll"><table id="rbT">
      <tr><th>Person</th><th>Location</th>${DN.map(d => `<th>${d}</th>`).join('')}<th>Hours</th><th>Cost</th></tr>
      ${people.map(id => {
        const myD = dmap[id] || {}, loc0 = Object.values(myD)[0]?.eh_location_id || defLoc(id);
        return `<tr data-emp="${id}"><td>${esc(sname[id])}${rate[id] ? '' : ' <span class="chip warn" title="No recent pay run, so no cost per hour">no rate</span>'}</td>
          <td><select data-loc style="max-width:170px">${scopeLocs.map(l => `<option value="${l.eh_location_id}" ${l.eh_location_id === loc0 ? 'selected' : ''}>${esc(l.name.split(' / ').pop())}</option>`).join('')}</select></td>
          ${days.map(d => { const dr = myD[d]; const eh = ehOther.filter(r => r.eh_employee_id === id && r.work_date === d);
            const st = dr ? RB_STATUS[dr.status] : null;
            return `<td style="min-width:96px">${eh.map(r => `<div class="note" title="Already in Employment Hero${locStore[r.eh_location_id] !== (store?.id ?? null) || !scopeIds.includes(r.eh_location_id) ? ' (another location)' : ''}">${rbTxt(r.start_at, r.end_at)}${r.published ? '' : ' (draft)'}</div>`).join('')}
              <input data-day="${d}" value="${dr ? rbTxt(dr.start_at, dr.end_at) : ''}" placeholder="–" style="width:92px" ${dr?.status === 'published' ? 'disabled' : ''}>
              ${st ? `<div><span class="chip ${st[0]}" title="${esc(dr.error || '')}">${st[1]}</span></div>` : ''}</td>`; }).join('')}
          <td data-h></td><td data-c></td></tr>`; }).join('') || `<tr><td colspan="11" class="mu">Nobody found for this area. Add people with "+ add a person".</td></tr>`}
      <tr class="tot"><td>Total</td><td></td>${days.map(d => `<td data-dt="${d}"></td>`).join('')}<td id="rbTH"></td><td id="rbTC"></td></tr>
    </table></div>
    <div class="row" style="margin-top:10px">${can ? `<button class="btn" id="rbSave">Save drafts</button><button class="btn" id="rbSend" ${link.write_enabled ? '' : 'disabled title="Turn sending on first"'}>Save and send to Employment Hero as drafts</button>` : ''}<span id="rbMsg" class="note"></span></div>
  </div>
  <div class="card"><h2>How it works</h2><p class="note">Shifts saved here stay in Hangr until you press Send. Send puts them into Employment Hero as <b>unpublished</b> shifts, so staff don't see them until the roster is checked and published there. Hangr never publishes. A shift you change here after sending is updated in Employment Hero while it's still unpublished; once it's published, change it in Employment Hero. Employment Hero doesn't let other systems delete roster shifts, so to drop a sent shift, delete it in Employment Hero (clear it here too). Cost uses each person's cost per hour from their latest pay run (wages + super). Shifts already in Employment Hero show in grey and count in the totals; sending refuses any shift that overlaps one.</p></div>`;

  const nav = () => { location.hash = `#/labour/build/${$('#rbWk').value}/${$('#rbScope').value}`; };
  $('#rbWk').onchange = nav; $('#rbScope').onchange = nav;
  $('#rbAdd').onchange = () => { const v = +$('#rbAdd').value; if (v) { extra.push(v); lbBuild(el, wk, scope); } };
  if ($('#rbSwitch')) $('#rbSwitch').onclick = async () => {
    if (!link.write_enabled && !confirm('Turn on sending draft shifts to Employment Hero for this business?\n\nShifts are only sent when someone presses Send, and they always arrive unpublished.')) return;
    const { error } = await sb.from('eh_link').update({ write_enabled: !link.write_enabled, updated_at: new Date().toISOString() }).eq('org_id', S.org.id);
    if (error) $('#rbMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; else lbBuild(el, wk, scope);
  };
  const brkMin = min => $('#rbBrk') && !$('#rbBrk').checked ? 0 : min > 300 ? 30 : 0;
  const existingH = (id, d) => ehOther.filter(r => r.eh_employee_id === id && r.work_date === d && scopeIds.includes(r.eh_location_id)).reduce((a, r) => a + +r.hours, 0);
  const recalc = () => {
    let TH = 0, TC = 0; const DT = Object.fromEntries(days.map(d => [d, 0]));
    el.querySelectorAll('tr[data-emp]').forEach(tr => {
      const id = +tr.dataset.emp; let h = 0;
      tr.querySelectorAll('input[data-day]').forEach(i => {
        const p = rbParse(i.value); i.style.borderColor = p?.bad ? 'var(--bad, #b33)' : '';
        const dh = (p && !p.bad ? (p.min - brkMin(p.min)) / 60 : 0) + existingH(id, i.dataset.day);
        h += dh; DT[i.dataset.day] += dh;
      });
      const c = h * (rate[id] || 0); TH += h; TC += c;
      tr.querySelector('[data-h]').textContent = rbH(h); tr.querySelector('[data-c]').textContent = h ? money(c) : '';
    });
    days.forEach(d => { const c = el.querySelector(`[data-dt="${d}"]`); if (c) c.textContent = rbH(DT[d]); });
    $('#rbTH').textContent = rbH(TH); $('#rbTC').textContent = money(TC);
    $('#rbTiles').innerHTML = `
      <div class="tile"><div class="l">Rostered hours</div><div class="v">${num(TH)}</div><div class="d mu">${need != null ? `plan ${num(need)} · ${TH - need > 0 ? '+' : ''}${num(TH - need)}` : 'no plan figure'}</div></div>
      <div class="tile"><div class="l">Roster cost</div><div class="v">${money(TC)}</div><div class="d mu">wages + super, at each person's latest rate${scope === 'plant' ? '' : '; salaried pay not included'}</div></div>
      <div class="tile"><div class="l">Wage % on forecast sales</div><div class="v">${fcSales ? wTxt(TC / fcSales, scope === 'plant' ? .30 : .25, scope === 'plant' ? .35 : .30) : '–'}</div><div class="d mu">${fcSales ? `forecast ${money(fcSales)} ex GST` : 'no forecast'}</div></div>
      <div class="tile"><div class="l">Shifts</div><div class="v">${drafts.filter(d => d.status === 'sent').length} sent</div><div class="d mu">${drafts.filter(d => ['draft', 'edited', 'error'].includes(d.status)).length} waiting · ${drafts.filter(d => d.status === 'published').length} published</div></div>`;
  };
  el.querySelectorAll('#rbT input, #rbT select, #rbBrk').forEach(i => i.addEventListener('input', recalc));
  if ($('#rbBrk')) $('#rbBrk').onchange = recalc;
  recalc();

  const fill = src => {
    el.querySelectorAll('tr[data-emp]').forEach(tr => {
      const id = +tr.dataset.emp;
      for (const r of src.filter(x => x.eh_employee_id === id && scopeIds.includes(x.eh_location_id))) {
        const d = addDays(r.work_date, 7); const i = tr.querySelector(`input[data-day="${d}"]`);
        if (i && !i.value && !i.disabled) i.value = rbTxt(r.start_at, r.end_at);
      }
    });
    recalc(); $('#rbMsg').textContent = 'Filled the empty days. Check them, then Save.';
  };
  if ($('#rbCopyR')) $('#rbCopyR').onclick = () => fill(roster.filter(r => r.work_date < wk));
  if ($('#rbCopyW')) $('#rbCopyW').onclick = () => fill(recent.filter(r => r.work_date >= addDays(wk, -7)));

  const save = async () => {
    const ins = [], upd = [], del = [], bad = [];
    el.querySelectorAll('tr[data-emp]').forEach(tr => {
      const id = +tr.dataset.emp, locId = +tr.querySelector('[data-loc]').value;
      tr.querySelectorAll('input[data-day]').forEach(i => {
        if (i.disabled) return;
        const d = i.dataset.day, p = rbParse(i.value), cur = dmap[id]?.[d];
        if (p?.bad) { bad.push(`${sname[id]} ${fmtD(d)}`); return; }
        if (!p) { if (cur) cur.eh_shift_id ? bad.push(`${sname[id]} ${fmtD(d)} is already in Employment Hero: delete it there first`) : del.push(cur.id); return; }
        const row = { eh_employee_id: id, eh_location_id: locId, start_at: `${d}T${p.s}:00`, end_at: p.e === '24:00' ? `${addDays(d, 1)}T00:00:00` : `${d}T${p.e}:00`, break_min: brkMin(p.min) };
        if (!cur) ins.push({ ...row, org_id: S.org.id, week_start: wk, scope, work_date: d, status: 'draft' });
        else if (rbTxt(cur.start_at, cur.end_at) !== rbTxt(row.start_at, row.end_at) || cur.eh_location_id !== locId || cur.break_min !== row.break_min) upd.push({ id: cur.id, ...row });
      });
    });
    if (bad.length) { $('#rbMsg').innerHTML = `<span class="err">Fix these first: ${esc(bad.join('; '))}</span>`; return false; }
    for (const u of upd) { const { id, ...r } = u; const { error } = await sb.from('roster_drafts').update(r).eq('id', id); if (error) { $('#rbMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return false; } }
    if (del.length) { const { error } = await sb.from('roster_drafts').delete().in('id', del); if (error) { $('#rbMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return false; } }
    if (ins.length) { const { error } = await sb.from('roster_drafts').insert(ins); if (error) { $('#rbMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return false; } }
    return { n: ins.length + upd.length + del.length };
  };
  if ($('#rbSave')) $('#rbSave').onclick = async () => { const r = await save(); if (r) { await lbBuild(el, wk, scope); $('#rbMsg').textContent = r.n ? 'Saved. Nothing has gone to Employment Hero yet.' : 'No changes.'; } };
  if ($('#rbSend')) $('#rbSend').onclick = async () => {
    const r = await save(); if (!r) return;
    const { data: waiting } = await sb.from('roster_drafts').select('id').eq('org_id', S.org.id).eq('week_start', wk).eq('scope', scope).in('status', ['draft', 'edited', 'error']);
    if (!waiting?.length) { await lbBuild(el, wk, scope); $('#rbMsg').textContent = 'Nothing waiting to send.'; return; }
    if (!confirm(`Send ${waiting.length} shift${waiting.length > 1 ? 's' : ''} for ${store ? store.name : 'the plant'}, week of ${fmtD(wk)}, to Employment Hero?\n\nThey arrive unpublished. Check and publish them in Employment Hero.`)) return;
    $('#rbSend').disabled = true; $('#rbMsg').textContent = 'Sending…';
    const { data, error } = await sb.functions.invoke('eh-roster', { body: { action: 'send', org_id: S.org.id, week_start: wk, scope } });
    await lbBuild(el, wk, scope);
    const err = error ? (await error.context?.json?.().catch(() => null))?.error || error.message : data?.error;
    $('#rbMsg').innerHTML = err ? `<span class="err">${esc(err)}</span>` : `Sent ${data.sent} new and updated ${data.updated}${data.failed ? `; <span class="err">${data.failed} not sent, see the red tags</span>` : ''}. They're unpublished in Employment Hero until someone publishes them.`;
  };
}
