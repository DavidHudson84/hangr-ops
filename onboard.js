/* Hangr Marketing: new client onboarding (11 Dec 2026, migration 0104).
   Workroom > New client: one form creates the business, its stores, the marketing module, a brand, email and SMS
   settings (both OFF) and invites the owner. Below it, every client's setup checklist: most steps tick themselves from
   the real data; welcome call, Canva, SocialPilot and counter cards are ticked by hand. */

const OB_LEVELS = [['customer', 'Customer Marketing'], ['plus', 'Marketing Plus'], ['full', 'Done for you']];

async function wkOnboard(el, orgArg) {
  const { data: list, error } = await sb.rpc('mkt_onboarding', { p_org: null });
  if (error) return mkErr(el, error);
  el.innerHTML = `
  <div class="card"><h2>New client</h2>
    <p class="note">Creates the business in Hangr with its stores, switches on Marketing, sets up email and texts (both OFF until you switch them on) and emails the owner an invite. Their sign-in page is ops.hangr.au/&lt;short name&gt;.</p>
    <div class="row"><div style="flex:2;min-width:220px"><label>Business name</label><input id="obName" style="width:100%" placeholder="e.g. Main Street Dry Cleaners"></div>
      <div style="flex:1;min-width:160px"><label>Short name (sign-in address)</label><input id="obSlug" style="width:100%" placeholder="main-st"></div>
      <div><label>Level</label><select id="obLevel">${OB_LEVELS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div></div>
    <label>Stores <span class="note">one per line; add the Google review link after a comma if you have it</span></label>
    <textarea id="obStores" style="width:100%;min-height:70px" placeholder="Main Street&#10;Kangaroo Flat, https://g.page/r/..."></textarea>
    <div class="row"><div style="flex:1;min-width:180px"><label>Owner's name</label><input id="obOwnerN" style="width:100%"></div>
      <div style="flex:1;min-width:220px"><label>Owner's email (gets the invite)</label><input id="obOwnerE" type="email" style="width:100%"></div></div>
    <div class="row"><div style="flex:1;min-width:200px"><label>Website</label><input id="obWeb" style="width:100%" placeholder="https://…"></div>
      <div style="flex:1;min-width:140px"><label>Phone</label><input id="obPhone" style="width:100%"></div>
      <div style="flex:1;min-width:200px"><label>Customer replies go to</label><input id="obReply" type="email" style="width:100%" placeholder="their shop email"></div></div>
    <label>Notes <span class="note">price agreed, start date, anything from the first call</span></label><input id="obNote" style="width:100%">
    <div class="row" style="margin-top:10px"><label style="color:var(--ink)"><input type="checkbox" id="obInvite" checked> Email the owner their invite now</label><span class="sp"></span><button class="btn" id="obGo">Create client</button></div>
    <div id="obMsg" class="note" style="margin-top:6px"></div></div>

  <div class="card"><h2>Setup checklist <small>ticks itself as the data arrives; the grey ones you tick by hand</small></h2>
    ${(list || []).map(c => { const done = c.steps.filter(s => s.done).length;
      return `<details class="obC" ${c.org_id === orgArg || (!orgArg && done < c.steps.length && list.length <= 3) ? 'open' : ''} style="border-top:1px solid var(--line2);padding:8px 0">
      <summary style="cursor:pointer"><b>${esc(c.name)}</b> <span class="mu">${esc((OB_LEVELS.find(l => l[0] === c.level) || [, c.level || ''])[1])} · ops.hangr.au/${esc(c.slug)}</span>
        <span style="display:inline-block;vertical-align:middle;width:140px;height:8px;background:var(--line2);border-radius:4px;margin:0 8px"><span style="display:block;height:8px;border-radius:4px;background:var(--brass);width:${Math.round(100 * done / c.steps.length)}%"></span></span>
        <span class="chip ${done === c.steps.length ? 'ok' : 'warn'}">${done} of ${c.steps.length}</span></summary>
      <table style="margin-top:6px">${c.steps.map(s => `<tr><td style="width:28px">${s.auto ? (s.done ? '<span class="chip ok">✓</span>' : '<span class="chip">–</span>')
          : `<input type="checkbox" data-tick="${s.key}" data-org="${c.org_id}" ${s.done ? 'checked' : ''}>`}</td>
        <td style="text-align:left">${s.href ? `<a href="${s.href}">${esc(s.label)}</a>` : esc(s.label)}${s.detail ? ` <span class="mu" style="font-size:12px">(${esc(s.detail)})</span>` : ''}${s.auto ? '' : ' <span class="mu" style="font-size:12px">tick by hand</span>'}</td></tr>`).join('')}</table></details>`; }).join('') || '<p class="mu">No clients yet.</p>'}
  </div>`;
  el.querySelectorAll('[data-tick]').forEach(x => x.onchange = async () => {
    const { error } = await sb.rpc('mkt_onboarding_tick', { p_org: x.dataset.org, p_step: x.dataset.tick, p_on: x.checked });
    if (error) { alert(error.message); x.checked = !x.checked; } });
  $('#obName').oninput = () => { if (!$('#obSlug').dataset.touched) $('#obSlug').value = $('#obName').value.toLowerCase().replace(/\b(dry ?cleaners?|cleaning|pty|ltd)\b/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30); };
  $('#obSlug').oninput = () => { $('#obSlug').dataset.touched = 1; };
  $('#obGo').onclick = async () => {
    const msg = h => $('#obMsg').innerHTML = h;
    const stores = $('#obStores').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const i = l.indexOf(','); return i < 0 ? { name: l } : { name: l.slice(0, i).trim(), review_url: l.slice(i + 1).trim() }; });
    const ownerE = $('#obOwnerE').value.trim();
    const p = { name: $('#obName').value.trim(), slug: $('#obSlug').value.trim(), level: $('#obLevel').value, stores, owner_name: $('#obOwnerN').value.trim(), owner_email: ownerE,
      website: $('#obWeb').value.trim(), phone: $('#obPhone').value.trim(), email: $('#obReply').value.trim(), reply_to: $('#obReply').value.trim(), note: $('#obNote').value.trim() };
    if (p.website && !/^https?:\/\//i.test(p.website)) p.website = 'https://' + p.website;
    if (!confirm(`Create ${p.name} with ${stores.length} store${stores.length === 1 ? '' : 's'}${$('#obInvite').checked && ownerE ? ` and email ${ownerE} an invite` : ''}?`)) return;
    $('#obGo').disabled = true; msg('Creating…');
    const { data: id, error } = await sb.rpc('mkt_client_create', { p });
    if (error) { $('#obGo').disabled = false; return msg(`<span class="err">${esc(error.message)}</span>`); }
    let inv = '';
    if ($('#obInvite').checked && ownerE) {
      const r = await sb.functions.invoke('admin-users', { body: { org_id: id, action: 'invite', email: ownerE, role: 'org_admin', full_name: p.owner_name } });
      inv = r.error || r.data?.error ? ` The invite didn't go: ${esc(r.data?.error || r.error.message)}. Send it from Admin > People once you switch to the business.` : ` ${esc(r.data?.message || 'Invite sent.')}`;
    }
    msg(`Created.${inv}`);
    setTimeout(() => { location.hash = `#/work/onboard/${id}`; }, 900);
  };
}
