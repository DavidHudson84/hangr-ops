/* Hangr Marketing: reels and short videos (11 Dec 2026, migration 0106, Edge Function mkt-video).
   Workroom > Reels (#/work/reels, one video at #/work/reels/<id>): Claude writes a 15-60 second script in the
   brand's voice from a service, a blog post, the client's photos and news, or an idea, and picks one of the client's
   photos or clips for each scene. Hangr checks and edits it here, then Render queues it for the hangr-workers
   video.yml Action (hourly through the working day, or Run workflow on GitHub), which builds vertical 9:16 and square
   MP4s with branded cards, burned-in subtitles, the Australian voiceover and optional music. A finished video goes onto
   the social calendar (SocialPilot export) and, when sent, to the client to approve.
   David's choices (11 Dec 2026): free William voice for now, licensed Azure copy before client videos go out;
   own photos only, AI clips made in Canva by hand and added as clips; Pixabay music library; GitHub Actions. */

const VD_MUSIC = [['', 'No music'], ['upbeat-1', 'Upbeat 1'], ['upbeat-2', 'Upbeat 2'], ['bright-1', 'Bright'], ['warm-1', 'Warm 1'], ['warm-2', 'Warm 2'],
  ['calm-1', 'Calm acoustic 1'], ['calm-2', 'Calm acoustic 2'], ['piano-1', 'Gentle piano']];
const VD_VOICES = [['en-AU-WilliamMultilingualNeural', 'William (Australian)'], ['', 'No voiceover (subtitles only)']];
const VD_SRC = [['service', 'A service'], ['blog', 'A blog post'], ['drop', 'The client\'s photos & news'], ['idea', 'An idea']];
const VD_ST = { draft: ['Draft', ''], queued: ['Waiting to render', 'warn'], rendering: ['Rendering', 'warn'], done: ['Video ready', 'ok'], failed: ['Render failed', 'bad'] };
const VD_ACTION = 'https://github.com/DavidHudson84/hangr-workers/actions/workflows/video.yml';
const vdChip = s => { const [t, c] = VD_ST[s] || [s, '']; return `<span class="chip ${c}">${esc(t)}</span>`; };
const vdIsClip = f => /^video\//.test(f?.type || '') || /\.(mp4|mov|m4v|webm)$/i.test(f?.name || f?.path || '');
const vdIsImg = f => /^image\//.test(f?.type || '') || /\.(png|jpe?g|webp|heic)$/i.test(f?.name || f?.path || '');
const vdWords = s => String(s || '').trim().split(/\s+/).filter(Boolean).length;
let vdTimer;

async function vdFn(body) {
  const { data, error } = await sb.functions.invoke('mkt-video', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (_) { /* keep */ } throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
// uploads photos and clips (clips up to 100 MB)
async function vdUpload(org, vid, files) {
  const out = [];
  for (const f of files) {
    if (f.size > 100 * 1024 * 1024) throw new Error(`${f.name} is over 100 MB`);
    if (!vdIsClip(f) && !vdIsImg(f)) throw new Error(`${f.name} isn't a photo or video clip`);
    const path = `${org}/videos/${vid}/src/${crypto.randomUUID().slice(0, 8)}-${f.name.replace(/[^\w.\-]+/g, '_').slice(-60)}`;
    const { error } = await sb.storage.from('marketing').upload(path, f, { contentType: f.type || undefined });
    if (error) throw error;
    out.push({ path, name: f.name, type: f.type || (vdIsClip(f) ? 'video/mp4' : 'image/jpeg'), size: f.size });
  }
  return out;
}

/* ================= Workroom > Reels ================= */
async function wkReels(el, arg) {
  clearTimeout(vdTimer);
  const orgIds = S.mkClients.map(c => c.org_id);
  const none = ['00000000-0000-0000-0000-000000000000'];
  const [{ data: vids, error }, { data: brands }] = await Promise.all([
    sb.from('mkt_videos').select('id,org_id,brand_id,title,source_kind,seconds,status,social_post_id,cost_usd,updated_at').in('org_id', orgIds.length ? orgIds : none).order('updated_at', { ascending: false }).limit(300),
    sb.from('mkt_brands').select('id,org_id,name').in('org_id', orgIds.length ? orgIds : none).eq('active', true).order('name')]);
  if (error) return mkErr(el, error);
  const B = brands || [], bn = id => (B.find(b => b.id === id) || {}).name || '–';
  if (!B.length) { el.innerHTML = '<div class="card"><p class="note">Add a brand kit first (Workroom › Brand kits).</p></div>'; return; }
  const brandOpts = S.mkClients.map(c => { const bs = B.filter(b => b.org_id === c.org_id); return bs.length ? `<optgroup label="${esc(c.name)}">${bs.map(b => `<option value="${b.id}" ${b.id === S.vdBrand ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</optgroup>` : ''; }).join('');
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>New reel</h2>
      <div class="row"><select id="vnBrand">${brandOpts}</select>
        <select id="vnSrc">${VD_SRC.map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select>
        <span id="vnPick" style="display:contents"></span></div>
      <textarea id="vnBrief" placeholder="The idea, or notes for Claude: what to say, what to show, who it's for" style="min-height:56px;margin-top:8px"></textarea>
      <div class="row" style="margin-top:6px"><label class="note">Length <select id="vnSec">${[15, 30, 45, 60].map(s => `<option value="${s}" ${s === 30 ? 'selected' : ''}>${s} seconds</option>`).join('')}</select></label>
        <label class="note">Music <select id="vnMusic">${VD_MUSIC.map(([k, t]) => `<option value="${k}" ${k === 'warm-1' ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <label class="note"><input type="checkbox" id="vnV" checked> Vertical 9:16 (Reels, TikTok, Shorts)</label><label class="note"><input type="checkbox" id="vnS" checked> Square</label>
        <button class="btn" id="vnGo">Start</button><span class="note" id="vnMsg"></span></div>
      <p class="note">Claude writes the script and picks a photo for each scene; you check it, then Render. Real photos and short phone clips from the client look best. AI clips made in Canva can be added as clips (general scenes only, never passed off as the business).</p></div>
    <div class="card scroll"><table><tr><th>Reel</th><th>Brand</th><th>From</th><th>Length</th><th>Status</th><th>Changed</th></tr>
      ${(vids || []).map(v => `<tr class="click" data-v="${v.id}"><td>${esc(v.title || 'Untitled')}</td><td>${esc(bn(v.brand_id))}</td><td>${esc((VD_SRC.find(s => s[0] === v.source_kind) || [, v.source_kind])[1])}</td>
        <td>${v.seconds}s</td><td>${vdChip(v.status)}${v.social_post_id ? ' <span class="chip brass">on the calendar</span>' : ''}</td><td>${mkWhen(v.updated_at)}</td></tr>`).join('') || '<tr><td colspan="6" class="mu">No reels yet.</td></tr>'}
    </table></div><div id="vdEd"></div>`;

  const pick = async () => {
    const br = B.find(b => b.id === $('#vnBrand').value), src = $('#vnSrc').value, box = $('#vnPick');
    S.vdBrand = br.id;
    if (src === 'service') {
      const { data: p } = await sb.from('mkt_blog_profiles').select('services').eq('brand_id', br.id).maybeSingle();
      const sv = (p?.services || []).map(s => s.name).filter(Boolean);
      box.innerHTML = sv.length ? `<select id="vnRef">${sv.map(n => `<option>${esc(n)}</option>`).join('')}</select>` : '<input id="vnRef" placeholder="Service name">';
    } else if (src === 'blog') {
      const { data: ps } = await sb.from('mkt_blog_posts').select('id,title,status').eq('brand_id', br.id).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(150);
      box.innerHTML = `<select id="vnRef" style="max-width:420px">${(ps || []).map(p => `<option value="${p.id}">${esc(p.title)}${p.status === 'imported' ? ' (on the site)' : ''}</option>`).join('') || '<option value="">No posts yet</option>'}</select>`;
    } else if (src === 'drop') {
      const { data: ds } = await sb.from('mkt_dropbox').select('id,note,files,created_at').eq('org_id', br.org_id).order('created_at', { ascending: false }).limit(60);
      S.vdDrops = ds || [];
      box.innerHTML = `<select id="vnRef" style="max-width:420px">${S.vdDrops.map(d => `<option value="${d.id}">${mkDay(d.created_at)}: ${esc((d.note || 'photos').slice(0, 60))} (${(d.files || []).length} files)</option>`).join('') || '<option value="">Nothing sent in yet</option>'}</select>`;
    } else box.innerHTML = '';
  };
  $('#vnBrand').onchange = pick; $('#vnSrc').onchange = pick; pick();
  $('#vnGo').onclick = async () => {
    const br = B.find(b => b.id === $('#vnBrand').value), src = $('#vnSrc').value, ref = $('#vnRef')?.value || null, brief = $('#vnBrief').value.trim();
    const formats = [$('#vnV').checked && 'vertical', $('#vnS').checked && 'square'].filter(Boolean);
    if (!formats.length) return ($('#vnMsg').textContent = 'Tick at least one shape.');
    if (src === 'idea' && !brief) return ($('#vnMsg').textContent = 'Type the idea first.');
    if (src !== 'idea' && !ref) return ($('#vnMsg').textContent = 'Pick what it is about.');
    const drop = src === 'drop' ? (S.vdDrops || []).find(d => d.id === ref) : null;
    const media = drop ? (drop.files || []).filter(f => vdIsImg(f) || vdIsClip(f)).map(f => ({ path: f.path, name: f.name, type: f.type || '', note: '' })) : [];
    const { data: v, error: e } = await sb.from('mkt_videos').insert({ org_id: br.org_id, brand_id: br.id, source_kind: src, source_ref: ref, brief: brief || null,
      seconds: Number($('#vnSec').value), formats, music: $('#vnMusic').value || null, media,
      title: src === 'service' ? ref : src === 'idea' ? brief.slice(0, 60) : null }).select('id').single();
    if (e) return ($('#vnMsg').textContent = e.message);
    location.hash = `#/work/reels/${v.id}`;
  };
  el.querySelectorAll('[data-v]').forEach(tr => tr.onclick = () => { location.hash = `#/work/reels/${tr.dataset.v}`; });
  if (arg) vdEdit($('#vdEd'), arg, () => wkReels(el, arg));
}

async function vdEdit(box, id, reload) {
  const { data: v, error } = await sb.from('mkt_videos').select('*').eq('id', id).single();
  if (error) return mkErr(box, error);
  const { data: brand } = await sb.from('mkt_brands').select('id,name,website,phone').eq('id', v.brand_id).single();
  const media = [...(v.media || [])];
  const sc = v.script || { scenes: [], caption: '', hashtags: [] };
  const urls = await mkUrls([...media.map(f => f.path), ...(v.files || []).map(f => f.path)]);
  const busy = ['queued', 'rendering'].includes(v.status);
  const visOpts = cur => `<option value="card" ${cur === 'card' ? 'selected' : ''}>Text card</option>${media.map((f, i) => `<option value="media:${i}" ${cur === `media:${i}` ? 'selected' : ''}>${i + 1}. ${esc((f.name || '').slice(0, 28))}${vdIsClip(f) ? ' (clip)' : ''}</option>`).join('')}<option value="end" ${cur === 'end' ? 'selected' : ''}>End card</option>`;
  const thumb = (f, i) => `<div style="width:116px"><div style="position:relative">${urls[f.path] ? (vdIsClip(f) ? `<video src="${urls[f.path]}" muted preload="metadata" style="width:116px;height:150px;object-fit:cover;border-radius:6px;border:1px solid var(--line)"></video>`
      : `<img src="${urls[f.path]}" style="width:116px;height:150px;object-fit:cover;border-radius:6px;border:1px solid var(--line)">`) : `<div class="note">${esc(f.name)}</div>`}
      <span class="chip" style="position:absolute;left:4px;top:4px">${i + 1}${vdIsClip(f) ? ' clip' : ''}</span></div>
      <input data-mnote="${i}" value="${esc(f.note || '')}" placeholder="what it shows" style="width:116px;font-size:12px;margin-top:3px">
      <button class="btn ghost sm" data-mdel="${i}" ${busy ? 'disabled' : ''}>Remove</button></div>`;
  const outFiles = (v.files || []).filter(f => f.type === 'video/mp4');
  box.innerHTML = `<div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">${esc(v.title || 'Untitled reel')} <span class="mu">${esc(brand?.name || '')}</span></h2><span class="sp"></span>${vdChip(v.status)}</div>
    ${v.status === 'failed' ? `<div class="card alert" style="margin-top:8px">${esc(v.error || 'Render failed')}</div>` : ''}
    ${outFiles.length ? `<div class="row" style="align-items:flex-start;gap:18px;margin-top:12px">${outFiles.map(f => `<div><b>${f.format === 'square' ? 'Square' : 'Vertical 9:16'}</b>${f.seconds ? ` <span class="mu">${f.seconds}s</span>` : ''}<br>
        <video src="${urls[f.path] || ''}" controls playsinline preload="metadata" style="${f.format === 'square' ? 'width:300px;height:300px' : 'width:240px;height:427px'};background:#000;border-radius:8px;margin-top:4px"></video><br>
        <a href="${urls[f.path] || '#'}" download="${esc((v.title || 'reel').replace(/[^\w]+/g, '-').toLowerCase())}-${f.format}.mp4">Download</a></div>`).join('')}
      <div style="flex:1;min-width:260px"><b>On the social calendar</b>
        ${v.social_post_id ? `<p class="note">It's on the calendar. <a href="#/work/social/${v.org_id}">Open Workroom › Social</a> to change the date or send it.</p>` : ''}
        <div class="row" style="margin-top:6px"><input type="date" id="vsDate"><input type="time" id="vsTime" value="12:15"></div>
        <div class="row" style="margin-top:6px">${SOC_CH.filter(([k]) => k !== 'google').map(([k, t]) => `<label class="note"><input type="checkbox" class="vsCh" value="${k}" ${k !== 'linkedin' ? 'checked' : ''}> ${t}</label>`).join('')}</div>
        <div class="row" style="margin-top:6px"><button class="btn" id="vsSend">Send to client to approve</button><button class="btn ghost" id="vsCal">Add to calendar only</button></div>
        <p class="note" id="vsMsg">The vertical MP4 goes on the post with the caption and hashtags below. It reaches SocialPilot through the usual Social export.</p></div></div>` : ''}

    <h3 style="margin-top:16px">Photos and clips <span class="note">${media.length} · Claude looks at the photos and matches them to scenes</span></h3>
    <div class="row" style="align-items:flex-start;gap:10px">${media.map(thumb).join('') || '<p class="note">None yet. Without photos the video is all text cards.</p>'}</div>
    <div class="row" style="margin-top:8px"><label class="note">Add photos or clips <input type="file" id="vdFiles" accept="image/*,video/*" multiple ${busy ? 'disabled' : ''}></label>
      <button class="btn ghost sm" id="vdFromDrops" ${busy ? 'disabled' : ''}>Add from the client's photos & news</button><span class="note" id="vdUpMsg"></span></div>
    <div id="vdDrops"></div>

    <h3 style="margin-top:16px">Script</h3>
    <div class="row"><input id="vdNotes" placeholder="Notes for Claude (optional): shorter, mention Werribee, start with the before-and-after…" style="flex:1;min-width:260px">
      <button class="btn" id="vdWrite" ${busy ? 'disabled' : ''}>${(sc.scenes || []).length ? 'Write it again with Claude' : 'Write the script with Claude'}</button></div>
    <p class="note" id="vdWMsg">About 30 seconds and US$0.05-0.10. Claude never quotes prices or makes up facts.${Number(v.cost_usd) ? ` Spent so far US$${Number(v.cost_usd).toFixed(2)}.` : ''}</p>
    <div class="scroll"><table id="vdScenes"><tr><th>#</th><th>What William says</th><th>Big words on screen</th><th>Picture</th><th></th></tr>
      ${(sc.scenes || []).map((s, i) => `<tr data-row="${i}"><td>${i + 1}</td><td><textarea class="vSay" style="min-width:300px;min-height:54px">${esc(s.say || '')}</textarea></td>
        <td><input class="vOn" value="${esc(s.on_screen || '')}" style="min-width:170px"></td><td><select class="vVis">${visOpts(s.visual)}</select></td>
        <td style="white-space:nowrap"><button class="btn ghost sm" data-up="${i}" title="Move up">↑</button><button class="btn ghost sm" data-rm="${i}" title="Remove scene">✕</button></td></tr>`).join('')}</table></div>
    <div class="row" style="margin-top:6px"><button class="btn ghost sm" id="vdAdd">Add a scene</button><span class="note" id="vdLen"></span></div>
    <label style="margin-top:10px;display:block">Caption for the post<textarea id="vdCap" style="min-height:90px">${esc(sc.caption || '')}</textarea></label>
    <label>Hashtags<input id="vdTags" value="${esc((sc.hashtags || []).join(' '))}"></label>

    <h3 style="margin-top:16px">Settings</h3>
    <div class="row"><label>Name<input id="vdTitle" value="${esc(v.title || '')}"></label>
      <label class="note">Length to aim for <select id="vdSec">${[15, 30, 45, 60].map(s => `<option value="${s}" ${s === v.seconds ? 'selected' : ''}>${s} seconds</option>`).join('')}</select></label>
      <label class="note">Voice <select id="vdVoice">${VD_VOICES.map(([k, t]) => `<option value="${k}" ${k === v.voice ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label class="note">Music <select id="vdMusic">${VD_MUSIC.map(([k, t]) => `<option value="${k}" ${k === (v.music || '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label class="note"><input type="checkbox" id="vdV" ${(v.formats || []).includes('vertical') ? 'checked' : ''}> Vertical</label><label class="note"><input type="checkbox" id="vdS" ${(v.formats || []).includes('square') ? 'checked' : ''}> Square</label></div>
    ${v.brief ? `<p class="note">Brief: ${esc(v.brief)}</p>` : ''}
    <div class="row" style="margin-top:12px"><button class="btn" id="vdSave" ${busy ? 'disabled' : ''}>Save</button><button class="btn" id="vdRender" ${busy ? 'disabled' : ''}>${outFiles.length ? 'Render again' : 'Render the video'}</button>
      <button class="btn ghost" id="vdDel">Delete</button><span class="note" id="vdMsg">${busy ? `Rendering runs at 20 past each hour, 8am to 6pm, and takes a few minutes. To start it now: <a href="${VD_ACTION}" target="_blank" rel="noopener">GitHub › Video renders › Run workflow</a>. This page checks every 20 seconds.` : ''}</span></div>
    ${v.render_log && v.status === 'failed' ? `<details style="margin-top:8px"><summary class="note">Render log</summary><pre style="white-space:pre-wrap;font-size:11px">${esc(v.render_log)}</pre></details>` : ''}
  </div>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const msg = (id, s) => { const e = $(id); if (e) e.innerHTML = s; };
  const scenes = () => [...box.querySelectorAll('#vdScenes tr[data-row]')].map(tr => ({ say: tr.querySelector('.vSay').value.trim(), on_screen: tr.querySelector('.vOn').value.trim(), visual: tr.querySelector('.vVis').value }))
    .filter(s => s.say || s.on_screen);
  const len = () => { const S2 = scenes(), w = S2.reduce((a, s) => a + vdWords(s.say), 0), secs = Math.round(w / 2.4 + S2.length * 0.5);
    msg('#vdLen', S2.length ? `${S2.length} scenes · ${w} words · about ${secs} seconds${secs > 62 ? ' · <b>too long</b>, aim for 60 at most' : ''}` : ''); };
  len(); box.querySelectorAll('#vdScenes textarea, #vdScenes input, #vdScenes select').forEach(x => x.addEventListener('input', len));
  const vals = () => ({ title: $('#vdTitle').value.trim() || null, seconds: Number($('#vdSec').value), voice: $('#vdVoice').value, music: $('#vdMusic').value || null,
    formats: [$('#vdV').checked && 'vertical', $('#vdS').checked && 'square'].filter(Boolean),
    media: media.map((f, i) => ({ ...f, note: box.querySelector(`[data-mnote="${i}"]`)?.value.trim() || '' })),
    script: { scenes: scenes(), caption: $('#vdCap').value.trim(), hashtags: $('#vdTags').value.split(/[\s,]+/).filter(Boolean).map(h => '#' + h.replace(/^#+/, '')) },
    updated_at: new Date().toISOString() });
  const save = async (extra = {}) => {
    const o = { ...vals(), ...extra }; if (!o.formats.length) throw new Error('Tick at least one shape.');
    const { error: e } = await sb.from('mkt_videos').update(o).eq('id', v.id); if (e) throw e;
  };
  // media changes save straight away (the script refers to pictures by number, so a removal renumbers its scenes)
  const saveMedia = async (next, remap) => {
    const cur = vals(); cur.media = next;
    if (remap) cur.script.scenes = cur.script.scenes.map(s => { const m = s.visual.match(/^media:(\d+)$/); if (!m) return s; const n = remap(Number(m[1])); return { ...s, visual: n == null ? 'card' : `media:${n}` }; });
    const { error: e } = await sb.from('mkt_videos').update({ ...cur, status: v.status === 'done' ? 'done' : v.status }).eq('id', v.id);
    if (e) throw e; vdEdit(box, id, reload);
  };
  $('#vdFiles').onchange = async e => {
    const fs = [...e.target.files]; if (!fs.length) return; msg('#vdUpMsg', `Uploading ${fs.length}…`);
    try { const up = await vdUpload(v.org_id, v.id, fs); await saveMedia([...vals().media, ...up]); } catch (err) { msg('#vdUpMsg', esc(err.message)); }
  };
  box.querySelectorAll('[data-mdel]').forEach(b => b.onclick = async () => {
    const k = Number(b.dataset.mdel); try { await saveMedia(vals().media.filter((_, i) => i !== k), n => n === k ? null : n > k ? n - 1 : n); } catch (err) { msg('#vdUpMsg', esc(err.message)); }
  });
  $('#vdFromDrops').onclick = async () => {
    const { data: ds } = await sb.from('mkt_dropbox').select('id,note,files,created_at').eq('org_id', v.org_id).order('created_at', { ascending: false }).limit(40);
    const fs = (ds || []).flatMap(d => (d.files || []).filter(f => vdIsImg(f) || vdIsClip(f)).map(f => ({ ...f, note: '', _d: d })));
    if (!fs.length) return msg('#vdUpMsg', 'The client hasn\'t sent any photos or clips yet.');
    const u = await mkUrls(fs.map(f => f.path)), have = new Set(media.map(f => f.path));
    $('#vdDrops').innerHTML = `<div class="card" style="margin-top:8px"><p class="note">Tick the ones to use, then Add.</p><div class="row" style="gap:8px">${fs.map((f, i) => `<label style="width:100px;font-size:12px">
      ${vdIsClip(f) ? `<video src="${u[f.path]}" muted preload="metadata" style="width:100px;height:120px;object-fit:cover;border-radius:6px"></video>` : `<img src="${u[f.path]}" style="width:100px;height:120px;object-fit:cover;border-radius:6px">`}
      <br><input type="checkbox" data-dp="${i}" ${have.has(f.path) ? 'checked disabled' : ''}> ${mkDay(f._d.created_at)}</label>`).join('')}</div>
      <button class="btn sm" id="vdDropAdd" style="margin-top:6px">Add</button></div>`;
    $('#vdDropAdd').onclick = async () => {
      const add = [...box.querySelectorAll('[data-dp]:checked:not(:disabled)')].map(c => fs[Number(c.dataset.dp)]).map(f => ({ path: f.path, name: f.name, type: f.type || '', note: (f._d.note || '').slice(0, 80) }));
      if (add.length) await saveMedia([...vals().media, ...add]);
    };
  };
  $('#vdWrite').onclick = async () => {
    const b = $('#vdWrite'); b.disabled = true; msg('#vdWMsg', 'Claude is looking at the photos and writing the script…');
    try { await save(); const r = await vdFn({ mode: 'script', video_id: v.id, notes: $('#vdNotes').value.trim() }); msg('#vdWMsg', `Written (US$${Number(r.cost_usd || 0).toFixed(2)}).`); vdEdit(box, id, reload); }
    catch (e) { msg('#vdWMsg', esc(e.message)); b.disabled = false; }
  };
  $('#vdAdd').onclick = () => {
    const tr = document.createElement('tr'); const n = box.querySelectorAll('#vdScenes tr[data-row]').length; tr.dataset.row = n;
    tr.innerHTML = `<td>${n + 1}</td><td><textarea class="vSay" style="min-width:300px;min-height:54px"></textarea></td><td><input class="vOn" style="min-width:170px"></td><td><select class="vVis">${visOpts('card')}</select></td><td></td>`;
    $('#vdScenes').appendChild(tr); tr.querySelectorAll('textarea,input,select').forEach(x => x.addEventListener('input', len));
  };
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { b.closest('tr').remove(); len(); });
  box.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const tr = b.closest('tr'), p = tr.previousElementSibling; if (p && p.dataset.row != null) tr.parentNode.insertBefore(tr, p); });
  $('#vdSave').onclick = async () => { try { await save(); msg('#vdMsg', 'Saved.'); } catch (e) { msg('#vdMsg', esc(e.message)); } };
  $('#vdRender').onclick = async () => {
    const S2 = scenes(); if (!S2.length) return msg('#vdMsg', 'Write the script first.');
    if (S2[S2.length - 1].visual !== 'end' && !confirm('The last scene isn\'t the end card (logo, website, phone). Render anyway?')) return;
    try { await save({ status: 'queued', queued_at: new Date().toISOString(), error: null }); vdEdit(box, id, reload); }
    catch (e) { msg('#vdMsg', esc(e.message)); }
  };
  $('#vdDel').onclick = async () => {
    if (!confirm('Delete this reel? Its video files stay in storage but the reel is gone.')) return;
    const { error: e } = await sb.from('mkt_videos').delete().eq('id', v.id); if (e) return msg('#vdMsg', esc(e.message)); location.hash = '#/work/reels';
  };
  const toSocial = async send => {
    const d = $('#vsDate').value, t = $('#vsTime').value, ch = [...box.querySelectorAll('.vsCh:checked')].map(c => c.value);
    if (!d) return msg('#vsMsg', 'Pick the day it should go out.'); if (!ch.length) return msg('#vsMsg', 'Tick at least one network.');
    try { await save(); const { error: e } = await sb.rpc('mkt_video_to_social', { p_id: v.id, p_post_at: melToIso(d, t), p_channels: ch, p_send: send }); if (e) throw e;
      msg('#vsMsg', send ? 'Sent. It\'s in the client\'s To approve list and on the Social calendar.' : 'On the Social calendar as a draft.'); }
    catch (e) { msg('#vsMsg', esc(e.message)); }
  };
  const vs = $('#vsSend'); if (vs) { vs.onclick = () => toSocial(true); $('#vsCal').onclick = () => toSocial(false); }
  if (busy) vdTimer = setTimeout(async () => {
    if (!location.hash.startsWith(`#/work/reels/${id}`)) return;
    const { data: n } = await sb.from('mkt_videos').select('status').eq('id', id).single();
    if (n && n.status !== v.status) reload(); else vdEdit(box, id, reload);
  }, 20000);
}
