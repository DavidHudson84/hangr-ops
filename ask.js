/* Ask Hangr (single login step 6, 11 Dec 2026): ask a question in plain English, answered from
   this login's own figures by the ops-ask Edge Function. Same access as the login's screens;
   names yes, contact details never; each person sees their own past questions, admins everyone's.
   US$20 a month per business, then it pauses until the 1st. */
const ASK = { chat: [], busy: false };
const ASK_EXAMPLES = [
  'How did sales go last week against the same week last year?',
  'What was the wage % at each store over the last 4 weeks?',
  'Which commercial accounts have gone quiet?',
  'Who are our top 10 customers this year?',
  'How many new customers did we get in the last month?',
  'Which uploads are missing?'
];
const ASK_EXAMPLES_STORE = [
  'How did my store go last week against the 12-week average?',
  'What was my counter wage % over the last 4 weeks?',
  'Who are my store\'s top 10 customers this year?',
  'How many new customers did we get last month?'
];

function askMd(t) {
  // Small, safe markdown: escape first, then tables, lists, bold, paragraphs.
  const lines = esc(t).split('\n'); const out = []; let i = 0;
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '$1');
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="tw"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ol = /^\s*\d+\./.test(l); const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(inline(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, '')));
      out.push(`<${ol ? 'ol' : 'ul'}>${items.map(x => `<li>${x}</li>`).join('')}</${ol ? 'ol' : 'ul'}>`);
      continue;
    }
    if (/^#{1,4}\s+/.test(l)) { out.push(`<p><b>${inline(l.replace(/^#+\s+/, ''))}</b></p>`); i++; continue; }
    if (!l.trim()) { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(\||[-*]\s|\d+\.\s|#)/.test(lines[i])) para.push(inline(lines[i++]));
    if (para.length) out.push(`<p>${para.join('<br>')}</p>`); else i++;
  }
  return out.join('');
}

async function askView() {
  app.innerHTML = '<p class="note">Loading…</p>';
  const { data: st, error } = await sb.functions.invoke('ops-ask', { body: { org_id: S.org.id, action: 'status' } });
  if (error || !st?.me) { app.innerHTML = `<div class="card">Ask Hangr isn't available on this login.</div>`; return; }
  const me = st.me; const isAdm = me.role === 'admin';
  const ex = me.role === 'store_manager' ? ASK_EXAMPLES_STORE : ASK_EXAMPLES;
  const { data: past } = await sb.from('ask_log').select('id,user_id,user_name,question,answer,status,cost_usd,created_at')
    .eq('org_id', S.org.id).order('created_at', { ascending: false }).limit(60);
  const uid = (await sb.auth.getUser()).data?.user?.id;
  const mine = (past || []).filter(r => r.user_id === uid);
  const others = (past || []).filter(r => r.user_id !== uid);
  const pct = Math.min(100, Math.round(100 * me.spent_usd / (me.cap_usd || 1)));

  app.innerHTML = `
  ${pageHead(me.org_name, 'Ask Hangr')}
  <p class="note">Ask about ${me.role === 'store_manager' ? 'your store' : 'the business'} in plain English. Answers come from the same figures you see on your screens. Customer names yes, phone numbers and emails never.</p>
  <div class="card ask">
    <div id="askChat"></div>
    <div class="askbox">
      <textarea id="askQ" data-ro="1" rows="2" placeholder="e.g. ${esc(ex[0])}"></textarea>
      <button class="btn" id="askGo" data-ro="1">Ask</button>
    </div>
    <div class="askex">${ex.map(q => `<button class="chip askx" data-ro="1">${esc(q)}</button>`).join('')}</div>
    <p class="note" style="margin:10px 0 0">This month: <span id="askSpend">US$${me.spent_usd.toFixed(2)} of US$${me.cap_usd} used</span>. <button class="lnk" id="askNew" data-ro="1">Start a new conversation</button></p>
  </div>
  <div class="card"><h2>Your past questions</h2>${askList(mine, false)}</div>
  ${isAdm ? `<div class="card"><h2>Everyone else's questions <small>admins only</small></h2>${askList(others, true)}</div>` : ''}`;

  const box = $('#askQ');
  const send = () => askSend(box.value);
  $('#askGo').onclick = send;
  box.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
  app.querySelectorAll('.askx').forEach(b => b.onclick = () => askSend(b.textContent));
  $('#askNew').onclick = () => { ASK.chat = []; askDraw(); box.focus(); };
  app.querySelectorAll('[data-ask]').forEach(d => d.onclick = () => d.classList.toggle('open'));
  askDraw();
}

function askList(rows, who) {
  if (!rows.length) return '<p class="note">None yet.</p>';
  return rows.map(r => `<div class="askpast" data-ask="${r.id}">
    <div class="askpq"><span>${esc(r.question)}</span><small>${who ? esc(r.user_name || '') + ' · ' : ''}${new Date(r.created_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}${r.status !== 'answered' ? ` · <span class="chip warn">${esc(r.status)}</span>` : ''}</small></div>
    <div class="askpa">${r.answer ? askMd(r.answer) : '<p class="note">No answer.</p>'}</div></div>`).join('');
}

function askDraw() {
  const el = $('#askChat'); if (!el) return;
  el.innerHTML = ASK.chat.map(t => `<div class="askq">${esc(t.q)}</div><div class="aska">${t.a == null ? '<p class="note">Looking it up…</p>' : askMd(t.a)}</div>`).join('');
  el.style.display = ASK.chat.length ? '' : 'none';
}

async function askSend(q) {
  q = String(q || '').trim(); if (!q || ASK.busy) return;
  ASK.busy = true; $('#askGo').disabled = true; $('#askQ').value = '';
  const history = ASK.chat.filter(t => t.a && !t.err).slice(-6).map(t => ({ q: t.q, a: t.a }));
  const turn = { q, a: null }; ASK.chat.push(turn); askDraw();
  try {
    const { data, error } = await sb.functions.invoke('ops-ask', { body: { org_id: S.org.id, question: q, history } });
    if (error) {
      let msg = error.message;
      try { const b = await error.context.json(); msg = b.error || msg; } catch { }
      turn.a = msg; turn.err = true;
    } else { turn.a = data.answer; const sp = $('#askSpend'); if (sp && data.spent_usd != null) sp.textContent = `US$${(+data.spent_usd).toFixed(2)} of US$${data.cap_usd} used`; }
  } catch (e) { turn.a = 'Ask Hangr couldn\'t answer just now. Try again in a minute.'; turn.err = true; }
  ASK.busy = false; const b = $('#askGo'); if (b) b.disabled = false;
  askDraw(); $('#askQ')?.focus();
}
