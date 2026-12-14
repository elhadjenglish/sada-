// Judge v4: the accuracy pack's second opinion. The phoneme model (wav2vec2 lv-60 espeak, Apache-2.0, on the phone)
// listens sound by sound, so it hears "fife", "broud" or "Mab" where the word recogniser writes the real word.
//
//   phone:  the model's frame scores, collapsed to 39 phoneme classes + blank, and two "hiss" levels (RushHub.kt)
//   here:   phonemeEntry() turns them into a few numbers per word (pk), the same numbers the Duel log keeps
//   judge:  applyPhonemes() changes a Judge v3.1 verdict only with those numbers, so the server replays it exactly.
//           No pk (no accuracy pack, the browser, old Duel logs) = Judge v3.1 unchanged.
//
// Thresholds chosen on the DEV runs only (A, C, R1, R2, R4 of 8-9 Dec 2026); see docs/SPEECH_RECOGNITION.md.
import { pronounce } from './lexicon.js';
import { norm } from './text.js';

export const PHONES = 'AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW B CH D DH F G HH JH K L M N NG P R S SH T TH V W Y Z ZH'.split(' ');
const NOISY_SNR = 6;                                   // dB, as pronounce.js
export const BLANK = PHONES.length;                    // column 39 of the phone's scores
const CI = Object.fromEntries(PHONES.map((p, i) => [p, i]));
const VOWELS = new Set(PHONES.slice(0, 15));
/** The sounds this app teaches Arabic speakers: target phoneme -> the substitutions that count as that mistake. */
export const KEY = { P: ['B'], V: ['F'], TH: ['T', 'S', 'F'], DH: ['D', 'Z'], B: ['P'], F: ['V'] };

export const V4 = {
  RIVAL: 2,        // the rival word beats the lesson word by this much (log-likelihood): Wrong
  KEY: 6,          // a taught-sound substitution beats the lesson word by this much: Wrong
  FREE: 4,         // a different word: the model's own phonemes beat the lesson word by this much per phoneme ...
  ED_WORD: 0.6,    // ... and differ from it in this share of phonemes
  HISS: -14,       // dB: quieter hiss than this where the TH is = not an s (model-free; your s is about -4 dB)
  CLOSE: 6,        // "say it again" becomes Close when no substitution beats the lesson word by this much ...
  ED_CREDIT: 0.75, // ... and the model's phonemes are not this far from it
  // p heard as b: Wrong only for a clear b, else Close with "add a puff of air" (Arabic has no p). Clear b = the phoneme
  // model is this sure of b (dev: your correct p at most 3.2, your b at least 4.2) ...
  PUFF_P: 4,
  // ... OR the word recogniser scores the b-word this much above the p-word (dev: correct p at most 4.0, b 5.3 and up)
  PUFF_AC: 5,
};

/* ---------------------------------------------------------------- pronunciations */

// Contractions as spoken (the lexicon expands them for comparing text: "i'm" -> "i am", "don't" -> "do not")
const SPOKEN = {
  "i'm": ['AY M'], "don't": ['D OW N T', 'D OW N'], "it's": ['IH T S'], "can't": ['K AE N T'], "won't": ['W OW N T'],
  "i'll": ['AY L'], "let's": ['L EH T S'], "isn't": ['IH Z AH N T'], "didn't": ['D IH D AH N T'], "that's": ['DH AE T S'],
};
const MAX_PRONS = 4;

/** Phoneme sequences (class indices) of a word or phrase, or null if a word is not in the lexicon (then no opinion). */
export function phonemeSeqs(text) {
  const ws = norm(text).split(' ').filter(Boolean);
  if (!ws.length) return null;
  let seqs = [[]];
  for (const w of ws) {
    let prons;
    if (SPOKEN[w]) prons = SPOKEN[w].map((s) => s.split(' '));
    else if (w.includes("'")) return null;
    else { const p = pronounce(w); if (!p.known) return null; prons = p.prons; }
    seqs = seqs.flatMap((s) => prons.slice(0, 2).map((q) => [...s, ...q])).slice(0, MAX_PRONS);
  }
  if (seqs.some((s) => s.some((p) => CI[p] === undefined))) return null;
  return seqs.map((s) => s.map((p) => CI[p]));
}

/* ---------------------------------------------------------------- CTC scoring */

const lse = (a, b) => (a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b))));
const NEG = -1e30;

/** log P(seq | audio) under CTC. E: rows of 40 log scores (39 classes + blank). */
export function ctc(E, seq) {
  const T = E.length;
  if (!T) return NEG;
  const S = 2 * seq.length + 1;
  const lab = (s) => (s % 2 ? seq[(s - 1) / 2] : BLANK);
  let a = new Float64Array(S).fill(NEG);
  a[0] = E[0][BLANK];
  if (S > 1) a[1] = E[0][lab(1)];
  for (let t = 1; t < T; t++) {
    const b = new Float64Array(S).fill(NEG);
    const row = E[t];
    for (let s = 0; s < S; s++) {
      let m = a[s];
      if (s > 0) m = lse(m, a[s - 1]);
      if (s > 1 && s % 2 && seq[(s - 1) / 2] !== seq[(s - 3) / 2]) m = lse(m, a[s - 2]);
      b[s] = m + row[lab(s)];
    }
    a = b;
  }
  return S > 1 ? lse(a[S - 1], a[S - 2]) : a[0];
}

function editDistance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let p = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const q = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] !== b[j - 1] ? 1 : 0)); p = q; }
  }
  return d[b.length];
}

const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const lseAll = (xs) => xs.reduce(lse, -Infinity);

/**
 * The compact numbers for one lesson word (what the Duel log keeps).
 *   r: rival beats word by (log-likelihood) | k: strongest taught-sound substitution except th->s (kph -> kto)
 *   ts, tp: th->s and where the th is ('i' first sound, 'f' last, 'm' inside) | pb: p->b
 *   w: strongest substitution or deletion of any sound | e: share of phonemes the model's own reading differs by
 *   f: how much the model's own reading beats the word, per phoneme | x: 1 = the model heard nothing
 * E: frame scores; free: the model's own phoneme classes (greedy); null if the word can't be scored.
 */
export function phonemeEntry(E, free, word, rivalWords = []) {
  const canonSeqs = phonemeSeqs(word);
  if (!canonSeqs || !E?.length) return null;
  const cl = canonSeqs.map((s) => ctc(E, s));
  const C = canonSeqs[cl.indexOf(Math.max(...cl))];
  const LC = lseAll(cl);
  const subs = [];                                            // same order as the Python reference (ties keep it)
  C.forEach((c, i) => {
    for (let k = 0; k < PHONES.length; k++) {
      if (k === c) continue;
      subs.push({ kind: 'sub', pos: i, ph: PHONES[c], to: PHONES[k], seq: [...C.slice(0, i), k, ...C.slice(i + 1)] });
    }
    subs.push({ kind: 'del', pos: i, ph: PHONES[c], to: '-', seq: [...C.slice(0, i), ...C.slice(i + 1)] });
  });
  for (let i = 0; i <= C.length; i++) for (const v of ['AH', 'IH', 'IY']) subs.push({ kind: 'ins', pos: i, ph: '-', to: v, seq: [...C.slice(0, i), CI[v], ...C.slice(i)] });
  for (const s of subs) s.m = ctc(E, s.seq) - LC;
  const top = subs.filter((s) => s.m > -6).map((s, i) => ({ ...s, i })).sort((a, b) => b.m - a.m || a.i - b.i).slice(0, 25);
  const ofWord = ` ${norm(word)} `.includes(' of ');
  const keys = top.filter((s) => s.kind === 'sub' && KEY[s.ph] && KEY[s.ph].includes(s.to)
    && !(s.ph === 'V' && s.pos > 0 && PHONES[C[s.pos - 1]] === 'AH' && ofWord));
  const out = {};
  const rivalSeqs = rivalWords.map(phonemeSeqs).filter(Boolean).flat();
  if (rivalSeqs.length) out.r = r2(lseAll(rivalSeqs.map((s) => ctc(E, s))) - LC);
  const other = keys.filter((s) => !(s.ph === 'TH' && s.to === 'S'));
  const k = other.length ? other.reduce((a, b) => (b.m > a.m ? b : a)) : null;
  out.k = k ? r2(k.m) : -6;
  if (k) { out.kph = k.ph; out.kto = k.to; }
  const th = keys.filter((s) => s.ph === 'TH' && s.to === 'S');
  if (th.length) {
    const t = th.reduce((a, b) => (b.m > a.m ? b : a));
    out.ts = r2(t.m); out.tp = t.pos === 0 ? 'i' : t.pos === C.length - 1 ? 'f' : 'm';
  }
  const pb = keys.filter((s) => s.ph === 'P' && s.to === 'B');
  if (pb.length) out.pb = r2(Math.max(...pb.map((s) => s.m)));
  out.w = r2(Math.max(-6, ...top.filter((s) => s.kind !== 'ins').map((s) => s.m)));
  const f = free || [];
  out.e = r3(editDistance(f, C) / Math.max(1, C.length));
  out.f = f.length ? r2((ctc(E, f) - LC) / Math.max(1, C.length)) : 0;
  if (!f.length) out.x = 1;
  return out;
}

/**
 * From the phone's answer ({ T, em: T*40 numbers, free: class indices, hi, hf }) to the compact record kept with the
 * attempt and in the Duel log: { v: 1, hi, hf, ms, w: { word: entry } }. specs: [{ word, rivals: [word] }].
 */
export function phonemeRecord(native, specs) {
  if (!native || !native.ok || !Array.isArray(native.em) || !native.T) return null;
  const W = PHONES.length + 1;
  if (native.em.length !== native.T * W) return null;
  const E = Array.from({ length: native.T }, (_, t) => native.em.slice(t * W, (t + 1) * W));
  const w = {};
  for (const s of specs || []) {
    const key = norm(s.word);
    if (!key || w[key]) continue;
    const e = phonemeEntry(E, native.free || [], s.word, s.rivals || []);
    if (e) w[key] = e;
  }
  if (!Object.keys(w).length) return null;
  const h = (x) => (typeof x === 'number' && Number.isFinite(x) ? r2(x) : null);
  return { v: 1, hi: h(native.hi), hf: h(native.hf), ...(typeof native.ms === 'number' ? { ms: Math.round(native.ms) } : {}), w };
}

/* ---------------------------------------------------------------- Judge v4 */

/** Did Judge v3.1 give anything but a clear Perfect? Only then is the phoneme model asked (most words keep today's speed). */
export const needsPhonemes = (r) => !!r && (r.outcome !== 'hit' || r.hits.some((h) => h.grade !== 'perfect'));

/** Which words to ask the phoneme model about: the words on screen, each with its rival (twin) if one is on screen. */
export function phonemeSpecs(targets, rivals = []) {
  return (targets || []).map((t) => ({ word: t.word, rivals: rivals.filter((d) => d.of === t.id).map((d) => d.word) }))
    .filter((s) => phonemeSeqs(s.word));
}

const hasPhoneme = (word, ph, where) => {
  const seqs = phonemeSeqs(word);
  if (!seqs) return false;
  return seqs.some((s) => (where === 'first' ? s[0] === CI[ph] : s.includes(CI[ph])));
};
/** 'i' if the word starts with TH, 'f' if it ends with it, else null (the hiss is only measured at the edges). */
const thPosition = (word) => {
  const seqs = phonemeSeqs(word);
  if (!seqs) return null;
  if (seqs.some((s) => s[0] === CI.TH)) return 'i';
  if (seqs.some((s) => s[s.length - 1] === CI.TH)) return 'f';
  return null;
};
/** The rival differs from the word only by th -> s (thick / sick): the hiss decides that one. */
const thToS = (word, rival) => {
  const a = phonemeSeqs(word), b = phonemeSeqs(rival);
  if (!a || !b) return false;
  return a.some((x) => b.some((y) => x.length === y.length && x.some((c, i) => c === CI.TH && y[i] === CI.S) && x.every((c, i) => c === y[i] || (c === CI.TH && y[i] === CI.S))));
};
const pToB = (word, rival) => {
  const a = phonemeSeqs(word), b = phonemeSeqs(rival);
  if (!a || !b) return false;
  return a.some((x) => b.some((y) => x.length === y.length && x.some((c, i) => c === CI.P && y[i] === CI.B) && x.every((c, i) => c === y[i] || (c === CI.P && y[i] === CI.B))));
};

/**
 * Judge v4 = Judge v3.1 (r) + the phoneme model's numbers (opts.phonemes = pk). Returns r unchanged without pk.
 * targets / rivals / acoustic: as evaluate() got them. Adds judge: 'v4' and why4 to every changed or confirmed result.
 *   why4: 'key' (a taught sound was clearly wrong: kph -> kto) | 'rival' | 'word' (a different word) |
 *         'th-not-s' (the recogniser heard s, the hiss says th) | 'puff' (p without its puff of air: Close) |
 *         'phonemes' (unsure before, the sounds fit the word: Close)
 */
export function applyPhonemes(r, targets, opts = {}) {
  return puffTip(judgeV4(r, targets, opts), targets, opts);
}

/**
 * Advice only (13 Dec 2026), never a verdict: a credited answer (not Perfect) on a word with p, where the phoneme
 * model leaned towards b (pb > 0) without a clear b, gets tip 'puff' ("add a puff of air"). Grade, points, verdict and
 * reason are unchanged (Judge v4 is frozen).
 */
export const PUFF_TIP_PB = 0;
function puffTip(res, targets, opts) {
  const pk = opts.phonemes;
  if (!res || !pk || pk.v !== 1 || !pk.w || res.outcome !== 'hit' || res.hits.length !== 1) return res;
  const h = res.hits[0];
  if (h.grade === 'perfect' || h.tip) return res;
  const t = (targets || []).find((x) => x.id === h.id);
  const e = t ? pk.w[norm(t.word)] : null;
  if (!e || typeof e.pb !== 'number' || !(e.pb > PUFF_TIP_PB) || !hasPhoneme(t.word, 'P')) return res;
  return { ...res, tip4: 'puff', hits: [{ ...h, tip: 'puff' }] };
}

function judgeV4(r, targets, opts = {}) {
  const pk = opts.phonemes;
  if (!pk || pk.v !== 1 || !pk.w || !r) return r;
  const P = { ...V4, ...(opts.v4 || {}) };
  const rivals = opts.rivals || [];
  const entryOf = (t) => (t ? pk.w[norm(t.word)] : null);
  const hissAt = (tp) => (tp === 'i' ? pk.hi : tp === 'f' ? pk.hf : null);
  const keyMax = (e) => {
    const ts = typeof e.ts === 'number' && !(hissAt(e.tp) != null && hissAt(e.tp) < P.HISS) ? e.ts : -6;
    return Math.max(e.k ?? -6, ts);
  };
  const rivalsOf = (t) => rivals.filter((d) => d.of === t.id).map((d) => d.word);
  const rivalCounts = (t, e) => typeof e.r === 'number' && e.r > P.RIVAL
    && !(rivalsOf(t).some((w) => thToS(t.word, w)) && pk.hi != null && pk.hi < P.HISS);
  const heardWord = norm(r.heard || '');

  // the lesson word this answer is about
  let t = null;
  if (r.outcome === 'hit') t = r.hits.length === 1 ? targets.find((x) => x.id === r.hits[0].id) : null;
  else if (r.twinOf != null || r.aim != null) t = targets.find((x) => x.id === (r.twinOf ?? r.aim));
  else if (targets.length === 1) t = targets[0];
  else {                                                      // unclear with several words on screen: the closest reading
    const scored = targets.map((x) => ({ x, e: entryOf(x) })).filter((s) => s.e);
    if (scored.length) t = scored.reduce((a, b) => (b.e.f < a.e.f ? b : a)).x;
  }
  const e = entryOf(t);
  if (!t || !e) return r;
  const v4 = (o) => ({ ...o, judge: 'v4' });
  // a recording that is mostly noise can't prove a mistake (as in Judge v3.1)
  const noisy = typeof opts.snr === 'number' && opts.snr < NOISY_SNR;
  const wrong = (why, extra = {}) => {
    if (noisy) return r;
    const out = v4({ outcome: 'wrong', hits: [], heard: r.heard, aim: t.id, why4: why, ...extra });
    return puffCheck(out) || out;
  };
  const close = (why) => v4({ outcome: 'hit', hits: [{ id: t.id, grade: 'good', note: why, ...(why === 'puff' ? { tip: 'puff' } : {}) }], heard: r.heard, why4: why });

  // p heard as b with no clear b (no puff of air, Arabic has no p): Close with the tip, not Wrong
  function puffCheck(w) {
    if (!hasPhoneme(t.word, 'P')) return null;
    const byKey = w.why4 === 'key' && w.kph === 'P' && w.kto === 'B';
    const byRival = (w.why4 === 'rival' || w.contrast === 'p/b') && rivalsOf(t).concat(r.heardAs ? [r.heardAs] : []).some((x) => pToB(t.word, x));
    const byV31 = w.why4 === 'v31' && w.contrast === 'p/b';
    if (!byKey && !byRival && !byV31) return null;
    const pb = typeof e.pb === 'number' ? e.pb : -6;
    const bWord = [...rivalsOf(t), r.heardAs].find((x) => x && pToB(t.word, x));
    const acGap = bWord ? acDelta(opts.acoustic, bWord, t.word) : null;
    const clearB = pb >= P.PUFF_P || (acGap !== null && acGap >= P.PUFF_AC);
    return clearB ? null : close('puff');
  }

  // 1) Judge v3.1 said Wrong
  if (r.outcome === 'wrong') {
    // the word recogniser heard s for a th, but there is no s-like hiss where the th is
    // (the hiss is measured before the first voiced sound and after the last: th as the first or last sound)
    // only when the recogniser heard an s there ("sink", "Mums"), never a t ("tank": t is quiet too, and a real mistake)
    const tp = thPosition(t.word);
    const sLike = (w) => !!w && (tp === 'i' ? /^s/.test(w) : /[sz]$/.test(w));
    const tLike = (w) => !!w && (tp === 'i' ? /^t(?!h)/.test(w) : /t$/.test(w));
    const said = [heardWord, norm(r.heardAs || '')].filter(Boolean);
    const aboutS = said.some(sLike) || ((r.by || '').startsWith('audio') && !said.some(tLike));
    if (tp && aboutS) {
      const h = hissAt(tp);
      if (h != null && h < P.HISS) return keyMax(e) < P.KEY ? close('th-not-s') : v4({ ...r, outcome: 'unclear', reason: 'th-not-s', hits: [], why4: 'th-not-s' });
    }
    return puffCheck({ ...r, why4: 'v31', contrast: r.contrast }) || r;
  }
  if (e.x) return r;                                          // the phoneme model heard nothing: no opinion

  // 2) a taught sound or the rival, clearly: Wrong (also when v3.1 gave credit: "fife" written as "five")
  const km = keyMax(e);
  if (km > P.KEY) {
    const thS = typeof e.ts === 'number' && e.ts === km && (e.k ?? -6) < km;
    return wrong('key', thS ? { kph: 'TH', kto: 'S', contrast: 'th' } : { kph: e.kph, kto: e.kto, contrast: contrastName(e.kph, e.kto) });
  }
  if (rivalCounts(t, e)) return wrong('rival', { twinOf: rivals.some((d) => d.of === t.id) ? t.id : undefined, contrast: undefined });

  if (r.outcome === 'unclear') {
    // 3) a clearly different word ("banana" for pen)
    if (heardWord && heardWord !== norm(t.word) && e.f > P.FREE && e.e >= P.ED_WORD) return wrong('word');
    // 4) unsure before, the sounds fit the word: Close
    if (e.w < P.CLOSE && e.e <= P.ED_CREDIT) return close('phonemes');
  }
  return r;
}

const contrastName = (a, b) => {
  const s = [a, b].sort().join(' ');
  return { 'B P': 'p/b', 'F V': 'v/f', 'S TH': 'th', 'T TH': 'th', 'F TH': 'th', 'D DH': 'th', 'DH Z': 'th' }[s];
};
function acDelta(ac, a, b) {
  if (!Array.isArray(ac)) return null;
  const f = (w) => ac.find((x) => x && x.w === norm(w) && typeof x.ll === 'number');
  const x = f(a), y = f(b);
  return x && y ? x.ll - y.ll : null;
}

/** A short tip for what Judge v4 found, or null. */
export function phonemeTip(r) {
  if (!r || r.judge !== 'v4') return null;
  if (r.why4 === 'puff') return 'P: add a puff of air. Hold your hand in front of your mouth and feel it on “p”.';
  if (r.why4 === 'key') {
    if (r.kph === 'TH') return 'TH: put the tip of your tongue between your teeth. “think”, not “sink”.';
    if (r.kph === 'V') return 'V: top teeth on your lower lip, then buzz. “very”, not “fery”.';
    if (r.kph === 'P') return 'P: close your lips and let out a small puff of air. “pen”, not “ben”.';
    if (r.kph === 'F') return 'F: top teeth on your lower lip, then blow without buzzing. “fan”, not “van”.';
    if (r.kph === 'B') return 'B: close your lips and use your voice. “back”, not “pack”.';
    if (r.kph === 'DH') return 'TH (as in “this”): tongue between your teeth, then buzz.';
  }
  return null;
}

/**
 * Small, bounded copy of a pk record for logs (Duel): numbers rounded, at most 8 words, unknown fields dropped.
 * Returns null for anything that isn't a valid record (the replay then judges as Judge v3.1).
 */
export function cleanPhonemes(pk) {
  if (!pk || pk.v !== 1 || !pk.w || typeof pk.w !== 'object') return null;
  const num = (x, lo, hi) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x * 1000) / 1000)) : undefined);
  const PH = new Set(PHONES);
  const w = {};
  for (const [word, e] of Object.entries(pk.w).slice(0, 8)) {
    if (!e || typeof e !== 'object' || typeof word !== 'string' || word.length > 60) continue;
    const o = {};
    for (const k of ['r', 'k', 'ts', 'pb', 'w', 'f']) { const v = num(e[k], -1000, 1000); if (v !== undefined) o[k] = v; }
    const ev = num(e.e, 0, 10); if (ev !== undefined) o.e = ev;
    if (PH.has(e.kph) && PH.has(e.kto)) { o.kph = e.kph; o.kto = e.kto; }
    if (['i', 'f', 'm'].includes(e.tp)) o.tp = e.tp;
    if (e.x === 1) o.x = 1;
    if (typeof o.k !== 'number' || typeof o.w !== 'number' || typeof o.e !== 'number' || typeof o.f !== 'number') continue;
    w[norm(word)] = o;
  }
  if (!Object.keys(w).length) return null;
  const h = (x) => (x == null ? null : num(x, -200, 50) ?? null);
  return { v: 1, hi: h(pk.hi), hf: h(pk.hf), w };
}

/** Is VOWELS needed by callers? (kept for tests of the class table) */
export const isVowelClass = (i) => VOWELS.has(PHONES[i]);
