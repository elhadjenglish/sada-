// Pronunciation evaluation for Speaking Rush: one evaluator for Free Play, every Worlds stage and Duel (phones and
// server). Pure and deterministic: the same recogniser output always gives the same verdict, so the Duel server can
// replay it.
//
// What the recogniser gives us is TEXT (up to 5 guesses + confidence), not sound. So instead of comparing spellings,
// every guess is turned into phonemes (lexicon.js) and aligned with the target's phonemes. That tells us HOW a guess
// differs from the target:
//   same      identical sounds (also homophones and digits: "Penn" = pen, "3" = three, "come for table" = comfortable)
//   near      the consonants match, one vowel differs (ship / sheep): Close
//   contrast  only a practised consonant contrast differs (pen / Ben = P/B, van / fan = V/F, think / sink = TH)
//   other     an unrelated word
// and the guesses are then weighed as EVIDENCE. A mistake costs points only when the evidence is strong: the
// recogniser was confident, or several different guesses agree. A single unconfident guess (a typical artefact for
// short isolated words, often a name like "Ben") is "not sure": no points, no penalty, say it again.
//
// The target is never sent to the recogniser as a hint, so a match is real evidence.
import { norm } from './text.js';
import { pronounce, VOWELS, CONTRACTIONS, LEXICON } from './lexicon.js';

/* ------------------------------------------------------------------ phonemes */

const PRACTISED = { 'B P': 'p/b', 'F V': 'v/f', 'S TH': 'th', 'T TH': 'th', 'F TH': 'th', 'D DH': 'th', 'DH Z': 'th', 'DH V': 'th' };
const MINOR = new Set(['DH TH', 'S Z', 'D T']); // voicing at the edges of words: never a reason for Wrong
const NEAR_V = new Set(['IH IY', 'EH IH', 'AE EH', 'AE AH', 'AA AH', 'AA AO', 'AO OW', 'UH UW', 'AH UH', 'EH EY', 'AH ER', 'AY AA', 'AH OW']);
const key = (a, b) => (a < b ? `${a} ${b}` : `${b} ${a}`);
const isV = (p) => VOWELS.has(p);

function subCost(a, b) {
  if (a === b) return 0;
  const k = key(a, b);
  if (isV(a) && isV(b)) return NEAR_V.has(k) ? 0.4 : 0.7;
  if (MINOR.has(k)) return 0.3;
  if (isV(a) !== isV(b)) return 1.2;
  return 1;
}
const indelCost = (p) => (isV(p) ? 0.5 : p === 'HH' ? 0.6 : 1);

/** Aligns two phoneme strings. Returns { cost, ops } with only the differences in ops. */
export function align(t, h) {
  const n = t.length, m = h.length;
  const d = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++) d[i][0] = d[i - 1][0] + indelCost(t[i - 1]);
  for (let j = 1; j <= m; j++) d[0][j] = d[0][j - 1] + indelCost(h[j - 1]);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    d[i][j] = Math.min(d[i - 1][j - 1] + subCost(t[i - 1], h[j - 1]), d[i - 1][j] + indelCost(t[i - 1]), d[i][j - 1] + indelCost(h[j - 1]));
  }
  const ops = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && Math.abs(d[i][j] - (d[i - 1][j - 1] + subCost(t[i - 1], h[j - 1]))) < 1e-9) {
      if (t[i - 1] !== h[j - 1]) ops.push({ op: 'sub', a: t[i - 1], b: h[j - 1] });
      i -= 1; j -= 1;
    } else if (i > 0 && Math.abs(d[i][j] - (d[i - 1][j] + indelCost(t[i - 1]))) < 1e-9) {
      ops.push({ op: 'del', a: t[i - 1] }); i -= 1;
    } else { ops.push({ op: 'ins', b: h[j - 1] }); j -= 1; }
  }
  return { cost: d[n][m], ops: ops.reverse() };
}

const RANK = { same: 0, near: 1, contrast: 2, other: 3 };

/** How heard phonemes h differ from target phonemes t: { kind, cost, ratio, contrasts }. */
export function classify(t, h) {
  // a plural -s added or dropped ("vegetables" for "vegetable"): recognisers do this to isolated words; at most Close
  const S = (p) => p === 'S' || p === 'Z';
  if (t.length && h.length && S(h[h.length - 1]) !== S(t[t.length - 1])) {
    const tt = S(t[t.length - 1]) ? t.slice(0, -1) : t;
    const hh = S(h[h.length - 1]) ? h.slice(0, -1) : h;
    if (tt.length >= 3 && align(tt, hh).ops.length === 0) return { kind: 'near', cost: 0.5, ratio: 0.5 / Math.max(t.length, h.length), contrasts: [], plural: true };
  }
  const { cost, ops } = align(t, h);
  const ratio = cost / Math.max(1, t.length, h.length);
  if (!ops.length) return { kind: 'same', cost, ratio, contrasts: [] };
  const vowelsInTarget = t.filter(isV).length;
  const allowance = Math.max(1, Math.floor(vowelsInTarget / 3));
  let soft = 0;
  const hard = [];
  for (const o of ops) {
    const ph = [o.a, o.b].filter(Boolean);
    if (ph.every(isV) || (o.op === 'sub' && MINOR.has(key(o.a, o.b)))) soft += 1;
    else hard.push(o);
  }
  if (!hard.length && soft <= allowance) return { kind: 'near', cost, ratio, contrasts: [] };
  const contrasts = hard.filter((o) => o.op === 'sub' && PRACTISED[key(o.a, o.b)]).map((o) => PRACTISED[key(o.a, o.b)]);
  if (hard.length && contrasts.length === hard.length && hard.length <= 2 && soft <= allowance) {
    return { kind: 'contrast', cost, ratio, contrasts: [...new Set(contrasts)] };
  }
  return { kind: 'other', cost, ratio, contrasts: [...new Set(contrasts)] };
}

/* --------------------------------------------------------------------- text */

const LEAD = new Set(['i', 'am', 'a', 'an', 'the', 'it', 'is']);
const TRAIL = new Set(['you', 'it', 'too', 'please']);
const FILLERS = new Set(['uh', 'um', 'umm', 'hmm', 'hm', 'ah', 'er', 'erm', 'eh', 'oh', 'mm', 'mhm', 'huh']);

/** Normalised words of a text, with contractions expanded ("I'm" -> "i am") so both forms compare equal. */
export function words(text) {
  return norm(text).split(' ').filter(Boolean).flatMap((w) => (CONTRACTIONS[w] ? CONTRACTIONS[w].split(' ') : [w]));
}

/** Pronunciations of a word list (cartesian product of variants, capped), and whether all words were in the lexicon. */
function phrasePhones(ws) {
  let acc = [[]];
  let known = true;
  for (const w of ws) {
    const p = pronounce(w);
    known = known && p.known;
    const next = [];
    for (const a of acc) for (const b of p.prons) if (next.length < 8) next.push([...a, ...b]);
    acc = next;
  }
  return { prons: acc, known };
}

function best(tp, hp) {
  let out = null;
  for (const a of tp) for (const b of hp) {
    const c = classify(a, b);
    if (!out || RANK[c.kind] < RANK[out.kind] || (RANK[c.kind] === RANK[out.kind] && c.cost < out.cost)) out = c;
  }
  return out;
}

/**
 * Best match of a target (word or phrase, plus accepted spellings) inside one recogniser guess.
 * Looks at every run of words in the guess, so "a pen" and "come for table" are found too.
 * Returns { kind, cost, ratio, contrasts, known, spelled, clipped }.
 */
export function matchGuess(target, guess, accept = []) {
  const g = words(guess);
  if (!g.length) return { kind: 'other', cost: Infinity, ratio: 1, contrasts: [], known: true };
  const forms = [target, ...accept].map(words).filter((f) => f.length);
  const joinG = g.join(' ');
  let out = null;
  const take = (m) => { if (!out || RANK[m.kind] < RANK[out.kind] || (RANK[m.kind] === RANK[out.kind] && m.cost < out.cost)) out = m; };
  for (const f of forms) {
    const fj = f.join(' ');
    // exact spelling inside the guess: the strongest possible match
    if ((` ${joinG} `).includes(` ${fj} `)) return { kind: 'same', cost: 0, ratio: 0, contrasts: [], known: true, spelled: true };
    const tp = phrasePhones(f).prons;
    const maxLen = Math.min(g.length, f.length + 3);
    for (let len = 1; len <= maxLen; len++) {
      for (let s = 0; s + len <= g.length; s++) {
        const span = g.slice(s, s + len);
        const hp = phrasePhones(span);
        const c = best(tp, hp.prons);
        // a guessed spelling ("g2p") is never trusted to prove "same sound": at most Close
        if (c.kind === 'same' && !hp.known) c.kind = 'near';
        take({ ...c, known: hp.known });
      }
    }
    // a phrase whose first or last little word was cut off by the recogniser (it started listening late, or stopped
    // early): "proud of you" for "I'm proud of you". Only function words; a missing content word is a real mistake.
    if (f.length >= 3) {
      const cuts = [];
      if (LEAD.has(f[0])) cuts.push(f.slice(1));
      if (LEAD.has(f[0]) && LEAD.has(f[1])) cuts.push(f.slice(2));
      if (TRAIL.has(f[f.length - 1])) cuts.push(f.slice(0, -1));
      for (const cut of cuts) {
        if ((` ${joinG} `).includes(` ${cut.join(' ')} `)) take({ kind: 'near', cost: 0.5, ratio: 0.1, contrasts: [], known: true, clipped: true });
      }
    }
  }
  return out;
}

/* ----------------------------------------------------------------- evidence */

const confOf = (c) => (typeof c === 'number' && Number.isFinite(c) && c > 0 ? c : null);
const nameLike = (s) => { const t = String(s || '').trim(); return /^[A-Z][a-z]+$/.test(t) && t !== 'I'; };

/** The distinct guesses (same sounds = one guess), in rank order. */
function distinctGuesses(alts) {
  const seen = new Set();
  const out = [];
  (alts || []).forEach((a, i) => {
    const ws = words(a);
    if (!ws.length) return;
    const p = phrasePhones(ws).prons[0].join(' ');
    if (seen.has(p)) return;
    seen.add(p);
    out.push({ text: String(a).trim(), rank: i });
  });
  return out;
}

/* ----------------------------------------------------------- audio scores */

// The Sada speech engine (Android, offline) scores the AUDIO itself: ac = [{ w: 'three', p: 0.91 }, { w: 'tree', p: 0.09 }],
// p = word w's RAW relative score within its candidate group (the target, its twins and contrast words, and the word the
// engine wrote): the speech model's own likelihood of the word (CTC forced choice: decided by the sounds, no language
// model, no hint), normalised so the group sums to 1. It is NOT a calibrated probability: 0.8 does not mean "right 80 %
// of the time". -1 = could not be scored.
// Entries without p (older apps sent { w, s } from a keyword-model "referee" that gave every candidate the same score)
// are ignored.
// Rules (cut-offs on the raw score, chosen by hand on synthetic speech only; not validated on real recordings):
//   the text is the target         Perfect only if the audio agrees (p >= 0.8); Close if 0.5-0.8; "not sure" below
//   the text is the twin / contrast Wrong only if the audio strongly favours the twin (p(twin) >= 0.98); else "not sure"
//   the text is something else      Close if the audio strongly favours the target (p >= 0.9); otherwise the text rules
export const AUDIO = { PERFECT: 0.8, CLOSE: 0.5, CREDIT: 0.9, WRONG: 0.98 };
// Contrasts the audio scores may decide. V/F is left to the text rules for now: on synthetic speech the model's
// v/f choice was near chance (about 60 % right), so it is not evidence (to be re-checked on real recordings).
export const AUDIO_CONTRASTS = new Set(['p/b', 'th']);
const firstPron = (w) => pronounce(words(w)[0] || '').prons[0];
/** True when the audio may compare [word] with [target]: not a difference in a contrast the audio can't judge. */
function audioUsable(target, word) {
  if (!target || words(target).join(' ') === words(word).join(' ')) return true;
  const c = classify(firstPron(target), firstPron(word));
  return !(c.kind === 'contrast' && c.contrasts.length && c.contrasts.every((x) => !AUDIO_CONTRASTS.has(x)));
}
/**
 * Raw relative score of [word], among the scored words the audio may compare with [target] (renormalised when some
 * are left out; not a calibrated probability). Null when there is nothing to compare with.
 */
export function audioProb(ac, word, target = word) {
  if (!Array.isArray(ac)) return null;
  const scored = ac.filter((x) => x && typeof x.w === 'string' && typeof x.p === 'number' && x.p >= 0 && audioUsable(target, x.w));
  if (scored.length < 2) return null; // a relative score needs something to compare with
  const key = words(word).join(' ');
  const e = scored.find((x) => words(x.w).join(' ') === key);
  if (!e) return null;
  const z = scored.reduce((a, x) => a + x.p, 0);
  return z > 0 ? Math.round((e.p / z) * 1000) / 1000 : null;
}

// Words that differ from a target only by a practised contrast (pen -> ben, three -> tree): the acoustic referee
// scores the target against these.
const SWAP = { P: ['B'], B: ['P'], F: ['V'], V: ['F'], TH: ['S', 'T', 'F'], S: ['TH'], T: ['TH'], DH: ['D', 'Z'], D: ['DH'], Z: ['DH'] };
let byPhones = null;
const phoneIndex = () => {
  if (byPhones) return byPhones;
  byPhones = new Map();
  for (const [w, prons] of LEXICON) for (const p of prons) { const k = p.join(' '); if (!byPhones.has(k)) byPhones.set(k, w); }
  return byPhones;
};
export function contrastWords(word) {
  const ws = words(word);
  if (ws.length !== 1) return [];
  const out = new Set();
  for (const p of pronounce(ws[0]).prons) {
    p.forEach((ph, i) => (SWAP[ph] || []).forEach((alt) => {
      const w = phoneIndex().get([...p.slice(0, i), alt, ...p.slice(i + 1)].join(' '));
      if (w && w !== ws[0] && w !== `${ws[0]}s`) out.add(w);
    }));
  }
  return [...out];
}

/**
 * What the Sada engine should be ready to score while the learner speaks: one group per single-word target,
 * [target, its twin on screen, its contrast words]. Groups with nothing to compare are left out.
 */
export function listenCandidates(targets, rivals = []) {
  const groups = [];
  for (const t of targets) {
    if (words(t.word).length !== 1) continue;
    const g = new Set([words(t.word)[0]]);
    rivals.filter((d) => d.of === t.id).forEach((d) => { if (words(d.word).length === 1) g.add(words(d.word)[0]); });
    contrastWords(t.word).forEach((w) => g.add(w));
    if (g.size > 1) groups.push([...g].slice(0, 4));
  }
  return groups.slice(0, 6);
}

const SHORT = 3; // targets of 3 phonemes or fewer ("pen", "tea", "pull") are where recognisers guess most

/**
 * Judges recogniser guesses against the words on screen.
 * targets: [{ id, word, accept? }]
 * opts.rivals: twin decoys on screen [{ word, accept?, of: targetId, ifOtherHeard: 'wrong'|'close' }]
 * opts.acoustic: the Sada engine's audio scores [{ w, p }] (see audioProb), or nothing
 * opts.snr: speech-to-noise ratio of the recording in dB (Sada engine), or nothing
 * Returns { outcome: 'hit'|'wrong'|'unclear', hits: [{ id, grade: 'perfect'|'good', note, heardAs }], heard,
 *           reason, aim?, twinOf?, contrast? }
 *   reason (for 'unclear'): 'nothing' | 'filler' | 'unsure' | 'twin-unsure'
 *   aim: the target the answer was most likely meant for (wrong answers are counted against it)
 *   contrast: the practised sound that was heard wrong ('p/b', 'v/f', 'th')
 */
export const NOISY_SNR = 6; // dB: speech barely above the room noise (reported by the Sada engine)

export function evaluate(targets, alts, conf = [], opts = {}) {
  const r = evaluateText(targets, alts, conf, opts);
  // a recording that is mostly noise can't prove a mistake
  if (r.outcome === 'wrong' && typeof opts.snr === 'number' && opts.snr < NOISY_SNR) {
    return { outcome: 'unclear', reason: 'noisy', hits: [], heard: r.heard, aim: r.aim };
  }
  return r;
}

function evaluateText(targets, alts, conf = [], opts = {}) {
  const rivals = opts.rivals || [];
  const heard = (alts || [])[0] ? String(alts[0]).trim() : '';
  const guesses = distinctGuesses(alts);
  if (!guesses.length || !words(alts[0]).length) return { outcome: 'unclear', reason: 'nothing', hits: [], heard };
  if (words(alts[0]).every((w) => FILLERS.has(w))) return { outcome: 'unclear', reason: 'filler', hits: [], heard };
  const c0 = confOf(conf[0]);
  const top = guesses[0];

  const table = targets.map((t) => ({ t, m: guesses.map((g) => matchGuess(t.word, g.text, t.accept || [])) }));
  const topSame = table.filter((r) => r.m[0].kind === 'same');

  // 1) hits
  const hits = [];
  let disagree = null;
  for (const { t, m } of table) {
    const m0 = m[0];
    if (m0.kind === 'same') {
      const pa = audioProb(opts.acoustic, t.word);
      if (pa !== null && pa < AUDIO.CLOSE) { disagree = disagree || t; continue; } // the text says target, the sounds don't
      const unsure = (c0 !== null && c0 < 0.5) || (pa !== null && pa < AUDIO.PERFECT);
      hits.push({ id: t.id, grade: unsure ? 'good' : 'perfect', note: unsure ? (pa !== null && pa < AUDIO.PERFECT ? 'audio-unsure' : 'unsure') : (m0.spelled ? '' : 'same-sound') });
      continue;
    }
    if (m0.kind === 'near') { hits.push({ id: t.id, grade: 'good', note: m0.clipped ? 'clipped' : 'close', heardAs: top.text }); continue; }
    if (topSame.length) continue; // the top guess is another word on screen: no second-guess credit
    const k = m.findIndex((x, i) => i > 0 && (x.kind === 'same' || x.kind === 'near'));
    if (k < 0) continue;
    const rivalTop = rivals.some((d) => d.of === t.id && ['same'].includes(matchGuess(d.word, top.text, d.accept || []).kind));
    // a lower guess counts only if the recogniser was torn between similar sounds, never next to an unrelated word
    const related = m0.kind === 'contrast' || m0.ratio <= 0.5;
    if (rivalTop ? (k === 1 && !(c0 !== null && c0 >= 0.8)) : related) {
      hits.push({ id: t.id, grade: 'good', note: 'second', heardAs: top.text });
    }
  }
  if (hits.length) return { outcome: 'hit', hits, heard };
  if (disagree) return { outcome: 'unclear', reason: 'disagree', hits: [], heard, aim: disagree.id };

  const strongConf = (min) => c0 !== null && c0 >= min;
  if (c0 !== null && c0 < 0.4) return { outcome: 'unclear', reason: 'unsure', hits: [], heard };

  // 2) its twin was heard (Worlds Twins)
  for (const d of rivals) {
    const t = targets.find((x) => x.id === d.of);
    if (!t || matchGuess(d.word, top.text, d.accept || []).kind !== 'same') continue;
    const contrast = classify(pronounce(norm(t.word).split(' ')[0]).prons[0], pronounce(norm(d.word).split(' ')[0]).prons[0]).contrasts[0];
    if (d.ifOtherHeard === 'close') return { outcome: 'hit', hits: [{ id: t.id, grade: 'good', note: 'twin', heardAs: d.word }], heard };
    const pw = audioProb(opts.acoustic, d.word, t.word);
    if (pw !== null) { // the sounds decide whether the text's "twin" is a real mistake
      if (pw >= AUDIO.WRONG) return { outcome: 'wrong', hits: [], heard, twinOf: t.id, aim: t.id, contrast, by: 'audio' };
      const pt = audioProb(opts.acoustic, t.word, t.word);
      return { outcome: 'unclear', reason: pt !== null && pt >= AUDIO.PERFECT ? 'disagree' : 'twin-unsure', hits: [], heard, aim: t.id, contrast };
    }
    const support = guesses.filter((g) => {
      const toRival = matchGuess(d.word, g.text, d.accept || []).kind;
      const toTarget = matchGuess(t.word, g.text, t.accept || []).kind;
      return (toRival === 'same' || toRival === 'near') && toTarget !== 'same' && toTarget !== 'near';
    }).length;
    if (strongConf(0.7) || support >= 2) return { outcome: 'wrong', hits: [], heard, twinOf: t.id, aim: t.id, contrast };
    return { outcome: 'unclear', reason: 'twin-unsure', hits: [], heard, aim: t.id, contrast };
  }

  // 3) the closest word on screen
  const ranked = [...table].sort((a, b) => RANK[a.m[0].kind] - RANK[b.m[0].kind] || a.m[0].cost - b.m[0].cost);
  const near = ranked[0];
  if (near && near.m[0].kind === 'contrast') {
    const heardWord = words(top.text).find((w) => classify(pronounce(words(near.t.word)[0] || '').prons[0], pronounce(w).prons[0]).kind === 'contrast');
    const pw = heardWord ? audioProb(opts.acoustic, heardWord, near.t.word) : null;
    if (pw !== null) {
      if (pw >= AUDIO.WRONG) return { outcome: 'wrong', hits: [], heard, aim: near.t.id, contrast: near.m[0].contrasts[0], by: 'audio' };
      const pt = audioProb(opts.acoustic, near.t.word);
      return { outcome: 'unclear', reason: pt !== null && pt >= AUDIO.PERFECT ? 'disagree' : 'unsure', hits: [], heard, aim: near.t.id, contrast: near.m[0].contrasts[0] };
    }
    const want = near.m[0].contrasts.join();
    const support = near.m.filter((x) => x.kind === 'contrast' && x.contrasts.join() === want).length;
    if (strongConf(0.7) || support >= 2) return { outcome: 'wrong', hits: [], heard, aim: near.t.id, contrast: near.m[0].contrasts[0] };
    return { outcome: 'unclear', reason: 'unsure', hits: [], heard, aim: near.t.id, contrast: near.m[0].contrasts[0] };
  }

  // 3b) the text is garbled ("Den", "Then.") but the sounds are clearly the target: partial credit, never Perfect
  const credited = targets.map((t) => ({ t, p: audioProb(opts.acoustic, t.word) })).filter((x) => x.p !== null && x.p >= AUDIO.CREDIT)
    .sort((a, b) => b.p - a.p)[0];
  if (credited) return { outcome: 'hit', hits: [{ id: credited.t.id, grade: 'good', note: 'audio', heardAs: top.text }], heard };

  // 4) an unrelated word: Wrong only on strong evidence (short targets need more)
  const shortest = Math.min(...targets.map((t) => phrasePhones(words(t.word)).prons[0].length));
  const unrelated = guesses.filter((g) => table.every(({ t }) => ['other'].includes(matchGuess(t.word, g.text, t.accept || []).kind))).length;
  const strong = c0 !== null ? strongConf(shortest <= SHORT ? 0.75 : 0.4) : (unrelated >= 2 && !nameLike(top.text));
  if (!targets.length || !strong) return { outcome: 'unclear', reason: 'unsure', hits: [], heard };
  return { outcome: 'wrong', hits: [], heard };
}
