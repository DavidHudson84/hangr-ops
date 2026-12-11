// SEO check and sameness check for Hangr Marketing blog posts (migration 0103).
// One file, used twice: the Edge Function mkt-blog imports it, and the Workroom page loads it as a module
// (<script type="module">), which puts the two functions on window. Keep it plain JavaScript, no imports.

const STOP = new Set('a an and are as at be but by can do for from has have how i if in into is it its just more my no not of on or our so than that the their them then there these they this to up us was we what when where which who why will with you your'.split(' '));
const BANNED = ['elevate', 'delve', 'unlock', 'game-changer', 'game changer', 'seamless', 'look no further', "we've got you covered", 'in today\'s fast-paced', 'tapestry', 'testament to', 'navigate the', 'unleash', 'embark', 'realm', 'bustling', 'nestled'];

export const words = s => String(s || '').toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).filter(Boolean);
const plain = md => String(md || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>]/g, '');

// parse the limited markdown the drafts use
export function parseMd(md) {
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  const heads = [], paras = [], links = [];
  let buf = [];
  const flush = () => { if (buf.length) { paras.push(buf.join(' ')); buf = []; } };
  for (const raw of lines) {
    const l = raw.trim();
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); heads.push({ level: h[1].length, text: h[2] }); continue; }
    if (!l) { flush(); continue; }
    if (/^([-*]|\d+\.)\s+/.test(l)) { flush(); paras.push(l.replace(/^([-*]|\d+\.)\s+/, '')); continue; }
    buf.push(l);
  }
  flush();
  for (const m of String(md || '').matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) links.push({ text: m[1], url: m[2] });
  return { heads, paras, links };
}

const syllables = w => { w = w.replace(/[^a-z]/g, ''); if (w.length <= 3) return 1; const m = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy]{1,2}/g); return Math.max(1, m ? m.length : 1); };
const hasKw = (text, kw) => { const t = ' ' + words(text).join(' ') + ' ', k = words(kw).filter(w => !STOP.has(w)); return k.length > 0 && k.every(w => t.includes(' ' + w + ' ') || t.includes(' ' + w.replace(/s$/, '') + ' ') || t.includes(' ' + w + 's ')); };

// post: {title, meta_description, slug, target_keyword, body_md, faq, cta}; ctx: {site, pages: [{url,type}], suburbs: []}
// returns {score, fails, warns, items: [{key, label, level: pass|warn|fail, detail}], stats}
export function blogCheck(post, ctx = {}) {
  const items = [];
  const add = (key, label, level, detail = '') => items.push({ key, label, level, detail });
  const kw = String(post.target_keyword || '').trim();
  const title = String(post.title || '').trim(), meta = String(post.meta_description || '').trim(), slug = String(post.slug || '').trim();
  const { heads, paras, links } = parseMd(post.body_md);
  const bodyWords = words(plain(post.body_md));
  const wc = bodyWords.length;

  // title and description
  add('title_len', 'Title 60 characters or less', !title ? 'fail' : title.length > 60 ? 'fail' : title.length < 30 ? 'warn' : 'pass', `${title.length} characters`);
  add('meta_len', 'Google description 155 characters or less', !meta ? 'fail' : meta.length > 155 ? 'fail' : meta.length < 110 ? 'warn' : 'pass', `${meta.length} characters`);
  add('slug', 'Web address short and clean', !slug ? 'fail' : !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? 'fail' : slug.length > 60 ? 'warn' : 'pass', slug ? `/${slug}/` : 'missing');

  // keyword placement
  if (!kw) add('kw', 'Target keyword set', 'fail', 'missing');
  else {
    add('kw_title', 'Keyword in the title (H1)', hasKw(title, kw) ? 'pass' : 'fail', kw);
    add('kw_first', 'Keyword in the first paragraph', hasKw(paras[0] || '', kw) ? 'pass' : 'fail');
    add('kw_meta', 'Keyword in the Google description', hasKw(meta, kw) ? 'pass' : 'warn');
    add('kw_slug', 'Keyword in the web address', hasKw(slug.replace(/-/g, ' '), kw) ? 'pass' : 'warn');
    add('kw_h2', 'Keyword (or most of it) in a subheading', heads.some(h => h.level === 2 && hasKw(h.text, kw.split(' ').slice(0, 2).join(' '))) ? 'pass' : 'warn');
    // count the keyword's main words in order, ignoring small words ("curtain cleaning in kew" counts for "curtain cleaning kew")
    const kwMain = words(kw).filter(w => !STOP.has(w)), kwn = kwMain.length;
    const t = bodyWords.filter(w => !STOP.has(w)).join(' '), k = kwMain.join(' ');
    let n = 0, i = -1; while (k && (i = t.indexOf(k, i + 1)) >= 0) n++;
    const dens = wc ? (n * kwn * 100) / wc : 0;
    add('kw_density', 'Keyword used naturally (0.4% to 2.5%)', dens > 3 ? 'fail' : dens > 2.5 || dens < 0.4 ? 'warn' : 'pass', `${n} times, ${dens.toFixed(1)}%`);
  }

  // structure
  const h1s = heads.filter(h => h.level === 1).length, h2s = heads.filter(h => h.level === 2).length;
  const firstH = heads[0];
  add('h1', 'No second H1 in the body (the title is the H1)', h1s ? 'fail' : 'pass');
  add('h2', 'At least 3 H2 subheadings', h2s >= 3 ? 'pass' : h2s >= 2 ? 'warn' : 'fail', `${h2s} H2`);
  add('h3', 'H3s sit under an H2', firstH && firstH.level === 3 ? 'fail' : 'pass');
  add('length', 'Length 700 to 1,600 words', wc < 500 ? 'fail' : wc < 700 || wc > 1600 ? 'warn' : 'pass', `${wc} words`);

  // links
  const site = String(ctx.site || '').replace(/\/+$/, '').toLowerCase();
  const host = site.replace(/^https?:\/\//, '').replace(/^www\./, '');
  const isOwn = u => u.startsWith('/') || (host && u.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').startsWith(host));
  const own = links.filter(l => isOwn(l.url)), ext = links.filter(l => !isOwn(l.url));
  const known = new Set((ctx.pages || []).map(p => String(p.url).toLowerCase().replace(/\/+$/, '')));
  const unknown = known.size ? own.filter(l => !known.has((l.url.startsWith('/') ? site + l.url : l.url).toLowerCase().replace(/\/+$/, ''))) : [];
  add('links_in', 'At least 2 links to the brand\'s own pages', own.length >= 2 ? 'pass' : own.length ? 'warn' : 'fail', `${own.length} internal`);
  add('links_known', 'Internal links go to real pages', unknown.length ? 'fail' : 'pass', unknown.map(l => l.url).join(', '));
  const svc = (ctx.pages || []).filter(p => p.type === 'service').map(p => String(p.url).toLowerCase().replace(/\/+$/, ''));
  if (svc.length) add('links_service', 'Links to a service page', own.some(l => svc.includes((l.url.startsWith('/') ? site + l.url : l.url).toLowerCase().replace(/\/+$/, ''))) ? 'pass' : 'warn');
  add('links_out', 'No links to other businesses\' sites', ext.length ? 'warn' : 'pass', ext.map(l => l.url).join(', '));

  // local, FAQ, call to action
  const sub = (ctx.suburbs || []).filter(s => hasKw(post.body_md, s));
  add('local', 'Mentions a suburb it serves or Melbourne', sub.length || /melbourne/i.test(post.body_md) ? 'pass' : 'warn', sub.slice(0, 6).join(', '));
  const faq = Array.isArray(post.faq) ? post.faq.filter(f => f && f.q && f.a) : [];
  add('faq', '3 to 6 questions with answers (FAQ schema)', faq.length >= 3 && faq.length <= 6 ? 'pass' : faq.length ? 'warn' : 'fail', `${faq.length}`);
  add('cta', 'Ends with a call to action', String(post.cta || '').trim() || /(call|book|quote|drop|visit|contact)/i.test(paras[paras.length - 1] || '') ? 'pass' : 'warn');

  // readability
  const sentences = plain(post.body_md).split(/(?<=[.!?])\s+/).map(s => words(s).length).filter(n => n > 0);
  const avgS = sentences.length ? wc / sentences.length : 0;
  const syl = bodyWords.reduce((a, w) => a + syllables(w), 0);
  const flesch = sentences.length && wc ? 206.835 - 1.015 * (wc / sentences.length) - 84.6 * (syl / wc) : 0;
  add('read_sent', 'Sentences 20 words or less on average', avgS > 24 ? 'fail' : avgS > 20 ? 'warn' : 'pass', `${avgS.toFixed(1)} words`);
  add('read_ease', 'Easy to read (reading ease 50+)', flesch < 40 ? 'fail' : flesch < 50 ? 'warn' : 'pass', `${Math.round(flesch)}`);
  const longP = paras.filter(p => words(p).length > 90).length;
  add('read_para', 'Short paragraphs (90 words or less)', longP > 1 ? 'warn' : 'pass', longP ? `${longP} long` : '');

  // house rules
  const all = [title, meta, post.body_md, post.cta, ...faq.map(f => f.q + ' ' + f.a)].join(' ');
  add('no_price', 'No prices (David\'s rule)', /\$\s?\d|\d+\s?(dollars|aud)\b/i.test(all) ? 'fail' : 'pass');
  const bad = BANNED.filter(b => all.toLowerCase().includes(b));
  add('no_ai', 'No AI-sounding words or em dashes', bad.length || /—/.test(all) ? 'fail' : 'pass', [...bad, /—/.test(all) ? 'em dash' : ''].filter(Boolean).join(', '));

  const W = { fail: 0, warn: 0.5, pass: 1 };
  const score = Math.round(100 * items.reduce((a, i) => a + W[i.level], 0) / items.length);
  return { score, fails: items.filter(i => i.level === 'fail').length, warns: items.filter(i => i.level === 'warn').length, items, stats: { words: wc, h2: h2s, internal: own.length, flesch: Math.round(flesch) } };
}

// ---------- sameness ----------
const shingles = (text, n = 5) => {
  const w = words(plain(text)); const s = new Set();
  for (let i = 0; i + n <= w.length; i++) s.add(w.slice(i, i + n).join(' '));
  return s;
};
const titleSet = t => new Set(words(t).filter(w => !STOP.has(w) && w.length > 2).map(w => w.replace(/s$/, '')));
const jacc = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
const contain = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / Math.min(a.size, b.size); };

// limits: a new post is "too close" if it shares 12%+ of its 5-word runs with any other post (any brand, any
// business), or its title's main words match 60%+ of another title from the same brand, or another brand's.
export const SAME_LIMITS = { body: 0.12, title: 0.6 };

// post: {id, brand_id, title, body_md}; others: [{id, brand_id, brand, title, body_md, target_keyword}]
export function sameness(post, others) {
  const sb = shingles(post.body_md), st = titleSet(post.title);
  let body = { score: 0 }, title = { score: 0 };
  for (const o of others) {
    if (o.id && o.id === post.id) continue;
    const b = contain(sb, shingles(o.body_md)), t = jacc(st, titleSet(o.title));
    if (b > body.score) body = { score: b, id: o.id, title: o.title, brand: o.brand };
    if (t > title.score) title = { score: t, id: o.id, title: o.title, brand: o.brand };
  }
  const tooClose = body.score >= SAME_LIMITS.body || title.score >= SAME_LIMITS.title;
  const r = x => ({ ...x, score: Math.round(x.score * 100) / 100 });
  return { too_close: tooClose, body: r(body), title: r(title), compared: others.length };
}

if (typeof window !== 'undefined') Object.assign(window, { blogCheck, blogSameness: sameness, blogParseMd: parseMd });
