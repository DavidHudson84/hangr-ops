/* Hangr Marketing design templates (step 3, 11 Dec 2026).
   One file, used by the Workroom (live preview, print to PDF) and by the hangr-workers renderer (PNG and
   print PDF through Playwright, via design/render.html). Code only: no client data lives here.
   HangrDesign.render(templateKey, brand, fields, {photoUrl}) returns a complete HTML document sized to the
   piece. Print pieces carry 3 mm bleed on every side; sizes inside a piece use cqw units so A4 and A3 share
   one layout. */
(function (root) {
  'use strict';

  /* ---------------- QR code (byte mode, error correction M, versions 1-10, up to ~210 characters) -------------- */
  const QR_M = { // version: [ec codewords per block, [[blocks, data codewords], ...]]
    1: [10, [[1, 16]]], 2: [16, [[1, 28]]], 3: [26, [[1, 44]]], 4: [18, [[2, 32]]], 5: [24, [[2, 43]]],
    6: [16, [[4, 27]]], 7: [18, [[4, 31]]], 8: [22, [[2, 38], [2, 39]]], 9: [22, [[3, 36], [2, 37]]], 10: [26, [[4, 43], [1, 44]]] };
  const QR_ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
  const gfMul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 0xFF; };
  function rsDivisor(degree) {
    const r = new Array(degree).fill(0); r[degree - 1] = 1; let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < r.length; j++) { r[j] = gfMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
      root = gfMul(root, 0x02);
    }
    return r;
  }
  function rsRemainder(data, div) {
    const r = new Array(div.length).fill(0);
    for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gfMul(c, f); }); }
    return r;
  }
  function qrMatrix(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let ver = 0, spec;
    for (let v = 1; v <= 10; v++) {
      const s = QR_M[v], dataCw = s[1].reduce((t, [n, d]) => t + n * d, 0);
      if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= dataCw * 8) { ver = v; spec = s; break; }
    }
    if (!ver) throw new Error('QR text too long (keep links under about 200 characters)');
    const dataCw = spec[1].reduce((t, [n, d]) => t + n * d, 0);
    // bit stream
    const bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, dataCw * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    for (let pad = 0xEC; cw.length < dataCw; pad ^= 0xEC ^ 0x11) cw.push(pad);
    // blocks and error correction, interleaved
    const div = rsDivisor(spec[0]), blocks = []; let k = 0;
    spec[1].forEach(([n, d]) => { for (let i = 0; i < n; i++) { const dat = cw.slice(k, k + d); k += d; blocks.push({ dat, ecc: rsRemainder(dat, div) }); } });
    const all = [], maxD = Math.max(...blocks.map(b => b.dat.length));
    for (let i = 0; i < maxD; i++) blocks.forEach(b => { if (i < b.dat.length) all.push(b.dat[i]); });
    for (let i = 0; i < spec[0]; i++) blocks.forEach(b => all.push(b.ecc[i]));
    // function patterns
    const size = ver * 4 + 17;
    const M = Array.from({ length: size }, () => new Array(size).fill(false));
    const F = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, d) => { M[y][x] = d; F[y][x] = true; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, dist = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, dist !== 2 && dist !== 4); } };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const al = QR_ALIGN[ver], last = al.length - 1;
    al.forEach((ay, i) => al.forEach((ax, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    const formatBits = mask => {
      const data = (0 << 3) | mask; let rem = data;               // level M = 00
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const b = ((data << 10) | rem) ^ 0x5412, g = i => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, g(i));
      set(8, 7, g(6)); set(8, 8, g(7)); set(7, 8, g(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, g(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, g(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, g(i));
      set(8, size - 8, true);
    };
    formatBits(0);
    if (ver >= 7) {
      let rem = ver; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      const b = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) { const d = ((b >>> i) & 1) === 1, a = size - 11 + (i % 3), c = Math.floor(i / 3); set(a, c, d); set(c, a, d); }
    }
    // data, in the two-column zigzag
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
        if (!F[y][x] && i < all.length * 8) { M[y][x] = ((all[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
      }
    }
    const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
      (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];
    const applyMask = m => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!F[y][x] && MASKS[m](x, y)) M[y][x] = !M[y][x]; };
    const penalty = () => {
      let p = 0;
      const lines = [];
      for (let y = 0; y < size; y++) lines.push(M[y]);
      for (let x = 0; x < size; x++) lines.push(M.map(r => r[x]));
      for (const l of lines) {
        let run = 1;
        for (let k2 = 1; k2 <= l.length; k2++) {
          if (k2 < l.length && l[k2] === l[k2 - 1]) run++;
          else { if (run >= 5) p += 3 + run - 5; run = 1; }
        }
        const s = l.map(v => v ? 1 : 0).join('');
        for (const pat of ['10111010000', '00001011101']) { let at = s.indexOf(pat); while (at >= 0) { p += 40; at = s.indexOf(pat, at + 1); } }
      }
      for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) { const c = M[y][x]; if (c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
      const dark = M.reduce((t, r) => t + r.filter(Boolean).length, 0), total = size * size;
      p += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
      return p;
    };
    let best = 0, bestP = Infinity;
    for (let m = 0; m < 8; m++) { applyMask(m); formatBits(m); const p = penalty(); if (p < bestP) { bestP = p; best = m; } applyMask(m); }
    applyMask(best); formatBits(best);
    return M;
  }
  // an SVG of the code with a 4-module quiet zone
  function qrSvg(text, dark = '#000', light = '#fff') {
    const M = qrMatrix(text), n = M.length, q = 4, s = n + q * 2;
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (M[y][x]) d += `M${x + q} ${y + q}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges" style="display:block;width:100%;height:100%"><rect width="${s}" height="${s}" fill="${light}"/><path d="${d}" fill="${dark}"/></svg>`;
  }

  /* ---------------- helpers ---------------- */
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lines = s => esc(s).replace(/\n/g, '<br>');
  const FONTS = ['Barlow', 'Barlow Semi Condensed', 'Poppins', 'Montserrat', 'Inter', 'Lato', 'Open Sans', 'Raleway', 'Playfair Display', 'Fraunces', 'DM Serif Display', 'Oswald', 'Nunito', 'Work Sans'];
  const fontLink = fonts => `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?${[...new Set(fonts)].map(f => 'family=' + encodeURIComponent(f).replace(/%20/g, '+') + ':ital,wght@0,400;0,600;0,700;0,800;1,700').join('&')}&display=block" rel="stylesheet">`;
  function hexRgb(h) { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); if (!m) return [0, 0, 0]; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  const isDark = h => { const [r, g, b] = hexRgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) < 150; };
  function brandVars(b) {
    const c = Object.assign({ primary: '#16202E', accent: '#B0894F', ink: '#16202E', paper: '#FFFFFF' }, b.colours || {});
    return { c, css: `--p:${c.primary};--a:${c.accent};--ink:${c.ink};--paper:${c.paper};--on-a:${isDark(c.accent) ? '#fff' : c.ink};--hf:'${b.font_head || 'Inter'}',sans-serif;--bf:'${b.font_body || 'Inter'}',sans-serif;` };
  }
  // the logo that reads on the given background
  const logoFor = (b, bg) => (isDark(bg) ? (b.logo_inverse || b.logo) : (b.logo || b.logo_inverse)) || '';
  const logoImg = (b, bg, cls = 'logo') => { const src = logoFor(b, bg); return src ? `<img class="${cls}" src="${src}" alt="${esc(b.name)}">` : `<div class="${cls} logotext">${esc(b.name)}</div>`; };
  const contact = (b, f) => [f.contact || '', b.website ? b.website.replace(/^https?:\/\//, '').replace(/\/$/, '') : '', b.phone || ''].filter(Boolean);

  const BASE_CSS = `*{box-sizing:border-box;margin:0;padding:0}html,body{background:#fff}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{position:relative;overflow:hidden;container-type:size;font-family:var(--bf);color:var(--ink);background:var(--paper)}
.hf{font-family:var(--hf)}.logo{display:block;object-fit:contain;object-position:left center}.logotext{font-family:var(--hf);font-weight:800}
.ph{position:absolute;inset:0;background-size:cover;background-position:center}`;

  function doc(tpl, b, inner, css, extraFonts = []) {
    const v = brandVars(b), print = tpl.unit === 'mm', bleed = print ? 3 : 0;
    const W = tpl.w + bleed * 2, H = tpl.h + bleed * 2, u = print ? 'mm' : 'px';
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(tpl.name)}</title>${fontLink([b.font_head || 'Inter', b.font_body || 'Inter', ...extraFonts])}
<style>@page{size:${W}${u} ${H}${u};margin:0}${BASE_CSS}
:root{${v.css}--bleed:${bleed}${u}}
.page{width:${W}${u};height:${H}${u}}
.safe{position:absolute;inset:calc(var(--bleed) + ${print ? '6mm' : '0px'})}
${css}</style></head><body><div class="page" data-w="${W}" data-h="${H}" data-unit="${u}">${inner}</div></body></html>`;
  }

  /* ---------------- templates ---------------- */
  const POST_FIELDS = [
    ['style', 'Look', 'select', ['colour', 'photo', 'light']],
    ['eyebrow', 'Small line on top', 'text', 'This week only'],
    ['headline', 'Headline', 'text', 'Doonas cleaned, ready for winter'],
    ['offer', 'Offer (big)', 'text', '20% off'],
    ['body', 'Words', 'textarea', 'Bring in your doona or blanket before 30 June.'],
    ['fineprint', 'Fine print', 'text', 'At all stores. Not with any other offer.'],
    ['cta', 'Bottom line', 'text', ''],
    ['photo', 'Photo', 'photo', '']];
  function post(tpl) {
    return function (b, f, o) {
      const v = brandVars(b), style = f.style || 'colour', photo = o.photoUrl && style === 'photo';
      const bg = style === 'light' ? v.c.paper : v.c.primary, fg = isDark(bg) ? '#fff' : v.c.ink;
      const tall = tpl.h > tpl.w;
      const css = `
.wrap{position:absolute;inset:0;background:${bg};color:${fg};display:flex;flex-direction:column}
.top{position:relative;flex:${photo ? (tall ? '0 0 52%' : '0 0 46%') : '0 0 0'}}
.text{flex:1;display:flex;flex-direction:column;padding:6.5cqw 7cqw 6cqw;position:relative}
.eyebrow{font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:2.6cqw;color:${style === 'light' ? 'var(--p)' : 'var(--a)'};margin-bottom:2.2cqw}
.headline{font-family:var(--hf);font-weight:800;font-size:${photo ? '6.6cqw' : '8.4cqw'};line-height:1.02;letter-spacing:-.01em}
.offer{display:inline-block;margin-top:3.6cqw;font-family:var(--hf);font-weight:800;font-size:${photo ? '8cqw' : '11cqw'};line-height:1;padding:2.2cqw 3.6cqw;border-radius:2cqw;background:var(--a);color:var(--on-a);align-self:flex-start}
.body{margin-top:3.4cqw;font-size:3.5cqw;line-height:1.35;max-width:88%;opacity:.95}
.foot{margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:4cqw;padding-top:4cqw}
.foot .logo{height:${tall ? '8.5cqw' : '7.8cqw'};max-width:46cqw}
.fine{font-size:2.2cqw;opacity:.8;text-align:right;line-height:1.3;max-width:48%}
.cta{font-weight:700;font-size:2.9cqw;margin-top:3cqw}
.stripe{position:absolute;left:0;right:0;top:0;height:1.4cqw;background:var(--a)}`;
      const inner = `<div class="wrap">${photo ? `<div class="top"><div class="ph" style="background-image:url('${o.photoUrl}')"></div></div>` : `<div class="stripe"></div>`}
        <div class="text">${f.eyebrow ? `<div class="eyebrow">${esc(f.eyebrow)}</div>` : ''}<div class="headline">${lines(f.headline)}</div>
          ${f.offer ? `<div class="offer">${esc(f.offer)}</div>` : ''}${f.body ? `<div class="body">${lines(f.body)}</div>` : ''}
          ${f.cta ? `<div class="cta">${esc(f.cta)}</div>` : ''}
          <div class="foot">${logoImg(b, bg)}<div class="fine">${lines(f.fineprint)}</div></div></div></div>`;
      return doc(tpl, b, inner, css);
    };
  }

  const TEMPLATES = {
    'post-square': { name: 'Social post, square (1080 × 1080)', kind: 'post', w: 1080, h: 1080, unit: 'px', fields: POST_FIELDS },
    'post-portrait': { name: 'Social post, portrait (1080 × 1350)', kind: 'post', w: 1080, h: 1350, unit: 'px', fields: POST_FIELDS },
    'poster-a4': { name: 'Offer poster, A4', kind: 'signage', w: 210, h: 297, unit: 'mm', fields: [
      ['eyebrow', 'Small line on top', 'text', 'Winter special'], ['headline', 'Headline', 'textarea', 'Doonas and blankets cleaned'],
      ['offer', 'Offer (big)', 'text', '20% off'], ['body', 'Words', 'textarea', 'Fresh, clean bedding for winter. Drop it in, we do the rest.'],
      ['dates', 'Dates', 'text', '1 to 30 June'], ['fineprint', 'Fine print', 'text', 'Not with any other offer.'],
      ['qr', 'QR code link (optional)', 'text', ''], ['qrcaption', 'Under the QR code', 'text', 'Scan to book a pickup'], ['photo', 'Photo (optional)', 'photo', '']] },
    'poster-a3': null, // filled below: same layout at A3
    'counter-card-a6': { name: 'Counter card, A6', kind: 'signage', w: 105, h: 148, unit: 'mm', fields: [
      ['headline', 'Headline', 'textarea', 'Get our offers by email'], ['body', 'Words', 'textarea', 'Scan, pop in your email, and we’ll send the good deals. No spam, unsubscribe any time.'],
      ['qr', 'QR code link', 'text', ''], ['qrcaption', 'Under the QR code', 'text', 'Scan with your phone camera']] },
    'review-card-a6': { name: 'Google review card, A6', kind: 'signage', w: 105, h: 148, unit: 'mm', fields: [
      ['headline', 'Headline', 'textarea', 'Happy with your cleaning?'], ['body', 'Words', 'textarea', 'Tell other locals. A quick Google review takes 30 seconds and means a lot to us.'],
      ['qr', 'Review link (blank = the brand’s Google review link)', 'text', ''], ['qrcaption', 'Under the QR code', 'text', 'Scan to leave a review']] },
    'price-board-a4': { name: 'Price board, A4', kind: 'signage', w: 210, h: 297, unit: 'mm', fields: [
      ['headline', 'Heading', 'text', 'Our prices'], ['subtitle', 'Under the heading', 'text', 'Dry cleaning, laundry and repairs'],
      ['prices', 'Prices: one per line as  Item | $price.  A line ending in a colon starts a new section.', 'textarea',
        'Dry cleaning:\nSuit (2 piece) | $32.00\nJacket | $18.50\nTrousers | $14.50\nDress | from $24.00\nShirts:\nBusiness shirt, laundered | $6.50\nRepairs:\nHem trousers | $22.00\nZip replacement | from $28.00'],
      ['footer', 'Note at the bottom', 'text', 'Prices include GST. Special items quoted at the counter.']] },
  };
  TEMPLATES['poster-a3'] = Object.assign({}, TEMPLATES['poster-a4'], { name: 'Offer poster, A3', w: 297, h: 420 });

  TEMPLATES['post-square'].render = post(TEMPLATES['post-square']);
  TEMPLATES['post-portrait'].render = post(TEMPLATES['post-portrait']);

  function poster(tpl) {
    return function (b, f, o) {
      const v = brandVars(b), qr = f.qr ? qrSvg(f.qr, v.c.ink, '#fff') : '';
      const stores = (b.stores || []).map(s => s.name).filter(Boolean), ct = contact(b, f);
      const css = `
.band{position:absolute;left:0;right:0;top:0;height:calc(var(--bleed) + 20cqw);background:var(--p)}
.band .logo{position:absolute;left:calc(var(--bleed) + 8cqw);bottom:5cqw;height:9cqw;max-width:60cqw}
.band .acc{position:absolute;left:0;right:0;bottom:0;height:1.4cqw;background:var(--a)}
.main{position:absolute;left:calc(var(--bleed) + 8cqw);right:calc(var(--bleed) + 8cqw);top:calc(var(--bleed) + 27cqw);bottom:calc(var(--bleed) + 25cqw);display:flex;flex-direction:column}
.eyebrow{font-weight:700;letter-spacing:.16em;text-transform:uppercase;font-size:3cqw;color:var(--p);margin-bottom:2.6cqw}
.headline{font-family:var(--hf);font-weight:800;font-size:10.5cqw;line-height:1;letter-spacing:-.015em;color:var(--ink)}
.offer{margin-top:5cqw;align-self:flex-start;font-family:var(--hf);font-weight:800;font-size:16cqw;line-height:.95;color:var(--on-a);background:var(--a);padding:3cqw 5cqw 3.4cqw;border-radius:2.4cqw}
.body{margin-top:5cqw;font-size:4.2cqw;line-height:1.35;max-width:92%}
.dates{margin-top:4cqw;font-weight:700;font-size:4.2cqw;color:var(--p)}
.photo{position:relative;margin-top:5cqw;flex:1;min-height:0;border-radius:2.4cqw;overflow:hidden}
.bottom{position:absolute;left:0;right:0;bottom:0;height:calc(var(--bleed) + 21cqw);background:var(--p);color:#fff}
.bottom .in{position:absolute;left:calc(var(--bleed) + 8cqw);right:calc(var(--bleed) + 8cqw);top:3cqw;bottom:calc(var(--bleed) + 3cqw);display:flex;gap:4cqw;align-items:center}
.bottom .txt{flex:1;font-size:2.7cqw;line-height:1.45}
.bottom .stores{font-weight:700;font-size:2.9cqw}
.fine{font-size:2.3cqw;opacity:.82;margin-top:1cqw}
.qr{position:absolute;right:calc(var(--bleed) + 8cqw);bottom:calc(var(--bleed) + 25cqw);width:21cqw;text-align:center}
.qr .box{width:21cqw;height:21cqw;border-radius:1.4cqw;overflow:hidden;border:.4cqw solid var(--ink)}
.qr .cap{font-size:2.4cqw;font-weight:600;margin-top:1.2cqw;line-height:1.2}`;
      const inner = `<div class="band">${logoImg(b, v.c.primary)}<div class="acc"></div></div>
        <div class="main">${f.eyebrow ? `<div class="eyebrow">${esc(f.eyebrow)}</div>` : ''}<div class="headline">${lines(f.headline)}</div>
          ${f.offer ? `<div class="offer">${esc(f.offer)}</div>` : ''}${f.body ? `<div class="body" style="${qr ? 'max-width:66%' : ''}">${lines(f.body)}</div>` : ''}
          ${f.dates ? `<div class="dates">${esc(f.dates)}</div>` : ''}
          ${o.photoUrl ? `<div class="photo"><div class="ph" style="background-image:url('${o.photoUrl}')"></div></div>` : ''}</div>
        ${qr ? `<div class="qr"><div class="box">${qr}</div><div class="cap">${esc(f.qrcaption)}</div></div>` : ''}
        <div class="bottom"><div class="in"><div class="txt">${stores.length ? `<div class="stores">${stores.map(esc).join(' · ')}</div>` : ''}
          <div>${ct.map(esc).join(' · ')}</div>${f.fineprint ? `<div class="fine">${esc(f.fineprint)}</div>` : ''}</div></div></div>`;
      return doc(tpl, b, inner, css);
    };
  }
  TEMPLATES['poster-a4'].render = poster(TEMPLATES['poster-a4']);
  TEMPLATES['poster-a3'].render = poster(TEMPLATES['poster-a3']);

  function card(tpl, review) {
    return function (b, f) {
      const v = brandVars(b), link = f.qr || (review ? b.review_url : '') || '';
      const qr = link ? qrSvg(link, v.c.ink, '#fff') : '';
      const css = `
.top{position:absolute;left:0;right:0;top:0;height:calc(var(--bleed) + 21cqw);background:var(--p)}
.top .logo{position:absolute;left:calc(var(--bleed) + 9cqw);right:calc(var(--bleed) + 9cqw);bottom:5cqw;height:11cqw;object-position:center}
.top .logotext{position:absolute;left:0;right:0;bottom:6cqw;text-align:center;color:#fff;font-size:8cqw}
.acc{position:absolute;left:0;right:0;top:calc(var(--bleed) + 21cqw);height:1.6cqw;background:var(--a)}
.main{position:absolute;left:calc(var(--bleed) + 9cqw);right:calc(var(--bleed) + 9cqw);top:calc(var(--bleed) + 28cqw);bottom:calc(var(--bleed) + 7cqw);display:flex;flex-direction:column;align-items:center;text-align:center}
.stars{font-size:7cqw;letter-spacing:.08em;color:var(--a);line-height:1;margin-bottom:2.4cqw}
.headline{font-family:var(--hf);font-weight:800;font-size:8.2cqw;line-height:1.05;color:var(--ink)}
.body{margin-top:3cqw;font-size:4.1cqw;line-height:1.35}
.qr{margin-top:auto;width:38cqw}
.qr .box{width:38cqw;height:38cqw;border-radius:2cqw;overflow:hidden;border:.6cqw solid var(--ink)}
.qr .cap{margin-top:2cqw;font-weight:700;font-size:4cqw;color:var(--p)}
.missing{margin-top:auto;font-size:4cqw;color:#b4402e;border:.5cqw dashed #b4402e;padding:4cqw;border-radius:2cqw}`;
      const inner = `<div class="top">${logoImg(b, v.c.primary)}</div><div class="acc"></div>
        <div class="main">${review ? '<div class="stars">★★★★★</div>' : ''}<div class="headline">${lines(f.headline)}</div>
          ${f.body ? `<div class="body">${lines(f.body)}</div>` : ''}
          ${qr ? `<div class="qr"><div class="box">${qr}</div><div class="cap">${esc(f.qrcaption)}</div></div>` : `<div class="missing">${review ? 'Add the Google review link to the brand kit' : 'Add the QR code link'}</div>`}</div>`;
      return doc(tpl, b, inner, css);
    };
  }
  TEMPLATES['counter-card-a6'].render = card(TEMPLATES['counter-card-a6'], false);
  TEMPLATES['review-card-a6'].render = card(TEMPLATES['review-card-a6'], true);

  TEMPLATES['price-board-a4'].render = function (b, f) {
    const tpl = TEMPLATES['price-board-a4'], v = brandVars(b);
    const secs = []; let cur = null;
    String(f.prices || '').split('\n').map(s => s.trim()).filter(Boolean).forEach(l => {
      if (/:$/.test(l) && !l.includes('|')) { cur = { title: l.slice(0, -1), rows: [] }; secs.push(cur); return; }
      const [item, price] = l.includes('|') ? l.split('|').map(s => s.trim()) : [l, ''];
      if (!cur) { cur = { title: '', rows: [] }; secs.push(cur); }
      cur.rows.push([item, price]);
    });
    const rows = secs.reduce((t, s) => t + s.rows.length + (s.title ? 1.6 : 0), 0), two = rows > 22;
    const fs = two ? 3.2 : 4.2;
    const css = `
.band{position:absolute;left:0;right:0;top:0;height:calc(var(--bleed) + 30cqw);background:var(--p);color:#fff}
.band .logo{position:absolute;left:calc(var(--bleed) + 8cqw);top:calc(var(--bleed) + 6cqw);height:8cqw;max-width:56cqw}
.band h1{position:absolute;left:calc(var(--bleed) + 8cqw);bottom:4.6cqw;font-family:var(--hf);font-weight:800;font-size:8.6cqw;line-height:1}
.band .sub{position:absolute;right:calc(var(--bleed) + 8cqw);bottom:5.4cqw;font-size:3cqw;opacity:.85;text-align:right;max-width:40%}
.band .acc{position:absolute;left:0;right:0;bottom:0;height:1.4cqw;background:var(--a)}
.list{position:absolute;left:calc(var(--bleed) + 8cqw);right:calc(var(--bleed) + 8cqw);top:calc(var(--bleed) + 36cqw);bottom:calc(var(--bleed) + 14cqw);column-count:${two ? 2 : 1};column-gap:7cqw;column-fill:auto;font-size:${fs.toFixed(2)}cqw}
.sec{break-inside:avoid;margin-bottom:1.2em}
.sec h2{font-family:var(--hf);font-weight:800;font-size:1.25em;color:var(--p);border-bottom:.35cqw solid var(--a);padding-bottom:.2em;margin-bottom:.4em}
.row{display:flex;align-items:baseline;gap:.5em;padding:.28em 0;break-inside:avoid}
.row .it{flex:0 1 auto}.row .dots{flex:1;border-bottom:.3cqw dotted #b9b2a3;transform:translateY(-.25em)}.row .pr{font-weight:700;white-space:nowrap}
.foot{position:absolute;left:calc(var(--bleed) + 8cqw);right:calc(var(--bleed) + 8cqw);bottom:calc(var(--bleed) + 6cqw);font-size:2.6cqw;color:#55524b;display:flex;justify-content:space-between;gap:4cqw}.foot span:last-child{text-align:right}`;
    const inner = `<div class="band">${logoImg(b, v.c.primary)}<h1>${esc(f.headline)}</h1>${f.subtitle ? `<div class="sub">${esc(f.subtitle)}</div>` : ''}<div class="acc"></div></div>
      <div class="list">${secs.map(s => `<div class="sec">${s.title ? `<h2>${esc(s.title)}</h2>` : ''}${s.rows.map(([i, p]) => `<div class="row"><span class="it">${esc(i)}</span><span class="dots"></span><span class="pr">${esc(p)}</span></div>`).join('')}</div>`).join('')}</div>
      <div class="foot"><span>${esc(f.footer)}</span><span>${contact(b, f).map(esc).join(' · ')}</span></div>
      <script>(function fit(){var l=document.querySelector('.list'),f=${fs.toFixed(2)},n=0;function go(){while((l.scrollWidth>l.clientWidth+1||l.scrollHeight>l.clientHeight+1)&&f>1.2&&n++<80){f*=0.95;l.style.fontSize=f+'cqw';}}go();if(document.fonts)document.fonts.ready.then(function(){n=0;go();});})();</script>`;
    return doc(tpl, b, inner, css);
  };

  /* ---------------- brand kit page (A4, printable) ---------------- */
  function brandKit(b) {
    const v = brandVars(b), sw = [['Main colour', v.c.primary], ['Accent', v.c.accent], ['Text', v.c.ink], ['Background', v.c.paper]];
    const tpl = { name: `${b.name} brand kit`, w: 210, h: 297, unit: 'mm' };
    const css = `.page{padding:calc(var(--bleed) + 12mm) calc(var(--bleed) + 14mm)}
h1{font-family:var(--hf);font-weight:800;font-size:9cqw;line-height:1;color:var(--ink)}
.tag{font-size:3.4cqw;color:#55524b;margin-top:1.4cqw}
h2{font-family:var(--hf);font-weight:700;font-size:3.6cqw;margin:6cqw 0 2cqw;color:var(--p);border-bottom:.3cqw solid var(--a);padding-bottom:.8cqw}
.logos{display:flex;gap:3cqw}.logos div{flex:1;height:22cqw;border-radius:1.6cqw;display:flex;align-items:center;justify-content:center;padding:3cqw;border:.25cqw solid #e3dccd}
.logos img{max-width:100%;max-height:100%}
.sw{display:flex;gap:2.4cqw}.sw div{flex:1}.chip{height:14cqw;border-radius:1.4cqw;border:.25cqw solid #e3dccd}.sw b{display:block;font-size:2.6cqw;margin-top:1cqw}.sw span{font-size:2.6cqw;color:#55524b;font-family:monospace}
.type .h{font-family:var(--hf);font-weight:800;font-size:7cqw;line-height:1.1}.type .b{font-size:3.2cqw;line-height:1.5;margin-top:1.6cqw}
.type .n{font-size:2.4cqw;color:#55524b;margin-top:.6cqw}
p{font-size:3cqw;line-height:1.5;white-space:pre-wrap}
.kv{font-size:2.9cqw;line-height:1.7}.kv b{display:inline-block;min-width:24cqw}`;
    const inner = `<h1>${esc(b.name)}</h1>${b.tagline ? `<div class="tag">${esc(b.tagline)}</div>` : ''}
      <h2>Logos</h2><div class="logos"><div style="background:#fff">${b.logo ? `<img src="${b.logo}">` : 'No logo yet'}</div><div style="background:${v.c.primary}">${b.logo_inverse ? `<img src="${b.logo_inverse}">` : '<span style="color:#fff">No dark-background logo yet</span>'}</div></div>
      <h2>Colours</h2><div class="sw">${sw.map(([n, c]) => `<div><div class="chip" style="background:${c}"></div><b>${n}</b><span>${esc(c.toUpperCase())}</span></div>`).join('')}</div>
      <h2>Type</h2><div class="type"><div class="h">Fresh, pressed and ready</div><div class="n">Headings: ${esc(b.font_head)}</div>
        <div class="b">Body text sits in ${esc(b.font_body)}. Short sentences, plain words, one idea at a time.</div><div class="n">Body: ${esc(b.font_body)}</div></div>
      ${b.tone ? `<h2>How we sound</h2><p>${esc(b.tone)}</p>` : ''}
      ${b.photo_rules ? `<h2>Photos</h2><p>${esc(b.photo_rules)}</p>` : ''}
      <h2>Details</h2><div class="kv">${[['Website', b.website], ['Phone', b.phone], ['Email', b.email], ['Google reviews', b.review_url ? 'link set' : ''],
        ['Stores', (b.stores || []).map(s => s.name).join(', ')]].filter(x => x[1]).map(([k, x]) => `<div><b>${k}</b>${esc(x)}</div>`).join('')}</div>`;
    return doc(tpl, b, inner, css);
  }

  function render(key, brand, fields, opts) {
    const t = TEMPLATES[key]; if (!t) throw new Error('Unknown template ' + key);
    const f = {}; t.fields.forEach(([k, , , def]) => { f[k] = fields && fields[k] != null ? fields[k] : (Array.isArray(def) ? def[0] : def); });
    return t.render(brand || {}, f, opts || {});
  }
  const defaults = key => Object.fromEntries(TEMPLATES[key].fields.map(([k, , , d]) => [k, Array.isArray(d) ? d[0] : d]));
  // size in CSS pixels (96 per inch) including bleed, for previews and screenshots
  const pixelSize = key => { const t = TEMPLATES[key]; if (t.unit === 'px') return { w: t.w, h: t.h };
    const k = 96 / 25.4; return { w: Math.round((t.w + 6) * k), h: Math.round((t.h + 6) * k) }; };

  root.HangrDesign = { TEMPLATES, FONTS, render, brandKit, defaults, pixelSize, qrSvg, qrMatrix, _rs: { rsDivisor, rsRemainder } };
  if (typeof module !== 'undefined') module.exports = root.HangrDesign;
})(typeof window !== 'undefined' ? window : globalThis);
