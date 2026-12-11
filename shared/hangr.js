/* Hangr single sign-in, shared by every Hangr app (single login step 3, 11 Dec 2026).
   Served from https://ops.hangr.au/shared/hangr.js; Ops, Lab and SameDay load it from there.

   One sign-in per device across *.hangr.au: the session (access + refresh token only, no
   user details) lives in a cookie on .hangr.au, so signing in to Ops also signs you in to
   Lab and SameDay, and every app always refreshes with the newest refresh token (stale
   copies would trip Supabase's reuse check and end the session). Signing out writes "out",
   which signs that device out of every Hangr app (David's choice). Other devices are untouched.

   - supabase-js apps:  createClient(URL, KEY, { auth: { storage: HangrAuth.storage } })
   - plain-fetch apps:  HangrAuth.read() / HangrAuth.write(session) / HangrAuth.signOut()
   - the switcher:      HangrAuth.switcher(el, 'ops', accessToken)

   Keep this file small and dependency-free. A mistake here signs everyone out of everything. */
(function () {
  const REF = 'pswvmkrtnantiwjoexyq';
  const URL_ = 'https://' + REF + '.supabase.co';
  const KEY = 'sb_publishable_ssdzvsceXUe5nQOIWiTUTA_Gs8QfWdL';
  const SB_KEY = 'sb-' + REF + '-auth-token';      // supabase-js's storage key for this project
  const COOKIE = 'hangr_auth';
  const OUT = 'out';
  const onHangr = /(^|\.)hangr\.au$/.test(location.hostname);

  function readCookie() {
    const m = document.cookie.match(new RegExp('(?:^|; )' + COOKIE + '=([^;]*)'));
    if (!m) return null;
    if (m[1] === OUT) return OUT;
    try { return JSON.parse(decodeURIComponent(m[1])); } catch (e) { return null; }
  }
  function writeCookie(v, days) {
    const val = v === OUT ? OUT : encodeURIComponent(JSON.stringify(v));
    if (val.length > 3900) return;                  // too big for a cookie: stay per-app
    document.cookie = COOKIE + '=' + val + '; Path=/; Max-Age=' + (days || 30) * 86400 +
      '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '') +
      (onHangr ? '; Domain=.hangr.au' : '');
  }
  function slim(s) {
    return s && s.access_token && s.refresh_token
      ? { access_token: s.access_token, refresh_token: s.refresh_token,
          expires_at: s.expires_at, expires_in: s.expires_in, token_type: 'bearer' } : null;
  }
  function jwtClaims(t) {
    try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return {}; }
  }
  // supabase-js wants a user on the session; rebuild it from the token when this app
  // hasn't seen it yet (another app signed in). getUser() fills in the rest if needed.
  function userFor(token) {
    const c = jwtClaims(token);
    try {
      const u = JSON.parse(localStorage.getItem(SB_KEY + '-hangr-user') || 'null');
      if (u && u.id === c.sub) return u;
    } catch (e) { /* ignore */ }
    return { id: c.sub, aud: c.aud, role: c.role, email: c.email, phone: c.phone,
             app_metadata: c.app_metadata || {}, user_metadata: c.user_metadata || {} };
  }
  function full(c) {
    return { access_token: c.access_token, refresh_token: c.refresh_token, expires_at: c.expires_at,
             expires_in: c.expires_in, token_type: 'bearer', user: userFor(c.access_token) };
  }

  const storage = {
    getItem(k) {
      if (k !== SB_KEY) return localStorage.getItem(k);
      const c = readCookie();
      if (c === OUT) { localStorage.removeItem(k); return null; }
      if (c) return JSON.stringify(full(c));
      // No cookie yet (first visit since this went live): adopt this app's own session
      const local = localStorage.getItem(k);
      if (local) { try { const s = slim(JSON.parse(local)); if (s) writeCookie(s); } catch (e) { /* ignore */ } }
      return local;
    },
    setItem(k, v) {
      localStorage.setItem(k, v);
      if (k !== SB_KEY) return;
      try {
        const s = JSON.parse(v);
        if (s && s.user) localStorage.setItem(SB_KEY + '-hangr-user', JSON.stringify(s.user));
        const c = slim(s); if (c) writeCookie(c);
      } catch (e) { /* ignore */ }
    },
    removeItem(k) {
      localStorage.removeItem(k);
      if (k === SB_KEY) { localStorage.removeItem(SB_KEY + '-hangr-user'); writeCookie(OUT); }
    }
  };

  // For apps that talk to Supabase with plain fetch (SameDay's office pages)
  function read() { const c = readCookie(); return c && c !== OUT ? full(c) : null; }
  function write(s) { const c = slim(s); if (c) writeCookie(c); if (s && s.user) localStorage.setItem(SB_KEY + '-hangr-user', JSON.stringify(s.user)); }
  function signOut() { writeCookie(OUT); localStorage.removeItem(SB_KEY); localStorage.removeItem(SB_KEY + '-hangr-user'); }
  function signedOut() { return readCookie() === OUT; }

  // The app switcher: only the apps this login can open (David's choice). Hidden if just one.
  async function switcher(el, current, token) {
    if (!el || !token) return;
    try {
      const r = await fetch(URL_ + '/rest/v1/rpc/my_hangr_apps', { method: 'POST',
        headers: { apikey: KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' });
      if (!r.ok) return;
      const apps = await r.json();
      if (!Array.isArray(apps) || apps.length < 2) { el.innerHTML = ''; return; }
      const esc = s => String(s).replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
      el.innerHTML = '<div class="hangr-switch" style="margin:14px 0 4px;padding-top:10px;border-top:1px solid rgba(127,127,127,.25)">' +
        '<div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;opacity:.65;margin:0 0 6px">Hangr apps</div>' +
        apps.map(a => a.app === current
          ? '<div style="padding:5px 0;font-weight:600">' + esc(a.name) + ' <span style="opacity:.6;font-weight:400">· here</span></div>'
          : '<a href="' + esc(a.url) + '" style="display:block;padding:5px 0;color:inherit">' + esc(a.name) + ' &rsaquo;</a>').join('') +
        '</div>';
    } catch (e) { /* the switcher is a convenience; never break the app over it */ }
  }

  window.HangrAuth = { storage, read, write, signOut, signedOut, switcher, SB_KEY, URL: URL_, KEY };
})();
