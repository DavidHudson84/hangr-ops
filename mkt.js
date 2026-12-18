/* Hangr Marketing (11 Dec 2026, migrations 0089-0090; AIOS plans/2026-12-11-hangr-marketing.md).
   Hangr runs each client's marketing. The client sees four pages (#/hm/...): things to approve, the report,
   send us photos and news, website enquiries. Hangr's own staff work across every client in the Workroom
   (#/work/...): clients, approvals, photos and news, SEO, sites. Who sees what comes from mkt_me() and the
   database policies (org_modules 'marketing'; marketing_staff or platform owner for the workroom). */

const HM_TABS = [['approvals', 'To approve'], ['report', 'Report'], ['send', 'Send us photos & news'], ['ideas', 'Blog ideas'], ['enquiries', 'Website enquiries']];
const WK_TABS = [['clients', 'Clients'], ['onboard', 'New client'], ['items', 'Approvals'], ['drops', 'Photos & news'], ['seo', 'SEO'], ['reports', 'Reports'], ['brands', 'Brand kits'], ['designs', 'Designs'], ['infographics', 'Infographics'], ['social', 'Social'], ['reels', 'Reels'], ['blog', 'Blog'], ['canva', 'Canva'], ['sites', 'Sites']];
const wkTabs = () => S.platform ? [...WK_TABS, ['sds', 'SDS library']] : WK_TABS;  // SDS library: Hangr only (sds.js)
const MK_KINDS = [['post', 'Social post'], ['sms', 'Text message'], ['email', 'Email'], ['blog', 'Blog / news'], ['signage', 'Signage'], ['website', 'Website change'], ['other', 'Other']];
const MK_STATUS = { draft: ['Draft', ''], awaiting: ['Waiting for approval', 'warn'], changes: ['Changes asked', 'bad'], approved: ['Approved', 'ok'], scheduled: ['Scheduled', 'brass'], done: ['Gone out', 'ok'], cancelled: ['Withdrawn', ''] };
const isMarketer = () => !!S.mkt?.marketer;
const isMktClient = () => (S.mkt?.client_orgs || []).includes(S.org?.id);
const canMktAct = () => (S.mkt?.actor_orgs || []).includes(S.org?.id);
const mkWhen = t => t ? new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–';
const mkDay = t => t ? new Date(t).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', year: 'numeric' }) : '–';
const mkChip = s => { const [t, c] = MK_STATUS[s] || [s, '']; return `<span class="chip ${c}">${esc(t)}</span>`; };
const mkKind = k => (MK_KINDS.find(x => x[0] === k) || [k, k])[1];
const mkErr = (el, e) => { el.innerHTML = `<div class="card err">${esc(e.message || e)}</div>`; };

async function mktLoad() {
  const { data } = await sb.rpc('mkt_me');
  S.mkt = data || {};
}

// signed links for files in the private marketing bucket
async function mkUrls(paths) {
  const p = [...new Set(paths.filter(Boolean))];
  if (!p.length) return {};
  const { data } = await sb.storage.from('marketing').createSignedUrls(p, 3600);
  return Object.fromEntries((data || []).filter(x => x.signedUrl).map(x => [x.path, x.signedUrl]));
}
const mkFiles = (files, urls) => (files || []).length ? `<div class="row" style="margin-top:8px">${files.map(f => {
  const u = urls[f.path]; const img = /\.(jpe?g|png|gif|webp|heic)$/i.test(f.name || f.path);
  if (u && /\.(mp4|mov|m4v|webm)$/i.test(f.name || f.path)) return `<video src="${u}" controls playsinline preload="metadata" style="height:220px;border-radius:6px;border:1px solid var(--line);background:#000"></video>`;
  return u ? (img ? `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="${esc(f.name)}" style="height:84px;border-radius:6px;border:1px solid var(--line)"></a>` : `<a href="${u}" target="_blank" rel="noopener">${esc(f.name)}</a>`) : `<span class="mu">${esc(f.name)}</span>`;
}).join('')}</div>` : '';
async function mkUpload(org, folder, fileList) {
  const out = [];
  for (const f of fileList) {
    if (f.size > 25 * 1024 * 1024) throw new Error(`${f.name} is over 25 MB`);
    const safe = f.name.replace(/[^\w.\-]+/g, '_').slice(-80);
    const path = `${org}/${folder}/${crypto.randomUUID()}/${safe}`;
    const { error } = await sb.storage.from('marketing').upload(path, f, { contentType: f.type || undefined });
    if (error) throw error;
    out.push({ path, name: f.name, type: f.type, size: f.size });
  }
  return out;
}

/* ================= the client's pages ================= */
async function hmView(sub = 'approvals') {
  if (!HM_TABS.some(t => t[0] === sub)) sub = 'approvals';
  app.innerHTML = `${pageHead('Hangr Marketing', HM_TABS.find(t => t[0] === sub)[1])}<div id="hm"></div>`;
  const el = $('#hm');
  return ({ approvals: hmApprovals, report: hmReport, send: hmSend, ideas: hmIdeas, enquiries: hmEnquiries })[sub](el);
}

async function hmApprovals(el) {
  const [it, st] = await Promise.all([
    sb.from('mkt_items').select('*').eq('org_id', S.org.id).order('due_at', { ascending: true, nullsFirst: false }).limit(300),
    sb.from('mkt_settings').select('*').eq('org_id', S.org.id).maybeSingle()]);
  if (it.error) return mkErr(el, it.error);
  const items = it.data || [], standing = !!st.data?.standing_approval, act = canMktAct();
  const open = items.filter(i => ['awaiting', 'changes'].includes(i.status));
  const coming = items.filter(i => ['approved', 'scheduled'].includes(i.status));
  const past = items.filter(i => ['done', 'cancelled'].includes(i.status)).reverse();
  const urls = await mkUrls(items.flatMap(i => (i.media || []).map(f => f.path)));
  const card = i => `<div class="card" style="margin-bottom:12px">
      <div class="row"><b>${esc(i.title)}</b><span class="chip">${esc(mkKind(i.kind))}</span>${mkChip(i.status)}<span class="sp"></span><span class="note">${i.due_at ? `Goes out ${mkWhen(i.due_at)}` : ''}</span></div>
      ${i.channels?.length ? `<div class="note">${esc(i.channels.join(', '))}</div>` : ''}
      ${i.body ? `<div style="white-space:pre-wrap;margin-top:8px">${esc(i.body)}</div>` : ''}
      ${mkFiles(i.media, urls)}
      ${i.client_note ? `<p class="note">Your note: ${esc(i.client_note)}</p>` : ''}
      ${act && ['awaiting', 'changes', 'approved'].includes(i.status) ? `<div class="row" style="margin-top:10px">
        <button class="btn" data-ok="${i.id}">Approve</button>
        <input data-note="${i.id}" placeholder="What should change?" style="flex:1;min-width:200px">
        <button class="btn ghost" data-ch="${i.id}">Ask for changes</button></div>` : ''}</div>`;
  el.innerHTML = `
    <div class="card" style="margin-bottom:14px"><div class="row"><div><b>Standing approval</b>
      <div class="note">${standing ? 'On: Hangr sends your texts, emails and posts without asking each time. You can still see everything here and ask for changes.' : 'Off: nothing goes to your customers or your pages until you approve it here.'}</div></div>
      <span class="sp"></span>${act ? `<button class="btn ghost" id="hmStand">${standing ? 'Turn standing approval off' : 'Turn standing approval on'}</button>` : ''}</div></div>
    <h2>Waiting for you (${open.length})</h2>
    ${open.length ? open.map(card).join('') : '<p class="note">Nothing waiting. Hangr will let you know when the next month is ready.</p>'}
    <h2 style="margin-top:18px">Coming up</h2>
    ${coming.length ? coming.map(card).join('') : '<p class="note">Nothing approved and waiting to go out.</p>'}
    ${past.length ? `<h2 style="margin-top:18px">Gone out</h2><div class="card scroll"><table><tr><th>When</th><th>What</th><th>Title</th><th>Status</th></tr>
      ${past.slice(0, 60).map(i => `<tr><td>${mkDay(i.due_at || i.updated_at)}</td><td>${esc(mkKind(i.kind))}</td><td>${esc(i.title)}</td><td>${mkChip(i.status)}</td></tr>`).join('')}</table></div>` : ''}`;
  const decide = async (id, d) => {
    const note = el.querySelector(`[data-note="${id}"]`)?.value || '';
    if (d === 'changes' && !note.trim()) { alert('Say what should change.'); return; }
    const { error } = await sb.rpc('mkt_decide', { p_item: id, p_decision: d, p_note: note });
    if (error) return alert(error.message);
    hmApprovals(el);
  };
  el.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => decide(b.dataset.ok, 'approved'));
  el.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => decide(b.dataset.ch, 'changes'));
  const sb1 = $('#hmStand');
  if (sb1) sb1.onclick = async () => {
    if (!standing && !confirm('Let Hangr send texts, emails and posts without asking you each time?')) return;
    const { error } = await sb.rpc('mkt_set_standing', { p_org: S.org.id, p_on: !standing });
    if (error) return alert(error.message);
    hmApprovals(el);
  };
}

async function seoTrend(org) {
  const [s, a] = await Promise.all([
    sb.from('mkt_sites').select('*').eq('org_id', org).eq('active', true).order('url'),
    sb.from('mkt_seo_audits').select('id,site_id,run_at,score,grade,categories,source').eq('org_id', org).order('run_at', { ascending: true })]);
  return { sites: s.data || [], audits: a.data || [] };
}
const seoBars = list => `<div style="display:flex;gap:4px;align-items:flex-end;height:70px;margin:8px 0">${list.slice(-12).map(a => `<div title="${mkDay(a.run_at)}: ${a.score}" style="flex:1;max-width:34px;background:var(--bar);height:${Math.max(4, a.score * 0.7)}px;border-radius:3px 3px 0 0;position:relative"><span style="position:absolute;top:-16px;left:0;right:0;text-align:center;font-size:11px">${Math.round(a.score)}</span></div>`).join('')}</div>`;

async function hmReport(el) {
  const [rp, seo] = await Promise.all([
    sb.from('mkt_reports').select('id,month,title,sent_at').eq('org_id', S.org.id).not('published_at', 'is', null).order('month', { ascending: false }),
    seoTrend(S.org.id)]);
  if (rp.error) return mkErr(el, rp.error);
  const reps = rp.data || [];
  el.innerHTML = `<div class="grid g2">
    <div class="card"><h2>Monthly reports</h2>
      ${reps.length ? `<table><tr><th>Month</th><th>Report</th></tr>${reps.map(r => `<tr class="click" data-rep="${r.id}"><td>${new Date(r.month + 'T00:00:00').toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}</td><td>${esc(r.title || 'Marketing report')}</td></tr>`).join('')}</table>`
        : '<p class="note">Your first monthly report arrives early next month: texts and emails sent, customers who came back because of them, extra sales against what it cost, your Google search results, reviews and website enquiries.</p>'}
    </div>
    <div class="card"><h2>Google search health</h2>
      ${seo.sites.length ? seo.sites.map(s => { const l = seo.audits.filter(a => a.site_id === s.id); const last = l[l.length - 1];
        return `<div style="margin-bottom:12px"><div class="row"><b>${esc(s.label || s.url)}</b><span class="sp"></span>${last ? `<b style="font-size:20px">${Math.round(last.score)}</b><span class="mu">/100</span>` : '<span class="note">first check due</span>'}</div>
          ${l.length ? seoBars(l) : ''}${last ? `<div class="note">Checked ${mkDay(last.run_at)}: ${esc(last.grade || '')}. Hangr works through the fixes each month.</div>` : ''}</div>`; }).join('')
        : '<p class="note">Hangr checks your website once a month once it is set up.</p>'}
    </div></div>
    <div id="hmRep"></div>`;
  el.querySelectorAll('[data-rep]').forEach(tr => tr.onclick = async () => {
    const { data } = await sb.from('mkt_reports').select('html,title').eq('id', tr.dataset.rep).single();
    const box = $('#hmRep'); box.innerHTML = '<div class="card" style="margin-top:14px"><iframe id="hmFrame" style="width:100%;height:900px;border:0"></iframe></div>';
    $('#hmFrame').srcdoc = data?.html || '<p>Not ready yet.</p>';
  });
}

async function hmSend(el) {
  const { data, error } = await sb.from('mkt_dropbox').select('*').eq('org_id', S.org.id).order('created_at', { ascending: false }).limit(60);
  if (error) return mkErr(el, error);
  const urls = await mkUrls((data || []).flatMap(d => (d.files || []).map(f => f.path)));
  const act = canMktAct() || isMarketer();
  el.innerHTML = `${act ? `<div class="card" style="margin-bottom:14px"><h2>Send us something</h2>
      <p class="note">Photos of your shop, staff, a great before-and-after, a new service, a price change, an award, a community event. Hangr turns them into posts, blogs and signs.</p>
      <textarea id="hsNote" placeholder="What's the news? Anything we should say or not say?"></textarea>
      <div class="row" style="margin-top:8px"><input type="file" id="hsFiles" multiple accept="image/*,application/pdf,video/*"><span class="sp"></span><button class="btn" id="hsGo">Send to Hangr</button></div>
      <p class="note" id="hsMsg"></p></div>` : ''}
    <h2>Sent so far</h2>
    ${(data || []).length ? data.map(d => `<div class="card" style="margin-bottom:10px"><div class="row"><b>${mkWhen(d.created_at)}</b><span class="mu">${esc(d.created_by_email || '')}</span><span class="sp"></span>
        <span class="chip ${d.status === 'used' ? 'ok' : d.status === 'new' ? 'brass' : ''}">${d.status === 'used' ? 'Used' : d.status === 'new' ? 'With Hangr' : 'Filed'}</span></div>
        ${d.note ? `<div style="white-space:pre-wrap;margin-top:6px">${esc(d.note)}</div>` : ''}${mkFiles(d.files, urls)}
        ${d.used_note ? `<p class="note">Hangr: ${esc(d.used_note)}</p>` : ''}</div>`).join('') : '<p class="note">Nothing sent yet.</p>'}`;
  const go = $('#hsGo');
  if (go) go.onclick = async () => {
    const msg = $('#hsMsg'), files = [...$('#hsFiles').files], note = $('#hsNote').value;
    if (!note.trim() && !files.length) { msg.textContent = 'Add a note or a photo.'; return; }
    go.disabled = true; msg.textContent = files.length ? `Uploading ${files.length} file(s)…` : 'Sending…';
    try {
      const up = await mkUpload(S.org.id, 'drop', files);
      const { error } = await sb.rpc('mkt_drop', { p_org: S.org.id, p_note: note, p_files: up });
      if (error) throw error;
      hmSend(el);
    } catch (e) { msg.textContent = e.message || e; go.disabled = false; }
  };
}

async function hmEnquiries(el) {
  const { data, error } = await sb.from('mkt_enquiries').select('*').eq('org_id', S.org.id).order('created_at', { ascending: false }).limit(200);
  if (error) return mkErr(el, error);
  const rows = data || [], act = canMktAct() || isMarketer();
  el.innerHTML = rows.length ? `<div class="card scroll"><table><tr><th>When</th><th>Name</th><th>Phone</th><th>Email</th><th>Message</th><th>Done</th></tr>
    ${rows.map(r => `<tr><td>${mkWhen(r.created_at)}</td><td>${esc(r.name)}</td><td>${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : ''}</td><td>${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}</td>
      <td style="white-space:pre-wrap;max-width:420px">${esc(r.message)}</td><td>${act ? `<input type="checkbox" data-done="${r.id}" ${r.status === 'done' ? 'checked' : ''}>` : (r.status === 'done' ? 'Yes' : '')}</td></tr>`).join('')}</table></div>`
    : '<div class="card"><p class="note">Enquiries from your website land here, and are emailed to you as they come in. None yet.</p></div>';
  el.querySelectorAll('[data-done]').forEach(c => c.onchange = async () => {
    const { error } = await sb.rpc('mkt_enquiry_done', { p_id: c.dataset.done, p_done: c.checked });
    if (error) { alert(error.message); c.checked = !c.checked; }
  });
}

/* ================= Hangr's workroom ================= */
async function workView(sub = 'clients', arg) {
  if (!wkTabs().some(t => t[0] === sub)) sub = 'clients';
  app.innerHTML = `${pageHead('Workroom', wkTabs().find(t => t[0] === sub)[1])}<div id="wk"></div>`;
  const el = $('#wk');
  const { data: clients, error } = await sb.rpc('mkt_workroom');
  if (error) return mkErr(el, error);
  S.mkClients = clients || [];
  return ({ clients: wkClients, items: wkItems, drops: wkDrops, seo: wkSeo, reports: wkReports, brands: wkBrands, designs: wkDesigns, infographics: wkInfographics, social: wkSocial, reels: wkReels, blog: wkBlog, canva: wkCanva, sites: wkSites, onboard: wkOnboard, sds: wkSds })[sub](el, arg);
}
const wkName = id => (S.mkClients.find(c => c.org_id === id) || {}).name || '–';
const wkOrgSel = (id, sel, all = true) => `<select id="${id}">${all ? '<option value="">All clients</option>' : ''}${S.mkClients.map(c => `<option value="${c.org_id}" ${c.org_id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;

async function wkClients(el) {
  const cs = S.mkClients;
  el.innerHTML = `<div class="card scroll"><table><tr><th>Client</th><th>Level</th><th>Standing approval</th><th>Waiting on client</th><th>Changes asked</th><th>Our drafts</th><th>New photos & news</th><th>New enquiries</th><th>SEO</th></tr>
    ${cs.map(c => `<tr><td><a href="#/work/items/${c.org_id}">${esc(c.name)}</a></td><td>${esc(c.level || '')}</td><td>${c.standing ? '<span class="chip ok">On</span>' : 'Off'}</td>
      <td>${c.awaiting || ''}</td><td>${c.changes ? `<span class="chip bad">${c.changes}</span>` : ''}</td><td>${c.drafts || ''}</td>
      <td>${c.new_drops ? `<a href="#/work/drops/${c.org_id}"><span class="chip brass">${c.new_drops}</span></a>` : ''}</td><td>${c.new_enquiries || ''}</td>
      <td>${(c.sites || []).map(s => `<a href="#/work/seo/${s.id}">${esc(s.label || s.url)}</a> ${s.score != null ? `<b>${Math.round(s.score)}</b>${s.prev != null ? ` <span class="${s.score >= s.prev ? 'up' : 'dn'}">${s.score >= s.prev ? '+' : ''}${Math.round(s.score - s.prev)}</span>` : ''}` : '<span class="mu">no audit</span>'}`).join('<br>')}</td></tr>`).join('')}
    </table></div>
    <p class="note">A business becomes a client when the marketing module is switched on for it (ask Claude: one row in org_modules). Its owner and admins then see Hangr Marketing in their Ops menu; add a "Marketing contact" login in Admin > People for someone who should see only those pages.</p>`;
}

async function wkItems(el, orgArg) {
  const f = { org: orgArg || '', status: 'open' };
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>New item for a client</h2>
      <div class="row">${wkOrgSel('wiOrg', orgArg || S.mkClients[0]?.org_id, false)}<select id="wiKind">${MK_KINDS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
        <input id="wiTitle" placeholder="Title, e.g. Doona season post" style="flex:1;min-width:220px"></div>
      <textarea id="wiBody" placeholder="The words: caption, text message, email copy or what the sign says" style="margin-top:8px"></textarea>
      <div class="row" style="margin-top:8px"><input id="wiCh" placeholder="Where: facebook, instagram, google" style="min-width:240px">
        <label class="note">Goes out <input id="wiDue" type="datetime-local"></label><input type="file" id="wiFiles" multiple></div>
      <div class="row" style="margin-top:8px"><button class="btn ghost" data-save="draft">Save as draft</button><button class="btn" data-save="awaiting">Send to client to approve</button>
        <button class="btn ghost" data-save="approved" title="Only for clients with standing approval on">Approved (standing approval)</button><span class="note" id="wiMsg"></span></div></div>
    <div class="row" style="margin-bottom:10px">${wkOrgSel('wiF', f.org)}<div class="seg" id="wiSt">${[['open', 'Open'], ['draft', 'Drafts'], ['awaiting', 'Waiting'], ['changes', 'Changes asked'], ['coming', 'Approved / scheduled'], ['past', 'Gone out']].map(([k, t]) => `<button data-st="${k}" class="${k === f.status ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div id="wiList"></div>`;
  const list = $('#wiList');
  const load = async () => {
    let q = sb.from('mkt_items').select('*').order('due_at', { ascending: true, nullsFirst: false }).limit(400);
    if (f.org) q = q.eq('org_id', f.org);
    const want = { open: ['draft', 'awaiting', 'changes', 'approved', 'scheduled'], coming: ['approved', 'scheduled'], past: ['done', 'cancelled'] }[f.status] || [f.status];
    q = q.in('status', want);
    const { data, error } = await q;
    if (error) return mkErr(list, error);
    const urls = await mkUrls((data || []).flatMap(i => (i.media || []).map(x => x.path)));
    list.innerHTML = (data || []).length ? data.map(i => `<div class="card" style="margin-bottom:10px">
        <div class="row"><b>${esc(wkName(i.org_id))}</b><span class="chip">${esc(mkKind(i.kind))}</span><b>${esc(i.title)}</b>${mkChip(i.status)}<span class="sp"></span><span class="note">${i.due_at ? mkWhen(i.due_at) : 'no date'}</span></div>
        ${i.body ? `<div style="white-space:pre-wrap;margin-top:6px">${esc(i.body)}</div>` : ''}${mkFiles(i.media, urls)}
        ${i.client_note ? `<div class="card alert" style="margin-top:8px">Client: ${esc(i.client_note)}</div>` : ''}
        <div class="row" style="margin-top:8px"><select data-set="${i.id}">${Object.entries(MK_STATUS).map(([k, [t]]) => `<option value="${k}" ${k === i.status ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <button class="btn ghost sm" data-edit="${i.id}">Edit words</button><button class="btn ghost sm" data-del="${i.id}" ${i.status === 'draft' ? '' : 'hidden'}>Delete draft</button></div></div>`).join('')
      : '<p class="note">Nothing here.</p>';
    list.querySelectorAll('[data-set]').forEach(s => s.onchange = async () => {
      const { error } = await sb.from('mkt_items').update({ status: s.value, updated_at: new Date().toISOString() }).eq('id', s.dataset.set);
      if (error) alert(error.message); load();
    });
    list.querySelectorAll('[data-edit]').forEach(b => b.onclick = async () => {
      const it = data.find(x => x.id === b.dataset.edit);
      const body = prompt('Words', it.body || ''); if (body == null) return;
      const back = ['approved', 'changes'].includes(it.status) && confirm('Send it back to the client to approve again?');
      const { error } = await sb.from('mkt_items').update({ body, updated_at: new Date().toISOString(), ...(back ? { status: 'awaiting' } : {}) }).eq('id', it.id);
      if (error) alert(error.message); load();
    });
    list.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!confirm('Delete this draft?')) return;
      const { error } = await sb.from('mkt_items').delete().eq('id', b.dataset.del).eq('status', 'draft');
      if (error) alert(error.message); load();
    });
  };
  $('#wiF').onchange = e => { f.org = e.target.value; load(); };
  $('#wiSt').onclick = e => { const b = e.target.closest('[data-st]'); if (!b) return; f.status = b.dataset.st; $('#wiSt').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); load(); };
  el.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const msg = $('#wiMsg'), org = $('#wiOrg').value, title = $('#wiTitle').value.trim();
    if (!title) { msg.textContent = 'Give it a title.'; return; }
    const st = b.dataset.save, client = S.mkClients.find(c => c.org_id === org);
    if (st === 'approved' && !client?.standing) { msg.textContent = `${client?.name || 'This client'} hasn't turned standing approval on, so send it to them to approve.`; return; }
    b.disabled = true; msg.textContent = 'Saving…';
    try {
      const media = await mkUpload(org, 'items', [...$('#wiFiles').files]);
      const due = $('#wiDue').value ? new Date($('#wiDue').value).toISOString() : null;
      const { error } = await sb.from('mkt_items').insert({ org_id: org, kind: $('#wiKind').value, title, body: $('#wiBody').value || null, media, due_at: due, status: st,
        channels: $('#wiCh').value.split(',').map(x => x.trim()).filter(Boolean) });
      if (error) throw error;
      ['wiTitle', 'wiBody', 'wiCh', 'wiDue'].forEach(id => $('#' + id).value = ''); $('#wiFiles').value = '';
      msg.textContent = st === 'awaiting' ? 'Sent to the client.' : 'Saved.'; load();
    } catch (e) { msg.textContent = e.message || e; }
    b.disabled = false;
  });
  load();
}

async function wkDrops(el, orgArg) {
  let q = sb.from('mkt_dropbox').select('*').order('created_at', { ascending: false }).limit(200);
  if (orgArg) q = q.eq('org_id', orgArg);
  const { data, error } = await q;
  if (error) return mkErr(el, error);
  const urls = await mkUrls((data || []).flatMap(d => (d.files || []).map(f => f.path)));
  el.innerHTML = `<div class="row" style="margin-bottom:10px">${wkOrgSel('wdF', orgArg || '')}</div>
    ${(data || []).length ? data.map(d => `<div class="card" style="margin-bottom:10px"><div class="row"><b>${esc(wkName(d.org_id))}</b><span class="mu">${mkWhen(d.created_at)} · ${esc(d.created_by_email || '')}</span><span class="sp"></span>
        <select data-st="${d.id}">${[['new', 'New'], ['used', 'Used'], ['archived', 'Filed']].map(([k, t]) => `<option value="${k}" ${k === d.status ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      ${d.note ? `<div style="white-space:pre-wrap;margin-top:6px">${esc(d.note)}</div>` : ''}${mkFiles(d.files, urls)}
      <div class="row" style="margin-top:6px"><input data-un="${d.id}" value="${esc(d.used_note || '')}" placeholder="Note to the client, e.g. used in the 14 Jan post" style="flex:1"><button class="btn ghost sm" data-sv="${d.id}">Save note</button></div></div>`).join('')
      : '<p class="note">Nothing sent in yet.</p>'}`;
  $('#wdF').onchange = e => { location.hash = e.target.value ? `#/work/drops/${e.target.value}` : '#/work/drops'; };
  el.querySelectorAll('[data-st]').forEach(s => s.onchange = async () => { const { error } = await sb.from('mkt_dropbox').update({ status: s.value }).eq('id', s.dataset.st); if (error) alert(error.message); });
  el.querySelectorAll('[data-sv]').forEach(b => b.onclick = async () => {
    const v = el.querySelector(`[data-un="${b.dataset.sv}"]`).value;
    const { error } = await sb.from('mkt_dropbox').update({ used_note: v || null }).eq('id', b.dataset.sv);
    b.textContent = error ? 'Failed' : 'Saved';
  });
}

async function wkSeo(el, siteArg) {
  const sites = S.mkClients.flatMap(c => (c.sites || []).map(s => ({ ...s, org: c.name })));
  if (!sites.length) { el.innerHTML = '<p class="note">No sites yet. Add one under Sites.</p>'; return; }
  const site = sites.find(s => s.id === siteArg) || sites[0];
  const { data: aud, error } = await sb.from('mkt_seo_audits').select('*').eq('site_id', site.id).order('run_at', { ascending: true });
  if (error) return mkErr(el, error);
  const last = aud[aud.length - 1];
  const done = last?.fixes_done || {};
  const issues = Object.entries(last?.issues || {}).flatMap(([cat, list]) => (list || []).map((t, n) => ({ cat, t, key: `${cat}:${n}:${String(t).slice(0, 40)}` })));
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><select id="wsSite">${sites.map(s => `<option value="${s.id}" ${s.id === site.id ? 'selected' : ''}>${esc(s.org)}: ${esc(s.label || s.url)}</option>`).join('')}</select>
      <a href="${esc(site.url)}" target="_blank" rel="noopener">${esc(site.url)}</a><span class="sp"></span>
      ${site.requested_at ? `<span class="chip brass">Audit asked for ${mkWhen(site.requested_at)}: runs at the next 8am or 2pm</span>` : '<button class="btn ghost" id="wsRun">Run an audit now</button>'}</div>
    ${last ? `<div class="grid g2">
      <div class="card"><h2>Score</h2><div class="row"><b style="font-size:30px">${Math.round(last.score)}</b><span class="mu">/100 · ${esc(last.grade || '')} · ${mkDay(last.run_at)} · ${last.pages || '?'} pages · ${last.source === 'laptop' ? 'laptop audit' : 'hosted audit'}</span></div>${seoBars(aud)}</div>
      <div class="card"><h2>By category</h2><table><tr><th>Category</th><th>Weight</th><th>Score</th></tr>${Object.entries(last.categories || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.weight}%</td><td>${v.score}</td></tr>`).join('')}</table></div></div>
      <div class="card" style="margin-top:14px"><h2>Fixes from the latest audit</h2>
        ${issues.length ? `<table><tr><th>Done</th><th>Area</th><th>Fix</th></tr>${issues.map(i => `<tr><td><input type="checkbox" data-fix="${esc(i.key)}" ${done[i.key] ? 'checked' : ''}></td><td>${esc(i.cat)}</td><td style="max-width:760px;overflow-wrap:anywhere">${esc(String(i.t).slice(0, 600))}</td></tr>`).join('')}</table>` : '<p class="note">No issues listed.</p>'}
      </div>
      ${last.report_md ? `<details class="card" style="margin-top:14px"><summary>Full report text</summary><pre style="white-space:pre-wrap;font-size:12.5px">${esc(last.report_md)}</pre></details>` : ''}`
      : '<p class="note">No audit yet for this site.</p>'}`;
  $('#wsSite').onchange = e => { location.hash = `#/work/seo/${e.target.value}`; };
  const run = $('#wsRun');
  if (run) run.onclick = async () => { const { error } = await sb.from('mkt_sites').update({ requested_at: new Date().toISOString() }).eq('id', site.id); if (error) return alert(error.message); workView('seo', site.id); };
  el.querySelectorAll('[data-fix]').forEach(c => c.onchange = async () => {
    const fx = { ...(last.fixes_done || {}) };
    if (c.checked) fx[c.dataset.fix] = { by: S.user.email, at: new Date().toISOString() }; else delete fx[c.dataset.fix];
    const { error } = await sb.from('mkt_seo_audits').update({ fixes_done: fx }).eq('id', last.id);
    if (error) { alert(error.message); c.checked = !c.checked; } else last.fixes_done = fx;
  });
}

async function wkSites(el) {
  const { data, error } = await sb.from('mkt_sites').select('*').order('url');
  if (error) return mkErr(el, error);
  el.innerHTML = `<div class="card scroll"><table><tr><th>Client</th><th>Site</th><th>Name</th><th>Monthly audit</th><th>Audit day</th><th>Pages</th><th>Active</th><th></th></tr>
    ${(data || []).map(s => `<tr data-id="${s.id}"><td>${esc(wkName(s.org_id))}</td><td><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></td>
      <td><input data-f="label" value="${esc(s.label || '')}" style="width:160px"></td><td><input type="checkbox" data-f="audit" ${s.audit ? 'checked' : ''}></td>
      <td><input type="number" min="1" max="28" data-f="audit_day" value="${s.audit_day}" style="width:60px"></td><td><input type="number" min="10" max="1000" data-f="max_pages" value="${s.max_pages}" style="width:70px"></td>
      <td><input type="checkbox" data-f="active" ${s.active ? 'checked' : ''}></td><td><button class="btn ghost sm" data-save>Save</button></td></tr>`).join('')}</table></div>
    <div class="card" style="margin-top:14px"><h2>Add a site</h2><div class="row">${wkOrgSel('wsOrg', S.mkClients[0]?.org_id, false)}<input id="wsUrl" placeholder="https://example.com.au" style="min-width:260px"><input id="wsLabel" placeholder="Name"><button class="btn" id="wsAdd">Add site</button><span class="note" id="wsMsg"></span></div>
      <p class="note">Each site is audited once a month on its audit day (8am), by the hangr-workers GitHub Action.</p></div>`;
  el.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const tr = b.closest('tr'), v = k => tr.querySelector(`[data-f="${k}"]`);
    const { error } = await sb.from('mkt_sites').update({ label: v('label').value || null, audit: v('audit').checked, audit_day: +v('audit_day').value || 1, max_pages: +v('max_pages').value || 300, active: v('active').checked }).eq('id', tr.dataset.id);
    b.textContent = error ? 'Failed' : 'Saved'; if (error) alert(error.message);
  });
  $('#wsAdd').onclick = async () => {
    let url = $('#wsUrl').value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+\.[^\s]+$/.test(url)) { $('#wsMsg').textContent = 'Type the full address, starting https://'; return; }
    const { error } = await sb.from('mkt_sites').insert({ org_id: $('#wsOrg').value, url, label: $('#wsLabel').value || null, requested_at: new Date().toISOString() });
    if (error) { $('#wsMsg').textContent = error.message; return; }
    workView('sites');
  };
}


/* ---------- monthly reports (plan step 2): drafted on the 2nd, Hangr adds its words, then publishes ---------- */
async function mkFn(body) {
  const { data, error } = await sb.functions.invoke('mkt-report', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (_) { /* keep */ } throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
const mkMonth = m => new Date(m + 'T00:00:00').toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
// last calendar month in Melbourne time: read today's Melbourne year and month as text, never through UTC
function mkLastMonth() { const [y, m] = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' }).split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; }

async function wkReports(el, repArg) {
  const { data, error } = await sb.from('mkt_reports').select('id,org_id,month,title,summary,published_at,sent_at,sent_to,updated_at,created_at').order('month', { ascending: false }).order('created_at', { ascending: false }).limit(200);
  if (error) return mkErr(el, error);
  const reps = data || [];
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>Build a report</h2>
      <div class="row">${wkOrgSel('wrOrg', S.mkClients[0]?.org_id, false)}<input type="month" id="wrMonth" value="${mkLastMonth()}"><button id="wrBuild">Build draft</button><span id="wrMsg" class="note"></span></div>
      <p class="note">Drafts for every client are made by themselves on the 2nd of each month, and you get an email. Clients see a report only once you publish it.</p></div>
    <div class="card scroll"><table><tr><th>Month</th><th>Client</th><th>Status</th><th>Emailed to</th><th>Last built</th></tr>
      ${reps.map(r => `<tr class="click" data-r="${r.id}"><td>${mkMonth(r.month)}</td><td>${esc(wkName(r.org_id))}</td>
        <td>${r.published_at ? `<span class="chip ok">Published ${mkDay(r.published_at)}</span>` : `<span class="chip warn">Draft</span>`}${r.summary ? '' : ' <span class="mu">no words yet</span>'}</td>
        <td>${(r.sent_to || []).map(esc).join(', ') || '<span class="mu">–</span>'}</td><td>${mkWhen(r.updated_at || r.created_at)}</td></tr>`).join('') || '<tr><td colspan="5" class="mu">No reports yet.</td></tr>'}
    </table></div><div id="wrEd"></div>`;
  $('#wrBuild').onclick = async () => {
    const b = $('#wrBuild'); b.disabled = true; $('#wrMsg').textContent = 'Building…';
    try { const r = await mkFn({ mode: 'build', org_id: $('#wrOrg').value, month: $('#wrMonth').value + '-01' }); location.hash = `#/work/reports/${r.id}`; if (repArg === r.id) wkReports(el, r.id); }
    catch (e) { $('#wrMsg').textContent = e.message; b.disabled = false; }
  };
  el.querySelectorAll('[data-r]').forEach(tr => tr.onclick = () => { location.hash = `#/work/reports/${tr.dataset.r}`; });
  if (repArg) wkReportEdit($('#wrEd'), reps.find(r => r.id === repArg));
}

async function wkReportEdit(box, r) {
  if (!r) return;
  const [{ data: full }, { data: ms }] = await Promise.all([
    sb.from('mkt_reports').select('html').eq('id', r.id).single(),
    sb.from('mkt_settings').select('report_to').eq('org_id', r.org_id).maybeSingle()]);
  box.innerHTML = `<div class="card" style="margin-top:14px"><h2>${esc(wkName(r.org_id))}: ${mkMonth(r.month)}</h2>
      <label>Our words at the top (what we did, what worked, what's next). Plain sentences; a blank line starts a new paragraph.
        <textarea id="weSum" style="min-height:130px">${esc(r.summary || '')}</textarea></label>
      <label>Email the report to (commas between addresses)<input id="weTo" value="${esc((ms?.report_to || []).join(', '))}" placeholder="owner@theirbusiness.com.au"></label>
      <div class="row" style="margin-top:8px"><button id="weSave">Save and rebuild</button><button id="weTest" class="ghost">Send me a test</button>
        <span class="sp"></span>${r.published_at && !r.sent_at ? '' : ''}<label class="row" style="gap:6px;margin:0"><input type="checkbox" id="weMail" checked style="width:auto">email it</label>
        <button id="wePub" class="primary">${r.published_at ? 'Publish again' : 'Publish'}</button></div>
      <div id="weMsg" class="note" style="margin-top:6px">${r.published_at ? `Published ${mkWhen(r.published_at)}${r.sent_to?.length ? `, emailed to ${r.sent_to.map(esc).join(', ')}` : ''}. Rebuilding changes what the client sees.` : 'Draft: the client can’t see it yet.'}</div>
      <iframe id="weFrame" style="width:100%;height:1100px;border:1px solid var(--line);border-radius:8px;margin-top:12px;background:#fff"></iframe></div>`;
  $('#weFrame').srcdoc = full?.html || '';
  const msg = t => { $('#weMsg').textContent = t; };
  const saveTo = async () => {
    const to = $('#weTo').value.split(/[,;\s]+/).map(x => x.trim()).filter(x => /@/.test(x));
    const { error } = await sb.from('mkt_settings').upsert({ org_id: r.org_id, report_to: to }, { onConflict: 'org_id' });
    if (error) throw error; return to;
  };
  const rebuild = async () => {
    if (r.published_at && !confirm('This report is already published. Rebuild it? The client will see the new version.')) return null;
    const out = await mkFn({ mode: 'build', org_id: r.org_id, month: r.month, summary: $('#weSum').value, force: true });
    $('#weFrame').srcdoc = out.html; return out;
  };
  $('#weSave').onclick = async () => { try { msg('Saving…'); await saveTo(); if (await rebuild()) msg('Saved and rebuilt.'); } catch (e) { msg(e.message); } };
  $('#weTest').onclick = async () => { try { msg('Sending…'); await saveTo(); await rebuild(); const o = await mkFn({ mode: 'test', id: r.id }); msg(`Test sent to ${o.to.join(', ')}.`); } catch (e) { msg(e.message); } };
  $('#wePub').onclick = async () => {
    try {
      const to = await saveTo(), mail = $('#weMail').checked;
      if (!confirm(`Publish ${mkMonth(r.month)} for ${wkName(r.org_id)}?${mail && to.length ? `\nIt will be emailed to ${to.join(', ')}.` : '\nNo email will go out.'}`)) return;
      msg('Publishing…');
      if (!r.published_at || confirm('Rebuild with the latest figures before publishing?')) await mkFn({ mode: 'build', org_id: r.org_id, month: r.month, summary: $('#weSum').value, force: true });
      const o = await mkFn({ mode: 'publish', id: r.id, email: mail });
      msg(`Published${o.emailed?.length ? `, emailed to ${o.emailed.join(', ')}` : ''}${o.error ? `. Email failed: ${o.error}` : '.'}`);
      setTimeout(() => workView('reports', r.id), 1200);
    } catch (e) { msg(e.message); }
  };
}

/* ================= brand kits and designs (step 3) =================
   Templates live in design/templates.js (HangrDesign), shared with the hangr-workers renderer. */
const BR_COLOURS = [['primary', 'Main colour'], ['accent', 'Accent (offers, lines)'], ['ink', 'Text'], ['paper', 'Background']];
const brLogoMax = 400 * 1024;
const readDataUrl = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
const dsFrame = (box, html, w, h, maxW) => {
  const s = Math.min(1, maxW / w);
  box.innerHTML = `<div style="width:${Math.round(w * s)}px;height:${Math.round(h * s)}px;overflow:hidden;border:1px solid var(--line);border-radius:6px;background:#fff">
    <iframe style="width:${w}px;height:${h}px;border:0;transform:scale(${s});transform-origin:0 0"></iframe></div>`;
  box.querySelector('iframe').srcdoc = html;
};
function dsPrint(html) {
  const w = window.open('', '_blank'); if (!w) return alert('Allow pop-ups to print.');
  w.document.write(html.replace('</body>', '<script>document.fonts.ready.then(()=>setTimeout(()=>print(),300))<\/script></body>')); w.document.close();
}

async function wkBrands(el, brandArg) {
  const { data, error } = await sb.from('mkt_brands').select('id,org_id,name,colours,active,updated_at').order('name');
  if (error) return mkErr(el, error);
  const list = data || [];
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>Brand kits</h2>
      <p class="note">One kit per brand. A client can have more than one (Master Dry Cleaners and Dr Drapes are both under MDC). Every design uses its brand's logos, colours and fonts.</p>
      <div class="row">${wkOrgSel('bkOrg', S.mkClients[0]?.org_id, false)}<input id="bkName" placeholder="Brand name"><button class="btn" id="bkAdd">Add brand</button></div></div>
    <div class="card scroll"><table><tr><th>Brand</th><th>Client</th><th>Colours</th><th>Last changed</th></tr>
      ${list.map(b => `<tr class="click" data-b="${b.id}"><td>${esc(b.name)}${b.active ? '' : ' <span class="mu">(not in use)</span>'}</td><td>${esc(wkName(b.org_id))}</td>
        <td>${BR_COLOURS.map(([k]) => `<span title="${k}" style="display:inline-block;width:18px;height:18px;border-radius:4px;border:1px solid var(--line);background:${esc(b.colours?.[k] || '#fff')}"></span>`).join(' ')}</td><td>${mkWhen(b.updated_at)}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">No brands yet.</td></tr>'}
    </table></div><div id="bkEd"></div>`;
  $('#bkAdd').onclick = async () => {
    const name = $('#bkName').value.trim(); if (!name) return;
    const { data: b, error: e } = await sb.from('mkt_brands').insert({ org_id: $('#bkOrg').value, name }).select('id').single();
    if (e) return alert(e.message); location.hash = `#/work/brands/${b.id}`;
  };
  el.querySelectorAll('[data-b]').forEach(tr => tr.onclick = () => { location.hash = `#/work/brands/${tr.dataset.b}`; });
  if (brandArg) wkBrandEdit($('#bkEd'), brandArg);
}

async function wkBrandEdit(box, id) {
  const { data: b, error } = await sb.from('mkt_brands').select('*').eq('id', id).single();
  if (error) return mkErr(box, error);
  const c = Object.assign({ primary: '#16202E', accent: '#B0894F', ink: '#16202E', paper: '#FFFFFF' }, b.colours || {});
  const fontSel = (fid, v) => `<select id="${fid}">${[...new Set([v, ...HangrDesign.FONTS])].map(f => `<option ${f === v ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>`;
  const logoBox = (k, label, bg) => `<div style="flex:1;min-width:220px"><b>${label}</b><div id="bl_${k}" style="height:90px;margin:6px 0;border:1px solid var(--line);border-radius:6px;background:${bg};display:flex;align-items:center;justify-content:center;padding:10px">${b[k] ? `<img src="${b[k]}" style="max-height:70px;max-width:100%">` : '<span class="mu">none</span>'}</div>
    <input type="file" id="bf_${k}" accept="image/svg+xml,image/png"><button class="btn ghost" id="bx_${k}">Remove</button></div>`;
  box.innerHTML = `<div class="card" style="margin-top:14px"><h2>${esc(b.name)} <span class="mu">${esc(wkName(b.org_id))}</span></h2>
    <div class="row" style="align-items:flex-start;gap:24px"><div style="flex:1;min-width:320px">
      <label>Brand name<input id="be_name" value="${esc(b.name)}"></label>
      <div class="row" style="gap:12px">${logoBox('logo', 'Logo on light', '#fff')}${logoBox('logo_inverse', 'Logo on dark', c.primary)}</div>
      <p class="note">SVG is best (sharp at any size). PNG with a see-through background works too. Up to 400 KB.</p>
      <div class="row" style="gap:12px">${BR_COLOURS.map(([k, l]) => `<label style="flex:1;min-width:110px">${l}<input type="color" id="bc_${k}" value="${esc(c[k])}" style="height:38px"></label>`).join('')}</div>
      <div class="row" style="gap:12px"><label style="flex:1">Heading font${fontSel('be_fh', b.font_head)}</label><label style="flex:1">Body font${fontSel('be_fb', b.font_body)}</label></div>
      <label>Tagline<input id="be_tag" value="${esc(b.tagline || '')}"></label>
      <label>How we sound (tone of voice)<textarea id="be_tone">${esc(b.tone || '')}</textarea></label>
      <label>Photo rules<textarea id="be_photo">${esc(b.photo_rules || '')}</textarea></label>
      <div class="row" style="gap:12px"><label style="flex:1">Phone<input id="be_phone" value="${esc(b.phone || '')}"></label><label style="flex:1">Website<input id="be_web" value="${esc(b.website || '')}"></label></div>
      <div class="row" style="gap:12px"><label style="flex:1">Email<input id="be_email" value="${esc(b.email || '')}"></label><label style="flex:1">Google review link<input id="be_rev" value="${esc(b.review_url || '')}" placeholder="https://g.page/r/.../review"></label></div>
      <label>Stores (one per line, shown on posters)<textarea id="be_stores">${esc((b.stores || []).map(s => s.name).join('\n'))}</textarea></label>
      <label>Notes (Hangr only)<textarea id="be_notes">${esc(b.notes || '')}</textarea></label>
      <label class="row" style="gap:6px"><input type="checkbox" id="be_active" ${b.active ? 'checked' : ''} style="width:auto">In use</label>
      <div class="row"><button class="btn" id="beSave">Save</button><button class="btn ghost" id="bePrint">Print the brand kit</button><span id="beMsg" class="note"></span></div>
    </div><div style="flex:0 0 auto"><b>Brand kit page</b><div id="beKit" style="margin-top:6px"></div></div></div></div>`;
  const cur = () => ({ ...b, name: $('#be_name').value.trim() || b.name, colours: Object.fromEntries(BR_COLOURS.map(([k]) => [k, $('#bc_' + k).value])),
    font_head: $('#be_fh').value, font_body: $('#be_fb').value, tagline: $('#be_tag').value.trim() || null, tone: $('#be_tone').value.trim() || null,
    photo_rules: $('#be_photo').value.trim() || null, phone: $('#be_phone').value.trim() || null, website: $('#be_web').value.trim() || null,
    email: $('#be_email').value.trim() || null, review_url: $('#be_rev').value.trim() || null, notes: $('#be_notes').value.trim() || null,
    stores: $('#be_stores').value.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name })), active: $('#be_active').checked });
  const kit = () => { const k = HangrDesign.pixelSize('poster-a4'); dsFrame($('#beKit'), HangrDesign.brandKit(cur()), k.w, k.h, 420); };
  kit();
  box.querySelectorAll('input,textarea,select').forEach(i => { if (i.type !== 'file') i.addEventListener('change', kit); });
  ['logo', 'logo_inverse'].forEach(k => {
    $('#bf_' + k).onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > brLogoMax) return alert('That logo is over 400 KB. Use an SVG or a smaller PNG.');
      b[k] = await readDataUrl(f); $('#bl_' + k).innerHTML = `<img src="${b[k]}" style="max-height:70px;max-width:100%">`; kit();
    };
    $('#bx_' + k).onclick = () => { b[k] = null; $('#bl_' + k).innerHTML = '<span class="mu">none</span>'; kit(); };
  });
  $('#bePrint').onclick = () => dsPrint(HangrDesign.brandKit(cur()));
  $('#beSave').onclick = async () => {
    const v = cur(); delete v.id; delete v.org_id; delete v.created_at; v.updated_at = new Date().toISOString();
    $('#beMsg').textContent = 'Saving…';
    const { error: e } = await sb.from('mkt_brands').update(v).eq('id', b.id);
    $('#beMsg').textContent = e ? e.message : 'Saved.';
  };
}

const DS_STATUS = { draft: ['Draft', ''], queued: ['Waiting to render', 'warn'], rendering: ['Rendering', 'warn'], done: ['Files ready', 'ok'], failed: ['Render failed', 'bad'] };
async function wkDesigns(el, dArg) {
  const [{ data, error }, { data: brands }] = await Promise.all([
    sb.from('mkt_designs').select('id,org_id,brand_id,template,title,status,files,item_id,updated_at').is('infographic_id', null).order('updated_at', { ascending: false }).limit(300),
    sb.from('mkt_brands').select('id,org_id,name').eq('active', true).order('name')]);
  if (error) return mkErr(el, error);
  S.mkBrands = brands || [];
  const T = HangrDesign.TEMPLATES, bn = id => (S.mkBrands.find(b => b.id === id) || {}).name || '–';
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>New design</h2>
      <div class="row"><select id="dsBrand">${S.mkBrands.map(b => `<option value="${b.id}">${esc(b.name)} (${esc(wkName(b.org_id))})</option>`).join('')}</select>
        <select id="dsTpl">${Object.entries(T).filter(([, t]) => !t.infographic).map(([k, t]) => `<option value="${k}">${esc(t.name)}</option>`).join('')}</select>
        <input id="dsTitle" placeholder="Name, e.g. Winter doonas June"><button class="btn" id="dsNew">Start</button></div>
      <p class="note">Fill in the words and see it as you type. Print it straight away, or press Render files for a PNG and print-ready PDF (3 mm bleed), then send it to the client to approve.</p></div>
    <div class="card scroll"><table><tr><th>Design</th><th>Brand</th><th>Type</th><th>Status</th><th>Changed</th></tr>
      ${(data || []).map(d => { const [t, c] = DS_STATUS[d.status] || [d.status, '']; return `<tr class="click" data-d="${d.id}"><td>${esc(d.title || 'Untitled')}</td><td>${esc(bn(d.brand_id))}</td><td>${esc(T[d.template]?.name || d.template)}</td>
        <td><span class="chip ${c}">${t}</span>${d.item_id ? ' <span class="chip brass">sent to client</span>' : ''}</td><td>${mkWhen(d.updated_at)}</td></tr>`; }).join('') || '<tr><td colspan="5" class="mu">No designs yet.</td></tr>'}
    </table></div><div id="dsEd"></div>`;
  $('#dsNew').onclick = async () => {
    const br = S.mkBrands.find(b => b.id === $('#dsBrand').value); if (!br) return alert('Add a brand kit first.');
    const tpl = $('#dsTpl').value;
    const { data: d, error: e } = await sb.from('mkt_designs').insert({ org_id: br.org_id, brand_id: br.id, template: tpl, title: $('#dsTitle').value.trim() || T[tpl].name, fields: HangrDesign.defaults(tpl) }).select('id').single();
    if (e) return alert(e.message); location.hash = `#/work/designs/${d.id}`;
  };
  el.querySelectorAll('[data-d]').forEach(tr => tr.onclick = () => { location.hash = `#/work/designs/${tr.dataset.d}`; });
  if (dArg) wkDesignEdit($('#dsEd'), dArg);
}

async function wkDesignEdit(box, id) {
  const { data: d, error } = await sb.from('mkt_designs').select('*').eq('id', id).single();
  if (error) return mkErr(box, error);
  const { data: brand, error: be } = await sb.from('mkt_brands').select('*').eq('id', d.brand_id).single();
  if (be) return mkErr(box, be);
  const t = HangrDesign.TEMPLATES[d.template], f = Object.assign(HangrDesign.defaults(d.template), d.fields || {});
  const urls = await mkUrls([f.photo, ...(d.files || []).map(x => x.path)]);
  let photoUrl = f.photo ? urls[f.photo] : null;
  const input = ([k, label, type, def]) => type === 'textarea' ? `<label>${esc(label)}<textarea id="df_${k}" style="min-height:${k === 'prices' ? 220 : 70}px">${esc(f[k] ?? '')}</textarea></label>`
    : type === 'select' ? `<label>${esc(label)}<select id="df_${k}">${def.map(o => `<option ${o === f[k] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`
    : type === 'photo' ? `<label>${esc(label)}<input type="file" id="df_photo_file" accept="image/*"></label><div class="row"><span id="df_photo_name" class="note">${f.photo ? esc(f.photo.split('/').pop()) : 'No photo'}</span><button class="btn ghost" id="df_photo_x">Remove photo</button></div>`
    : `<label>${esc(label)}<input id="df_${k}" value="${esc(f[k] ?? '')}"></label>`;
  const [st, sc] = DS_STATUS[d.status] || [d.status, ''];
  box.innerHTML = `<div class="card" style="margin-top:14px"><h2>${esc(d.title || 'Untitled')} <span class="mu">${esc(brand.name)} · ${esc(t.name)}</span></h2>
    <div class="row" style="align-items:flex-start;gap:24px"><div style="flex:1;min-width:300px">
      <label>Name<input id="df__title" value="${esc(d.title || '')}"></label>${t.fields.map(input).join('')}
      <div class="row" style="margin-top:8px"><button class="btn" id="dsSave">Save</button><button class="btn ghost" id="dsPrint">Print / save PDF now</button>
        <button class="btn" id="dsRender">Render files</button><button class="btn ghost" id="dsDel">Delete</button></div>
      <div id="dsMsg" class="note" style="margin-top:6px"><span class="chip ${sc}">${st}</span> ${d.status === 'failed' ? esc(d.error || '') : d.status === 'queued' || d.status === 'rendering' ? 'The renderer runs every two hours in working hours; it also runs when started from GitHub.' : ''}</div>
      ${(d.files || []).length ? `<div style="margin-top:10px"><b>Files</b>${mkFiles(d.files, urls)}</div>
        <div class="row" style="margin-top:8px">${d.item_id ? '<span class="chip brass">Sent to the client to approve</span>' : `<button class="btn" id="dsSend">Send to client to approve</button>`}</div>` : ''}
    </div><div style="flex:0 0 auto"><div id="dsPrev"></div></div></div></div>`;
  const cur = () => { const o = { ...f }; t.fields.forEach(([k, , type]) => { if (type !== 'photo') o[k] = $('#df_' + k).value; }); return o; };
  const px = HangrDesign.pixelSize(d.template);
  const prev = () => dsFrame($('#dsPrev'), HangrDesign.render(d.template, brand, cur(), { photoUrl }), px.w, px.h, 460);
  prev();
  let tm; box.querySelectorAll('input,textarea,select').forEach(i => i.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(prev, 350); }));
  const pf = $('#df_photo_file');
  if (pf) {
    pf.onchange = async e => {
      const file = e.target.files[0]; if (!file) return;
      $('#df_photo_name').textContent = 'Uploading…';
      try { const [up] = await mkUpload(d.org_id, 'design-photos', [file]); f.photo = up.path; photoUrl = (await mkUrls([up.path]))[up.path]; $('#df_photo_name').textContent = file.name; prev(); }
      catch (err) { $('#df_photo_name').textContent = err.message; }
    };
    $('#df_photo_x').onclick = () => { f.photo = ''; photoUrl = null; $('#df_photo_name').textContent = 'No photo'; prev(); };
  }
  const save = async (extra = {}) => {
    const { error: e } = await sb.from('mkt_designs').update({ title: $('#df__title').value.trim() || null, fields: cur(), updated_at: new Date().toISOString(), ...extra }).eq('id', d.id);
    if (e) throw e;
  };
  const msg = s => { $('#dsMsg').textContent = s; };
  $('#dsSave').onclick = async () => { try { await save(); msg('Saved.'); } catch (e) { msg(e.message); } };
  $('#dsPrint').onclick = () => dsPrint(HangrDesign.render(d.template, brand, cur(), { photoUrl }));
  $('#dsRender').onclick = async () => {
    try { await save({ status: 'queued', queued_at: new Date().toISOString(), error: null, item_id: null }); msg('Queued. Files appear here once the renderer has run (every two hours in working hours).'); }
    catch (e) { msg(e.message); }
  };
  $('#dsDel').onclick = async () => { if (!confirm('Delete this design?')) return; const { error: e } = await sb.from('mkt_designs').delete().eq('id', d.id); if (e) return msg(e.message); location.hash = '#/work/designs'; };
  const send = $('#dsSend');
  if (send) send.onclick = async () => {
    const c = cur(), due = prompt('When should it go out? (e.g. 2027-01-15, or leave blank)', '');
    const kind = t.kind === 'post' ? 'post' : 'signage';
    const body = [c.headline, c.offer, c.body, c.dates, c.fineprint].filter(Boolean).join('\n');
    const { data: it, error: e } = await sb.from('mkt_items').insert({ org_id: d.org_id, kind, title: d.title || t.name, body, media: (d.files || []).filter(x => x.type === 'image/png' || x.type === 'application/pdf'),
      due_at: due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(due + 'T09:00:00+11:00').toISOString() : null, status: 'awaiting' }).select('id').single();
    if (e) return msg(e.message);
    await sb.from('mkt_designs').update({ item_id: it.id }).eq('id', d.id);
    msg('Sent. It is in the client\'s To approve list and in Workroom › Approvals.'); send.remove();
  };
}

/* ================= Social calendar (step 4, migration 0096, function mkt-social) =================
   Hangr plans each client's month of posts here; Claude writes the captions in the brand's voice; the client approves
   each post as an ordinary approval item; the approved month is exported as SocialPilot's bulk-upload CSV
   (caption, image links, date and time) and loaded into SocialPilot by hand, one upload per client and network. */
const SOC_CH = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['google', 'Google'], ['linkedin', 'LinkedIn']];
const SOC_TOPICS = ['care tip', 'stain of the week', 'before and after', 'team', 'seasonal', 'offer', 'review', 'news', 'service spotlight', 'video'];
const SOC_ST = { draft: ['Draft', ''], awaiting: ['With client', 'warn'], changes: ['Changes asked', 'bad'], approved: ['Approved', 'ok'], exported: ['In SocialPilot', 'brass'], posted: ['Posted', 'ok'], cancelled: ['Dropped', ''] };
const socChip = s => { const [t, c] = SOC_ST[s] || [s, '']; return `<span class="chip ${c}">${esc(t)}</span>`; };
const melParts = iso => { const d = new Date(iso); return { date: d.toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' }), time: d.toLocaleTimeString('en-GB', { timeZone: 'Australia/Melbourne', hour: '2-digit', minute: '2-digit' }) }; };
function melToIso(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  let off = '+10:00';
  try {
    const n = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', timeZoneName: 'longOffset' }).formatToParts(new Date(`${date}T${time}:00Z`)).find(p => p.type === 'timeZoneName')?.value || '';
    const m = n.match(/GMT([+-]\d{2}):?(\d{2})?/); if (m) off = `${m[1]}:${m[2] || '00'}`;
  } catch { /* old browser: assume standard time */ }
  return new Date(`${date}T${time}:00${off}`).toISOString();
}
const socNextMonth = () => { const t = melParts(new Date().toISOString()).date; let [y, m] = t.split('-').map(Number); if (+t.slice(8) >= 10) { m++; if (m > 12) { m = 1; y++; } } return `${y}-${String(m).padStart(2, '0')}`; };
const socRange = mo => { const [y, m] = mo.split('-').map(Number); const nx = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; return [melToIso(`${mo}-01`, '00:00'), melToIso(`${nx}-01`, '00:00')]; };
const socImg = f => /^image\/(png|jpe?g|webp|gif)$/.test(f.type || '') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || f.path || '');
const socVid = f => f.type === 'video/mp4' || /\.mp4$/i.test(f.name || f.path || '');   // a reel from Workroom > Reels (reels.js)
const socMedia = f => socImg(f) || socVid(f);

async function wkSocial(el, orgArg) {
  const org = orgArg || S.socOrg || S.mkClients[0]?.org_id;
  if (!org) { el.innerHTML = '<p class="note">No clients yet.</p>'; return; }
  S.socOrg = org; S.socMonth = S.socMonth || socNextMonth();
  const month = S.socMonth, [from, to] = socRange(month);
  const [{ data: posts, error }, { data: brands }, { data: designs }, { data: spend }] = await Promise.all([
    sb.from('mkt_social_posts').select('*').eq('org_id', org).gte('post_at', from).lt('post_at', to).order('post_at'),
    sb.from('mkt_brands').select('id,name,org_id').eq('org_id', org).eq('active', true).order('name'),
    sb.from('mkt_designs').select('id,title,brand_id,template,status,files').eq('org_id', org).order('updated_at', { ascending: false }).limit(200),
    sb.from('mkt_ai_log').select('cost_usd').eq('org_id', org).gte('created_at', from).lt('created_at', to)]);
  if (error) return mkErr(el, error);
  // a post linked to a design picks up the design's picture once the renderer has made it
  for (const p of posts || []) {
    const d = p.design_id && (designs || []).find(x => x.id === p.design_id);
    const png = d && (d.files || []).find(socImg);
    if (png && !(p.media || []).some(m => m.path === png.path)) {
      p.media = [png]; await sb.from('mkt_social_posts').update({ media: p.media, updated_at: new Date().toISOString() }).eq('id', p.id);
    }
  }
  const P = posts || [], bn = id => (brands || []).find(b => b.id === id)?.name || '';
  const urls = await mkUrls(P.flatMap(p => (p.media || []).filter(socImg).map(m => m.path)));
  const count = s => P.filter(p => p.status === s).length, spent = (spend || []).reduce((a, r) => a + Number(r.cost_usd || 0), 0);
  const [y, m] = month.split('-').map(Number), days = new Date(y, m, 0).getDate(), lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const today = melParts(new Date().toISOString()).date;
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);
  const cell = d => !d ? '<div class="socd mu"></div>' : `<div class="socd${d === today ? ' today' : ''}" data-day="${d}"><div class="socn">${+d.slice(8)}</div>
    ${P.filter(p => melParts(p.post_at).date === d).map(p => { const img = (p.media || []).find(socImg);
      return `<div class="socp" data-p="${p.id}">${img && urls[img.path] ? `<img src="${urls[img.path]}" alt="">` : ''}<div><b>${melParts(p.post_at).time}</b> ${esc(p.topic || 'post')}<br>${socChip(p.status)}${p.status === 'cancelled' ? '' : ` <span class="mu">${(p.channels || []).map(c => c[0].toUpperCase()).join(' ')}</span>`}</div></div>`; }).join('')}</div>`;
  el.innerHTML = `<style>
      .socg{display:grid;grid-template-columns:repeat(7,minmax(118px,1fr));gap:4px;min-width:840px}.socg>.h{font-size:12px;color:var(--mute);padding:2px 4px}
      .socd{min-height:96px;border:1px solid var(--line);border-radius:6px;padding:4px;background:#fff;cursor:pointer}.socd.today{border-color:var(--brass)}.socn{font-size:12px;color:var(--mute)}
      .socp{display:flex;gap:5px;align-items:flex-start;font-size:12px;border-top:1px solid var(--line);padding:3px 0;line-height:1.3}.socp img{width:34px;height:34px;object-fit:cover;border-radius:4px}
      .socp:hover{background:var(--accent-soft)}</style>
    <div class="card" style="margin-bottom:14px"><div class="row">${wkOrgSel('soOrg', org, false)}<label class="note">Month <input type="month" id="soMonth" value="${month}"></label>
      <span class="sp"></span><span class="note">${P.length} posts: ${Object.keys(SOC_ST).filter(count).map(s => `${count(s)} ${SOC_ST[s][0].toLowerCase()}`).join(', ') || 'none yet'}${spent ? ` · Claude US$${spent.toFixed(2)} this month` : ''}</span></div>
      ${(brands || []).length ? `<h2 style="margin-top:12px">Write the month with Claude</h2>
      <div class="row"><select id="soBrand">${brands.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select>
        <label class="note">Posts <input id="soCount" type="number" min="1" max="31" value="12" style="width:64px"></label>
        ${SOC_CH.map(([k, t]) => `<label class="note"><input type="checkbox" class="soCh" value="${k}" ${k !== 'linkedin' ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      <textarea id="soNotes" placeholder="Anything Claude should know this month: news, events, what to push, what to avoid" style="margin-top:8px;min-height:60px"></textarea>
      <div class="row" style="margin-top:8px"><button class="btn" id="soWrite">Write ${esc(new Date(y, m - 1, 1).toLocaleDateString('en-AU', { month: 'long' }))}'s posts</button>
        <button class="btn ghost" id="soAdd">Add a post by hand</button><span class="note" id="soMsg">Claude writes drafts only. You check them, then send them to the client.</span></div>`
      : `<p class="note">Add a brand kit for this client first (Workroom › Brand kits).</p>`}</div>
    <div class="row" style="margin-bottom:10px"><button class="btn" id="soSend" ${count('draft') + count('changes') ? '' : 'disabled'}>Send ${count('draft') + count('changes')} draft${count('draft') + count('changes') === 1 ? '' : 's'} to the client</button>
      <button class="btn ghost" id="soExp" ${count('approved') + count('exported') ? '' : 'disabled'}>Export for SocialPilot</button></div>
    <div id="soX"></div><div class="card scroll"><div class="socg">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="h">${d}</div>`).join('')}${cells.map(cell).join('')}</div></div>
    <div id="soEd"></div>`;
  const reload = () => wkSocial(el, org);
  $('#soOrg').onchange = e => { S.socOrg = e.target.value; location.hash = `#/work/social/${e.target.value}`; };
  $('#soMonth').onchange = e => { if (e.target.value) { S.socMonth = e.target.value; reload(); } };
  el.querySelectorAll('[data-p]').forEach(x => x.onclick = ev => { ev.stopPropagation(); socEdit($('#soEd'), P.find(p => p.id === x.dataset.p), brands, designs, urls, reload); });
  el.querySelectorAll('[data-day]').forEach(x => x.onclick = () => socEdit($('#soEd'), { org_id: org, brand_id: brands?.[0]?.id, post_at: melToIso(x.dataset.day, '12:15'), topic: 'care tip', caption: '', channels: ['facebook', 'instagram'], media: [], status: 'draft' }, brands, designs, urls, reload));
  const add = $('#soAdd'); if (add) add.onclick = () => socEdit($('#soEd'), { org_id: org, brand_id: $('#soBrand').value, post_at: melToIso(`${month}-01`, '12:15'), topic: 'care tip', caption: '', channels: ['facebook', 'instagram'], media: [], status: 'draft' }, brands, designs, urls, reload);
  const w = $('#soWrite');
  if (w) w.onclick = async () => {
    const msg = $('#soMsg'); w.disabled = true; msg.textContent = 'Claude is writing the month. This takes a minute or two…';
    try {
      const r = await sb.functions.invoke('mkt-social', { body: { mode: 'plan', org_id: org, brand_id: $('#soBrand').value, month, count: +$('#soCount').value || 12,
        channels: [...el.querySelectorAll('.soCh:checked')].map(c => c.value), notes: $('#soNotes').value } });
      if (r.error) throw new Error((await r.error.context?.json?.().catch(() => null))?.error || r.error.message);
      if (r.data?.error) throw new Error(r.data.error);
      msg.textContent = `Added ${r.data.added} draft posts (US$${Number(r.data.cost_usd || 0).toFixed(2)}).`; setTimeout(reload, 900);
    } catch (e) { msg.textContent = e.message; w.disabled = false; }
  };
  $('#soSend').onclick = async () => {
    const ids = P.filter(p => ['draft', 'changes'].includes(p.status)).map(p => p.id);
    const noImg = P.filter(p => ids.includes(p.id) && (p.channels || []).includes('instagram') && !(p.media || []).some(socMedia)).length;
    const c = S.mkClients.find(x => x.org_id === org);
    if (!confirm(`${c?.standing ? 'This client has standing approval, so these go straight to Approved.' : 'Send these to the client to approve?'}\n${ids.length} post(s)${noImg ? `\n${noImg} Instagram post(s) still have no picture.` : ''}`)) return;
    const { data: n, error: e } = await sb.rpc('mkt_social_send', { p_org: org, p_ids: ids });
    if (e) return alert(e.message); alert(`${n} sent.`); reload();
  };
  $('#soExp').onclick = () => socExport($('#soX'), P, org, month, bn, reload);
}

function socEdit(box, p, brands, designs, urls, reload) {
  const { date, time } = melParts(p.post_at), sent = ['awaiting', 'approved', 'exported', 'posted'].includes(p.status);
  const withFiles = (designs || []).filter(d => (d.files || []).some(socImg));
  box.innerHTML = `<div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">${p.id ? 'Post' : 'New post'}</h2>${p.id ? socChip(p.status) : ''}${p.source === 'claude' ? '<span class="chip">written by Claude</span>' : ''}<span class="sp"></span><button class="btn ghost sm" id="seX">Close</button></div>
    ${p.client_note ? `<div class="card alert" style="margin-top:8px">Client: ${esc(p.client_note)}</div>` : ''}
    ${p.status === 'exported' ? '<p class="note">Already loaded into SocialPilot: change it there too.</p>' : sent ? '<p class="note">The client has seen this one. Saving a change makes it a draft again, to send back for approval.</p>' : ''}
    <div class="row" style="align-items:flex-start;gap:20px;margin-top:8px"><div style="flex:1;min-width:300px">
      <div class="row"><input type="date" id="seDate" value="${date}"><input type="time" id="seTime" value="${time}">
        <select id="seBrand">${(brands || []).map(b => `<option value="${b.id}" ${b.id === p.brand_id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
        <select id="seTopic">${SOC_TOPICS.map(t => `<option ${t === p.topic ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="row" style="margin-top:6px">${SOC_CH.map(([k, t]) => `<label class="note"><input type="checkbox" class="seCh" value="${k}" ${(p.channels || []).includes(k) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      <textarea id="seCap" style="margin-top:8px;min-height:170px">${esc(p.caption)}</textarea><div class="note" id="seLen"></div>
      ${p.image_idea ? `<p class="note">Picture idea: ${esc(p.image_idea)}</p>` : ''}
      <div class="row" style="margin-top:6px">${p.id ? `<input id="seInstr" placeholder="Tell Claude what to change (shorter, mention Werribee…)" style="flex:1;min-width:220px"><button class="btn ghost" id="seRe">Rewrite with Claude</button>` : ''}</div>
    </div><div style="flex:0 0 260px"><b>Picture</b>
      <div id="seMedia">${(p.media || []).map(f => socVid(f) ? `<p class="note">Reel: ${esc(f.name || 'video')} (open it in Workroom › Reels)</p>` : urls[f.path] ? `<img src="${urls[f.path]}" style="width:100%;border-radius:6px;border:1px solid var(--line);margin-top:6px">` : `<div class="note">${esc(f.name || f.path.split('/').pop())}</div>`).join('') || '<p class="note">None yet. Instagram needs one.</p>'}</div>
      <label class="note" style="display:block;margin-top:6px">Upload a photo <input type="file" id="seFile" accept="image/*"></label>
      ${withFiles.length ? `<label class="note" style="display:block;margin-top:6px">Or use a design <select id="seDes"><option value="">–</option>${withFiles.map(d => `<option value="${d.id}" ${d.id === p.design_id ? 'selected' : ''}>${esc(d.title || d.template)}</option>`).join('')}</select></label>` : ''}
      ${p.id ? `<button class="btn ghost sm" id="seMake" style="margin-top:6px">Make a design for this post</button>` : ''}
      ${(p.media || []).length ? `<button class="btn ghost sm" id="seNoImg" style="margin-top:6px">Remove picture</button>` : ''}</div></div>
    <div class="row" style="margin-top:10px"><button class="btn" id="seSave">Save</button>${p.id ? `<button class="btn ghost" id="seDel">${p.status === 'draft' && !p.item_id ? 'Delete' : 'Drop this post'}</button>` : ''}<span class="note" id="seMsg"></span></div></div>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const msg = s => { $('#seMsg').textContent = s; };
  let media = [...(p.media || [])], designId = p.design_id || null;
  const len = () => { const n = $('#seCap').value.length, ch = [...box.querySelectorAll('.seCh:checked')].map(c => c.value);
    $('#seLen').textContent = `${n} characters${ch.includes('google') && n > 1500 ? ' · too long for Google (1,500)' : ''}${ch.includes('instagram') && n > 2200 ? ' · too long for Instagram (2,200)' : ''}`; };
  len(); $('#seCap').oninput = len; box.querySelectorAll('.seCh').forEach(c => c.onchange = len);
  $('#seX').onclick = () => { box.innerHTML = ''; };
  $('#seFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; msg('Uploading…');
    try { media = await mkUpload(p.org_id, 'social', [f]); designId = null; msg('Photo added; press Save.'); $('#seMedia').innerHTML = `<p class="note">${esc(f.name)}</p>`; } catch (err) { msg(err.message); } };
  const ds = $('#seDes'); if (ds) ds.onchange = () => { const d = withFiles.find(x => x.id === ds.value); if (!d) return; designId = d.id; media = [(d.files || []).find(socImg)]; msg('Design picture chosen; press Save.'); };
  const nx = $('#seNoImg'); if (nx) nx.onclick = () => { media = []; designId = null; $('#seMedia').innerHTML = '<p class="note">Removed; press Save.</p>'; };
  const vals = () => ({ post_at: melToIso($('#seDate').value, $('#seTime').value), brand_id: $('#seBrand').value || null, topic: $('#seTopic').value,
    channels: [...box.querySelectorAll('.seCh:checked')].map(c => c.value), caption: $('#seCap').value.trim(), media, design_id: designId, updated_at: new Date().toISOString() });
  $('#seSave').onclick = async () => {
    const v = vals(); if (!v.post_at) return msg('Pick a date and time.'); if (!v.channels.length) return msg('Tick at least one network.');
    if (p.status === 'exported' && !confirm('This post is already in SocialPilot. Save here anyway (and change it in SocialPilot yourself)?')) return;
    if (['awaiting', 'approved'].includes(p.status)) v.status = 'draft';
    const r = p.id ? await sb.from('mkt_social_posts').update(v).eq('id', p.id) : await sb.from('mkt_social_posts').insert({ ...v, org_id: p.org_id, status: 'draft' });
    if (r.error) return msg(r.error.message); reload();
  };
  const del = $('#seDel');
  if (del) del.onclick = async () => {
    if (p.status === 'draft' && !p.item_id) { if (!confirm('Delete this draft?')) return; const { error: e } = await sb.from('mkt_social_posts').delete().eq('id', p.id); if (e) return msg(e.message); return reload(); }
    if (!confirm(p.status === 'exported' ? 'Drop this post? Delete it in SocialPilot as well.' : 'Drop this post? It comes off the client\'s list.')) return;
    const { error: e } = await sb.from('mkt_social_posts').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', p.id);
    if (!e && p.item_id) await sb.from('mkt_items').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', p.item_id);
    if (e) return msg(e.message); reload();
  };
  const re = $('#seRe');
  if (re) re.onclick = async () => {
    re.disabled = true; msg('Claude is rewriting…');
    try {
      const r = await sb.functions.invoke('mkt-social', { body: { mode: 'rewrite', post_id: p.id, instruction: $('#seInstr').value } });
      if (r.error) throw new Error((await r.error.context?.json?.().catch(() => null))?.error || r.error.message);
      if (r.data?.error) throw new Error(r.data.error);
      $('#seCap').value = r.data.caption; len(); msg('Rewritten. Press Save to keep it.');
    } catch (e) { msg(e.message); }
    re.disabled = false;
  };
  const mk = $('#seMake');
  if (mk) mk.onclick = async () => {
    const v = vals(), tpl = (v.channels || []).includes('instagram') ? 'post-portrait' : 'post-square';
    const fields = Object.assign(HangrDesign.defaults(tpl), { eyebrow: v.topic, headline: (v.caption.split(/[.!?\n]/)[0] || '').slice(0, 60), body: '', cta: '' });
    const { data: d, error: e } = await sb.from('mkt_designs').insert({ org_id: p.org_id, brand_id: v.brand_id, template: tpl, title: `Post ${$('#seDate').value} ${v.topic}`, fields }).select('id').single();
    if (e) return msg(e.message);
    await sb.from('mkt_social_posts').update({ design_id: d.id, updated_at: new Date().toISOString() }).eq('id', p.id);
    window.open(`#/work/designs/${d.id}`, '_blank'); msg('Design opened in a new tab. Render it there; the picture lands on this post automatically.');
  };
}

function socExport(box, P, org, month, bn, reload) {
  box.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>Export for SocialPilot</h2>
    <p class="note">SocialPilot takes one bulk upload per set of accounts, so export each network on its own and pick that client's account when you upload (SocialPilot › Bulk Scheduling). Columns: caption, picture links, date and time. Picture links stay valid for 30 days.</p>
    <div class="row"><select id="sxCh">${SOC_CH.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
      <select id="sxFmt"><option value="ymd">2027-01-15 12:15 (year-month-day)</option><option value="dmy">15/01/2027 12:15 (day/month/year)</option><option value="mdy">01/15/2027 12:15 PM (month/day/year)</option></select>
      <label class="note"><input type="checkbox" id="sxHead"> Header row</label><label class="note"><input type="checkbox" id="sxAgain"> Include ones already exported</label>
      <button class="btn" id="sxGo">Download CSV</button><button class="btn ghost" id="sxImg">Download the pictures</button></div>
    <p class="note">The date format must match SocialPilot › Your Profile › Date and Time. Check the first upload against SocialPilot's own sample file.</p><div id="sxOut"></div></div>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const pick = () => {
    const ch = $('#sxCh').value, again = $('#sxAgain').checked, now = Date.now(), use = [], skip = [];
    for (const p of P.filter(x => (x.channels || []).includes(ch))) {
      const why = !['approved', ...(again ? ['exported'] : [])].includes(p.status) ? (p.status === 'exported' ? null : `not approved (${SOC_ST[p.status]?.[0] || p.status})`)
        : new Date(p.post_at).getTime() < now + 15 * 60e3 ? 'date has passed' : ch === 'instagram' && !(p.media || []).some(socMedia) ? 'no picture (Instagram needs one)'
        : ch === 'google' && p.caption.length > 1500 ? 'over 1,500 characters' : '';
      if (why === null) continue; (why ? skip : use).push(why ? [p, why] : p);
    }
    return { ch, use, skip };
  };
  const fmt = iso => { const { date, time } = melParts(iso), [y, m, d] = date.split('-'), f = $('#sxFmt').value;
    if (f === 'dmy') return `${d}/${m}/${y} ${time}`; if (f === 'mdy') { let [h, mi] = time.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${m}/${d}/${y} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')} ${ap}`; }
    return `${date} ${time}`; };
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const name = () => (S.mkClients.find(c => c.org_id === org)?.name || 'client').replace(/[^\w]+/g, '-').toLowerCase();
  const save = (blob, file) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
  $('#sxGo').onclick = async () => {
    const { ch, use, skip } = pick(), out = $('#sxOut');
    if (!use.length) { out.innerHTML = `<p class="note">Nothing ready for ${ch}.</p>${skip.length ? `<ul>${skip.map(([p, w]) => `<li>${mkWhen(p.post_at)}: ${esc(w)}</li>`).join('')}</ul>` : ''}`; return; }
    const paths = use.flatMap(p => (p.media || []).filter(socMedia).map(m => m.path));
    const { data: signed } = paths.length ? await sb.storage.from('marketing').createSignedUrls(paths, 30 * 86400) : { data: [] };
    const link = Object.fromEntries((signed || []).map(s => [s.path, s.signedUrl]));
    const rows = use.map(p => [q(p.caption), q((p.media || []).some(socVid) ? link[(p.media.find(socVid)).path] || '' : (p.media || []).filter(socImg).map(m => link[m.path]).filter(Boolean).slice(0, 20).join(';')), q(fmt(p.post_at))].join(','));
    if ($('#sxHead').checked) rows.unshift('Caption,Image URL,Date Time');
    save(new Blob(['﻿' + rows.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }), `socialpilot-${name()}-${month}-${ch}.csv`);
    out.innerHTML = `<p>${use.length} post(s) in the file.${skip.length ? ` Left out:` : ''}</p>${skip.length ? `<ul>${skip.map(([p, w]) => `<li>${mkWhen(p.post_at)} ${esc(bn(p.brand_id))}: ${esc(w)}</li>`).join('')}</ul>` : ''}
      <button class="btn" id="sxDone">I've loaded it into SocialPilot</button> <span class="note">marks these ${use.length} as In SocialPilot</span>`;
    $('#sxDone').onclick = async () => { const { error: e } = await sb.rpc('mkt_social_mark_exported', { p_org: org, p_ids: use.map(p => p.id) }); if (e) return alert(e.message); reload(); };
  };
  $('#sxImg').onclick = async () => {
    const { use } = pick(), files = use.flatMap(p => (p.media || []).filter(socMedia).map((m, i) => [p, m, i]));
    if (!files.length) return alert('No pictures to download.');
    const u = await mkUrls(files.map(([, m]) => m.path));
    for (const [p, m, i] of files) {
      const r = await fetch(u[m.path]); if (!r.ok) continue;
      const { date, time } = melParts(p.post_at), ext = (m.name || m.path).split('.').pop();
      save(await r.blob(), `${date}-${time.replace(':', '')}${i ? '-' + (i + 1) : ''}.${ext}`); await new Promise(ok => setTimeout(ok, 400));
    }
  };
}

/* ---------- Workroom > Canva (step 5): fill Hangr's Canva brand templates for hero pieces ---------- */
const CV_ST = { queued: ['Queued', ''], filling: ['Filling in Canva', 'warn'], exporting: ['Exporting', 'warn'], done: ['Done', 'ok'], failed: ['Failed', 'bad'] };
const CV_MSG = { connected: 'Canva is connected.', expired: 'That sign-in took too long or was already used. Try Connect again.', cancelled: 'Canva sign-in was cancelled.', access_denied: 'Canva sign-in was cancelled.', missing: 'Canva sent nothing back. Try Connect again.' };
let cvTimer = null;

async function wkCanva(el, arg) {
  clearTimeout(cvTimer);
  const note = arg && arg.startsWith('!') ? decodeURIComponent(arg.slice(1)) : '';
  if (note) history.replaceState(null, '', '#/work/canva');
  const org = (arg && !arg.startsWith('!') ? arg : '') || S.cvOrg || S.mkClients[0]?.org_id;
  if (!org) { el.innerHTML = '<p class="note">No clients yet.</p>'; return; }
  S.cvOrg = org;
  const [{ data: st }, { data: tpls }, { data: jobs, error }, { data: brands }, { data: posts }] = await Promise.all([
    sb.rpc('mkt_canva_status'),
    sb.from('mkt_canva_templates').select('*').eq('active', true).order('title'),
    sb.from('mkt_canva_jobs').select('*').eq('org_id', org).order('created_at', { ascending: false }).limit(30),
    sb.from('mkt_brands').select('id,name').eq('org_id', org).eq('active', true).order('name'),
    sb.from('mkt_social_posts').select('id,post_at,topic,status').eq('org_id', org).in('status', ['draft', 'changes']).gte('post_at', new Date().toISOString()).order('post_at').limit(60)]);
  if (error) return mkErr(el, error);
  const T = tpls || [], J = jobs || [], s = st || {};
  const urls = await mkUrls(J.flatMap(j => (j.files || []).map(f => f.path)));
  const fieldsOf = t => Object.entries(t?.dataset || {});
  const redirect = `${SB_URL}/functions/v1/mkt-canva`;
  const conn = (!s.client || S.cvReset) ? (s.owner ? `<p>Canva isn't set up yet. Three steps, once:</p>
      <ol class="note"><li>In Canva's Developer Portal (canva.com/developers) create an integration called Hangr Marketing. Tick these scopes: brand templates (read meta and content), designs (read meta and content, write content), assets (read and write), profile (read).</li>
      <li>Add this as its redirect URL: <code>${esc(redirect)}</code></li>
      <li>Paste its client ID and secret here. They're stored in the database vault, never on this page again.</li></ol>
      <div class="row"><input id="cvId" placeholder="Client ID" style="min-width:220px"><input id="cvSec" type="password" placeholder="Client secret" style="min-width:220px"><button class="btn" id="cvSave">Save</button></div>`
      : '<p class="note">Canva isn\'t set up yet. David sets it up here.</p>')
    : !s.connected ? `<p>The Canva integration is saved but not connected to an account.</p>${s.owner ? '<button class="btn" id="cvConn">Connect Hangr\'s Canva</button> <button class="btn ghost sm" id="cvRe">Change client ID / secret</button>' : '<p class="note">David connects it.</p>'}`
    : `<div class="row"><span class="chip ok">Connected</span><span class="note">since ${new Date(s.connected_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
        <button class="btn ghost" id="cvSync">Refresh templates from Canva</button>${s.owner ? '<span class="sp"></span><button class="btn ghost sm" id="cvOff">Disconnect</button>' : ''}</div>`;
  el.innerHTML = `${note ? `<div class="card ${note === 'connected' ? '' : 'alert'}" style="margin-bottom:14px">${esc(CV_MSG[note] || note)}</div>` : ''}
    <div class="card" style="margin-bottom:14px"><h2 style="margin-top:0">Canva</h2>
      <p class="note">For one-off hero pieces. Everyday posts and signage stay on Designs. Make a brand template in Hangr's Canva with data fields (text and image fields), then refresh. Needs Canva Pro or Teams.</p>
      ${conn}<span class="note" id="cvMsg"></span></div>
    <div class="card" style="margin-bottom:14px"><div class="row"><h2 style="margin:0">New design</h2><span class="sp"></span>${wkOrgSel('cvOrg', org, false)}</div>
      ${!T.length ? `<p class="note">No brand templates with data fields yet${s.connected ? '. Make one in Canva, then press Refresh templates.' : '.'}</p>` : `
      <div class="row" style="margin-top:8px"><select id="cvTpl">${T.map(t => `<option value="${t.id}">${esc(t.title || t.id)} (${fieldsOf(t).length} fields)</option>`).join('')}</select>
        <select id="cvBrand"><option value="">Brand (optional)</option>${(brands || []).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select>
        <input id="cvTitle" placeholder="Design name" style="min-width:200px"></div>
      <div id="cvFields" style="margin-top:8px"></div>
      <div class="row" style="margin-top:8px"><label class="note">Put the picture on a social post <select id="cvPost"><option value="">No</option>${(posts || []).map(p => `<option value="${p.id}">${esc(melParts(p.post_at).date)} ${esc(p.topic || 'post')}</option>`).join('')}</select></label></div>
      <div class="row" style="margin-top:8px"><button class="btn" id="cvGo" ${s.connected ? '' : 'disabled'}>Fill in Canva</button><span class="note" id="cvGoMsg">Makes a new design in Hangr's Canva and brings back the picture. About a minute.</span></div>`}</div>
    <div class="card scroll"><h2 style="margin-top:0">Designs made</h2>
      ${!J.length ? '<p class="note">None yet for this client.</p>' : `<table><tr><th>When</th><th>Design</th><th>Status</th><th>Picture</th><th></th></tr>
      ${J.map(j => `<tr><td>${new Date(j.created_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</td><td>${esc(j.title || T.find(t => t.id === j.template_id)?.title || '')}${j.error ? `<div class="note">${esc(j.error)}</div>` : ''}</td>
        <td><span class="chip ${CV_ST[j.status]?.[1] || ''}">${CV_ST[j.status]?.[0] || j.status}</span></td>
        <td>${(j.files || []).map(f => urls[f.path] ? `<a href="${urls[f.path]}" target="_blank" rel="noopener"><img src="${urls[f.path]}" style="height:60px;border-radius:4px;border:1px solid var(--line)"></a>` : '').join(' ')}</td>
        <td>${j.edit_url ? `<a href="${esc(j.edit_url)}" target="_blank" rel="noopener">Open in Canva</a>` : ''}${j.status === 'failed' ? ` <button class="btn ghost sm" data-retry="${j.id}">Try again</button>` : ''}</td></tr>`).join('')}</table>`}</div>`;
  const msg = t => { const m = $('#cvMsg'); if (m) m.textContent = t; };
  const call = async (body) => { const r = await sb.functions.invoke('mkt-canva', { body });
    if (r.error) throw new Error((await r.error.context?.json?.().catch(() => null))?.error || r.error.message);
    if (r.data?.error) throw new Error(r.data.error); return r.data; };
  const again = () => wkCanva(el, S.cvOrg);
  $('#cvOrg').onchange = e => { S.cvOrg = e.target.value; again(); };
  const sv = $('#cvSave'); if (sv) sv.onclick = async () => {
    const { error: e } = await sb.rpc('mkt_canva_set_client', { p_client_id: $('#cvId').value, p_secret: $('#cvSec').value });
    if (e) return msg(e.message); S.cvReset = false; again(); };
  const re = $('#cvRe'); if (re) re.onclick = () => { S.cvReset = true; again(); };
  const cn = $('#cvConn'); if (cn) cn.onclick = async () => { cn.disabled = true; msg('Opening Canva…');
    try { location.href = (await call({ mode: 'connect' })).url; } catch (e) { msg(e.message); cn.disabled = false; } };
  const off = $('#cvOff'); if (off) off.onclick = async () => { if (!confirm('Disconnect Canva? Filling templates stops until it is connected again.')) return;
    try { await call({ mode: 'disconnect' }); again(); } catch (e) { msg(e.message); } };
  const sy = $('#cvSync'); if (sy) sy.onclick = async () => { sy.disabled = true; msg('Reading templates from Canva…');
    try { const r = await call({ mode: 'sync' }); msg(`${r.templates} template(s) with data fields.`); setTimeout(again, 800); } catch (e) { msg(e.message); sy.disabled = false; } };
  el.querySelectorAll('[data-retry]').forEach(b => b.onclick = async () => { b.disabled = true;
    try { await call({ mode: 'fill', job_id: b.dataset.retry }); again(); } catch (e) { alert(e.message); b.disabled = false; } });
  const ts = $('#cvTpl');
  if (ts) {
    const draw = () => { const t = T.find(x => x.id === ts.value);
      $('#cvFields').innerHTML = fieldsOf(t).map(([k, d]) => `<label class="note" style="display:block;margin-top:6px">${esc(k)}${d.type === 'image' ? ' (photo)' : d.type === 'chart' ? ' (chart: not filled from here)' : ''}
        ${d.type === 'text' ? `<textarea class="cvF" data-k="${esc(k)}" style="min-height:38px"></textarea>` : d.type === 'image' ? `<input type="file" accept="image/*" class="cvI" data-k="${esc(k)}">` : ''}</label>`).join(''); };
    ts.onchange = draw; draw();
    $('#cvGo').onclick = async () => {
      const go = $('#cvGo'), gm = t => { $('#cvGoMsg').textContent = t; };
      go.disabled = true; gm('Uploading…');
      try {
        const fields = {};
        el.querySelectorAll('.cvF').forEach(i => { if (i.value.trim()) fields[i.dataset.k] = i.value.trim(); });
        for (const i of el.querySelectorAll('.cvI')) if (i.files[0]) fields[i.dataset.k] = { path: (await mkUpload(org, 'canva-in', [i.files[0]]))[0].path };
        if (!Object.keys(fields).length) throw new Error('Fill in at least one field.');
        const t = T.find(x => x.id === ts.value);
        const { data: job, error: e } = await sb.from('mkt_canva_jobs').insert({ org_id: org, template_id: t.id, brand_id: $('#cvBrand').value || null,
          title: $('#cvTitle').value.trim() || t.title, fields, post_id: $('#cvPost').value || null }).select('id').single();
        if (e) throw e;
        await call({ mode: 'fill', job_id: job.id }); gm('Started. This list updates by itself.'); setTimeout(again, 1500);
      } catch (e) { gm(e.message); go.disabled = false; }
    };
  }
  if (J.some(j => ['queued', 'filling', 'exporting'].includes(j.status)))
    cvTimer = setTimeout(() => { if (location.hash.startsWith('#/work/canva')) again(); }, 4000);
}
