// Measuring recognition: judges recorded recogniser output with the CURRENT judge and the judge as it was before the
// recognition update, and computes the same metrics for both. Used by scripts/recognition-benchmark.mjs (simulated
// test set) and by the on-phone Speech check (real speech).
import { judge } from './rush.js';
import { judgeStage } from './worlds.js';
import { judgeLegacy, judgeStageLegacy } from './judgeLegacy.js';
import { pronounce } from './lexicon.js';
import { words, audioProb, audioDelta } from './pronounce.js';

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
    const now = judgeStage(twinStage(c), alts, conf, c.ac, c.snr, c.pk);
    const before = judgeStageLegacy([{ id: 1, word: c.target, accept: c.accept || [] }],
      c.rival ? [{ word: c.rival, accept: [], of: 1, ifOtherHeard: c.rivalRule === 'close' ? 'close' : 'wrong' }] : [], alts, conf);
    return { now: verdictOf(now), before: verdictOf(before), detail: now };
  }
  const t = [{ id: 1, word: c.target, accept: c.accept || [] }];
  const now = judge(t, alts, conf, { acoustic: c.ac, snr: c.snr, phonemes: c.pk });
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
export const judgeAttempt = (item, a) => judgeBoth({ ...item, alts: a.alts || [], conf: a.conf || [], ac: a.ac, snr: a.snr, pk: a.pk });

/** Median of numbers (null if none). */
export const median = (xs) => { const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };

/* ------------------------------------------------- the on-phone Speech check: recordings for a real benchmark */
// Every attempt gets a label before the microphone opens; the app stores it WITH that recording, and the judgement is
// added to the same recording later, so a WAV never has to be matched to an attempt afterwards.
// The audio scores are raw: each candidate's model score normalised within its candidate group (they sum to 1 over the
// group). They are NOT calibrated probabilities, so they are exported as rawScores and never as percentages.

export const SCORE_KIND = 'relative-raw';

/** target: the learner said the word on screen; rival: its twin on purpose; other: an unrelated word on purpose. */
export const roleOf = (item) => (item.say === item.target ? 'target' : item.rival && item.say === item.rival ? 'rival' : 'other');

/** { w, p } audio scores -> [{ w, score }] (only well-formed entries; -1 = the model could not score the word). */
export const rawScores = (ac) => (Array.isArray(ac) ? ac.filter((a) => a && typeof a.w === 'string' && typeof a.p === 'number')
  .map((a) => ({ w: a.w, score: a.p, ...(Number.isFinite(a.ll) ? { ll: a.ll } : {}) })) : []);

/** The label kept with a recording: who/what/which take. take: first | retry | second (phone recogniser, live). */
export function attemptLabel(item, { runId, attemptId, take, tryIndex = 0, retryCause = null, condition = null }) {
  return {
    schema: 1, runId, attemptId, item: item.n, target: item.target, rival: item.rival || null, say: item.say,
    role: roleOf(item), cat: item.cat, mode: item.mode, take, tryIndex, retryCause, condition,
  };
}

const HIT_RULE = {
  '': 'text-exact', 'same-sound': 'text-same-sound', 'audio-unsure': 'text-match-pair-margin-small', unsure: 'text-match-low-confidence',
  clipped: 'text-near', close: 'text-near', second: 'text-second-guess', twin: 'twin-accepted-as-close', audio: 'audio-credit-text-garbled',
};
const UNCLEAR_RULE = {
  disagree: 'text-audio-disagree', 'twin-unsure': 'insufficient-evidence-twin', unsure: 'insufficient-evidence',
  nothing: 'no-transcript', filler: 'filler-only', noisy: 'too-noisy', 'near-unsure': 'near-word-not-credited',
};

/** The rule behind a verdict, from the judge's detail. */
export function reasonOf(detail) {
  if (!detail || !detail.outcome) return 'unknown';
  if (detail.outcome === 'hit') { const n = detail.hits?.[0]?.note ?? ''; return HIT_RULE[n] || `hit-${n}`; }
  if (detail.outcome === 'wrong') {
    return { audio: 'audio-twin-beats-target', 'audio-pair': 'audio-pair-word-beats-target', 'audio-word': 'audio-other-word-fits-far-better' }[detail.by]
      || 'text-heard-other-word';
  }
  return UNCLEAR_RULE[detail.reason] || `unclear-${detail.reason || 'unknown'}`;
}

const norm1 = (t) => { const w = words(String(t || '')); return w.length === 1 ? w[0] : null; };

/** What the transcript and the raw audio scores each pointed at (descriptive only, no thresholds). */
export function evidenceOf(item, transcript, ac) {
  const sc = rawScores(ac).filter((a) => a.score >= 0);
  const top = sc.length >= 2 ? sc.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  const usable = audioProb(ac, item.target, item.target) !== null;
  const tw = norm1(transcript);
  const aw = top ? norm1(top.w) : null;
  return {
    transcriptWord: tw, audioTop: aw, audioTopScore: top ? top.score : null,
    targetScore: (sc.find((a) => norm1(a.w) === norm1(item.target)) || {}).score ?? null,
    audioUsedByJudge: usable,
    agreement: !usable ? 'no-usable-audio' : !tw || !aw ? 'n/a' : tw === aw ? 'agree' : 'disagree',
    // what the judge compares (log-likelihood differences, see pronounce.js): the target against its twin, and the
    // target against the word the engine wrote (0 when it wrote the target)
    pairMargin: item.rival ? round2(audioDelta(ac, item.target, item.rival)) : null,
    gapToHeard: tw ? (tw === norm1(item.target) ? 0 : round2(audioDelta(ac, item.target, tw))) : null,
  };
}
const round2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);

/**
 * One judgement of one attempt, as stored with its recording and in the results.
 * a: { alts, conf, ac, snr, mic, engineMode, asrMs, refereeMs, latencyMs, recId }
 */
export function judgementRecord(item, label, a, { engine, kind = 'live', sessionId = null } = {}) {
  const alts = a.alts || [];
  const hasText = alts.some((x) => String(x).trim());
  const j = hasText ? judgeAttempt(item, a) : null;
  return {
    attemptId: label?.attemptId ?? null, runId: label?.runId ?? null, sessionId, engine, kind, take: label?.take ?? null,
    target: item.target, say: item.say, role: roleOf(item),
    transcript: alts[0] ?? null, alts,
    rawScores: rawScores(a.ac), scoreKind: SCORE_KIND,
    verdict: j ? j.now : null, reason: j ? reasonOf(j.detail) : (engine === 'phone-replay' ? 'phone-replay-empty' : 'no-transcript'),
    evidence: evidenceOf(item, alts[0], a.ac),
    engineMode: a.engineMode ?? null, mic: a.mic ?? null, snrDb: typeof a.snr === 'number' ? a.snr : null,
    asrMs: a.asrMs ?? null, scoreMs: a.refereeMs ?? null, latencyMs: a.latencyMs ?? null, recId: a.recId ?? null,
    // Judge v4: which judge decided, what the accuracy pack found, and its numbers (null = Judge v3.1, no pack)
    judge: j?.detail?.judge === 'v4' ? 'v4' : 'v3.1', why4: j?.detail?.why4 ?? null, tip4: j?.detail?.tip4 ?? null, pk: a.pk ?? null,
  };
}

/* ------------------------------------------------- what the learner actually said (user-confirmed ground truth) */
// For Speech check diagnostics and the benchmark ONLY: never read by the judge, the scores or any game.
//   as-asked  "I said the requested word"  -> said = the requested word (confirmed by the user)
//   other     "I said something else"      -> said = what the user typed
//   unknown   "Not sure"                   -> said = null (unknown, never the requested word)
// Stored as a "truth" line in that recording's own metadata; a correction is a newer line (the latest one counts).

export const TRUTH_STATUS = ['as-asked', 'other', 'unknown'];

/** Can this attempt be labelled? Only a live offline-engine attempt with a recording that produced a transcript. */
export const truthLabelable = (a) => !!(a && a.engine === 'sada' && (a.kind || 'live') === 'live' && a.recId && a.attemptId
  && typeof a.transcript === 'string' && a.transcript.trim() && !String(a.reason || '').startsWith('cancelled'));

/** The ground-truth record for an attempt, or null if the answer isn't usable (e.g. "something else" left empty). */
export function truthRecord(attempt, status, text = '') {
  if (!truthLabelable(attempt) || !TRUTH_STATUS.includes(status)) return null;
  let said = null;
  if (status === 'as-asked') said = attempt.say;
  if (status === 'other') {
    said = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!said) return null;
  }
  return { kind: 'ground-truth', source: 'user', status, said, asked: attempt.say, target: attempt.target,
    attemptId: attempt.attemptId, runId: attempt.runId ?? null, recId: attempt.recId, at: Date.now() };
}
