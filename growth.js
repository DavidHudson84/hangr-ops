/* Hangr Ops: referral programme and Google reviews (module A3), as Marketing tabs.
   Referrals: every customer has a code (referral_code(id)); a friend quotes it at the counter, staff log it here or
   on the customer's profile, and both get the credit in My Clean POS (a manual POS step; nothing here changes POS).
   The report matches the friend's later orders by mobile. Reviews: asks come from the automated review flow;
   reviews are logged by hand (Google gives no free feed), so the ratio shows whether the asks work. */

async function mkReferrals(el) {
  const { data: R, error } = await sb.rpc('referral_report', { p_org: S.org.id });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const rows = R.rows || [], credit = +R.credit || 0;
  const live = rows.filter(r => r.status !== 'void');
  const ordered = live.filter(r => r.referee_orders > 0);
  const sales = live.reduce((a, r) => a + +r.referee_sales, 0);
  const cost = live.reduce((a, r) => a + (+r.referrer_credit || 0) + (+r.referee_credit || 0), 0);
  el.innerHTML = `
  <div class="tiles">
    <div class="tile"><div class="l">Referrals logged</div><div class="v">${live.length}</div><div class="d mu">${R.invites_sent} invite texts sent</div></div>
    <div class="tile"><div class="l">Friends who ordered</div><div class="v">${ordered.length}</div><div class="d mu">matched by mobile since the referral</div></div>
    <div class="tile"><div class="l">Their sales since</div><div class="v">${money(sales)}</div><div class="d mu">inc GST, from Customer Orders</div></div>
    <div class="tile"><div class="l">Credit given</div><div class="v">${money(cost)}</div><div class="d mu">${money(credit)} each way per referral</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>A customer quoted a code</h2>
      <div class="row"><input id="rfCode" placeholder="Code, e.g. K7QX2M" style="width:150px;text-transform:uppercase"><button class="btn ghost" id="rfFind">Look up</button></div>
      <div id="rfWho" class="note" style="margin-top:6px"></div>
      <div id="rfForm" hidden>
        <div class="row"><input id="rfName" placeholder="Friend's name"><input id="rfMob" placeholder="Friend's mobile"></div>
        <div class="row" style="margin-top:6px"><select id="rfStore">${S.stores.filter(s => s.active).map(s => `<option>${esc(s.name)}</option>`).join('')}</select>
          <input id="rfVal" type="number" placeholder="First order $" style="width:120px"><input id="rfCred" type="number" value="${credit}" style="width:80px" title="credit each way"></div>
        <div class="row" style="margin-top:6px"><button class="btn" id="rfLog">Log referral</button><span id="rfMsg" class="note"></span></div>
      </div></div>
    <div class="card"><h2>Inviting customers</h2>
      <p class="note">Each customer's code shows on their profile. To invite a group, use One-off campaigns with <b>{code}</b> in the message; it fills in each customer's own code. The standard invite (Templates, referral_invite) reads:</p>
      <p style="font-size:13px">"Hi {first_name}, your Master DC referral code is {code}. Share it with a friend - they get $75 off their first order with us, and you get $75 credit on your account too."</p>
      <p class="note">Credit is applied by hand in My Clean POS. Mark each referral Credited once both are done. The default credit each way is set under Sending.</p></div>
  </div>
  <div class="card"><h2>Referrals</h2><div class="scroll"><table>
    <tr><th>Logged</th><th>Referrer</th><th>Code</th><th>Friend</th><th>First order</th><th>Friend's orders since</th><th>Sales since</th><th>Credit each</th><th>Status</th><th style="text-align:left">Note</th></tr>
    ${rows.map(r => `<tr><td>${fmtD(String(r.created_at).slice(0, 10))}</td><td>${esc(r.referrer || '–')}<div class="note">${esc(r.referrer_store || '')}</div></td><td>${esc(r.code || '')}</td>
      <td>${esc(r.referee_name || '–')}<div class="note">${esc(r.referee_mobile || '')}</div></td><td>${r.first_order_value ? money(r.first_order_value, 2) : '–'}<div class="note">${esc(r.first_order_store || '')}</div></td>
      <td>${r.referee_orders}</td><td>${money(r.referee_sales)}</td><td>${money(r.referrer_credit)} / ${money(r.referee_credit)}</td>
      <td><select data-rst="${r.id}">${['logged', 'credited', 'void'].map(s => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
      <td style="text-align:left;white-space:normal">${esc(r.notes || '')}</td></tr>`).join('') || '<tr><td colspan="10" class="mu">No referrals logged yet.</td></tr>'}
  </table></div></div>`;
  let who = null;
  $('#rfFind').onclick = async () => {
    const code = $('#rfCode').value.trim().toUpperCase(); if (!code) return;
    const { data, error } = await sb.rpc('referral_lookup', { p_org: S.org.id, p_code: code });
    who = data?.[0] || null;
    $('#rfWho').innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : who ? `<b>${esc(who.full_name)}</b>, ${esc(who.store || '')} · last order ${fmtD(who.last_order)} · ${who.referrals} referral${who.referrals === 1 ? '' : 's'} so far` : '<span class="dn">No customer has that code.</span>';
    $('#rfForm').hidden = !who;
  };
  $('#rfLog').onclick = async () => {
    if (!who) return;
    const cr = +$('#rfCred').value || 0;
    const { error } = await sb.from('referrals').insert({ org_id: S.org.id, referrer_customer_id: who.customer_id, code: $('#rfCode').value.trim().toUpperCase(),
      referee_name: $('#rfName').value.trim() || null, referee_mobile: $('#rfMob').value.trim() || null, first_order_date: iso(new Date()),
      first_order_store: $('#rfStore').value, first_order_value: +$('#rfVal').value || null, referrer_credit: cr, referee_credit: cr, logged_by: S.user.id });
    if (error) { $('#rfMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
    mkReferrals(el);
  };
  el.querySelectorAll('[data-rst]').forEach(s => s.onchange = async () => {
    const { error } = await sb.from('referrals').update({ status: s.value, credited_at: s.value === 'credited' ? new Date().toISOString() : null }).eq('id', s.dataset.rst);
    if (error) alert(error.message);
  });
}

async function mkReviews(el) {
  const { data: rep, error } = await sb.rpc('review_report', { p_org: S.org.id, p_days: 90 });
  if (error) { el.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const stores = rep || [];
  const tot = k => stores.reduce((a, r) => a + (+r[k] || 0), 0);
  el.innerHTML = `
  <div class="tiles">
    <div class="tile"><div class="l">Review asks sent, 90 days</div><div class="v">${num(tot('asks'))}</div><div class="d mu">${num(tot('asks_queued'))} waiting to send</div></div>
    <div class="tile"><div class="l">Reviews logged, 90 days</div><div class="v">${num(tot('reviews'))}</div><div class="d mu">${tot('asks') ? (tot('reviews') / tot('asks') * 100).toFixed(1) + '% of asks' : 'no asks sent yet'}</div></div>
  </div>
  <div class="card" style="margin-top:14px"><h2>By store <small>last 90 days</small></h2><div class="scroll"><table>
    <tr><th>Store</th><th style="text-align:left">Google review link</th><th>Asks sent</th><th>Reviews logged</th><th>Reviews per 100 asks</th><th>Average rating</th></tr>
    ${stores.map(r => `<tr><td>${esc(r.store)}</td><td style="text-align:left"><input data-url="${r.store_id}" value="${esc(r.url || '')}" placeholder="https://g.page/r/…/review" style="width:280px"></td>
      <td>${num(r.asks)}</td><td>${num(r.reviews)}</td><td>${r.asks ? (r.reviews / r.asks * 100).toFixed(1) : '–'}</td><td>${r.avg_rating ?? '–'}</td></tr>`).join('')}
  </table></div><p class="note">The review ask goes out from the automated flows after a collection, only for stores with a link here. A store without a link gets no asks.</p></div>
  <div id="rvBox"></div>`;
  await reviewLogger($('#rvBox'));
  el.querySelectorAll('[data-url]').forEach(i => i.onchange = async () => {
    const v = i.value.trim();
    if (v && !/^https:\/\//.test(v)) { alert('The link must start with https://'); return; }
    const { error } = await sb.from('stores').update({ google_review_url: v || null }).eq('id', i.dataset.url);
    if (error) alert(error.message);
  });
}

// Log a review + thank-you text. Used by Marketing > Reviews (admin) and the VA's Reviews page.
const RV_THANKS = { queued: 'thank-you text queued', sent: 'thank-you text sent', delivered: 'thank-you text sent', suppressed: 'not sent: customer opted out', no_mobile: 'not sent: no mobile on file', failed: 'text failed' };
async function reviewLogger(box) {
  const { data: recent, error } = await sb.rpc('review_recent', { p_org: S.org.id, p_limit: 60 });
  if (error) { box.innerHTML = `<div class="card err">${esc(error.message)}</div>`; return; }
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
  const thanksTxt = v => v.sms ? (RV_THANKS[v.sms] || v.sms) : v.thanks ? (RV_THANKS[v.thanks] || v.thanks.replace(/^skipped: /, 'no text: ')) : '';
  box.innerHTML = `<div class="grid g2">
    <div class="card"><h2>Log a review</h2>
      <div class="row"><select id="rvStore">${S.stores.filter(s => s.active && (!s.channel || s.channel === 'retail')).map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
        <select id="rvRating">${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${n} star${n > 1 ? 's' : ''}</option>`).join('')}</select>
        <input type="date" id="rvDate" value="${today}" max="${today}" title="Date of the review"></div>
      <label>Name on the review (as Google shows it)</label><input id="rvName" style="width:100%" placeholder="e.g. Jane Smith" autocomplete="off">
      <div id="rvMatch" style="margin-top:6px"></div>
      <label>Link to the review (optional)</label><input id="rvLink" style="width:100%" placeholder="https://…">
      <label>Notes (optional)</label><input id="rvNote" style="width:100%" placeholder="e.g. mentioned the wedding dress, or what went wrong">
      <label style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="rvThank" checked style="width:auto"> Text the customer a thank-you (3 stars and up, customer picked above)</label>
      <div class="row" style="margin-top:8px"><button class="btn" id="rvLog">Log review</button><span id="rvMsg" class="note"></span></div>
      <p class="note">Check Google reviews for every store each morning and log each new one here. Pick the matching customer so the thank-you text reaches them. 1 or 2 stars: no text, and tell David the same day.</p></div>
    <div class="card"><h2>Recent reviews</h2><div class="scroll"><table>
      <tr><th>Review date</th><th>Store</th><th>Stars</th><th>Reviewer</th><th>Customer</th><th>Thank-you</th><th>Notes</th></tr>
      ${(recent || []).map(v => `<tr><td>${fmtD(v.review_date || String(v.created_at).slice(0, 10))}</td><td>${esc(v.store)}</td><td class="${v.rating <= 2 ? 'dn' : ''}">${v.rating ?? '–'}</td>
        <td>${esc(v.reviewer || '')}</td><td>${esc(v.customer || '')}</td><td>${esc(thanksTxt(v))}</td>
        <td style="white-space:normal">${v.link ? `<a href="${esc(v.link)}" target="_blank" rel="noopener">view</a> ` : ''}${esc(v.notes || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="mu">None logged yet.</td></tr>'}
    </table></div></div></div>`;
  let picked = null, tm;
  const showMatches = async () => {
    const q = $('#rvName').value.trim(); picked = null;
    if (q.length < 2) { $('#rvMatch').innerHTML = ''; return; }
    const { data, error } = await sb.rpc('review_match', { p_org: S.org.id, p_store: $('#rvStore').value, p_q: q });
    if (q !== $('#rvName').value.trim()) return;
    if (error) { $('#rvMatch').innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
    $('#rvMatch').innerHTML = (data || []).length ? `<div class="note">Pick the customer. "Review ask sent" means we texted them for a review in the last 60 days, so it's most likely them.</div>
      ${data.map(c => `<label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="radio" name="rvCust" value="${c.id}" style="width:auto">
        ${esc(c.name)} · ${esc(c.store)} · mobile ${esc(c.mobile || 'none')} · last order ${c.last_order ? fmtD(c.last_order) : '–'}${c.asked ? ' · <span class="chip ok">review ask sent</span>' : ''}</label>`).join('')}
      <label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="radio" name="rvCust" value="" checked style="width:auto"> Can't tell which one (log it, no text)</label>`
      : '<div class="note">No customer with that name. The review still gets logged, just without a text.</div>';
    $('#rvMatch').querySelectorAll('[name=rvCust]').forEach(r => r.onchange = () => { picked = r.value || null; });
  };
  $('#rvName').oninput = () => { clearTimeout(tm); tm = setTimeout(showMatches, 350); };
  $('#rvStore').onchange = showMatches;
  $('#rvLog').onclick = async () => {
    const link = $('#rvLink').value.trim(), rating = +$('#rvRating').value;
    if (link && !/^https:\/\//.test(link)) { $('#rvMsg').innerHTML = '<span class="err">The link must start with https://</span>'; return; }
    if (!$('#rvName').value.trim()) { $('#rvMsg').innerHTML = '<span class="err">Type the name on the review</span>'; return; }
    const thank = $('#rvThank').checked && rating >= 3 && !!picked;
    if (thank && !confirm('Log this review and text the customer a thank-you?')) return;
    $('#rvLog').disabled = true;
    const { data, error } = await sb.rpc('review_log', { p_org: S.org.id, p_store: $('#rvStore').value, p_rating: rating, p_reviewer: $('#rvName').value.trim(),
      p_review_date: $('#rvDate').value || null, p_link: link || null, p_notes: $('#rvNote').value.trim() || null, p_customer: picked, p_thank: thank });
    $('#rvLog').disabled = false;
    if (error) { $('#rvMsg').innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }
    await reviewLogger(box);
    $('#rvMsg').textContent = 'Logged' + (data && data.thanks ? ', ' + (RV_THANKS[data.thanks] || data.thanks) : rating <= 2 ? '. Tell David about this one today.' : '.');
  };
}
