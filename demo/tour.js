/* Guided tour of the Hangr Ops demo. Steps live in tour-<name>.json (written by tools/tour.py with each
   narration clip's length). ?tour=intro|full starts one on load; ?video=1 hides the controls for recording
   and sets window.__tourDone at the end (window.__marks holds each step's start time). */
(function () {
  'use strict';
  const P = new URLSearchParams(location.search);
  const VIDEO = P.has('video');
  const css = `
#tbar{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);width:min(860px,calc(100% - 32px));background:rgba(22,32,46,.96);color:#F4F0E7;border-radius:14px;padding:14px 18px 12px;z-index:60;box-shadow:0 12px 40px rgba(22,32,46,.35);display:none;font:15.5px/1.5 var(--sans)}
#tbar.on{display:block}
#tbar .tc{min-height:46px}
#tbar .tr{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12px;color:#AEB6C2}
#tbar .tr .sp{flex:1}
#tbar button{background:transparent;border:1px solid #4B5566;color:#F4F0E7;border-radius:7px;padding:3px 10px;font:inherit;cursor:pointer}
#tbar .tp{height:3px;background:#2B3647;border-radius:2px;margin-top:10px;overflow:hidden}#tbar .tp i{display:block;height:100%;width:0;background:#B0894F;transition:width .25s linear}
body.tvideo #tbar .tr{display:none}body.tvideo #tbar .tp{display:none}
.tour-hl{outline:3px solid #B0894F!important;outline-offset:4px;border-radius:10px;box-shadow:0 0 0 9999px rgba(22,32,46,.10)!important;position:relative;z-index:5;transition:outline-color .3s}
#tptr{position:fixed;width:26px;height:26px;border-radius:50%;border:3px solid #B0894F;background:rgba(176,137,79,.18);z-index:70;pointer-events:none;transition:left .7s cubic-bezier(.4,0,.2,1),top .7s cubic-bezier(.4,0,.2,1),transform .15s;display:none;transform:translate(-50%,-50%)}
#tptr.tap{transform:translate(-50%,-50%) scale(.7)}
#tstart{position:fixed;right:18px;bottom:58px;z-index:55}
body.tvideo #tstart,body.touring #tstart{display:none}
body.tvideo .demo-ribbon,body.tvideo #demoRibbon{display:none!important}
body.tvideo{cursor:none}`;
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
  document.body.insertAdjacentHTML('beforeend', `<div id="tbar"><div class="tc" id="tcap"></div><div class="tp"><i id="tprog"></i></div>
    <div class="tr"><span id="tstep"></span><span class="sp"></span><button id="tprev">Back</button><button id="tpause">Pause</button><button id="tnext">Next</button><button id="tclose">Close</button></div></div>
    <div id="tptr"></div><button class="btn" id="tstart">Play the guided tour</button><audio id="tvoice" preload="auto"></audio>`);
  if (VIDEO) document.body.classList.add('tvideo');
  const $ = s => document.querySelector(s);
  const audio = $('#tvoice');
  let steps = [], name = '', i = -1, timer = null, t0 = 0, len = 0, paused = false, left = 0, hl = null, actT = [];

  const sleep = ms => new Promise(r => actT.push(setTimeout(r, ms)));
  const waitFor = async (sel, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { const el = typeof sel === 'function' ? sel() : document.querySelector(sel); if (el) return el; await new Promise(r => setTimeout(r, 80)); } return null; };
  // find by CSS selector, or "text=Some words" (optionally "h2:text=Words") for the element containing that text
  // "A >> B" finds B inside the card that holds A
  const find = (sel, root = document) => {
    if (sel.includes(' >> ')) { const [a, b] = sel.split(' >> '); const r = card(find(a)); return r ? find(b, r) : null; }
    const m = /^(.*?):?text=(.+)$/.exec(sel);
    if (!m) return root.querySelector(sel);
    const tag = m[1] || '*', txt = m[2].toLowerCase();
    return [...root.querySelectorAll(tag)].filter(e => e.offsetParent !== null && e.textContent.toLowerCase().includes(txt))
      .sort((a, b) => a.textContent.length - b.textContent.length)[0] || null;
  };
  const card = el => el && (el.closest('.card,.tile,.tiles,table,.orgc,.lane') || el);
  function clearHl() { if (hl) hl.classList.remove('tour-hl'); hl = null; }
  function point(el, tap) {
    const p = $('#tptr'); if (!el) { p.style.display = 'none'; return; }
    const r = el.getBoundingClientRect(); p.style.display = 'block';
    p.style.left = (r.left + Math.min(r.width / 2, 60)) + 'px'; p.style.top = (r.top + r.height / 2) + 'px';
    if (tap) setTimeout(() => { p.classList.add('tap'); setTimeout(() => p.classList.remove('tap'), 180); }, 700);
  }
  async function run(s) {
    if (s.hash && location.hash !== s.hash) { location.hash = s.hash; await sleep(350); }
    if (s.wait) await waitFor(() => find(s.wait), 8000);
    for (const a of s.do || []) {
      if (a.click) { const el = await waitFor(() => find(a.click)); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); await sleep(500); point(el, true); await sleep(850); el.click(); await sleep(a.after || 500); } }
      if (a.type) { const el = await waitFor(() => find(a.type)); if (el) { el.focus(); for (const ch of a.text) { el.value += ch; el.dispatchEvent(new Event('input', { bubbles: true })); await sleep(70); } if (a.enter) el.form ? el.form.requestSubmit() : el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(a.after || 600); } }
      if (a.scroll) { const el = await waitFor(() => find(a.scroll)); if (el) { el.scrollIntoView({ block: a.block || 'start', behavior: 'smooth' }); await sleep(a.after || 900); } }
      if (a.scrollBy) { window.scrollBy({ top: a.scrollBy, behavior: 'smooth' }); await sleep(a.after || 900); }
      if (a.top) { window.scrollTo({ top: 0, behavior: 'smooth' }); await sleep(500); }
      if (a.hl) { const el = await waitFor(() => find(a.hl)); clearHl(); if (el) { hl = a.exact ? el : card(el); hl.classList.add('tour-hl'); if (a.scrollTo !== false) hl.scrollIntoView({ block: a.block || 'center', behavior: 'smooth' }); await sleep(600); point(hl, false); } }
      if (a.pause) await sleep(a.pause);
      if (a.unhl) { clearHl(); point(null); }
    }
  }
  function go(n) {
    actT.forEach(clearTimeout); actT = []; clearTimeout(timer); clearHl(); point(null);
    if (n < 0) n = 0; if (n >= steps.length) return end();
    i = n; const s = steps[i]; (window.__marks = window.__marks || []).push({ i, t: performance.timeOrigin + performance.now() });
    $('#tcap').textContent = s.say; $('#tstep').textContent = `${i + 1} of ${steps.length}`;
    len = (s.secs ? s.secs * 1000 : Math.max(6000, s.say.split(/\s+/).length * 380)) + 700;
    if (!VIDEO) { audio.src = `audio/${name}/s${String(i + 1).padStart(2, '0')}.mp3`; audio.currentTime = 0; if (!paused) audio.play().catch(() => { }); }
    t0 = performance.now(); left = len; run(s);
    if (!paused) timer = setTimeout(() => go(i + 1), len);
    tick();
  }
  function tick() { if (i < 0) return; const f = paused ? 1 - left / len : Math.min(1, (performance.now() - t0) / len); $('#tprog').style.width = ((i + f) / steps.length * 100) + '%'; if ($('#tbar').classList.contains('on')) requestAnimationFrame(tick); }
  function end() {
    clearTimeout(timer); clearHl(); point(null); audio.pause();
    (window.__marks = window.__marks || []).push({ i: -1, t: performance.timeOrigin + performance.now() });
    if (VIDEO) { window.__tourDone = true; return; }
    document.body.classList.remove('touring'); $('#tbar').classList.remove('on'); i = -1;
  }
  async function start(n) {
    name = n || 'full';
    const r = await fetch(`tour-${name}.json`, { cache: 'no-store' }); steps = (await r.json()).steps;
    document.body.classList.add('touring'); $('#tbar').classList.add('on'); paused = false; $('#tpause').textContent = 'Pause';
    window.__marks = []; go(0);
  }
  $('#tnext').onclick = () => go(i + 1); $('#tprev').onclick = () => go(i - 1); $('#tclose').onclick = end;
  $('#tstart').onclick = () => start('full');
  $('#tpause').onclick = () => {
    paused = !paused; $('#tpause').textContent = paused ? 'Resume' : 'Pause';
    if (paused) { left -= performance.now() - t0; clearTimeout(timer); audio.pause(); } else { t0 = performance.now() - (len - left); timer = setTimeout(() => go(i + 1), left); audio.play().catch(() => { }); tick(); }
  };
  window.open = u => { if (u) location.href = u; return null; };
  document.addEventListener('click', e => { const a = e.target.closest('a[target=_blank]'); if (a && a.getAttribute('href')?.startsWith('#')) { e.preventDefault(); location.hash = a.getAttribute('href'); } }, true);
  window.HTour = { start, go };
  const auto = P.get('tour'); if (auto) setTimeout(() => start(auto), VIDEO ? 1800 : 900);
})();
