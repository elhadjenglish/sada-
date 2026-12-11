import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { evaluate, audioProb, audioDelta, contrastWords, listenCandidates, NOISY_SNR } from '../src/lib/pronounce.js';
import { judge, unclearText } from '../src/lib/rush.js';
import { judgeStage } from '../src/lib/worlds.js';
import { replayDuel, cleanLog, logProblem, duelSchedule, AC_MAX } from '../src/lib/battle.js';
import { metrics, CHECK_ITEMS, judgeAttempt, median } from '../src/lib/speechCheck.js';
import { rushWords } from '../scripts/rush-keywords.mjs';

const T = (w) => [{ id: 1, word: w }];
const R = (w) => ({ rivals: [{ word: w, of: 1, ifOtherHeard: 'wrong' }] });
// audio scores from the Sada engine: each word's log-likelihood ll for the recording (and its share p)
const L = (o) => Object.entries(o).map(([w, ll]) => ({ w, p: 0.5, ll }));
// older apps sent shares only
const ac = (t, pt, o, po) => [{ w: t, p: pt }, { w: o, p: po }];

/* ---------------------------------------------- audio evidence: log-likelihood ratios between two words */
// The numbers below are real: development recordings of the Speech check runs of 8 Dec 2026 (18:00 = A, 19:54 = C),
// re-scored by the reference engine. Never from the evaluation run (18:54).

test('audio evidence: ll(a) - ll(b), shares of one group as a fallback, unusable scores ignored', () => {
  assert.equal(audioDelta(L({ three: -10, tree: -13.4 }), 'three', 'tree').toFixed(1), '3.4');
  assert.equal(audioDelta([{ w: 'PULL', p: 0.5, ll: -2 }, { w: 'Bull', p: 0.5, ll: -7 }], 'pull', 'bull'), 5); // case does not matter
  assert.ok(Math.abs(audioDelta(ac('pull', 0.2, 'bull', 0.8), 'pull', 'bull') - Math.log(0.25)) < 1e-9);    // older apps: ln(p/p)
  assert.equal(audioDelta(ac('pull', 0, 'bull', 1), 'pull', 'bull'), null);  // a share rounded to 0 tells nothing exact
  assert.equal(audioDelta(ac('pull', -1, 'bull', 0.5), 'pull', 'bull'), null); // unscorable
  assert.equal(audioDelta([{ w: 'pull', s: 0.92 }, { w: 'bull', s: 0.92 }], 'pull', 'bull'), null); // the old keyword "referee"
  assert.equal(audioDelta(undefined, 'pull', 'bull'), null);
  assert.equal(audioDelta(L({ pull: -1 }), 'pull', 'pull'), null);
  assert.equal(audioProb(ac('pull', 0.2, 'bull', 0.8), 'bull'), 0.8); // still there for display
});

test('regression: "tree" written as "Three." is never Perfect (real takes r1796749100826, r1796755789365)', () => {
  // the learner said "tree"; Parakeet wrote "Three." and the model leans to "three": three beat tree by only 3.4 / 3.1
  for (const m of [3.4, 3.1]) {
    const r = evaluate(T('three'), ['Three.'], [], { ...R('tree'), acoustic: L({ three: -5, tree: -5 - m, free: -13 }) });
    assert.equal(r.outcome, 'hit'); assert.equal(r.hits[0].grade, 'good'); assert.equal(r.hits[0].note, 'audio-unsure');
  }
  // a real "three" (r1796749096587: +8.6 over tree): Perfect
  assert.equal(evaluate(T('three'), ['Three.'], [], { ...R('tree'), acoustic: L({ three: -5, tree: -13.6, free: -13.2 }) }).hits[0].grade, 'perfect');
  // the sounds favour the twin: not sure, whatever the text says
  const d = evaluate(T('three'), ['Three.'], [], { ...R('tree'), acoustic: L({ three: -6, tree: -4 }) });
  assert.equal(d.outcome, 'unclear'); assert.equal(d.reason, 'disagree');
  // without audio scores (the phone's recogniser, a browser) the text rules decide
  assert.equal(evaluate(T('three'), ['Three.'], [0.9], R('tree')).hits[0].grade, 'perfect');
});

test('circular evidence: a word the engine picked itself is never a Wrong; a pair chosen in advance can be', () => {
  // "Den" is not one of pen's pair words (those were chosen before listening: [pen, ben]); it is the engine's own best
  // guess, so beating the target is what it does by construction. Judge v3.1 (11 Dec 2026): not sure, however far
  const den = (g) => evaluate(T('pen'), ['Den.'], [], { acoustic: L({ pen: -10 - g, ben: -10 - g + 0.5, den: -10 }) });
  assert.equal(den(5).outcome, 'unclear');
  assert.equal(den(6.5).outcome, 'unclear');
  assert.equal(den(30).outcome, 'unclear');
  // a pair word chosen in advance needs 50x, whatever the engine wrote ("Ben." for pin, bin was never written)
  assert.equal(evaluate(T('pin'), ['Ben.'], [], { ...R('bin'), acoustic: L({ pin: -14.1, bin: -10.2, ben: -10 }) }).by, 'audio-pair');
  // the same in a share-only log from an older app: "ben" written with a 0.99 share was a Wrong before, now not sure
  assert.equal(evaluate(T('pin'), ['Ben.'], [], { ...R('bin'), acoustic: [{ w: 'pin', p: 0.004 }, { w: 'bin', p: 0.006 }, { w: 'ben', p: 0.99 }] }).outcome, 'unclear');
});

test('van written "Then": not sure, never Wrong (correct attempts on 9 and 11 Dec were heard as "then" again and again)', () => {
  // van still beats its pair fan (+4.8): the v/f contrast is fine; "then" is the recogniser's own word, not a pair word
  for (const g of [11.0, 9.9]) {
    const r = evaluate(T('van'), ['Then'], [], { ...R('fan'), acoustic: L({ van: -10 - g, fan: -14.8 - g, then: -10 }) });
    assert.equal(r.outcome, 'unclear');
  }
  // ... but the pair word fan clearly beating van is still a Wrong
  assert.equal(evaluate(T('van'), ['Fan.'], [], { ...R('fan'), acoustic: L({ van: -16, fan: -10 }) }).outcome, 'wrong');
});

test('pin written "Ben" (r1796749035219): Wrong for p/b: pin loses to bin by 4.0 though "bin" was never written', () => {
  const r = evaluate(T('pin'), ['Ben'], [], { ...R('bin'), acoustic: L({ pin: -16.7, bin: -12.7, ben: -10 }) });
  assert.equal(r.outcome, 'wrong'); assert.equal(r.by, 'audio-pair'); assert.equal(r.contrast, 'p/b'); assert.equal(r.heardAs, 'bin');
  // a pack written "Beck." (r1796755642065: pack - back = -1.3): not sure, never Wrong
  assert.equal(evaluate(T('pack'), ['Beck.'], [], { ...R('back'), acoustic: L({ pack: -12.3, back: -11, beck: -10 }) }).outcome, 'unclear');
});

test('a twin written as a non-word is caught by its pair when the pair is a fair reading ("Pew." for few)', () => {
  const few = evaluate(T('view'), ['Pew.'], [], { ...R('few'), acoustic: L({ view: -20.3, few: -10.4, pew: -10 }) });
  assert.equal(few.outcome, 'wrong'); assert.equal(few.contrast, 'v/f'); // v/f is judged by the audio now
  // "Bom." for bull (r1796749019692): bull beats pull by 8 but is itself 7.8 from what was heard: not sure (the cost of
  // never letting the recogniser's own word decide a Wrong)
  assert.equal(evaluate(T('pull'), ['Bom.'], [], { ...R('bull'), acoustic: L({ pull: -25.8, bull: -17.8, bom: -10 }) }).outcome, 'unclear');
  // an unrelated word (banana for pen, r1796749214649): not sure, never accepted
  assert.equal(evaluate(T('pen'), ['Banana'], [], { acoustic: L({ pen: -37, ben: -28.2, banana: -10 }) }).outcome, 'unclear');
});

test('twins: the written twin is Wrong only when it beats the target by 50x', () => {
  assert.equal(evaluate(T('pull'), ['bull'], [], R('bull')).outcome, 'unclear'); // text alone: not sure
  const w = evaluate(T('pull'), ['Bull.'], [], { ...R('bull'), acoustic: L({ pull: -18, bull: -10 }) });
  assert.equal(w.outcome, 'wrong'); assert.equal(w.by, 'audio'); assert.equal(w.twinOf, 1);
  assert.equal(evaluate(T('pull'), ['Bull.'], [], { ...R('bull'), acoustic: L({ pull: -13, bull: -10 }) }).outcome, 'unclear');
  const d = evaluate(T('pull'), ['Bull.'], [0.95], { ...R('bull'), acoustic: L({ pull: -9, bull: -10 }) });
  assert.equal(d.outcome, 'unclear'); assert.equal(d.reason, 'disagree'); // even with a confident text
});

test('a real near word is no longer automatic Close: "vain" for van, "sheep" for ship (confirmed by the speaker)', () => {
  // vain: -3.0 (r1796714704454) -> not sure; sheep: -6.4 (r1796715131314) -> not sure since Judge v3.1
  assert.equal(evaluate(T('van'), ['Vain'], [], { ...R('fan'), acoustic: L({ van: -13, fan: -19.5, vain: -10 }) }).outcome, 'unclear');
  // sheep: a vowel mistake, and "sheep" is not one of ship's pair words: not sure (no vowel pairs yet)
  assert.equal(evaluate(T('ship'), ['Sheep.'], [], { acoustic: L({ ship: -16.4, sheep: -10 }) }).outcome, 'unclear');
  // a recognition slip stays Close: "Pool." for pull (-1.9 / -0.8), "Pan." for pen (-1.3)
  assert.equal(evaluate(T('pull'), ['Pool.'], [], { ...R('bull'), acoustic: L({ pull: -11.9, bull: -17, pool: -10 }) }).hits[0].grade, 'good');
  assert.equal(evaluate(T('pen'), ['Pan.'], [], { acoustic: L({ pen: -11.3, ben: -11.7, pan: -10 }) }).hits[0].grade, 'good');
  // without audio scores the text rule is unchanged
  assert.equal(evaluate(T('van'), ['vain'], [0.9], R('fan')).hits[0].grade, 'good');
});

test('a garbled text gets Close when the target is still a fair reading and beats its pairs', () => {
  // "Thankink." (-1.2, beats tank by 3.1), "V" for view (-1.3), "Cp." for cup (0)
  assert.equal(evaluate(T('thank'), ['Thankink.'], [], { ...R('tank'), acoustic: L({ thank: -11.2, tank: -14.3, thankink: -10 }) }).hits[0].note, 'audio');
  assert.equal(evaluate(T('cup'), ['Cp.'], [], { acoustic: L({ cup: -10, cub: -13.4, cp: -10 }) }).hits[0].grade, 'good');
  // too far from what was heard, or its pair wins: not sure
  assert.equal(evaluate(T('pen'), ['Den.'], [], { acoustic: L({ pen: -14, ben: -16, den: -10 }) }).outcome, 'unclear');
  assert.equal(evaluate(T('pen'), ['Den.'], [], { acoustic: L({ pen: -11, ben: -10.5, den: -10 }) }).outcome, 'unclear');
  // the audio never makes a confidently written unrelated word count as the target
  assert.notEqual(evaluate(T('pen'), ['banana'], [0.9], { acoustic: ac('pen', 0.6, 'ben', 0.4) }).outcome, 'hit');
});

test('too noisy: a recording barely above the room noise cannot prove a mistake', () => {
  const r = evaluate(T('pen'), ['hello', 'hollow'], [0.9], { snr: NOISY_SNR - 1 });
  assert.equal(r.outcome, 'unclear'); assert.equal(r.reason, 'noisy');
  assert.equal(evaluate(T('pen'), ['hello', 'hollow'], [0.9], { snr: 20 }).outcome, 'wrong');
  assert.equal(evaluate(T('pen'), ['pen'], [], { snr: 2 }).outcome, 'hit'); // a match still counts
  assert.match(unclearText({ heard: 'x', reason: 'noisy' }), /Too noisy/);
  // an audio Wrong in a noisy recording is not sure too
  assert.equal(evaluate(T('pin'), ['Ben'], [], { ...R('bin'), snr: 3, acoustic: L({ pin: -16.7, bin: -12.7, ben: -10 }) }).outcome, 'unclear');
});

test('the same audio scores give the same verdict in Free Play, Worlds and Duel replay (with ll, and share-only)', () => {
  for (const a of [L({ pen: -18, ben: -10 }), [{ w: 'pen', p: 0.002 }, { w: 'ben', p: 0.998 }]]) {
    const free = judge(T('pen'), ['Ben'], [], { acoustic: a }).outcome;
    const g = { words: [{ id: 1, word: 'pen', y: 0.4, item: { key: 'k', accept: [] } }] };
    const worlds = judgeStage(g, ['Ben'], [], a).outcome;
    const sched = [{ i: 0, word: 'pen', lane: 0, at: 0, fallMs: 9000, kind: 'plain' }];
    const rep = replayDuel(sched, [{ t: 1000, alts: ['Ben'], conf: [], ac: a }]);
    assert.deepEqual([free, worlds, rep.wrong ? 'wrong' : 'other'], ['wrong', 'wrong', 'wrong']);
  }
  const sched = [{ i: 0, word: 'pen', lane: 0, at: 0, fallMs: 9000, kind: 'plain' }];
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
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: Array(AC_MAX + 1).fill({ w: 'a', s: 1 }) }], 1e9), 'bad audio scores');
  assert.equal(logProblem([{ t: 1, alts: ['x'], ac: Array(AC_MAX).fill({ w: 'a', p: 0.1 }) }], 1e9), null); // every candidate of 6 words on screen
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

test('Duel log keeps the log-likelihoods, so the server judges exactly what the phone judged', () => {
  const sched = [{ i: 0, word: 'pin', lane: 0, at: 0, fallMs: 9000, kind: 'plain' }];
  const u = { t: 1000, alts: ['Ben'], conf: [], ac: [{ w: 'pin', p: 0.002, ll: -16.704 }, { w: 'bin', p: 0.018, ll: -12.69 }, { w: 'ben', p: 0.98, ll: -10 }] };
  const [c] = cleanLog([u]);
  assert.deepEqual(c.ac, [{ w: 'pin', p: 0.002, ll: -16.7 }, { w: 'bin', p: 0.018, ll: -12.69 }, { w: 'ben', p: 0.98, ll: -10 }]);
  assert.equal(logProblem([u]), null);
  assert.match(String(logProblem([{ ...u, ac: [{ w: 'pin', p: 0.1, ll: 'x' }] }])), /audio scores/);
  assert.match(String(logProblem([{ ...u, ac: [{ w: 'pin', p: 0.1, ll: Infinity }] }])), /audio scores/);
  // the phone's verdict and the server's replay agree (pin lost to its pair "bin": Wrong, p/b)
  const phone = judge([{ id: 1, word: 'pin' }], ['Ben'], [], { acoustic: u.ac }).outcome;
  const server = replayDuel(sched, cleanLog([u]));
  assert.equal(phone, 'wrong'); assert.equal(server.wrong, 1);
});
