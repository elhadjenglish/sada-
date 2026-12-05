import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { evaluate, acPreference, contrastWords, listenCandidates, AC_MARGIN, NOISY_SNR } from '../src/lib/pronounce.js';
import { judge, unclearText } from '../src/lib/rush.js';
import { judgeStage } from '../src/lib/worlds.js';
import { replayDuel, cleanLog, logProblem, duelSchedule } from '../src/lib/battle.js';
import { metrics, CHECK_ITEMS, judgeAttempt, median } from '../src/lib/speechCheck.js';
import { rushWords } from '../scripts/rush-keywords.mjs';

const T = (w) => [{ id: 1, word: w }];
const R = (w) => ({ rivals: [{ word: w, of: 1, ifOtherHeard: 'wrong' }] });
const ac = (t, st, o, so) => [{ w: t, s: st }, { w: o, s: so }];

/* ------------------------------------------------------------ acoustic referee */

test('referee preference needs a clear margin; missing or unscorable words give no preference', () => {
  assert.equal(acPreference(ac('pull', 0.1, 'bull', 0.1 + AC_MARGIN), 'pull', 'bull'), 'other');
  assert.equal(acPreference(ac('pull', 0.5, 'bull', 0.2), 'pull', 'bull'), 'target');
  assert.equal(acPreference(ac('pull', 0.3, 'bull', 0.35), 'pull', 'bull'), 'tie');
  assert.equal(acPreference(ac('pull', -1, 'bull', 0.5), 'pull', 'bull'), null);
  assert.equal(acPreference(undefined, 'pull', 'bull'), null);
  assert.equal(acPreference([{ w: 'PULL', s: 0.5 }, { w: 'Bull', s: 0.1 }], 'pull', 'bull'), 'target'); // case does not matter
});

test('twins: one uncertain "bull" is settled by the audio in both directions', () => {
  // text alone: not sure (one guess, no confidence)
  assert.equal(evaluate(T('pull'), ['bull'], [], R('bull')).outcome, 'unclear');
  // the audio also prefers bull: two engines agree -> Wrong
  const w = evaluate(T('pull'), ['bull'], [], { ...R('bull'), acoustic: ac('pull', 0.08, 'bull', 0.52) });
  assert.equal(w.outcome, 'wrong'); assert.equal(w.by, 'audio'); assert.equal(w.twinOf, 1);
  // the audio prefers pull: the engines disagree -> not sure, never a penalty
  const d = evaluate(T('pull'), ['bull'], [0.95], { ...R('bull'), acoustic: ac('pull', 0.6, 'bull', 0.1) });
  assert.equal(d.outcome, 'unclear'); assert.equal(d.reason, 'disagree');
  // a tie: the text rules decide (confident text -> Wrong)
  assert.equal(evaluate(T('pull'), ['bull'], [0.9], { ...R('bull'), acoustic: ac('pull', 0.3, 'bull', 0.3) }).outcome, 'wrong');
});

test('contrast words without a twin on screen (pen / Ben, three / tree, van / fan)', () => {
  assert.equal(evaluate(T('pen'), ['Ben'], [], { acoustic: ac('pen', 0.05, 'ben', 0.4) }).outcome, 'wrong');
  assert.equal(evaluate(T('pen'), ['Ben'], [], { acoustic: ac('pen', 0.5, 'ben', 0.1) }).reason, 'disagree');
  assert.equal(evaluate(T('three'), ['tree'], [], { acoustic: ac('three', 0.02, 'tree', 0.6) }).contrast, 'th');
  assert.equal(evaluate(T('van'), ['fan'], [], { acoustic: ac('van', 0.1, 'fan', 0.7) }).outcome, 'wrong');
});

test('the referee never turns a non-match into points and never overrules a match', () => {
  // the audio "prefers" the target but the text heard an unrelated word: still no points
  assert.notEqual(evaluate(T('pen'), ['banana'], [0.9], { acoustic: ac('pen', 0.9, 'ben', 0.0) }).outcome, 'hit');
  // the text heard the target: Perfect whatever the referee says (it is not even asked on the phone)
  assert.equal(evaluate(T('pen'), ['pen'], [], { acoustic: ac('pen', 0.0, 'ben', 0.9) }).hits[0].grade, 'perfect');
});

test('too noisy: a recording barely above the room noise cannot prove a mistake', () => {
  const r = evaluate(T('pen'), ['hello', 'hollow'], [0.9], { snr: NOISY_SNR - 1 });
  assert.equal(r.outcome, 'unclear'); assert.equal(r.reason, 'noisy');
  assert.equal(evaluate(T('pen'), ['hello', 'hollow'], [0.9], { snr: 20 }).outcome, 'wrong');
  assert.equal(evaluate(T('pen'), ['pen'], [], { snr: 2 }).outcome, 'hit'); // a match still counts
  assert.match(unclearText({ heard: 'x', reason: 'noisy' }), /Too noisy/);
});

test('the same audio scores give the same verdict in Free Play, Worlds and Duel replay', () => {
  const a = ac('pen', 0.04, 'ben', 0.45);
  const free = judge(T('pen'), ['Ben'], [], { acoustic: a }).outcome;
  const g = { words: [{ id: 1, word: 'pen', y: 0.4, item: { key: 'k', accept: [] } }] };
  const worlds = judgeStage(g, ['Ben'], [], a).outcome;
  const sched = [{ i: 0, word: 'pen', lane: 0, at: 0, fallMs: 9000, kind: 'plain' }];
  const rep = replayDuel(sched, [{ t: 1000, alts: ['Ben'], conf: [], ac: [{ w: 'pen', s: 0.04 }, { w: 'ben', s: 0.45 }] }]);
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
  const c = cleanLog([{ t: 10.4, alts: ['Ben'], conf: [], ac: [{ w: 'pen', s: 0.04123, evil: 1 }, { w: 'ben', s: 7 }, { w: 3, s: 1 }], snr: 12.7, extra: 'x' }]);
  assert.deepEqual(c, [{ t: 10, alts: ['Ben'], conf: [], snr: 13, ac: [{ w: 'pen', s: 0.041 }, { w: 'ben', s: 1 }] }]);
  assert.deepEqual(cleanLog([{ t: 1, alts: ['x'] }]), [{ t: 1, alts: ['x'], conf: [] }]); // older phones: unchanged
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: 'nope' }], 1e9), 'bad audio scores');
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: Array(9).fill({ w: 'a', s: 1 }) }], 1e9), 'bad audio scores');
  assert.equal(logProblem([{ t: 1, alts: ['x'], snr: 'loud' }], 1e9), 'bad noise level');
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: [{ w: 'pen', s: 0.2 }], snr: 9 }], 1e9), null);
  const s = duelSchedule(5);
  const log = [{ t: s[0].at + 300, alts: ['zzz'], conf: [], ac: [{ w: s[0].word, s: 0.3 }] }];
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
  assert.equal(v.replay('r1', 'android'), true);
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
    { ...tw, before: 'wrong', android: 'wrong', sada: judgeAttempt(tw, { alts: ['bull'], ac: ac('pull', 0.05, 'bull', 0.5) }).now },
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
