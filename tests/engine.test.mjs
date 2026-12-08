import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { evaluate, audioProb, contrastWords, listenCandidates, NOISY_SNR } from '../src/lib/pronounce.js';
import { judge, unclearText } from '../src/lib/rush.js';
import { judgeStage } from '../src/lib/worlds.js';
import { replayDuel, cleanLog, logProblem, duelSchedule } from '../src/lib/battle.js';
import { metrics, CHECK_ITEMS, judgeAttempt, median } from '../src/lib/speechCheck.js';
import { rushWords } from '../scripts/rush-keywords.mjs';

const T = (w) => [{ id: 1, word: w }];
const R = (w) => ({ rivals: [{ word: w, of: 1, ifOtherHeard: 'wrong' }] });
// audio scores from the Sada engine: probability that the recording is each word of the group
const ac = (t, pt, o, po) => [{ w: t, p: pt }, { w: o, p: po }];

/* ------------------------------------------------------------ audio scores (speech model forced choice) */

test('audio probabilities: read by word, need something to compare with, old referee scores ignored', () => {
  assert.equal(audioProb(ac('pull', 0.2, 'bull', 0.8), 'bull'), 0.8);
  assert.equal(audioProb([{ w: 'PULL', p: 0.7 }, { w: 'Bull', p: 0.3 }], 'pull'), 0.7); // case does not matter
  assert.equal(audioProb(ac('pull', -1, 'bull', 0.5), 'pull'), null);                  // unscorable
  assert.equal(audioProb([{ w: 'pull', p: 1 }], 'pull'), null);                          // a group of one proves nothing
  assert.equal(audioProb([{ w: 'pull', s: 0.92 }, { w: 'bull', s: 0.92 }], 'pull'), null); // the old keyword "referee"
  assert.equal(audioProb(undefined, 'pull'), null);
});

test('regression: "tree" written as "three" is NOT Perfect when the sounds say tree', () => {
  // the real-phone case: target three, the learner said tree, the transcript came back "Three."
  const r = evaluate(T('three'), ['Three.'], [], { ...R('tree'), acoustic: ac('three', 0.12, 'tree', 0.88) });
  assert.equal(r.outcome, 'unclear'); assert.equal(r.reason, 'disagree');
  // the sounds unsure: Close at most, never Perfect
  const c = evaluate(T('three'), ['Three.'], [], { ...R('tree'), acoustic: ac('three', 0.6, 'tree', 0.4) });
  assert.equal(c.hits[0].grade, 'good'); assert.equal(c.hits[0].note, 'audio-unsure');
  // the sounds agree: Perfect
  assert.equal(evaluate(T('three'), ['Three.'], [], { ...R('tree'), acoustic: ac('three', 0.93, 'tree', 0.07) }).hits[0].grade, 'perfect');
  // without audio scores (the phone's recogniser, a browser) the text rules are unchanged
  assert.equal(evaluate(T('three'), ['Three.'], [0.9], R('tree')).hits[0].grade, 'perfect');
});

test('twins: the written twin is Wrong only when the sounds are sure too', () => {
  assert.equal(evaluate(T('pull'), ['bull'], [], R('bull')).outcome, 'unclear');           // text alone: not sure
  const w = evaluate(T('pull'), ['Bull.'], [], { ...R('bull'), acoustic: ac('pull', 0.01, 'bull', 0.99) });
  assert.equal(w.outcome, 'wrong'); assert.equal(w.by, 'audio'); assert.equal(w.twinOf, 1);
  assert.equal(evaluate(T('pull'), ['Bull.'], [], { ...R('bull'), acoustic: ac('pull', 0.04, 'bull', 0.96) }).outcome, 'unclear'); // < 0.98
  const d = evaluate(T('pull'), ['Bull.'], [0.95], { ...R('bull'), acoustic: ac('pull', 0.85, 'bull', 0.15) });
  assert.equal(d.outcome, 'unclear'); assert.equal(d.reason, 'disagree');                 // even with a confident text
});

test('contrast words without a twin on screen (pen / Ben, three / tree, thick / sick)', () => {
  assert.equal(evaluate(T('pen'), ['Ben.'], [], { acoustic: ac('pen', 0.02, 'ben', 0.98) }).outcome, 'wrong');
  assert.equal(evaluate(T('pen'), ['Ben.'], [], { acoustic: ac('pen', 0.5, 'ben', 0.5) }).outcome, 'unclear');
  assert.equal(evaluate(T('three'), ['Tree.'], [], { acoustic: ac('three', 0.01, 'tree', 0.99) }).contrast, 'th');
  assert.equal(evaluate(T('thick'), ['Sick.'], [], { acoustic: ac('thick', 0.9, 'sick', 0.1) }).reason, 'disagree');
});

test('V/F: the audio is not used (near chance on synthetic speech): text rules decide, never an audio Wrong', () => {
  assert.equal(evaluate(T('van'), ['Fan.'], [], { ...R('fan'), acoustic: ac('van', 0.0, 'fan', 1.0) }).outcome, 'unclear');
  assert.equal(evaluate(T('van'), ['Van.'], [], { ...R('fan'), acoustic: ac('van', 0.0, 'fan', 1.0) }).hits[0].grade, 'perfect');
  assert.equal(audioProb(ac('view', 0.2, 'few', 0.8), 'view'), null);
  // ...but a v/f word next to another kind of word is still compared ("Den" is not a v/f twin of "van")
  assert.equal(audioProb([{ w: 'van', p: 0.6 }, { w: 'fan', p: 0.3 }, { w: 'den', p: 0.1 }], 'van'), 0.857);
});

test('a garbled text gets Close only when the sounds are clearly the target; otherwise not sure', () => {
  const a3 = [{ w: 'pen', p: 0.93 }, { w: 'ben', p: 0.04 }, { w: 'den', p: 0.03 }];
  const r = evaluate(T('pen'), ['Den.'], [], { acoustic: a3 });
  assert.equal(r.outcome, 'hit'); assert.equal(r.hits[0].grade, 'good'); assert.equal(r.hits[0].note, 'audio');
  assert.equal(evaluate(T('pen'), ['Den.'], [], { acoustic: [{ w: 'pen', p: 0.6 }, { w: 'ben', p: 0.1 }, { w: 'den', p: 0.3 }] }).outcome, 'unclear');
  // the audio never makes an unrelated, confidently written word count as the target
  assert.notEqual(evaluate(T('pen'), ['banana'], [0.9], { acoustic: ac('pen', 0.6, 'ben', 0.4) }).outcome, 'hit');
});

test('too noisy: a recording barely above the room noise cannot prove a mistake', () => {
  const r = evaluate(T('pen'), ['hello', 'hollow'], [0.9], { snr: NOISY_SNR - 1 });
  assert.equal(r.outcome, 'unclear'); assert.equal(r.reason, 'noisy');
  assert.equal(evaluate(T('pen'), ['hello', 'hollow'], [0.9], { snr: 20 }).outcome, 'wrong');
  assert.equal(evaluate(T('pen'), ['pen'], [], { snr: 2 }).outcome, 'hit'); // a match still counts
  assert.match(unclearText({ heard: 'x', reason: 'noisy' }), /Too noisy/);
});

test('the same audio scores give the same verdict in Free Play, Worlds and Duel replay', () => {
  const a = ac('pen', 0.02, 'ben', 0.98);
  const free = judge(T('pen'), ['Ben'], [], { acoustic: a }).outcome;
  const g = { words: [{ id: 1, word: 'pen', y: 0.4, item: { key: 'k', accept: [] } }] };
  const worlds = judgeStage(g, ['Ben'], [], a).outcome;
  const sched = [{ i: 0, word: 'pen', lane: 0, at: 0, fallMs: 9000, kind: 'plain' }];
  const rep = replayDuel(sched, [{ t: 1000, alts: ['Ben'], conf: [], ac: [{ w: 'pen', p: 0.02 }, { w: 'ben', p: 0.98 }] }]);
  assert.deepEqual([free, worlds, rep.wrong ? 'wrong' : 'other'], ['wrong', 'wrong', 'wrong']);
  const noisy = replayDuel(sched, [{ t: 1000, alts: ['hello', 'hollow'], conf: [0.9], snr: 2 }]);
  assert.equal(noisy.wrong, 0); assert.equal(noisy.unclear, 1);
});

/* ------------------------------------------------------------ candidates for the referee */

test('contrast words and the groups the engine is asked to score', () => {
  assert.deepEqual(contrastWords('pull'), ['bull']);
  assert.deepEqual(contrastWords('pen'), ['ben']);
  assert.ok(contrastWords('three').includes('tree'));
  assert.ok(contrastWords('thick').includes('sick'));
  assert.deepEqual(contrastWords('month'), []); // "months" is not a twin
  assert.deepEqual(contrastWords("don't worry"), []);
  assert.deepEqual(listenCandidates([{ id: 1, word: 'pull' }, { id: 2, word: 'egg' }], [{ word: 'bull', of: 1 }]), [['pull', 'bull']]);
  assert.deepEqual(listenCandidates([{ id: 1, word: 'van' }]), [['van', 'fan']]);
});

test('the referee word list for the Android build is up to date and covers every pair', () => {
  execFileSync(process.execPath, [new URL('../scripts/rush-keywords.mjs', import.meta.url).pathname, '--check']);
  const all = new Set(rushWords());
  for (const w of ['pull', 'bull', 'pack', 'back', 'pin', 'bin', 'pen', 'ben', 'van', 'fan', 'view', 'few', 'three', 'tree', 'thank', 'tank', 'thick', 'sick', 'egg']) assert.ok(all.has(w), w);
  for (const it of CHECK_ITEMS) if (!it.target.includes(' ')) assert.ok(all.has(it.target.toLowerCase()), it.target);
});

/* ------------------------------------------------------------ Duel log with audio scores */

test('Duel log: audio scores and noise level are kept, cleaned and checked', () => {
  const c = cleanLog([{ t: 10.4, alts: ['Ben'], conf: [], ac: [{ w: 'pen', p: 0.04123, evil: 1 }, { w: 'ben', p: 7 }, { w: 3, p: 1 }], snr: 12.7, extra: 'x' }]);
  assert.deepEqual(c, [{ t: 10, alts: ['Ben'], conf: [], snr: 13, ac: [{ w: 'pen', p: 0.041 }, { w: 'ben', p: 1 }] }]);
  // an older phone's keyword-referee scores ({ w, s }) carry no word-specific evidence: not kept
  assert.deepEqual(cleanLog([{ t: 1, alts: ['x'], ac: [{ w: 'pen', s: 0.92 }, { w: 'ben', s: 0.92 }] }]), [{ t: 1, alts: ['x'], conf: [] }]);
  assert.deepEqual(cleanLog([{ t: 1, alts: ['x'] }]), [{ t: 1, alts: ['x'], conf: [] }]); // older phones: unchanged
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: 'nope' }], 1e9), 'bad audio scores');
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: Array(9).fill({ w: 'a', s: 1 }) }], 1e9), 'bad audio scores');
  assert.equal(logProblem([{ t: 1, alts: ['x'], snr: 'loud' }], 1e9), 'bad noise level');
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: [{ w: 'pen', p: 0.2 }], snr: 9 }], 1e9), null);
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: [{ w: 'pen', s: 0.2 }] }], 1e9), null); // older phones still accepted
  const s = duelSchedule(5);
  const log = [{ t: s[0].at + 300, alts: ['zzz'], conf: [], ac: [{ w: s[0].word, p: 0.3 }, { w: 'x', p: 0.7 }] }];
  assert.deepEqual(replayDuel(s, cleanLog(log)).score, replayDuel(s, cleanLog(JSON.parse(JSON.stringify(log)))).score);
});

/* ------------------------------------------------------------ the phone bridge */

async function voiceWith(native) {
  globalThis.window = { SadaNative: native };
  const m = await import(`../src/lib/rushVoice.js?x=${Math.random()}`);
  const got = [];
  const v = m.createRushVoice((e) => got.push(e));
  return { v, got, send: (e) => globalThis.window.__sadaRush(e) };
}

test('bridge: the newest app gets the options (engine, candidates, keep) and can judge a stored recording again', async () => {
  const calls = [];
  const { v, got, send } = await voiceWith({ rushAvailable: () => true, rushStart() {}, rushStop() {},
    rushStartSession2: (sid, o) => calls.push(['start', sid, JSON.parse(o)]), rushReplay: (sid, id, eng, o) => calls.push(['replay', sid, id, eng, JSON.parse(o)]) });
  v.start({ engine: 'sada', keep: true, candidates: [['pull', 'bull']] });
  assert.deepEqual(calls[0], ['start', 1, { engine: 'sada', keep: true, candidates: [['pull', 'bull']] }]);
  send({ type: 'result', alts: ['bull'], conf: [], ac: [{ w: 'pull', s: 0.1 }], engine: 'sada', snr: 14, recId: 'r1', sid: 1 });
  assert.equal(got.at(-1).engine, 'sada'); assert.equal(got.at(-1).recId, 'r1'); assert.equal(got.at(-1).snr, 14);
  assert.equal(v.replay('r1', 'android'), 2); // its session id (truthy)
  assert.deepEqual(calls[1], ['replay', 2, 'r1', 'android', {}]);
  send({ type: 'result', alts: ['old'], sid: 1 }); // stale
  send({ type: 'result', alts: ['pull'], conf: [0.9], sid: 2 });
  assert.deepEqual(got.filter((e) => e.type === 'result').map((e) => e.alts[0]), ['bull', 'pull']);
  v.destroy();
});

test('bridge: older apps still work (session-only, and no sessions at all)', async () => {
  const calls = [];
  const a = await voiceWith({ rushAvailable: () => true, rushStart: () => calls.push('old'), rushStop() {}, rushStartSession: (s) => calls.push(`sid${s}`) });
  a.v.start({ candidates: [['a', 'b']] });
  assert.equal(a.v.replay('r1', 'sada'), false);
  const b = await voiceWith({ rushAvailable: () => true, rushStart: () => calls.push('old'), rushStop() {} });
  b.v.start();
  assert.deepEqual(calls, ['sid1', 'old']);
  a.v.destroy(); b.v.destroy();
});

/* ------------------------------------------------------------ Speech check metrics, three engines */

test('Speech check: each engine column counts only the cards that engine answered', () => {
  const it = CHECK_ITEMS.find((x) => x.target === 'pull' && x.said === 'target');
  const tw = CHECK_ITEMS.find((x) => x.target === 'pull' && x.said === 'wrong');
  const rows = [
    { ...it, before: judgeAttempt(it, { alts: ['bull'] }).before, android: judgeAttempt(it, { alts: ['bull'] }).now, sada: judgeAttempt(it, { alts: ['pull'] }).now },
    { ...tw, before: 'wrong', android: 'wrong', sada: judgeAttempt(tw, { alts: ['bull'], ac: ac('pull', 0.01, 'bull', 0.99) }).now },
    { ...it, n: 99, before: 'unclear', android: 'unclear' }, // the Sada engine failed on this card
  ];
  const s = metrics(rows, 'sada'), b = metrics(rows, 'before');
  assert.equal(s.n, 2); assert.equal(b.n, 3);
  assert.equal(s.correctRecognition, 100); assert.equal(s.errorDetection, 100); assert.equal(s.falseAcceptance, 0);
  assert.equal(rows[0].before, 'wrong'); // the old judge punished one "bull" (no confidence)
  assert.equal(median([3, null, 1, 2]), 2); assert.equal(median([]), null);
  assert.ok(CHECK_ITEMS.length >= 35);
  for (const w of ['egg', 'pull', 'pack', 'pin', 'pen', 'van', 'view', 'three', 'thank', 'thick']) assert.ok(CHECK_ITEMS.some((x) => x.target === w), w);
  assert.ok(CHECK_ITEMS.filter((x) => x.said === 'wrong').length >= 10);
});
