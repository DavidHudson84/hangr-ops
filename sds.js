/* Workroom > SDS library (18 Dec 2026, migrations 0132-0137, Edge Function sds-library; AIOS plans/2026-12-18-hangr-sds-library-build.md Step 6).
   Platform owner only. One Hangr-owned library of supplier safety data sheets that every business's chemical register
   links to. Tabs: To check (new sheets and what businesses sent in; only David approves, which updates every business
   using the product), Products, Suppliers, Renewals (five-year clock), Coverage (who uses the library; Hangr only,
   never shown to a business: decision 19). Route #/work/sds/<tab>. */

const SDS_TABS = [['check', 'To check'], ['products', 'Products'], ['suppliers', 'Suppliers'], ['due', 'Renewals'], ['reminders', 'Reminders and mail'], ['coverage', 'Coverage']];
const SDS_FIELDS = [['version', 'Version'], ['issued', 'Issued'], ['signal_word', 'Signal word'], ['hazards', 'Hazards'], ['ppe', 'PPE'],
  ['first_aid', 'First aid'], ['dg_class', 'DG class'], ['un_number', 'UN number'], ['packing_group', 'Packing group']];
const SDS_ST = { live: ['Live', 'ok'], awaiting_sds: ['Waiting for a sheet', 'warn'], withdrawn: ['Withdrawn', ''] };
const sdsChip = s => { const [t, c] = SDS_ST[s] || [s, '']; return `<span class="chip ${c}">${esc(t)}</span>`; };
const sdsPdf = p => p ? `${SB_URL}/storage/v1/object/public/sameday-sds/${p}` : '';
const sdsAge = d => d ? (Date.now() - new Date(d + 'T00:00:00')) / (365.25 * 864e5) : null;
const sdsAgeChip = d => { const y = sdsAge(d); return y == null ? '<span class="chip bad">No sheet</span>' : y >= 5 ? '<span class="chip bad">Over 5 years</span>' : y >= 4.5 ? '<span class="chip warn">Due within 6 months</span>' : '<span class="chip ok">Current</span>'; };
const sdsCats = ['', 'solvent', 'spotting', 'wet clean', 'laundry', 'finishing', 'boiler', 'cleaning', 'waste', 'hygiene', 'other'];

async function sdsFn(body) {
  const { data, error } = await sb.functions.invoke('sds-library', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (_) { /* keep */ } throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
const sdsB64 = file => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = no; fr.readAsDataURL(file); });
async function sdsRpc(fn, args) { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; }

async function wkSds(el, tab) {
  if (!S.platform) { el.innerHTML = '<div class="card">Only Hangr sees the SDS library workroom.</div>'; return; }
  if (!SDS_TABS.some(t => t[0] === tab)) tab = 'check';
  let w;
  try { const [a, x] = await Promise.all([sdsRpc('sds_work'), sdsRpc('sds_work_extra')]); w = a; w.x = x; } catch (e) { return mkErr(el, e); }
  const n = { check: w.pending.length + w.submissions.length + w.x.inbox.length, due: w.due.length };
  el.innerHTML = `<div class="row noprint" style="margin-bottom:12px"><div class="seg">${SDS_TABS.map(([k, t]) =>
      `<button class="${k === tab ? 'on' : ''}" data-t="${k}">${t}${n[k] ? ` (${n[k]})` : ''}</button>`).join('')}</div></div><div id="sdsb"></div>`;
  el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { location.hash = `#/work/sds/${b.dataset.t}`; });
  const box = $('#sdsb');
  try { await ({ check: sdsCheck, products: sdsProducts, suppliers: sdsSuppliers, due: sdsDue, reminders: sdsReminders, coverage: sdsCoverage })[tab](box, w, el); }
  catch (e) { mkErr(box, e); }
}
const sdsReload = (el, tab) => wkSds(el, tab);

/* ── To check ─────────────────────────────────────────────────────────────── */
function sdsCheck(box, w, el) {
  if (!w.pending.length && !w.submissions.length && !w.x.inbox.length) {
    box.innerHTML = '<div class="card"><p class="note">Nothing to check. New sheets loaded by script, the monthly supplier check or sds@hangr.au land here as pending, and so does anything a business sends in.</p></div>';
    return;
  }
  const val = (v, k) => v == null || v === '' ? '' : k === 'issued' ? mkDay(v) : String(v);
  box.innerHTML = w.pending.map(v => {
    const c = v.current || {};
    return `<div class="card" data-v="${v.id}" style="margin-bottom:14px"><h2>${esc(v.product)} <span class="note">${esc(v.supplier)}</span></h2>
      <p class="note">New sheet from ${esc(v.source.replace('_', ' '))}${v.source_ref ? ` (${esc(v.source_ref)})` : ''}, ${mkWhen(v.created_at)}.
        ${c.id ? `Replaces v${esc(c.version || '?')}, issued ${mkDay(c.issued)}.` : 'First sheet for this product.'}
        Approving updates ${v.businesses} business${v.businesses === 1 ? '' : 'es'} and tells ${v.businesses === 1 ? 'it' : 'each one'} what changed.</p>
      <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start">
        <iframe src="${sdsPdf(v.file_path)}" style="width:100%;height:640px;border:1px solid var(--line);border-radius:8px" title="SDS"></iframe>
        <div>
          <div class="row"><label style="flex:1">Version<input data-f="version" value="${esc(v.version || '')}"></label>
            <label style="flex:1">Issued<input type="date" data-f="issued" value="${esc(v.issued || '')}"></label></div>
          <div class="row"><label><input type="checkbox" data-f="hazardous" ${v.hazardous ? 'checked' : ''}> Hazardous substance</label>
            <label><input type="checkbox" data-f="dangerous_goods" ${v.dangerous_goods ? 'checked' : ''}> Dangerous goods</label></div>
          <div class="row"><label style="flex:1">Signal word<select data-f="signal_word">${['', 'Danger', 'Warning', 'None'].map(s => `<option ${v.signal_word === s || (!v.signal_word && !s) ? 'selected' : ''} value="${s}">${s || '–'}</option>`).join('')}</select></label>
            <label style="flex:1">DG class<input data-f="dg_class" value="${esc(v.dg_class || '')}"></label>
            <label style="flex:1">UN number<input data-f="un_number" value="${esc(v.un_number || '')}"></label>
            <label style="flex:1">Packing group<input data-f="packing_group" value="${esc(v.packing_group || '')}"></label></div>
          ${['hazards', 'ppe', 'first_aid'].map(k => `<label>${{ hazards: 'Hazards (section 2)', ppe: 'PPE (section 8)', first_aid: 'First aid (section 4)' }[k]}<textarea data-f="${k}" style="min-height:70px">${esc(v[k] || '')}</textarea></label>`).join('')}
          ${c.id ? `<p class="note" style="margin-top:8px"><b>The current sheet differs on:</b> ${SDS_FIELDS.filter(([k]) => val(c[k], k) !== val(v[k], k)).map(([k, t]) => `${t}: <span class="chip warn">${esc(val(c[k], k) || 'blank')}</span>`).join(' ') || 'every field matches the current sheet'}</p>` : ''}
          <div class="row" style="margin-top:10px"><button class="btn ghost" data-save>Save</button><button class="btn" data-ok>Save and approve</button>
            <input data-why placeholder="reason, to reject" style="flex:1;min-width:140px"><button class="btn ghost" data-no>Reject</button></div>
          <p class="note" data-msg></p></div></div></div>`;
  }).join('') + w.submissions.map(x => `<div class="card" data-s="${x.id}" style="margin-bottom:14px">
      <h2>${esc(x.business)} sent ${x.file_path ? 'a sheet' : 'a note'} <span class="note">${mkWhen(x.created_at)}${x.submitted_by ? ' · ' + esc(x.submitted_by) : ''}</span></h2>
      <p>${esc(x.product_text || x.chemical || '')}${x.supplier_text ? ` <span class="note">${esc(x.supplier_text)}</span>` : ''}${x.linked_product ? ` · on the library as <b>${esc(x.linked_product)}</b>` : ''}</p>
      ${x.note ? `<p style="white-space:pre-wrap">${esc(x.note)}</p>` : ''}
      ${x.file_path ? `<div class="row"><button class="btn ghost" data-open>Open the sheet</button></div>
        <div class="row" style="margin-top:8px"><select data-sup>${w.suppliers.map(s => `<option value="${esc(s.slug)}" ${s.name.toLowerCase().startsWith((x.supplier_text || '').toLowerCase().slice(0, 4)) && x.supplier_text ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
          <input data-prod list="sdsProdList" value="${esc(x.product_text || '')}" placeholder="Library product" style="min-width:220px">
          <input type="date" data-iss title="Issue date on the sheet"><input data-ver placeholder="Version" style="width:80px">
          <button class="btn" data-take>Take into the library</button></div>
        <p class="note">Taking it in adds it as a new sheet to check (above, once taken) and links ${esc(x.business)}'s register row to the product. New supplier? Add it on Suppliers first.</p>` : ''}
      <div class="row" style="margin-top:8px"><input data-why placeholder="reply or reason" style="flex:1;min-width:200px">
        <button class="btn ghost" data-done>Close as dealt with</button><button class="btn ghost" data-rej>Reject</button></div>
      <p class="note" data-msg></p></div>`).join('')
    + sdsInboxCards(w)
    + `<datalist id="sdsProdList">${w.products.map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>`;

  box.querySelectorAll('[data-v]').forEach(card => {
    const id = card.dataset.v, msg = t => { card.querySelector('[data-msg]').textContent = t; };
    const fields = () => { const o = {}; card.querySelectorAll('[data-f]').forEach(i => { o[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.value.trim(); }); return o; };
    card.querySelector('[data-save]').onclick = async () => { try { await sdsRpc('sds_work_version_set', { p_id: id, p: fields() }); msg('Saved.'); } catch (e) { msg(e.message); } };
    card.querySelector('[data-ok]').onclick = async () => {
      try {
        await sdsRpc('sds_work_version_set', { p_id: id, p: fields() });
        const r = await sdsRpc('sds_work_approve', { p_id: id, p_note: null });
        msg(`Approved. ${r.businesses_told} business${r.businesses_told === 1 ? '' : 'es'} told.`);
        setTimeout(() => sdsReload(el, 'check'), 900);
      } catch (e) { msg(e.message); }
    };
    card.querySelector('[data-no]').onclick = async () => {
      const why = card.querySelector('[data-why]').value.trim(); if (!why) return msg('Give a reason to reject.');
      try { await sdsRpc('sds_work_reject', { p_id: id, p_note: why }); sdsReload(el, 'check'); } catch (e) { msg(e.message); }
    };
  });
  box.querySelectorAll('[data-s]').forEach(card => {
    const id = card.dataset.s, msg = t => { card.querySelector('[data-msg]').textContent = t; }, q = s => card.querySelector(s);
    q('[data-open]') && (q('[data-open]').onclick = async () => { try { window.open((await sdsFn({ action: 'sign', submission: id })).url, '_blank'); } catch (e) { msg(e.message); } });
    q('[data-take]') && (q('[data-take]').onclick = async () => {
      try {
        await sdsFn({ action: 'accept', submission: id, supplier: q('[data-sup]').value, product: q('[data-prod]').value.trim(),
          issued: q('[data-iss]').value || null, version: q('[data-ver]').value.trim() || null });
        sdsReload(el, 'check');
      } catch (e) { msg(e.message); }
    });
    const close = st => async () => {
      const why = q('[data-why]').value.trim(); if (st === 'rejected' && !why) return msg('Give a reason to reject.');
      try { await sdsRpc('sds_work_submission_close', { p_id: id, p_status: st, p_note: why || null }); sdsReload(el, 'check'); } catch (e) { msg(e.message); }
    };
    q('[data-done]').onclick = close('accepted'); q('[data-rej]').onclick = close('rejected');
  });
  sdsInboxWire(box, w, el);
}

/* ── Mail to sds@hangr.au and the monthly supplier check, waiting for Hangr ─ */
const SDS_KIND = { unmatched: ['Unknown sender', 'bad'], new_product: ['New product?', 'warn'], not_newer: ['Not newer', ''], reply: ['Reply, no sheet', 'brass'] };
function sdsInboxCards(w) {
  return w.x.inbox.map(i => {
    const ex = i.extracted || {}, [kt, kc] = SDS_KIND[i.kind] || [i.kind, ''];
    const sup = w.suppliers.find(s => s.id === i.supplier_id);
    const asked = i.open_request;
    return `<div class="card" data-i="${i.id}" style="margin-bottom:14px">
      <h2><span class="chip ${kc}">${kt}</span> ${esc(i.supplier || i.from_email || 'Supplier website')} <span class="note">${mkWhen(i.received_at || i.created_at)}</span></h2>
      ${i.subject ? `<p class="note">Email: ${esc(i.from_email || '')} · “${esc(i.subject)}”</p>` : i.inbound_id ? '' : '<p class="note">Found by the monthly supplier check.</p>'}
      ${i.note ? `<p style="white-space:pre-wrap">${esc(i.note)}</p>` : ''}
      ${i.file_path ? `<p>${esc(i.file_name || 'Sheet')}${ex.product_name ? ` · the sheet says <b>${esc(ex.product_name)}</b>` : ''}${ex.issued ? `, issued ${mkDay(ex.issued)}` : ''}${ex.version ? `, version ${esc(ex.version)}` : ''}</p>
        <div class="row"><button class="btn ghost" data-open>Open the sheet</button></div>
        <div class="row" style="margin-top:8px"><select data-sup>${w.suppliers.map(s => `<option value="${esc(s.slug)}" ${sup && s.id === sup.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
          <input data-prod list="sdsProdList" value="${esc(i.product || ex.product_name || '')}" placeholder="Library product" style="min-width:220px">
          <input type="date" data-iss value="${esc(ex.issued || '')}" title="Issue date on the sheet"><input data-ver value="${esc(ex.version || '')}" placeholder="Version" style="width:80px">
          <button class="btn" data-take>Take into the library</button></div>
        <p class="note">Taking it in adds it to check above, with what was read from the sheet filled in. A product name not in the library makes a new product. Unknown sender? Add their email domain on Suppliers so next time it matches.</p>` : ''}
      ${i.kind === 'reply' && asked ? `<p class="note">Last asked ${mkDay(asked.sent_at)} for: ${(asked.products || []).map(esc).join(', ')}.</p>
        <div class="row"><button class="btn" data-same>No change confirmed</button><span class="note">Records that ${esc(i.supplier || 'the supplier')} says those sheets are still current, which restarts their five-year clock.</span></div>` : ''}
      <div class="row" style="margin-top:8px"><input data-why placeholder="note (optional)" style="flex:1;min-width:200px">
        <button class="btn ghost" data-done>Dealt with</button><button class="btn ghost" data-ign>Ignore</button></div>
      <p class="note" data-msg></p></div>`;
  }).join('');
}
function sdsInboxWire(box, w, el) {
  box.querySelectorAll('[data-i]').forEach(card => {
    const id = card.dataset.i, it = w.x.inbox.find(i => i.id === id), q = s => card.querySelector(s), msg = t => { q('[data-msg]').textContent = t; };
    q('[data-open]') && (q('[data-open]').onclick = async () => { try { window.open((await sdsFn({ action: 'inbox_sign', item: id })).url, '_blank'); } catch (e) { msg(e.message); } });
    q('[data-take]') && (q('[data-take]').onclick = async () => {
      try {
        if (!q('[data-prod]').value.trim()) throw new Error('Name the library product.');
        await sdsFn({ action: 'inbox_accept', item: id, supplier: q('[data-sup]').value, product: q('[data-prod]').value.trim(),
          issued: q('[data-iss]').value || null, version: q('[data-ver]').value.trim() || null });
        sdsReload(el, 'check');
      } catch (e) { msg(e.message); }
    });
    q('[data-same]') && (q('[data-same]').onclick = async () => {
      try {
        const n = await sdsRpc('sds_work_no_change', { p_supplier: it.supplier_id, p_products: it.open_request.product_ids, p_item: id });
        msg(`Recorded for ${n} sheet${n === 1 ? '' : 's'}.`); setTimeout(() => sdsReload(el, 'check'), 900);
      } catch (e) { msg(e.message); }
    });
    const close = st => async () => { try { await sdsRpc('sds_inbox_set', { p_id: id, p_status: st, p_note: q('[data-why]').value.trim() || null }); sdsReload(el, 'check'); } catch (e) { msg(e.message); } };
    q('[data-done]').onclick = close('done'); q('[data-ign]').onclick = close('ignored');
  });
}

/* ── Reminders and mail ───────────────────────────────────────────────────── */
async function sdsReminders(box, w, el) {
  const st = w.x.settings;
  const plan = await sdsRpc('sds_reminders_plan', { p_supplier: null, p_force: false });
  const MODES = [['off', 'Off'], ['test', 'Test (to the test address only)'], ['live', 'Live (to suppliers)']];
  box.innerHTML = `<div class="card"><h2>Supplier reminders</h2>
      <p class="note">On weekdays at 9am, while this is Live, each supplier with sheets due gets one email from Hangr &lt;sds@hangr.au&gt;: at most one a fortnight, and each product is asked about three times before it's sent to you to chase. Replies come back to sds@hangr.au and land in To check. In Test, nothing goes out by itself; Send now sends to the test address only.</p>
      <div class="row"><label>Sending<select id="rmMode">${MODES.map(([k, t]) => `<option value="${k}" ${st.reminders_mode === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label style="flex:1">Test address (also gets “no reply” alerts)<input id="rmTo" type="email" value="${esc(st.test_to || '')}"></label>
        <label><input type="checkbox" id="rmAck" ${st.ack_on ? 'checked' : ''}> Thank suppliers when sheets arrive</label>
        <button class="btn" id="rmSave">Save</button></div><p class="note" id="rmMsg"></p></div>
    <div class="card scroll" style="margin-top:14px"><h2>Who would be asked</h2>
      <table><tr><th>Supplier</th><th>Sheets to ask for</th><th>To</th><th>Last asked</th><th>Ready</th><th></th></tr>
      ${plan.map(p => `<tr data-p="${p.supplier_id}"><td>${esc(p.supplier)}</td>
        <td>${p.ask.map(a => `${esc(a.product)} <span class="note">(${esc(a.reason)}${a.round > 1 ? `, ask ${a.round}` : ''})</span>`).join('<br>')}${p.escalate.length ? `<div><span class="chip bad">Chase by phone</span> ${p.escalate.map(e => esc(e.product)).join(', ')}</div>` : ''}</td>
        <td>${esc(p.to || '')}</td><td>${p.last_sent ? mkDay(p.last_sent) : ''}</td>
        <td>${p.can_send ? '<span class="chip ok">Yes</span>' : `<span class="chip">${!p.reminders_on ? 'Reminders off' : !p.to ? 'No address' : 'Asked recently'}</span>`}</td>
        <td><button class="btn ghost" data-pv>Preview</button> <button class="btn ghost" data-send ${p.ask.length ? '' : 'disabled'}>Send now</button></td></tr>`).join('') || '<tr><td colspan="6" class="mu">No supplier has sheets due.</td></tr>'}</table>
      <div id="rmPv"></div></div>
    <div class="card scroll" style="margin-top:14px"><h2>Mail to sds@hangr.au</h2>
      <table><tr><th>Received</th><th>From</th><th>Supplier</th><th>Subject</th><th>Sheets</th><th>What happened</th></tr>
      ${w.x.mail.map(m => `<tr><td>${mkWhen(m.received_at)}</td><td>${esc(m.from_email || '')}</td><td>${esc(m.supplier || '')}</td><td>${esc(m.subject || '')}</td><td>${m.attachments}</td><td>${esc(m.outcome || '')}</td></tr>`).join('')
        || '<tr><td colspan="6" class="mu">Nothing yet. sds@hangr.au receives once the hangr.au mail record is added (see the hangr-ops CLAUDE.md).</td></tr>'}</table></div>
    <div class="card scroll" style="margin-top:14px"><h2>Monthly check of supplier SDS pages</h2>
      <p class="note">On the 1st of each month Hangr reads each supplier page set to “Check their SDS page” and brings in any sheet that's new or changed for you to check. Run it now from GitHub: hangr-workers, Actions, SDS supplier check.</p>
      ${w.x.watch.map(s => `<h3>${esc(s.supplier)} <span class="note">${s.last_checked_at ? 'checked ' + mkWhen(s.last_checked_at) : 'not checked yet'}</span></h3>
        <table><tr><th>Sheet</th><th>Product</th><th>Result</th></tr>${(s.findings || []).map(f => `<tr><td><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.title || f.url)}</a></td><td>${esc(f.product || '')}</td>
          <td><span class="chip ${f.status === 'queued' || f.status === 'new' ? 'warn' : f.status === 'same' ? 'ok' : ''}">${esc({ same: 'Same as ours', queued: 'New sheet to check', new: 'Needs a look', ignored: 'Not a safety data sheet', loaded: 'Loaded' }[f.status] || f.status)}</span></td></tr>`).join('') || '<tr><td colspan="3" class="mu">Nothing changed at the last check.</td></tr>'}</table>`).join('') || '<p class="mu">No supplier page is watched.</p>'}
    </div>`;
  $('#rmSave').onclick = async () => {
    try {
      const mode = $('#rmMode').value;
      if (mode === 'live' && !confirm('Switch supplier reminders to Live? Suppliers with sheets due will be emailed from sds@hangr.au, starting next weekday at 9am.')) return;
      await sdsRpc('sds_work_settings_set', { p: { reminders_mode: mode, test_to: $('#rmTo').value.trim(), ack_on: $('#rmAck').checked } });
      sdsReload(el, 'reminders');
    } catch (e) { $('#rmMsg').textContent = e.message; }
  };
  box.querySelectorAll('[data-p]').forEach(r => {
    const sid = r.dataset.p;
    r.querySelector('[data-pv]').onclick = async () => {
      try {
        const out = (await sdsFn({ action: 'reminders_send', supplier_id: sid, preview: true })).results || [];
        $('#rmPv').innerHTML = out.map(o => `<div class="card" style="margin-top:12px"><p class="note">To ${esc(o.to || '')}</p><p><b>${esc(o.subject || '')}</b></p><pre style="white-space:pre-wrap;font:inherit">${esc(o.text || '')}</pre></div>`).join('') || '<p class="mu">Nothing to ask this supplier.</p>';
      } catch (e) { $('#rmPv').textContent = e.message; }
    };
    r.querySelector('[data-send]').onclick = async () => {
      const where = st.reminders_mode === 'live' ? 'the supplier' : st.reminders_mode === 'test' ? `the test address (${st.test_to || 'not set'})` : null;
      if (!where) return alert('Sending is Off. Set it to Test or Live first.');
      if (!confirm(`Send this reminder now to ${where}?`)) return;
      try {
        const r2 = await sdsFn({ action: 'reminders_send', supplier_id: sid });
        alert((r2.results || []).map(o => o.error ? `${o.supplier}: ${o.error}` : o.sent_to ? `Sent to ${o.sent_to}` : `${o.supplier}: ${o.skipped || 'nothing sent'}`).join('\n') || r2.skipped || 'Nothing sent.');
        sdsReload(el, 'reminders');
      } catch (e) { alert(e.message); }
    };
  });
}

/* ── Products ─────────────────────────────────────────────────────────────── */
function sdsProducts(box, w, el) {
  box.innerHTML = `<div class="card" style="margin-bottom:14px"><div class="row"><input id="sdsQ" placeholder="Search products, codes, suppliers" style="flex:1;min-width:240px">
      <select id="sdsSup"><option value="">All suppliers</option>${w.suppliers.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
      <select id="sdsSt"><option value="">Any status</option>${Object.entries(SDS_ST).map(([k, [t]]) => `<option value="${k}">${t}</option>`).join('')}</select>
      <button class="btn ghost" id="sdsNew">Add a product</button></div></div>
    <div class="card scroll"><table id="sdsT"></table></div><div id="sdsP"></div>`;
  const draw = () => {
    const q = $('#sdsQ').value.toLowerCase(), sup = $('#sdsSup').value, st = $('#sdsSt').value;
    const list = w.products.filter(p => (!sup || p.supplier_id === sup) && (!st || p.status === st)
      && (!q || [p.name, p.supplier, p.used_for, ...(p.aliases || [])].join(' ').toLowerCase().includes(q)));
    $('#sdsT').innerHTML = `<tr><th>Product</th><th>Supplier</th><th>Status</th><th>Sheet</th><th>Issued</th><th>Five-year clock</th><th>DG</th><th>Versions</th><th>Businesses</th></tr>
      ${list.map(p => `<tr class="click" data-p="${p.id}"><td>${esc(p.name)}${p.used_for ? `<div class="note">${esc(p.used_for)}</div>` : ''}</td><td>${esc(p.supplier)}</td><td>${sdsChip(p.status)}</td>
        <td>${p.file_path ? `<a href="${sdsPdf(p.file_path)}" target="_blank" rel="noopener">v${esc(p.version || '?')}</a>` : ''}</td><td>${p.issued ? mkDay(p.issued) : ''}</td>
        <td>${p.status === 'withdrawn' ? '' : sdsAgeChip(p.review_from)}</td><td>${p.dangerous_goods ? esc(p.dg_class || '?') : ''}</td><td>${p.versions}</td><td>${p.businesses}</td></tr>`).join('')
      || '<tr><td colspan="9" class="mu">Nothing matches.</td></tr>'}`;
    $('#sdsT').querySelectorAll('[data-p]').forEach(r => r.onclick = () => sdsProduct(r.dataset.p, w, el));
  };
  ['#sdsQ', '#sdsSup', '#sdsSt'].forEach(s => $(s).oninput = draw);
  $('#sdsNew').onclick = () => sdsProductForm(null, w, el);
  draw();
}

function sdsProductForm(p, w, el) {
  const x = p || { aliases: [] };
  $('#sdsP').innerHTML = `<div class="card" style="margin-top:14px"><h2>${p ? esc(p.name) : 'New product'}</h2>
    <div class="row"><label style="flex:2">Name<input id="pfName" value="${esc(x.name || '')}"></label>
      <label style="flex:1">Supplier<select id="pfSup" ${p ? 'disabled' : ''}>${w.suppliers.map(s => `<option value="${s.id}" ${s.id === x.supplier_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label style="flex:1">Category<select id="pfCat">${sdsCats.map(c => `<option ${c === (x.category || '') ? 'selected' : ''} value="${c}">${c || '–'}</option>`).join('')}</select></label></div>
    <div class="row"><label style="flex:1">Used for<input id="pfUse" value="${esc(x.used_for || '')}"></label>
      <label style="flex:1">Other names and codes (comma between)<input id="pfAka" value="${esc((x.aliases || []).join(', '))}"></label></div>
    <label>Hangr notes (never shown to a business)<textarea id="pfNotes" style="min-height:50px">${esc(x.notes || '')}</textarea></label>
    <div class="row"><button class="btn" id="pfSave">Save</button>${p && p.status !== 'withdrawn' ? '<button class="btn ghost" id="pfWd">Withdraw</button>' : ''}<span class="note" id="pfMsg"></span></div></div>`;
  const body = extra => ({ ...(p ? { id: p.id } : {}), name: $('#pfName').value.trim(), supplier_id: $('#pfSup').value, category: $('#pfCat').value || null,
    used_for: $('#pfUse').value.trim() || null, aliases: $('#pfAka').value.split(',').map(s => s.trim()).filter(Boolean), notes: $('#pfNotes').value.trim() || null, ...extra });
  $('#pfSave').onclick = async () => { try { if (!$('#pfName').value.trim()) throw new Error('Name it.'); await sdsRpc('sds_work_product_save', { p: body({}) }); sdsReload(el, 'products'); } catch (e) { $('#pfMsg').textContent = e.message; } };
  $('#pfWd') && ($('#pfWd').onclick = async () => { if (!confirm('Withdraw this product? Businesses keep their rows, but it leaves the library search.')) return;
    try { await sdsRpc('sds_work_product_save', { p: body({ status: 'withdrawn' }) }); sdsReload(el, 'products'); } catch (e) { $('#pfMsg').textContent = e.message; } });
}

async function sdsProduct(id, w, el) {
  const p = w.products.find(x => x.id === id);
  sdsProductForm(p, w, el);
  let d;
  try { d = await sdsRpc('sds_work_product', { p_id: id }); } catch (e) { return mkErr($('#sdsP'), e); }
  const cur = d.current;
  $('#sdsP').insertAdjacentHTML('beforeend', `<div class="card" style="margin-top:14px"><h2>Sheets</h2>
    <div class="scroll"><table><tr><th>Version</th><th>Issued</th><th>Where from</th><th>Status</th><th>Checked by</th><th></th></tr>
      ${d.all_versions.map(v => `<tr><td>${esc(v.version || '')}</td><td>${v.issued ? mkDay(v.issued) : ''}${v.reviewed_confirmed_on ? `<div class="note">supplier confirmed current ${mkDay(v.reviewed_confirmed_on)}</div>` : ''}</td>
        <td>${esc((v.source || '').replace('_', ' '))}</td>
        <td>${v.review_status === 'approved' ? (v.superseded_at ? '<span class="chip">Replaced</span>' : '<span class="chip ok">Current</span>') : v.review_status === 'pending' ? '<span class="chip warn">To check</span>' : '<span class="chip bad">Rejected</span>'}${v.review_note ? `<div class="note">${esc(v.review_note)}</div>` : ''}</td>
        <td>${esc(v.reviewed_by || '')}${v.reviewed_at ? `<div class="note">${mkDay(v.reviewed_at)}</div>` : ''}</td><td><a href="${sdsPdf(v.file_path)}" target="_blank" rel="noopener">Open</a></td></tr>`).join('') || '<tr><td colspan="6" class="mu">No sheet yet.</td></tr>'}</table></div>
    ${cur ? `<div class="row" style="margin-top:10px"><button class="btn ghost" id="pcConf">Supplier confirmed it's still current</button>
      <input type="date" id="pcOn" value="${new Date().toISOString().slice(0, 10)}"><span class="note">Restarts the five-year clock without a new file.</span></div>` : ''}
    <h2 style="margin-top:16px">Load a new sheet</h2>
    <div class="row"><input type="file" id="pnFile" accept="application/pdf"><input type="date" id="pnIss" title="Issue date"><input id="pnVer" placeholder="Version" style="width:90px">
      <button class="btn" id="pnGo">Load to check</button><span class="note" id="pnMsg"></span></div>
    <h2 style="margin-top:16px">Used by</h2>
    ${d.used_by.length ? `<table><tr><th>Business</th><th>On their register as</th><th>Staff told about the current sheet</th></tr>${d.used_by.map(u => `<tr><td>${esc(u.business)}</td><td>${esc(u.chemical)}</td><td>${u.seen_current ? 'Yes' : '<span class="chip warn">Not yet</span>'}</td></tr>`).join('')}</table>` : '<p class="note">No business has it on its register.</p>'}</div>`);
  $('#pcConf') && ($('#pcConf').onclick = async () => { try { await sdsRpc('sds_work_confirm_current', { p_version: cur.id, p_on: $('#pcOn').value }); sdsReload(el, 'products'); } catch (e) { alert(e.message); } });
  $('#pnGo').onclick = async () => {
    const f = $('#pnFile').files[0], m = t => { $('#pnMsg').textContent = t; };
    if (!f) return m('Pick the PDF.');
    const sup = w.suppliers.find(s => s.id === p.supplier_id);
    try { m('Loading…'); await sdsFn({ supplier: sup.slug, product: p.name, issued: $('#pnIss').value || null, version: $('#pnVer').value.trim() || null, file_name: f.name, source: 'supplier_email', b64: await sdsB64(f) }); location.hash = '#/work/sds/check'; }
    catch (e) { m(e.message); }
  };
}

/* ── Suppliers ────────────────────────────────────────────────────────────── */
function sdsSuppliers(box, w, el) {
  box.innerHTML = `<div class="card scroll"><table><tr><th>Supplier</th><th>Products</th><th>Due or missing</th><th>Asks for sheets go to</th><th>SDS page</th><th>Reminders</th><th>Last asked</th></tr>
      ${w.suppliers.map(s => `<tr class="click" data-s="${s.id}"><td>${esc(s.name)}</td><td>${s.products}</td><td>${s.due ? `<span class="chip warn">${s.due}</span>` : ''}</td>
        <td>${esc(s.request_email || '')}${s.contact_name ? `<div class="note">${esc(s.contact_name)}</div>` : ''}</td>
        <td>${s.sds_page_url ? `<a href="${esc(s.sds_page_url)}" target="_blank" rel="noopener">Open</a>` : ''}</td>
        <td>${s.reminders_on ? '<span class="chip ok">On</span>' : 'Off'}</td>
        <td>${s.requests.length ? `${mkDay(s.requests[0].sent_at)} <span class="chip">${esc(s.requests[0].status)}</span>` : ''}</td></tr>`).join('')}</table></div>
    <div class="row" style="margin-top:10px"><button class="btn ghost" id="ssNew">Add a supplier</button></div>
    <p class="note">Reminder emails and the switch that turns them on are on Reminders and mail. “Check their SDS page” suppliers are read on the 1st of each month.</p>
    <div id="ssF"></div>`;
  const form = s => {
    const x = s || { email_domains: [] };
    $('#ssF').innerHTML = `<div class="card" style="margin-top:14px"><h2>${s ? esc(s.name) : 'New supplier'}</h2>
      <div class="row"><label style="flex:1">Name<input id="sfName" value="${esc(x.name || '')}"></label><label style="flex:1">Website<input id="sfWeb" value="${esc(x.website || '')}"></label></div>
      <div class="row"><label style="flex:1">SDS page<input id="sfPage" value="${esc(x.sds_page_url || '')}"></label>
        <label>How we get new sheets<select id="sfWatch">${[['request', 'Ask them'], ['adapter', 'Check their SDS page'], ['none', 'Neither']].map(([k, t]) => `<option value="${k}" ${x.watch === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
      <div class="row"><label style="flex:1">Send requests to<input id="sfMail" value="${esc(x.request_email || '')}"></label><label style="flex:1">Contact<input id="sfWho" value="${esc(x.contact_name || '')}"></label>
        <label style="flex:1">Their email domains (comma between)<input id="sfDom" value="${esc((x.email_domains || []).join(', '))}"></label></div>
      <label><input type="checkbox" id="sfRem" ${x.reminders_on ? 'checked' : ''}> Send this supplier renewal reminders (once reminders are switched on)</label>
      <label>Notes<textarea id="sfNotes" style="min-height:50px">${esc(x.notes || '')}</textarea></label>
      ${s && s.requests.length ? `<p class="note">Asked: ${s.requests.map(r => `${mkDay(r.sent_at)} (round ${r.round || 1}, ${esc(r.status)}${r.note ? ': ' + esc(r.note) : ''})`).join('; ')}</p>` : ''}
      <div class="row"><button class="btn" id="sfSave">Save</button><span class="note" id="sfMsg"></span></div></div>`;
    $('#sfSave').onclick = async () => {
      try {
        if (!$('#sfName').value.trim()) throw new Error('Name it.');
        await sdsRpc('sds_work_supplier_save', { p: { ...(s ? { id: s.id } : {}), name: $('#sfName').value.trim(), website: $('#sfWeb').value.trim() || null,
          sds_page_url: $('#sfPage').value.trim() || null, watch: $('#sfWatch').value, request_email: $('#sfMail').value.trim() || null,
          contact_name: $('#sfWho').value.trim() || null, email_domains: $('#sfDom').value.split(',').map(t => t.trim().toLowerCase()).filter(Boolean),
          reminders_on: $('#sfRem').checked, notes: $('#sfNotes').value.trim() || null } });
        sdsReload(el, 'suppliers');
      } catch (e) { $('#sfMsg').textContent = e.message; }
    };
  };
  box.querySelectorAll('[data-s]').forEach(r => r.onclick = () => form(w.suppliers.find(s => s.id === r.dataset.s)));
  $('#ssNew').onclick = () => form(null);
}

/* ── Renewals ─────────────────────────────────────────────────────────────── */
function sdsDue(box, w) {
  box.innerHTML = `<div class="card scroll"><p class="note">Sheets reach the reminder point four and a half years after issue (or after the supplier last confirmed them current); WorkSafe expects one reviewed within five years. Products with no sheet are listed too.</p>
    <table><tr><th>Supplier</th><th>Product</th><th>Version</th><th>Issued</th><th>Clock from</th><th>Why</th></tr>
    ${w.due.map(d => `<tr><td>${esc(d.supplier)}</td><td>${esc(d.product)}</td><td>${esc(d.version || '')}</td><td>${d.issued ? mkDay(d.issued) : ''}</td><td>${d.review_from ? mkDay(d.review_from) : ''}</td>
      <td><span class="chip ${d.reason === 'due within 6 months' ? 'warn' : 'bad'}">${esc(d.reason)}</span></td></tr>`).join('') || '<tr><td colspan="6" class="mu">Nothing due.</td></tr>'}</table></div>`;
}

/* ── Coverage (Hangr only) ────────────────────────────────────────────────── */
function sdsCoverage(box, w) {
  box.innerHTML = `<div class="card scroll"><p class="note">Which businesses use the library. Only Hangr sees this: a business never sees who else uses a product.</p>
    <table><tr><th>Business</th><th>Linked to the library</th><th>Their own sheets</th><th>Updates not yet passed to staff</th></tr>
    ${w.coverage.map(c => `<tr><td>${esc(c.business)}</td><td>${c.linked}</td><td>${c.unlinked}${(c.unlinked_names || []).length ? `<div class="note">${(c.unlinked_names || []).map(esc).join(', ')}</div>` : ''}</td>
      <td>${c.unseen ? `<span class="chip warn">${c.unseen}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">No business has a chemical register yet.</td></tr>'}</table></div>`;
}
