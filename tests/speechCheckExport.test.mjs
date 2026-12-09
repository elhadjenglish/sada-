// Speech check recordings for a real benchmark: labels, judgements, reasons, raw scores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_ITEMS, attemptLabel, judgementRecord, reasonOf, evidenceOf, roleOf, rawScores, judgeAttempt, SCORE_KIND } from '../src/lib/speechCheck.js';

const item = (target, say) => CHECK_ITEMS.find((x) => x.target === target && x.say === say);

test('every Speech check item has a role: the target, its twin on purpose, or another word', () => {
  assert.equal(roleOf(item('three', 'three')), 'target');
  assert.equal(roleOf(item('three', 'tree')), 'rival');
  assert.equal(roleOf(item('pen', 'ben')), 'other');      // a contrast word with no listed twin
  assert.equal(roleOf(item('pen', 'banana')), 'other');
  for (const it of CHECK_ITEMS) assert.ok(['target', 'rival', 'other'].includes(roleOf(it)), it.say);
});

test('the label kept with a recording says who, what and which take', () => {
  const l = attemptLabel(item('pack', 'back'), { runId: 'run1', attemptId: 'run1-a7', take: 'retry', tryIndex: 1, retryCause: 'nothing-heard', condition: 'earbuds' });
  assert.deepEqual(l, { schema: 1, runId: 'run1', attemptId: 'run1-a7', item: item('pack', 'back').n, target: 'pack', rival: 'back', say: 'back',
    role: 'rival', cat: 'pb', mode: 'twins', take: 'retry', tryIndex: 1, retryCause: 'nothing-heard', condition: 'earbuds' });
});

test('regression: "tree" written as "Three." with the sounds saying tree -> not sure, reason text/audio disagree', () => {
  const it = item('three', 'tree');
  const label = attemptLabel(it, { runId: 'r', attemptId: 'r-a1', take: 'first' });
  const rec = judgementRecord(it, label, { alts: ['Three.'], ac: [{ w: 'three', p: 0.26 }, { w: 'tree', p: 0.74 }], recId: 'r5', engineMode: 'ort', snr: 18 }, { engine: 'sada', sessionId: 4 });
  assert.equal(rec.verdict, 'unclear');
  assert.equal(rec.reason, 'text-audio-disagree');
  assert.equal(rec.evidence.agreement, 'disagree');
  assert.equal(rec.evidence.transcriptWord, 'three'); assert.equal(rec.evidence.audioTop, 'tree');
  assert.equal(rec.attemptId, 'r-a1'); assert.equal(rec.recId, 'r5'); assert.equal(rec.sessionId, 4); assert.equal(rec.role, 'rival');
  assert.equal(rec.engineMode, 'ort'); assert.equal(rec.snrDb, 18);
});

test('scores are exported as raw relative scores, never as probabilities or percentages', () => {
  const it = item('pin', 'pin');
  const rec = judgementRecord(it, null, { alts: ['pin'], ac: [{ w: 'pin', p: 0.93 }, { w: 'bin', p: 0.07 }, { w: 'x', s: 0.5 }] }, { engine: 'sada' });
  assert.equal(rec.scoreKind, SCORE_KIND); assert.equal(SCORE_KIND, 'relative-raw');
  assert.deepEqual(rec.rawScores, [{ w: 'pin', score: 0.93 }, { w: 'bin', score: 0.07 }]);
  const text = JSON.stringify(rec);
  assert.ok(!/probab|percent|"p":/i.test(text), text);
  assert.deepEqual(rawScores(undefined), []);
});

test('the reason matches the judge for agreement, a twin caught by the audio, and too little evidence', () => {
  const t = item('pack', 'pack'), b = item('pack', 'back');
  const r1 = judgementRecord(t, null, { alts: ['pack'], ac: [{ w: 'pack', p: 0.995, ll: -5 }, { w: 'back', p: 0.005, ll: -10.3 }] }, { engine: 'sada' });
  assert.equal(r1.verdict, 'perfect'); assert.equal(r1.reason, 'text-exact'); assert.equal(r1.evidence.agreement, 'agree');
  assert.equal(r1.evidence.pairMargin, 5.3); assert.equal(r1.evidence.gapToHeard, 0);
  assert.deepEqual(r1.rawScores[0], { w: 'pack', score: 0.995, ll: -5 }); // ll travels with the recording
  const small = judgementRecord(t, null, { alts: ['pack'], ac: [{ w: 'pack', p: 0.95 }, { w: 'back', p: 0.05 }] }, { engine: 'sada' });
  assert.equal(small.verdict, 'close'); assert.equal(small.reason, 'text-match-pair-margin-small'); // 19x is no Perfect margin
  const r2 = judgementRecord(b, null, { alts: ['back'], ac: [{ w: 'pack', p: 0.01 }, { w: 'back', p: 0.99 }] }, { engine: 'sada' });
  assert.equal(r2.verdict, 'wrong'); assert.equal(r2.reason, 'audio-twin-beats-target');
  const r3 = judgementRecord(b, null, { alts: ['back'], ac: [{ w: 'pack', p: 0.2 }, { w: 'back', p: 0.8 }] }, { engine: 'sada' });
  assert.equal(r3.verdict, 'unclear'); assert.equal(r3.reason, 'insufficient-evidence-twin');
  const r4 = judgementRecord(t, null, { alts: ['pack'] }, { engine: 'android' });
  assert.equal(r4.evidence.agreement, 'no-usable-audio'); assert.equal(r4.evidence.audioUsedByJudge, false);
  // the reason always comes from the same judge that gave the verdict
  for (const r of [r1, small, r2, r3, r4]) assert.equal(reasonOf(judgeAttempt(r.say === 'back' ? b : t, { alts: r.alts, ac: r.rawScores.map((x) => ({ w: x.w, p: x.score, ll: x.ll })) }).detail), r.reason);
});

test('V/F audio scores are used by the judge now (they separated van/fan and view/few on real recordings)', () => {
  const rec = judgementRecord(item('van', 'van'), null, { alts: ['van'], ac: [{ w: 'van', p: 0.6 }, { w: 'fan', p: 0.4 }] }, { engine: 'sada' });
  assert.equal(rec.evidence.audioUsedByJudge, true);
  assert.equal(rec.verdict, 'close'); // van beat fan by only 1.5x: no Perfect margin
  assert.equal(rec.rawScores.length, 2);
});

test('no transcript: no verdict, the reason says why (engine or phone replay)', () => {
  const it = item('egg', 'egg');
  const a = judgementRecord(it, null, { alts: [], recId: 'r9' }, { engine: 'sada' });
  assert.equal(a.verdict, null); assert.equal(a.reason, 'no-transcript'); assert.equal(a.recId, 'r9');
  const b = judgementRecord(it, null, { alts: [''] }, { engine: 'phone-replay' });
  assert.equal(b.verdict, null); assert.equal(b.reason, 'phone-replay-empty');
});

test('bridge: errors keep their recording id, and start returns the session id', async () => {
  globalThis.window = { SadaNative: { rushAvailable: () => true, rushStart() {}, rushStop() {}, rushStartSession2() {}, rushReplay() {} } };
  const m = await import(`../src/lib/rushVoice.js?y=${Math.random()}`);
  const got = [];
  const v = m.createRushVoice((e) => got.push(e));
  const s = v.start({ engine: 'sada', keep: true, label: { attemptId: 'x' } });
  assert.equal(s, 1);
  globalThis.window.__sadaRush({ type: 'error', code: 7, why: 'nothing recognised', recId: 'r77', sid: 1 });
  assert.equal(got.at(-1).type, 'error'); assert.equal(got.at(-1).recId, 'r77'); assert.equal(got.at(-1).kind, 'neutral'); assert.equal(got.at(-1).session, 1);
  v.destroy();
});

/* ---------------------------------------------------------------- user-confirmed ground truth (diagnostics only) */
import { truthRecord, truthLabelable, TRUTH_STATUS } from '../src/lib/speechCheck.js';

const liveAttempt = (target, say, transcript = 'x', extra = {}) => {
  const it = item(target, say);
  const label = attemptLabel(it, { runId: 'run1', attemptId: 'run1-a3', take: 'first' });
  return { ...judgementRecord(it, label, { alts: transcript ? [transcript] : [], recId: 'r100' }, { engine: 'sada' }), ...extra };
};

test('ground truth: "I said the requested word" records the requested word, confirmed by the user', () => {
  const t = truthRecord(liveAttempt('van', 'van', 'Vain.'), 'as-asked');
  assert.equal(t.status, 'as-asked'); assert.equal(t.said, 'van'); assert.equal(t.source, 'user'); assert.equal(t.kind, 'ground-truth');
  assert.equal(t.attemptId, 'run1-a3'); assert.equal(t.recId, 'r100'); assert.equal(t.asked, 'van');
});

test('ground truth: "something else" records the typed word; empty text is refused', () => {
  const a = liveAttempt('van', 'van', 'Vain.');
  assert.equal(truthRecord(a, 'other', '  vain  ').said, 'vain');
  assert.equal(truthRecord(a, 'other', '   '), null);
  assert.equal(truthRecord(a, 'other', 'x'.repeat(200)).said.length, 80);
});

test('ground truth: "not sure" is unknown, never the requested word', () => {
  const t = truthRecord(liveAttempt('three', 'tree', 'Three.'), 'unknown');
  assert.equal(t.status, 'unknown'); assert.equal(t.said, null);
  assert.equal(truthRecord(liveAttempt('three', 'tree', 'Three.'), 'maybe'), null);
  assert.deepEqual(TRUTH_STATUS, ['as-asked', 'other', 'unknown']);
});

test('ground truth: no answer is asked for skipped, cancelled, unrecorded or empty attempts, or other engines', () => {
  assert.equal(truthLabelable(liveAttempt('pin', 'pin', 'Then.')), true);
  assert.equal(truthLabelable(liveAttempt('pin', 'pin', null)), false);                                 // nothing recognised
  assert.equal(truthLabelable(liveAttempt('pin', 'pin', 'pin', { recId: null })), false);               // no recording
  assert.equal(truthLabelable(liveAttempt('pin', 'pin', 'pin', { reason: 'cancelled-skipped' })), false);
  assert.equal(truthLabelable(liveAttempt('pin', 'pin', 'pin', { kind: 'recheck' })), false);
  assert.equal(truthLabelable(liveAttempt('pin', 'pin', 'pin', { engine: 'android' })), false);
  assert.equal(truthRecord(liveAttempt('pin', 'pin', null), 'as-asked'), null);
});

test('ground truth never changes a verdict: the judge gives the same result with or without it', () => {
  const it = item('van', 'van');
  const a = { alts: ['Vain.'], ac: [{ w: 'van', p: 0.059 }, { w: 'fan', p: 0 }, { w: 'vain', p: 0.941 }] };
  const before = judgeAttempt(it, a);
  const withTruth = judgeAttempt({ ...it, truth: { status: 'other', said: 'vain' } }, { ...a, truth: { status: 'other', said: 'vain' } });
  assert.deepEqual(withTruth, before);
});
