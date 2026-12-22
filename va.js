/* Hangr Ops: the VA's daily jobs (1 Dec 2026, migrations 0064-0067).
   Data health (what's loaded, what's due), Replies (customer replies to our texts), Reviews, the $200 draw,
   Referrals, Opt-outs, Customer fixes and New codes. Everything goes through security definer RPCs gated by
   app.can_run_draw (org admin or VA), so the VA never reads the customers table directly. */

const VA_TABS = [['health', 'Data health'], ['replies', 'Replies'], ['reviews', 'Reviews'], ['draw', '$200 draw'], ['referrals', 'Referrals'], ['optouts', 'Opt-outs'], ['fixes', 'Customer fixes'], ['codes', 'New codes']];
const vaWhen = t => t ? new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–';

async function vaView(sub = 'health') {
  if (!VA_TABS.some(t => t[0] === sub)) sub = 'health';
  app.innerHTML = `${pageHead('Daily jobs', VA_TABS.find(t => t[0] === sub)[1])}<div id="va"></div>`;
  const el = $('#va');
  const fn = { health: vaHealth, replies: vaReplies, reviews: reviewLogger, draw: mkLoyalty, referrals: mkReferrals, optouts: vaOptouts, fixes: vaFixes, codes: vaCodes }[sub];
  return fn(el);
}

/* ---------- data health ---------- */
async function vaHealth(el) {
  const { data: h, error } = await sb.rpc('data_health', { p_org: S.org.id });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const ls = h.last_sunday, base = isVA() ? '#/va' : null;
  // view-only logins can't open the admin pages behind some tiles, so those tiles don't link
  const link = (tab, adminHref) => base ? `${base}/${tab}` : (isViewer() && adminHref.startsWith('#/admin/') ? null : adminHref);
  const tile = (l, v, d, href, warn) => { const t = href ? 'a' : 'div'; return `<${t} class="tile" ${href ? `href="${href}"` : ''} style="text-decoration:none"><div class="l">${l}</div><div class="v ${warn ? 'dn' : ''}">${v}</div><div class="d mu">${d}</div></${t}>`; };
  const dom = new Date().getDate();
  el.innerHTML = `
  <div class="tiles">
    ${tile('Replies to read', num(h.replies_open), h.replies_open ? 'customers waiting on an answer' : 'all answered', link('replies', '#/marketing/replies'), h.replies_open > 0)}
    ${tile('Reviews logged, 7 days', num(h.reviews_7d), 'check Google every morning', link('reviews', '#/marketing/reviews'), false)}
    ${tile('Customer fixes', num(h.fixups), 'mobiles to fix in My Clean POS', link('fixes', '#/admin/fixes'), false)}
    ${tile('New codes to describe', num(h.codes_open), 'discounts and services', link('codes', '#/admin/discounts'), h.codes_open > 0)}
    ${tile('Referrals to credit', num(h.referrals_uncredited), 'logged, credit not yet applied', link('referrals', '#/marketing/referrals'), h.referrals_uncredited > 0)}
    ${h.draw_pending ? tile('$200 draw picks waiting', num(h.draw_pending), 'check with stores, then confirm', link('draw', '#/marketing/loyalty'), dom > 7) : ''}
  </div>
  <div class="card" style="margin-top:14px"><h2>Weekly uploads <small>last full week ended ${fmtD(ls)}</small></h2><div class="scroll"><table>
    <tr><th>Report</th><th>Loaded to</th><th>Last upload</th><th>Status</th><th>Weeks missing (last 6 months)</th></tr>
    ${h.feeds.map(f => { const due = !f.loaded_to || f.loaded_to < ls, miss = f.missing || [];
      return `<tr><td>${esc(f.label)}</td><td>${fmtD(f.loaded_to)}</td><td>${vaWhen(f.last_upload)}</td>
        <td><span class="chip ${due ? 'warn' : miss.length ? 'bad' : 'ok'}">${due ? 'due' : miss.length ? 'gaps' : 'up to date'}</span></td>
        <td style="white-space:normal">${miss.length ? miss.map(w => 'w/e ' + fmtD(w)).join(', ') : '–'}</td></tr>`; }).join('')}
  </table></div><p class="note">Each Monday upload the three reports for the week just finished (Mon-Sun). "Due" means last week isn't in yet. A missing week further back means a file was never loaded: upload that week too.</p></div>
  ${h.thin_weeks.length ? `<div class="card alert"><h2>Service detail looks short</h2><p class="note">These weeks have far fewer service lines than usual (normal is about ${num(h.thin_weeks[0].normal)}). The service report for that week may have been cut short. Re-run and re-upload it, or tell David.</p>
    <table><tr><th>Week ending</th><th>Lines</th></tr>${h.thin_weeks.map(w => `<tr><td>${fmtD(w.week_end)}</td><td>${num(w.lines)}</td></tr>`).join('')}</table></div>` : ''}
  ${h.failed_uploads.length ? `<div class="card alert"><h2>Uploads that didn't finish <small>last 14 days, not re-done since</small></h2><div class="scroll"><table>
    <tr><th>When</th><th>Report</th><th>File</th><th>What happened</th></tr>
    ${h.failed_uploads.map(u => `<tr><td>${vaWhen(u.at)}</td><td>${esc(u.kind)}</td><td>${esc(u.file || '')}</td><td style="white-space:normal">${esc(u.notes || '')}</td></tr>`).join('')}</table></div></div>` : ''}
  <div class="card"><h2>The routine</h2>
    <p><b>Every morning:</b> answer Replies, log new Google reviews.<br><b>Monday:</b> the three weekly uploads, then check this page shows "up to date".<br><b>1st of the month:</b> the $200 draw.<br><b>When you have time:</b> Customer fixes and New codes.</p></div>`;
}

/* ---------- replies ---------- */
async function vaReplies(el, status = 'open') {
  const { data, error } = await sb.rpc('replies_list', { p_org: S.org.id, p_status: status, p_limit: 200 });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const rows = data || [];
  const kindChip = r => r.kind === 'stop' ? '<span class="chip bad">opted out</span>' : r.kind === 'start' ? '<span class="chip ok">opted back in</span>' : '';
  el.innerHTML = `
  <div class="row" style="margin-bottom:10px"><div class="seg">${[['open', 'To answer'], ['done', 'Done'], ['all', 'All']].map(([k, t]) => `<button data-rs="${k}" class="${k === status ? 'on' : ''}">${t}</button>`).join('')}</div></div>
  <div class="card"><p class="note" style="margin-top:0">Replies customers send to our texts (from ${esc(S.sms?.from_number || 'our number')}). <a href="https://replies.hangr.au/" target="_blank" rel="noopener">Open Hangr Replies</a> to text them back. If you call instead, press Done with a short note. STOP replies are opted out automatically and need nothing from you.</p>
  ${rows.map(r => `<div class="rv" style="border-top:1px solid var(--line,#e5e1d6);padding:10px 0">
    <div class="row"><b>${r.customer ? esc(r.customer) : 'Unknown customer'}</b><span class="mu">${esc(r.store || '')} · ${esc(r.from)} · ${vaWhen(r.received_at)}</span>${kindChip(r)}${r.dnc ? '<span class="chip warn">no marketing</span>' : ''}${r.opted_out && r.kind === 'reply' ? '<span class="chip bad">all texts stopped</span>' : ''}</div>
    <div style="font-size:15px;margin:4px 0 6px;white-space:pre-wrap">${esc(r.body || '')}</div>
    ${r.our_text ? `<details><summary class="note">Our text they replied to (${vaWhen(r.our_text_at)})</summary><div class="note" style="white-space:pre-wrap">${esc(r.our_text)}</div></details>` : ''}
    ${r.note && r.status === 'done' ? `<div class="note">Done ${vaWhen(r.handled_at)}: ${esc(r.note)}</div>` : ''}
    ${r.kind === 'reply' ? `<div class="row" style="margin-top:6px">
      ${r.status === 'open' ? `<input data-rn="${r.id}" placeholder="What you did, e.g. called back, store will ring" style="flex:1;min-width:220px"><button class="btn" data-rd="${r.id}">Done</button>` : `<button class="btn ghost" data-ro="${r.id}">Reopen</button>`}
      ${r.customer_id && !r.dnc && !r.opted_out ? `<button class="btn ghost" data-rdnc="${r.customer_id}">No more marketing</button>` : ''}
      ${r.opted_out ? '' : `<button class="btn ghost" data-rstop="${esc(r.from)}" data-rid="${r.id}">Stop all texts</button>`}</div>` : ''}
  </div>`).join('') || `<p class="mu">${status === 'open' ? 'Nothing waiting. All replies answered.' : 'None.'}</p>`}</div>`;
  el.querySelectorAll('[data-rs]').forEach(b => b.onclick = () => vaReplies(el, b.dataset.rs));
  el.querySelectorAll('[data-rd]').forEach(b => b.onclick = async () => {
    const note = el.querySelector(`[data-rn="${b.dataset.rd}"]`).value.trim() || (rows.find(r => r.id === b.dataset.rd)?.opted_out ? 'All texts stopped' : '');
    if (!note) { alert('Add a short note of what you did first.'); return; }
    const { error } = await sb.rpc('reply_set', { p_id: b.dataset.rd, p_status: 'done', p_note: note });
    if (error) alert(error.message); else vaReplies(el, status);
  });
  el.querySelectorAll('[data-ro]').forEach(b => b.onclick = async () => { const { error } = await sb.rpc('reply_set', { p_id: b.dataset.ro, p_status: 'open' }); if (error) alert(error.message); else vaReplies(el, status); });
  el.querySelectorAll('[data-rdnc]').forEach(b => b.onclick = async () => {
    if (!confirm('Stop all marketing texts to this customer? Service texts (like a winner text) still go.')) return;
    const { error } = await sb.rpc('va_dnc_add', { p_org: S.org.id, p_customer: b.dataset.rdnc, p_reason: 'Asked by text reply' });
    if (error) alert(error.message); else vaReplies(el, status);
  });
  el.querySelectorAll('[data-rstop]').forEach(b => b.onclick = async () => {
    if (!confirm('Stop every text to this number, including service texts? Press OK to stop them. The reply then moves to Done.')) return;
    b.disabled = true;
    const { error } = await sb.rpc('va_optout_add', { p_org: S.org.id, p_mobile: b.dataset.rstop, p_reason: 'Asked by text reply' });
    if (error) { b.disabled = false; alert(error.message); return; }
    // the job is finished once the number is stopped, so close the reply too (keeps any note typed)
    const row = rows.find(r => r.id === b.dataset.rid);
    if (row?.status === 'open') {
      const typed = el.querySelector(`[data-rn="${row.id}"]`)?.value.trim();
      const { error: e2 } = await sb.rpc('reply_set', { p_id: row.id, p_status: 'done', p_note: typed ? `All texts stopped. ${typed}` : 'All texts stopped' });
      if (e2) alert(`All texts to this number are stopped, but the reply couldn't be moved to Done: ${e2.message}`);
    }
    vaReplies(el, status);
  });
}

/* ---------- opt-outs and do-not-contact ---------- */
async function vaOptouts(el) {
  const { data, error } = await sb.rpc('va_optouts', { p_org: S.org.id });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  el.innerHTML = `<div class="grid g2">
    <div class="card"><h2>Stop all texts <small>never texted again</small></h2>
      <p class="note">For someone who rings, emails or tells a store they want no texts at all.</p>
      <div class="row"><input id="voMob" placeholder="Mobile, e.g. 0412 345 678"><input id="voWhy" placeholder="Why, e.g. rang Seddon" style="flex:1"><button class="btn" id="voAdd">Add</button></div>
      <div id="voMsg" class="note"></div>
      <div class="scroll" style="margin-top:8px"><table><tr><th>Mobile</th><th>Customer</th><th>When</th><th>Why</th></tr>
      ${(data.optouts || []).map(o => `<tr><td>${esc(o.mobile)}</td><td>${esc(o.customer || '')}</td><td>${fmtD(String(o.at).slice(0, 10))}</td><td class="mu" style="white-space:normal">${esc(o.reason || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">None.</td></tr>'}</table></div></div>
    <div class="card"><h2>No marketing <small>offers stop, service texts still go</small></h2>
      <p class="note">For someone happy to hear about their order or a prize but not offers.</p>
      <input id="vdQ" placeholder="Customer name" style="width:100%" autocomplete="off"><div id="vdList" style="margin-top:6px"></div>
      <div class="row" style="margin-top:6px"><input id="vdWhy" placeholder="Why" style="flex:1"><button class="btn" id="vdAdd">Add</button></div>
      <div class="scroll" style="margin-top:8px"><table><tr><th>Customer</th><th>Store</th><th>When</th><th>Why</th></tr>
      ${(data.dnc || []).map(d => `<tr><td>${esc(d.customer || '')}</td><td>${esc(d.store || '')}</td><td>${fmtD(String(d.at).slice(0, 10))}</td><td class="mu" style="white-space:normal">${esc(d.reason || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">None.</td></tr>'}</table></div></div>
  </div><p class="note">Only David can take someone off these lists.</p>`;
  $('#voAdd').onclick = async () => {
    const { error } = await sb.rpc('va_optout_add', { p_org: S.org.id, p_mobile: $('#voMob').value, p_reason: $('#voWhy').value });
    if (error) $('#voMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; else vaOptouts(el);
  };
  let pick = null, tm;
  $('#vdQ').oninput = () => { clearTimeout(tm); tm = setTimeout(async () => {
    const q = $('#vdQ').value.trim(); pick = null;
    if (q.length < 2) { $('#vdList').innerHTML = ''; return; }
    const { data: m } = await sb.rpc('review_match', { p_org: S.org.id, p_store: null, p_q: q });
    $('#vdList').innerHTML = (m || []).map(c => `<label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="radio" name="vdC" value="${c.id}" style="width:auto">${esc(c.name)} · ${esc(c.store)} · mobile ${esc(c.mobile || 'none')} · last order ${c.last_order ? fmtD(c.last_order) : '–'}</label>`).join('') || '<span class="note">No customer with that name.</span>';
    $('#vdList').querySelectorAll('[name=vdC]').forEach(r => r.onchange = () => { pick = r.value; });
  }, 350); };
  $('#vdAdd').onclick = async () => {
    if (!pick) { alert('Pick the customer first.'); return; }
    const { error } = await sb.rpc('va_dnc_add', { p_org: S.org.id, p_customer: pick, p_reason: $('#vdWhy').value });
    if (error) alert(error.message); else vaOptouts(el);
  };
}

/* ---------- customer fixes ---------- */
const FIX_TXT = { no_mobile: 'No mobile', bad_mobile: 'Mobile not valid', text_failed: 'Text failed' };
async function vaFixes(el) {
  const { data, error } = await sb.rpc('customer_fixups', { p_org: S.org.id });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  el.innerHTML = `<div class="card"><h2>Customers to fix <small>${num(data.total)} retail customers from the last 12 months</small></h2>
    <p class="note">These customers can't get texts or enter the $200 draw, because their mobile is missing or wrong. Fix the mobile in My Clean POS (ask the store if needed). The fix comes through with the next Customer Orders upload and the customer drops off this list. If it can't be fixed (no mobile given, landline only), press Can't fix.</p>
    <div class="scroll"><table><tr><th>Customer</th><th>Store</th><th>Last order</th><th>Orders, 12 months</th><th>Problem</th><th>What's on file</th><th></th></tr>
    ${(data.rows || []).map(r => `<tr><td>${esc(r.name || '')}</td><td>${esc(r.store || '')}</td><td>${fmtD(r.last_order)}</td><td>${num(r.orders_12m)}</td>
      <td>${FIX_TXT[r.problem] || esc(r.problem)}</td><td style="white-space:normal">${esc(r.shown || '–')}${r.detail ? `<div class="note">${esc(r.detail)}</div>` : ''}</td>
      <td><button class="btn ghost" style="padding:2px 8px" data-fs="${r.customer_id}" data-fp="${r.problem}">Can't fix</button></td></tr>`).join('') || '<tr><td colspan="7" class="mu">Nothing to fix.</td></tr>'}
    </table></div>${data.total > 300 ? '<p class="note">Showing the 300 most recent customers.</p>' : ''}</div>`;
  el.querySelectorAll('[data-fs]').forEach(b => b.onclick = async () => {
    const why = prompt('Why can\'t it be fixed? (e.g. customer has no mobile, landline only)');
    if (why === null) return;
    const { error } = await sb.rpc('customer_fixup_skip', { p_org: S.org.id, p_customer: b.dataset.fs, p_problem: b.dataset.fp, p_reason: why });
    if (error) alert(error.message); else b.closest('tr').remove();
  });
}

/* ---------- new codes ---------- */
async function vaCodes(el) {
  const { data, error } = await sb.rpc('va_codes', { p_org: S.org.id });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const PURP = Object.fromEntries((typeof PURPOSES !== 'undefined' ? PURPOSES : []).map(([v, n]) => [v, n]));
  const sv = (data.services || []).filter(s => !s.confirmed), svDone = (data.services || []).filter(s => s.confirmed);
  el.innerHTML = `
  <div class="card"><h2>POS discounts <small>what is each one for?</small></h2>
    <p class="note">New discount names appear here after a Coupons and Discounts upload. Write what each one is used for (which offer, staff discount, complaint, etc.). David then sets it up.</p>
    <div class="scroll"><table><tr><th>Discount</th><th>First seen</th><th>Used, 90 days</th><th>$ off, 90 days</th><th>David has set</th><th>Your note</th></tr>
    ${(data.discounts || []).map(d => `<tr><td><b>${esc(d.name)}</b></td><td>${fmtD(d.first_seen)}</td><td>${num(d.uses)}</td><td>${money(d.amount)}</td><td>${d.purpose && d.purpose !== 'unsorted' ? esc(PURP[d.purpose] || d.purpose) : '<span class="chip warn">not yet</span>'}</td>
      <td><input data-cn="discount" data-cname="${esc(d.name)}" value="${esc(d.va_note || '')}" placeholder="What it's for" style="width:260px"></td></tr>`).join('') || '<tr><td colspan="6" class="mu">None yet.</td></tr>'}</table></div></div>
  <div class="card"><h2>POS services David hasn't confirmed <small>${sv.length}</small></h2>
    <p class="note">Services decide whether sales count as retail, commercial or restoration. Write what the service is (e.g. "hotel guest laundry, billed on account"). David confirms.</p>
    <div class="scroll"><table><tr><th>Service</th><th>Counts as (draft)</th><th>Lines, 90 days</th><th>Sales, 90 days</th><th>Your note</th></tr>
    ${sv.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.channel)}</td><td>${num(s.lines)}</td><td>${money(s.sales)}</td>
      <td><input data-cn="service" data-cname="${esc(s.name)}" value="${esc(s.va_note || '')}" placeholder="What it is" style="width:260px"></td></tr>`).join('') || '<tr><td colspan="5" class="mu">All confirmed.</td></tr>'}</table></div>
    <p class="note">${svDone.length} other services are already confirmed.</p></div>`;
  el.querySelectorAll('[data-cn]').forEach(i => i.onchange = async () => {
    const { error } = await sb.rpc('va_code_note', { p_org: S.org.id, p_kind: i.dataset.cn, p_name: i.dataset.cname, p_note: i.value });
    if (error) alert(error.message); else { i.style.outline = '2px solid var(--brass)'; setTimeout(() => i.style.outline = '', 900); }
  });
}
