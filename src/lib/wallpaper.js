// Sada Wallpaper: everything here runs on the device. No network, no API, no keys.
// planWallpaper() decides the layout (pure, testable with any object that has measureText);
// drawWallpaper() paints that plan on a 2D canvas context.

export const STYLES = {
  minimal:   { label: 'Minimal',   dark: false, bg: ['#FAF8F4', '#FAF8F4'], ink: '#1E1A2B', mute: '#7B7488', accent: '#5A3FC0' },
  aesthetic: { label: 'Aesthetic', dark: false, bg: ['#F7E8EE', '#E6E2FA'], ink: '#3B2447', mute: '#85708F', accent: '#B04F7A' },
  gradient:  { label: 'Gradient',  dark: true,  bg: ['#5A3FC0', '#1FA2A6'], ink: '#FFFFFF', mute: 'rgba(255,255,255,.78)', accent: '#FFD166' },
  dark:      { label: 'Dark',      dark: true,  bg: ['#14101F', '#1F1836'], ink: '#F3EFFC', mute: '#A59CBD', accent: '#FFD166' },
  editorial: { label: 'Editorial', dark: false, bg: ['#EFE9DF', '#EFE9DF'], ink: '#201A14', mute: '#6F655A', accent: '#B5442B' },
};
export const PALETTES = 6; // "Regenerate" cycles hue variants of the chosen style
export const FACES = {
  modern:  { label: 'Modern',  display: "'Bricolage Grotesque','Segoe UI',system-ui,sans-serif", body: "'Atkinson Hyperlegible','Segoe UI',system-ui,sans-serif" },
  classic: { label: 'Classic', display: "Georgia,'Times New Roman',serif", body: "Georgia,'Times New Roman',serif" },
};
const AR = "'IBM Plex Sans Arabic','Noto Sans Arabic','Segoe UI',sans-serif";

export const hasArabic = (s) => /[؀-ۿ]/.test(s || '');
export const MAX_WORDS = 8;

/** Normalises a saved word into what the wallpaper shows. Missing parts are simply left out. */
export function toItem(w, { arabic = true, example = true } = {}) {
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
  return {
    word: clip(w.word, w.kind === 'phrase' ? 160 : 40),
    phrase: w.kind === 'phrase',
    ipa: clip(w.ipa, 24),
    en: clip(w.meaning_en, 140),
    ar: arabic && hasArabic(w.meaning_ar) ? clip(w.meaning_ar, w.kind === 'phrase' ? 140 : 90) : '',
    ex: example ? clip(w.example || w.contexts?.[0]?.sentence, 140) : '',
  };
}

/** Wraps text into at most maxLines lines of at most maxW pixels (ellipsis on the last line if needed). */
export function wrap(ctx, text, maxW, maxLines) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const t = cur ? cur + ' ' + words[i] : words[i];
    if (ctx.measureText(t).width <= maxW || !cur) { cur = t; continue; }
    lines.push(cur); cur = words[i];
    if (lines.length === maxLines) { cur = ''; break; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines || (lines.length === maxLines && words.join(' ') !== lines.join(' '))) {
    lines.length = Math.min(lines.length, maxLines);
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1).trimEnd();
    lines[maxLines - 1] = last + '…';
  }
  // A single very long token: cut it so it can never leave its box.
  return lines.map((l) => { while (l.length > 1 && ctx.measureText(l).width > maxW) l = l.slice(0, -2) + '…'; return l; });
}

// The system draws the clock, date, notifications and icons here, so words stay in the quiet middle.
export const SAFE = { top: 0.27, bottom: 0.14, side: 0.09 };

/**
 * Returns { width, height, shown, dropped, blocks:[{x,y,w,h,lines:[{t,font,color,align,dir,y}]}] }.
 * Every line is guaranteed to sit inside the safe box; if the words don't fit they are scaled down, then dropped from the end.
 */
export function planWallpaper(ctx, items, width, height, { style = 'minimal', face = 'modern' } = {}) {
  const S = STYLES[style] || STYLES.minimal;
  const F = FACES[face] || FACES.modern;
  const u = Math.min(width, height * 0.5) / 1080; // 1.0 on a 1080-wide phone
  const boxX = Math.round(width * SAFE.side), boxW = width - boxX * 2;
  const boxY = Math.round(height * SAFE.top), boxH = Math.round(height * (1 - SAFE.top - SAFE.bottom));
  const list = items.slice(0, MAX_WORDS);

  const build = (n, k) => {
    const gap = Math.round(46 * u * k);
    const blocks = [];
    let y = 0;
    for (let i = 0; i < n; i++) {
      const it = list[i];
      const card = style === 'editorial';
      const pad = card ? Math.round(34 * u * k) : 0;
      const inner = boxW - pad * 2;
      const lines = [];
      let cy = pad;
      const add = (t, font, color, size, o = {}) => { lines.push({ t, font, color, y: cy + size, align: o.align || 'left', dir: o.dir || 'ltr', size }); cy += Math.round(size * (o.lh || 1.3)); };
      const wSize = Math.round((n <= 3 ? 108 : n <= 5 ? 88 : 72) * u * k);
      let ws = wSize;
      if (it.phrase || it.word.length > 28) {
        // phrases and sentences wrap over up to 3 lines at a smaller size
        ws = Math.round(wSize * 0.5);
        const pf = `700 ${ws}px ${F.display}`;
        ctx.font = pf;
        for (const l of wrap(ctx, it.word, inner, 3)) add(l, pf, S.ink, ws, { lh: 1.2 });
      } else {
        ctx.font = `800 ${ws}px ${F.display}`;
        while (ws > 24 && ctx.measureText(it.word).width > inner) { ws -= 2; ctx.font = `800 ${ws}px ${F.display}`; }
        add(it.word, `800 ${ws}px ${F.display}`, S.ink, ws, { lh: 1.15 });
      }
      if (it.ipa) { const s = Math.round(34 * u * k); add(it.ipa, `400 ${s}px ${F.body}`, S.accent, s); }
      if (it.en) {
        const s = Math.round((n <= 4 ? 42 : 36) * u * k); const font = `400 ${s}px ${F.body}`;
        ctx.font = font;
        cy += Math.round(6 * u * k);
        for (const l of wrap(ctx, it.en, inner, n <= 3 ? 3 : 2)) add(l, font, S.ink, s, { lh: 1.28 });
      }
      if (it.ar) {
        const s = Math.round((n <= 4 ? 44 : 38) * u * k); const font = `400 ${s}px ${AR}`;
        ctx.font = font;
        cy += Math.round(4 * u * k);
        for (const l of wrap(ctx, it.ar, inner, 2)) add(l, font, S.accent, s, { lh: 1.5, align: 'right', dir: 'rtl' });
      }
      if (it.ex && n <= 4) {
        const s = Math.round(32 * u * k); const font = `italic 400 ${s}px ${F.body}`;
        ctx.font = font;
        cy += Math.round(6 * u * k);
        for (const l of wrap(ctx, '“' + it.ex + '”', inner, 2)) add(l, font, S.mute, s, { lh: 1.3 });
      }
      const h = cy + pad;
      blocks.push({ x: boxX, y, w: boxW, h, pad, card, lines });
      y += h + gap;
    }
    return { blocks, total: y - gap };
  };

  let n = list.length, k = 1, out = build(n, k);
  while (out.total > boxH && n > 0) {
    if (k > 0.62) { k = Math.max(0.62, k - 0.08); } else { n--; }
    out = n ? build(n, k) : { blocks: [], total: 0 };
  }
  // centre the stack vertically inside the safe box, then convert to absolute coordinates
  const off = boxY + Math.max(0, Math.round((boxH - out.total) / 2));
  for (const b of out.blocks) {
    b.y += off;
    for (const l of b.lines) {
      l.y += b.y;
      l.x = l.align === 'right' ? b.x + b.w - b.pad : b.x + b.pad;
    }
  }
  return { width, height, shown: n, dropped: list.length - n, blocks: out.blocks, box: { x: boxX, y: boxY, w: boxW, h: boxH } };
}

const hsl = (h, s, l) => `hsl(${((h % 360) + 360) % 360} ${s}% ${l}%)`;
function colors(style, seed) {
  const S = STYLES[style] || STYLES.minimal;
  if (!seed) return { ...S };
  const shift = seed * 47;
  const pal = {
    gradient: [hsl(255 + shift, 62, 46), hsl(185 + shift, 66, 38)],
    aesthetic: [hsl(335 + shift, 62, 92), hsl(250 + shift, 60, 92)],
    dark: [hsl(255 + shift, 36, 8), hsl(265 + shift, 40, 16)],
    minimal: [S.bg[0], hsl(260 + shift, 40, 96)],
    editorial: [hsl(35 + shift / 4, 32, 90), hsl(35 + shift / 4, 32, 90)],
  }[style];
  return { ...S, bg: pal, accent: style === 'gradient' || style === 'dark' ? S.accent : hsl(260 + shift, 52, 44) };
}

export function drawWallpaper(ctx, plan, { style = 'minimal', seed = 0 } = {}) {
  const { width: W, height: H } = plan;
  const C = colors(style, seed);
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, C.bg[0]); g.addColorStop(1, C.bg[1]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // Sada's echo rings, softly, behind the words (low contrast so text stays readable)
  ctx.save();
  ctx.strokeStyle = C.accent; ctx.lineWidth = Math.max(2, W / 360);
  for (let i = 1; i <= 4; i++) { ctx.globalAlpha = 0.16 / i; ctx.beginPath(); ctx.arc(W * 0.86, H * 0.9, W * 0.2 * i, 0, Math.PI * 2); ctx.stroke(); }
  ctx.restore();
  for (const b of plan.blocks) {
    if (b.card) {
      ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.62)'; ctx.strokeStyle = 'rgba(32,26,20,.12)'; ctx.lineWidth = 2;
      const r = Math.round(W * 0.03);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(b.x, b.y, b.w, b.h, r); else ctx.rect(b.x, b.y, b.w, b.h);
      ctx.fill(); ctx.stroke(); ctx.restore();
      ctx.fillStyle = C.accent; ctx.fillRect(b.x, b.y + b.pad, Math.max(6, W * 0.008), Math.min(b.h - b.pad * 2, b.lines[0].size * 1.1));
    }
    for (const l of b.lines) {
      ctx.font = l.font; ctx.direction = l.dir; ctx.textAlign = l.align === 'right' ? 'right' : 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = l.color === STYLES[style]?.ink ? C.ink : l.color === STYLES[style]?.accent ? C.accent : l.color;
      ctx.fillText(l.t, l.x, l.y);
    }
  }
  ctx.direction = 'ltr'; ctx.textAlign = 'left';
}

/** Daily Words: a different, repeatable set each day, preferring words that are due for review. No randomness, no network. */
export function pickDaily(words, date = new Date(), n = 5) {
  if (!words.length) return [];
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  const sorted = [...words].sort((a, b) => (a.srs?.due ?? 0) - (b.srs?.due ?? 0) || a.id.localeCompare(b.id));
  const m = Math.min(n, sorted.length);
  const start = (day * m) % sorted.length;
  return Array.from({ length: m }, (_, i) => sorted[(start + i) % sorted.length]);
}

export const pickRecent = (words, n = 5) => [...words].sort((a, b) => b.createdAt - a.createdAt).slice(0, n);

/** Device-sized canvas: the phone's real pixel size, long side capped so memory stays reasonable. */
export function deviceSize(scr = typeof screen !== 'undefined' ? screen : { width: 1080, height: 2400 }, dpr = (typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1)) {
  let w = Math.round(scr.width * dpr), h = Math.round(scr.height * dpr);
  if (!(w > 200 && h > 200)) { w = 1080; h = 2400; }
  if (w > h) [w, h] = [h, w];
  const long = Math.max(w, h);
  if (long > 3200) { const k = 3200 / long; w = Math.round(w * k); h = Math.round(h * k); }
  return { width: w, height: h };
}

export function render(canvas, items, opts) {
  const { width, height } = opts.size || deviceSize();
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  const plan = planWallpaper(ctx, items, width, height, opts);
  drawWallpaper(ctx, plan, opts);
  return plan;
}
