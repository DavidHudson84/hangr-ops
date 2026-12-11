/* Hangr Marketing: infographic builder (11 Dec 2026, migration 0107, Edge Function mkt-infographic).
   Workroom > Infographics (#/work/infographics, one at #/work/infographics/<id>): pick a brand and one of its services,
   ask Claude for ideas or name a topic and a layout (steps, tips, do and don't, how often, care symbols, before and
   after), Claude writes the words from the brand kit, the service notes and the brand's own website pages, then Hangr
   edits, ticks every general-knowledge fact as checked, previews it at four sizes, renders PNGs (and an A4 PDF) through
   the design pipeline (one mkt_designs row per size, hangr-workers design.yml), and uses it: on a new social post, on a
   blog post, or sent to the client to approve. Layouts live in design/templates.js (info-*).
   David's rules (11 Dec 2026): never quote prices; no invented facts or statistics; Australian English. */

const IG_ST = { draft: ['Draft', ''], checked: ['Facts checked', 'ok'], sent: ['Sent to client', 'brass'], archived: ['Archived', ''] };
const igChip = s => { const [t, c] = IG_ST[s] || [s, '']; return `<span class="chip ${c}">${esc(t)}</span>`; };
const IG_SIZES = [['info-square', 'Square post'], ['info-portrait', 'Portrait post'], ['info-a4', 'A4 print'], ['info-blog', 'Blog width']];
const IG_SRC = { website: 'Website', service_notes: 'Service notes', brand: 'Brand kit', general: 'General care knowledge' };
const IG_PRICE = /\$\s?\d|\bA?\$|\bprice[sd]?\b|\bpricing\b|\bcost(s|ing)?\b|\bcheap|\baffordable|\bdiscount|\bfree\b|\bper cent off|% off|\bvalue for money/i;

async function igFn(body) {
  const { data, error } = await sb.functions.invoke('mkt-infographic', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (_) { /* keep */ } throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
const igTexts = (c, caption) => [c.title, c.subtitle, c.intro, c.footer, c.cta, caption, ...(c.items || []).flatMap(i => [i.title, i.text, i.when]), ...(c.dos || []), ...(c.donts || [])].filter(x => x && String(x).trim());
const igPriceHits = (c, caption) => igTexts(c, caption).filter(t => IG_PRICE.test(t));

async function igBrands() {
  const orgIds = S.mkClients.map(c => c.org_id);
  const [{ data: brands, error }, { data: profs }] = await Promise.all([
    sb.from('mkt_brands').select('*').in('org_id', orgIds.length ? orgIds : ['00000000-0000-0000-0000-000000000000']).eq('active', true).order('name'),
    sb.from('mkt_blog_profiles').select('brand_id,services')]);
  if (error) throw error;
  return (brands || []).filter(b => !/wheelie/i.test(b.name)).map(b => ({ ...b, services: ((profs || []).find(p => p.brand_id === b.id) || {}).services || [] }));
}

/* ================= Workroom > Infographics ================= */
async function wkInfographics(el, arg) {
  if (arg) return igEdit(el, arg);
  let brands;
  try { brands = await igBrands(); } catch (e) { return mkErr(el, e); }
  const [{ data: list, error }, { data: des }] = await Promise.all([
    sb.from('mkt_infographics').select('id,brand_id,service,topic,layout,status,content,updated_at,cost_usd').neq('status', 'archived').order('updated_at', { ascending: false }).limit(300),
    sb.from('mkt_designs').select('infographic_id,template,status').not('infographic_id', 'is', null)]);
  if (error) return mkErr(el, error);
  const L = HangrDesign.INFO_LAYOUTS, bn = id => (brands.find(b => b.id === id) || {}).name || '–';
  const sizes = id => (des || []).filter(d => d.infographic_id === id).map(d => `<span class="chip ${d.status === 'done' ? 'ok' : d.status === 'failed' ? 'bad' : 'warn'}">${esc((IG_SIZES.find(s => s[0] === d.template) || [, d.template])[1])}</span>`).join(' ');
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>New infographic</h2>
      <div class="row"><select id="igBrand">${brands.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select>
        <select id="igSvc"></select><button class="btn ghost" id="igIdeas">Suggest ideas</button></div>
      <div id="igIdeaBox"></div>
      <div class="row" style="margin-top:8px"><input id="igTopic" style="flex:1;min-width:280px" placeholder="What it's about, e.g. How our curtain cleaning works">
        <select id="igLayout">${Object.entries(L).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
      <label>Notes for Claude (optional: what to stress, what to leave out, what the photos show)<textarea id="igNotes" style="min-height:60px"></textarea></label>
      <div class="row"><button class="btn" id="igWrite">Write it with Claude</button><span id="igMsg" class="note"></span></div>
      <p class="note">Claude takes the business's own steps and claims only from its website pages, service notes and brand kit, and adds well-known care advice, each fact tagged with where it came from. Tick the general-knowledge facts as checked before it can go to the client. Never prices. About US$0.05 a draft.</p></div>
    <div class="card scroll"><table><tr><th>Infographic</th><th>Brand</th><th>Service</th><th>Layout</th><th>Status</th><th>Sizes</th><th>Changed</th></tr>
      ${(list || []).map(g => `<tr class="click" data-g="${g.id}"><td>${esc(g.content?.title || g.topic)}</td><td>${esc(bn(g.brand_id))}</td><td>${esc(g.service || '')}</td><td>${esc(L[g.layout] || g.layout)}</td>
        <td>${igChip(g.status)}</td><td>${sizes(g.id)}</td><td>${mkWhen(g.updated_at)}</td></tr>`).join('') || '<tr><td colspan="7" class="mu">No infographics yet.</td></tr>'}</table></div>`;
  const svcFill = () => { const b = brands.find(x => x.id === $('#igBrand').value); $('#igSvc').innerHTML = `<option value="">Any service</option>${(b?.services || []).map(s => `<option>${esc(s.name)}</option>`).join('')}`; };
  $('#igBrand').onchange = () => { svcFill(); $('#igIdeaBox').innerHTML = ''; };
  svcFill();
  const msg = s => { $('#igMsg').textContent = s; };
  $('#igIdeas').onclick = async () => {
    const btn = $('#igIdeas'); btn.disabled = true; $('#igIdeaBox').innerHTML = '<p class="note">Claude is reading the website and thinking…</p>';
    try {
      const r = await igFn({ mode: 'ideas', brand_id: $('#igBrand').value, service: $('#igSvc').value });
      $('#igIdeaBox').innerHTML = `<table style="margin-top:8px">${(r.ideas || []).map((i, n) => `<tr><td><b>${esc(i.topic)}</b><div class="note">${esc(i.why)}</div></td><td>${esc(L[i.layout] || i.layout)}</td>
        <td><button class="btn ghost" data-i="${n}">Use this</button></td></tr>`).join('')}</table><p class="note">Cost US$${Number(r.cost_usd || 0).toFixed(3)}</p>`;
      $('#igIdeaBox').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const i = r.ideas[b.dataset.i]; $('#igTopic').value = i.topic; $('#igLayout').value = i.layout; $('#igTopic').focus(); });
    } catch (e) { $('#igIdeaBox').innerHTML = `<p class="note err">${esc(e.message)}</p>`; }
    btn.disabled = false;
  };
  $('#igWrite').onclick = async () => {
    const topic = $('#igTopic').value.trim(); if (!topic) return msg('Say what it is about first.');
    const btn = $('#igWrite'); btn.disabled = true; msg('Claude is reading the website and writing it (about a minute)…');
    try {
      const r = await igFn({ mode: 'draft', brand_id: $('#igBrand').value, service: $('#igSvc').value, topic, layout: $('#igLayout').value, notes: $('#igNotes').value });
      location.hash = `#/work/infographics/${r.id}`;
    } catch (e) { msg(e.message); btn.disabled = false; }
  };
  el.querySelectorAll('[data-g]').forEach(tr => tr.onclick = () => { location.hash = `#/work/infographics/${tr.dataset.g}`; });
}

async function igEdit(el, id) {
  const { data: g, error } = await sb.from('mkt_infographics').select('*').eq('id', id).single();
  if (error) return mkErr(el, error);
  const [{ data: brand, error: be }, { data: des }, { data: posts }] = await Promise.all([
    sb.from('mkt_brands').select('*').eq('id', g.brand_id).single(),
    sb.from('mkt_designs').select('id,template,status,files,error,item_id,updated_at').eq('infographic_id', id),
    sb.from('mkt_blog_posts').select('id,title,status,media').eq('brand_id', g.brand_id).not('status', 'in', '(cancelled,imported)').order('created_at', { ascending: false }).limit(60)]);
  if (be) return mkErr(el, be);
  const D = des || [], H = HangrDesign;
  const c = JSON.parse(JSON.stringify(g.content || {})); c.items = c.items || []; c.dos = c.dos || []; c.donts = c.donts || [];
  const photos = { ...(g.photos || {}) }, sources = JSON.parse(JSON.stringify(g.sources || []));
  let layout = g.layout, size = 'info-portrait';
  const urls = await mkUrls([photos.photo, photos.photo2, ...D.flatMap(d => (d.files || []).map(f => f.path))]);
  const pUrl = { photo: photos.photo ? urls[photos.photo] : null, photo2: photos.photo2 ? urls[photos.photo2] : null };
  const dFor = t => D.find(d => d.template === t);
  const png = d => (d?.files || []).find(f => f.type === 'image/png');
  const iconSel = v => `<select data-k="icon">${['', ...H.ICON_KEYS].map(k => `<option ${k === v ? 'selected' : ''}>${k}</option>`).join('')}</select>`;
  const symSel = v => `<select data-k="symbol">${Object.entries(H.CARE).map(([k, x]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(x[0])}</option>`).join('')}</select>`;

  el.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(c.title || g.topic)} <span class="mu">${esc(brand.name)}${g.service ? ' · ' + esc(g.service) : ''}</span></h2>
      <a href="#/work/infographics">All infographics</a></div>
    <div class="row" style="align-items:flex-start;gap:24px"><div style="flex:1;min-width:340px;max-width:640px">
      <p class="note">Topic: ${esc(g.topic)} ${igChip(g.status)} ${g.cost_usd ? `· Claude cost US$${Number(g.cost_usd).toFixed(3)}` : ''}</p>
      <label>Layout<select id="igL">${Object.entries(H.INFO_LAYOUTS).map(([k, v]) => `<option value="${k}" ${k === layout ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label>Title<input id="ig_title" style="width:100%" value="${esc(c.title || '')}"></label>
      <label>Under the title<input id="ig_subtitle" style="width:100%" value="${esc(c.subtitle || '')}"></label>
      <label>Intro<textarea id="ig_intro" style="min-height:50px">${esc(c.intro || '')}</textarea></label>
      <div id="igItems"></div>
      <label>Note at the bottom<input id="ig_footer" style="width:100%" value="${esc(c.footer || '')}"></label>
      <label>Call to action<input id="ig_cta" value="${esc(c.cta || '')}"></label>
      <div id="igPhotos"></div>
      <label>Social caption<textarea id="igCap" style="min-height:90px">${esc(g.caption || '')}</textarea></label>
      <label>Alt text (blogs, screen readers)<textarea id="igAlt" style="min-height:44px">${esc(g.alt_text || '')}</textarea></label>
      <h3 style="margin-top:14px">Facts and where they came from</h3><div id="igSrc"></div>
      <div id="igWarn"></div>
      <div class="row" style="margin-top:10px"><button class="btn" id="igSave">Save</button><button class="btn ghost" id="igRe">Rewrite with Claude</button>
        <button class="btn ghost" id="igPrint">Print A4 now</button><button class="btn ghost" id="igArch">Archive</button></div>
      <div id="igMsg2" class="note" style="margin-top:6px"></div>
      <h3 style="margin-top:16px">Render files</h3>
      <div class="row">${IG_SIZES.map(([k, n]) => `<label class="note" style="display:inline-flex;gap:4px;align-items:center"><input type="checkbox" class="igSz" value="${k}" checked> ${n}</label>`).join('')}
        <button class="btn" id="igRender">Render files</button></div>
      <div id="igFiles"></div>
      <h3 style="margin-top:16px">Use it</h3><div id="igUse"></div>
    </div><div style="flex:0 0 auto"><div class="row" id="igSzTabs" style="margin-bottom:6px">${IG_SIZES.map(([k, n]) => `<button class="btn ghost" data-sz="${k}">${n}</button>`).join('')}</div><div id="igPrev"></div></div></div></div>`;

  const msg = s => { $('#igMsg2').textContent = s; };
  const fields = () => ({ ...c, layout, photo: photos.photo || '', photo2: photos.photo2 || '' });
  let tm;
  const prev = () => {
    const px = H.pixelSize(size);
    dsFrame($('#igPrev'), H.render(size, brand, fields(), { photoUrl: pUrl.photo, photo2Url: pUrl.photo2 }), px.w, px.h, 460);
    $('#igSzTabs').querySelectorAll('[data-sz]').forEach(b => { b.className = b.dataset.sz === size ? 'btn' : 'btn ghost'; });
    warn();
  };
  const later = () => { clearTimeout(tm); tm = setTimeout(prev, 300); };
  $('#igSzTabs').querySelectorAll('[data-sz]').forEach(b => b.onclick = () => { size = b.dataset.sz; prev(); });

  // the items, which change with the layout
  function items() {
    const box = $('#igItems');
    if (layout === 'dos_donts') {
      box.innerHTML = `<div class="row" style="align-items:flex-start"><label style="flex:1">${esc(c.do_title || 'Do')}, one per line<textarea id="igDos" style="min-height:110px">${esc(c.dos.join('\n'))}</textarea></label>
        <label style="flex:1">${esc(c.dont_title || 'Don’t')}, one per line<textarea id="igDonts" style="min-height:110px">${esc(c.donts.join('\n'))}</textarea></label></div>`;
      $('#igDos').oninput = e => { c.dos = e.target.value.split('\n').map(s => s.trim()).filter(Boolean); later(); };
      $('#igDonts').oninput = e => { c.donts = e.target.value.split('\n').map(s => s.trim()).filter(Boolean); later(); };
      return;
    }
    const care = layout === 'care_symbols', sched = layout === 'schedule';
    box.innerHTML = `<b>${care ? 'Symbols' : layout === 'steps' ? 'Steps' : 'Items'}</b>${c.items.map((it, n) => `<div class="row igRow" data-n="${n}" style="align-items:flex-start;margin:4px 0;padding:6px;border:1px solid var(--line);border-radius:6px">
        ${care ? symSel(it.symbol) : iconSel(it.icon)}
        <div style="flex:1;min-width:200px">${care ? '' : `<input data-k="title" value="${esc(it.title || '')}" placeholder="Title">`}
          <input data-k="text" value="${esc(it.text || '')}" placeholder="${care ? 'Tip (optional)' : 'One sentence'}" style="margin-top:4px">
          ${sched ? `<input data-k="when" value="${esc(it.when || '')}" placeholder="How often, e.g. Once a year" style="margin-top:4px">` : ''}</div>
        <span><button class="btn ghost" data-mv="-1" title="Up">↑</button><button class="btn ghost" data-mv="1" title="Down">↓</button><button class="btn ghost" data-x title="Remove">✕</button></span></div>`).join('')}
      <button class="btn ghost" id="igAdd">Add ${care ? 'a symbol' : 'one'}</button>`;
    box.querySelectorAll('.igRow').forEach(r => {
      const it = c.items[+r.dataset.n];
      r.querySelectorAll('[data-k]').forEach(i => { i.oninput = i.onchange = () => { it[i.dataset.k] = i.value; later(); }; });
      r.querySelector('[data-x]').onclick = () => { c.items.splice(+r.dataset.n, 1); items(); prev(); };
      r.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => { const n = +r.dataset.n, m = n + +b.dataset.mv; if (m < 0 || m >= c.items.length) return; [c.items[n], c.items[m]] = [c.items[m], c.items[n]]; items(); prev(); });
    });
    $('#igAdd').onclick = () => { c.items.push(care ? { symbol: 'wash-30', text: '' } : { icon: 'check', title: '', text: '', when: '' }); items(); prev(); };
  }
  function photoBox() {
    const box = $('#igPhotos');
    if (layout !== 'before_after') { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="row">${[['photo', 'Before photo', 'before_label'], ['photo2', 'After photo', 'after_label']].map(([k, n, lk]) => `<div style="flex:1;min-width:200px">
      <label>${n}<input type="file" accept="image/*" data-ph="${k}"></label><span class="note">${photos[k] ? esc(photos[k].split('/').pop()) : 'No photo yet'}</span>
      <label>Label<input data-lab="${lk}" value="${esc(c[lk] || (k === 'photo' ? 'Before' : 'After'))}"></label></div>`).join('')}</div>`;
    box.querySelectorAll('[data-lab]').forEach(i => i.oninput = () => { c[i.dataset.lab] = i.value; later(); });
    box.querySelectorAll('[data-ph]').forEach(i => i.onchange = async e => {
      const f = e.target.files[0]; if (!f) return; msg('Uploading…');
      try { const [up] = await mkUpload(g.org_id, 'infographic-photos', [f]); photos[i.dataset.ph] = up.path; pUrl[i.dataset.ph] = (await mkUrls([up.path]))[up.path]; msg('Photo added. Save to keep it.'); photoBox(); prev(); }
      catch (err) { msg(err.message); }
    });
  }
  function srcBox() {
    $('#igSrc').innerHTML = sources.length ? `<table><tr><th>Fact</th><th>From</th><th>Checked</th></tr>${sources.map((s, n) => `<tr><td>${esc(s.claim)}</td>
        <td>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(IG_SRC[s.source] || s.source)}</a>` : esc(IG_SRC[s.source] || s.source)}</td>
        <td><input type="checkbox" data-ok="${n}" ${s.ok ? 'checked' : ''}></td></tr>`).join('')}</table>
      <p class="note">Website, service notes and brand kit facts come ticked. General care knowledge needs a person to check it before it goes to the client. If a fact is wrong, change or remove the words above, then tick it.</p>` : '<p class="note">No facts listed.</p>';
    $('#igSrc').querySelectorAll('[data-ok]').forEach(x => x.onchange = () => { sources[+x.dataset.ok].ok = x.checked; warn(); });
  }
  function warn() {
    const hits = igPriceHits(c, $('#igCap').value), open = sources.filter(s => !s.ok).length;
    const fnChecks = (g.checks || []).filter(x => x.kind === 'number');
    $('#igWarn').innerHTML = [hits.length ? `<div class="card alert" style="margin-top:8px"><b>Mentions price or cost (not allowed):</b><br>${hits.map(esc).join('<br>')}</div>` : '',
      open ? `<div class="card alert" style="margin-top:8px">${open} fact${open > 1 ? 's' : ''} still to check before it can go to the client.</div>` : '',
      fnChecks.length ? `<div class="card alert" style="margin-top:8px"><b>Numbers Claude used that aren't on the website (check them):</b><br>${fnChecks.map(x => esc(x.text)).join('<br>')}</div>` : ''].join('');
  }
  const ready = () => !igPriceHits(c, $('#igCap').value).length && sources.every(s => s.ok);

  ['title', 'subtitle', 'intro', 'footer', 'cta'].forEach(k => { $('#ig_' + k).oninput = e => { c[k] = e.target.value; later(); }; });
  $('#igCap').oninput = () => warn();
  $('#igL').onchange = e => { layout = e.target.value; items(); photoBox(); prev(); };
  items(); photoBox(); srcBox(); prev();

  const save = async (extra = {}) => {
    const status = g.status === 'sent' ? 'sent' : ready() ? 'checked' : 'draft';
    const { error: e } = await sb.from('mkt_infographics').update({ content: c, layout, photos, sources, caption: $('#igCap').value.trim(), alt_text: $('#igAlt').value.trim(),
      status, updated_at: new Date().toISOString(), ...extra }).eq('id', id);
    if (e) throw e;
    g.status = extra.status || status;
  };
  $('#igSave').onclick = async () => { try { await save(); msg('Saved.'); } catch (e) { msg(e.message); } };
  $('#igPrint').onclick = () => dsPrint(H.render('info-a4', brand, fields(), { photoUrl: pUrl.photo, photo2Url: pUrl.photo2 }));
  $('#igArch').onclick = async () => { if (!confirm('Archive this infographic? Rendered files stay where they are used.')) return; try { await save({ status: 'archived' }); location.hash = '#/work/infographics'; } catch (e) { msg(e.message); } };
  $('#igRe').onclick = async () => {
    const ins = prompt('What should Claude change? (e.g. "shorter", "add a step about hooks", "friendlier title")', ''); if (ins === null) return;
    const b = $('#igRe'); b.disabled = true; msg('Saving your edits, then Claude is rewriting (about a minute)…');
    try { await save(); await igFn({ mode: 'rewrite', id, instruction: ins }); igEdit(el, id); } catch (e) { msg(e.message); b.disabled = false; }
  };
  $('#igRender').onclick = async () => {
    const sz = [...el.querySelectorAll('.igSz:checked')].map(x => x.value); if (!sz.length) return msg('Tick at least one size.');
    if (igPriceHits(c, '').length) return msg('Take out the price or cost words first.');
    try {
      await save();
      const { error: e } = await sb.rpc('mkt_infographic_render', { p_id: id, p_sizes: sz }); if (e) throw e;
      msg('Queued. Files appear here once the renderer has run (every two hours in working hours, or start "Design renders" in hangr-workers on GitHub).');
      setTimeout(() => igEdit(el, id), 800);
    } catch (e) { msg(e.message); }
  };

  // rendered files
  $('#igFiles').innerHTML = D.length ? `<table>${IG_SIZES.filter(([k]) => dFor(k)).map(([k, n]) => { const d = dFor(k), [st, sc] = DS_STATUS[d.status] || [d.status, ''];
      return `<tr><td>${n}</td><td><span class="chip ${sc}">${st}</span>${d.status === 'failed' ? ` <span class="note">${esc(d.error || '')}</span>` : ''}</td><td>${mkFiles(d.files, urls)}</td></tr>`; }).join('')}</table>`
    : '<p class="note">Nothing rendered yet.</p>';

  // use it: social post, blog post, client approval
  const done = IG_SIZES.filter(([k]) => png(dFor(k)));
  const postSizes = done.filter(([k]) => k === 'info-square' || k === 'info-portrait');
  const blogD = dFor('info-blog'), blogPng = png(blogD);
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
  $('#igUse').innerHTML = !done.length ? '<p class="note">Render the files first.</p>' : `
    <div class="card" style="margin:6px 0">${postSizes.length ? `<b>Social post</b><div class="row"><select id="igPS">${postSizes.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
      <input type="date" id="igPD" value="${tomorrow}"><input type="time" id="igPT" value="12:15">
      ${SOC_CH.map(([k, n]) => `<label class="note" style="display:inline-flex;gap:3px;align-items:center"><input type="checkbox" class="igCh" value="${k}" ${k === 'facebook' || k === 'instagram' ? 'checked' : ''}>${n}</label>`).join('')}
      <button class="btn" id="igPost">Make a social post</button></div><p class="note">Goes on the Social calendar as a draft with this caption and picture, to send to the client with the month.</p>` : '<p class="note">Render a square or portrait size to use it on a social post.</p>'}</div>
    <div class="card" style="margin:6px 0">${blogPng ? `<b>Blog post</b><div class="row"><select id="igBP">${(posts || []).map(p => `<option value="${p.id}">${esc(p.title || 'Untitled')} (${esc(p.status)})</option>`).join('')}</select>
      <button class="btn" id="igBlog" ${(posts || []).length ? '' : 'disabled'}>Add to blog post</button></div><p class="note">Adds the blog-width picture to the post's pictures. Alt text: ${esc(g.alt_text || '–')}</p>` : '<p class="note">Render the blog width to add it to a blog post.</p>'}</div>
    <div class="card" style="margin:6px 0"><b>Client approval</b><div class="row">${D.some(d => d.item_id) ? '<span class="chip brass">Sent to the client to approve</span>' : ''}
      <button class="btn" id="igSend">Send to client to approve</button></div><p class="note">Sends every rendered size (and the A4 PDF) as one approval item. Needs every fact checked and no price words.</p></div>`;
  const pb = $('#igPost');
  if (pb) pb.onclick = async () => {
    const d = dFor($('#igPS').value), file = png(d), date = $('#igPD').value, time = $('#igPT').value;
    const ch = [...el.querySelectorAll('.igCh:checked')].map(x => x.value);
    if (!date || !time || !ch.length) return msg('Pick a date, time and at least one channel.');
    try {
      await save();
      const at = melToIso(date, time);
      const { error: e } = await sb.from('mkt_social_posts').insert({ org_id: g.org_id, brand_id: g.brand_id, post_at: at, topic: g.layout === 'care_symbols' || g.layout === 'tips' || g.layout === 'dos_donts' ? 'care tip' : g.layout === 'before_after' ? 'before and after' : 'service spotlight',
        caption: $('#igCap').value.trim(), channels: ch, image_idea: 'infographic: ' + (c.title || g.topic), media: [file], design_id: d.id, status: 'draft', source: 'manual' });
      if (e) throw e;
      msg(`Added to the Social calendar for ${date} ${time}. Open Workroom › Social to see it.`);
    } catch (e) { msg(e.message); }
  };
  const bb = $('#igBlog');
  if (bb) bb.onclick = async () => {
    const p = (posts || []).find(x => x.id === $('#igBP').value); if (!p) return;
    if ((p.media || []).some(m => m.path === blogPng.path)) return msg('It is already on that post.');
    const { error: e } = await sb.from('mkt_blog_posts').update({ media: [...(p.media || []), { ...blogPng, alt: g.alt_text || '' }], updated_at: new Date().toISOString() }).eq('id', p.id);
    if (e) return msg(e.message);
    p.media = [...(p.media || []), blogPng]; msg(`Added to "${p.title}". It shows with the post's pictures in Workroom › Blog.`);
  };
  const sd = $('#igSend');
  if (sd) sd.onclick = async () => {
    if (!ready()) return msg('Check every fact (tick it) and take out any price words first.');
    const media = D.flatMap(d => (d.files || []).filter(f => f.type === 'image/png' || f.type === 'application/pdf'));
    if (!media.length) return msg('Render the files first.');
    const due = prompt('When should it go out? (e.g. 2027-01-15, or leave blank)', '');
    try {
      await save();
      const { data: it, error: e } = await sb.from('mkt_items').insert({ org_id: g.org_id, kind: 'post', title: 'Infographic · ' + (c.title || g.topic), body: $('#igCap').value.trim(), media,
        due_at: due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(due + 'T09:00:00+11:00').toISOString() : null, status: 'awaiting' }).select('id').single();
      if (e) throw e;
      await sb.from('mkt_designs').update({ item_id: it.id }).eq('infographic_id', id);
      await save({ status: 'sent' });
      msg('Sent. It is in the client\'s To approve list and in Workroom › Approvals.');
    } catch (e) { msg(e.message); }
  };
}
