/* Hangr Ops: Marketing (admin). Offer calendar, automated flows, $200 draw / free order, one-off campaigns,
   queue and results, opt-outs, templates. Every send path ends in sms_sends; the sms-send function only sends
   while Settings > mode is test or live. */

const MK_TABS = [['report', 'Report'], ['offers', 'Offers'], ['flows', 'Automated flows'], ['loyalty', '$200 draw & free order'], ['referrals', 'Referrals'], ['reviews', 'Reviews'], ['replies', 'Replies'], ['campaigns', 'One-off campaigns'], ['test', 'Test texts'], ['programs', 'Yearly & reminders'], ['results', 'Queue & results'], ['checks', 'Discount checks'], ['optouts', 'Opt-outs'], ['templates', 'Templates'], ['settings', 'Sending'], ['email', 'Email campaigns'], ['emailset', 'Email setup']];
// real SMS parts: any emoji or curly quote makes the whole text 70 per part (67 split); ~^{}[]\|€ count double in plain text
const GSM = /^[A-Za-z0-9 \n\r@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà~^{}\[\]\\|€]*$/;
const segs = t => { const n = [...t].length; if (!GSM.test(t)) return n <= 70 ? 1 : Math.ceil(n / 67); const m = n + (t.match(/[~^{}\[\]\\|€]/g) || []).length; return m <= 160 ? 1 : Math.ceil(m / 153); };
let FOOT = ' Reply STOP to opt out.';  // opt-out added to every text
// what the customer actually receives: sample names filled in, the intro ("David from Master Dry Cleaners here.") added the
// same way app.with_intro does, and the opt-out line; every message box counts this, not the bare wording (16 Dec 2026)
const SMS_SAMPLE = { first_name: 'Sarah', store: 'Albert Park', ends: '31 Dec', code: 'ABC123', review_url: 'g.page/r/CdEfGhIjKlMnOpQr/review', ready_date: '2 Dec', month: 'December' };
const smsIntro = t => { const h = (S.sms?.header || '').trim(); if (!h || !t) return t;
  if (t.toLowerCase().includes(h.toLowerCase()) || /david( hudson)? from master dry cleaners/i.test(t)) return t;
  const cap = x => x.charAt(0).toUpperCase() + x.slice(1), m = t.match(/^((?:hi|hey|hello) [^,!.]{1,30}[,!]) ([\s\S]*)$/i);
  return m ? `${m[1]} ${h} ${cap(m[2])}` : `${h} ${cap(t)}`; };
const smsFull = t => smsIntro(String(t || '').trim().replace(/\{(\w+)\}/g, (x, k) => SMS_SAMPLE[k] ?? x)) + FOOT;
const smsInfo = (t, each = true) => { if (!String(t || '').trim()) return ''; const f = smsFull(t), n = segs(f), c = n * (+S.sms?.cost_per_sms || 0);
  return `${[...f].length} characters · ${n} SMS${each ? ' each' : ''}${c ? ` · about ${(c * 100).toFixed(1)}c` : ''}${n > 2 ? ' (long: costs more)' : ''}`; };
const fmtTime = t => { const [h, m] = String(t).split(':').map(Number); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`; };
const statusChip = s => `<span class="chip ${s === 'approved' || s === 'queued' || s === 'confirmed' ? 'ok' : s === 'cancelled' ? 'bad' : ''}">${esc(s)}</span>`;

// a flow run's result in words, not raw data
const runTxt = r => { if (!r) return 'ran'; if (r.skipped) return 'skipped: ' + r.skipped;
  if (r.programs) { const p = Object.entries(r.programs); return p.length ? 'yearly reminders: ' + p.map(([k, v]) => `${k} ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ') : 'yearly reminders: nothing due'; }
  const rest = Object.entries(r).filter(([k]) => !['as_of', 'dry_run'].includes(k)).map(([k, v]) => `${k.replace(/_/g, ' ')} ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  return `${r.dry_run ? 'trial run' : 'checked'}${r.as_of ? ' against orders to ' + fmtD(r.as_of) : ''}${rest.length ? ': ' + rest.join(', ') : ', nothing to send'}`; };

async function marketingView(tab = 'offers', a, b) {
  const { data: set } = await sb.from('sms_settings').select('*').eq('org_id', S.org.id).maybeSingle();
  S.sms = set; if (set) FOOT = ' ' + (set.footer || '');
  const asof = (await sb.from('orgs').select('orders_as_of').eq('id', S.org.id).single()).data?.orders_as_of;
  const stale = !asof || (Date.now() - new Date(asof)) / 864e5 > 10;
  app.innerHTML = `
  <div class="row ph"><h1 class="pt"><small>Marketing</small>${esc((MK_TABS.find(t => t[0] === tab) || MK_TABS[1])[1])}</h1><span class="sp"></span>
    <span class="chip ${set?.mode === 'live' ? 'ok' : set?.mode === 'test' ? 'warn' : 'bad'}">Sending: ${set?.mode === 'live' ? 'LIVE' : set?.mode === 'test' ? 'test number only' : 'OFF'}</span>
    <span class="chip ${stale ? 'bad' : ''}">Orders loaded to ${fmtD(asof)}</span></div>
  ${stale ? '<div class="card alert"><b>Order data is out of date.</b> The automated flows and the monthly draw wait until Customer Orders are uploaded to within the last 10 days, so they never act on old information.</div>' : ''}
  <div id="mk"></div>`;
  const fn = { offers: mkOffers, flows: mkFlows, loyalty: mkLoyalty, referrals: mkReferrals, reviews: mkReviews, replies: vaReplies, campaigns: mkCampaigns, test: mkTest, programs: mkPrograms, results: mkResults, report: mkReport, checks: mkChecks, optouts: mkOptouts, templates: mkTemplates, settings: mkSettings, email: mkEmail, emailset: mkEmailSetup }[tab] || mkOffers;
  await (tab === 'checks' ? mkChecks($('#mk'), a, b) : fn($('#mk')));
}

/* ---------- offer calendar ---------- */
// Six-offer library, rotated: customers sit in six fixed groups and each group gets a different library offer
// each period, moving one along every period (offer_slot in the database). Periods are offer_cycles rows.
const VAR_NAMES = { vip: 'VIP and Regular', casual: 'Casual', lapsed: 'Lapsed (180-365 days)' };
async function mkOffers(el) {
  const [{ data: lib }, { data: cycles }] = await Promise.all([
    sb.from('offer_library').select('*').eq('org_id', S.org.id).order('slot'),
    sb.from('offer_cycles').select('*').eq('org_id', S.org.id).order('starts_on')]);
  const per = cycles || [];
  // which offer each group gets in a period (same rule as app.offer_slot)
  const slotFor = (i, g) => ((i + g) % 6) + 1;
  el.innerHTML = `<div class="card"><h2>How it works</h2>
    <p class="note">Customers are split into six fixed groups. Each period every group gets a different offer from the six below, and each period the groups move on to the next offer, so six offers are always running at once and nobody gets the same offer twice in a row. Within a period, texts go out in six waves on six sending days in a row (the gap is set in Sending), one group and one offer per wave, so the counters see one offer at a time and each wave's response can be read on its own. 10% are held back to measure what each offer won. Customers whose average ticket is under the cut-off get the low-spender offer every period instead. Nothing is queued until you approve a period.</p></div>
  <div class="card"><h2>The six offers</h2>
    ${(lib || []).map(o => `<div class="card" style="margin:10px 0" id="ol-${o.slot}">
      <div class="row"><b>Offer ${o.slot}: </b><input data-name value="${esc(o.name)}" style="flex:1;max-width:420px"><span class="note">${esc(o.note || '')}</span></div>
      <div class="row"><label style="margin:0">Promotes</label><select data-group><option value="">no one service (whole order)</option>${Object.entries(SVC_GROUPS).map(([g, n]) => `<option value="${g}" ${g === o.service_group ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <span class="note">Anyone sent an offer for this service in the last ${S.sms?.service_repeat_days ?? 350} days is skipped.</span></div>
      ${['vip', 'casual', 'lapsed'].map(v => { const b = o.variants?.[v]?.body || ''; return `<label>${VAR_NAMES[v]} <span class="note" data-cnt="${o.slot}-${v}">${smsInfo(b)}</span></label>
        <textarea data-var="${v}" style="min-height:48px">${esc(b)}</textarea>`; }).join('')}
      <details style="margin-top:8px" ${o.variants_b && Object.values(o.variants_b).some(x => x?.body) ? 'open' : ''}><summary><b>A/B test: version B</b> <span class="note">${o.ab_label ? 'testing: ' + esc(o.ab_label) : 'optional: leave blank for no test'}</span></summary>
        <p class="note">Write version B to change one thing only (e.g. *** emphasis, a $ amount instead of a %, no intro). Half of this offer's customers get A and half get B, picked at random, with the 10% hold-back as usual. Leave a tier blank and everyone in that tier gets A.</p>
        <label>What B tests</label><input data-ablabel value="${esc(o.ab_label || '')}" placeholder="e.g. *** emphasis" style="width:260px">
        ${['vip', 'casual', 'lapsed'].map(v => { const b = o.variants_b?.[v]?.body || ''; return `<label>${VAR_NAMES[v]}, version B <span class="note" data-cnt="${o.slot}-b${v}">${smsInfo(b)}</span></label>
          <textarea data-varb="${v}" style="min-height:44px" placeholder="blank = no test for this tier">${esc(b)}</textarea>`; }).join('')}
      </details>
      <div class="row"><button class="btn ghost" data-save="${o.slot}">Save offer ${o.slot}</button><span id="os-${o.slot}" class="note"></span></div>
    </div>`).join('')}
    <p class="note">Placeholders: {first_name}, {store}, {ends} (the end of the period). The intro and opt-out line are added automatically. Changes apply to periods not yet approved.</p></div>
  <div class="card" id="abRes"></div>
  <div class="card" id="ol-low"><h2>Low spenders <small>average ticket under $${S.sms?.low_spender_cutoff ?? 30}; every period, instead of the rotation</small></h2>
    <label>Message <span class="note" data-cnt="low-x">${smsInfo(S.sms?.low_spender_body)}</span></label>
    <textarea data-var="x" id="lowBody" style="min-height:48px">${esc(S.sms?.low_spender_body || '')}</textarea>
    <div class="row"><label style="margin:0">Cut-off $</label><input id="lowCut" type="number" value="${S.sms?.low_spender_cutoff ?? 30}" style="width:80px"><button class="btn ghost" id="lowSave">Save</button><span id="os-low" class="note"></span></div></div>
  <div class="card"><h2>Periods</h2><div class="scroll"><table>
    <tr><th>Period</th><th>Status</th>${[0, 1, 2, 3, 4, 5].map(g => `<th>Group ${g + 1}</th>`).join('')}<th></th></tr>
    ${per.map((c, i) => `<tr><td>${fmtD(c.starts_on)} – ${fmtD(c.ends_on)}</td><td>${statusChip(c.status)}</td>
      ${[0, 1, 2, 3, 4, 5].map(g => `<td class="mu">${g === 0 ? '' : ''}${slotFor(i, g)}</td>`).join('')}
      <td style="text-align:left">${c.status === 'draft' ? `<button class="btn ghost" style="padding:2px 8px" data-prev="${c.id}">Preview</button> <button class="btn" style="padding:2px 8px" data-appr="${c.id}">Approve and queue</button>` : ''}
        ${c.status === 'queued' ? `<button class="btn ghost" style="padding:2px 8px" data-cancel="${c.campaign_id}">Cancel unsent</button>` : ''}</td></tr>
      <tr><td colspan="9" id="op-${c.id}" class="note" style="text-align:left;white-space:normal"></td></tr>`).join('')}
  </table></div><p class="note">The group columns show which offer number each group gets that period.</p></div>`;
  el.querySelectorAll('textarea[data-var]').forEach(t => t.oninput = () => { const id = t.closest('.card').id.slice(3); const n = el.querySelector(`[data-cnt="${id}-${t.dataset.var}"]`); n.textContent = smsInfo(t.value); });
  el.querySelectorAll('textarea[data-varb]').forEach(t => t.oninput = () => { const id = t.closest('.card').id.slice(3); const n = el.querySelector(`[data-cnt="${id}-b${t.dataset.varb}"]`); n.textContent = smsInfo(t.value); });
  el.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const card = $('#ol-' + b.dataset.save), v = {};
    card.querySelectorAll('textarea[data-var]').forEach(t => v[t.dataset.var] = { body: t.value.trim() });
    const vb = {}; card.querySelectorAll('textarea[data-varb]').forEach(t => { if (t.value.trim()) vb[t.dataset.varb] = { body: t.value.trim() }; });
    const hasB = Object.keys(vb).length > 0, label = card.querySelector('[data-ablabel]').value.trim();
    if (hasB && !label) { $('#os-' + b.dataset.save).innerHTML = '<span class="err">Say what version B tests, so the results make sense.</span>'; return; }
    const { error } = await sb.from('offer_library').update({ name: card.querySelector('[data-name]').value.trim(), variants: v, variants_b: hasB ? vb : null, ab_label: hasB ? label : null, service_group: card.querySelector('[data-group]').value || null, updated_at: new Date().toISOString() }).eq('org_id', S.org.id).eq('slot', +b.dataset.save);
    $('#os-' + b.dataset.save).innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : 'Saved.';
  });
  abResults($('#abRes'));
  $('#lowSave').onclick = async () => {
    const { error } = await sb.from('sms_settings').update({ low_spender_body: $('#lowBody').value.trim(), low_spender_cutoff: +$('#lowCut').value || 30 }).eq('org_id', S.org.id);
    $('#os-low').innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : 'Saved.';
  };
  el.querySelectorAll('[data-prev]').forEach(b => b.onclick = async () => {
    const id = b.dataset.prev; $('#op-' + id).textContent = 'Working it out…';
    const { data, error } = await sb.rpc('offer_preview', { p_cycle: id });
    $('#op-' + id).innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : `${num(data.total)} customers: ${Object.entries(data.by_offer || {}).map(([k, v]) => `${esc(k)} ${num(v)}`).join(' · ')} · low spenders ${num(data.low_spenders)}. Waves: ${Object.entries(data.by_wave || {}).map(([k, v]) => `${k}: ${num(v)}`).join(' · ')}. About ${money(data.est_cost)} after the ${data.held_back_pct}% hold-back.`;
  });
  el.querySelectorAll('[data-appr]').forEach(b => b.onclick = async () => {
    const id = b.dataset.appr;
    if (!confirm('Approve this period and queue every wave with the six offers as they stand? Messages only leave while Sending is on.')) return;
    $('#op-' + id).textContent = 'Queuing…';
    const { data, error } = await sb.rpc('offer_approve', { p_cycle: id });
    if (error) { $('#op-' + id).innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
    alert(`Queued ${data.queued} messages (${data.skipped_cap} skipped: already had 2 marketing texts that month).`); marketingView('offers');
  });
  el.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => { if (!confirm('Cancel every message in this period that hasn\'t gone yet?')) return; const { data } = await sb.rpc('campaign_cancel', { p_campaign: b.dataset.cancel }); alert(`${data} messages cancelled.`); marketingView('offers'); });
}

/* ---------- flows ---------- */
async function mkFlows(el) {
  const [{ data: flows }, { data: runs }] = await Promise.all([
    sb.from('campaigns').select('*').eq('org_id', S.org.id).eq('kind', 'flow').order('name'),
    sb.from('flow_runs').select('*').eq('org_id', S.org.id).order('ran_at', { ascending: false }).limit(5)]);
  const names = { onboarding: 'New customers (second visit)', lapsing: 'Lapsing nudge', lost: 'Lost customer (90 days)', winback: 'Win-back (180 days, 2+ visits)', uncollected: 'Uncollected work', review: 'Google review ask' };
  el.innerHTML = `<div class="card"><h2>Automated flows <small>checked every morning at 8:30, sent from 10am</small></h2>
    <p class="note">Marketing flows respect the cap of 2 marketing texts per customer per month and pause for 14 days either side of an offer-cycle text. Account customers never get marketing.</p>
    <div class="scroll"><table><tr><th>Flow</th><th>What it does</th><th>Message</th><th>On</th></tr>
    ${(flows || []).map(f => `<tr><td><b>${names[f.name] || f.name}</b></td><td style="white-space:normal;text-align:left;max-width:420px">${esc(f.notes || '')}</td><td>${esc(f.template_key)}</td>
      <td><input type="checkbox" data-flow="${f.id}" ${f.status === 'approved' ? 'checked' : ''}></td></tr>`).join('')}</table></div>
    <div class="row" style="margin-top:10px"><button class="btn ghost" id="fPrev">How many would go today?</button><button class="btn ghost" id="fRun">Run now</button><span id="fMsg" class="note"></span></div>
    <h2 style="margin-top:14px">Last runs</h2>${(runs || []).map(r => `<div class="note">${new Date(r.ran_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}: ${esc(runTxt(r.result))}</div>`).join('') || '<p class="note">Not run yet.</p>'}</div>`;
  el.querySelectorAll('[data-flow]').forEach(c => c.onchange = async () => {
    const { error } = await sb.from('campaigns').update({ status: c.checked ? 'approved' : 'draft', approved_by: c.checked ? S.user.id : null, approved_at: c.checked ? new Date().toISOString() : null }).eq('id', c.dataset.flow);
    if (error) alert(error.message);
  });
  $('#fPrev').onclick = async () => { const { data, error } = await sb.rpc('preview_flows', { p_org: S.org.id }); $('#fMsg').textContent = error ? error.message : flowTxt(data); };
  $('#fRun').onclick = async () => { if (!confirm('Queue today\'s messages for every flow that is switched on?')) return; const { data, error } = await sb.rpc('run_flows_admin', { p_org: S.org.id }); $('#fMsg').textContent = error ? error.message : flowTxt(data); };
}
const flowTxt = d => d.skipped ? d.skipped : Object.entries(d).filter(([k]) => !['as_of', 'dry_run', 'note'].includes(k)).map(([k, v]) => `${k}: ${v}`).join(' · ') + ` (orders to ${fmtD(d.as_of)})`;

/* ---------- loyalty ---------- */
async function mkLoyalty(el) {
  const [{ data: picks }, { data: past }] = await Promise.all([
    sb.from('loyalty_picks').select('*, customers(full_name, mobile, lifetime_spend)').eq('org_id', S.org.id).order('month', { ascending: false }).order('kind').limit(60),
    sb.from('loyalty_past_winners').select('*').eq('org_id', S.org.id).order('month', { ascending: false })]);
  const pastUn = (past || []).filter(w => !w.customer_id).length;
  const sn = id => S.stores.find(s => s.id === id)?.name || '';
  const months = [...new Set((picks || []).map(p => p.month))];
  el.innerHTML = `<div class="card"><h2>$200 monthly draw and top-10% free order <small>one of each per store, South Kingsville excluded</small></h2>
    <p class="note">Draw: retail customers with 2+ orders on different days at that store in the month. Free order: the store's top 10% by lifetime spend who ordered that month (staff ring them; the discount goes on in the POS). Picks appear automatically once the month's orders are loaded. Redraw if the winner isn't suitable; Confirm queues their text.</p>
    <div class="row"><button class="btn ghost" id="lPrep">Prepare last month now</button><span id="lMsg" class="note"></span></div>
    ${months.map(m => `<h2 style="margin-top:14px">${new Date(m + 'T00:00:00').toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}</h2><div class="scroll"><table>
      <tr><th>Store</th><th>Prize</th><th>Winner</th><th>Mobile</th><th>Lifetime</th><th>Eligible</th><th>Status</th><th></th></tr>
      ${picks.filter(p => p.month === m).map(p => `<tr><td>${esc(sn(p.store_id))}</td><td>${p.kind === 'draw' ? '$200 credit' : 'Free order'}</td>
        <td>${p.customer_id ? (isAdmin() ? `<a target="_blank" rel="noopener" href="#/customer/${p.customer_id}">${esc(p.customers?.full_name || '')}</a>` : esc(p.customers?.full_name || '')) : '<span class="mu">nobody eligible</span>'}</td><td>${esc(p.customers?.mobile || '')}</td><td>${money(p.customers?.lifetime_spend)}</td><td>${num(p.eligible)}</td><td>${statusChip(p.status)}</td>
        <td>${p.status === 'pending' && p.customer_id ? `<button class="btn ghost" style="padding:2px 8px" data-redraw="${p.id}">Redraw</button> <button class="btn" style="padding:2px 8px" data-conf="${p.id}">Confirm</button>` : ''}
          ${p.status === 'confirmed' ? `<label style="display:inline;margin:0"><input type="checkbox" data-ct="${p.id}" ${p.contacted_at ? 'checked' : ''}> contacted</label> <label style="display:inline;margin:0"><input type="checkbox" data-cr="${p.id}" ${p.credit_applied_at ? 'checked' : ''}> ${p.kind === 'draw' ? 'credit applied' : 'discount given'}</label>` : ''}</td></tr>`).join('')}
    </table></div>`).join('') || '<p class="note" style="margin-top:12px">No picks yet.</p>'}</div>
    <div class="card"><h2>Earlier winners <small>${num(past?.length || 0)} on the list${pastUn ? `, ${num(pastUn)} not matched to a customer` : ''}</small></h2>
    <p class="note">Anyone who won either prize in the 12 months before a draw month can't be picked again. Winners confirmed here count automatically. Winners from before Hangr Ops (Apr 2025 to Oct 2026) were loaded on 3 Dec 2026.</p>
    <div class="row" style="display:none"><!-- one-off upload, hidden since 3 Dec 2026; remove display:none to reload the list --><button class="btn ghost" id="pwTpl">Download blank sheet</button><input type="file" id="pwFile" accept=".xlsx,.xls,.csv"><span id="pwMsg" class="note"></span></div>
    ${past?.length ? `<div class="scroll" style="margin-top:10px"><table><tr><th>Month</th><th>Store</th><th>Prize</th><th>Name</th><th>Mobile</th><th>Matched</th></tr>
      ${past.map(w => `<tr><td>${new Date(w.month + 'T00:00:00').toLocaleDateString('en-AU', { month: 'short', year: 'numeric' })}</td><td>${esc(sn(w.store_id))}</td><td>${w.kind === 'draw' ? '$200 credit' : 'Free order'}</td><td>${esc(w.name || '')}</td><td>${esc(w.mobile || '')}</td><td>${w.customer_id ? 'yes' : '<span class="chip bad">no</span>'}</td></tr>`).join('')}</table></div>` : ''}</div>`;
  $('#pwTpl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['Month,Store,Prize,Name,Mobile\nMar 2026,Seddon,$200,Jane Smith,0400 000 000\n'], { type: 'text/csv' })); a.download = 'earlier-winners.csv'; a.click(); };
  $('#pwFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return; $('#pwMsg').textContent = 'Reading…';
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false, dateNF: 'mmm yyyy' });
      const key = (r, k) => { const m = Object.keys(r).find(x => x.trim().toLowerCase().startsWith(k)); return m ? String(r[m]).trim() : ''; };
      const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
      const toMonth = s => { const t = String(s).trim().toLowerCase(); let m, y;
        let x = t.match(/([a-z]{3})[a-z]*[\s\-\/]*'?(\d{2,4})/); if (x && MON.includes(x[1])) { m = MON.indexOf(x[1]) + 1; y = +x[2]; }
        else if ((x = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) { m = +x[2]; y = +x[3]; }
        else if ((x = t.match(/^(\d{1,2})[\/\-](\d{2,4})$/))) { m = +x[1]; y = +x[2]; }
        else if ((x = t.match(/^(\d{4})-(\d{1,2})/))) { y = +x[1]; m = +x[2]; }
        if (!m || m > 12 || !y) return null; if (y < 100) y += 2000; return `${y}-${String(m).padStart(2, '0')}-01`; };
      const out = [], bad = [];
      rows.forEach((r, i) => { const m = toMonth(key(r, 'month')), name = key(r, 'name'), mob = key(r, 'mobile'); if (!name && !mob) return;
        if (!m) bad.push(i + 2); else out.push({ month: m, store: key(r, 'store'), prize: key(r, 'prize'), name, mobile: mob }); });
      if (bad.length) { $('#pwMsg').innerHTML = `<span class="err">Can't read the month on row ${bad.join(', ')}. Use e.g. "Mar 2026".</span>`; return; }
      if (!out.length) { $('#pwMsg').innerHTML = '<span class="err">No winners found in that file.</span>'; return; }
      if (!confirm(`Load ${out.length} earlier winners? This replaces any list loaded before.`)) return;
      const { data, error } = await sb.rpc('loyalty_past_winners_load', { p_org: S.org.id, p_rows: out });
      if (error) { $('#pwMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
      alert(`Loaded ${data.loaded}: ${data.matched} matched to a customer.` + (data.unmatched.length ? `\n\nNot matched (check the mobile): ${data.unmatched.map(u => u.name || u.mobile).join(', ')}` : '') + (data.redrawn.length ? `\n\nRedrawn because the winner had already won: ${data.redrawn.map(x => `${x.store} ${x.kind === 'draw' ? '$200' : 'free order'}`).join(', ')}` : ''));
      mkLoyalty(el);
    } catch (err) { $('#pwMsg').innerHTML = `<span class="err">${esc(err.message)}</span>`; }
  };
  $('#lPrep').onclick = async () => { const { data, error } = await sb.rpc('loyalty_prepare', { p_org: S.org.id, p_month: null }); if (error) $('#lMsg').textContent = error.message; else if (data.waiting) $('#lMsg').textContent = data.waiting; else mkLoyalty(el); };
  el.querySelectorAll('[data-redraw]').forEach(b => b.onclick = async () => { const { error } = await sb.rpc('loyalty_redraw', { p_pick: b.dataset.redraw }); if (error) alert(error.message); mkLoyalty(el); });
  el.querySelectorAll('[data-conf]').forEach(b => b.onclick = async () => { if (!confirm('Confirm this winner and queue their text?')) return; const { error } = await sb.rpc('loyalty_confirm', { p_pick: b.dataset.conf }); if (error) alert(error.message); mkLoyalty(el); });
  el.querySelectorAll('[data-ct],[data-cr]').forEach(c => c.onchange = async () => {
    const col = c.dataset.ct ? 'contacted_at' : 'credit_applied_at'; const id = c.dataset.ct || c.dataset.cr;
    await sb.from('loyalty_picks').update({ [col]: c.checked ? new Date().toISOString() : null }).eq('id', id);
  });
}

/* ---------- one-off campaigns ---------- */
async function mkCampaigns(el) {
  const { data: camps } = await sb.from('campaigns').select('*').eq('org_id', S.org.id).in('kind', ['custom', 'announcement']).order('created_at', { ascending: false }).limit(20);
  const { data: cnts } = (camps || []).length ? await sb.rpc('campaign_counts', { p_org: S.org.id, p_ids: camps.map(c => c.id) }) : { data: [] };
  const CN = Object.fromEntries((cnts || []).map(x => [x.campaign_id, x]));
  // who it goes to, in words: before approval the list waiting; after, what has gone
  const reach = c => { const x = CN[c.id]; if (!x) return '<span class="mu">nobody</span>';
    const cost = x.recipients * (x.parts || 1) * (+S.sms?.cost_per_sms || 0);
    const head = `<b>${num(x.recipients)}</b> customers${cost ? `<div class="mu" style="font-size:12px">${x.parts} SMS each · about ${money(cost, 2)}</div>` : ''}`;
    if (c.status === 'draft') return head;
    const bits = [x.sent && `${num(x.sent)} sent`, x.waiting && `${num(x.waiting)} waiting`, x.failed && `${num(x.failed)} not delivered`, x.held && `${num(x.held)} held back`].filter(Boolean);
    return head + (bits.length ? `<div class="mu" style="font-size:12px">${bits.join(' · ')}</div>` : ''); };
  const retail = S.stores.filter(s => s.channel === 'retail' && s.active);
  let editing = null;
  el.innerHTML = `<div class="card" id="cForm"><h2 id="cHead">Build a one-off campaign</h2>
    <p class="note" id="cEditNote" style="display:none"></p>
    <div class="row"><label style="margin:0;color:var(--ink)"><input type="radio" name="cType" value="offer" checked> <b>Marketing</b>: an offer or promotion (10% held back to measure, counts towards the 2-a-month limit)</label></div>
    <div class="row"><label style="margin:0;color:var(--ink)"><input type="radio" name="cType" value="announcement"> <b>Customer announcement</b>: news for customers, e.g. Christmas hours, a price change, a new service (goes to everyone selected, nobody held back, doesn't count as marketing; opt-outs are still never texted)</label></div>
    <label>Name</label><input id="cName" style="width:100%" placeholder="e.g. Christmas opening hours">
    <label>Message <span class="note" id="cCnt"></span></label><textarea id="cBody" placeholder="Hi {first_name}, …  {store} is the customer's store. The opt-out line is added automatically."></textarea>
    <div class="row" style="margin-top:6px">
      <div><label>Stores</label>${retail.map(s => `<label style="display:inline-block;margin-right:8px;color:var(--ink)"><input type="checkbox" class="cSt" value="${s.id}"> ${esc(s.name)}</label>`).join('')}</div></div>
    <div class="row"><div><label>Tiers</label>${['VIP', 'Regular', 'Casual', 'Lapsed'].map(t => `<label style="display:inline-block;margin-right:8px;color:var(--ink)"><input type="checkbox" class="cTi" value="${t}"> ${t}</label>`).join('')}</div>
      <div><label>Surnames</label>${['A-F', 'G-L', 'M-R', 'S-Z'].map(t => `<label style="display:inline-block;margin-right:8px;color:var(--ink)"><input type="checkbox" class="cQu" value="${t}"> ${t}</label>`).join('')}</div>
      <div><label>Last order within (days)</label><input id="cMax" type="number" value="365" style="width:90px"></div>
      <div><label>Average ticket under $</label><input id="cAvgMax" type="number" placeholder="any" style="width:90px"></div>
      <div><label>Average ticket $ or more</label><input id="cAvgMin" type="number" placeholder="any" style="width:90px"></div>
      <div><label>Wedding gowns</label><select id="cWed"><option value="">everyone</option><option value="exclude">leave out WeddingDay customers</option><option value="only">only WeddingDay customers</option></select></div>
      <div><label>At most</label><input id="cLim" type="number" placeholder="no limit" style="width:100px"></div></div>
    <div class="row" style="margin-top:6px">${[['cUse', 'Has used any of'], ['cNever', 'Has never used'], ['cOnly', 'Uses only']].map(([k, l]) => `<div><label>${l}</label><select id="${k}" multiple size="4" style="min-width:190px">${Object.entries(SVC_GROUPS).map(([g, n]) => `<option value="${g}">${n}</option>`).join('')}</select></div>`).join('')}
      <div><label>Service history to look at (days)</label><input id="cSvcDays" type="number" value="365" style="width:90px">
        <label>This campaign promotes</label><select id="cTag"><option value="">no one service</option>${Object.entries(SVC_GROUPS).map(([g, n]) => `<option value="${g}">${n}</option>`).join('')}</select></div></div>
    <p class="note">Service boxes: hold Ctrl to pick more than one. Any service filter leaves out customers with no service history in that window. "Promotes" tags every text with that service, and skips anyone offered it in the last ${S.sms?.service_repeat_days ?? 350} days.</p>
    <div class="row" style="margin-top:8px"><div><label>Send on</label><input id="cDate" type="date" min="${new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })}"></div>
      <div><label>at</label><input id="cTime" type="time" step="900" min="${(S.sms?.quiet_start || '09:00').slice(0, 5)}" max="${(S.sms?.quiet_end || '19:00').slice(0, 5)}"></div>
      <p class="note" style="align-self:flex-end;margin:0 0 6px">Blank date = the day you approve it. Blank time = 10am, or straight away if 10am has passed. Texts only go between ${(S.sms?.quiet_start || '09:00').slice(0, 5)} and ${(S.sms?.quiet_end || '19:00').slice(0, 5)}, Melbourne time. Nothing goes until you approve it.</p></div>
    <div id="cMix"></div>
    <div class="row" style="margin-top:10px"><button class="btn ghost" id="cPrev">Preview</button><input id="cTestMob" value="${esc(S.sms?.test_mobile || '')}" placeholder="04xx xxx xxx" style="width:140px" title="Mobile for the test text"><button class="btn ghost" id="cTest">Send a test</button><button class="btn" id="cMake">Create for approval</button><button class="btn ghost" id="cStop" style="display:none">Stop editing</button><span id="cMsg" class="note"></span></div>
    <div id="cPv"></div>
    <p class="note">Blank boxes mean everyone. Average ticket is the customer's spend per order over the last 12 months (lifetime if they haven't ordered this year). Account customers, opt-outs, do-not-contact and anyone already at 2 marketing texts this month are left out. 10% are held back to measure results.</p></div>
  <div class="card"><h2>Campaigns</h2><div class="scroll"><table><tr><th>Created</th><th>Name</th><th>Message</th><th>Sending to</th><th>Status</th><th></th></tr>
    ${(camps || []).map(c => `<tr><td>${new Date(c.created_at).toLocaleDateString('en-AU')}</td><td>${esc(c.name)}${c.kind === 'announcement' ? ' <span class="chip">announcement</span>' : ''}${c.starts_on || c.send_time ? `<div class="mu" style="font-size:12px">goes out ${c.starts_on ? fmtD(c.starts_on) : 'on approval day'}${c.send_time ? ' at ' + fmtTime(c.send_time) : ''}${c.program_id ? ' · yearly' : ''}</div>` : ''}</td><td style="white-space:normal;text-align:left;max-width:380px">${esc(c.body || '')}<div class="mu" style="font-size:12px">${smsInfo(c.body)}</div></td><td>${reach(c)}</td><td>${statusChip(c.status)}</td>
      <td>${c.status === 'draft' ? `<button class="btn ghost" style="padding:2px 8px" data-ed="${c.id}">Edit</button> <button class="btn ghost" style="padding:2px 8px" data-test="${c.id}">Test</button> <button class="btn" style="padding:2px 8px" data-ok="${c.id}">Approve and send</button> ` : ''}${['draft', 'approved'].includes(c.status) ? `<button class="btn ghost" style="padding:2px 8px" data-x="${c.id}">Cancel</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="mu">None yet</td></tr>'}</table></div></div>`;
  const isAnn = () => el.querySelector('input[name="cType"]:checked').value === 'announcement';
  const filt = () => ({ ...(isAnn() ? { announcement: true } : {}), stores: [...el.querySelectorAll('.cSt:checked')].map(x => x.value), tiers: [...el.querySelectorAll('.cTi:checked')].map(x => x.value), quadrants: [...el.querySelectorAll('.cQu:checked')].map(x => x.value), max_days: +$('#cMax').value || 365, ...($('#cLim').value ? { limit: +$('#cLim').value } : {}), ...($('#cAvgMax').value ? { max_avg_ticket: +$('#cAvgMax').value } : {}), ...($('#cAvgMin').value ? { min_avg_ticket: +$('#cAvgMin').value } : {}), ...($('#cWed').value ? { wedding: $('#cWed').value } : {}), ...svcFilt() });
  const pick = id => [...$('#' + id).selectedOptions].map(o => o.value);
  const svcFilt = () => { const o = {}, u = pick('cUse'), nv = pick('cNever'), on = pick('cOnly');
    if (u.length) o.uses = u; if (nv.length) o.never_uses = nv; if (on.length) o.only_uses = on;
    if (u.length || nv.length || on.length) o.service_days = +$('#cSvcDays').value || 365;
    if ($('#cTag').value) o.service_tag = $('#cTag').value; return o; };
  serviceMixCard($('#cMix'));
  $('#cBody').oninput = () => { $('#cCnt').textContent = smsInfo($('#cBody').value); };
  $('#cPrev').onclick = async () => {
    if (!$('#cBody').value.trim()) { $('#cMsg').textContent = 'Type a message first.'; return; }
    $('#cPv').innerHTML = '<p class="note">Working out who gets it…</p>';
    const { data, error } = await sb.rpc('campaign_preview', { p_org: S.org.id, p_filters: filt(), p_body: $('#cBody').value });
    if (error) { $('#cPv').innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
    $('#cPv').innerHTML = `<div class="card alert" style="margin-top:10px"><b>Preview</b>
      <p style="margin:6px 0"><b>${num(data.recipients)}</b> customers${data.held_back ? ` (${num(data.held_back)} of them held back to measure results)` : ''} · ${data.segments} SMS each · about <b>${money(data.est_cost, 2)}</b></p>
      <div style="white-space:pre-wrap;background:var(--paper);border-radius:14px;padding:10px 14px;max-width:380px;font-size:14px">${esc(data.sample)}</div>
      <p class="note" style="margin:6px 0 0">Shown for a customer called Sarah at Albert Park. This is what lands on their phone.</p></div>`;
    $('#cPv').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  $('#cMake').onclick = async () => {
    if (!$('#cName').value.trim() || !$('#cBody').value.trim()) { $('#cMsg').textContent = 'Give it a name and a message.'; return; }
    const tm = $('#cTime').value, ws = (S.sms?.quiet_start || '09:00').slice(0, 5), we = (S.sms?.quiet_end || '19:00').slice(0, 5);
    if (tm && (tm < ws || tm >= we)) { $('#cMsg').textContent = `Texts can only go between ${fmtTime(ws)} and ${fmtTime(we)}. Pick a time in that window.`; return; }
    $('#cMsg').textContent = editing ? 'Saving and rebuilding the recipient list…' : 'Creating…';
    const { data, error } = editing
      ? await sb.rpc('campaign_update', { p_campaign: editing, p_name: $('#cName').value.trim(), p_filters: filt(), p_body: $('#cBody').value.trim() })
      : await sb.rpc('campaign_create', { p_org: S.org.id, p_name: $('#cName').value.trim(), p_filters: filt(), p_body: $('#cBody').value.trim() });
    if (error) { $('#cMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
    const id = editing || data;
    const cur = (camps || []).find(x => x.id === id);
    if ($('#cDate').value || $('#cTime').value || cur?.starts_on || cur?.send_time) {
      const { error: e2 } = await sb.rpc('campaign_schedule', { p_campaign: id, p_date: $('#cDate').value || null, p_time: $('#cTime').value || null });
      if (e2) { $('#cMsg').innerHTML = `<span class="err">Saved, but the send time wasn't: ${esc(e2.message)}. Edit it to fix the time.</span>`; return; }
      if (!editing) await sb.rpc('campaign_update', { p_campaign: id, p_name: $('#cName').value.trim(), p_filters: filt(), p_body: $('#cBody').value.trim() });
    }
    mkCampaigns(el);
  };
  // load a draft back into the form; saving rebuilds its recipient list (drafts only)
  const setChecks = (cls, vals) => el.querySelectorAll('.' + cls).forEach(x => { x.checked = (vals || []).includes(x.value); });
  const setMulti = (id, vals) => [...$('#' + id).options].forEach(o => { o.selected = (vals || []).includes(o.value); });
  el.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => {
    const c = (camps || []).find(x => x.id === b.dataset.ed); if (!c) return;
    const f = c.segment || {};
    editing = c.id;
    el.querySelector(`input[name="cType"][value="${c.kind === 'announcement' ? 'announcement' : 'offer'}"]`).checked = true;
    $('#cName').value = c.name || ''; $('#cBody').value = c.body || ''; $('#cBody').oninput();
    setChecks('cSt', f.stores); setChecks('cTi', f.tiers); setChecks('cQu', f.quadrants);
    $('#cMax').value = f.max_days ?? 365; $('#cLim').value = f.limit ?? '';
    $('#cAvgMax').value = f.max_avg_ticket ?? ''; $('#cAvgMin').value = f.min_avg_ticket ?? ''; $('#cWed').value = f.wedding || '';
    setMulti('cUse', f.uses); setMulti('cNever', f.never_uses); setMulti('cOnly', f.only_uses);
    $('#cSvcDays').value = f.service_days ?? 365; $('#cTag').value = f.service_tag || '';
    $('#cDate').value = c.starts_on || ''; $('#cTime').value = (c.send_time || '').slice(0, 5);
    $('#cHead').textContent = 'Edit draft campaign';
    $('#cEditNote').style.display = ''; $('#cEditNote').textContent = `Editing “${c.name}”. Save changes rebuilds who gets it from the boxes below. Nothing is sent until you approve it.`;
    $('#cMake').textContent = 'Save changes'; $('#cStop').style.display = ''; $('#cMsg').textContent = '';
    $('#cForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#cStop').onclick = () => mkCampaigns(el);
  // test text: goes now, to one mobile, with sample customer details and the intro and opt-out lines, never to customers
  const sendTest = async (body, mobile) => {
    const { data, error } = await sb.rpc('send_test_sms', { p_org: S.org.id, p_mobile: mobile, p_body: body });
    return error ? `<span class="err">${esc(error.message)}</span>` : `Test sent to ${esc(data?.to || mobile)}. It should arrive within a minute.`;
  };
  $('#cTest').onclick = async () => {
    if (!$('#cBody').value.trim()) { $('#cMsg').textContent = 'Type a message first.'; return; }
    if (!$('#cTestMob').value.trim()) { $('#cMsg').textContent = 'Put a mobile number in the box next to Send a test.'; return; }
    $('#cMsg').innerHTML = await sendTest($('#cBody').value.trim(), $('#cTestMob').value.trim());
  };
  el.querySelectorAll('[data-test]').forEach(b => b.onclick = async () => {
    const c = (camps || []).find(x => x.id === b.dataset.test); if (!c) return;
    const mob = prompt('Send a test of this campaign to which mobile?', $('#cTestMob').value || S.sms?.test_mobile || ''); if (!mob) return;
    alert((await sendTest(c.body, mob)).replace(/<[^>]+>/g, ''));
  });
  el.querySelectorAll('[data-ok]').forEach(b => b.onclick = async () => { const c = (camps || []).find(x => x.id === b.dataset.ok); const when = c?.starts_on || c?.send_time ? `${c.starts_on ? fmtD(c.starts_on) : 'today'} at ${c.send_time ? fmtTime(c.send_time) : '10am'}` : 'at the next 10am send slot (straight away if 10am has passed today)';
    if (!confirm(`Approve and queue this campaign? It goes ${when.startsWith('at') ? '' : 'on '}${when}, while Sending is on.`)) return; const { data, error } = await sb.rpc('campaign_approve', { p_campaign: b.dataset.ok }); alert(error ? error.message : `${data} messages queued.`); mkCampaigns(el); });
  el.querySelectorAll('[data-x]').forEach(b => b.onclick = async () => { if (!confirm('Cancel this campaign\'s unsent messages?')) return; await sb.rpc('campaign_cancel', { p_campaign: b.dataset.x }); mkCampaigns(el); });
}

/* ---------- queue and results ---------- */
async function mkResults(el) {
  const from = addDays(iso(new Date()), -180);
  const [{ data: res }, { data: q }, { data: recent }] = await Promise.all([
    sb.rpc('sms_results', { p_org: S.org.id, p_from: from }),
    sb.from('sms_sends').select('category,status,scheduled_for').eq('org_id', S.org.id).in('status', ['queued', 'pending']).limit(20000),
    sb.from('sms_sends').select('created_at,sent_at,category,template_key,mobile,status,error,customer_id').eq('org_id', S.org.id).not('status', 'in', '(pending,queued)').order('created_at', { ascending: false }).limit(40)]);
  const qb = {}; (q || []).forEach(r => { const d = r.status === 'pending' ? 'awaiting approval' : r.scheduled_for ? new Date(r.scheduled_for).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : 'next slot'; const k = `${d}|${r.category}`; qb[k] = (qb[k] || 0) + 1; });
  const rr = (res || []).map(r => { const a = r.sent ? r.sent_sales / r.sent : 0, h = r.held ? r.held_sales / r.held : 0, inc = r.held >= 20 ? (a - h) * r.sent : null;
    return { ...r, perSent: a, perHeld: h, inc, roi: inc != null && r.cost > 0 ? inc / r.cost : null }; });
  const tot = rr.reduce((t, r) => ({ sent: t.sent + r.sent, sales: t.sales + +r.sent_sales, cost: t.cost + +r.cost, red: t.red + +r.sent_redeemed, inc: t.inc + (r.inc || 0), disc: t.disc + +r.discount_given }), { sent: 0, sales: 0, cost: 0, red: 0, inc: 0, disc: 0 });
  const pc = (x, n) => n ? (x / n * 100).toFixed(1) + '%' : '–';
  el.innerHTML = `<div class="card"><h2>Did it work? <small>last 180 days · each text against the customers held back from it</small></h2>
    <div class="grid g4" style="margin-bottom:10px">
      <div class="tile"><div class="l">Texts sent</div><div class="v">${num(tot.sent)}</div><div class="d">${money(tot.cost, 2)} in SMS</div></div>
      <div class="tile"><div class="l">Sales that followed</div><div class="v">${money(tot.sales)}</div><div class="d">orders inside each text's window</div></div>
      <div class="tile"><div class="l">Extra sales the texts caused</div><div class="v">${money(tot.inc)}</div><div class="d">above what the held-back group spent</div></div>
      <div class="tile"><div class="l">Offer discounts redeemed</div><div class="v">${num(tot.red)}</div><div class="d">${money(tot.disc, 2)} given away</div></div></div>
    <div class="scroll"><table>
    <tr><th>Message</th><th>Sent</th><th>Ordered</th><th>Redeemed offer</th><th>Held back</th><th>Held back ordered</th><th>Sales per text</th><th>Sales per held back</th><th>Extra sales</th><th>SMS cost</th><th>Discount given</th><th>Return per $1 of SMS</th></tr>
    ${rr.map(r => `<tr><td>${esc(r.template_key || r.category)}<div class="mu" style="font-size:12px">from ${fmtD(String(r.first_at).slice(0, 10))}</div></td><td>${num(r.sent)}</td><td>${pc(r.sent_ordered, r.sent)}</td><td>${pc(r.sent_redeemed, r.sent)}</td>
      <td>${num(r.held)}</td><td>${pc(r.held_ordered, r.held)}</td><td>${money(r.perSent, 2)}</td><td>${r.held ? money(r.perHeld, 2) : '–'}</td>
      <td>${r.inc == null ? '<span class="mu">too few held back</span>' : `<span class="${r.inc >= 0 ? 'up' : 'dn'}">${money(r.inc)}</span>`}</td><td>${money(r.cost, 2)}</td><td>${money(r.discount_given, 2)}</td>
      <td>${r.roi == null ? '–' : `<b>${money(r.roi, 2)}</b>`}</td></tr>`).join('') || '<tr><td colspan="12" class="mu">Nothing sent yet</td></tr>'}
  </table></div><p class="note"><b>How it's worked out.</b> Each text is credited with the customer's orders inside its window (14 days for offers, 21 for win-backs, 28 for welcomes, 7 for collection reminders), or until their next text, so no sale is counted twice. "Redeemed offer" means a discount set up as Marketing in Admin › Discounts was used on one of those orders. "Extra sales" is sales per text minus sales per held-back customer, times texts sent: the honest number, because the held-back customers show what would have happened anyway. It needs 20+ held back before it's shown. Sales include GST; take off discounts given and the cost of the work for margin.</p></div>
  <div class="card" id="discUse"></div>
  <div class="card"><h2>Waiting to go</h2><div class="scroll"><table><tr><th>When</th><th>Type</th><th>Messages</th></tr>
    ${Object.entries(qb).map(([k, v]) => { const [d, c] = k.split('|'); return `<tr><td>${esc(d)}</td><td>${esc(c)}</td><td>${num(v)}</td></tr>`; }).join('') || '<tr><td colspan="3" class="mu">Queue is empty</td></tr>'}</table></div></div>
  <div class="card"><h2>Latest activity</h2><div class="scroll"><table><tr><th>When</th><th>Type</th><th>Mobile</th><th>Status</th><th>Note</th></tr>
    ${(recent || []).map(r => `<tr><td>${new Date(r.sent_at || r.created_at).toLocaleString('en-AU')}</td><td>${esc(r.template_key || r.category)}</td><td>${r.customer_id ? `<a target="_blank" rel="noopener" href="#/customer/${r.customer_id}">${esc(r.mobile)}</a>` : esc(r.mobile)}</td><td>${statusChip(r.status)}</td><td class="mu">${esc(r.error || '')}</td></tr>`).join('')}</table></div></div>`;
  discountUseCard($('#discUse'));
}
async function discountUseCard(el) {
  const to = iso(new Date()), from = addDays(to, -91);
  const { data: d } = await sb.rpc('discount_report', { p_org: S.org.id, p_from: from, p_to: to });
  if (!d || !d.by_discount.length) { el.innerHTML = '<h2>Discounts used</h2><p class="note">Upload the weekly Coupons and Discounts report to see which offers were redeemed, by whom and where.</p>'; return; }
  const purpose = Object.fromEntries(PURPOSES);
  const stores = [...new Set(d.by_store.map(x => x.store))], names = d.by_discount.map(x => x.name);
  const cellFor = (st, n) => { const x = d.by_store.find(y => y.store === st && y.name === n); return x ? `${num(x.orders)} · ${money(x.discount)}` : '<span class="mu">–</span>'; };
  el.innerHTML = `<h2>Discounts used <small>last 13 weeks loaded · orders paid</small></h2><div class="scroll"><table>
    <tr><th>POS discount</th><th>For</th><th>Orders</th><th>Customers</th><th>Off</th><th>Order value</th><th>Avg off</th><th>Customers texted in the 30 days before</th></tr>
    ${d.by_discount.map(x => `<tr><td><b>${esc(x.name)}</b></td><td>${esc(purpose[x.purpose] || x.purpose)}</td><td>${num(x.orders)}</td><td>${num(x.customers)}${x.unmatched ? ` <span class="mu">(${num(x.unmatched)} orders not matched yet)</span>` : ''}</td>
      <td>${money(x.discount, 2)}</td><td>${money(x.sales, 2)}</td><td>${x.orders ? money(x.discount / x.orders, 2) : '–'}</td><td>${x.customers ? `${num(x.texted_customers)} (${(x.texted_customers / x.customers * 100).toFixed(0)}%)` : '–'}</td></tr>`).join('')}
  </table></div>
  <h3 style="margin-top:12px">By store <small>orders · $ off</small></h3><div class="scroll"><table><tr><th>POS discount</th>${stores.map(s => `<th>${esc(s)}</th>`).join('')}</tr>
    ${names.map(n => `<tr><td>${esc(n)}</td>${stores.map(st => `<td>${cellFor(st, n)}</td>`).join('')}</tr>`).join('')}</table></div>
  <p class="note">Orders are matched to customers through the Sales Incoming by service and order upload; older orders match as Huward's backfill lands. Set what each discount is for in Admin › Discounts.</p>`;
}

/* ---------- opt-outs ---------- */
async function mkOptouts(el) {
  const [{ data: sup }, { data: dnc }] = await Promise.all([
    sb.from('sms_suppression').select('*').eq('org_id', S.org.id).order('opted_out_at', { ascending: false }),
    sb.from('do_not_contact').select('*, customers(full_name)').eq('org_id', S.org.id).order('logged_at', { ascending: false })]);
  el.innerHTML = `<div class="grid g2"><div class="card"><h2>Opted out of SMS <small>never texted again, any message</small></h2>
    <div class="row"><input id="oMob" placeholder="Mobile, e.g. 0412 345 678"><button class="btn" id="oAdd">Add</button></div>
    <p class="note">Replies of STOP to the sending number are added automatically once the reply number is connected.</p>
    <table><tr><th>Mobile</th><th>When</th><th>Why</th><th></th></tr>${(sup || []).map(s => `<tr><td>${esc(s.mobile)}</td><td>${fmtD(s.opted_out_at.slice(0, 10))}</td><td class="mu">${esc(s.reason || '')}</td><td><button class="btn ghost" style="padding:2px 8px" data-um="${esc(s.mobile)}">Remove</button></td></tr>`).join('')}</table></div>
    <div class="card"><h2>Do not contact <small>no marketing; service messages still go</small></h2>
    <p class="note">Add someone from their customer page.</p>
    <table><tr><th>Customer</th><th>Why</th><th></th></tr>${(dnc || []).map(d => `<tr><td><a target="_blank" rel="noopener" href="#/customer/${d.customer_id}">${esc(d.customers?.full_name || '')}</a></td><td class="mu">${esc(d.reason || '')}</td><td><button class="btn ghost" style="padding:2px 8px" data-ud="${d.customer_id}">Remove</button></td></tr>`).join('')}</table></div></div>`;
  $('#oAdd').onclick = async () => {
    const d = $('#oMob').value.replace(/\D/g, ''); const m = d.startsWith('614') && d.length === 11 ? '+' + d : d.startsWith('04') && d.length === 10 ? '+61' + d.slice(1) : null;
    if (!m) { alert('That doesn\'t look like an Australian mobile.'); return; }
    await sb.from('sms_suppression').upsert({ org_id: S.org.id, mobile: m, reason: 'Added by ' + S.user.email, source: 'admin' }); mkOptouts(el);
  };
  el.querySelectorAll('[data-um]').forEach(b => b.onclick = async () => { if (!confirm('Remove from the opt-out list? Only do this if the customer asked to receive texts again.')) return; await sb.from('sms_suppression').delete().eq('org_id', S.org.id).eq('mobile', b.dataset.um); mkOptouts(el); });
  el.querySelectorAll('[data-ud]').forEach(b => b.onclick = async () => { await sb.from('do_not_contact').delete().eq('org_id', S.org.id).eq('customer_id', b.dataset.ud); mkOptouts(el); });
}

/* ---------- templates ---------- */
async function mkTemplates(el) {
  const { data: t } = await sb.from('sms_templates').select('*').eq('org_id', S.org.id).order('category').order('key');
  el.innerHTML = `<div class="card"><h2>Message templates <small>used by the flows, draw and referrals</small></h2>
    <p class="note">Placeholders: {first_name}, {store}, plus {month} (draw), {code} (referral), {review_url} (review), {ready_date} (uncollected). The opt-out line is added automatically.</p>
    ${(t || []).map(x => `<div style="margin:12px 0"><label><b style="color:var(--ink)">${esc(x.name || x.key)}</b> · ${esc(x.category)} · <span data-tc="${esc(x.key)}">${smsInfo(x.body)}</span></label>
      <textarea data-tk="${esc(x.key)}" style="min-height:${Math.min(220, 40 + x.body.length / 2)}px">${esc(x.body)}</textarea>
      <div class="row"><button class="btn ghost" style="padding:3px 10px" data-ts="${esc(x.key)}">Save</button><span class="note" data-tm="${esc(x.key)}"></span></div></div>`).join('')}</div>`;
  el.querySelectorAll('textarea[data-tk]').forEach(a => a.oninput = () => { el.querySelector(`[data-tc="${a.dataset.tk}"]`).textContent = smsInfo(a.value); });
  el.querySelectorAll('[data-ts]').forEach(b => b.onclick = async () => {
    const body = el.querySelector(`textarea[data-tk="${b.dataset.ts}"]`).value;
    const { error } = await sb.from('sms_templates').update({ body, updated_at: new Date().toISOString() }).eq('org_id', S.org.id).eq('key', b.dataset.ts);
    el.querySelector(`[data-tm="${b.dataset.ts}"]`).innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : 'Saved.';
  });
}

/* ---------- sending settings ---------- */
async function mkSettings(el) {
  const s = S.sms || {};
  const credits = s.provider === 'mobilemessage'
    ? `<p class="note" style="margin-top:0">Texts go through Mobile Message${s.provider_balance != null ? `: <b>${Number(s.provider_balance).toLocaleString('en-AU')} credits left</b> (one credit per SMS part${s.provider_balance_at ? `, checked ${new Date(s.provider_balance_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''})` : ''}. Sending stops when credits run out; texts wait in the queue until more are bought.</p>`
    : `<p class="note" style="margin-top:0">Texts go through Twilio.</p>`;
  el.innerHTML = `<div class="card"><h2>Sending</h2>${credits}
    <label>Mode</label><select id="sMode"><option value="off">Off: nothing leaves</option><option value="test">Test: only to the test number</option><option value="live">Live: send to customers</option></select>
    <label>Test number</label><input id="sTest" value="${esc(s.test_mobile || '')}">
    <label>Sender shown on the phone</label><input id="sSender" value="${esc(s.sender_id || '')}"> <span class="note">A name like MasterDC can't receive replies, so STOP replies can't come back. Leave blank to send from ${esc(s.from_number || 'the number')} instead, which can.</span>
    <div class="row"><div><label>Send from</label><input id="sStart" value="${esc((s.quiet_start || '09:00').slice(0, 5))}" style="width:80px"></div><div><label>until</label><input id="sEnd" value="${esc((s.quiet_end || '19:00').slice(0, 5))}" style="width:80px"></div>
      <div><label>Marketing texts per customer per month</label><input id="sCap" type="number" value="${s.marketing_cap_per_month ?? 2}" style="width:80px"></div><div><label>Held back to measure (%)</label><input id="sCtl" type="number" value="${s.control_pct ?? 10}" style="width:80px"></div>
      <div><label>Referral credit each way ($)</label><input id="sRef" type="number" value="${s.referral_credit ?? 75}" style="width:80px"></div>
      <div><label>Days before the same service can be offered again</label><input id="sRep" type="number" value="${s.service_repeat_days ?? 350}" style="width:80px"></div>
      <div><label>Intro after the greeting (every text)</label><input id="sHead" value="${esc(s.header || '')}" style="width:300px" placeholder="David from Master Dry Cleaners here."></div>
      <div><label>Opt-out line</label><input id="sFoot" value="${esc(s.footer || '')}" style="width:220px"></div>
      <div><label>Marketing starts at drop-off number</label><input id="sVis" type="number" min="1" max="10" value="${s.marketing_min_visits ?? 3}" style="width:70px"></div>
      <div><label>…for customers who first came in within (days, 0 = everyone)</label><input id="sNew" type="number" min="0" value="${s.marketing_new_days ?? 120}" style="width:80px"></div>
      <div><label>Days between the six offer waves (0 = all at once)</label><input id="sWave" type="number" min="0" max="14" value="${s.offer_wave_days ?? 1}" style="width:80px"></div></div>
    <p class="note">Never on Sundays. ${money(s.cost_per_sms, 3)} per SMS part.</p>
    <div class="row"><button class="btn" id="sSave">Save</button><span id="sMsg" class="note"></span></div></div>`;
  $('#sMode').value = s.mode || 'off';
  $('#sSave').onclick = async () => {
    const mode = $('#sMode').value;
    if (mode === 'live' && s.mode !== 'live' && !confirm('Turn on live sending? Everything queued and due will start going to customers within 5 minutes (sending hours only).')) return;
    const { error } = await sb.from('sms_settings').update({ mode, test_mobile: $('#sTest').value.trim() || null, sender_id: $('#sSender').value.trim(), quiet_start: $('#sStart').value, quiet_end: $('#sEnd').value, marketing_cap_per_month: +$('#sCap').value, control_pct: +$('#sCtl').value, referral_credit: +$('#sRef').value || 0, service_repeat_days: +$('#sRep').value || 350, offer_wave_days: Math.max(0, Math.min(14, +$('#sWave').value || 0)), header: $('#sHead').value.trim(), marketing_min_visits: Math.max(1, +$('#sVis').value || 3), marketing_new_days: Math.max(0, +$('#sNew').value || 0), footer: $('#sFoot').value.trim() || 'Reply STOP to opt out.', updated_at: new Date().toISOString() }).eq('org_id', S.org.id);
    $('#sMsg').innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : 'Saved.'; if (!error) marketingView('settings');
  };
}

/* ---------- customer page extras: texts, referral code, do-not-contact ---------- */
async function customerMarketingCard(c) {
  if (!S.sms) S.sms = (await sb.from('sms_settings').select('*').eq('org_id', S.org.id).maybeSingle()).data;
  const credit = +(S.sms?.referral_credit ?? 75);
  const [{ data: texts }, { data: dnc }, { data: code }] = await Promise.all([
    sb.from('sms_sends').select('created_at,sent_at,template_key,category,status,body').eq('customer_id', c.id).order('created_at', { ascending: false }).limit(20),
    sb.from('do_not_contact').select('reason').eq('customer_id', c.id).maybeSingle(),
    sb.rpc('referral_code', { p_customer: c.id })]);
  return `<div class="card"><h2>Marketing</h2>
    <p>Referral code <b>${esc(code || '')}</b> · ${dnc ? `<span class="dn">Do not contact</span> (${esc(dnc.reason || '')}) <button class="btn ghost" style="padding:2px 8px" id="dncOff">Remove</button>` : `<button class="btn ghost" style="padding:2px 8px" id="dncOn">Do not contact</button>`}</p>
    <div class="scroll"><table><tr><th>When</th><th>Message</th><th>Status</th></tr>
    ${(texts || []).map(t => `<tr><td>${new Date(t.sent_at || t.created_at).toLocaleDateString('en-AU')}</td><td style="white-space:normal;text-align:left">${esc(t.body)}</td><td>${statusChip(t.status)}</td></tr>`).join('') || '<tr><td colspan="3" class="mu">No texts yet</td></tr>'}</table></div>
    <h2 style="margin-top:12px">Log a referral they made</h2>
    <div class="row"><input id="rName" placeholder="Friend's name"><input id="rMob" placeholder="Friend's mobile"><input id="rVal" type="number" placeholder="First order $" style="width:120px"><button class="btn ghost" id="rLog">Log (${money(credit)} each)</button><span id="rMsg" class="note"></span></div></div>`;
}
function wireCustomerMarketing(c) {
  const on = $('#dncOn'), off = $('#dncOff');
  if (on) on.onclick = async () => { const reason = prompt('Why? (e.g. asked not to be marketed to)'); if (reason == null) return; await sb.from('do_not_contact').insert({ org_id: S.org.id, customer_id: c.id, reason, logged_by: S.user.email }); customerView(c.id); };
  if (off) off.onclick = async () => { await sb.from('do_not_contact').delete().eq('org_id', S.org.id).eq('customer_id', c.id); customerView(c.id); };
  const r = $('#rLog'); if (r) r.onclick = async () => {
    const { data: code } = await sb.rpc('referral_code', { p_customer: c.id });
    const { error } = await sb.from('referrals').insert({ org_id: S.org.id, referrer_customer_id: c.id, code, referee_name: $('#rName').value.trim() || null, referee_mobile: $('#rMob').value.trim() || null, first_order_value: +$('#rVal').value || null, first_order_date: iso(new Date()), first_order_store: S.stores.find(s => s.id === c.store_id)?.name || null,
      referrer_credit: +(S.sms?.referral_credit ?? 75), referee_credit: +(S.sms?.referral_credit ?? 75), logged_by: S.user.id });
    $('#rMsg').innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : `Logged. Apply ${money(S.sms?.referral_credit ?? 75)} credit to both in the POS.`;
  };
}

/* ---------- service mix: who uses what (from Sales Incoming by service and order) ---------- */
async function serviceMixCard(el) {
  const { data, error } = await sb.rpc('service_mix', { p_org: S.org.id, p_days: 365 });
  if (error) { el.innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
  if (!data?.from) { el.innerHTML = '<p class="note">No service history yet. Upload Sales Incoming by service and order to build it.</p>'; return; }
  const st = [...new Set(data.rows.map(r => r.store_id))], sn = id => (S.stores.find(s => s.id === id)?.name || '').replace(/^Master Dry Cleaners\s*-\s*/i, '');
  const cell = (g, id) => { const rs = data.rows.filter(r => r.grp === g && (!id || r.store_id === id)); const u = rs.reduce((a, r) => a + r.used, 0), n = rs.reduce((a, r) => a + r.not_used, 0);
    return `<td>${num(u)} <span class="mu">/ ${num(n)}</span></td>`; };
  el.innerHTML = `<div class="card" style="margin:10px 0"><h2>Service mix <small>${num(data.profiles)} retail customers with orders ${fmtD(data.from)} to ${fmtD(data.to)}</small></h2><div class="scroll"><table>
    <tr><th>Service</th><th>All stores</th>${st.map(id => `<th>${esc(sn(id))}</th>`).join('')}</tr>
    ${Object.entries(SVC_GROUPS).map(([g, n]) => `<tr><td>${n}</td>${cell(g)}${st.map(id => cell(g, id)).join('')}</tr>`).join('')}
  </table></div><p class="note">Used / <span class="mu">never used</span>, counting only customers who appear in the service history. It means more as the history grows.</p></div>`;
}

/* ---------- discount checks: every discounted order against the rules for that discount ---------- */
const POS_RECEIPT = 'https://master.pos.mydrycleaning.com.au/api/v1.0/order/receipt/';
const FLAG_TXT = { full: '100% off', over_pct: 'bigger % than allowed', over_amount: 'more $ off than allowed', wrong_pct: 'not the set %',
  under_min: 'order under the minimum', recent_customer: 'customer ordered too recently', customer_unknown: 'customer not matched yet', added_later: 'added after drop-off' };
// report categories: each tile on Discount checks opens its own page (#/marketing/checks/<cat>/<weeks>) in a new window
const CK_CATS = { all: ['All flagged orders', null, 'every order with at least one flag'], full: ['100% off', ['full'], 'whole order free'],
  added_later: ['Added after drop-off', ['added_later'], 'discount bigger at payment than when the order came in'],
  over_limit: ['Over the limit', ['over_pct', 'over_amount', 'wrong_pct'], 'more % or $ than that discount allows'],
  sms_misuse: ['SMS offer misused', ['under_min', 'recent_customer'], 'under the minimum, or the customer ordered too recently'] };
const ckIn = (f, cat) => !CK_CATS[cat]?.[1] || f.flags.some(x => CK_CATS[cat][1].includes(x));
const ckChips = f => f.flags.map(x => `<span class="chip ${['full', 'added_later'].includes(x) ? 'bad' : x === 'customer_unknown' ? '' : 'warn'}">${FLAG_TXT[x] || x}</span>`).join(' ');
const ckWhy = (x, d) => ({ full: 'The whole order was free.', over_pct: `${d.pct}% off; this discount allows up to ${d.max_pct}%.`,
  over_amount: `${money(d.discount, 2)} off; this discount allows up to ${money(d.max_amount, 2)}.`, wrong_pct: `${d.pct}% off; this discount is set at ${d.expected_pct}%.`,
  under_min: `Order was ${money(d.full_price, 2)} before the discount; the minimum is ${money(d.min_order, 2)}.`,
  recent_customer: `Customer's previous order was ${fmtD(d.prev_order)}, inside the ${d.min_gap_days} days this offer needs.`,
  customer_unknown: "Customer isn't matched to the POS customer list yet, so the gap since their last order can't be checked.",
  added_later: `Discount when the order came in: ${money(d.intake_discount || 0, 2)}. At payment: ${money(d.discount, 2)}.` })[x] || x;
const ckRange = weeks => { const to = iso(new Date()); return { from: addDays(to, -7 * weeks), to }; };
const ckWeeksSel = (id, weeks) => `<select id="${id}">${[1, 4, 13, 26, 52].map(w => `<option ${w === weeks ? 'selected' : ''} value="${w}">${w} week${w > 1 ? 's' : ''}</option>`).join('')}</select>`;
const ckOutTxt = { checking: 'Checking', ok: 'OK, allowed', misuse: 'Misuse' };
// the review box (what you found) used on every page; saves on change
const ckReviewCell = (f, i) => `<td style="min-width:230px"><select class="noprint" data-rv="${i}"><option value="">Not checked</option>${Object.entries(ckOutTxt).map(([v, n]) => `<option value="${v}" ${v === f.outcome ? 'selected' : ''}>${n}</option>`).join('')}</select>
  <input class="noprint" data-rn="${i}" placeholder="note, e.g. what the trail showed" value="${esc(f.note || '')}" style="width:100%;margin-top:4px">
  <span class="printonly">${f.outcome ? ckOutTxt[f.outcome] : 'Not checked'}${f.note ? ': ' + esc(f.note) : ''}</span>
  ${f.reviewed_by ? `<div class="mu" style="font-size:11px">${esc(f.reviewed_by)} · ${new Date(f.reviewed_at).toLocaleDateString('en-AU')}</div>` : ''}</td>`;
function ckWireReviews(el, rows, receiptOf = f => f.receipt) {
  const save = async i => { const f = rows[i], outcome = el.querySelector(`[data-rv="${i}"]`).value, note = el.querySelector(`[data-rn="${i}"]`).value.trim();
    const q = outcome ? sb.from('discount_reviews').upsert({ org_id: S.org.id, receipt: receiptOf(f), discount_name: f.discount_name, outcome, note: note || null, reviewed_by: S.user.id, reviewed_email: S.user.email, reviewed_at: new Date().toISOString() })
      : sb.from('discount_reviews').delete().eq('receipt', receiptOf(f)).eq('discount_name', f.discount_name);
    const { error } = await q; if (error) alert(error.message); else { f.outcome = outcome || null; f.note = note; } };
  el.querySelectorAll('[data-rv]').forEach(x => x.onchange = () => save(+x.dataset.rv));
  el.querySelectorAll('[data-rn]').forEach(x => x.onchange = () => { const sel = el.querySelector(`[data-rv="${x.dataset.rn}"]`); if (!sel.value) sel.value = 'checking'; save(+x.dataset.rn); });
}

// printing: a clean A4 landscape report in its own window (the screen layout cuts wide tables off)
const CK_PRINT_HEAD = ['Date', 'Store', 'Order', 'Discount', 'Off', 'Full price', '%', 'Staff', 'In / collected by', 'Customer', 'Last order', 'Why flagged', 'What you found'];
const ckPrintRows = list => list.map(f => [fmtD(f.date), esc(f.store), esc(f.order_no || ''), esc(f.discount_name), money(f.discount, 2), money(f.full_price, 2), (f.pct ?? '–') + '%',
  esc(f.employee || ''), esc([f.taken_by, f.collected_by].filter(Boolean).join(' / ')), esc(f.customer || 'not matched'), f.prev_order ? fmtD(f.prev_order) : '–',
  esc(f.flags.map(x => FLAG_TXT[x] || x).join('; ')), esc((f.outcome ? ckOutTxt[f.outcome] : 'Not checked') + (f.note ? ': ' + f.note : ''))]);
function ckPrintDoc(title, meta, sections) {
  const w = window.open('', '_blank'); if (!w) { alert('Allow pop-ups for ops.hangr.au to print this report.'); return; }
  const sec = s => `${s.h ? `<h2>${esc(s.h)}</h2>` : ''}${s.tiles ? `<div class="tiles">${s.tiles.map(([l, v]) => `<div><span>${esc(l)}</span><b>${v}</b></div>`).join('')}</div>` : ''}${s.head ? `<table><thead><tr>${s.head.map((h, i) => `<th${s.num?.includes(i) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${s.rows.map(r => `<tr>${r.map((c, i) => `<td class="${s.num?.includes(i) ? 'n' : ''}${s.nw?.includes(i) ? ' nw' : ''}">${c ?? ''}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${s.head.length}">None</td></tr>`}</tbody></table>` : ''}${s.text || ''}`;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page{size:A4 landscape;margin:10mm} body{font:9.5px/1.35 Arial,Helvetica,sans-serif;color:#16202E;margin:0}
    h1{font-size:16px;margin:0 0 2px} .meta{color:#4B4E58;margin-bottom:8px} h2{font-size:12px;margin:14px 0 4px;border-bottom:1.5px solid #B0894F;padding-bottom:2px}
    table{width:100%;border-collapse:collapse} th{text-align:left;background:#F4F0E7;font-weight:600;padding:3px 4px;border-bottom:1px solid #999}
    td{padding:3px 4px;border-bottom:1px solid #ddd;vertical-align:top;overflow-wrap:anywhere} .n{text-align:right;white-space:nowrap} .nw{white-space:nowrap}
    thead{display:table-header-group} tr{page-break-inside:avoid} p{margin:4px 0}
    .tiles{display:flex;flex-wrap:wrap;gap:22px;margin:4px 0 8px} .tiles span{display:block;color:#4B4E58} .tiles b{font-size:14px}
  </style></head><body><h1>${esc(title)}</h1><div class="meta">${meta.filter(Boolean).map(esc).join(' · ')}</div>${sections.map(sec).join('')}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 400);
}
const ckOrderLink = (receipt, label) => `<a href="#/marketing/checks/order/${encodeURIComponent(receipt)}" target="_blank" rel="noopener" title="Open this order's details">${esc(label || 'open')}</a>`;

async function mkChecks(el, a, b) {
  if (a === 'order' && b) return ckOrder(el, decodeURIComponent(b));
  if (a && CK_CATS[a]) return ckCategory(el, a, +String(b || '').split('?')[0] || 4);
  return ckMain(el, +a || 4);
}

async function ckMain(el, weeks = 4) {
  const { from, to } = ckRange(weeks);
  const [{ data: d, error }, { data: ag }] = await Promise.all([sb.rpc('discount_checks', { p_org: S.org.id, p_from: from, p_to: to }),
    sb.from('discount_agencies').select('customer_id, rate_pct, note, customers(full_name)').eq('org_id', S.org.id)]);
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  if (!d?.periods?.length) { el.innerHTML = '<div class="card"><h2>Discount checks</h2><p class="note">Upload the weekly Coupons and Discounts report to start the checks.</p></div>'; return; }
  const flagged = d.flagged, serious = flagged.filter(f => f.flags.some(x => ['full', 'added_later', 'over_amount', 'over_pct', 'wrong_pct'].includes(x)));
  const n = cat => flagged.filter(f => ckIn(f, cat)).length;
  const tile = (cat, red) => `<a class="tile" style="display:block;color:inherit;text-decoration:none" href="#/marketing/checks/${cat}/${weeks}" target="_blank" rel="noopener" title="Open the list in a new window">
    <div class="l">${CK_CATS[cat][0]} ›</div><div class="v ${red && n(cat) ? 'dn' : ''}">${num(n(cat))}</div><div class="d">${CK_CATS[cat][2]}</div></a>`;
  const norm = Object.fromEntries(d.store_norms.map(s => [s.store, s.counter_avg_pct]));
  el.innerHTML = `<div class="card"><h2>Discount checks <small>discounted orders paid in the last ${ckWeeksSel('ckW', weeks)} of loaded weeks</small>
      <button class="btn ghost noprint" style="float:right" id="ckPr">Print</button></h2>
    <div class="grid g4" style="margin-bottom:10px">${tile('full', 1)}${tile('added_later', 1)}${tile('over_limit')}${tile('sms_misuse')}</div>
    <p class="note">Click a box to open that list in a new window, where you can search it, open each order and print it. Rules per discount are set in Admin › Discounts. "Added after drop-off" compares the discount when the order was taken (Sales Incoming by service and order) with the discount at payment (Coupons and Discounts); it can only see orders collected in a later week than they came in. Agency customers on a commission discount are left out (list at the bottom). Payment type (cash or card) isn't in these reports, so cash isn't shown.</p></div>

  <div class="card"><h2>By staff member <small>whose name is on the order</small></h2><div class="scroll"><table>
    <tr><th>Staff</th><th>Store</th><th>Orders taken</th><th>Discounted</th><th>$ off</th><th>Counter discounts</th><th>Avg counter %</th><th>Store avg %</th><th>Flagged</th><th>Still to check</th><th>Confirmed misuse</th><th>100% off</th><th>Added later</th></tr>
    ${d.by_employee.map(e => { const hi = e.counter_avg_pct != null && norm[e.store] != null && e.counter_avg_pct > norm[e.store] * 1.5;
      const lk = (v, cat) => v ? `<a href="#/marketing/checks/${cat}/${weeks}?staff=${encodeURIComponent(e.employee || '')}" target="_blank" rel="noopener">${num(v)}</a>` : num(v);
      return `<tr><td><b>${esc(e.employee || '?')}</b></td><td>${esc(e.store)}</td><td>${e.orders_taken ? num(e.orders_taken) : '<span class="mu">–</span>'}</td><td>${num(e.discounted)}${e.orders_taken ? ` <span class="mu">(${(e.discounted / e.orders_taken * 100).toFixed(0)}%)</span>` : ''}</td>
      <td>${money(e.discount, 2)}</td><td>${num(e.counter_orders)} · ${money(e.counter_discount, 2)}</td><td class="${hi ? 'dn' : ''}">${e.counter_avg_pct == null ? '–' : e.counter_avg_pct + '%'}</td><td class="mu">${norm[e.store] == null ? '–' : norm[e.store] + '%'}</td>
      <td class="${e.flagged ? 'dn' : ''}">${lk(e.flagged, 'all')}</td><td>${num(e.to_check)}</td><td class="${e.misuse ? 'dn' : ''}"><b>${num(e.misuse)}</b>${e.misuse ? ` · ${money(e.misuse_amount, 2)}` : ''}</td><td class="${e.full_off ? 'dn' : ''}">${lk(e.full_off, 'full')}</td><td class="${e.added_later ? 'dn' : ''}">${lk(e.added_later, 'added_later')}</td></tr>`; }).join('')}
  </table></div><p class="note">Red average: this person's counter discounts are 50% bigger than their store's average. "Orders taken" fills in from the Sales Incoming by service and order uploads. Click a count to see those orders.</p></div>

  <div class="card"><h2>Flagged orders <small>${num(flagged.length)} · ${num(serious.length)} serious · <a href="#/marketing/checks/all/${weeks}" target="_blank" rel="noopener">open in a new window to search and print</a></small></h2>
    <div class="row noprint"><label style="margin:0"><input type="checkbox" id="ckSer"> Hide "customer not matched yet"</label>
      <label style="margin:0 0 0 14px"><input type="checkbox" id="ckOk" checked> Hide orders checked and OK</label></div>
    <div class="scroll"><table id="ckT"><tr><th>Order date</th><th>Store</th><th>Order</th><th>Discount</th><th>Off</th><th>Full price</th><th>%</th><th>Staff</th><th>Customer</th><th>Last order before</th><th>Why</th><th>What you found</th></tr>
    ${flagged.map((f, i) => `<tr data-only-unknown="${f.flags.length === 1 && f.flags[0] === 'customer_unknown' ? 1 : 0}" data-ok="${f.outcome === 'ok' ? 1 : 0}"><td>${fmtD(f.date)}</td><td>${esc(f.store)}</td>
      <td>${ckOrderLink(f.receipt, f.order_no)} <a class="mu noprint" href="${POS_RECEIPT}${esc(f.receipt)}" target="_blank" rel="noopener" title="Open in My Clean POS">POS</a></td><td>${esc(f.discount_name)}</td>
      <td>${money(f.discount, 2)}</td><td>${money(f.full_price, 2)}</td><td>${f.pct ?? '–'}%</td><td>${esc(f.employee || '')}</td>
      <td>${f.customer_id ? `<a target="_blank" rel="noopener" href="#/customer/${f.customer_id}">${esc(f.customer || '')}</a>` : '<span class="mu">not matched</span>'}</td><td>${f.prev_order ? fmtD(f.prev_order) : '<span class="mu">–</span>'}</td><td>${ckChips(f)}</td>
      ${ckReviewCell(f, i)}</tr>`).join('') || '<tr><td colspan="12" class="mu">Nothing flagged</td></tr>'}
    </table></div><p class="note">The order number opens the order's details in a new window; POS opens it in My Clean POS (sign in there first) so you can read its trail: who added the discount and when. Record what you found; confirmed misuse is counted against the staff member above.</p></div>

  <div class="card noprint"><h2>Agency customers <small>commission discounts, left out of every check and report</small></h2>
    <table><tr><th>Customer</th><th>Commission</th><th>Note</th><th></th></tr>
    ${(ag || []).sort((x, y) => (x.customers?.full_name || '').localeCompare(y.customers?.full_name || '')).map(a => `<tr><td><a href="#/customer/${a.customer_id}" target="_blank" rel="noopener">${esc(a.customers?.full_name || a.customer_id)}</a></td><td>${a.rate_pct == null ? '–' : a.rate_pct + '%'}</td><td>${esc(a.note || '')}</td>
      <td>${isAdmin() ? `<button class="btn ghost" data-agdel="${a.customer_id}">Remove</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">None yet</td></tr>'}</table>
    ${isAdmin() ? `<div class="row" style="margin-top:8px"><input id="agQ" placeholder="Find a customer to add, e.g. Lonely Sock" style="max-width:320px"><input id="agR" placeholder="Commission %" style="width:110px"><span id="agL"></span></div>` : ''}</div>`;
  $('#ckW').onchange = () => { location.hash = `#/marketing/checks/${$('#ckW').value}`; };
  const hide = () => el.querySelectorAll('#ckT tr[data-ok]').forEach(tr => tr.hidden = ($('#ckSer').checked && tr.dataset.onlyUnknown === '1') || ($('#ckOk').checked && tr.dataset.ok === '1'));
  $('#ckSer').onchange = hide; $('#ckOk').onchange = hide; hide();
  ckWireReviews(el, flagged);
  $('#ckPr').onclick = () => { const list = flagged.filter(f => !(($('#ckSer').checked && f.flags.length === 1 && f.flags[0] === 'customer_unknown') || ($('#ckOk').checked && f.outcome === 'ok')));
    ckPrintDoc(`Discount checks: ${S.org.name}`, [`Paid ${fmtD(from)} to ${fmtD(to)}`, `Printed ${new Date().toLocaleDateString('en-AU')}`], [
      { tiles: ['full', 'added_later', 'over_limit', 'sms_misuse'].map(c => [CK_CATS[c][0], num(n(c))]) },
      { h: 'By staff member', head: ['Staff', 'Store', 'Orders taken', 'Discounted', '$ off', 'Avg counter %', 'Store avg %', 'Flagged', 'Still to check', 'Confirmed misuse', '100% off', 'Added later'], num: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
        rows: d.by_employee.map(e => [esc(e.employee || '?'), esc(e.store), e.orders_taken ? num(e.orders_taken) : '–', num(e.discounted), money(e.discount, 2), e.counter_avg_pct == null ? '–' : e.counter_avg_pct + '%', norm[e.store] == null ? '–' : norm[e.store] + '%', num(e.flagged), num(e.to_check), e.misuse ? `${num(e.misuse)} · ${money(e.misuse_amount, 2)}` : '0', num(e.full_off), num(e.added_later)]) },
      { h: `Flagged orders (${num(list.length)})`, head: CK_PRINT_HEAD, num: [4, 5, 6], nw: [0, 2, 10], rows: ckPrintRows(list) }]); };
  el.querySelectorAll('[data-agdel]').forEach(bn => bn.onclick = async () => { if (!confirm('Put this customer back into the discount checks?')) return;
    const { error } = await sb.from('discount_agencies').delete().eq('org_id', S.org.id).eq('customer_id', bn.dataset.agdel); if (error) alert(error.message); else ckMain(el, weeks); });
  const q = $('#agQ'); if (q) { let t; q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { const s = q.value.trim(); if (s.length < 3) { $('#agL').innerHTML = ''; return; }
    const { data: cs } = await sb.from('customers').select('id, full_name').eq('org_id', S.org.id).ilike('full_name', `%${s}%`).limit(8);
    $('#agL').innerHTML = (cs || []).map(c => `<button class="btn ghost" data-agadd="${c.id}">+ ${esc(c.full_name)}</button>`).join(' ') || '<span class="mu">no match</span>';
    $('#agL').querySelectorAll('[data-agadd]').forEach(bn => bn.onclick = async () => { const r = parseFloat($('#agR').value);
      const { error } = await sb.from('discount_agencies').insert({ org_id: S.org.id, customer_id: bn.dataset.agadd, rate_pct: isNaN(r) ? null : r, note: 'Agency commission' });
      if (error) alert(error.message); else ckMain(el, weeks); }); }, 300); }; }
}

// one report category, full page: search, filters, print, each order opens its own page
async function ckCategory(el, cat, weeks) {
  const { from, to } = ckRange(weeks);
  const qs = new URLSearchParams((location.hash.split('?')[1]) || '');
  const { data: d, error } = await sb.rpc('discount_checks', { p_org: S.org.id, p_from: from, p_to: to });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const all = (d?.flagged || []).filter(f => ckIn(f, cat));
  const uniq = k => [...new Set(all.map(f => f[k]).filter(Boolean))].sort();
  el.innerHTML = `<div class="card"><h2><select id="cgC">${Object.entries(CK_CATS).map(([k, v]) => `<option value="${k}" ${k === cat ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
      <small>paid in the last ${ckWeeksSel('cgW', weeks)} · ${fmtD(from)} to ${fmtD(to)}</small>
      <button class="btn noprint" style="float:right" id="cgPr">Print</button></h2>
    <p class="note">${CK_CATS[cat][2]}. Agency customers on a commission discount are left out.</p>
    <div class="row noprint" style="flex-wrap:wrap;gap:8px">
      <input id="cgQ" placeholder="Search order, customer, staff, discount" value="${esc(qs.get('q') || '')}" style="min-width:260px">
      <select id="cgS"><option value="">All stores</option>${uniq('store').map(s => `<option>${esc(s)}</option>`).join('')}</select>
      <select id="cgE"><option value="">All staff</option>${uniq('employee').map(s => `<option ${s === qs.get('staff') ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      <select id="cgO"><option value="">Any outcome</option><option value="none">Not checked</option>${Object.entries(ckOutTxt).map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
      <label style="margin:0"><input type="checkbox" id="cgU"> Hide "customer not matched yet" only</label></div>
    <div class="grid g4" id="cgTot" style="margin:10px 0"></div>
    <p class="printonly" id="cgP"></p>
    <div class="scroll"><table id="cgT"><tr><th>Order date</th><th>Store</th><th>Order</th><th>Discount</th><th>Off</th><th>Full price</th><th>%</th><th>Staff</th><th>Taken in by</th><th>Collected by</th><th>Customer</th><th>Last order before</th><th>Why</th><th>What you found</th></tr>
    ${all.map((f, i) => `<tr data-i="${i}"><td>${fmtD(f.date)}</td><td>${esc(f.store)}</td><td>${ckOrderLink(f.receipt, f.order_no)}</td><td>${esc(f.discount_name)}</td>
      <td>${money(f.discount, 2)}</td><td>${money(f.full_price, 2)}</td><td>${f.pct ?? '–'}%</td><td>${esc(f.employee || '')}</td><td>${esc(f.taken_by || '')}</td><td>${esc(f.collected_by || '')}</td>
      <td>${f.customer_id ? `<a target="_blank" rel="noopener" href="#/customer/${f.customer_id}">${esc(f.customer || '')}</a>` : '<span class="mu">not matched</span>'}</td><td>${f.prev_order ? fmtD(f.prev_order) : '<span class="mu">–</span>'}</td>
      <td>${ckChips(f)}</td>${ckReviewCell(f, i)}</tr>`).join('') || '<tr><td colspan="14" class="mu">Nothing in this category for the period</td></tr>'}
    </table></div><p class="note noprint">Click an order number for everything on that order: the services, who took it in and collected it, the customer's earlier orders and other discounts.</p></div>`;
  const go = () => { location.hash = `#/marketing/checks/${$('#cgC').value}/${$('#cgW').value}`; };
  $('#cgC').onchange = go; $('#cgW').onchange = go;
  let shown = [];
  const filter = () => {
    const s = $('#cgQ').value.trim().toLowerCase(), st = $('#cgS').value, em = $('#cgE').value, oc = $('#cgO').value, hu = $('#cgU').checked;
    shown = [];
    el.querySelectorAll('#cgT tr[data-i]').forEach(tr => { const f = all[+tr.dataset.i];
      const txt = [f.order_no, f.customer, f.employee, f.taken_by, f.collected_by, f.discount_name, f.store, f.note].join(' ').toLowerCase();
      const ok = (!s || txt.includes(s)) && (!st || f.store === st) && (!em || f.employee === em) && (!oc || (oc === 'none' ? !f.outcome : f.outcome === oc))
        && !(hu && f.flags.length === 1 && f.flags[0] === 'customer_unknown');
      tr.hidden = !ok; if (ok) shown.push(f); });
    const sum = k => shown.reduce((a, f) => a + (+f[k] || 0), 0), mis = shown.filter(f => f.outcome === 'misuse');
    $('#cgTot').innerHTML = `<div class="tile"><div class="l">Orders</div><div class="v">${num(shown.length)}</div></div>
      <div class="tile"><div class="l">$ off</div><div class="v">${money(sum('discount'), 2)}</div></div>
      <div class="tile"><div class="l">Still to check</div><div class="v">${num(shown.filter(f => !f.outcome).length)}</div></div>
      <div class="tile"><div class="l">Confirmed misuse</div><div class="v ${mis.length ? 'dn' : ''}">${num(mis.length)} · ${money(mis.reduce((a, f) => a + +f.discount, 0), 2)}</div></div>`;
    $('#cgP').textContent = [st && 'Store: ' + st, em && 'Staff: ' + em, oc && 'Outcome: ' + (oc === 'none' ? 'not checked' : ckOutTxt[oc]), s && 'Search: ' + s, `Printed ${new Date().toLocaleDateString('en-AU')}`].filter(Boolean).join(' · ');
  };
  ['cgQ', 'cgS', 'cgE', 'cgO', 'cgU'].forEach(id => { $('#' + id).oninput = filter; $('#' + id).onchange = filter; });
  filter();
  ckWireReviews(el, all);
  $('#cgPr').onclick = () => { const sum = shown.reduce((a, f) => a + (+f.discount || 0), 0), mis = shown.filter(f => f.outcome === 'misuse');
    ckPrintDoc(`${CK_CATS[cat][0]}: ${S.org.name}`, [`Paid ${fmtD(from)} to ${fmtD(to)}`, $('#cgP').textContent], [
      { text: `<p>${esc(CK_CATS[cat][2].replace(/^./, c => c.toUpperCase()))}. Agency customers on a commission discount are left out.</p>` },
      { tiles: [['Orders', num(shown.length)], ['$ off', money(sum, 2)], ['Still to check', num(shown.filter(f => !f.outcome).length)], ['Confirmed misuse', `${num(mis.length)} · ${money(mis.reduce((a, f) => a + +f.discount, 0), 2)}`]] },
      { head: CK_PRINT_HEAD, num: [4, 5, 6], nw: [0, 2, 10], rows: ckPrintRows(shown) }]); };
  el.querySelectorAll('[data-rv]').forEach(x => x.addEventListener('change', () => setTimeout(filter, 300)));
}

// one order: its discounts and why each was flagged, services as taken in, customer history
async function ckOrder(el, receipt) {
  const { data: d, error } = await sb.rpc('discount_order', { p_org: S.org.id, p_receipt: receipt });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const ds = d?.discounts || [];
  if (!ds.length) { el.innerHTML = `<div class="card"><h2>Order not found</h2><p class="note">This order has no discount loaded, or its customer is an agency on a commission discount.</p></div>`; return; }
  const o = ds[0], cu = d.customer;
  const svc = d.services || [], tot = svc.reduce((a, s) => a + (+s.sales || 0), 0);
  el.innerHTML = `<div class="card"><h2>Order ${esc(o.order_no || '')} <small>${esc(o.store)} · ${fmtD(o.date)} · ${esc(o.status || '')}</small>
      <span class="noprint" style="float:right"><a class="btn ghost" href="${POS_RECEIPT}${esc(receipt)}" target="_blank" rel="noopener">Open in My Clean POS</a> <button class="btn" id="coPr">Print</button></span></h2>
    <div class="grid g4" style="margin:10px 0">
      <div class="tile"><div class="l">Customer</div><div class="v" style="font-size:18px">${cu ? `<a href="#/customer/${cu.id}" target="_blank" rel="noopener">${esc(cu.name)}</a>` : '<span class="mu">not matched</span>'}</div><div class="d">${o.prev_order ? 'previous order ' + fmtD(o.prev_order) : 'no earlier order found'}</div></div>
      <div class="tile"><div class="l">Full price</div><div class="v">${money(o.full_price, 2)}</div><div class="d">paid ${money(o.sales, 2)} · ${num(o.pieces)} pieces</div></div>
      <div class="tile"><div class="l">Discount</div><div class="v dn">${money(ds.reduce((a, x) => a + +x.discount, 0), 2)}</div><div class="d">${ds.length > 1 ? ds.length + ' discounts' : o.pct + '% off'}</div></div>
      <div class="tile"><div class="l">Staff</div><div class="v" style="font-size:18px">${esc(o.employee || '?')}</div><div class="d">taken in by ${esc(o.taken_by || '?')} · collected by ${esc(o.collected_by || '?')}</div></div></div></div>

  <div class="card"><h2>Discounts on this order</h2><div class="scroll"><table id="coD"><tr><th>Discount</th><th>Type</th><th>Off</th><th>%</th><th>At drop-off</th><th>The rule</th><th>Why it was flagged</th><th>What you found</th></tr>
    ${ds.map((x, i) => `<tr><td><b>${esc(x.discount_name)}</b></td><td>${esc(x.purpose || 'unsorted')}</td><td>${money(x.discount, 2)}</td><td>${x.pct ?? '–'}%</td>
      <td>${x.intake_known ? money(x.intake_discount || 0, 2) : '<span class="mu">not known</span>'}</td>
      <td class="mu">${[x.max_pct != null && `up to ${x.max_pct}%`, x.max_amount != null && `up to ${money(x.max_amount, 2)}`, x.expected_pct != null && `set at ${x.expected_pct}%`, x.min_order != null && `min order ${money(x.min_order, 2)}`, x.min_gap_days != null && `${x.min_gap_days} days since last order`].filter(Boolean).join(' · ') || 'no rule set'}</td>
      <td>${x.flags.length ? x.flags.map(f => `<div>${ckChips({ flags: [f] })} ${esc(ckWhy(f, x))}</div>`).join('') : '<span class="mu">nothing flagged</span>'}</td>${ckReviewCell(x, i)}</tr>`).join('')}
  </table></div></div>

  <div class="card"><h2>Services on the order <small>as taken in (Sales Incoming by service and order)</small></h2><div class="scroll"><table>
    <tr><th>Service</th><th>Pieces</th><th>Price</th><th>Discount at drop-off</th><th>Taken in</th><th>Taken in by</th><th>Collected by</th><th>Status</th></tr>
    ${svc.map(s => `<tr><td>${esc(s.service)}</td><td>${num(s.pieces)}</td><td>${money(s.sales, 2)}</td><td>${s.discount == null ? '<span class="mu">–</span>' : money(s.discount, 2)}</td><td>${fmtD(s.date)} ${s.time ? fmtTime(s.time) : ''}</td><td>${esc(s.taken_by || '')}</td><td>${esc(s.collected_by || '')}</td><td>${esc(s.status || '')}</td></tr>`).join('')
      || '<tr><td colspan="8" class="mu">This order isn\'t in the service uploads yet</td></tr>'}
    ${svc.length > 1 ? `<tr><td><b>Total</b></td><td>${num(svc.reduce((a, s) => a + (+s.pieces || 0), 0))}</td><td><b>${money(tot, 2)}</b></td><td colspan="5"></td></tr>` : ''}
  </table></div></div>

  ${cu ? `<div class="card"><h2>${esc(cu.name)}: orders in the 180 days before</h2><div class="scroll"><table><tr><th>Date</th><th>Store</th><th>Sales</th><th>Pieces</th><th>Status</th></tr>
    ${(d.orders_before || []).map(r => `<tr><td>${fmtD(r.date)}</td><td>${esc(r.store)}</td><td>${money(r.sales, 2)}</td><td>${num(r.pieces)}</td><td>${esc(r.status || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="mu">None</td></tr>'}</table></div></div>
  <div class="card"><h2>Other discounts this customer has had <small>last 12 months</small></h2><div class="scroll"><table><tr><th>Date</th><th>Order</th><th>Discount</th><th>Off</th><th>Staff</th><th>Flags</th></tr>
    ${(d.other_discounts || []).map(r => `<tr><td>${fmtD(r.date)}</td><td>${ckOrderLink(r.receipt, r.order_no)}</td><td>${esc(r.discount_name)}</td><td>${money(r.discount, 2)}</td><td>${esc(r.employee || '')}</td><td>${r.flags.length ? ckChips(r) : '<span class="mu">–</span>'}</td></tr>`).join('') || '<tr><td colspan="6" class="mu">None</td></tr>'}</table></div>
    ${isAdmin() ? `<p class="note noprint">Is this customer an agency on a commission discount? <button class="btn ghost" id="coAg">Mark as agency and leave out of the checks</button></p>` : ''}</div>` : ''}`;
  ckWireReviews(el, ds, () => receipt);
  $('#coPr').onclick = () => { const rule = x => [x.max_pct != null && `up to ${x.max_pct}%`, x.max_amount != null && `up to ${money(x.max_amount, 2)}`, x.expected_pct != null && `set at ${x.expected_pct}%`, x.min_order != null && `min order ${money(x.min_order, 2)}`, x.min_gap_days != null && `${x.min_gap_days} days since last order`].filter(Boolean).join(' · ') || 'no rule set';
    ckPrintDoc(`Order ${o.order_no || ''}: ${o.store}`, [`Order date ${fmtD(o.date)}`, o.status, `Printed ${new Date().toLocaleDateString('en-AU')}`], [
      { tiles: [['Customer', esc(cu?.name || 'not matched')], ['Full price', money(o.full_price, 2)], ['Paid', money(o.sales, 2)], ['Discount', money(ds.reduce((a, x) => a + +x.discount, 0), 2)], ['Staff', esc(o.employee || '?')], ['Taken in by', esc(o.taken_by || '?')], ['Collected by', esc(o.collected_by || '?')], ['Previous order', o.prev_order ? fmtD(o.prev_order) : 'none found']] },
      { h: 'Discounts on this order', head: ['Discount', 'Type', 'Off', '%', 'At drop-off', 'The rule', 'Why it was flagged', 'What you found'], num: [2, 3, 4],
        rows: ds.map(x => [esc(x.discount_name), esc(x.purpose || 'unsorted'), money(x.discount, 2), (x.pct ?? '–') + '%', x.intake_known ? money(x.intake_discount || 0, 2) : 'not known', esc(rule(x)),
          x.flags.map(f => `<b>${esc(FLAG_TXT[f] || f)}</b>: ${esc(ckWhy(f, x))}`).join('<br>') || 'nothing flagged', esc((x.outcome ? ckOutTxt[x.outcome] : 'Not checked') + (x.note ? ': ' + x.note : ''))]) },
      { h: 'Services on the order (as taken in)', head: ['Service', 'Pieces', 'Price', 'Discount at drop-off', 'Taken in', 'Taken in by', 'Collected by', 'Status'], num: [1, 2, 3],
        rows: svc.map(s => [esc(s.service), num(s.pieces), money(s.sales, 2), s.discount == null ? '–' : money(s.discount, 2), `${fmtD(s.date)} ${s.time ? fmtTime(s.time) : ''}`, esc(s.taken_by || ''), esc(s.collected_by || ''), esc(s.status || '')]) },
      ...(cu ? [{ h: `${cu.name}: orders in the 180 days before`, head: ['Date', 'Store', 'Sales', 'Pieces', 'Status'], num: [2, 3], rows: (d.orders_before || []).map(r => [fmtD(r.date), esc(r.store), money(r.sales, 2), num(r.pieces), esc(r.status || '')]) },
        { h: 'Other discounts in the last 12 months', head: ['Date', 'Order', 'Discount', 'Off', 'Staff', 'Flags'], num: [3], rows: (d.other_discounts || []).map(r => [fmtD(r.date), esc(r.order_no || ''), esc(r.discount_name), money(r.discount, 2), esc(r.employee || ''), esc(r.flags.map(x => FLAG_TXT[x] || x).join('; ') || '–')]) }] : [])]); };
  const b = $('#coAg'); if (b) b.onclick = async () => { const r = prompt('Commission % for this agency (leave blank if not sure):', o.pct ?? '');
    if (r === null) return; const v = parseFloat(r);
    const { error } = await sb.from('discount_agencies').insert({ org_id: S.org.id, customer_id: cu.id, rate_pct: isNaN(v) ? null : v, note: 'Agency commission' });
    if (error) alert(error.message); else { b.replaceWith(Object.assign(document.createElement('b'), { textContent: 'Marked as an agency. Its orders are now left out of the checks.' })); } };
}

/* ---------- the weekly marketing results report (same as the Monday email) ---------- */
async function mkReport(el, week) {
  const weeks = []; { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 7) % 7 || 7)); for (let i = 0; i < 26; i++) { weeks.push(iso(d)); d.setDate(d.getDate() - 7); } }
  week = week || weeks[0];
  el.innerHTML = `<div class="card"><h2>Marketing results <small>week ending <select id="mrW">${weeks.map(w => `<option value="${w}" ${w === week ? 'selected' : ''}>${fmtD(w)}</option>`).join('')}</select></small></h2>
    <p class="note">The same report goes out by email on Mondays when it's switched on in Admin › Monday reports. <button class="btn ghost" id="mrT">Email it to me</button> <span id="mrM"></span></p>
    <iframe id="mrF" style="width:100%;height:1500px;border:1px solid var(--line);border-radius:8px"></iframe></div>`;
  $('#mrW').onchange = () => mkReport(el, $('#mrW').value);
  const { data, error } = await sb.functions.invoke('store-reports', { body: { mode: 'preview', kind: 'marketing', org_id: S.org.id, week } });
  if (error || data?.error) { $('#mrM').innerHTML = `<span class="err">${esc(data?.error || error.message)}</span>`; return; }
  $('#mrF').srcdoc = data.html;
  $('#mrT').onclick = async () => { $('#mrM').textContent = 'Sending…';
    const { data: t, error: e } = await sb.functions.invoke('store-reports', { body: { mode: 'test', kind: 'marketing', org_id: S.org.id, week } });
    $('#mrM').innerHTML = e || t?.error ? `<span class="err">${esc(t?.error || e.message)}</span>` : `<span class="up">Sent to ${esc(t.to.join(', '))}.</span>`; };
}

/* ---------- yearly campaigns and service reminders ---------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
async function mkPrograms(el, openId) {
  const { data: progs } = await sb.from('marketing_programs').select('*').eq('org_id', S.org.id).order('kind').order('name');
  const row = p => `<tr><td><b>${esc(p.name)}</b><div class="mu" style="font-size:12px">${p.kind === 'yearly'
      ? `every ${p.start_day} ${MONTHS[p.start_month - 1]}, runs ${p.run_days} days, draft ${p.prepare_days} days ahead`
      : `${p.after_days} days after their last ${esc(SVC_GROUPS[p.service_grp] || p.service_grp)}${p.months?.length ? ', only in ' + p.months.map(x => MONTHS[x - 1]).join(' ') : ''}`}</div></td>
    <td style="white-space:normal;max-width:420px">${esc(p.body)}${p.note ? `<div class="mu" style="font-size:12px">${esc(p.note)}</div>` : ''}</td>
    <td><label style="margin:0"><input type="checkbox" data-on="${p.id}" ${p.enabled ? 'checked' : ''}> ${p.enabled ? 'On' : 'Off'}</label></td>
    <td style="white-space:nowrap"><button class="btn ghost" data-ed="${p.id}">Edit</button> <button class="btn ghost" data-pv="${p.id}">Check</button>${p.kind === 'yearly' ? ` <button class="btn ghost" data-now="${p.id}">Prepare now</button>` : ''}</td></tr>
    <tr><td colspan="4" id="pd-${p.id}" class="note" style="padding-top:0"></td></tr>`;
  el.innerHTML = `<div class="card"><h2>Yearly campaigns <small>same dates every year; a draft is made ahead for you to approve</small></h2>
    <div class="scroll"><table><tr><th>Campaign</th><th>Message</th><th>On</th><th></th></tr>${(progs || []).filter(p => p.kind === 'yearly').map(row).join('') || '<tr><td colspan="4" class="mu">None yet</td></tr>'}</table></div>
    <p class="note">When it's switched on, Hangr Ops builds this year's draft the set number of days before the start date and it waits under One-off campaigns for you to approve. Nothing goes until you do, and it goes out on its start date. {ends} becomes the end date.</p></div>
  <div class="card"><h2>Service reminders <small>an automated flow off each customer's own service history</small></h2>
    <div class="scroll"><table><tr><th>Reminder</th><th>Message</th><th>On</th><th></th></tr>${(progs || []).filter(p => p.kind === 'reminder').map(row).join('') || '<tr><td colspan="4" class="mu">None yet</td></tr>'}</table></div>
    <p class="note">Checked every morning with the other flows. A customer gets it once their last use of that service is the set number of days ago (and only in the chosen months), never twice within the repeat window. Switching it on is your approval of the wording. Reminders need the service history from Huward's Sales Incoming by service and order uploads, so they fill out as the backfill lands.</p></div>
  <div class="card"><h2>Add one</h2><div class="row"><button class="btn ghost" id="pAddY">New yearly campaign</button><button class="btn ghost" id="pAddR">New service reminder</button></div></div>
  <div class="card" id="pEdit" hidden></div>
  <p class="note">All of these use the same rules as everything else: 10% held back to measure, at most ${S.sms?.marketing_cap_per_month ?? 2} marketing texts a customer a month, ${S.sms?.flow_pause_days ?? 14} days clear of the six-offer waves, account customers, opt-outs and do-not-contact left out. Results show under Marketing › Report.</p>`;
  const msg = (id, t) => el.querySelector('#pd-' + id).innerHTML = t;
  el.querySelectorAll('[data-on]').forEach(x => x.onchange = async () => {
    if (x.checked && !confirm('Switch this on? That approves its wording to go to customers once Sending is live.')) { x.checked = false; return; }
    const { error } = await sb.rpc('program_switch', { p_program: x.dataset.on, p_on: x.checked }); if (error) alert(error.message); mkPrograms(el); });
  el.querySelectorAll('[data-pv]').forEach(b => b.onclick = async () => { msg(b.dataset.pv, 'Checking…');
    const { data: d, error } = await sb.rpc('program_preview', { p_program: b.dataset.pv });
    msg(b.dataset.pv, error ? `<span class="err">${esc(error.message)}</span>` : d.starts_on ? `Next start ${fmtD(d.starts_on)}: about ${num(d.audience)} customers, about ${money(d.est_cost)} of SMS after the hold-back.`
      : `Due today: ${num(d.due_now)} · in the next 30 days: ${num(d.next_30_days)} · customers with this service in their history: ${num(d.with_history)} (history to ${fmtD(d.history_to)}).`); });
  el.querySelectorAll('[data-now]').forEach(b => b.onclick = async () => {
    if (!confirm("Make this year's draft now? It will wait under One-off campaigns for approval.")) return;
    msg(b.dataset.now, 'Building…');
    const { data: d, error } = await sb.rpc('program_prepare_now', { p_program: b.dataset.now });
    msg(b.dataset.now, error ? `<span class="err">${esc(error.message)}</span>` : d.already ? 'This year\'s draft already exists: see One-off campaigns.' : `Draft made: ${num(d.messages)} messages for ${fmtD(d.starts_on)}. Approve it under One-off campaigns.`); });
  const edit = p => {
    const e = $('#pEdit'); e.hidden = false; const y = p.kind === 'yearly';
    e.innerHTML = `<h2>${p.id ? 'Edit' : 'New'} ${y ? 'yearly campaign' : 'service reminder'}</h2>
      <label>Name</label><input id="pN" value="${esc(p.name || '')}" style="width:100%">
      <label>Message</label><textarea id="pB" rows="3" style="width:100%">${esc(p.body || '')}</textarea>
      <p class="note">Use {first_name}, {store}${y ? ', {ends}' : ''}. Opt-out wording is added automatically. <span id="pLen"></span></p>
      ${y ? `<div class="row"><div><label>Starts (day / month)</label><input id="pD" type="number" min="1" max="28" value="${p.start_day || 1}" style="width:60px">
          <select id="pM">${MONTHS.map((n, i) => `<option value="${i + 1}" ${i + 1 === p.start_month ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          <div><label>Runs (days)</label><input id="pRun" type="number" value="${p.run_days || 21}" style="width:70px"></div>
          <div><label>Draft made (days ahead)</label><input id="pPrep" type="number" value="${p.prepare_days || 14}" style="width:70px"></div>
          <div><label>Customers who ordered in the last (days)</label><input id="pMax" type="number" value="${p.filters?.max_days ?? 730}" style="width:80px"></div></div>`
        : `<div class="row"><div><label>Watches</label><select id="pG">${Object.entries(SVC_GROUPS).map(([g, n]) => `<option value="${g}" ${g === p.service_grp ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          <div><label>Days after last use</label><input id="pA" type="number" value="${p.after_days || 330}" style="width:70px"></div>
          <div><label>Not again within (days)</label><input id="pRp" type="number" value="${p.repeat_days || 300}" style="width:70px"></div>
          <div><label>Only in these months (blank = any)</label>${MONTHS.map((n, i) => `<label style="display:inline-block;margin-right:6px;color:var(--ink)"><input type="checkbox" class="pMo" value="${i + 1}" ${(p.months || []).includes(i + 1) ? 'checked' : ''}> ${n}</label>`).join('')}</div></div>`}
      <div class="row"><div><label>Promotes (for results and the repeat rule)</label><select id="pT"><option value="">no one service</option>${Object.entries(SVC_GROUPS).map(([g, n]) => `<option value="${g}" ${g === p.service_tag ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div><label>POS discount staff use for it</label><input id="pPos" value="${esc(p.pos_discount || '')}" placeholder="e.g. Offer – Curtains 15%"></div></div>
      <div class="row" style="margin-top:10px"><button class="btn" id="pSave">Save</button><button class="btn ghost" id="pCancel">Close</button>${p.id ? '<button class="btn ghost" id="pDel" style="margin-left:auto">Delete</button>' : ''}<span id="pMsg" class="note"></span></div>
      ${p.enabled ? '<p class="note">Saving switches it off again so you can re-approve the new wording.</p>' : ''}`;
    const len = () => { $('#pLen').textContent = smsInfo($('#pB').value); };
    $('#pB').oninput = len; len();
    $('#pCancel').onclick = () => { e.hidden = true; };
    if ($('#pDel')) $('#pDel').onclick = async () => { if (!confirm('Delete this?')) return; await sb.from('marketing_programs').delete().eq('id', p.id); mkPrograms(el); };
    $('#pSave').onclick = async () => {
      const rec = { org_id: S.org.id, kind: p.kind, name: $('#pN').value.trim(), body: $('#pB').value.trim(), service_tag: $('#pT').value || null, pos_discount: $('#pPos').value.trim() || null,
        enabled: false, approved_by: null, approved_at: null, updated_at: new Date().toISOString() };
      if (!rec.name || !rec.body) { $('#pMsg').innerHTML = '<span class="err">Give it a name and a message.</span>'; return; }
      if (y) Object.assign(rec, { start_day: +$('#pD').value || 1, start_month: +$('#pM').value, run_days: +$('#pRun').value || 21, prepare_days: +$('#pPrep').value || 14, filters: { ...(p.filters || {}), max_days: +$('#pMax').value || 730 } });
      else Object.assign(rec, { service_grp: $('#pG').value, after_days: +$('#pA').value || 330, repeat_days: +$('#pRp').value || 300, months: [...el.querySelectorAll('.pMo:checked')].map(x => +x.value) });
      const { error } = p.id ? await sb.from('marketing_programs').update(rec).eq('id', p.id) : await sb.from('marketing_programs').insert(rec);
      if (error) $('#pMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; else mkPrograms(el);
    };
    e.scrollIntoView({ behavior: 'smooth' });
  };
  el.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => edit(progs.find(p => p.id === b.dataset.ed)));
  $('#pAddY').onclick = () => edit({ kind: 'yearly', filters: { max_days: 730 } });
  $('#pAddR').onclick = () => edit({ kind: 'reminder', filters: {} });
}

/* ---------- test texts: send any wording to any mobile, exactly as a customer would get it ---------- */
async function mkTest(el) {
  const { data: cat } = await sb.rpc('message_catalogue', { p_org: S.org.id });
  const groups = [...new Set((cat || []).map(x => x.grp))];
  const retail = S.stores.filter(s => s.channel === 'retail' && s.active);
  const { data: recent } = await sb.from('sms_sends').select('created_at,sent_at,mobile,status,error,body').eq('org_id', S.org.id).eq('category', 'test').order('created_at', { ascending: false }).limit(10);
  el.innerHTML = `<div class="card"><h2>Send a test text <small>see exactly what a customer would get</small></h2>
    <label>Start from a message (or just type below)</label>
    <select id="tPick" style="width:100%"><option value="">Choose a message…</option>${groups.map(g => `<optgroup label="${esc(g)}">${(cat || []).filter(x => x.grp === g).map((x, i) => `<option value="${esc(x.body)}">${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}</select>
    <label>Message</label><textarea id="tBody" rows="4" style="width:100%" placeholder="Hi {first_name}, …"></textarea>
    <div class="row"><div><label>Pretend the customer is called</label><input id="tName" value="Jen" style="width:120px"></div>
      <div><label>at store</label><select id="tStore">${retail.map(s => `<option>${esc(s.name)}</option>`).join('')}</select></div>
      <div><label>Send to mobile</label><input id="tMob" value="${esc(S.sms?.test_mobile || '')}" placeholder="04xx xxx xxx" style="width:150px"></div>
      <div style="align-self:flex-end"><button class="btn" id="tGo">Send test</button></div></div>
    <p class="note" id="tLen"></p><p id="tMsg"></p>
    <p class="note">{first_name}, {store}, {ends} (30 days from today), {code}, {review_url}, {ready_date} and {month} are filled in with sample values, and the opt-out line is added, so the length shown is the real one. Test texts go out within 5 minutes, between ${(S.sms?.quiet_start || '09:00').slice(0, 5)} and ${(S.sms?.quiet_end || '19:00').slice(0, 5)}, not on Sundays, even while Sending is in test mode. Up to 20 an hour.</p></div>
  <div class="card"><h2>Recent test texts</h2><div class="scroll"><table><tr><th>Sent</th><th>To</th><th>Status</th><th>Text</th></tr>
    ${(recent || []).map(r => `<tr><td>${new Date(r.sent_at || r.created_at).toLocaleString('en-AU')}</td><td>${esc(r.mobile)}</td><td>${statusChip(r.status)}${r.error ? ` <span class="mu">${esc(r.error)}</span>` : ''}</td><td style="white-space:normal;max-width:480px">${esc(r.body)}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">None yet</td></tr>'}</table></div></div>`;
  const len = () => { $('#tLen').textContent = smsInfo($('#tBody').value, false); };
  $('#tPick').onchange = () => { if ($('#tPick').value) { $('#tBody').value = $('#tPick').value; len(); } };
  $('#tBody').oninput = len;
  $('#tGo').onclick = async () => {
    $('#tMsg').textContent = 'Sending…';
    const { data, error } = await sb.rpc('send_test_sms', { p_org: S.org.id, p_mobile: $('#tMob').value, p_body: $('#tBody').value, p_first_name: $('#tName').value.trim() || 'Jen', p_store: $('#tStore').value });
    if (error) { $('#tMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
    $('#tMsg').innerHTML = `<span class="up">Queued to ${esc(data.to)}${data.in_hours ? ', arriving within 5 minutes' : ', and it goes at the start of the next sending window'}.</span> ${data.length} characters, ${data.texts} text${data.texts > 1 ? 's' : ''}:<div class="card" style="margin-top:6px;white-space:pre-wrap">${esc(data.body)}</div>`;
  };
}

/* ---------- A/B wording tests: version A against version B ---------- */
async function abResults(el) {
  const { data } = await sb.rpc('offer_ab_results', { p_org: S.org.id });
  if (!data?.length) { el.innerHTML = '<h2>A/B wording tests</h2><p class="note">No tests sent yet. Add a version B to an offer above; results appear here once its cycle goes out.</p>'; return; }
  const key = r => `${r.cycle}|${r.slot}`, groups = [...new Set(data.map(key))];
  const pc = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '–';
  const verdict = (A, B) => {
    if (!A || !B || A.sent < 100 || B.sent < 100) return '<span class="mu">too early: needs 100+ texts each</span>';
    const pa = A.ordered / A.sent, pb = B.ordered / B.sent, p = (A.ordered + B.ordered) / (A.sent + B.sent);
    const z = Math.abs(pa - pb) / Math.sqrt(p * (1 - p) * (1 / A.sent + 1 / B.sent) || 1);
    const win = pb > pa ? 'B' : 'A';
    return z >= 1.96 ? `<b class="up">${win} wins</b> (${pc(Math.max(A.ordered / A.sent, B.ordered / B.sent) * 100, 100)} vs ${pc(Math.min(A.ordered / A.sent, B.ordered / B.sent) * 100, 100)} ordered)` : '<span class="mu">no clear winner yet</span>';
  };
  el.innerHTML = `<h2>A/B wording tests <small>version A against version B, each against the customers held back</small></h2><div class="scroll"><table>
    <tr><th>Cycle · offer</th><th>Testing</th><th>Version</th><th>Sent</th><th>Ordered</th><th>Redeemed</th><th>Sales per text</th><th>Opted out</th><th>Result</th></tr>
    ${groups.map(g => { const rows = data.filter(r => key(r) === g), A = rows.find(r => r.ab === 'A'), B = rows.find(r => r.ab === 'B'), f = rows[0];
      return rows.map((r, i) => `<tr><td>${i ? '' : `${esc(f.cycle)}<div class="mu" style="font-size:12px">${f.slot}. ${esc(f.offer || '')}</div>`}</td><td>${i ? '' : esc(f.ab_label || '')}</td><td><b>${r.ab}</b></td>
        <td>${num(r.sent)}</td><td>${pc(r.ordered, r.sent)}</td><td>${pc(r.redeemed, r.sent)}</td><td>${r.sent ? money(r.sales / r.sent, 2) : '–'}</td><td>${pc(r.opted_out, r.sent)}</td>
        <td>${i ? '' : verdict(A, B)}${i || !f.still_counting ? '' : '<div class="mu" style="font-size:12px">still counting</div>'}</td></tr>`).join(''); }).join('')}
  </table></div><p class="note">"Wins" means the gap in the share who ordered is bigger than chance would explain (95% confidence). Keep the winner as version A and test the next idea as B.</p>`;
}
