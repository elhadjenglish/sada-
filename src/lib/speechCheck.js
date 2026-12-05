// Measuring recognition: judges recorded recogniser output with the CURRENT judge and the judge as it was before the
// recognition update, and computes the same metrics for both. Used by scripts/recognition-benchmark.mjs (simulated
// test set) and by the on-phone Speech check (real speech).
import { judge } from './rush.js';
import { judgeStage } from './worlds.js';
import { judgeLegacy, judgeStageLegacy } from './judgeLegacy.js';
import { pronounce } from './lexicon.js';
import { words } from './pronounce.js';

/** perfect | close | wrong | unclear */
export const verdictOf = (r) => (r.outcome === 'hit' ? (r.hits[0]?.grade === 'perfect' ? 'perfect' : 'close') : r.outcome);

/** A Worlds stage holding one target (and its twin falling beside it), as judgeStage sees it. */
function twinStage(c) {
  const words = [{ id: 1, word: c.target, y: 0.4, item: { key: 'k', accept: c.accept || [], twin: c.rival ? { ifOtherHeard: c.rivalRule === 'close' ? 'close' : 'wrong' } : null } }];
  if (c.rival) words.push({ id: 2, decoy: true, of: 1, word: c.rival, accept: [], y: 0.4 });
  return { words };
}

/** Judges one recorded attempt the new way and the old way. c: { target, accept?, rival?, rivalRule?, mode, alts, conf } */
export function judgeBoth(c) {
  const alts = c.alts || [], conf = c.conf || [];
  if (c.mode === 'twins') {
    const now = judgeStage(twinStage(c), alts, conf, c.ac, c.snr);
    const before = judgeStageLegacy([{ id: 1, word: c.target, accept: c.accept || [] }],
      c.rival ? [{ word: c.rival, accept: [], of: 1, ifOtherHeard: c.rivalRule === 'close' ? 'close' : 'wrong' }] : [], alts, conf);
    return { now: verdictOf(now), before: verdictOf(before), detail: now };
  }
  const t = [{ id: 1, word: c.target, accept: c.accept || [] }];
  const now = judge(t, alts, conf, { acoustic: c.ac, snr: c.snr });
  return { now: verdictOf(now), before: verdictOf(judgeLegacy(t, alts, conf)), detail: now };
}

const hit = (v) => v === 'perfect' || v === 'close';
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
const phones = (t) => words(t).reduce((n, w) => n + pronounce(w).prons[0].length, 0);

/**
 * Metrics over judged cases. key: 'now' | 'before'. Each case needs said: target|close|wrong|noise|unverifiable.
 *   correctRecognition  correct (or Close-by-design) utterances that scored
 *   falseRejection      correct utterances that got Wrong (a penalty for saying it right)
 *   notJudged           correct utterances answered "not sure, say it again" (no points, no penalty)
 *   falseAcceptance     wrong utterances that scored
 *   errorDetection      wrong utterances that got Wrong
 *   minimalPairs        Twins: right decision (correct -> scored, twin -> Wrong)
 *   shortWords          words of 3 sounds or fewer: right decision
 *   unverifiablePenalty one unconfident guess -> Wrong (we can't know what was said: should be 0)
 *   noisePenalty        noise -> Wrong (should be 0)
 */
export function metrics(all, key) {
  const cases = all.filter((c) => c[key]); // only the cases this engine answered
  const v = (c) => c[key];
  const good = cases.filter((c) => c.said === 'target' || c.said === 'close');
  const bad = cases.filter((c) => c.said === 'wrong');
  const right = (c) => ((c.said === 'wrong') ? v(c) === 'wrong' : hit(v(c)));
  const pairs = cases.filter((c) => c.mode === 'twins' && ['target', 'wrong'].includes(c.said));
  const short = cases.filter((c) => phones(c.target) <= 3 && ['target', 'close', 'wrong'].includes(c.said));
  const unver = cases.filter((c) => c.said === 'unverifiable');
  const noise = cases.filter((c) => c.said === 'noise');
  return {
    n: cases.length,
    correctRecognition: pct(good.filter((c) => hit(v(c))).length, good.length),
    falseRejection: pct(good.filter((c) => v(c) === 'wrong').length, good.length),
    notJudged: pct(good.filter((c) => v(c) === 'unclear').length, good.length),
    falseAcceptance: pct(bad.filter((c) => hit(v(c))).length, bad.length),
    errorDetection: pct(bad.filter((c) => v(c) === 'wrong').length, bad.length),
    minimalPairs: pct(pairs.filter(right).length, pairs.length),
    shortWords: pct(short.filter(right).length, short.length),
    unverifiablePenalty: pct(unver.filter((c) => v(c) === 'wrong').length, unver.length),
    noisePenalty: pct(noise.filter((c) => v(c) === 'wrong').length, noise.length),
  };
}

/** Judges a list of cases both ways and returns them with { now, before } verdicts. */
export const judgeAll = (cases) => cases.map((c) => ({ ...c, ...judgeBoth(c), detail: undefined }));

/* ------------------------------------------------- the on-phone Speech check: what to say */

// target: the word on screen. say: what to say (the target, or its twin ON PURPOSE to test false acceptance).
// Covers: egg, pull/bull, pack/back, pin/bin, pen/Ben, van/fan, view/few, three/tree, thank/tank, thick/sick,
// short common words, longer words and phrases.
const T = (target, say, cat, rival) => ({ target, say, cat, rival });
export const CHECK_ITEMS = [
  T('pull', 'pull', 'pb', 'bull'), T('pull', 'bull', 'pb', 'bull'), T('pack', 'pack', 'pb', 'back'), T('pack', 'back', 'pb', 'back'),
  T('pin', 'pin', 'pb', 'bin'), T('pin', 'bin', 'pb', 'bin'), T('pen', 'pen', 'pb'), T('pen', 'ben', 'pb'),
  T('van', 'van', 'vf', 'fan'), T('van', 'fan', 'vf', 'fan'), T('view', 'view', 'vf', 'few'), T('view', 'few', 'vf', 'few'),
  T('very', 'very', 'vf'), T('five', 'five', 'vf'),
  T('three', 'three', 'th', 'tree'), T('three', 'tree', 'th', 'tree'), T('thank', 'thank', 'th', 'tank'), T('thank', 'tank', 'th', 'tank'),
  T('thick', 'thick', 'th', 'sick'), T('thick', 'sick', 'th', 'sick'), T('think', 'think', 'th'), T('month', 'month', 'th'),
  T('egg', 'egg', 'short'), T('tea', 'tea', 'short'), T('cup', 'cup', 'short'), T('bus', 'bus', 'short'), T('go', 'go', 'short'), T('map', 'map', 'short'),
  T('ship', 'ship', 'similar'), T('seat', 'seat', 'similar'),
  T("I'm proud of you", "I'm proud of you", 'phrase'), T("don't worry", "don't worry", 'phrase'), T('a piece of cake', 'a piece of cake', 'phrase'),
  T('vegetable', 'vegetable', 'long'), T('comfortable', 'comfortable', 'long'), T('environment', 'environment', 'long'),
  T('pen', 'banana', 'unrelated'),
].map((x, i) => ({ ...x, n: i + 1, mode: x.rival ? 'twins' : 'free', said: x.say === x.target ? 'target' : 'wrong' }));

/** Judges one attempt (what an engine returned for a card): { now, before } verdicts. */
export const judgeAttempt = (item, a) => judgeBoth({ ...item, alts: a.alts || [], conf: a.conf || [], ac: a.ac, snr: a.snr });

/** Median of numbers (null if none). */
export const median = (xs) => { const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
