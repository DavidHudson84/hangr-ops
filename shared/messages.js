/* Hangr staff announcements: the full-screen pop-up, shared by every Hangr app (23 Dec 2026, migration 0145).
   Served from https://ops.hangr.au/shared/messages.js. Written in Ops > Announcements.

   Each app calls this once its user is signed in (safe to call again; it won't nag):
     const m = { app: 'clean', pin: () => pinToken };              // SameDay PIN sign-in
     const m = { app: 'lab', token: async () => accessToken };     // email sign-in
     window.HangrMessages ? HangrMessages.check(m) : (window.HangrMessagesPending = m);
   The second half covers this file still loading. Add once: true where a pop-up part-way through a job would be a
   nuisance (the driver run sheet): it then checks on sign-in and page load only.

   Reading is recorded per person in the database, so a message read in one app doesn't show in another.
   Rule for this file: no dependencies, and nothing here may ever break or hold up the app it sits in. Every
   failure is swallowed; the message just shows next time. It lives in its own shadow root, so styles can't leak. */
(function () {
  if (window.HangrMessages) return;
  const URL_ = 'https://pswvmkrtnantiwjoexyq.supabase.co';
  const KEY = 'sb_publishable_ssdzvsceXUe5nQOIWiTUTA_Gs8QfWdL';
  const QUIET_MS = 10 * 60000;   // nothing waiting: don't ask again on every page for ten minutes
  const RECHECK_MS = 30 * 60000; // a tab left open looks again when it's come back to after this long
  const demo = /^\/demo(\/|$)/.test(location.pathname);   // the public demo never touches the network
  let cfg = null, host = null, busy = false, last = 0, watch = 0, scroll = '';

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = t => { try { return new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
  const safeLink = u => /^https:\/\/([a-z0-9-]+\.)*hangr\.au(\/[^\s"<>]*)?$/.test(u || '') ? u : '';
  const store = { get(k) { try { return JSON.parse(sessionStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

  // who is signed in right now: { id, pin, jwt } or null. id never holds the token itself.
  async function who(c) {
    const pin = c.pin ? c.pin() : null;
    if (pin) return { id: 'p' + hash(String(pin)), pin: pin };
    const jwt = c.token ? await c.token() : null;
    if (!jwt) return null;
    let sub = ''; try { sub = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || ''; } catch (e) { /* ignore */ }
    return { id: 'u' + hash(sub), jwt: jwt };
  }
  async function rpc(fn, args, w) {
    const ctl = window.AbortController ? new AbortController() : null, t = setTimeout(() => ctl && ctl.abort(), 12000);
    try {
      const r = await fetch(URL_ + '/rest/v1/rpc/' + fn, { method: 'POST', signal: ctl ? ctl.signal : undefined,
        headers: { apikey: KEY, Authorization: 'Bearer ' + (w.jwt || KEY), 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ p_token: w.pin || null }, args)) });
      const text = await r.text(); let b = null; try { b = JSON.parse(text); } catch (e) { /* ignore */ }
      if (!r.ok) { const e = new Error((b && b.message) || 'failed'); e.said = !!(b && b.message); throw e; }
      return b;
    } finally { clearTimeout(t); }
  }

  const CSS = `:host{all:initial}*{box-sizing:border-box}[hidden]{display:none!important}
  .bg{position:fixed;inset:0;z-index:2147483600;background:#16202E;overflow:auto;-webkit-overflow-scrolling:touch;display:flex;padding:max(18px,env(safe-area-inset-top)) 16px max(18px,env(safe-area-inset-bottom));font:16px/1.55 Geist,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#16202E;-webkit-text-size-adjust:100%}
  .card{margin:auto;width:100%;max-width:600px;background:#FAF8F2;border-radius:18px;padding:26px 26px 22px;border-top:6px solid #B0894F;outline:0}
  .must .card{border-top-color:#B4402E}.celebration .card{text-align:center;border:2px solid #B0894F;border-top-width:6px}
  .eye{font-size:12px;letter-spacing:.08em;text-transform:uppercase;font-weight:600;color:#8E6B38;display:flex;justify-content:space-between;gap:10px}
  .must .eye span:first-child{color:#B4402E}.celebration .eye{justify-content:center}
  h1{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:27px;line-height:1.2;letter-spacing:-.01em;margin:8px 0 4px;overflow-wrap:anywhere}
  .celebration h1{font-size:34px;margin-top:14px}
  .from{color:#4B4E58;font-size:14px;margin:0 0 16px}.body{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 18px;font-size:17px}
  button,a.b{font:inherit;font-weight:600;min-height:48px;padding:11px 20px;border-radius:11px;border:1px solid #16202E;background:#16202E;color:#FAF8F2;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
  button.g,a.b{background:#fff;color:#16202E;border-color:#D3C8B4}button:disabled{opacity:.55;cursor:default}
  button:focus-visible,a.b:focus-visible,textarea:focus{outline:3px solid rgba(176,137,79,.55);outline-offset:1px}
  .row{display:flex;flex-wrap:wrap;gap:10px}.celebration .row{justify-content:center}.row .main{flex:1 1 180px}
  .lnk{margin:0 0 18px}.rep{border-top:1px solid #E3DCCD;padding-top:14px;margin:0 0 16px;text-align:left}
  .r{background:#fff;border:1px solid #E3DCCD;border-radius:10px;padding:8px 12px;margin:0 0 8px;font-size:15px;white-space:pre-wrap;overflow-wrap:anywhere}.r b{display:block;font-size:13px;white-space:normal}.r b i{font-style:normal;font-weight:400;color:#4B4E58}
  .note{font-size:13.5px;color:#4B4E58;margin:0 0 8px}.err{color:#B4402E}
  textarea{font:inherit;width:100%;min-height:84px;padding:10px 12px;border:1px solid #D3C8B4;border-radius:10px;background:#fff;color:#16202E;margin:0 0 10px;display:block}
  @media(max-width:480px){.card{padding:20px 18px 18px}h1{font-size:24px}.celebration h1{font-size:29px}.foot .main{flex-basis:100%}.foot .g{flex:1}}
  @media print{.bg{display:none}}`;
  const EYE = { message: 'Message', must_read: 'Must read', celebration: 'From the team' };

  function tearDown() {
    clearInterval(watch); watch = 0;
    if (host) { try { host.remove(); } catch (e) { /* ignore */ } host = null; document.documentElement.style.overflow = scroll; document.removeEventListener('keydown', onKey, true); }
  }
  let onEsc = null;
  function onKey(e) {
    if (!host) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (onEsc) onEsc(); return; }
    if (e.key !== 'Tab') return;                                  // keep the keyboard inside the message
    const f = Array.from(host.shadowRoot.querySelectorAll('button:not(:disabled),a[href],textarea')); if (!f.length) return;
    const at = f.indexOf(host.shadowRoot.activeElement);
    if (e.shiftKey ? at <= 0 : at === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  }

  // shows items one after another. o: { who, app, preview, reopen, done }
  function show(items, o) {
    tearDown();
    host = document.createElement('div'); host.id = 'hangrMessages';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' + CSS + '</style><div class="bg"></div>';
    scroll = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';   // the page behind stays put
    document.body.appendChild(host); document.addEventListener('keydown', onKey, true);
    const bg = root.querySelector('.bg'); let i = 0;
    const next = () => { i++; if (i < items.length) draw(); else { tearDown(); if (o.done) o.done(); } };
    const later = x => { if (!o.preview && !o.reopen) { const l = store.get('hangr.msg.later'); l[o.who.id] = (l[o.who.id] || []).concat(x.id); store.set('hangr.msg.later', l); } next(); };
    const read = x => { if (!o.preview && !x.read_at) rpc('msg_read', { p_id: x.id, p_got: true, p_app: o.app || null }, o.who).catch(() => { /* shows again next time */ }); next(); };

    function draw() {
      const x = items[i], must = x.kind === 'must_read' && !x.read_at, party = x.kind === 'celebration', link = safeLink(x.link_url);
      const reps = x.replies || [];
      bg.className = 'bg ' + (x.kind === 'must_read' ? 'must' : party ? 'celebration' : '');
      bg.innerHTML = `<div class="card" role="dialog" aria-modal="true" aria-labelledby="t" tabindex="-1">
        <div class="eye"><span>${o.preview ? 'Preview · ' : ''}${EYE[x.kind] || 'Message'}</span>${items.length > 1 ? `<span>${i + 1} of ${items.length}</span>` : ''}</div>
        <h1 id="t">${esc(x.title)}</h1><p class="from">${esc(x.from)}${x.at ? ' · ' + esc(when(x.at)) : ''}</p>
        <p class="body">${esc(x.body)}</p>
        ${link ? `<p class="lnk"><a class="b" href="${esc(link)}" target="_blank" rel="noopener">${esc(x.link_label || 'Open')} &rsaquo;</a></p>` : ''}
        <div class="rep" ${reps.length ? '' : 'hidden'}><div class="list"></div><div class="form" hidden>
          <p class="note">${x.open_replies ? 'Everyone who got this message can see your reply.' : `Only ${esc(x.from || 'the sender')} and the admins see your reply.`}</p>
          <textarea maxlength="1000" aria-label="Your reply"></textarea><p class="note err" role="alert" hidden></p>
          <div class="row"><button class="send">Send reply</button></div></div></div>
        <div class="row foot">${must ? '<button class="main ok">Got it</button><button class="g later">Later</button>' : `<button class="main ok">Close</button>`}<button class="g reply">Reply</button></div></div>`;
      const q = s => bg.querySelector(s), form = q('.form'), ta = q('textarea'), err = q('.err');
      const list = () => { q('.list').innerHTML = reps.map(r => `<div class="r"><b>${esc(r.mine ? 'You' : r.name)} <i>${esc(when(r.at))}</i></b>${esc(r.body)}</div>`).join(''); };
      list();
      onEsc = must ? () => later(x) : () => read(x);
      q('.ok').onclick = () => read(x);
      if (q('.later')) q('.later').onclick = () => later(x);
      q('.reply').onclick = e => { q('.rep').hidden = false; form.hidden = false; e.target.hidden = true; ta.focus(); };
      q('.send').onclick = async e => {
        const b = e.target, body = ta.value.trim(); err.hidden = true;
        if (!body) { ta.focus(); return; }
        if (o.preview) { err.textContent = 'This is a preview, so nothing is sent.'; err.hidden = false; return; }
        b.disabled = true; b.textContent = 'Sending…';
        try {
          reps.push(await rpc('msg_reply', { p_id: x.id, p_body: body }, o.who)); x.replies = reps;
          if (!q('.list')) return;
          ta.value = ''; list(); form.hidden = true; q('.reply').hidden = false; q('.reply').textContent = 'Reply again';
        } catch (e2) { err.textContent = e2.said ? e2.message : 'That didn’t send. Check your signal and try again.'; err.hidden = false; }
        b.disabled = false; b.textContent = 'Send reply';
      };
      bg.scrollTop = 0; q('.card').focus({ preventScroll: true });
    }
    draw();
  }

  async function run(force) {
    if (demo || busy || host || !cfg) return;
    busy = true;
    try {
      const c = cfg, w = await who(c); if (!w) return;
      const quiet = store.get('hangr.msg.quiet');
      if (!force && quiet[w.id] && Date.now() - quiet[w.id] < QUIET_MS) return;
      last = Date.now();
      const r = await rpc('msg_inbox', {}, w), skip = store.get('hangr.msg.later')[w.id] || [];
      const items = ((r && r.items) || []).filter(x => !skip.includes(x.id));
      if (!items.length) { quiet[w.id] = Date.now(); store.set('hangr.msg.quiet', quiet); return; }
      // still the same person, and not part-way through typing something
      const now = await who(c); if (!now || now.id !== w.id || host) return;
      const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.value) { last = 0; return; }
      show(items, { who: w, app: c.app });
      // a shared tablet can sign itself out underneath: take the message down with it
      watch = setInterval(() => { who(c).then(n => { if (!n || n.id !== w.id) tearDown(); }).catch(() => {}); }, 3000);
    } catch (e) { /* no signal, or not set up: the app carries on */ } finally { busy = false; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && cfg && !cfg.once && last && Date.now() - last > RECHECK_MS) run(true); });

  window.HangrMessages = {
    check(c) { try { cfg = c; run(false); } catch (e) { /* never break the app */ } },
    preview(item, done) { try { show([item], { preview: true, done: done }); } catch (e) { /* ignore */ } },
    // re-open one already in the list (Ops > Announcements > For you)
    async open(item, c, done) { try { const w = await who(c); if (w) show([item], { who: w, app: c.app, reopen: true, done: done }); } catch (e) { /* ignore */ } }
  };
  if (window.HangrMessagesPending) window.HangrMessages.check(window.HangrMessagesPending);
})();
