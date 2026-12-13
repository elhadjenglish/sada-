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
import { applyPhonemes } from './phonemes.js';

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

// The Sada speech engine (Android, offline: Parakeet) scores the AUDIO itself. For the target, its practised pair words
// (twin on screen, one-sound contrasts) and the word it wrote, it sends ac = [{ w, p, ll }]:
//   ll = the word's log-likelihood for this recording (CTC forced choice: decided by the sounds, no language model, no
//        hint). Only DIFFERENCES between two words mean something: ll(a) - ll(b) is the log of how many times better
//        word a explains the recording than word b. Not a calibrated probability.
//   p  = the word's share within its group (older apps sent only this; two shares of one group still give
//        ll(a) - ll(b) = ln(p(a) / p(b)) when neither was rounded to 0).
// Two kinds of comparison, held to different standards:
//   pair margin  ll(target) - ll(pair word), where the pair words were chosen BEFORE listening (the twin on screen and
//                the target's one-sound contrasts, e.g. [thank, tank, sank]): a fair test of the practised contrast,
//                whatever the engine wrote;
//   word gap     ll(target) - ll(word the engine wrote), when that word is not one of the pair words: the engine
//                picked it as its best guess out of everything it could have written, so it beats the target by
//                construction (the "circular" evidence of the 7 Dec 2026 rules: "Ben." for pin with a 0.994 share,
//                "Then" for van with 0.998). Small = the target is still a fair reading (a recognition slip); only a
//                much larger gap than a pair margin counts as "it really sounded like another word".
// Cut-offs (natural log), chosen on the development recordings (Speech check runs of 8 Dec 2026 18:00 and 19:54, and
// the confirmed "vain" / "fun" / "sheep" takes of that morning), never on the evaluation run (18:54):
//   PERFECT_MARGIN 4.6 (100x)  Perfect needs the target to beat every practised pair word by this much. Real "tree"
//                              takes scored +3.1..+3.4 for "three" (the model leans to "three"), real "three" +8.2..+8.6.
//   WRONG_MARGIN   3.9 (50x)   a pair word chosen before listening beats the target by this much: a real contrast
//                              mistake (the same 0.98 two-word level as before, now never inflated by the written word).
//   WORD_GAP       6   (400x)  another word explains the recording this much better. Until 11 Dec 2026 this was a
//                              Wrong; it no longer is (Judge v3.1). On real attempts at the lesson word the recogniser
//                              kept preferring the same wrong words by more than this ("Then" for van, "Tall"/"Cool"
//                              for pull, "Visible" for vegetable): 8 of 81 correct attempts on 11 Dec and 10 of 81 on
//                              9 Dec were marked Wrong, most of them this way. A word the recogniser came up with by
//                              itself now gives Unclear; a Wrong needs a pair word chosen before listening. The gap is
//                              still used to check that such a pair word is a fair reading of the recording.
//   NEAR_GAP       2.5 (12x)   a real near word ("vain" for van -3.0) explains it this much better: not credited as
//                              Close ("Pool." for pull -0.8..-1.9 and "Pan." for pen -1.3 still are).
//   CREDIT_GAP     3   (20x)   garbled text ("Cp.", "Thankink.") but the target is within this of what was heard and
//                              wins its pairs: Close.
// Anything in between is "not sure": a recognition doubt never becomes a Wrong.
// Judge v3 (11 Dec 2026) keeps these cut-offs unchanged. What changed is WHAT is compared: the practised pair words now
// include the target's accent variants (accentVariants, below: "fife", "shib", "tink", "i'm broud of you"), phrases are
// scored whole, and the engine's word score sums over every way to write a word (see ParakeetScorer.wordLogProb).
// On the development recordings the target-vs-variant margin separated real attempts from deliberate mistakes with an
// AUC of 0.92 at these same cut-offs; slowed copies of the audio (0.85x, 0.70x) separated them no better (0.90, 0.90).
export const AUDIO = { PERFECT_MARGIN: 4.6, WRONG_MARGIN: 3.9, WORD_GAP: 6, NEAR_GAP: 2.5, CREDIT_GAP: 3 };
// Contrasts the audio may decide. V/F was left out on synthetic speech (near chance there); on real recordings the
// pair margin separated van/fan and view/few as cleanly as p/b (development runs), so it is in.
export const AUDIO_CONTRASTS = new Set(['p/b', 'th', 'v/f']);
const firstPron = (w) => pronounce(words(w)[0] || '').prons[0];
/** True when the audio may compare [word] with [target]: not a difference in a contrast the audio can't judge. */
function audioUsable(target, word) {
  if (!target || words(target).join(' ') === words(word).join(' ')) return true;
  const c = classify(firstPron(target), firstPron(word));
  return !(c.kind === 'contrast' && c.contrasts.length && c.contrasts.every((x) => !AUDIO_CONTRASTS.has(x)));
}
const acEntry = (ac, word) => {
  if (!Array.isArray(ac)) return null;
  const key = words(word).join(' ');
  return key ? ac.find((x) => x && typeof x.w === 'string' && words(x.w).join(' ') === key) || null : null;
};
/** ll(a) - ll(b) for this recording, or null when the engine didn't score both (or only as unusable shares). */
export function audioDelta(ac, a, b) {
  const ea = acEntry(ac, a); const eb = acEntry(ac, b);
  if (!ea || !eb || ea === eb) return null;
  if (Number.isFinite(ea.ll) && Number.isFinite(eb.ll)) return ea.ll - eb.ll;
  if (typeof ea.p === 'number' && typeof eb.p === 'number' && ea.p > 0 && eb.p > 0) return Math.log(ea.p / eb.p);
  return null;
}
/** The target's practised pair words (twins on screen, one-sound contrasts) that the engine scored. */
function pairWordsOf(ac, target, rivalWords = []) {
  const t = words(target).join(' ');
  const want = new Set([...rivalWords, ...contrastWords(target), ...accentVariants(target)].map((w) => words(w).join(' ')));
  return [...want].filter((w) => w && w !== t && acEntry(ac, w) && audioUsable(target, w));
}
/** The smallest pair margin of [target] (the closest practised pair word), or null. */
function pairMargin(ac, target, rivalWords) {
  let m = null; let by = null;
  for (const w of pairWordsOf(ac, target, rivalWords)) {
    const d = audioDelta(ac, target, w);
    if (d !== null && (m === null || d < m)) { m = d; by = w; }
  }
  return { margin: m, by };
}
/**
 * Kept for display (Speech check evidence): the share of [word] among the usable scored words for [target]. The judge
 * does not use it.
 */
export function audioProb(ac, word, target = word) {
  if (!Array.isArray(ac)) return null;
  const scored = ac.filter((x) => x && typeof x.w === 'string' && typeof x.p === 'number' && x.p >= 0 && audioUsable(target, x.w));
  if (scored.length < 2) return null;
  const key = words(word).join(' ');
  const e = scored.find((x) => words(x.w).join(' ') === key);
  if (!e) return null;
  const z = scored.reduce((a, x) => a + x.p, 0);
  return z > 0 ? Math.round((e.p / z) * 1000) / 1000 : null;
}

// Words that differ from a target only by a practised contrast (pen -> ben, three -> tree): the engine scores the
// target against these.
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

// Accent variants: how an Arabic-speaking learner typically mispronounces a word, WRITTEN so the engine can score it
// ("five" -> "fife", "ship" -> "shib", "think" -> "tink"/"sink", "I'm proud of you" -> "I'm broud of you"). Arabic has
// no /p/ and no /v/, and many dialects say /t/ or /s/ for "th" and /d/ or /z/ for the voiced "th". The variants are
// chosen BEFORE listening (from the target alone), so comparing the target with them is a fair forced choice decided
// by the sounds, like the practised pair words. Most are not real words: that is the point, the recogniser's text turns
// "fife" back into "five", the audio scores don't. Only the letters that really spell the sound are changed: the
// number of letter groups must match the number of those sounds in the target's pronunciation ("psychology" has a
// silent p, "phone" has no p), otherwise that sound is left alone.
const ACCENT = [
  { ph: ['P'], re: /p+(?!h)/g, to: ['b'] },
  { ph: ['V'], re: /v+/g, to: ['f'] },
  { ph: ['TH', 'DH'], re: /th/g, to: { TH: ['t', 's'], DH: ['d', 'z'] } },
];
const FUNCTION_WORDS = new Set(['a', 'an', 'the', 'of', 'to', 'i', "i'm", 'am', 'is', 'it', 'you', 'do', 'not', "don't", 'and', 'or', 'in', 'on', 'at', 'my', 'your', 'this', 'that', 'there', 'they', 'with', 'for', 'be']);
const MAX_VARIANTS = 6;
function wordVariants(w) {
  const pron = pronounce(w);
  if (!pron.known || !/^[a-z']+$/.test(w)) return []; // only words whose sounds are known for sure
  const p = pron.prons[0];
  const out = [];
  for (const rule of ACCENT) {
    const sounds = p.filter((ph) => rule.ph.includes(ph));
    const spots = [...w.matchAll(rule.re)];
    if (!sounds.length || spots.length !== sounds.length) continue;
    const alts = spots.map((m, i) => (Array.isArray(rule.to) ? rule.to : rule.to[sounds[i]] || []));
    const swap = (pick) => { // pick: index -> replacement or null
      let s = ''; let at = 0;
      spots.forEach((m, i) => { s += w.slice(at, m.index) + (pick(i) ?? m[0]); at = m.index + m[0].length; });
      return s + w.slice(at);
    };
    // each spot on its own, then every spot at once (learners usually swap the sound throughout the word)
    spots.forEach((m, i) => alts[i].forEach((a) => out.push(swap((j) => (j === i ? a : null)))));
    if (spots.length > 1) alts[0].forEach((a, k) => out.push(swap((j) => alts[j][Math.min(k, alts[j].length - 1)])));
  }
  const same = (v) => pronounce(v).known && pronounce(v).prons.some((q) => q.join(' ') === p.join(' ')); // a homophone is no mistake
  return [...new Set(out)].filter((v) => v !== w && v !== `${w}s` && !same(v));
}
export function accentVariants(target) {
  const ws = norm(target).split(' ').filter(Boolean); // contractions kept as written: "i'm broud of you"
  if (!ws.length) return [];
  if (ws.length === 1) return wordVariants(ws[0]).slice(0, MAX_VARIANTS);
  // a phrase: the same phrase with one content word mispronounced ("a biece of cake")
  const out = [];
  ws.forEach((w, i) => { if (!FUNCTION_WORDS.has(w)) wordVariants(w).forEach((v) => out.push([...ws.slice(0, i), v, ...ws.slice(i + 1)].join(' '))); });
  return out.slice(0, MAX_VARIANTS);
}
/** The written form the engine scores for a target: the phrase as said (contractions kept: "i'm proud of you"). */
const spoken = (w) => norm(w);

/**
 * What the Sada engine should be ready to score while the learner speaks: one group per target, [target, its twin on
 * screen, its contrast words, its accent variants]. Phrases are scored whole. Groups with nothing to compare are left
 * out. At most 6 groups of 8.
 */
export const GROUP_MAX = 8;
export function listenCandidates(targets, rivals = []) {
  const groups = [];
  for (const t of targets) {
    const n = words(t.word).length;
    if (!n) continue;
    const g = new Set([n === 1 ? words(t.word)[0] : spoken(t.word)]);
    rivals.filter((d) => d.of === t.id).forEach((d) => { if (words(d.word).length === 1) g.add(words(d.word)[0]); });
    contrastWords(t.word).forEach((w) => g.add(w));
    accentVariants(t.word).forEach((w) => g.add(w));
    if (g.size > 1) groups.push([...g].slice(0, GROUP_MAX));
  }
  return groups.slice(0, 6);
}

const SHORT = 3; // targets of 3 phonemes or fewer ("pen", "tea", "pull") are where recognisers guess most

/**
 * Judges recogniser guesses against the words on screen.
 * targets: [{ id, word, accept? }]
 * opts.rivals: twin decoys on screen [{ word, accept?, of: targetId, ifOtherHeard: 'wrong'|'close' }]
 * opts.acoustic: the Sada engine's audio scores [{ w, p, ll }] (see above), or nothing
 * opts.snr: speech-to-noise ratio of the recording in dB (Sada engine), or nothing
 * opts.phonemes: the accuracy pack's numbers for this recording (phonemes.js), or nothing (= Judge v3.1)
 * Returns { outcome: 'hit'|'wrong'|'unclear', hits: [{ id, grade: 'perfect'|'good', note, heardAs }], heard,
 *           reason, aim?, twinOf?, contrast?, by? }
 *   reason (for 'unclear'): 'nothing' | 'filler' | 'unsure' | 'twin-unsure' | 'disagree' | 'near-unsure' | 'noisy'
 *   by (for 'wrong'): 'audio-pair' (the practised pair word won clearly) | 'audio-word' (a real other word explains
 *     the recording far better) | 'audio' (Twins: the twin was written and won its pair) | absent (text rules)
 *   aim: the target the answer was most likely meant for (wrong answers are counted against it)
 *   contrast: the practised sound that was heard wrong ('p/b', 'v/f', 'th')
 */
export const NOISY_SNR = 6; // dB: speech barely above the room noise (reported by the Sada engine)

export function evaluate(targets, alts, conf = [], opts = {}) {
  let r = evaluateText(targets, alts, conf, opts);
  // a recording that is mostly noise can't prove a mistake
  if (r.outcome === 'wrong' && typeof opts.snr === 'number' && opts.snr < NOISY_SNR) {
    r = { outcome: 'unclear', reason: 'noisy', hits: [], heard: r.heard, aim: r.aim };
  }
  // Judge v4: the accuracy pack's phoneme numbers, when the phone sent them (see phonemes.js). Without: Judge v3.1.
  return opts.phonemes ? applyPhonemes(r, targets, opts) : r;
}

const contrastOf = (a, b) => classify(firstPron(a), firstPron(b)).contrasts[0];
const wordLike = (w) => /^[a-z']{2,}$/.test(w) && /[aeiouy]/.test(w);

function evaluateText(targets, alts, conf = [], opts = {}) {
  const rivals = opts.rivals || [];
  const ac = opts.acoustic;
  const heard = (alts || [])[0] ? String(alts[0]).trim() : '';
  const guesses = distinctGuesses(alts);
  if (!guesses.length || !words(alts[0]).length) return { outcome: 'unclear', reason: 'nothing', hits: [], heard };
  if (words(alts[0]).every((w) => FILLERS.has(w))) return { outcome: 'unclear', reason: 'filler', hits: [], heard };
  const c0 = confOf(conf[0]);
  const top = guesses[0];
  const topWords = words(top.text);
  const heardWord = topWords.length === 1 ? topWords[0] : null;           // the engine's single written word, if any
  // a pronounceable word ("then", "vain", "Bom"), not a fragment ("Cp", "Mth", "V"): the app's lexicon is no English
  // dictionary ("then" is not in it), so this is decided by shape and the audio gap does the rest
  const heardWordLike = !!heardWord && wordLike(heardWord);
  const rivalWordsOf = (t) => rivals.filter((d) => d.of === t.id).map((d) => d.word);
  const gapOf = (t) => (heardWord ? audioDelta(ac, t.word, heardWord) : null);

  const table = targets.map((t) => ({ t, m: guesses.map((g) => matchGuess(t.word, g.text, t.accept || [])) }));
  const topSame = table.filter((r) => r.m[0].kind === 'same');

  // 1) hits
  const hits = [];
  let disagree = null;
  let nearDoubt = null; // a real near word that explains the recording clearly better than the target
  for (const { t, m } of table) {
    const m0 = m[0];
    if (m0.kind === 'same') {
      const { margin } = pairMargin(ac, t.word, rivalWordsOf(t));
      if (margin !== null && margin < 0) { disagree = disagree || t; continue; } // the text says target, the sounds favour its pair
      const audioUnsure = margin !== null && margin < AUDIO.PERFECT_MARGIN;
      const unsure = (c0 !== null && c0 < 0.5) || audioUnsure;
      hits.push({ id: t.id, grade: unsure ? 'good' : 'perfect', note: unsure ? (audioUnsure ? 'audio-unsure' : 'unsure') : (m0.spelled ? '' : 'same-sound') });
      continue;
    }
    if (m0.kind === 'near') {
      // a REAL different word one sound away ("vain" for van, "sheep" for ship): credit only if the target is still a fair reading
      const g = !m0.clipped && heardWordLike ? gapOf(t) : null;
      if (g !== null && g <= -AUDIO.NEAR_GAP) { nearDoubt = nearDoubt || { t, g }; continue; }
      hits.push({ id: t.id, grade: 'good', note: m0.clipped ? 'clipped' : 'close', heardAs: top.text });
      continue;
    }
    if (topSame.length) continue; // the top guess is another word on screen: no second-guess credit
    const k = m.findIndex((x, i) => i > 0 && (x.kind === 'same' || x.kind === 'near'));
    if (k < 0) continue;
    const rivalTop = rivals.some((d) => d.of === t.id && ['same'].includes(matchGuess(d.word, top.text, d.accept || []).kind));
    if (rivalTop) continue; // the twin is the top guess: a lower guess of the target is not credit (see 2)
    // a lower guess counts only if the recogniser was torn between similar sounds, never next to an unrelated word
    const related = m0.kind === 'contrast' || m0.ratio <= 0.5;
    if (related) hits.push({ id: t.id, grade: 'good', note: 'second', heardAs: top.text });
  }
  if (hits.length) return { outcome: 'hit', hits, heard };
  if (disagree) return { outcome: 'unclear', reason: 'disagree', hits: [], heard, aim: disagree.id };
  if (nearDoubt) {
    // even far apart, another word that was NOT chosen before listening is never a Wrong (see WORD_GAP)
    return { outcome: 'unclear', reason: 'near-unsure', hits: [], heard, aim: nearDoubt.t.id };
  }

  const strongConf = (min) => c0 !== null && c0 >= min;
  if (c0 !== null && c0 < 0.4) return { outcome: 'unclear', reason: 'unsure', hits: [], heard };

  // 2) its twin was heard (Worlds Twins)
  for (const d of rivals) {
    const t = targets.find((x) => x.id === d.of);
    if (!t || matchGuess(d.word, top.text, d.accept || []).kind !== 'same') continue;
    const contrast = contrastOf(t.word, d.word);
    if (d.ifOtherHeard === 'close') return { outcome: 'hit', hits: [{ id: t.id, grade: 'good', note: 'twin', heardAs: d.word }], heard };
    const dl = audioDelta(ac, t.word, d.word);
    if (dl !== null) { // the sounds decide whether the text's "twin" is a real mistake
      if (dl <= -AUDIO.WRONG_MARGIN) return { outcome: 'wrong', hits: [], heard, twinOf: t.id, aim: t.id, contrast, by: 'audio' };
      return { outcome: 'unclear', reason: dl >= 0 ? 'disagree' : 'twin-unsure', hits: [], heard, aim: t.id, contrast };
    }
    // text only (the phone's recogniser): when the target is among its guesses too, the recogniser was torn, so
    // Wrong needs a confident top guess
    const targetAmong = guesses.some((g) => ['same', 'near'].includes(matchGuess(t.word, g.text, t.accept || []).kind));
    const support = guesses.filter((g) => {
      const toRival = matchGuess(d.word, g.text, d.accept || []).kind;
      const toTarget = matchGuess(t.word, g.text, t.accept || []).kind;
      return (toRival === 'same' || toRival === 'near') && toTarget !== 'same' && toTarget !== 'near';
    }).length;
    const sure = targetAmong ? strongConf(0.8) : (strongConf(0.7) || support >= 2);
    if (sure) return { outcome: 'wrong', hits: [], heard, twinOf: t.id, aim: t.id, contrast };
    return { outcome: 'unclear', reason: 'twin-unsure', hits: [], heard, aim: t.id, contrast };
  }

  // 3) the closest word on screen
  const ranked = [...table].sort((a, b) => RANK[a.m[0].kind] - RANK[b.m[0].kind] || a.m[0].cost - b.m[0].cost);
  const near = ranked[0];
  if (near && near.m[0].kind === 'contrast') {
    const t = near.t;
    const cw = words(top.text).find((w) => classify(pronounce(words(t.word)[0] || '').prons[0], pronounce(w).prons[0]).kind === 'contrast');
    const audio = audioVerdict(t, cw);
    if (audio) return audio;
    if (ac && Array.isArray(ac) && ac.length) {
      return { outcome: 'unclear', reason: 'unsure', hits: [], heard, aim: t.id, contrast: near.m[0].contrasts[0] };
    }
    const want = near.m[0].contrasts.join();
    const support = near.m.filter((x) => x.kind === 'contrast' && x.contrasts.join() === want).length;
    if (strongConf(0.7) || support >= 2) return { outcome: 'wrong', hits: [], heard, aim: t.id, contrast: near.m[0].contrasts[0] };
    return { outcome: 'unclear', reason: 'unsure', hits: [], heard, aim: t.id, contrast: near.m[0].contrasts[0] };
  }

  // the engine's audio scores, whatever it wrote: a practised pair word (twin, contrast word or accent variant, all
  // chosen before listening) that clearly beat the target and is itself a fair reading of the recording. A word the
  // recogniser came up with by itself is never enough for a Wrong (see WORD_GAP).
  function audioVerdict(t, word) {
    const w = word || heardWord;
    const { margin, by } = pairMargin(ac, t.word, rivalWordsOf(t));
    if (margin !== null && margin <= -AUDIO.WRONG_MARGIN) {
      const fair = !w || audioDelta(ac, by, w) === null || audioDelta(ac, by, w) > -AUDIO.WORD_GAP;
      if (fair) return { outcome: 'wrong', hits: [], heard, aim: t.id, contrast: contrastOf(t.word, by), by: 'audio-pair', heardAs: by };
    }
    return null;
  }

  // 3a) a garbled or unrelated text, but the sounds clearly say the practised pair word / another real word
  if (targets.length === 1) {
    const audio = audioVerdict(targets[0], null);
    if (audio) return audio;
  }

  // 3b) the text is garbled ("Cp.", "Thankink.") but the target is still a fair reading of the sounds and beats its
  // pair words: partial credit, never Perfect
  if (heardWord) {
    for (const t of targets) {
      const g = gapOf(t);
      if (g === null || g < -AUDIO.CREDIT_GAP) continue;
      const { margin } = pairMargin(ac, t.word, rivalWordsOf(t));
      if (margin !== null && margin < 0) continue;
      return { outcome: 'hit', hits: [{ id: t.id, grade: 'good', note: 'audio', heardAs: top.text }], heard };
    }
  }

  // 4) an unrelated word: Wrong only on strong evidence (short targets need more)
  const shortest = Math.min(...targets.map((t) => phrasePhones(words(t.word)).prons[0].length));
  const unrelated = guesses.filter((g) => table.every(({ t }) => ['other'].includes(matchGuess(t.word, g.text, t.accept || []).kind))).length;
  const strong = c0 !== null ? strongConf(shortest <= SHORT ? 0.75 : 0.4) : (unrelated >= 2 && !nameLike(top.text));
  if (!targets.length || !strong) return { outcome: 'unclear', reason: 'unsure', hits: [], heard };
  return { outcome: 'wrong', hits: [], heard };
}
