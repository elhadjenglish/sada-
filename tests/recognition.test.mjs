import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, newGame, applySpeech, classifyNativeError, classifyWebError, unclearText, STARTER } from '../src/lib/rush.js';
import { judgeStage, applyStage } from '../src/lib/worlds.js';
import { replayDuel } from '../src/lib/battle.js';
import { evaluate, classify, matchGuess, words } from '../src/lib/pronounce.js';
import { pronounce, g2p } from '../src/lib/lexicon.js';
import { CONTENT } from '../src/lib/worldsContent.js';
import { createSessionGate, WATCHDOG_MS, AFTER_SPEECH_MS } from '../src/lib/rushVoice.js';
import { CORPUS } from './fixtures/recognition-corpus.mjs';
import { judgeAll, metrics, CHECK_ITEMS, verdictOf } from '../src/lib/speechCheck.js';

const T = (w, accept) => [{ id: 1, word: w, accept }];
const v = (r) => verdictOf(r);
const twin = (target, rival, alts, conf = [], rule = 'wrong') => evaluate(T(target), alts, conf, { rivals: [{ word: rival, of: 1, ifOtherHeard: rule }] });

/* ------------------------------------------------------------ phonemes */

test('every word the game asks for has an exact pronunciation (no letter-rule guess)', () => {
  const all = new Set();
  const add = (t) => words(t).forEach((w) => all.add(w));
  Object.values(STARTER).flat().forEach(add);
  const json = JSON.stringify(CONTENT);
  for (const m of json.matchAll(/"(?:en|decoy)":"([^"]+)"/g)) add(m[1]);
  for (const m of json.matchAll(/"accept":\[([^\]]*)\]/g)) (m[1].match(/"([^"]+)"/g) || []).forEach((x) => add(x.slice(1, -1)));
  const missing = [...all].filter((w) => /^[a-z']+$/.test(w) && !pronounce(w).known);
  assert.ok(all.size > 200);
  assert.deepEqual(missing, []);
});

test('phoneme comparison: the practised contrasts are named, vowels are near, others are other', () => {
  const p = (w) => pronounce(w).prons[0];
  assert.deepEqual(classify(p('pen'), p('ben')).contrasts, ['p/b']);
  assert.equal(classify(p('pull'), p('bull')).kind, 'contrast');
  assert.deepEqual(classify(p('van'), p('fan')).contrasts, ['v/f']);
  assert.deepEqual(classify(p('three'), p('tree')).contrasts, ['th']);
  assert.deepEqual(classify(p('think'), p('sink')).contrasts, ['th']);
  assert.equal(classify(p('ship'), p('sheep')).kind, 'near');
  assert.equal(classify(p('pen'), p('penn')).kind, 'same');
  assert.equal(classify(p('pull'), p('ben')).kind, 'other');
  assert.equal(classify(p('vegetable'), pronounce('vegetables').prons[0]).kind, 'near'); // plural -s: Close at most
  assert.deepEqual(g2p('splash'), ['S', 'P', 'L', 'AE', 'SH']);
});

test('digits, homophones, contractions and split words are the same word', () => {
  for (const [t, a] of [['three', '3'], ['five', '5'], ['seven', '7'], ['thousand', '1000'], ['sixth', '6th'], ['pen', 'Penn'], ['tea', 'T'], ['week', 'weak']]) {
    assert.equal(v(judge(T(t), [a], [0.9])), 'perfect', `${a} for ${t}`);
  }
  assert.equal(v(judge(T("I'm hungry"), ['I am hungry'], [0.9])), 'perfect');
  assert.equal(v(judge(T("don't worry"), ['do not worry'], [0.9])), 'perfect');
  assert.equal(matchGuess('pen', 'a pen').kind, 'same');
});

/* ------------------------------------------------------------ minimal pairs */

test('P/B: correct, torn, the twin said clearly, and the single unconfident guess', () => {
  assert.equal(v(twin('pull', 'bull', ['pull', 'Pull', 'pool'], [0.93])), 'perfect');
  // torn, with the twin on top: not sure (9 Dec 2026). The old partial credit gave Close to a "tree" that was really said
  // (real phone take, 19:54 run: ['tree', 'three', '3']); from the text alone the two cases are the same
  assert.equal(v(twin('pull', 'bull', ['bull', 'pull', 'Bull'], [0.55])), 'unclear');
  const clear = twin('pull', 'bull', ['bull', 'Bull', 'bowl'], [0.9]);
  assert.equal(clear.outcome, 'wrong'); assert.equal(clear.twinOf, 1); assert.equal(clear.contrast, 'p/b');
  const one = twin('pull', 'bull', ['bull'], []);
  assert.equal(one.outcome, 'unclear'); assert.equal(one.reason, 'twin-unsure'); // one guess, no confidence: can't know
  assert.equal(v(judge(T('pen'), ['Ben', 'been', 'bin'], [])), 'wrong'); // several guesses agree on B: real evidence
  assert.equal(judge(T('pen'), ['Ben', 'been'], []).contrast, 'p/b');
  assert.equal(v(judge(T('pen'), ['Ben'], [0.9])), 'wrong'); // confident
  assert.equal(v(judge(T('pen'), ['Ben'], [])), 'unclear'); // the typical name artefact
});

test('V/F and TH: same rules', () => {
  assert.equal(v(twin('van', 'fan', ['fan', 'Fan', 'fun'], [0.87])), 'wrong');
  assert.equal(v(twin('van', 'fan', ['fan', 'van'], [])), 'unclear'); // torn, twin on top: not sure, no penalty
  assert.equal(v(twin('three', 'tree', ['tree', 'three', '3'], [0.708])), 'unclear'); // the real phone take
  assert.equal(v(twin('three', 'tree', ['tree', 'three', '3'], [0.85])), 'wrong');    // a confident recogniser
  assert.equal(v(twin('leave', 'leaf', ['leaf'], [0.9], 'close')), 'close'); // the workbook's "Close (no penalty)" pairs
  assert.equal(v(judge(T('very'), ['ferry', 'fairy'], [0.9])), 'wrong');
  assert.equal(v(twin('three', 'tree', ['tree', 'Tree', 'trees'], [0.9])), 'wrong');
  assert.equal(v(twin('three', 'tree', ['3', 'three', 'tree'], [0.9])), 'perfect');
  assert.equal(v(twin('thank', 'tank', ['tank'], [])), 'unclear');
  assert.equal(v(judge(T('think'), ['sink', 'zinc'], [0.85])), 'wrong');
});

test('short words and similar-sounding words', () => {
  assert.equal(v(judge(T('cup'), ['cop', 'cup'], [0.7])), 'close');
  assert.equal(v(judge(T('ship'), ['sheep'], [0.9])), 'close');
  assert.equal(v(judge(T('egg'), ['egg'], [0.9])), 'perfect');
  assert.equal(v(judge(T('map'), ['Matt'], [])), 'unclear');
  assert.equal(v(judge(T('cup'), ['cake', 'cape'], [0.9])), 'wrong');
});

test('all five guesses: a target hidden behind an unrelated first guess is NOT accepted', () => {
  assert.equal(v(judge(T('banana'), ['pen', 'pan', 'pin', 'Ben', 'banana'], [0.9])), 'wrong');
  assert.equal(v(judge(T('street'), ['banana', 'bandana', 'Ben', 'street'], [0.88])), 'wrong');
  assert.equal(v(judge(T('pen'), ['Ben', 'pen'], [0.6])), 'close'); // torn between similar sounds: partial credit
  // the twin first and confident: the target as a lower guess doesn't rescue it
  assert.equal(v(twin('pull', 'bull', ['bull', 'pull', 'bowl'], [0.86])), 'wrong');
});

test('low confidence, unrelated words, empty results and fillers', () => {
  assert.equal(v(judge(T('pen'), ['pen'], [0.3])), 'close');
  assert.equal(v(judge(T('pen'), ['hello'], [0.3])), 'unclear');
  assert.equal(v(judge(T('pen'), ['hello', 'Hello', 'hallo'], [0.92])), 'wrong');
  assert.equal(v(judge(T('pen'), ['hello', 'hollow'], [])), 'wrong'); // two different guesses agree it wasn't "pen"
  assert.equal(v(judge(T('pen'), ['Kevin'], [])), 'unclear');
  for (const alts of [[], [''], ['   '], ['uh'], ['um'], ['hmm']]) assert.equal(judge(T('pen'), alts, [0.6]).outcome, 'unclear');
  assert.equal(judge(T('pen'), [], []).reason, 'nothing');
  assert.equal(unclearText({ heard: 'Ben', reason: 'unsure' }), '“Ben”? Not sure. Say it again');
  assert.equal(unclearText({ heard: '', reason: 'nothing' }), 'Didn’t catch that, try again');
});

test('phrases: contractions, a little word cut at the start, a wrong content word', () => {
  assert.equal(v(judge(T("I'm proud of you"), ['proud of you'], [0.85])), 'close');
  assert.equal(v(judge(T('a piece of cake'), ['piece of cake'], [0.9])), 'close');
  assert.equal(v(judge(T("don't worry"), ["don't hurry"], [0.9])), 'wrong');
});

test('the target is never needed by the recogniser: judging uses only what it returned', () => {
  // the same guesses give the same verdict whatever else is on screen, except when they match another word
  const a = judge([{ id: 1, word: 'pen' }, { id: 2, word: 'river' }], ['river'], [0.9]);
  assert.deepEqual(a.hits.map((h) => h.id), [2]);
  const b = judge([{ id: 1, word: 'pen' }, { id: 2, word: 'van' }], ['Ben', 'been', 'bin'], []);
  assert.equal(b.outcome, 'wrong'); assert.equal(b.aim, 1); // counted against the word it sounds like
});

/* ------------------------------------------------------------ failures and sessions */

test('recogniser errors are never pronunciation mistakes', () => {
  // network (2, 4), audio (3), server (11), timeout(1) -> technical; no speech / no match / cancelled -> neutral
  assert.deepEqual([1, 2, 3, 4, 11].map(classifyNativeError), ['technical', 'technical', 'technical', 'technical', 'technical']);
  assert.deepEqual([5, 6, 7].map(classifyNativeError), ['neutral', 'neutral', 'neutral']);
  assert.equal(classifyNativeError(9), 'permission');
  assert.deepEqual(['network', 'audio-capture', 'no-speech', 'aborted', 'no-match', 'not-allowed'].map(classifyWebError),
    ['technical', 'technical', 'neutral', 'neutral', 'neutral', 'permission']);
});

function fakeClock() {
  let now = 0; const timers = [];
  return {
    now: () => now,
    setT: (f, ms) => { const t = { f, at: now + ms, on: true }; timers.push(t); return t; },
    clearT: (t) => { if (t) t.on = false; },
    advance(ms) { now += ms; for (const t of timers) if (t.on && t.at <= now) { t.on = false; t.f(); } },
  };
}

test('sessions: stale events, duplicate final events and events after stop never reach the game', () => {
  const got = []; const c = fakeClock();
  const gate = createSessionGate((e) => got.push(e), c);
  const s1 = gate.begin();
  gate.deliver(s1, { type: 'ready' });
  const s2 = gate.begin(); // restart before s1 answered
  assert.equal(gate.deliver(s1, { type: 'result', alts: ['old'], conf: [] }), false); // stale
  assert.equal(gate.deliver(s2, { type: 'result', alts: ['pen'], conf: [] }), true);
  assert.equal(gate.deliver(s2, { type: 'result', alts: ['pen'], conf: [] }), false); // duplicate
  assert.equal(gate.deliver(s2, { type: 'error', kind: 'neutral', code: 7 }), false); // an error after the result
  gate.begin(); gate.end();
  assert.equal(gate.deliver(null, { type: 'result', alts: ['late'] }), false); // after stop (old app without session ids)
  assert.equal(gate.deliver(null, { type: 'permission', granted: true }), true); // not tied to a session
  assert.deepEqual(got.filter((e) => e.type === 'result').map((e) => e.alts[0]), ['pen']);
  assert.equal(got.find((e) => e.type === 'result').session, s2);
});

test('sessions: a recogniser that never answers is ended as a technical problem, once', () => {
  const got = []; const c = fakeClock(); let stopped = 0;
  const gate = createSessionGate((e) => got.push(e), { ...c, onTimeout: () => { stopped += 1; } });
  const s = gate.begin();
  c.advance(WATCHDOG_MS - 1); assert.equal(got.length, 0);
  c.advance(2);
  assert.deepEqual(got.map((e) => [e.type, e.kind, e.code]), [['error', 'technical', 'timeout']]);
  assert.equal(stopped, 1);
  assert.equal(gate.deliver(s, { type: 'result', alts: ['pen'] }), false); // a result after the timeout is stale
  // after the speaker stopped, the wait is shorter; a result in time cancels the watchdog; latency is measured
  const s2 = gate.begin();
  gate.deliver(s2, { type: 'endspeech' });
  c.advance(AFTER_SPEECH_MS - 500);
  gate.deliver(s2, { type: 'result', alts: ['pen'], conf: [] });
  c.advance(WATCHDOG_MS * 2);
  assert.equal(got.filter((e) => e.code === 'timeout').length, 1);
  assert.equal(got.at(-1).latencyMs, AFTER_SPEECH_MS - 500);
});

test('sessions: cancel and restart many times: only the last session can answer', () => {
  const got = []; const gate = createSessionGate((e) => got.push(e), fakeClock());
  const ids = Array.from({ length: 5 }, () => gate.begin());
  for (const id of ids) gate.deliver(id, { type: 'result', alts: [`w${id}`] });
  assert.deepEqual(got.map((e) => e.alts[0]), [`w${ids.at(-1)}`]);
});

/* ------------------------------------------------------------ the same verdict in every mode */

test('Free Play, Worlds (no twin) and Duel replay give the same verdict for the same recogniser output', () => {
  const cases = CORPUS.filter((c) => c.mode === 'free' && !c.target.includes(' ') && !c.accept);
  assert.ok(cases.length > 30);
  for (const c of cases) {
    const free = v(judge(T(c.target), c.alts, c.conf));
    const g = { words: [{ id: 1, word: c.target, y: 0.4, item: { key: 'k', accept: [] } }] };
    const worlds = v(judgeStage(g, c.alts, c.conf));
    const sched = [{ i: 0, word: c.target, lane: 0, at: 0, fallMs: 9000, kind: 'plain' }];
    const rep = replayDuel(sched, [{ t: 1000, alts: c.alts, conf: c.conf }]);
    const duel = rep.wrong ? 'wrong' : rep.unclear ? 'unclear' : rep.perfect ? 'perfect' : 'close';
    assert.deepEqual([c.id, worlds, duel], [c.id, free, free]);
  }
});

test('scoring through the games: unclear never costs, contrast Wrong counts against the word it sounds like', () => {
  const g = newGame({ seed: 3 });
  g.words.push({ id: 1, word: 'pen', kind: 'plain', y: 0.2, fallMs: 9000, heldMs: 0 }, { id: 2, word: 'river', kind: 'plain', y: 0.8, fallMs: 9000, heldMs: 0 });
  applySpeech(g, judge(g.words, ['Ben'], []), 1); // not sure
  assert.equal(g.score, 0);
  const ev = applySpeech(g, judge(g.words, ['Ben', 'been', 'bin'], []), 2);
  assert.equal(g.score, -30); assert.equal(ev[0].word.id, 1); // pen, not the lower river
  // Worlds twins
  const w = { words: [{ id: 1, word: 'pull', y: 0.3, item: { key: 'pull', accept: [], twin: { ifOtherHeard: 'wrong' } } }, { id: 2, decoy: true, of: 1, word: 'bull', y: 0.3 }],
    over: false, done: false, seen: new Set(), stats: { unclear: 0, wrong: 0, perfect: 0, close: 0, lost: 0 }, wrongCount: {}, twinWrong: {}, score: 0, combo: 0 };
  applyStage(w, judgeStage(w, ['bull'], []), 1);
  assert.equal(w.score, 0); assert.equal(w.stats.unclear, 1);
  applyStage(w, judgeStage(w, ['bull', 'Bull', 'bowl'], [0.9]), 2);
  assert.equal(w.score, -30); assert.equal(w.twinWrong.pull, true);
});

/* ------------------------------------------------------------ the measured comparison */

test('simulated test set: better than before on every fairness metric, without accepting more mistakes', () => {
  const j = judgeAll(CORPUS);
  const before = metrics(j, 'before'), now = metrics(j, 'now');
  assert.ok(now.falseRejection < before.falseRejection);
  assert.ok(now.falseAcceptance <= before.falseAcceptance);
  assert.equal(now.falseAcceptance, 0);
  // the 9 Dec 2026 rule "twin on top, target lower: not sure" costs 3 hand-written torn cases (pb3, pb8, vf3: target
  // said, recogniser torn) their old Close: they are not judged now (no penalty) instead of credited
  assert.ok(now.notJudged <= 6, `not judged ${now.notJudged}`);
  assert.ok(now.minimalPairs >= 80, `minimal pairs ${now.minimalPairs}`);
  assert.equal(now.noisePenalty, 0); assert.equal(now.unverifiablePenalty, 0);
  // the known limits stay visible in the numbers: confident misrecognitions can't be fixed from text
  assert.ok(now.falseRejection > 0); assert.ok(now.errorDetection < 100);
});

test('the on-phone Speech check list covers every contrast, short words, phrases and deliberate twins', () => {
  const cats = new Set(CHECK_ITEMS.map((x) => x.cat));
  for (const c of ['pb', 'vf', 'th', 'short', 'similar', 'phrase', 'long', 'unrelated']) assert.ok(cats.has(c), c);
  assert.ok(CHECK_ITEMS.filter((x) => x.said === 'wrong').length >= 5);
  for (const x of CHECK_ITEMS) words(x.target).forEach((w) => assert.ok(pronounce(w).known, w));
});
