/* Hangr Ops: Training (11 Dec 2026, migration 0075).
   How-to guides for every login, per business. Guides live in training_guides (body = sections of blocks),
   screenshots in the private 'training' bucket at <org_id>/<slug>/<file>, opened with signed URLs.
   Staff tick "I've read this" (training_reads); admins see drafts and who has read each guide.
   Guides are published by scripts/hangr_ops/training_publish.py in the AIOS workspace. */

const TR_CSS = `
.tr-lib{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:14px;margin-bottom:22px}
.tr-card{display:flex;flex-direction:column;gap:8px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;text-decoration:none;color:var(--ink);box-shadow:0 1px 2px rgba(22,32,46,.04);transition:border-color .15s,transform .15s}
.tr-card:hover{border-color:var(--brass);transform:translateY(-1px)}
.tr-card h3{margin:0;font-family:var(--serif);font-weight:600;font-size:19px;letter-spacing:-.01em}
.tr-card p{margin:0;color:var(--mute);font-size:13.5px;line-height:1.5}
.tr-meta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;color:var(--mute)}
.tr-area{font-family:var(--serif);font-size:15px;font-weight:600;margin:6px 0 10px;color:var(--accent)}
.tr-hero{background:var(--ink);color:#F4F0E7;border-radius:16px;padding:26px 28px;margin-bottom:18px;position:relative;overflow:hidden}
.tr-hero:after{content:"";position:absolute;right:-40px;top:-40px;width:220px;height:220px;border-radius:50%;border:34px solid rgba(176,137,79,.16)}
.tr-hero .eye{color:var(--brass);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.tr-hero h1{font-family:var(--serif);font-weight:600;font-size:30px;margin:6px 0 8px;letter-spacing:-.015em}
.tr-hero p{max-width:680px;color:#D9DDE3;line-height:1.55;margin:0 0 14px}
.tr-hero .tr-meta{color:#C9CFD8}.tr-hero .chip{background:rgba(255,255,255,.1);color:#F4F0E7}
.tr-hero .btn{background:var(--brass);border-color:var(--brass);color:var(--ink)}
.tr-hero .btn.ghost{background:transparent;color:#F4F0E7;border-color:rgba(255,255,255,.3)}
.tr-wrap{display:grid;grid-template-columns:220px minmax(0,1fr);gap:22px;align-items:start}
.tr-toc{position:sticky;top:14px;font-size:13px}
.tr-toc .seg{margin-bottom:12px}
.tr-toc a{display:flex;gap:8px;padding:6px 8px;border-radius:8px;color:var(--ink);text-decoration:none;line-height:1.3}
.tr-toc a:hover{background:var(--accent-soft)}
.tr-toc a i{font-style:normal;color:var(--brass);font-family:var(--serif);font-weight:600;min-width:16px}
.tr-toc .grp{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--mute);margin:12px 8px 4px}
.tr-sec{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px 24px;margin-bottom:16px;scroll-margin-top:14px}
.tr-sec>header{display:flex;align-items:baseline;gap:12px;margin-bottom:12px}
.tr-sec>header .n{font-family:var(--serif);font-size:26px;font-weight:600;color:var(--brass);line-height:1}
.tr-sec>header h2{font-family:var(--serif);font-weight:600;font-size:21px;margin:0;letter-spacing:-.01em;flex:1}
.tr-sec h3{font-family:var(--serif);font-weight:600;font-size:16px;margin:20px 0 8px}
.tr-sec p{line-height:1.6;margin:0 0 12px;max-width:760px}
.tr-sec a{color:var(--ink);text-decoration:underline;text-decoration-color:var(--brass);text-underline-offset:3px}
ol.tr-steps{counter-reset:s;list-style:none;padding:0;margin:0 0 14px;max-width:760px}
ol.tr-steps li{counter-increment:s;position:relative;padding:6px 0 6px 40px;line-height:1.55}
ol.tr-steps li:before{content:counter(s);position:absolute;left:0;top:4px;width:26px;height:26px;border-radius:50%;background:var(--ink);color:#F4F0E7;font-size:13px;font-weight:600;display:grid;place-items:center}
ul.tr-list{margin:0 0 14px;padding-left:20px;max-width:760px}ul.tr-list li{margin:5px 0;line-height:1.55}
.tr-note{display:flex;gap:12px;border-radius:10px;padding:12px 14px;margin:4px 0 14px;line-height:1.55;max-width:760px}
.tr-note b.k{font-size:11px;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap;padding-top:2px}
.tr-note.tip{background:var(--accent-soft)}.tr-note.tip b.k{color:var(--accent)}
.tr-note.warn{background:var(--warn-bg)}.tr-note.warn b.k{color:var(--warn)}
.tr-note.stop{background:var(--bad-bg);border:1px solid #E9C4BB}.tr-note.stop b.k{color:var(--bad)}
dl.tr-terms{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0 0 14px;max-width:760px}
dl.tr-terms dt{font-weight:600}dl.tr-terms dd{margin:0;color:var(--ink);line-height:1.5}
.tr-fig{margin:0 0 14px}
.tr-fig img{display:block;max-width:100%;height:auto;border-radius:10px;border:1px solid var(--line);background:var(--cloud);cursor:zoom-in}
.tr-fig figcaption{font-size:12px;color:var(--mute);margin-top:6px}
.tr-fig.narrow img{max-width:340px}.tr-fig.wide img{width:100%}
.tr-fig:not(.wide):not(.narrow) img{max-width:min(100%,560px)}
.tr-imgs{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;align-items:start;margin-bottom:14px}
.tr-imgs .tr-fig{margin:0}
.tr-split{display:grid;grid-template-columns:minmax(180px,300px) 1fr;gap:22px;align-items:start;margin-bottom:6px}
.tr-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-bottom:14px}
.tr-sc{border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--cloud)}
.tr-sc .h{display:flex;gap:10px;align-items:center;margin-bottom:6px}
.tr-sc .h i{font-style:normal;width:24px;height:24px;border-radius:50%;background:var(--brass);color:var(--ink);font-weight:700;font-size:12px;display:grid;place-items:center}
.tr-sc .h b{font-family:var(--serif);font-size:15px}
.tr-sc p{font-size:13.5px;margin:0 0 10px}
.tr-done{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.tr-lb{position:fixed;inset:0;background:rgba(22,32,46,.86);display:grid;place-items:center;z-index:99;padding:24px;cursor:zoom-out}
.tr-lb img{max-width:100%;max-height:88vh;border-radius:10px;background:#fff}
.tr-lb div{color:#F4F0E7;font-size:13px;margin-top:10px;text-align:center}
.tr-hide{display:none}
@media (max-width:700px){.tr-cards{grid-template-columns:1fr}}
@media (max-width:860px){.tr-wrap{grid-template-columns:1fr}.tr-toc{position:static}.tr-toc .links{display:none}.tr-split{grid-template-columns:1fr}.tr-hero{padding:20px}.tr-hero h1{font-size:24px}.tr-sec{padding:18px 16px}}
@media print{.tr-toc,.tr-done,.tr-hero .btn,.tr-noprint{display:none!important}.tr-wrap{display:block}.tr-hero{background:none;color:var(--ink);padding:0}.tr-hero p,.tr-hero .tr-meta{color:var(--ink)}.tr-sec{break-inside:avoid-page;border:0;padding:0 0 10px}.tr-fig img{cursor:default}}
`;
let TR_STYLED = false;
const trWhen = t => t ? new Date(t).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', year: 'numeric' }) : '';
// escape, then **bold** and [text](#section) links inside a guide
const trMd = (s, slug) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/\[(.+?)\]\(#([a-z0-9-]+)\)/g, (m, t, id) => `<a href="#/training/${slug}/${id}" data-sec="${id}">${t}</a>`);

async function trainingView(slug, sec) {
  if (!TR_STYLED) { const st = document.createElement('style'); st.textContent = TR_CSS; document.head.appendChild(st); TR_STYLED = true; }
  return slug ? trGuide(slug, sec) : trLibrary();
}

async function trLibrary() {
  app.innerHTML = `${pageHead('', 'Training')}<p class="note">Loading guides…</p>`;
  const [{ data: gs, error }, { data: rd }] = await Promise.all([
    sb.from('training_guides').select('id,slug,title,summary,area,audience,minutes,author,status,sort,updated_at').eq('org_id', S.org.id).order('sort').order('title'),
    sb.from('training_reads').select('guide_id,user_id')]);
  if (error) throw error;
  const me = S.user?.id, mine = new Set((rd || []).filter(r => r.user_id === me).map(r => r.guide_id));
  const count = id => (rd || []).filter(r => r.guide_id === id).length;
  const areas = [...new Set((gs || []).map(g => g.area))];
  const card = g => `<a class="tr-card" href="#/training/${g.slug}">
      <div class="tr-meta">${(g.audience || []).map(a => `<span class="chip">${esc(a)}</span>`).join('')}${g.status === 'draft' ? '<span class="chip warn">Draft</span>' : ''}</div>
      <h3>${esc(g.title)}</h3><p>${esc(g.summary || '')}</p>
      <div class="tr-meta" style="margin-top:auto">${g.minutes ? `<span>${g.minutes} min read</span>·` : ''}${g.author ? `<span>By ${esc(g.author)}</span>·` : ''}<span>Updated ${trWhen(g.updated_at)}</span>
      ${mine.has(g.id) ? '<span class="chip ok">Read</span>' : ''}${canEdit() ? `<span class="chip brass">${count(g.id)} read</span>` : ''}</div></a>`;
  app.innerHTML = `${pageHead('', 'Training')}
    <p class="note" style="font-size:13.5px;margin:-4px 0 16px;max-width:720px">How we do things, step by step. Open a guide, read it through, then tick it off at the bottom.</p>
    ${areas.length ? areas.map(a => `<div class="tr-area">${esc(a)}</div><div class="tr-lib">${gs.filter(g => g.area === a).map(card).join('')}</div>`).join('')
      : '<div class="card">No guides here yet.</div>'}`;
}

async function trGuide(slug, sec) {
  // jump within a guide that's already on screen
  const open = $('#trg');
  if (open && open.dataset.slug === slug) { trJump(sec); return; }
  app.innerHTML = '<p class="note">Loading guide…</p>';
  const { data: g, error } = await sb.from('training_guides').select('*').eq('org_id', S.org.id).eq('slug', slug).maybeSingle();
  if (error) throw error;
  if (!g) { app.innerHTML = `<div class="card">That guide isn't here. <a href="#/training">Back to Training</a></div>`; return; }
  const body = g.body || {}, secs = body.sections || [];
  const whos = [...new Set(secs.map(s => s.who).filter(Boolean))];
  const fig = (im, cls = '') => im ? `<figure class="tr-fig ${im.size || cls}"><img data-src="${esc(im.src)}" alt="${esc(im.cap || '')}" loading="lazy">${im.cap ? `<figcaption>${esc(im.cap)}</figcaption>` : ''}</figure>` : '';
  const block = b => {
    const md = x => trMd(x, slug);
    switch (b.t) {
      case 'p': return `<p>${md(b.x)}</p>`;
      case 'h': return `<h3>${md(b.x)}</h3>`;
      case 'steps': return `<ol class="tr-steps">${b.items.map(i => `<li>${md(i)}</li>`).join('')}</ol>`;
      case 'list': return `<ul class="tr-list">${b.items.map(i => `<li>${md(i)}</li>`).join('')}</ul>`;
      case 'note': return `<div class="tr-note ${b.kind || 'tip'}"><b class="k">${{ tip: 'Tip', warn: 'Watch out', stop: 'Important' }[b.kind || 'tip']}</b><div>${md(b.x)}</div></div>`;
      case 'terms': return `<dl class="tr-terms">${b.items.map(([k, v]) => `<dt>${md(k)}</dt><dd>${md(v)}</dd>`).join('')}</dl>`;
      case 'table': return `<div class="tw"><table><thead><tr>${b.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map(r => `<tr>${r.map(c => `<td>${md(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      case 'img': return fig(b);
      case 'imgs': return `<div class="tr-imgs">${b.items.map(i => fig(i)).join('')}</div>`;
      case 'split': return `<div class="tr-split"><div>${fig(b.img)}</div><div>${b.blocks.map(block).join('')}</div></div>`;
      case 'stepcards': return `<div class="tr-cards">${b.items.map(c => `<div class="tr-sc"><div class="h"><i>${esc(c.n)}</i><b>${esc(c.title)}</b></div><p>${md(c.x)}</p>${fig({ src: c.src })}</div>`).join('')}</div>`;
      default: return '';
    }
  };
  let n = 0;
  const toc = whos.map(w => `<div class="grp">${esc(w)}</div>${secs.map((s, i) => s.who === w ? `<a href="#/training/${slug}/${s.id}" data-sec="${s.id}" data-who="${esc(s.who)}"><i>${i + 1}</i>${esc(s.title)}</a>` : '').join('')}`).join('')
    + secs.filter(s => !s.who).map((s, i) => `<a href="#/training/${slug}/${s.id}" data-sec="${s.id}"><i>${i + 1}</i>${esc(s.title)}</a>`).join('');
  app.innerHTML = `<div id="trg" data-slug="${esc(slug)}">
    <div class="row tr-noprint" style="margin-bottom:10px"><a href="#/training" class="note">← All guides</a></div>
    <div class="tr-hero">
      <div class="eye">${esc(g.area)}${g.status === 'draft' ? ' · Draft' : ''}</div>
      <h1>${esc(g.title)}</h1>
      <p>${esc(body.intro || g.summary || '')}</p>
      <div class="row" style="gap:8px;margin-bottom:12px">${body.app_url ? `<a class="btn" href="${esc(body.app_url)}" target="_blank" rel="noopener">Open the web app</a>` : ''}<button class="btn ghost" id="trPrint">Print</button></div>
      <div class="tr-meta">${(g.audience || []).map(a => `<span class="chip">${esc(a)}</span>`).join('')}${g.minutes ? `<span>${g.minutes} min read</span>·` : ''}${g.author ? `<span>Written by ${esc(g.author)}</span>·` : ''}<span>Updated ${trWhen(g.updated_at)}</span></div>
    </div>
    <div class="tr-wrap">
      <nav class="tr-toc">${whos.length > 1 ? `<div class="seg" id="trWho"><button class="on" data-w="">All</button>${whos.map(w => `<button data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>` : ''}<div class="links">${toc}</div></nav>
      <div>
        ${secs.map((s, i) => `<section class="tr-sec" id="trs-${s.id}" data-who="${esc(s.who || '')}"><header><span class="n">${i + 1}</span><h2>${esc(s.title)}</h2>${s.who ? `<span class="chip">${esc(s.who)}</span>` : ''}</header>${(s.blocks || []).map(block).join('')}</section>`).join('')}
        <div class="card tr-done" id="trDone"></div>
      </div>
    </div></div>`;
  // screenshots: one batch of signed URLs (1 hour) for the private bucket
  const imgs = [...app.querySelectorAll('img[data-src]')];
  const names = [...new Set(imgs.map(i => i.dataset.src))];
  if (names.length) {
    const { data: urls } = await sb.storage.from('training').createSignedUrls(names.map(f => `${S.org.id}/${slug}/${f}`), 3600);
    const map = Object.fromEntries((urls || []).map((u, i) => [names[i], u.signedUrl]));
    imgs.forEach(i => { if (map[i.dataset.src]) i.src = map[i.dataset.src]; });
  }
  app.querySelector('.tr-wrap').addEventListener('click', e => {
    const a = e.target.closest('a[data-sec]');
    if (a) { e.preventDefault(); history.replaceState(null, '', a.getAttribute('href')); trJump(a.dataset.sec); return; }
    const im = e.target.closest('.tr-fig img');
    if (im) {
      const lb = document.createElement('div'); lb.className = 'tr-lb';
      lb.innerHTML = `<div><img src="${im.src}" alt=""><div>${esc(im.alt)}</div></div>`;
      lb.onclick = () => lb.remove(); document.body.appendChild(lb);
    }
  });
  $('#trPrint').onclick = () => { trFilter(''); window.print(); };
  $('#trWho')?.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $('#trWho').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); trFilter(b.dataset.w); });
  await trReadBox(g);
  if (sec) trJump(sec);
}
function trFilter(w) {
  app.querySelectorAll('.tr-sec, .tr-toc a[data-who]').forEach(el => el.classList.toggle('tr-hide', !!w && el.dataset.who && el.dataset.who !== w));
}
function trJump(sec) { const el = sec && $(`#trs-${sec}`); if (el) { el.classList.remove('tr-hide'); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }

async function trReadBox(g) {
  const el = $('#trDone'); if (!el) return;
  const { data: rd } = await sb.from('training_reads').select('user_id,email,read_at').eq('guide_id', g.id).order('read_at');
  const mine = (rd || []).find(r => r.user_id === S.user?.id);
  el.innerHTML = `${mine ? `<span class="chip ok">Read ${trWhen(mine.read_at)}</span><span class="note">Thanks. If anything here is wrong or out of date, tell your manager.</span>`
    : `<button class="btn" id="trRead">I've read this guide</button><span class="note">Tick it off once you've read it through.</span>`}
    ${canEdit() ? `<div style="flex-basis:100%"><b>Read by ${(rd || []).length}</b>${(rd || []).length ? `<div class="note" style="margin-top:4px">${rd.map(r => `${esc(r.email || 'unknown')} (${trWhen(r.read_at)})`).join(' · ')}</div>` : ''}</div>` : ''}`;
  $('#trRead')?.addEventListener('click', async () => {
    const { error } = await sb.from('training_reads').insert({ guide_id: g.id });
    if (error) { el.insertAdjacentHTML('beforeend', `<span class="note" style="color:var(--bad)">${esc(error.message)}</span>`); return; }
    trReadBox(g);
  });
}
