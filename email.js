/* Hangr Ops: customer email (Hangr Marketing step 6, 11 Dec 2026; migration 0102, Edge Function email-send).
   Marketing > Email campaigns: build an email from blocks, pick who gets it, preview, send a test, approve.
   Marketing > Email setup: sending on/off, reply-to, sign-up links and QR codes, sign-ups, unsubscribes.
   Email is on top of SMS, not instead of it: its own 2-a-month cap, own hold-back, own unsubscribe list.
   Every business sends from <name>@hangr.au with its own reply-to. */

const EM_BLOCKS = [['heading', 'Heading'], ['text', 'Text'], ['image', 'Picture'], ['offer', 'Offer box'], ['button', 'Button'], ['divider', 'Line']];
let EM = null;   // the campaign being edited

async function emBrands() {
  const { data } = await sb.from('mkt_brands').select('id,name,logo_png,reply_to,email,colours').eq('org_id', S.org.id).eq('active', true).order('created_at');
  return data || [];
}

async function mkEmail(el, editId) {
  const [{ data: set }, { data: camps }, { data: res }, brands] = await Promise.all([
    sb.from('email_settings').select('*').eq('org_id', S.org.id).maybeSingle(),
    sb.from('email_campaigns').select('*').eq('org_id', S.org.id).order('created_at', { ascending: false }).limit(30),
    sb.rpc('email_results', { p_org: S.org.id }), emBrands()]);
  const R = Object.fromEntries((res || []).map(r => [r.id, r]));
  const mode = set?.mode || 'off';
  const uplift = r => { if (!r || !r.held || !r.sent) return null;
    return (r.sent_sales / r.sent - r.held_sales / r.held) * r.sent; };
  el.innerHTML = `
  <div class="row" style="margin-bottom:10px"><span class="chip ${mode === 'live' ? 'ok' : mode === 'test' ? 'warn' : 'bad'}">Email sending: ${mode === 'live' ? 'LIVE' : mode === 'test' ? 'test address only' : 'OFF (tests only)'}</span>
    <span class="sp"></span><button class="btn" id="emNew">New email</button></div>
  <div id="emEd"></div>
  <div class="card"><h2>Emails <small>results count orders in the 14 days after sending, against the 10% held back</small></h2><div class="scroll"><table>
    <tr><th>Created</th><th>Name</th><th>Status</th><th>Sent</th><th>Opened</th><th>Clicked</th><th>Unsub</th><th>Ordered</th><th>Held back ordered</th><th>Extra sales</th><th></th></tr>
    ${(camps || []).map(c => { const r = R[c.id], u = uplift(r);
      return `<tr><td>${new Date(c.created_at).toLocaleDateString('en-AU')}</td>
      <td style="text-align:left">${esc(c.name)}${c.kind === 'announcement' ? ' <span class="chip">announcement</span>' : ''}<div class="mu" style="font-size:12px">${esc(c.subject || '')}${c.starts_on ? ` · goes ${fmtD(c.starts_on)}` : ''}</div></td>
      <td>${statusChip(c.status)}${r?.waiting ? `<div class="mu" style="font-size:12px">${num(r.waiting)} waiting</div>` : ''}</td>
      <td>${r ? num(r.sent) : '–'}</td><td>${r?.sent ? Math.round(100 * r.opened / r.sent) + '%' : '–'}</td><td>${r?.sent ? Math.round(100 * r.clicked / r.sent) + '%' : '–'}</td><td>${r ? num(r.unsubscribed) : '–'}</td>
      <td>${r?.sent ? Math.round(100 * r.sent_buyers / r.sent) + '%' : '–'}</td><td>${r?.held ? Math.round(100 * r.held_buyers / r.held) + '%' : '–'}</td>
      <td>${u == null ? '–' : money(u)}</td>
      <td style="white-space:nowrap">${c.status === 'draft' ? `<button class="btn ghost" style="padding:2px 8px" data-ed="${c.id}">Edit</button> <button class="btn" style="padding:2px 8px" data-ok="${c.id}">Approve and send</button> ` : ''}
        ${['draft', 'approved'].includes(c.status) && !(c.status === 'approved' && !r?.waiting) ? `<button class="btn ghost" style="padding:2px 8px" data-x="${c.id}">Cancel</button>` : ''}
        ${c.status !== 'draft' ? `<button class="btn ghost" style="padding:2px 8px" data-copy="${c.id}">Copy</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="11" class="mu">No emails yet. Press New email.</td></tr>'}
  </table></div><p class="note">Opened is a guide only: Apple Mail and some others report every email as opened. Ordered and extra sales are the figures to judge an email on.</p></div>`;
  $('#emNew').onclick = () => emEdit(el, null, brands, set);
  el.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => emEdit(el, (camps || []).find(c => c.id === b.dataset.ed), brands, set));
  el.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => { const c = (camps || []).find(x => x.id === b.dataset.copy);
    emEdit(el, { ...c, id: null, status: 'draft', name: c.name + ' (copy)', starts_on: null }, brands, set); });
  el.querySelectorAll('[data-ok]').forEach(b => b.onclick = async () => {
    const c = (camps || []).find(x => x.id === b.dataset.ok);
    const { data: pv } = await sb.rpc('email_campaign_preview', { p_org: S.org.id, p_filters: c.filters, p_kind: c.kind, p_signups: c.include_signups });
    if (!confirm(`Approve "${c.name}"?\n\nAbout ${num((pv?.customers || 0) + (pv?.signups || 0))} people${pv?.held_back ? `, ${num(pv.held_back)} of them held back to measure` : ''}. It goes ${c.starts_on ? 'at 10am on ' + fmtD(c.starts_on) : 'within 5 minutes'}${mode !== 'live' ? ', but only once Email sending is LIVE (it is ' + mode.toUpperCase() + ' now)' : ''}.`)) return;
    const { data, error } = await sb.rpc('email_campaign_approve', { p_campaign: c.id });
    alert(error ? error.message : `${num(data)} emails queued.`); mkEmail(el);
  });
  el.querySelectorAll('[data-x]').forEach(b => b.onclick = async () => { if (!confirm('Cancel this email? Anything not sent yet won\'t go.')) return;
    const { error } = await sb.rpc('email_campaign_cancel', { p_campaign: b.dataset.x }); if (error) alert(error.message); mkEmail(el); });
  if (editId) emEdit(el, (camps || []).find(c => c.id === editId), brands, set);
}

function emEdit(el, c, brands, set) {
  EM = c ? JSON.parse(JSON.stringify(c)) : { id: null, kind: 'offer', name: '', subject: '', preheader: '', brand_id: brands[0]?.id || null, reply_to: '', starts_on: null, include_signups: false,
    filters: { max_days: 365 }, blocks: [{ t: 'heading', text: '' }, { t: 'text', text: 'Hi {first_name},\n\n' }, { t: 'button', text: 'Find your nearest store', url: '' }] };
  const f = EM.filters || {}, retail = S.stores.filter(s => s.channel === 'retail' && s.active);
  const box = $('#emEd');
  box.innerHTML = `<div class="card"><h2>${EM.id ? 'Edit email' : 'New email'}</h2>
    <div class="row" style="gap:16px;align-items:flex-start;flex-wrap:wrap">
    <div style="flex:1 1 420px;min-width:320px">
      <div class="row"><label style="margin:0;color:var(--ink)"><input type="radio" name="emK" value="offer" ${EM.kind !== 'announcement' ? 'checked' : ''}> <b>Marketing</b>: an offer or promotion (10% held back to measure, counts towards the 2-a-month email limit)</label></div>
      <div class="row"><label style="margin:0;color:var(--ink)"><input type="radio" name="emK" value="announcement" ${EM.kind === 'announcement' ? 'checked' : ''}> <b>Announcement</b>: news such as Christmas hours (everyone picked, nobody held back; unsubscribes still never emailed)</label></div>
      <label>Name (for us)</label><input id="emName" style="width:100%" value="${esc(EM.name)}" placeholder="e.g. Doona season, January">
      <div class="row"><div style="flex:1"><label>Business</label><select id="emBrand">${brands.map(b => `<option value="${b.id}" ${b.id === EM.brand_id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
        <div style="flex:1"><label>Replies go to</label><input id="emReply" value="${esc(EM.reply_to || '')}" placeholder="${esc(emReplyDefault(brands.find(b => b.id === EM.brand_id), set) || 'set one on Email setup')}"></div></div>
      <label>Subject <span class="note">{first_name} works here too</span></label><input id="emSubj" style="width:100%" value="${esc(EM.subject)}" maxlength="120">
      <label>Preview line <span class="note">the grey line after the subject in the inbox</span></label><input id="emPre" style="width:100%" value="${esc(EM.preheader || '')}" maxlength="140">
      <h3 style="margin:16px 0 6px">Content</h3><div id="emBl"></div>
      <div class="row" style="margin-top:6px">${EM_BLOCKS.map(([k, n]) => `<button class="btn ghost" style="padding:3px 9px" data-add="${k}">+ ${n}</button>`).join('')}</div>
      <p class="note">{first_name}, {store} (their usual store) and {code} (their $75 referral code) are filled in for each customer. A blank line starts a new paragraph; **like this** is bold.</p>
      <h3 style="margin:16px 0 6px">Who gets it</h3>
      <div><label>Stores</label>${retail.map(s => `<label style="display:inline-block;margin-right:8px;color:var(--ink)"><input type="checkbox" class="emSt" value="${s.id}" ${(f.stores || []).includes(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')}</div>
      <div><label>Tiers</label>${['VIP', 'Regular', 'Casual', 'Lapsed'].map(t => `<label style="display:inline-block;margin-right:8px;color:var(--ink)"><input type="checkbox" class="emTi" value="${t}" ${(f.tiers || []).includes(t) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      <div class="row"><div><label>Last order within (days)</label><input id="emMax" type="number" value="${f.max_days ?? 365}" style="width:90px"></div>
        <div><label>Has used</label><select id="emUse"><option value="">any service</option>${Object.entries(SVC_GROUPS).map(([g, n]) => `<option value="${g}" ${(f.uses || [])[0] === g ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div><label>Wedding gowns</label><select id="emWed"><option value="">everyone</option><option value="exclude" ${f.wedding === 'exclude' ? 'selected' : ''}>leave out WeddingDay customers</option><option value="only" ${f.wedding === 'only' ? 'selected' : ''}>only WeddingDay customers</option></select></div>
        <div><label>At most</label><input id="emLim" type="number" value="${f.limit ?? ''}" placeholder="no limit" style="width:100px"></div>
        <div><label>Goes out</label><input id="emStart" type="date" value="${EM.starts_on || ''}"><div class="note">blank = as soon as approved; a date = 10am that day</div></div></div>
      <label style="color:var(--ink)"><input type="checkbox" id="emSign" ${EM.include_signups ? 'checked' : ''}> Also send to people who signed up for emails but haven't ordered yet</label>
      <div class="row" style="margin-top:12px"><button class="btn ghost" id="emCount">How many?</button><button class="btn ghost" id="emPrev">Preview</button>
        <button class="btn" id="emSave">Save draft</button><span class="sp"></span><input id="emTo" placeholder="your email" value="${esc(set?.test_email || S.user?.email || '')}" style="width:190px"><button class="btn ghost" id="emTest">Send me a test</button></div>
      <div id="emMsg" class="note" style="margin-top:6px"></div>
    </div>
    <div style="flex:1 1 380px;min-width:320px"><div class="row" style="margin-bottom:6px"><b>Preview</b><span class="sp"></span><button class="btn ghost" style="padding:2px 8px" data-w="375">Phone</button><button class="btn ghost" style="padding:2px 8px" data-w="640">Desktop</button></div>
      <div class="mu" id="emPSubj" style="font-size:13px;margin-bottom:4px"></div>
      <iframe id="emFrame" style="width:375px;max-width:100%;height:720px;border:1px solid var(--line);border-radius:10px;background:#fff"></iframe></div>
    </div></div>`;
  const read = () => {
    EM.kind = box.querySelector('input[name="emK"]:checked').value; EM.name = $('#emName').value.trim(); EM.brand_id = $('#emBrand').value || null;
    EM.reply_to = $('#emReply').value.trim(); EM.subject = $('#emSubj').value; EM.preheader = $('#emPre').value; EM.starts_on = $('#emStart').value || null;
    EM.include_signups = $('#emSign').checked;
    EM.filters = { stores: [...box.querySelectorAll('.emSt:checked')].map(x => x.value), tiers: [...box.querySelectorAll('.emTi:checked')].map(x => x.value),
      max_days: +$('#emMax').value || 365, ...($('#emLim').value ? { limit: +$('#emLim').value } : {}), ...($('#emUse').value ? { uses: [$('#emUse').value], service_days: 365 } : {}), ...($('#emWed').value ? { wedding: $('#emWed').value } : {}) };
    return EM; };
  const msg = h => $('#emMsg').innerHTML = h;
  const drawBlocks = () => {
    $('#emBl').innerHTML = EM.blocks.map((b, i) => `<div class="card" style="padding:10px;margin:0 0 8px;background:var(--cloud)">
      <div class="row" style="margin-bottom:4px"><b style="font-size:13px">${(EM_BLOCKS.find(x => x[0] === b.t) || [, b.t])[1]}</b><span class="sp"></span>
        <button class="btn ghost" style="padding:0 7px" data-up="${i}" title="Move up">↑</button><button class="btn ghost" style="padding:0 7px" data-dn="${i}" title="Move down">↓</button><button class="btn ghost" style="padding:0 7px" data-rm="${i}" title="Remove">✕</button></div>
      ${b.t === 'heading' ? `<input data-i="${i}" data-k="text" style="width:100%" value="${esc(b.text || '')}">`
      : b.t === 'text' ? `<textarea data-i="${i}" data-k="text" style="width:100%;min-height:110px">${esc(b.text || '')}</textarea>`
      : b.t === 'image' ? `<div class="row"><input type="file" accept="image/*" data-up-img="${i}"><span class="note">${b.url ? 'picture added' : 'JPG or PNG, about 1200 px wide'}</span></div>
          <input data-i="${i}" data-k="alt" style="width:100%;margin-top:4px" placeholder="what the picture shows (for screen readers)" value="${esc(b.alt || '')}">
          <input data-i="${i}" data-k="link" style="width:100%;margin-top:4px" placeholder="link when tapped (optional)" value="${esc(b.link || '')}">`
      : b.t === 'offer' ? `<input data-i="${i}" data-k="title" style="width:100%" placeholder="e.g. 20% off doonas" value="${esc(b.title || '')}">
          <input data-i="${i}" data-k="text" style="width:100%;margin-top:4px" placeholder="e.g. Bring this email in before 31 January" value="${esc(b.text || '')}">
          <div class="row" style="margin-top:4px"><input data-i="${i}" data-k="code" placeholder="code (optional)" value="${esc(b.code || '')}" style="width:160px"><input data-i="${i}" data-k="note" placeholder="small print (optional)" value="${esc(b.note || '')}" style="flex:1"></div>`
      : b.t === 'button' ? `<div class="row"><input data-i="${i}" data-k="text" placeholder="button words" value="${esc(b.text || '')}" style="width:180px"><input data-i="${i}" data-k="url" placeholder="https://…" value="${esc(b.url || '')}" style="flex:1"></div>`
      : '<span class="note">a short line in the business colour</span>'}</div>`).join('');
    $('#emBl').querySelectorAll('[data-k]').forEach(x => x.oninput = () => { EM.blocks[+x.dataset.i][x.dataset.k] = x.value; });
    $('#emBl').querySelectorAll('[data-rm]').forEach(x => x.onclick = () => { EM.blocks.splice(+x.dataset.rm, 1); drawBlocks(); });
    $('#emBl').querySelectorAll('[data-up]').forEach(x => x.onclick = () => { const i = +x.dataset.up; if (i > 0) { [EM.blocks[i - 1], EM.blocks[i]] = [EM.blocks[i], EM.blocks[i - 1]]; drawBlocks(); } });
    $('#emBl').querySelectorAll('[data-dn]').forEach(x => x.onclick = () => { const i = +x.dataset.dn; if (i < EM.blocks.length - 1) { [EM.blocks[i + 1], EM.blocks[i]] = [EM.blocks[i], EM.blocks[i + 1]]; drawBlocks(); } });
    $('#emBl').querySelectorAll('[data-up-img]').forEach(x => x.onchange = async () => {
      const file = x.files[0]; if (!file) return;
      if (file.size > 4e6) { msg('<span class="err">That picture is over 4 MB. Make it smaller first.</span>'); return; }
      const path = `${S.org.id}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_').slice(-60)}`;
      msg('Uploading…');
      const { error } = await sb.storage.from('email-images').upload(path, file, { contentType: file.type, upsert: false });
      if (error) { msg(`<span class="err">${esc(error.message)}</span>`); return; }
      EM.blocks[+x.dataset.upImg].url = sb.storage.from('email-images').getPublicUrl(path).data.publicUrl; msg('Picture added.'); drawBlocks(); preview(); });
  };
  const preview = async () => {
    read();
    const { data, error } = await sb.functions.invoke('email-send', { body: { mode: 'preview', org: S.org.id, campaign: EM } });
    if (error || data?.error) { msg(`<span class="err">${esc(data?.error || error.message)}</span>`); return; }
    $('#emPSubj').textContent = 'Subject: ' + (data.subject || '(none yet)'); $('#emFrame').srcdoc = data.html;
  };
  const save = async () => {
    read(); if (!EM.name) { msg('Give it a name.'); return null; }
    const { data, error } = await sb.rpc('email_campaign_save', { p_org: S.org.id, p_id: EM.id, p: EM });
    if (error) { msg(`<span class="err">${esc(error.message)}</span>`); return null; }
    EM.id = data; return data;
  };
  drawBlocks(); preview();
  box.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { EM.blocks.push({ t: b.dataset.add }); drawBlocks(); });
  box.querySelectorAll('[data-w]').forEach(b => b.onclick = () => $('#emFrame').style.width = b.dataset.w + 'px');
  $('#emBrand').onchange = () => { $('#emReply').placeholder = emReplyDefault(brands.find(b => b.id === $('#emBrand').value), set) || 'set one on Email setup'; preview(); };
  $('#emPrev').onclick = preview;
  $('#emCount').onclick = async () => { read();
    const { data, error } = await sb.rpc('email_campaign_preview', { p_org: S.org.id, p_filters: EM.filters, p_kind: EM.kind, p_signups: EM.include_signups });
    msg(error ? `<span class="err">${esc(error.message)}</span>` : `${num(data.customers)} customers${data.signups ? ` + ${num(data.signups)} sign-ups` : ''}${data.held_back ? `, about ${num(data.held_back)} held back to measure` : ''}. (${num(data.with_email)} retail customers have an email address altogether.)`); };
  $('#emSave').onclick = async () => { if (await save()) { msg('Saved. Approve it from the list below when you\'re happy.'); mkEmail(el, EM.id); } };
  $('#emTest').onclick = async () => { const id = await save(); if (!id) return;
    const { error } = await sb.rpc('email_send_test', { p_campaign: id, p_email: $('#emTo').value });
    msg(error ? `<span class="err">${esc(error.message)}</span>` : `Test queued to ${esc($('#emTo').value)}. It arrives within 5 minutes, with [Test] on the subject.`); };
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const emReplyDefault = (b, set) => b?.reply_to || set?.reply_to || b?.email || '';

async function mkEmailSetup(el) {
  const [{ data: set }, brands, { data: subs }, { data: sup }, { data: cust }] = await Promise.all([
    sb.from('email_settings').select('*').eq('org_id', S.org.id).maybeSingle(), emBrands(),
    sb.from('email_contacts').select('id,email,first_name,mobile,store_id,source,status,customer_id,keyed_in_pos,created_at,confirmed_at').eq('org_id', S.org.id).order('created_at', { ascending: false }).limit(300),
    sb.from('email_suppression').select('*').eq('org_id', S.org.id).order('at', { ascending: false }).limit(300),
    sb.rpc('email_campaign_preview', { p_org: S.org.id, p_filters: { max_days: 365 }, p_kind: 'announcement', p_signups: false })]);
  const s = set || { mode: 'off', from_local: 'news', cap_per_month: 2, control_pct: 10 };
  const store = id => S.stores.find(x => x.id === id)?.name || '';
  const slug = S.org.slug || '';
  const link = (b, st) => `https://ops.hangr.au/join/?b=${encodeURIComponent(slug)}${b ? '&brand=' + b : ''}${st ? '&s=' + st : ''}&src=counter`;
  el.innerHTML = `<div class="card"><h2>Sending</h2>
    <p class="note">Every email goes from <b>${esc(s.from_local || 'news')}@hangr.au</b> under the business's own name and logo. Replies go to the address below (or the business's own one). ${num(cust?.customers)} customers who ordered in the last year can be emailed now.</p>
    <div class="row"><div><label>Sending</label><select id="esMode"><option value="off" ${s.mode === 'off' ? 'selected' : ''}>OFF (only tests and sign-up confirmations go)</option><option value="test" ${s.mode === 'test' ? 'selected' : ''}>Test: campaigns only to the test address</option><option value="live" ${s.mode === 'live' ? 'selected' : ''}>LIVE: campaigns go to customers</option></select></div>
      <div><label>Test address</label><input id="esTest" value="${esc(s.test_email || '')}" placeholder="you@…"></div>
      <div><label>Sent from</label><div class="row" style="gap:4px"><input id="esFrom" value="${esc(s.from_local || 'news')}" style="width:110px"><span>@hangr.au</span></div></div></div>
    <div class="row"><div><label>Replies go to (default)</label><input id="esReply" value="${esc(s.reply_to || '')}" placeholder="e.g. info@yourbusiness.com.au" style="width:260px"></div>
      <div><label>Offer emails per customer a month</label><input id="esCap" type="number" value="${s.cap_per_month}" style="width:80px"></div>
      <div><label>Held back to measure (%)</label><input id="esCtl" type="number" value="${s.control_pct}" style="width:80px"></div></div>
    <label>Footer: who it's from <span class="note">(the law needs the business identified; phone, web address or street address)</span></label><input id="esFoot" style="width:100%" value="${esc(s.footer || '')}">
    ${brands.length ? `<label>Each business's own reply-to <span class="note">(wins over the default)</span></label>${brands.map(b => `<div class="row"><span style="width:200px">${esc(b.name)}</span><input data-br="${b.id}" value="${esc(b.reply_to || '')}" placeholder="${esc(b.email || 'uses the default')}" style="width:260px"></div>`).join('')}` : ''}
    <div class="row" style="margin-top:10px"><button class="btn" id="esSave">Save</button><span id="esMsg" class="note"></span></div></div>

  <div class="card"><h2>Sign-up links <small>for the counter card, receipts and the website</small></h2>
    <p class="note">People who sign up get a confirm email first, and only count once they press it. Put the QR code on a counter card (Workroom > Designs, A6 card) or in store.</p>
    <div class="row" style="gap:18px;flex-wrap:wrap">${(brands.length ? brands : [null]).map(b => `<div style="text-align:center;max-width:220px">
      <div style="width:150px;margin:0 auto">${window.HangrDesign ? HangrDesign.qrSvg(link(b?.id)) : ''}</div>
      <div style="font-size:13px;font-weight:600;margin-top:4px">${esc(b?.name || S.org.name)}</div>
      <div class="mu" style="font-size:11px;word-break:break-all"><a href="${link(b?.id)}" target="_blank">${esc(link(b?.id))}</a></div></div>`).join('')}</div></div>

  <div class="card"><h2>Sign-ups <small>${num((subs || []).filter(x => x.status === 'confirmed').length)} confirmed</small></h2>
    <p class="note">Tick "In POS" once the email address is typed onto the customer in My Clean POS. Sign-ups with no customer match get emails only when a campaign ticks "people who signed up but haven't ordered yet".</p>
    <div class="scroll"><table><tr><th>When</th><th>Name</th><th>Email</th><th>Mobile</th><th>Store</th><th>Status</th><th>Customer</th><th>In POS</th></tr>
    ${(subs || []).map(x => `<tr><td>${new Date(x.created_at).toLocaleDateString('en-AU')}</td><td>${esc(x.first_name || '')}</td><td>${esc(x.email)}</td><td>${esc(x.mobile || '')}</td><td>${esc(store(x.store_id))}</td>
      <td>${x.status === 'confirmed' ? '<span class="chip ok">confirmed</span>' : '<span class="chip warn">not confirmed</span>'}</td>
      <td>${x.customer_id ? `<a href="#/customer/${x.customer_id}" target="_blank">matched</a>` : '<span class="mu">no match</span>'}</td>
      <td><input type="checkbox" data-kp="${x.id}" ${x.keyed_in_pos ? 'checked' : ''}></td></tr>`).join('') || '<tr><td colspan="8" class="mu">No sign-ups yet</td></tr>'}</table></div></div>

  <div class="card"><h2>Unsubscribed <small>never emailed again; texts are separate</small></h2>
    <div class="row"><input id="esSupE" placeholder="email address" style="width:260px"><button class="btn ghost" id="esSupAdd">Add to the list</button></div>
    <div class="scroll"><table><tr><th>When</th><th>Email</th><th>Why</th><th></th></tr>
    ${(sup || []).map(x => `<tr><td>${new Date(x.at).toLocaleDateString('en-AU')}</td><td>${esc(x.email)}</td><td>${esc({ unsubscribed: 'Unsubscribed', bounced: 'Address doesn\'t work', complained: 'Marked as spam', admin: 'Added by hand' }[x.reason] || x.reason)}</td>
      <td>${x.reason !== 'complained' ? `<button class="btn ghost" style="padding:2px 8px" data-un="${esc(x.email)}">Take off</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">Nobody yet</td></tr>'}</table></div></div>`;
  $('#esSave').onclick = async () => {
    const p = { mode: $('#esMode').value, test_email: $('#esTest').value, from_local: $('#esFrom').value, reply_to: $('#esReply').value, cap_per_month: +$('#esCap').value, control_pct: +$('#esCtl').value, footer: $('#esFoot').value };
    if (p.mode === 'live' && s.mode !== 'live' && !confirm('Turn email sending LIVE? Approved campaigns will go to customers.')) return;
    const { error } = await sb.rpc('email_settings_save', { p_org: S.org.id, p });
    for (const i of el.querySelectorAll('[data-br]')) { const b = brands.find(x => x.id === i.dataset.br); if ((b.reply_to || '') !== i.value.trim()) await sb.rpc('email_brand_reply_to', { p_brand: b.id, p_email: i.value.trim() }); }
    $('#esMsg').innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : 'Saved.'; if (!error) setTimeout(() => mkEmailSetup(el), 600);
  };
  el.querySelectorAll('[data-kp]').forEach(x => x.onchange = async () => { const { error } = await sb.rpc('email_contact_keyed', { p_id: x.dataset.kp, p_on: x.checked }); if (error) alert(error.message); });
  $('#esSupAdd').onclick = async () => { const { error } = await sb.rpc('email_suppress', { p_org: S.org.id, p_email: $('#esSupE').value, p_on: true }); if (error) alert(error.message); else mkEmailSetup(el); };
  el.querySelectorAll('[data-un]').forEach(x => x.onclick = async () => { if (!confirm(`Take ${x.dataset.un} off the unsubscribe list? Only do this if they've asked to get emails again.`)) return;
    const { error } = await sb.rpc('email_suppress', { p_org: S.org.id, p_email: x.dataset.un, p_on: false }); if (error) alert(error.message); else mkEmailSetup(el); });
}
