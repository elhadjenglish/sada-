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
    const now = judgeStage(twinStage(c), alts, conf);
    const before = judgeStageLegacy([{ id: 1, word: c.target, accept: c.accept || [] }],
      c.rival ? [{ word: c.rival, accept: [], of: 1, ifOtherHeard: c.rivalRule === 'close' ? 'close' : 'wrong' }] : [], alts, conf);
    return { now: verdictOf(now), before: verdictOf(before), detail: now };
  }
  const t = [{ id: 1, word: c.target, accept: c.accept || [] }];
  const now = judge(t, alts, conf);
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
export function metrics(cases, key) {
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
export const CHECK_ITEMS = [
  { target: 'pull', rival: 'bull', say: 'pull', cat: 'pb' }, { target: 'pull', rival: 'bull', say: 'bull', cat: 'pb' },
  { target: 'pack', rival: 'back', say: 'pack', cat: 'pb' }, { target: 'back', rival: 'pack', say: 'back', cat: 'pb' },
  { target: 'pin', rival: 'bin', say: 'pin', cat: 'pb' }, { target: 'pin', rival: 'bin', say: 'bin', cat: 'pb' },
  { target: 'pen', say: 'pen', cat: 'pb' }, { target: 'paper', say: 'paper', cat: 'pb' },
  { target: 'van', rival: 'fan', say: 'van', cat: 'vf' }, { target: 'van', rival: 'fan', say: 'fan', cat: 'vf' },
  { target: 'view', rival: 'few', say: 'view', cat: 'vf' }, { target: 'very', say: 'very', cat: 'vf' }, { target: 'five', say: 'five', cat: 'vf' },
  { target: 'three', rival: 'tree', say: 'three', cat: 'th' }, { target: 'three', rival: 'tree', say: 'tree', cat: 'th' },
  { target: 'thank', rival: 'tank', say: 'thank', cat: 'th' }, { target: 'thick', rival: 'sick', say: 'thick', cat: 'th' },
  { target: 'think', say: 'think', cat: 'th' }, { target: 'month', say: 'month', cat: 'th' },
  { target: 'tea', say: 'tea', cat: 'short' }, { target: 'cup', say: 'cup', cat: 'short' }, { target: 'bus', say: 'bus', cat: 'short' },
  { target: 'egg', say: 'egg', cat: 'short' }, { target: 'ship', say: 'ship', cat: 'similar' }, { target: 'seat', say: 'seat', cat: 'similar' },
  { target: "I'm proud of you", say: "I'm proud of you", cat: 'phrase' }, { target: "don't worry", say: "don't worry", cat: 'phrase' },
  { target: 'vegetable', say: 'vegetable', cat: 'long' }, { target: 'comfortable', say: 'comfortable', cat: 'long' },
  { target: 'pen', say: 'banana', cat: 'unrelated' },
].map((x, i) => ({ ...x, n: i + 1, mode: x.rival ? 'twins' : 'free', said: x.say === x.target ? 'target' : 'wrong' }));
