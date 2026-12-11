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

  /* ---------------- infographics (Workroom > Infographics, infographic.js, function mkt-infographic) ----------------
     One content model, six layouts, four sizes. Content: {layout, title, subtitle, intro, items[{icon,title,text,when,symbol}],
     dos[], donts[], do_title, dont_title, footer, cta, photo, photo2, before_label, after_label}. The words are fitted to
     the space: the body starts large and shrinks until it fits, so one infographic renders at every size. */
  const ICONS = {
    hanger: '<path d="M12 6a2 2 0 1 1 2 2c-1 .4-2 1-2 2v1"/><path d="M12 11 3 17.5c-.7.5-.3 1.5.5 1.5h17c.8 0 1.2-1 .5-1.5L12 11z"/>',
    shirt: '<path d="M8 3 4 5 2 9l3 1.5V21h14V10.5L22 9l-2-4-4-2c0 1.7-1.8 3-4 3S8 4.7 8 3z"/>',
    dress: '<path d="M9 2v4l-2.5 6L3 22h18l-3.5-10L15 6V2"/><path d="M9 6h6"/>',
    suit: '<path d="M8 3 4 6v15h16V6l-4-3"/><path d="m8 3 4 6 4-6"/><path d="M12 9v12M8.5 14h1.5"/>',
    curtain: '<path d="M2 3h20"/><path d="M4 3v18h4c-1.5-5-1.5-11 0-18"/><path d="M20 3v18h-4c1.5-5 1.5-11 0-18"/>',
    blind: '<path d="M3 3h18"/><path d="M5 3v14h14V3"/><path d="M5 7h14M5 11h14M5 15h14"/><path d="M12 17v3"/><circle cx="12" cy="21" r=".6"/>',
    bed: '<path d="M3 19V7"/><path d="M3 14h18v5"/><path d="M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.6"/>',
    pillow: '<path d="M5 7c2-1.2 12-1.2 14 0 1.2 3.3 1.2 6.7 0 10-2 1.2-12 1.2-14 0-1.2-3.3-1.2-6.7 0-10z"/>',
    rug: '<rect x="5" y="5" width="14" height="14" rx="1"/><rect x="8.5" y="8.5" width="7" height="7"/><path d="M7 3v2M10 3v2M14 3v2M17 3v2M7 19v2M10 19v2M14 19v2M17 19v2"/>',
    couch: '<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/><path d="M3 18v-5a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5z"/><path d="M5 18v2M19 18v2"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    stain: '<path d="M8 5c2-1.5 4 0 5.5-.5S17 4 18 6s-.5 3.5.5 5.5-.5 4.5-2.5 5-2.5 2.5-5 2-4.5.5-5.5-2 .5-3.5-.5-5.5S6 6.5 8 5z"/><circle cx="19.5" cy="19.5" r="1"/>',
    sponge: '<path d="M3 9l3-4h15l-3 4"/><path d="M3 9h15v10H3z"/><path d="M18 19l3-4V5"/>',
    bottle: '<path d="M10 2h4v4l2 3v12a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9l2-3z"/><path d="M8 13h8"/>',
    thermometer: '<path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z"/><path d="M12 9v8"/>',
    washer: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M4 6h16M7.5 4h1"/><circle cx="12" cy="14" r="4.5"/>',
    iron: '<path d="M3 18 6 11c.7-1.6 2-2.5 3.8-2.5H21V18z"/><path d="M10 8.5V6h8"/><path d="M7 15h.01M11 15h.01M15 15h.01"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    wind: '<path d="M3 8h11a3 3 0 1 0-3-3"/><path d="M3 12h16a3 3 0 1 1-3 3"/><path d="M3 16h8"/>',
    snow: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7"/>',
    leaf: '<path d="M5 19C5 10 10 5 20 5c0 10-5 15-14 15"/><path d="m5 19 8-8"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    truck: '<path d="M2 6h11v10H2zM13 9h4l4 4v3h-8"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    home: '<path d="M3 11 12 3l9 8"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
    phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    cross: '<path d="M6 6l12 12M18 6 6 18"/>',
    warning: '<path d="M12 3 2 20h20z"/><path d="M12 9v5M12 17v.5"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/>',
    ruler: '<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/>',
    needle: '<path d="M19 3 5 17l-1 4 4-1L22 6z"/><path d="m16 6 2 2"/>',
    magnifier: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V10M14 10V5.5a1.5 1.5 0 0 1 3 0V14c0 4-3 7-7 7-3 0-4.5-1.5-6.5-4.5l-1-1.7a1.5 1.5 0 0 1 2.5-1.6L8 15"/>',
    box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="m3 7 9 4 9-4M12 11v10"/>',
    tag: '<path d="M3 3h8l10 10-8 8L3 11z"/><circle cx="7.5" cy="7.5" r="1"/>',
    heart: '<path d="M12 20s-8-4.5-8-10a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.5-8 10-8 10z"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    dust: '<path d="M5 8h.01M9 5h.01M14 7h.01M19 5h.01M7 13h.01M12 12h.01M17 12h.01M5 18h.01M10 17h.01M15 18h.01M19 17h.01" stroke-width="3"/>',
    people: '<circle cx="9" cy="7" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6"/><path d="M17 3.5a4 4 0 0 1 0 7.5M22 21c0-3-1.5-5-4-5.7"/>',
    star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
    fire: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-6 1 1 2 2 3 2 0-2-1-4 0-6z"/>',
    wave: '<path d="M2 9c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2M2 15c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2"/>',
    window: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M12 3v18M4 12h16"/>',
    shoe: '<path d="M3 17V8h5l2 3 5 1.5c3 .8 6 1.8 6 4.5v1z"/><path d="M3 20h18"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3M14.5 8.5l2 2"/>',
    tick: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'
  };
  const ICON_KEYS = Object.keys(ICONS);
  const icon = (k, cls = 'ic') => ICONS[k] ? `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>` : '';

  // Care symbols (ISO 3758). The meaning is fixed here, never written by Claude.
  const CS = {
    tub: '<path d="M4 13 8.5 32h23L36 13"/><path d="M4 13c2.5-2.5 4.5 2.5 8 0s5.5 2.5 8 0 5.5 2.5 8 0 4.5 2.5 8 0"/>',
    txt: t => `<text x="20" y="28.5" text-anchor="middle" font-size="10" font-family="Arial,Helvetica,sans-serif" font-weight="700" fill="currentColor" stroke="none">${t}</text>`,
    bar: '<path d="M8 37h24"/>', x: '<path d="M5 5l30 30M35 5 5 35"/>',
    tri: '<path d="M20 5 36 34H4z"/>', sq: '<rect x="5" y="5" width="30" height="30" rx="1"/>',
    iron: '<path d="M4 31 8 21c1-2.6 2.8-4 5.6-4H35v14z"/><path d="M15 17v-4h13"/>',
    ring: '<circle cx="20" cy="20" r="14"/>',
    dot: (x, y) => `<circle cx="${x}" cy="${y}" r="1.9" fill="currentColor" stroke="none"/>`
  };
  const CARE = {
    'wash-30': ['Machine wash, cool (30 °C max)', CS.tub + CS.txt('30')],
    'wash-40': ['Machine wash, warm (40 °C max)', CS.tub + CS.txt('40')],
    'wash-60': ['Machine wash, hot (60 °C max)', CS.tub + CS.txt('60')],
    'wash-gentle-30': ['Gentle machine wash, 30 °C max', CS.tub + CS.txt('30') + CS.bar],
    'wash-hand': ['Hand wash only', CS.tub + '<path d="M15 29v-5.5c0-1.4 2.2-1.4 2.2 0V22c0-1.4 2.2-1.4 2.2 0v.6c0-1.4 2.2-1.4 2.2 0v1c0-1.3 2.2-1.3 2.2 0V27c0 1.6-1.3 2.5-2.8 2.5z"/>'],
    'wash-no': ['Do not wash', CS.tub + CS.x],
    'bleach-any': ['Any bleach allowed', CS.tri],
    'bleach-oxygen': ['Oxygen (non-chlorine) bleach only', CS.tri + '<path d="M15 31l7-13M20 31l7-13"/>'],
    'bleach-no': ['Do not bleach', CS.tri + CS.x],
    'tumble-low': ['Tumble dry, low heat', CS.sq + '<circle cx="20" cy="20" r="11"/>' + CS.dot(20, 20)],
    'tumble-normal': ['Tumble dry, normal heat', CS.sq + '<circle cx="20" cy="20" r="11"/>' + CS.dot(16, 20) + CS.dot(24, 20)],
    'tumble-no': ['Do not tumble dry', CS.sq + '<circle cx="20" cy="20" r="11"/>' + CS.x],
    'line-dry': ['Line dry', CS.sq + '<path d="M20 10v20"/>'],
    'drip-dry': ['Drip dry', CS.sq + '<path d="M14 10v20M20 10v20M26 10v20"/>'],
    'dry-flat': ['Dry flat', CS.sq + '<path d="M11 20h18"/>'],
    'dry-shade': ['Dry in the shade', CS.sq + '<path d="M5 13 13 5M5 19 19 5"/>'],
    'iron-low': ['Iron, low heat (110 °C max)', CS.iron + CS.dot(22, 25)],
    'iron-med': ['Iron, medium heat (150 °C max)', CS.iron + CS.dot(19, 25) + CS.dot(25, 25)],
    'iron-high': ['Iron, high heat (200 °C max)', CS.iron + CS.dot(16, 25) + CS.dot(22, 25) + CS.dot(28, 25)],
    'iron-no': ['Do not iron', CS.iron + CS.x],
    'dryclean-p': ['Professional dry clean (P)', CS.ring + CS.txt('P').replace('y="28.5"', 'y="24.5"').replace('font-size="10"', 'font-size="13"')],
    'dryclean-f': ['Professional dry clean, hydrocarbon only (F)', CS.ring + CS.txt('F').replace('y="28.5"', 'y="24.5"').replace('font-size="10"', 'font-size="13"')],
    'dryclean-w': ['Professional wet clean (W)', CS.ring + CS.txt('W').replace('y="28.5"', 'y="24.5"').replace('font-size="10"', 'font-size="13"')],
    'dryclean-no': ['Do not dry clean', CS.ring + CS.x]
  };
  const careSvg = (k, cls = 'cs') => CARE[k] ? `<svg class="${cls}" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CARE[k][1]}</svg>` : '';

  const INFO_LAYOUTS = {
    steps: 'How it works, in steps', tips: 'Tips (cards)', dos_donts: 'Do and don’t', schedule: 'How often (item and when)',
    care_symbols: 'Care symbols guide', before_after: 'Before and after (two photos)' };
  const INFO_FIELDS = [
    ['layout', 'Layout', 'select', Object.keys(INFO_LAYOUTS)], ['title', 'Title', 'text', 'How our curtain cleaning works'],
    ['subtitle', 'Under the title', 'text', ''], ['intro', 'Intro', 'textarea', ''], ['items', 'Items', 'json', []],
    ['dos', 'Do', 'json', []], ['donts', 'Don’t', 'json', []], ['do_title', 'Do heading', 'text', 'Do'], ['dont_title', 'Don’t heading', 'text', 'Don’t'],
    ['footer', 'Note at the bottom', 'text', ''], ['cta', 'Call to action', 'text', ''],
    ['photo', 'Before photo', 'photo', ''], ['photo2', 'After photo', 'photo', ''], ['photo2_url', '', 'hidden', ''],
    ['before_label', 'Before label', 'text', 'Before'], ['after_label', 'After label', 'text', 'After']];

  function infographic(tpl) {
    return function (b, f, o) {
      const v = brandVars(b), sq = tpl.w === tpl.h, items = Array.isArray(f.items) ? f.items.filter(i => i && (i.title || i.text || i.symbol)) : [];
      const L = INFO_LAYOUTS[f.layout] ? f.layout : 'steps', start = tpl.start;
      const tLen = String(f.title || '').length, tfs = (sq ? 6.4 : 7.2) * (tLen > 52 ? 0.72 : tLen > 34 ? 0.84 : 1);
      const two = L === 'steps' ? sq && items.length > 4 : L === 'tips' ? items.length > 3 || sq : false;
      const p2 = o.photo2Url || f.photo2_url || '';
      let body = '';
      if (L === 'steps') body = `<div class="steps" style="grid-template-columns:${two ? '1fr 1fr' : '1fr'}">${items.map((i, n) => `<div class="step"><div class="num">${n + 1}</div>
        <div class="stx"><b>${icon(i.icon)}<span>${esc(i.title)}</span></b>${i.text ? `<p>${lines(i.text)}</p>` : ''}</div></div>`).join('')}</div>`;
      else if (L === 'tips') body = `<div class="tips${two ? ' two' : ''}" style="grid-template-columns:${two ? '1fr 1fr' : '1fr'}">${items.map(i => `<div class="tip">${icon(i.icon)}<b>${esc(i.title)}</b>${i.text ? `<p>${lines(i.text)}</p>` : ''}</div>`).join('')}</div>`;
      else if (L === 'schedule') body = `<div class="sched">${items.map(i => `<div class="srow"><span class="sic">${icon(i.icon)}</span><div class="stt"><b>${esc(i.title)}</b>${i.text ? `<p>${lines(i.text)}</p>` : ''}</div>${i.when ? `<span class="when">${esc(i.when)}</span>` : ''}</div>`).join('')}</div>`;
      else if (L === 'dos_donts') {
        const col = (t, list, ok) => `<div class="dcol ${ok ? 'ok' : 'no'}"><div class="dh">${icon(ok ? 'check' : 'cross')}${esc(t)}</div>${(Array.isArray(list) ? list : []).filter(Boolean).map(x => `<div class="di">${icon(ok ? 'check' : 'cross')}<span>${lines(x)}</span></div>`).join('')}</div>`;
        body = `<div class="dd">${col(f.do_title || 'Do', f.dos, true)}${col(f.dont_title || 'Don’t', f.donts, false)}</div>`;
      } else if (L === 'care_symbols') body = `<div class="syms">${items.filter(i => CARE[i.symbol]).map(i => `<div class="sym">${careSvg(i.symbol)}<div><b>${esc(i.title || CARE[i.symbol][0])}</b>${i.text ? `<p>${lines(i.text)}</p>` : ''}</div></div>`).join('')}</div>`;
      else if (L === 'before_after') {
        const ph = (u, lab) => `<div class="bab">${u ? `<div class="ph" style="background-image:url('${u}')"></div>` : '<div class="nop">Add the photo</div>'}<span class="lab">${esc(lab)}</span></div>`;
        body = `<div class="ba">${ph(o.photoUrl, f.before_label || 'Before')}${ph(p2, f.after_label || 'After')}</div>
          ${items.length ? `<div class="bal">${items.map(i => `<div class="di">${icon(i.icon || 'check')}<span><b>${esc(i.title)}</b>${i.text ? ` ${esc(i.text)}` : ''}</span></div>`).join('')}</div>` : ''}`;
      }
      const ct = contact(b, {});
      const css = `
.wrap{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--paper)}
.ihead{position:relative;background:var(--p);color:#fff;padding:calc(var(--bleed) + ${sq ? 4.6 : 6}cqw) calc(var(--bleed) + 7cqw) ${sq ? 4 : 5}cqw}
.ihead .logo{height:${sq ? 5 : 6}cqw;max-width:42cqw;margin-bottom:${sq ? 2.6 : 3.6}cqw}
.ihead .logotext{color:#fff;font-size:4cqw;margin-bottom:3cqw}
.ihead h1{font-family:var(--hf);font-weight:800;font-size:${tfs.toFixed(2)}cqw;line-height:1.04;letter-spacing:-.01em}
.ihead .sub{font-size:${sq ? 2.8 : 3.2}cqw;opacity:.9;margin-top:1.4cqw;line-height:1.3}
.ihead:after{content:"";position:absolute;left:0;right:0;bottom:0;height:1.1cqw;background:var(--a)}
.ibody{flex:1;min-height:0;overflow:hidden;padding:${sq ? 3.6 : 4.6}cqw calc(var(--bleed) + 7cqw) 2.4cqw;display:flex;flex-direction:column;justify-content:center}
.icontent{font-size:calc(var(--s) * 1cqw);line-height:1.32}
.intro{margin-bottom:.9em;color:#3c3f48}
.note{margin-top:.9em;font-size:.86em;font-style:italic;color:#55524b}
.ic{width:1.25em;height:1.25em;flex:0 0 auto;color:var(--p)}
p{color:#3c3f48;margin-top:.18em}
.steps{display:grid;gap:.8em 1.2em}
.step{display:grid;grid-template-columns:2.2em 1fr;gap:.7em;align-items:start}
.num{width:2.2em;height:2.2em;border-radius:50%;background:var(--a);color:var(--on-a);font-family:var(--hf);font-weight:800;display:flex;align-items:center;justify-content:center;font-size:1.05em}
.stx b{display:flex;gap:.4em;align-items:center;font-family:var(--hf);font-weight:700;font-size:1.1em;color:var(--ink);margin-top:.35em;line-height:1.15}
.tips{display:grid;gap:.7em}
.tip{background:color-mix(in srgb,var(--p) 7%,#fff);border-radius:.6em;padding:.75em .9em;border-left:.25em solid var(--a)}
.tips.two .tip:last-child:nth-child(odd){grid-column:1/-1}
.tip .ic{width:1.7em;height:1.7em;margin-bottom:.3em}.tip b{display:block;font-family:var(--hf);font-weight:700;font-size:1.08em;line-height:1.15}
.sched{display:flex;flex-direction:column}
.srow{display:grid;grid-template-columns:2em 1fr auto;gap:.7em;align-items:center;padding:.55em 0;border-bottom:.12em solid color-mix(in srgb,var(--p) 14%,#fff)}
.srow:last-child{border-bottom:0}.sic .ic{width:1.7em;height:1.7em}.stt b{font-family:var(--hf);font-weight:700;font-size:1.08em}
.when{background:var(--a);color:var(--on-a);font-weight:700;font-size:.9em;border-radius:2em;padding:.3em .85em;text-align:center;max-width:14em;line-height:1.2}
.dd{display:grid;grid-template-columns:1fr 1fr;gap:1em}
.dh{display:flex;align-items:center;gap:.35em;font-family:var(--hf);font-weight:800;font-size:1.2em;padding:.35em .7em;border-radius:.5em;color:#fff;margin-bottom:.5em}
.dcol.ok .dh{background:#2f7d4f}.dcol.no .dh{background:#b4402e}.dh .ic{color:#fff}
.di{display:flex;gap:.45em;align-items:flex-start;padding:.3em 0;line-height:1.28}.dcol.ok .di .ic{color:#2f7d4f}.dcol.no .di .ic{color:#b4402e}.di .ic{margin-top:.05em}
.syms{display:grid;grid-template-columns:1fr 1fr;gap:.55em .9em}
.sym{display:grid;grid-template-columns:2.6em 1fr;gap:.6em;align-items:center;padding:.4em .5em;border-radius:.5em;background:color-mix(in srgb,var(--p) 6%,#fff)}
.cs{width:2.6em;height:2.6em;color:var(--ink)}.sym b{font-weight:700;font-size:.98em;line-height:1.2;display:block}.sym p{font-size:.88em}
.ba{display:grid;grid-template-columns:1fr 1fr;gap:.6em}
.bab{position:relative;height:${sq ? 11 : 14}em;border-radius:.6em;overflow:hidden;background:#eee}
.nop{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#888;border:.12em dashed #aaa;border-radius:.6em}
.lab{position:absolute;left:.5em;top:.5em;background:var(--a);color:var(--on-a);font-weight:800;font-family:var(--hf);padding:.2em .7em;border-radius:2em;font-size:.95em}
.bal{margin-top:.8em}
.ifoot{display:flex;justify-content:space-between;align-items:center;gap:3cqw;padding:2.4cqw calc(var(--bleed) + 7cqw) calc(var(--bleed) + 2.8cqw);border-top:.35cqw solid color-mix(in srgb,var(--p) 18%,#fff)}
.ifoot .cta{font-family:var(--hf);font-weight:800;color:var(--p);font-size:${sq ? 2.8 : 3}cqw;line-height:1.2}
.ifoot .ct{font-size:${sq ? 2.3 : 2.5}cqw;color:#4b4e58;text-align:right;white-space:nowrap}`;
      const inner = `<div class="wrap"><div class="ihead">${logoImg(b, v.c.primary)}<h1>${lines(f.title)}</h1>${f.subtitle ? `<div class="sub">${esc(f.subtitle)}</div>` : ''}</div>
        <div class="ibody"><div class="icontent">${f.intro ? `<div class="intro">${lines(f.intro)}</div>` : ''}${body}${f.footer ? `<div class="note">${esc(f.footer)}</div>` : ''}</div></div>
        <div class="ifoot"><div class="cta">${esc(f.cta)}</div><div class="ct">${ct.map(esc).join(' · ')}</div></div></div>
        <script>(function(){var r=document.documentElement,b=document.querySelector('.ibody'),c=document.querySelector('.icontent');
          function av(){var cs=getComputedStyle(b);return b.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom)-2;}function go(){var s=${start},n=0;r.style.setProperty('--s',s);while(c.scrollHeight>av()&&s>1.2&&n++<160){s*=0.97;r.style.setProperty('--s',s);}}
          go();if(document.fonts)document.fonts.ready.then(go);window.addEventListener('load',go);})();</script>`;
      return doc(tpl, b, inner, css);
    };
  }
  Object.assign(TEMPLATES, {
    'info-square': { name: 'Infographic, square post (1080 × 1080)', kind: 'post', infographic: true, w: 1080, h: 1080, unit: 'px', start: 4.2, fields: INFO_FIELDS },
    'info-portrait': { name: 'Infographic, portrait post (1080 × 1350)', kind: 'post', infographic: true, w: 1080, h: 1350, unit: 'px', start: 4.6, fields: INFO_FIELDS },
    'info-a4': { name: 'Infographic, A4 print', kind: 'signage', infographic: true, w: 210, h: 297, unit: 'mm', start: 4.6, fields: INFO_FIELDS },
    'info-blog': { name: 'Infographic, blog width (1200 × 1600)', kind: 'blog', infographic: true, w: 1200, h: 1600, unit: 'px', start: 4.2, fields: INFO_FIELDS }
  });
  ['info-square', 'info-portrait', 'info-a4', 'info-blog'].forEach(k => { TEMPLATES[k].render = infographic(TEMPLATES[k]); });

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

  root.HangrDesign = { TEMPLATES, FONTS, render, brandKit, defaults, pixelSize, qrSvg, qrMatrix, ICONS, ICON_KEYS, CARE, INFO_LAYOUTS, icon, careSvg, _rs: { rsDivisor, rsRemainder } };
  if (typeof module !== 'undefined') module.exports = root.HangrDesign;
})(typeof window !== 'undefined' ? window : globalThis);
