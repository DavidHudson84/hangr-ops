/* Hangr Marketing: SEO blog builder (11 Dec 2026, migration 0103, Edge Function mkt-blog).
   Workroom > Blog (#/work/blog/<brand> or #/work/blog/post-<post id>): each brand's blog profile and keywords, topic ideas
   (from the client, from Claude, or typed in), Claude drafts, an SEO check and a sameness check on every draft,
   send to the client to approve, then export (WordPress sites: copy into WordPress by hand) or, on a site Hangr
   builds, go live on the approved date with its own social and Google posts.
   Client page Hangr Marketing > Blog ideas (#/hm/ideas): suburbs, services, community events and questions to write about.
   The SEO check (blogCheck) is supabase/functions/mkt-blog/check.js, loaded as a module, shared with the function.
   David's rules (11 Dec 2026): never quote prices; WordPress is export only; Claude suggests, Hangr picks. */

const BL_ST = { draft: ['Draft', ''], awaiting: ['With client', 'warn'], changes: ['Changes asked', 'bad'], approved: ['Approved', 'ok'],
  exported: ['Exported', 'brass'], scheduled: ['Scheduled', 'brass'], published: ['Live', 'ok'], cancelled: ['Dropped', ''], imported: ['On the site', ''] };
const blChip = s => { const [t, c] = BL_ST[s] || [s, '']; return `<span class="chip ${c}">${esc(t)}</span>`; };
const BL_KINDS = [['suburb', 'A suburb we serve'], ['service', 'A service'], ['event', 'A community event we support'], ['question', 'A question customers ask'], ['news', 'News from the business'], ['other', 'Something else']];
const blKind = k => (BL_KINDS.find(x => x[0] === k) || [k, k])[1];
const blLvl = { pass: ['✓', 'ok'], warn: ['!', 'warn'], fail: ['✗', 'bad'] };

async function blFn(body) {
  const { data, error } = await sb.functions.invoke('mkt-blog', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (_) { /* keep */ } throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
const blCheckOk = () => typeof window.blogCheck === 'function';

// markdown (the limited set the drafts use) -> HTML
function blMd(md) {
  const inline = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t, u) => `<a href="${u.replace(/"/g, '%22')}">${t}</a>`);
  const out = []; let list = null, para = [];
  const flushP = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.t}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; } };
  for (const raw of String(md || '').replace(/\r/g, '').split('\n')) {
    const l = raw.trim(), h = l.match(/^(#{2,4})\s+(.*)$/), ul = l.match(/^[-*]\s+(.*)$/), ol = l.match(/^\d+\.\s+(.*)$/);
    if (h) { flushP(); flushL(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); }
    else if (ul || ol) { flushP(); const t = ul ? 'ul' : 'ol'; if (list && list.t !== t) flushL(); if (!list) list = { t, items: [] }; list.items.push((ul || ol)[1]); }
    else if (!l) { flushP(); flushL(); }
    else { flushL(); para.push(l); }
  }
  flushP(); flushL();
  return out.join('\n');
}
// the post as paste-ready HTML for WordPress (Code editor), with FAQ and BlogPosting schema
function blHtml(p, brand) {
  const faq = (p.faq || []).filter(f => f.q && f.a);
  const ld = [{ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: p.meta_description || '', keywords: [p.target_keyword, ...(p.related_keywords || [])].filter(Boolean).join(', '),
      author: { '@type': 'Organization', name: brand?.name || '' }, publisher: { '@type': 'Organization', name: brand?.name || '' }, ...(p.url ? { mainEntityOfPage: p.url } : {}) },
    ...(faq.length ? [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }] : [])];
  return [blMd(p.body_md),
    faq.length ? `<h2>Frequently asked questions</h2>\n${faq.map(f => `<h3>${esc(f.q)}</h3>\n<p>${esc(f.a)}</p>`).join('\n')}` : '',
    p.cta ? blMd(p.cta) : '',
    `<script type="application/ld+json">${JSON.stringify(ld.length === 1 ? ld[0] : ld).replace(/</g, '\\u003c')}</script>`].filter(Boolean).join('\n\n');
}
const blMarkdown = p => [`# ${p.title}`, '', p.body_md, (p.faq || []).length ? `\n## Frequently asked questions\n\n${p.faq.map(f => `### ${f.q}\n\n${f.a}`).join('\n\n')}` : '', p.cta ? `\n${p.cta}` : ''].join('\n');
const blSave = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const blCopy = async (text, btn) => { try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = t; }, 1500); } catch (e) { alert('Copy failed: ' + e.message); } };

/* ================= Workroom > Blog ================= */
async function wkBlog(el, arg) {
  if (String(arg || '').startsWith('post-')) return blPost(el, arg.slice(5));
  const orgIds = S.mkClients.map(c => c.org_id);
  const { data: brands, error } = await sb.from('mkt_brands').select('id,org_id,name,website,stores,active').in('org_id', orgIds.length ? orgIds : ['00000000-0000-0000-0000-000000000000']).eq('active', true).order('name');
  if (error) return mkErr(el, error);
  if (!(brands || []).length) { el.innerHTML = '<div class="card"><p class="note">Add a brand kit first (Workroom › Brand kits). Each brand gets its own blog.</p></div>'; return; }
  const brand = brands.find(b => b.id === arg) || brands.find(b => b.id === S.blBrand) || brands[0];
  S.blBrand = brand.id;
  const org = brand.org_id;
  const [{ data: prof }, { data: posts }, { data: ideas }, { data: kws }, { data: spend }] = await Promise.all([
    sb.from('mkt_blog_profiles').select('*').eq('brand_id', brand.id).maybeSingle(),
    sb.from('mkt_blog_posts').select('id,title,target_keyword,status,seo_check,similarity,created_at,published_at,url,source,cost_usd,attempts,publish_at').eq('brand_id', brand.id).order('created_at', { ascending: false }).limit(400),
    sb.from('mkt_blog_ideas').select('*').eq('org_id', org).eq('status', 'new').or(`brand_id.is.null,brand_id.eq.${brand.id}`).order('created_at', { ascending: false }).limit(60),
    sb.from('v_mkt_blog_keywords').select('id,keyword,kind,priority,skip,posts,last_title').eq('brand_id', brand.id).order('priority').order('keyword').limit(3000),
    sb.from('mkt_ai_log').select('cost_usd').eq('org_id', org).like('kind', 'blog%').gte('created_at', new Date(Date.now() - 30 * 864e5).toISOString())]);
  const P = posts || [], ours = P.filter(p => p.source !== 'site'), onSite = P.filter(p => p.source === 'site');
  const K = kws || [], kFree = K.filter(k => !k.skip && !k.posts), spent = (spend || []).reduce((a, r) => a + Number(r.cost_usd || 0), 0);
  const fromClient = (ideas || []).filter(i => i.source !== 'claude'), fromClaude = (ideas || []).filter(i => i.source === 'claude');
  const ideaCard = i => `<div class="card" style="margin-bottom:8px;padding:10px 12px"><div class="row"><b>${esc(i.idea)}</b>${i.keyword ? `<span class="chip brass">${esc(i.keyword)}</span>` : ''}<span class="chip">${esc(i.source === 'claude' ? 'Claude' : i.source === 'client' ? 'From the client' : 'Hangr')}</span>${i.source !== 'claude' ? `<span class="note">${esc(blKind(i.kind))}</span>` : ''}
      <span class="sp"></span><button class="btn sm" data-write="${i.id}">Write this</button><button class="btn ghost sm" data-decline="${i.id}">Not this time</button></div>
      ${i.angle ? `<div class="note" style="margin-top:4px">${esc(i.angle)}</div>` : ''}${i.why ? `<div class="note" style="white-space:pre-wrap">${esc(i.why)}</div>` : ''}
      ${i.created_by_email && i.source === 'client' ? `<div class="note">${esc(i.created_by_email)} · ${mkDay(i.created_at)}</div>` : ''}</div>`;
  const brandOpts = S.mkClients.map(c => { const bs = brands.filter(b => b.org_id === c.org_id); return bs.length ? `<optgroup label="${esc(c.name)}">${bs.map(b => `<option value="${b.id}" ${b.id === brand.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</optgroup>` : ''; }).join('');
  el.innerHTML = `
    <div class="card" style="margin-bottom:14px"><div class="row"><select id="blBrand">${brandOpts}</select>
      <span class="note">${prof ? `${esc(prof.site_url || brand.website || '')} · ${prof.publish_mode === 'hangr_site' ? 'Hangr-built site: posts go live on their date, with social and Google posts' : 'WordPress: export and paste in'}` : 'No blog profile yet'}</span>
      <span class="sp"></span><span class="note">${spent ? `Claude US$${spent.toFixed(2)} in 30 days` : ''}</span></div>
      <div class="row" style="margin-top:10px"><button class="btn ghost" id="blRead">${prof ? 'Read the website again' : 'Read the website'}</button><button class="btn ghost" id="blProf">${prof ? 'Edit the blog profile' : 'Set up the blog profile'}</button>
        <span class="note" id="blRMsg">${prof ? `${(prof.site_pages || []).length} pages to link to, ${(prof.services || []).length} services, ${(prof.suburbs || []).length} suburbs, ${onSite.length} posts already on the site${prof.pages_refreshed_at ? `. Read ${mkDay(prof.pages_refreshed_at)}` : ''}.` : 'Reads the site\'s pages, services, suburbs and past posts, and seeds the keyword list.'}</span></div>
      <div id="blProfBox"></div></div>
    ${prof ? `<div class="grid g2" style="margin-bottom:14px">
      <div class="card"><h2>Ideas to write about</h2>
        ${fromClient.length ? `<p class="note">From ${esc(wkName(org))}${fromClient.length > 1 ? ` (${fromClient.length})` : ''}:</p>${fromClient.map(ideaCard).join('')}` : `<p class="note">No ideas from the client waiting. They can send suburbs, services and community events from their Blog ideas page.</p>`}
        ${fromClaude.length ? `<p class="note" style="margin-top:10px">Claude's suggestions:</p>${fromClaude.map(ideaCard).join('')}` : ''}
        <textarea id="blSugNotes" placeholder="Optional: anything Claude should weigh up (a service to push, a season, an event)" style="min-height:50px;margin-top:8px"></textarea>
        <div class="row" style="margin-top:6px"><button class="btn" id="blSug">Suggest 5 topics</button><span class="note" id="blSugMsg">Each on a keyword this brand hasn't covered yet. About US$0.05.</span></div></div>
      <div class="card"><h2>Write your own topic</h2>
        <input id="blTopic" placeholder="Topic, e.g. Getting red wine out of a linen tablecloth" style="width:100%">
        <div class="row" style="margin-top:6px"><input id="blKw" list="blKwList" placeholder="Target keyword, e.g. red wine stain removal melbourne" style="flex:1;min-width:220px">
          <datalist id="blKwList">${kFree.slice(0, 400).map(k => `<option value="${esc(k.keyword)}">`).join('')}</datalist></div>
        <textarea id="blNotes" placeholder="Notes for Claude (optional): what to cover, what to leave out" style="min-height:50px;margin-top:6px"></textarea>
        <div class="row" style="margin-top:6px"><label class="note">Go-live date <input type="date" id="blDate"></label><label class="note"><input type="checkbox" id="blForce"> write it anyway if the keyword's been used</label></div>
        <div class="row" style="margin-top:6px"><button class="btn" id="blGo">Write the post</button><span class="note" id="blGoMsg">Claude writes a full draft, checks it, and redoes it if it's too close to any earlier post. 1-3 minutes, about US$0.10-0.30.</span></div></div></div>` : ''}
    <div class="card scroll" style="margin-bottom:14px"><h2>Posts</h2>
      ${ours.length ? `<table><tr><th>Written</th><th>Title</th><th>Keyword</th><th>Status</th><th>SEO</th><th>Different?</th><th>Goes live</th><th>Cost</th></tr>
        ${ours.map(p => { const sim = p.similarity || {}, bodyPct = Math.round((sim.body?.score || 0) * 100);
          return `<tr class="click" data-post="${p.id}"><td>${mkDay(p.created_at)}</td><td>${esc(p.title)}</td><td>${esc(p.target_keyword || '')}</td><td>${blChip(p.status)}</td>
          <td>${p.seo_check ? `<b>${p.seo_check.score}</b>${p.seo_check.fails ? ` <span class="chip bad">${p.seo_check.fails} to fix</span>` : ''}` : ''}</td>
          <td>${sim.compared != null ? (sim.too_close ? '<span class="chip bad">Too close</span>' : `<span class="chip ok">Yes</span> <span class="mu">${bodyPct}%</span>`) : ''}</td>
          <td>${p.published_at ? mkDay(p.published_at) : p.publish_at ? mkDay(p.publish_at) : ''}</td><td>${p.cost_usd ? `US$${Number(p.cost_usd).toFixed(2)}` : ''}</td></tr>`; }).join('')}</table>`
        : '<p class="note">No posts written here yet.</p>'}
      ${onSite.length ? `<details style="margin-top:10px"><summary class="note">${onSite.length} posts already on the site (every new post is checked against these, and every other brand's)</summary>
        <table><tr><th>Date</th><th>Title</th></tr>${onSite.map(p => `<tr><td>${mkDay(p.published_at)}</td><td>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a>` : esc(p.title)}</td></tr>`).join('')}</table></details>` : ''}</div>
    ${prof ? `<div class="card scroll"><details><summary><b>Keywords</b> <span class="note">${kFree.length} not yet covered, ${K.filter(k => k.posts).length} covered, ${K.filter(k => k.skip).length} skipped</span></summary>
      <div class="row" style="margin:8px 0"><input id="blKwAdd" placeholder="Add a keyword" style="flex:1;min-width:200px"><select id="blKwPr"><option value="1">High</option><option value="2" selected>Normal</option><option value="3">Low</option></select><button class="btn sm" id="blKwGo">Add</button>
        <input id="blKwFind" placeholder="Filter" style="width:160px"></div>
      <p class="note">Seeded from the services and suburbs in the profile (store suburbs high). Search Console searches will be added here once it's connected.</p>
      <table id="blKwT"><tr><th>Keyword</th><th>From</th><th>Priority</th><th>Posts</th><th>Skip</th></tr>
        ${K.slice(0, 1500).map(k => `<tr data-kw="${esc(k.keyword)}"><td>${esc(k.keyword)}</td><td class="mu">${esc(k.kind.replace('_', ' x '))}</td><td>${['', 'High', 'Normal', 'Low'][k.priority]}</td>
          <td>${k.posts ? `<span class="chip ok" title="${esc(k.last_title || '')}">${k.posts}</span>` : ''}</td><td><input type="checkbox" data-skip="${k.id}" ${k.skip ? 'checked' : ''}></td></tr>`).join('')}</table>
      ${K.length > 1500 ? `<p class="note">Showing 1,500 of ${K.length}. Use the filter.</p>` : ''}</details></div>` : ''}`;

  const reload = () => wkBlog(el, brand.id);
  $('#blBrand').onchange = e => { S.blBrand = e.target.value; location.hash = `#/work/blog/${e.target.value}`; };
  $('#blProf').onclick = () => blProfile($('#blProfBox'), brand, prof, reload);
  $('#blRead').onclick = async () => {
    const b = $('#blRead'), m = $('#blRMsg'); b.disabled = true; m.textContent = 'Reading the website…';
    try { const r = await blFn({ mode: 'refresh', brand_id: brand.id }); m.textContent = `Read ${r.pages} pages and ${r.posts_imported} posts (${r.kind}); ${r.keywords_added} new keywords.`; setTimeout(reload, 1200); }
    catch (e) { m.textContent = e.message; b.disabled = false; }
  };
  el.querySelectorAll('[data-post]').forEach(tr => tr.onclick = () => { location.hash = `#/work/blog/post-${tr.dataset.post}`; });
  if (!prof) return;
  const write = async (body, btn, msg) => {
    btn.disabled = true; msg.textContent = 'Claude is writing the post and checking it. This takes a minute or two…';
    try { const r = await blFn({ mode: 'draft', brand_id: brand.id, ...body }); location.hash = `#/work/blog/post-${r.id}`; }
    catch (e) { msg.textContent = e.message; btn.disabled = false; }
  };
  el.querySelectorAll('[data-write]').forEach(b => b.onclick = () => write({ idea_id: b.dataset.write }, b, b.closest('.card').querySelector('.note') || $('#blSugMsg')));
  el.querySelectorAll('[data-decline]').forEach(b => b.onclick = async () => {
    const i = (ideas || []).find(x => x.id === b.dataset.decline);
    const note = i?.source === 'client' ? prompt('A short note for the client (optional), e.g. why not now:', '') : '';
    if (note === null) return;
    const { error: e } = await sb.from('mkt_blog_ideas').update({ status: 'declined', hangr_note: note || null }).eq('id', b.dataset.decline);
    if (e) return alert(e.message); reload();
  });
  $('#blSug').onclick = async () => {
    const b = $('#blSug'), m = $('#blSugMsg'); b.disabled = true; m.textContent = 'Claude is looking at the keywords, the site and the client\'s ideas…';
    try { const r = await blFn({ mode: 'suggest', brand_id: brand.id, notes: $('#blSugNotes').value }); m.textContent = `${r.added} ideas added${r.dropped ? ` (${r.dropped} dropped as too close to earlier posts)` : ''}.`; setTimeout(reload, 800); }
    catch (e) { m.textContent = e.message; b.disabled = false; }
  };
  $('#blGo').onclick = () => {
    const topic = $('#blTopic').value.trim(), kw = $('#blKw').value.trim().toLowerCase();
    if (!topic && !kw) { $('#blGoMsg').textContent = 'Type a topic or a keyword.'; return; }
    const d = $('#blDate').value;
    write({ topic, target_keyword: kw, notes: $('#blNotes').value, publish_at: d ? melToIso(d, '07:30') : null, force: $('#blForce').checked }, $('#blGo'), $('#blGoMsg'));
  };
  $('#blKwGo').onclick = async () => {
    const k = $('#blKwAdd').value.trim().toLowerCase(); if (!k) return;
    const { error: e } = await sb.from('mkt_blog_keywords').insert({ org_id: org, brand_id: brand.id, keyword: k, kind: 'manual', priority: +$('#blKwPr').value });
    if (e) return alert(/duplicate/.test(e.message) ? 'Already on the list.' : e.message); reload();
  };
  $('#blKwFind').oninput = e => { const q = e.target.value.toLowerCase(); el.querySelectorAll('#blKwT [data-kw]').forEach(tr => { tr.style.display = tr.dataset.kw.includes(q) ? '' : 'none'; }); };
  el.querySelectorAll('[data-skip]').forEach(c => c.onchange = async () => { const { error: e } = await sb.from('mkt_blog_keywords').update({ skip: c.checked }).eq('id', c.dataset.skip); if (e) { alert(e.message); c.checked = !c.checked; } });
}

function blProfile(box, brand, prof, reload) {
  const p = prof || { site_url: brand.website || '', publish_mode: 'export', services: [], suburbs: [], home_suburbs: [], social_channels: ['facebook', 'instagram', 'google'], social_on_publish: true };
  box.innerHTML = `<div style="margin-top:12px;border-top:1px solid var(--line);padding-top:12px">
    <div class="grid g2"><div>
      <label class="note">Website<br><input id="bpSite" value="${esc(p.site_url || '')}" style="width:100%"></label>
      <label class="note">Where posts go<br><select id="bpMode"><option value="export" ${p.publish_mode !== 'hangr_site' ? 'selected' : ''}>WordPress or another site: export, paste in by hand</option>
        <option value="hangr_site" ${p.publish_mode === 'hangr_site' ? 'selected' : ''}>A site Hangr builds: goes live on its date, with social and Google posts</option></select></label>
      <label class="note">Post web address pattern<br><input id="bpPat" value="${esc(p.post_url_pattern || '{site}/{slug}/')}" style="width:100%"></label>
      <label class="note">Services, one a line: name | notes for Claude | page (no prices)<br><textarea id="bpSvc" style="min-height:120px">${esc((p.services || []).map(s => [s.name, s.notes || '', s.url || ''].join(' | ')).join('\n'))}</textarea></label>
      <label class="note">Suburbs served, most important first (comma separated)<br><textarea id="bpSubs" style="min-height:60px">${esc((p.suburbs || []).join(', '))}</textarea></label>
      <label class="note">Store suburbs<br><input id="bpHome" value="${esc((p.home_suburbs || []).join(', '))}" style="width:100%"></label>
    </div><div>
      <label class="note">Who the customers are<br><textarea id="bpAud" style="min-height:60px">${esc(p.audience || '')}</textarea></label>
      <label class="note">What makes them different (facts only)<br><textarea id="bpStr" style="min-height:60px">${esc(p.strengths || '')}</textarea></label>
      <label class="note">Never say or do<br><textarea id="bpAvoid" style="min-height:50px">${esc(p.avoid || '')}</textarea></label>
      <label class="note">Preferred call to action<br><input id="bpCta" value="${esc(p.cta || '')}" placeholder="e.g. Book a free quote online or call (03) 9399 4700" style="width:100%"></label>
      <div class="row" style="margin-top:8px"><span class="note">Share each post on</span>${[['facebook', 'Facebook'], ['instagram', 'Instagram'], ['google', 'Google'], ['linkedin', 'LinkedIn']].map(([k, t]) => `<label class="note"><input type="checkbox" class="bpCh" value="${k}" ${(p.social_channels || []).includes(k) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      <label class="note"><input type="checkbox" id="bpSoc" ${p.social_on_publish !== false ? 'checked' : ''}> Make the social and Google posts when a post goes live</label>
      <p class="note">Search Console searches: ${(p.gsc_queries || []).length ? `${p.gsc_queries.length} loaded` : 'not connected yet'}.</p>
    </div></div>
    <div class="row" style="margin-top:8px"><button class="btn" id="bpSave">Save the profile</button><span class="note" id="bpMsg">Changing services or suburbs? Press 'Read the website again' afterwards to add their keywords.</span></div></div>`;
  const list = s => s.split(',').map(x => x.trim()).filter(Boolean);
  $('#bpSave').onclick = async () => {
    const row = { brand_id: brand.id, org_id: brand.org_id, site_url: $('#bpSite').value.trim().replace(/\/+$/, ''), publish_mode: $('#bpMode').value, post_url_pattern: $('#bpPat').value.trim() || null,
      services: $('#bpSvc').value.split('\n').map(l => l.split('|').map(x => x.trim())).filter(a => a[0]).map(([name, notes, url]) => ({ name, notes: notes || '', url: url || '' })),
      suburbs: list($('#bpSubs').value), home_suburbs: list($('#bpHome').value), audience: $('#bpAud').value.trim() || null, strengths: $('#bpStr').value.trim() || null,
      avoid: $('#bpAvoid').value.trim() || null, cta: $('#bpCta').value.trim() || null, social_channels: [...box.querySelectorAll('.bpCh:checked')].map(c => c.value),
      social_on_publish: $('#bpSoc').checked, updated_at: new Date().toISOString() };
    if (row.services.some(s => /\$\s?\d/.test(s.notes))) { $('#bpMsg').textContent = 'Take the prices out of the service notes: posts never quote prices.'; return; }
    const { error } = await sb.from('mkt_blog_profiles').upsert(row);
    if (error) { $('#bpMsg').textContent = error.message; return; }
    reload();
  };
}

/* ---------- one post ---------- */
async function blPost(el, id) {
  const { data: p, error } = await sb.from('mkt_blog_posts').select('*').eq('id', id).maybeSingle();
  if (error || !p) return mkErr(el, error || 'Post not found');
  const [{ data: brand }, { data: prof }, { data: designs }] = await Promise.all([
    sb.from('mkt_brands').select('id,name,org_id').eq('id', p.brand_id).single(),
    sb.from('mkt_blog_profiles').select('*').eq('brand_id', p.brand_id).maybeSingle(),
    sb.from('mkt_designs').select('id,title,files').eq('org_id', p.org_id).eq('status', 'done').order('updated_at', { ascending: false }).limit(60)]);
  const urls = await mkUrls((p.media || []).map(m => m.path));
  const live = p.publish_at ? melParts(p.publish_at) : { date: '', time: '07:30' };
  const editable = !['awaiting', 'scheduled', 'published', 'imported', 'cancelled'].includes(p.status);
  const ctx = { site: prof?.site_url || '', pages: prof?.site_pages || [], suburbs: prof?.suburbs || [] };
  const faqTxt = (p.faq || []).map(f => `Q: ${f.q}\nA: ${f.a}`).join('\n\n');
  const hangrSite = prof?.publish_mode === 'hangr_site';
  el.innerHTML = `<style>.blprev h2{font-size:20px;margin:18px 0 6px}.blprev h3{font-size:16px;margin:12px 0 4px}.blprev p,.blprev li{line-height:1.55}.blck td{padding:3px 6px;font-size:13px}
      .blf label{display:block;margin-top:8px}.blf input,.blf textarea{width:100%}.blcnt{float:right}</style>
    <div class="row" style="margin-bottom:10px"><a href="#/work/blog/${p.brand_id}">← ${esc(brand?.name || 'Blog')}</a>${blChip(p.status)}<span class="note">${p.source === 'claude' ? `Written by Claude, ${p.attempts} attempt${p.attempts === 1 ? '' : 's'}${p.cost_usd ? `, US$${Number(p.cost_usd).toFixed(2)}` : ''}` : esc(p.source)}</span></div>
    ${p.client_note ? `<div class="card alert" style="margin-bottom:10px"><b>Client:</b> ${esc(p.client_note)}</div>` : ''}
    ${p.status === 'awaiting' ? '<div class="card" style="margin-bottom:10px"><p class="note">With the client to approve. It can\'t be changed until they approve it or ask for changes.</p></div>' : ''}
    <div class="row" style="align-items:flex-start;gap:16px">
      <div class="card blf" style="flex:3;min-width:340px">
        <label class="note">Title (the H1) <span class="blcnt" id="cTitle"></span><input id="bTitle" value="${esc(p.title)}"></label>
        <label class="note">Google description <span class="blcnt" id="cMeta"></span><textarea id="bMeta" style="min-height:50px">${esc(p.meta_description || '')}</textarea></label>
        <div class="row"><label class="note" style="flex:1">Web address<input id="bSlug" value="${esc(p.slug || '')}"></label><label class="note" style="flex:1">Target keyword<input id="bKw" value="${esc(p.target_keyword || '')}"></label></div>
        <label class="note">Related keywords (comma separated)<input id="bRel" value="${esc((p.related_keywords || []).join(', '))}"></label>
        <label class="note">Post (## H2, ### H3, - lists, **bold**, [text](link))<textarea id="bBody" style="min-height:420px;font-family:ui-monospace,Consolas,monospace;font-size:13px">${esc(p.body_md)}</textarea></label>
        <label class="note">Questions people ask (Q: and A: lines; becomes FAQ schema)<textarea id="bFaq" style="min-height:160px">${esc(faqTxt)}</textarea></label>
        <label class="note">Call to action<textarea id="bCta" style="min-height:44px">${esc(p.cta || '')}</textarea></label>
        <label class="note">Facebook / Instagram post to go with it <span class="blcnt" id="cSoc"></span><textarea id="bSoc" style="min-height:80px">${esc(p.social_caption || '')}</textarea></label>
        <label class="note">Google post to go with it <span class="blcnt" id="cGoo"></span><textarea id="bGoo" style="min-height:80px">${esc(p.google_caption || '')}</textarea></label>
        <div class="row" style="margin-top:8px"><label class="note">${hangrSite ? 'Goes live' : 'Planned date'} <input type="date" id="bDate" value="${live.date}"> <input type="time" id="bTime" value="${live.time}"></label></div>
        <div style="margin-top:8px"><span class="note">Picture</span> ${mkFiles(p.media, urls) || '<span class="note">none yet</span>'}
          <div class="row" style="margin-top:4px"><input type="file" id="bPic" accept="image/*"><select id="bDes"><option value="">or a rendered design…</option>${(designs || []).map(d => `<option value="${d.id}">${esc(d.title || 'design')}</option>`).join('')}</select></div>
          ${p.topic_brief ? `<p class="note" style="white-space:pre-wrap">${esc(p.topic_brief)}</p>` : ''}</div>
        <div class="row" style="margin-top:12px">${editable ? '<button class="btn" id="bSave">Save</button>' : ''}<span class="note" id="bMsg"></span></div>
      </div>
      <div style="flex:2;min-width:300px">
        <div class="card" style="margin-bottom:12px"><div class="row"><h2 style="margin:0">SEO check</h2><span class="sp"></span><b id="ckScore" style="font-size:22px"></b></div><table class="blck" id="ck"></table></div>
        <div class="card" style="margin-bottom:12px"><div class="row"><h2 style="margin:0">Different enough?</h2><span class="sp"></span><button class="btn ghost sm" id="bSim">Check again</button></div><div id="simBox"></div></div>
        <div class="card" style="margin-bottom:12px"><h2>Next</h2>
          ${['draft', 'changes'].includes(p.status) ? `<div class="row"><button class="btn" id="bSend">Send to the client to approve</button></div>
            <textarea id="bInstr" placeholder="Or tell Claude what to change, e.g. 'shorter, more about Williamstown, softer close'" style="min-height:50px;margin-top:10px"></textarea>
            <div class="row" style="margin-top:6px"><button class="btn ghost" id="bRe">Rewrite with Claude</button></div>` : ''}
          ${['approved', 'exported', 'published', 'scheduled'].includes(p.status) || p.source === 'site' ? `<div class="row" style="flex-wrap:wrap;gap:6px">
            <button class="btn ghost sm" id="xHtml">Copy HTML</button><button class="btn ghost sm" id="xDl">Download HTML</button><button class="btn ghost sm" id="xMd">Download markdown</button><button class="btn ghost sm" id="xYoast">Copy Yoast fields</button></div>
            <p class="note">WordPress: new post, title from above, then the Code editor (Ctrl+Shift+Alt+M) and paste the HTML. Put the keyword, Google description and web address into Yoast. Add the picture, publish, then record it below.</p>` : ''}
          ${['approved', 'exported'].includes(p.status) && !hangrSite ? `<div class="row" style="margin-top:8px"><input id="bUrl" placeholder="The post's web address once it's live" value="${esc(p.url || '')}" style="flex:1;min-width:200px"></div>
            <div class="row" style="margin-top:6px"><label class="note"><input type="checkbox" id="bMkSoc" ${prof?.social_on_publish !== false ? 'checked' : ''}> Make its social and Google posts for</label><input type="date" id="bSocD"><input type="time" id="bSocT" value="07:30"></div>
            <div class="row" style="margin-top:6px"><button class="btn" id="bLive">It's live on the site</button></div>` : ''}
          ${p.status === 'scheduled' ? `<p class="note">Goes live ${mkWhen(p.publish_at)} on the Hangr site; its social and Google posts are in the Social calendar.</p>` : ''}
          ${p.status === 'published' ? `<p class="note">Live${p.url ? `: <a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : ''}${p.social_made_at ? '. Social and Google posts made.' : ''}</p>` : ''}
          ${!['published', 'cancelled', 'imported'].includes(p.status) ? '<div class="row" style="margin-top:10px"><button class="btn ghost sm" id="bDrop">Drop this post</button></div>' : ''}
          <p class="note" id="nMsg"></p></div>
        <div class="card"><h2>Preview</h2><div class="blprev" id="prev"></div></div>
      </div></div>`;

  const read = () => ({ ...p, title: $('#bTitle').value.trim(), meta_description: $('#bMeta').value.trim(), slug: $('#bSlug').value.trim().toLowerCase(),
    target_keyword: $('#bKw').value.trim().toLowerCase(), related_keywords: $('#bRel').value.split(',').map(x => x.trim()).filter(Boolean),
    body_md: $('#bBody').value, cta: $('#bCta').value.trim(), social_caption: $('#bSoc').value.trim(), google_caption: $('#bGoo').value.trim(),
    faq: $('#bFaq').value.split(/\n\s*\n/).map(b => ({ q: (b.match(/^Q:\s*(.+)$/m) || [])[1]?.trim(), a: (b.match(/^A:\s*([\s\S]+)$/m) || [])[1]?.trim().replace(/\s+/g, ' ') })).filter(f => f.q && f.a),
    publish_at: $('#bDate').value ? melToIso($('#bDate').value, $('#bTime').value || '07:30') : null });
  const paint = () => {
    const q = read();
    $('#cTitle').textContent = `${q.title.length}/60`; $('#cTitle').className = 'blcnt ' + (q.title.length > 60 ? 'dn' : 'mu');
    $('#cMeta').textContent = `${q.meta_description.length}/155`; $('#cMeta').className = 'blcnt ' + (q.meta_description.length > 155 ? 'dn' : 'mu');
    $('#cSoc').textContent = `${q.social_caption.split(/\s+/).filter(Boolean).length} words`; $('#cGoo').textContent = `${q.google_caption.length}/1,500`;
    $('#prev').innerHTML = `<h1 style="font-size:24px">${esc(q.title)}</h1><p class="note">${esc(q.meta_description)}</p>${blMd(q.body_md)}${q.faq.length ? `<h2>Frequently asked questions</h2>${q.faq.map(f => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}` : ''}${q.cta ? blMd(q.cta) : ''}`;
    if (!blCheckOk()) { $('#ck').innerHTML = '<tr><td class="note">Loading the checker…</td></tr>'; setTimeout(paint, 500); return q; }
    const c = window.blogCheck(q, ctx); q.seo_check = c;
    $('#ckScore').textContent = c.score; $('#ckScore').className = c.fails ? 'dn' : 'up';
    $('#ck').innerHTML = [...c.items].sort((a, b) => ({ fail: 0, warn: 1, pass: 2 })[a.level] - ({ fail: 0, warn: 1, pass: 2 })[b.level])
      .map(i => `<tr><td><span class="chip ${blLvl[i.level][1]}">${blLvl[i.level][0]}</span></td><td>${esc(i.label)}</td><td class="mu">${esc(i.detail || '')}</td></tr>`).join('');
    return q;
  };
  const simPaint = s => { $('#simBox').innerHTML = !s ? '<p class="note">Not checked yet.</p>' : `<p>${s.too_close ? '<span class="chip bad">Too close to an earlier post</span>' : '<span class="chip ok">Different enough</span>'} <span class="note">against ${s.compared} posts, every brand</span></p>
    <table class="blck"><tr><td>Closest wording</td><td><b>${Math.round((s.body?.score || 0) * 100)}%</b> shared</td><td class="mu">${esc(s.body?.title || '')}${s.body?.brand ? ` (${esc(s.body.brand)})` : ''}</td></tr>
    <tr><td>Closest title</td><td><b>${Math.round((s.title?.score || 0) * 100)}%</b> alike</td><td class="mu">${esc(s.title?.title || '')}${s.title?.brand ? ` (${esc(s.title.brand)})` : ''}</td></tr></table>
    <p class="note">Limits: 12% of 5-word runs shared, or titles 60% alike, counts as too close.</p>`; };
  paint(); simPaint(p.similarity);
  el.querySelectorAll('.blf input, .blf textarea').forEach(x => x.addEventListener('input', paint));
  const msg = t => { $('#bMsg').textContent = t; }, nmsg = t => { $('#nMsg').textContent = t; };
  const reload = () => blPost(el, id);

  const save = async (silent) => {
    const q = paint(), media = p.media || [];
    const v = { title: q.title, meta_description: q.meta_description, slug: q.slug, target_keyword: q.target_keyword, related_keywords: q.related_keywords, body_md: q.body_md, faq: q.faq,
      cta: q.cta, social_caption: q.social_caption, google_caption: q.google_caption, publish_at: q.publish_at, seo_check: q.seo_check || p.seo_check, media, updated_at: new Date().toISOString() };
    const { error: e } = await sb.from('mkt_blog_posts').update(v).eq('id', id);
    if (e) { msg(e.message); return false; }
    Object.assign(p, v); if (!silent) msg('Saved.');
    return true;
  };
  const sv = $('#bSave'); if (sv) sv.onclick = async () => { if (await save()) { try { simPaint((await blFn({ mode: 'similar', post_id: id })).similarity); } catch (_) { /* shown on next check */ } } };
  $('#bPic').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { p.media = await mkUpload(p.org_id, 'blog', [f]); await save(true); reload(); } catch (err) { msg(err.message); }
  };
  $('#bDes').onchange = async e => {
    const d = (designs || []).find(x => x.id === e.target.value); const png = d && (d.files || []).find(socImg); if (!png) return;
    p.media = [png]; await save(true); reload();
  };
  $('#bSim').onclick = async () => { $('#simBox').innerHTML = '<p class="note">Checking against every post…</p>'; try { if (editable) await save(true); simPaint((await blFn({ mode: 'similar', post_id: id })).similarity); } catch (e) { $('#simBox').textContent = e.message; } };
  const send = $('#bSend');
  if (send) send.onclick = async () => {
    if (!(await save(true))) return;
    if (p.seo_check?.fails) { nmsg('Fix the red items in the SEO check first.'); return; }
    if (p.similarity?.too_close && !confirm('This post is close to an earlier one. Send it anyway?')) return;
    const c = S.mkClients.find(x => x.org_id === p.org_id);
    if (!confirm(c?.standing ? 'This client has standing approval, so it goes straight to Approved. Go ahead?' : `Send "${p.title}" to ${c?.name || 'the client'} to approve?`)) return;
    const { error: e } = await sb.rpc('mkt_blog_send', { p_org: p.org_id, p_ids: [id] });
    if (e) return nmsg(e.message); reload();
  };
  const re = $('#bRe');
  if (re) re.onclick = async () => {
    if (!(await save(true))) return;
    re.disabled = true; nmsg('Claude is rewriting the post and re-checking it. A minute or two…');
    try { const r = await blFn({ mode: 'rewrite', post_id: id, instruction: $('#bInstr').value }); nmsg(`Rewritten (US$${Number(r.cost_usd || 0).toFixed(2)}).`); setTimeout(reload, 600); }
    catch (e) { nmsg(e.message); re.disabled = false; }
  };
  const html = () => blHtml(read(), brand);
  const xh = $('#xHtml'); if (xh) {
    xh.onclick = () => blCopy(html(), xh);
    $('#xDl').onclick = () => { blSave(new Blob([`<!-- ${p.title} -->\n${html()}\n`], { type: 'text/html;charset=utf-8' }), `${p.slug || 'post'}.html`); blExported(); };
    $('#xMd').onclick = () => { blSave(new Blob([blMarkdown(read())], { type: 'text/markdown;charset=utf-8' }), `${p.slug || 'post'}.md`); blExported(); };
    $('#xYoast').onclick = () => blCopy(`SEO title: ${p.title}\nMeta description: ${p.meta_description || ''}\nSlug: ${p.slug || ''}\nFocus keyphrase: ${p.target_keyword || ''}\nRelated keyphrases: ${(p.related_keywords || []).join(', ')}`, $('#xYoast'));
    xh.addEventListener('click', blExported);
  }
  async function blExported() { if (p.status === 'approved') { await sb.from('mkt_blog_posts').update({ status: 'exported', exported_at: new Date().toISOString() }).eq('id', id); p.status = 'exported'; } }
  const lv = $('#bLive');
  if (lv) {
    const t = new Date(Date.now() + 864e5); $('#bSocD').value = melParts(t.toISOString()).date;
    lv.onclick = async () => {
      const at = $('#bMkSoc').checked ? melToIso($('#bSocD').value, $('#bSocT').value || '07:30') : null;
      const { data: n, error: e } = await sb.rpc('mkt_blog_mark_live', { p_post: id, p_url: $('#bUrl').value.trim(), p_social_at: at });
      if (e) return nmsg(e.message); nmsg(n ? `Recorded. ${n} posts added to the Social calendar, approved.` : 'Recorded.'); setTimeout(reload, 900);
    };
  }
  const dr = $('#bDrop');
  if (dr) dr.onclick = async () => {
    if (!confirm('Drop this post? Its keyword becomes free again.')) return;
    const { error: e } = await sb.from('mkt_blog_posts').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', id);
    if (e) return nmsg(e.message);
    if (p.item_id) await sb.from('mkt_items').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', p.item_id).in('status', ['draft', 'awaiting', 'changes', 'approved']);
    location.hash = `#/work/blog/${p.brand_id}`;
  };
}

/* ================= the client's Blog ideas page ================= */
async function hmIdeas(el) {
  const [{ data, error }, { data: brands }] = await Promise.all([
    sb.from('mkt_blog_ideas').select('id,kind,idea,status,hangr_note,created_at,created_by_email,brand_id').eq('org_id', S.org.id).eq('source', 'client').order('created_at', { ascending: false }).limit(100),
    sb.rpc('mkt_client_brands', { p_org: S.org.id })]);
  if (error) return mkErr(el, error);
  const act = canMktAct() || isMarketer(), B = brands || [];
  el.innerHTML = `${act ? `<div class="card" style="margin-bottom:14px"><h2>What should we write about?</h2>
      <p class="note">Hangr writes blog posts for your website that help people nearby find you on Google. Tell us what matters: a suburb you want more work from, a service to push, a local team or event you support, a question customers keep asking. We turn the good ones into posts and send them to you to approve.</p>
      <div class="row"><select id="hiKind">${BL_KINDS.map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select>${B.length > 1 ? `<select id="hiBrand"><option value="">Any of our businesses</option>${B.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select>` : ''}</div>
      <textarea id="hiText" placeholder="e.g. We sponsor the Williamstown Juniors footy club and clean their jumpers every week" style="margin-top:8px"></textarea>
      <div class="row" style="margin-top:8px"><button class="btn" id="hiGo">Send the idea</button><span class="note" id="hiMsg"></span></div></div>` : ''}
    <h2>Your ideas</h2>
    ${(data || []).length ? `<div class="card scroll"><table><tr><th>Sent</th><th>About</th><th>Idea</th><th>Status</th></tr>
      ${data.map(i => `<tr><td>${mkDay(i.created_at)}</td><td>${esc(blKind(i.kind))}</td><td style="white-space:pre-wrap;max-width:460px">${esc(i.idea)}</td>
        <td>${i.status === 'used' ? '<span class="chip ok">Being written</span>' : i.status === 'declined' ? `<span class="chip">Not this time</span>${i.hangr_note ? `<div class="note">${esc(i.hangr_note)}</div>` : ''}` : '<span class="chip brass">With Hangr</span>'}</td></tr>`).join('')}</table></div>`
      : '<p class="note">No ideas sent yet.</p>'}`;
  const go = $('#hiGo');
  if (go) go.onclick = async () => {
    const t = $('#hiText').value.trim(); if (!t) { $('#hiMsg').textContent = 'Write the idea first.'; return; }
    go.disabled = true;
    const { error: e } = await sb.rpc('mkt_blog_suggest', { p_org: S.org.id, p_kind: $('#hiKind').value, p_idea: t, p_brand: $('#hiBrand')?.value || null });
    if (e) { $('#hiMsg').textContent = e.message; go.disabled = false; return; }
    hmIdeas(el);
  };
}
