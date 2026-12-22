/* Hangr Ops: Announcements (23 Dec 2026, migration 0145). Staff messages that show full screen after sign-in in every
   Hangr app (shared/messages.js). Tables are in the closed schema msg; everything goes through the msg_* functions,
   which decide who may send to whom, so what this screen offers is only a convenience.
   Works on the login's own business (msg_home.org), and for a sender with no other Ops access (annOnly in app.js). */

let AN = null;               // msg_home payload
let anDraft = null;          // what's typed, kept while you look at another tab
const AN_CFG = { app: 'ops', token: async () => (await sb.auth.getSession()).data.session?.access_token };
const AN_KIND = { message: ['Message', ''], must_read: ['Must read', 'bad'], celebration: ['Celebration', 'brass'] };
const AN_APPS = [['Hangr Ops', 'https://ops.hangr.au/'], ['SameDay driver app', 'https://sameday.hangr.au/'], ['Plant checklist', 'https://sameday.hangr.au/clean.html'], ['Stock and orders', 'https://sameday.hangr.au/stock.html'], ['SameDay office', 'https://sameday.hangr.au/admin/'], ['TrainingDay', 'https://trainingday.hangr.au/'], ['WeddingDay', 'https://weddingday.hangr.au/'], ['Hangr Lab', 'https://lab.hangr.au/'], ['Hangr Consultant', 'https://hangr.au/app/']];
const anBlank = () => ({ kind: 'message', title: '', body: '', keys: [], link: '', open_replies: false, when: 'now', at: '', expires: '30' });
const anWhen = t => t ? new Date(t).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–';
async function anRpc(fn, args) { const { data, error } = await sb.rpc(fn, args || {}); if (error) throw new Error(error.message); return data; }

// after sign-in: pop up anything unread, and add the menu item where it applies
async function annStart() {
  try { AN = await anRpc('msg_home'); } catch { AN = null; }
  if (annShown()) buildNav();
  window.HangrMessages?.check(AN_CFG);
}
// admins see it even while it's off (that's where it's switched on); everyone else once it's on
const annShown = () => !!AN && (!S.org || AN.org === S.org.id) && (AN.on || AN.admin);

const annTab = (tab) => `<div class="seg" style="margin-bottom:14px">${[['write', 'Write'], ['sent', 'Sent'], ['mine', 'For you'], ...(AN.admin ? [['setup', 'Who can send']] : [])].map(([k, t]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div>`;

async function announceView(tab, id) {
  if (!AN) { try { AN = await anRpc('msg_home'); } catch (e) { app.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; } }
  if (!annShown()) { app.innerHTML = '<div class="card">Announcements aren’t switched on for this business.</div>'; return; }
  if (!AN.can_send) tab = 'mine'; else if (!['write', 'sent', 'mine', 'setup', 'm'].includes(tab) || (tab === 'setup' && !AN.admin)) tab = 'write';
  app.innerHTML = `<div class="ann">${pageHead('Staff', 'Announcements')}
    ${AN.on ? '' : `<div class="card alert"><b>Announcements are switched off.</b> Nobody sees anything and nothing can be sent. You can write and preview one now.${tab === 'setup' ? '' : ' Switch it on under <a href="#/announcements/setup">Who can send</a>.'}</div>`}
    ${AN.can_send && tab !== 'm' ? annTab(tab) : ''}<div id="an"><p class="note">Loading…</p></div></div>`;
  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { location.hash = '#/announcements/' + b.dataset.t; });
  const el = $('#an');
  await ({ write: anWrite, sent: anSent, mine: anMine, setup: anSetup, m: anDetail }[tab])(el, id);
}

/* ---------- write ---------- */
function anWrite(el) {
  const d = anDraft = anDraft || anBlank();
  if (AN.groups.length === 1 && !d.keys.length) d.keys = [AN.groups[0].key];
  const people = () => AN.people.filter(p => d.keys.includes(p.key));
  const links = [...AN_APPS.map(([t, u]) => [u, t]), ...AN.courses.map(c => ['https://trainingday.hangr.au/#/c/' + encodeURIComponent(c.slug), 'Course: ' + c.title])];
  el.innerHTML = `<div class="ann-grid"><div class="card"><h2>What kind</h2>
      <div class="ann-kinds">${[['message', 'Message', 'News or an update. Closing it counts as read.'], ['must_read', 'Must read', 'They press Got it, and you see who has.'], ['celebration', 'Celebration', 'Birthdays, thank yous, Merry Christmas.']].map(([k, t, n]) => `<label class="ann-k"><input type="radio" name="ak" value="${k}" ${d.kind === k ? 'checked' : ''}><b>${t}</b><span>${n}</span></label>`).join('')}</div>
      <label for="anT">Heading</label><input id="anT" maxlength="120" style="width:100%" value="${esc(d.title)}">
      <label for="anB">Message</label><textarea id="anB" maxlength="4000" rows="7" style="width:100%">${esc(d.body)}</textarea>
      <label for="anL">Button to an app or course (optional)</label><select id="anL" style="width:100%"><option value="">None</option>
        <optgroup label="Apps">${links.slice(0, AN_APPS.length).map(([u, t]) => `<option value="${esc(u)}" ${d.link === u ? 'selected' : ''}>${esc(t)}</option>`).join('')}</optgroup>
        <optgroup label="Training courses">${links.slice(AN_APPS.length).map(([u, t]) => `<option value="${esc(u)}" ${d.link === u ? 'selected' : ''}>${esc(t.slice(8))}</option>`).join('')}</optgroup></select></div>
    <div><div class="card"><h2>Who gets it</h2>
      <div class="ann-g">${AN.groups.map(g => `<label><input type="checkbox" data-k="${g.key}" ${d.keys.includes(g.key) ? 'checked' : ''}> ${esc(g.label)} <span class="mu">${g.n}</span></label>`).join('')}</div>
      <label for="anP">Or add people by name</label><input id="anP" list="anPl" placeholder="Start typing a name" style="width:100%"><datalist id="anPl">${AN.people.map(p => `<option value="${esc(p.label)}">${p.login ? '' : 'no login yet'}</option>`).join('')}</datalist>
      <div id="anChips" class="row" style="margin-top:8px"></div><p class="note" id="anReach" aria-live="polite"></p></div>
    <div class="card"><h2>When and replies</h2>
      <label for="anW">Send</label><div class="row"><select id="anW"><option value="now">Now</option><option value="at" ${d.when === 'at' ? 'selected' : ''}>At a set time</option></select><input id="anAt" type="datetime-local" value="${esc(d.at)}" aria-label="Date and time, Melbourne" ${d.when === 'at' ? '' : 'hidden'}></div>
      <label for="anE">Stop showing it to people who haven’t opened it</label><select id="anE">${[['1', 'After 1 day'], ['7', 'After 7 days'], ['30', 'After 30 days'], ['90', 'After 90 days'], ['', 'Never: new starters see it too']].map(([v, t]) => `<option value="${v}" ${d.expires === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <label class="ann-o"><input id="anO" type="checkbox" ${d.open_replies ? 'checked' : ''}> Everyone who gets it can see the replies</label>
      <p class="note" id="anON"></p></div></div></div>
    <div class="card row"><button class="btn ghost" id="anPrev">Preview</button><button class="btn" id="anGo"></button><span id="anM" class="err" role="alert"></span></div>`;
  const chips = () => {
    $('#anChips').innerHTML = people().map(p => `<span class="chip">${esc(p.label)}${p.login ? '' : ' (no login yet)'} <button class="lnk" data-x="${p.key}" aria-label="Remove ${esc(p.label)}">×</button></span>`).join('');
    $('#anChips').querySelectorAll('[data-x]').forEach(b => b.onclick = () => { d.keys = d.keys.filter(k => k !== b.dataset.x); chips(); reach(); });
  };
  let rq = 0;
  const reach = async () => {
    const n = ++rq, out = $('#anReach'); if (!d.keys.length) { out.textContent = 'Nobody picked yet.'; return; }
    try {
      const r = await anRpc('msg_reach', { p_keys: d.keys }); if (n !== rq || !out.isConnected) return;
      out.innerHTML = `Goes to <b>${r.n}</b> ${r.n === 1 ? 'person' : 'people'}.${r.no_login.length ? ` ${r.no_login.length} can’t see it yet because they have no login or PIN: ${esc(r.no_login.join(', '))}.` : ''}`;
    } catch (e) { if (n === rq) out.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  };
  const words = () => { $('#anGo').textContent = d.when === 'at' ? 'Schedule' : 'Send now'; $('#anON').textContent = d.open_replies ? 'Names and replies show to everyone who gets this message.' : 'Replies go to you and the admins only.'; };
  el.querySelectorAll('[name=ak]').forEach(r => r.onchange = () => { d.kind = r.value; d.expires = { message: '30', must_read: '', celebration: '7' }[d.kind]; $('#anE').value = d.expires; });
  $('#anT').oninput = e => { d.title = e.target.value; }; $('#anB').oninput = e => { d.body = e.target.value; };
  $('#anL').onchange = e => { d.link = e.target.value; }; $('#anE').onchange = e => { d.expires = e.target.value; };
  $('#anW').onchange = e => { d.when = e.target.value; $('#anAt').hidden = d.when !== 'at'; words(); }; $('#anAt').onchange = e => { d.at = e.target.value; };
  $('#anO').onchange = e => { d.open_replies = e.target.checked; words(); };
  el.querySelectorAll('[data-k]').forEach(c => c.onchange = () => { d.keys = c.checked ? [...d.keys, c.dataset.k] : d.keys.filter(k => k !== c.dataset.k); reach(); });
  $('#anP').onchange = e => { const p = AN.people.find(p => p.label.toLowerCase() === e.target.value.trim().toLowerCase()); if (p && !d.keys.includes(p.key)) d.keys.push(p.key); if (p) e.target.value = ''; chips(); reach(); };
  const label = () => { const l = links.find(x => x[0] === d.link); return l ? (l[1].startsWith('Course: ') ? 'Open the course' : 'Open ' + l[1]) : null; };
  $('#anPrev').onclick = () => HangrMessages.preview({ kind: d.kind, title: d.title || 'Heading', body: d.body || 'Your message', from: AN.name, at: d.when === 'at' && d.at ? null : new Date().toISOString(), link_url: d.link, link_label: label(), open_replies: d.open_replies, replies: [] }, () => $('#anPrev')?.focus());
  $('#anGo').onclick = async e => {
    const b = e.target, m = $('#anM'); m.textContent = '';
    if (!d.title.trim() || !d.body.trim()) { m.textContent = 'Add a heading and a message.'; return; }
    if (!d.keys.length) { m.textContent = 'Pick who it goes to.'; return; }
    if (d.when === 'at' && !d.at) { m.textContent = 'Pick the date and time.'; return; }
    const to = [...AN.groups.filter(g => d.keys.includes(g.key)), ...people()].map(x => x.label).join(', ');
    if (!confirm(`${d.when === 'at' ? 'Schedule' : 'Send'} "${d.title.trim()}" to ${to}?`)) return;
    b.disabled = true;
    try {
      await anRpc('msg_send', { p: { kind: d.kind, title: d.title, body: d.body, keys: d.keys, link_url: d.link, link_label: label(), open_replies: d.open_replies, publish_local: d.when === 'at' ? d.at : '', expires_days: d.expires } });
      anDraft = null; location.hash = '#/announcements/sent';
    } catch (err) { b.disabled = false; m.textContent = err.message; }
  };
  chips(); reach(); words();
}

/* ---------- sent, and one message ---------- */
const anState = r => r.withdrawn_at ? '<span class="chip">taken down</span>' : new Date(r.publish_at) > new Date() ? '<span class="chip warn">scheduled</span>' : r.expires_at && new Date(r.expires_at) < new Date() ? '<span class="chip">finished</span>' : '<span class="chip ok">showing</span>';
async function anSent(el) {
  const rows = await anRpc('msg_sent');
  el.innerHTML = `<div class="card">${rows.length ? `<div class="scroll"><table><tr><th>When</th><th>Heading</th><th>To</th>${AN.admin ? '<th>From</th>' : ''}<th>Status</th><th>Read</th><th>Replies</th></tr>
    ${rows.map(r => `<tr><td>${anWhen(r.publish_at)}</td><td style="white-space:normal"><a href="#/announcements/m/${r.id}">${esc(r.title)}</a> ${r.kind === 'message' ? '' : `<span class="chip ${AN_KIND[r.kind][1]}">${AN_KIND[r.kind][0]}</span>`}</td><td style="white-space:normal">${esc(r.to)}</td>${AN.admin ? `<td>${esc(r.from)}</td>` : ''}<td>${anState(r)}</td><td>${r.read} of ${r.n}</td><td>${r.replies}${r.new_replies ? ` <span class="chip brass">${r.new_replies} new</span>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="mu">Nothing sent yet.</p>'}</div>`;
}
async function anDetail(el, id) {
  const g = await anRpc('msg_detail', { p_id: id }), read = g.people.filter(p => p.read_at), not = g.people.filter(p => !p.read_at && p.login), none = g.people.filter(p => !p.read_at && !p.login);
  const future = new Date(g.publish_at) > new Date();
  el.innerHTML = `<p><a href="#/announcements/sent">‹ All announcements</a></p>
  <div class="card"><h2>${esc(g.title)} <small>${esc(g.from)} to ${esc(g.to)}</small></h2><p class="note">${anWhen(g.publish_at)} · ${AN_KIND[g.kind][0]} ${anState(g)}${g.expires_at ? ` · stops showing ${anWhen(g.expires_at)}` : ''}</p>
    <div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(g.body)}</div>${g.link_url ? `<p class="note">Button: ${esc(g.link_label || 'Open')} (${esc(g.link_url)})</p>` : ''}
    ${g.withdrawn_at || (g.expires_at && new Date(g.expires_at) < new Date()) ? '' : `<p><button class="btn ghost" id="anOff">${future ? 'Cancel it' : 'Take it down'}</button> <span class="err" id="anM"></span></p>`}</div>
  <div class="card"><h2>Replies <small>${g.open_replies ? 'everyone who got it can see these' : 'only the sender and admins see these'}</small></h2>${g.replies.map(r => `<div style="border-top:1px solid var(--line2);padding:8px 0"><b>${esc(r.name)}</b> <span class="mu">${anWhen(r.at)}</span> ${r.new ? '<span class="chip brass">new</span>' : ''}<div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(r.body)}</div></div>`).join('') || '<p class="mu">No replies.</p>'}</div>
  <div class="card"><h2>Who has read it <small>${read.length} of ${g.people.length}</small></h2>
    ${not.length ? `<p><b>Not yet (${not.length}):</b> ${esc(not.map(p => p.name).join(', '))}</p>` : ''}
    ${none.length ? `<p><b>No login or PIN yet, so they can’t see it (${none.length}):</b> ${esc(none.map(p => p.name).join(', '))}</p>` : ''}
    ${read.length ? `<div class="scroll"><table><tr><th>Name</th><th>${g.kind === 'must_read' ? 'Pressed Got it' : 'Read'}</th></tr>${read.map(p => `<tr><td>${esc(p.name)}</td><td>${anWhen(p.read_at)}</td></tr>`).join('')}</table></div>` : '<p class="mu">Nobody yet.</p>'}</div>`;
  if ($('#anOff')) $('#anOff').onclick = async () => {
    if (!confirm(future ? 'Cancel this announcement? Nobody will see it.' : 'Take this down? Anyone who hasn’t opened it won’t see it.')) return;
    try { await anRpc('msg_withdraw', { p_id: id }); await anDetail(el, id); } catch (e) { $('#anM').textContent = e.message; }
  };
}

/* ---------- for you ---------- */
async function anMine(el) {
  const items = (await anRpc('msg_inbox', { p_all: true })).items || [];
  el.innerHTML = `<div class="card"><h2>Sent to you <small>last 90 days</small></h2>${items.map((x, i) => `<div style="border-top:1px solid var(--line2);padding:9px 0"><button class="lnk" data-i="${i}"><b>${esc(x.title)}</b></button> ${x.read_at ? '' : '<span class="chip brass">unread</span>'} <span class="mu">${esc(x.from)} · ${anWhen(x.at)}${x.replies.length ? ` · ${x.replies.length} ${x.replies.length === 1 ? 'reply' : 'replies'}` : ''}</span></div>`).join('') || '<p class="mu">Nothing yet.</p>'}</div>`;
  el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => HangrMessages.open(items[+b.dataset.i], AN_CFG, () => setTimeout(() => { if (el.isConnected) anMine(el).catch(() => {}); }, 600)));
}

/* ---------- who can send, and the switch (admins) ---------- */
function anSetup(el) {
  el.innerHTML = `<div class="card"><h2>Switch</h2><p>${AN.on ? 'On. Unread announcements show full screen after sign-in in every Hangr app.' : 'Off. Nobody sees anything.'}</p><button class="btn${AN.on ? ' ghost' : ''}" id="anSw">${AN.on ? 'Switch off' : 'Switch on'}</button> <span class="err" id="anM"></span></div>
  <div class="card"><h2>Who can send</h2><p class="note">Admins can send to anyone. A store co-ordinator can always send to their own stores. To change the others, ask Claude.</p><div class="scroll"><table><tr><th>Name</th><th>Can send to</th><th></th></tr>
    ${(AN.senders || []).map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.scope)}</td><td>${s.email ? '' : '<span class="chip warn">needs an email login first</span>'}</td></tr>`).join('')}</table></div></div>`;
  $('#anSw').onclick = async () => {
    if (!confirm(AN.on ? 'Switch announcements off for everyone?' : 'Switch announcements on? Senders can then send, and staff see unread ones after they sign in.')) return;
    try { await anRpc('msg_switch', { p_on: !AN.on }); AN = await anRpc('msg_home'); announceView('setup'); } catch (e) { $('#anM').textContent = e.message; }
  };
}

// a sender whose login has no other Ops access: this one screen, nothing else
async function annOnly() {
  try { AN = await anRpc('msg_home'); } catch { return false; }
  if (!AN.can_send || !AN.on) return false;
  S.nav = [annNav()]; $('#nav').innerHTML = `<div class="sec on" data-sec="0"><a href="#/announcements">${ico('announce')}<span>Announcements</span></a></div>`;
  $('#hdr').hidden = false; $('#who').textContent = S.user.email;
  const go = () => { const h = location.hash.replace(/^#\/?/, '').split('/'); announceView(h[1], h[2]).catch(e => { app.innerHTML = `<div class="card err">${esc(e.message)}</div>`; }); };
  window.addEventListener('hashchange', go); go();
  sb.auth.getSession().then(({ data }) => window.HangrAuth?.switcher($('#hangrApps'), 'ops', data.session?.access_token));
  window.HangrMessages?.check(AN_CFG);
  return true;
}
const annNav = () => ({ key: 'announce', label: 'Announcements', href: '#/announcements', match: ['#/announcements'] });
