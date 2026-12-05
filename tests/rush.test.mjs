import test from 'node:test';
import assert from 'node:assert/strict';
import {
  judge, soundKey, classifyNativeError, classifyWebError, soundTip, newGame, tick, applySpeech, summary, waveSpec,
  multiplier, savedForRush, tierFor, recordRush, loadRushStats, saveRushStats, LIVES, WAVE_SIZE, HOLD_MS, STARTER,
} from '../src/lib/rush.js';

const T = (...w) => w.map((word, i) => ({ id: i + 1, word }));

test('perfect only when the word is the recogniser’s first guess', () => {
  const r = judge(T('people'), ['people', 'peoples'], [0.92, 0.1]);
  assert.equal(r.outcome, 'hit'); assert.equal(r.hits[0].grade, 'perfect');
  assert.equal(judge(T('People'), ['PEOPLE!'], []).hits[0].grade, 'perfect'); // case/punctuation, confidence unknown
});

test('second guess, low confidence and sound-alike words are only "good"', () => {
  // "bad" for "bed": the top guess differs by one vowel only, so it is Close (it used to be noted as "second")
  assert.equal(judge(T('bed'), ['bad', 'bed'], [0.8, 0.1]).hits[0].grade, 'good');
  assert.equal(judge(T('pen'), ['Ben', 'pen'], [0.8, 0.1]).hits[0].note, 'second');
  assert.equal(judge(T('pen'), ['pen'], [0.3]).hits[0].grade, 'good');
  const ship = judge(T('ship'), ['sheep'], [0.9]);
  assert.equal(ship.outcome, 'hit'); assert.equal(ship.hits[0].grade, 'good'); assert.equal(ship.hits[0].note, 'close');
});

test('P/B and V/F mistakes are wrong, not close', () => {
  assert.equal(judge(T('pen'), ['ben'], [0.9]).outcome, 'wrong');
  assert.equal(judge(T('very'), ['ferry'], [0.9]).outcome, 'wrong');
  assert.notEqual(soundKey('pen'), soundKey('ben'));
  assert.notEqual(soundKey('van'), soundKey('fan'));
  assert.equal(soundKey('ship'), soundKey('sheep'));
});

test('nothing heard or an unsure wrong guess is unclear (no penalty)', () => {
  assert.equal(judge(T('apple'), [], []).outcome, 'unclear');
  assert.equal(judge(T('apple'), [''], []).outcome, 'unclear');
  assert.equal(judge(T('apple'), ['uh'], [0.2]).outcome, 'unclear');
});

test('one utterance can clear several words on screen; the right one is chosen', () => {
  const r = judge(T('map', 'cup', 'river'), ['cup map'], [0.9]);
  assert.deepEqual(r.hits.map((h) => h.id).sort(), [1, 2]);
});

test('technical errors never count as mispronunciation', () => {
  assert.equal(classifyNativeError(7), 'neutral');
  assert.equal(classifyNativeError(6), 'neutral');
  assert.equal(classifyNativeError(2), 'technical');
  assert.equal(classifyNativeError(9), 'permission');
  assert.equal(classifyNativeError(13), 'unavailable');
  assert.equal(classifyNativeError(8), 'busy');
  assert.equal(classifyWebError('no-speech'), 'neutral');
  assert.equal(classifyWebError('network'), 'technical');
  assert.equal(classifyWebError('not-allowed'), 'permission');
});

const run = (g, ms, opts) => { const ev = []; for (let t = 0; t < ms; t += 50) ev.push(...tick(g, 50, opts)); return ev; };

test('a word that reaches the bottom costs a life; three lost words end the game', () => {
  const g = newGame({ seed: 1 });
  const ev = run(g, 60000);
  assert.ok(ev.some((e) => e.type === 'lost'));
  assert.equal(g.lives, 0); assert.ok(g.over);
  assert.equal(g.stats.lost, LIVES);
});

test('while speech is being processed, a word waits at the bottom instead of being lost (briefly)', () => {
  const g = newGame({ seed: 2 });
  run(g, 1300); // first word spawned
  const w = g.words[0];
  w.y = 0.999;
  run(g, HOLD_MS - 200, { hold: true });
  assert.equal(g.lives, LIVES); assert.ok(g.words.includes(w));
  run(g, 600, { hold: true });
  assert.equal(g.lives, LIVES - 1);
});

test('scoring: perfect beats good, earlier is worth more, combos multiply, wrong costs 30 and resets the combo', () => {
  const g = newGame({ seed: 3 });
  run(g, 1300);
  const w = g.words[0];
  w.y = 0;
  const [hit] = applySpeech(g, { outcome: 'hit', hits: [{ id: w.id, grade: 'perfect' }] });
  assert.equal(hit.points, 150); // 100 x1 x1.5 (said at the very top)
  g.words.push({ id: 99, word: 'x', kind: 'plain', y: 1, fallMs: 9000, heldMs: 0 });
  const [low] = applySpeech(g, { outcome: 'hit', hits: [{ id: 99, grade: 'good' }] });
  assert.equal(low.points, 60);
  const before = g.score;
  g.words.push({ id: 100, word: 'pen', kind: 'plain', y: 0.4, fallMs: 9000, heldMs: 0 }); // a word to aim at
  applySpeech(g, { outcome: 'wrong', heard: 'banana' });
  assert.equal(g.score, before - 30); assert.equal(g.combo, 0);
  applySpeech(g, { outcome: 'unclear' });
  assert.equal(g.score, before - 30); assert.equal(g.lives, LIVES);
  assert.equal(multiplier(0), 1); assert.equal(multiplier(4), 1.5); assert.equal(multiplier(40), 3);
});

test('the score may go below zero (rule changed: it used to stop at zero)', () => {
  const g = newGame({ seed: 4 });
  g.words.push({ id: 1, word: 'pen', kind: 'plain', y: 0.3, fallMs: 9000, heldMs: 0 });
  applySpeech(g, { outcome: 'wrong', heard: 'x' });
  assert.equal(g.score, -30);
});

test('waves: every 8 cleared words speeds things up; gold slows time; hearts heal', () => {
  const g = newGame({ seed: 5 });
  for (let i = 0; i < WAVE_SIZE; i++) {
    g.words.push({ id: 100 + i, word: 'w' + i, kind: 'plain', y: 0.5, fallMs: 9000, heldMs: 0 });
    applySpeech(g, { outcome: 'hit', hits: [{ id: 100 + i, grade: 'perfect' }] });
  }
  assert.equal(g.wave, 2);
  assert.ok(waveSpec(5).fallMs < waveSpec(1).fallMs && waveSpec(5).maxActive > waveSpec(1).maxActive);
  assert.ok(waveSpec(50).fallMs >= 5200);
  g.words.push({ id: 200, word: 'gold', kind: 'gold', y: 0.5, fallMs: 9000, heldMs: 0 });
  applySpeech(g, { outcome: 'hit', hits: [{ id: 200, grade: 'perfect' }] });
  assert.ok(g.slowUntil > g.t);
  g.lives = 1;
  g.words.push({ id: 201, word: 'heart', kind: 'heart', y: 0.5, fallMs: 9000, heldMs: 0 });
  applySpeech(g, { outcome: 'hit', hits: [{ id: 201, grade: 'good' }] });
  assert.equal(g.lives, 2);
});

test('the learner’s saved words are used (struggling first), phrases are skipped', () => {
  const now = Date.now();
  const saved = savedForRush([
    { id: 'a', word: 'reliable', srs: { lapses: 0, due: now + 1e9 } },
    { id: 'b', word: 'reluctant', srs: { lapses: 3, due: now - 1 } },
    { id: 'c', word: 'give it up', kind: 'phrase', srs: {} },
    { id: 'd', word: '123', srs: {} },
  ], now);
  assert.deepEqual(saved.map((s) => s.wordId), ['b', 'a']);
  assert.ok(saved[0].boss);
  const g = newGame({ saved, seed: 6 });
  run(g, 120000);
  assert.ok(Object.keys(g.outcomes).some((k) => k === 'reliable' || k === 'reluctant'));
});

test('summary grades saved words once each and lists words to practise with tips', () => {
  const g = newGame({ seed: 7 });
  g.words.push({ id: 1, word: 'pepper', wordId: 'w1', kind: 'plain', y: 0.5, fallMs: 9000, heldMs: 0 });
  g.words.push({ id: 2, word: 'very', wordId: 'w2', kind: 'plain', y: 0.5, fallMs: 9000, heldMs: 0 });
  applySpeech(g, { outcome: 'hit', hits: [{ id: 1, grade: 'perfect' }, { id: 2, grade: 'good' }] });
  const s = summary(g);
  assert.deepEqual(s.grades.sort((a, b) => a.id.localeCompare(b.id)), [{ id: 'w1', quality: 4 }, { id: 'w2', quality: 3 }]);
  assert.equal(s.practise.length, 1); assert.match(s.practise[0].tip, /V/);
});

test('difficulty follows the wave and the learner level; every starter list is speakable', () => {
  assert.equal(tierFor(1, 'A1'), 'easy'); assert.equal(tierFor(5, 'A1'), 'hard'); assert.equal(tierFor(1, 'C1'), 'hard');
  for (const list of Object.values(STARTER)) for (const w of list) assert.match(w, /^[A-Za-z]+$/);
  assert.match(soundTip('paper'), /^P/); assert.match(soundTip('think'), /^TH/); assert.equal(soundTip('mom'), null);
});

test('best score is kept and storage failures are harmless', () => {
  const st = recordRush({ best: 500, games: 2, words: 10 }, { score: 300, perfect: 3, good: 1 });
  assert.deepEqual(st, { best: 500, games: 3, words: 14, last: 300 });
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.deepEqual(loadRushStats(broken), { best: 0, games: 0, words: 0 });
  saveRushStats(st, broken);
});

/* ---------------- unified progressive penalties (Free Play) ---------------- */
import { wrongPenalty, aimedWord } from '../src/lib/rush.js';

const withWords = (...ys) => { const g = newGame({ seed: 9 }); ys.forEach((y, i) => g.words.push({ id: i + 1, word: 'w' + i, kind: 'plain', y, fallMs: 9000, heldMs: 0 })); return g; };
const bad = (g, id) => applySpeech(g, { outcome: 'wrong', heard: 'banana' }, id);

test('Free Play penalties: -30, -15, then -5 on the same word; a new word starts at -30; negative kept', () => {
  assert.deepEqual([1, 2, 3, 7].map(wrongPenalty), [30, 15, 5, 5]);
  const g = withWords(0.5);
  g.score = 10;
  const seq = []; for (let i = 0; i < 4; i++) { bad(g); seq.push(g.score); }
  assert.deepEqual(seq, [-20, -35, -40, -45]);
  g.words.push({ id: 2, word: 'next', kind: 'plain', y: 0.9, fallMs: 9000, heldMs: 0 }); // a new word, now lowest
  bad(g); assert.equal(g.score, -75);
  assert.equal(g.stats.wrong, 5);
});

test('Free Play: the wrong answer counts against the word closest to the ground; correct answers never count', () => {
  const g = withWords(0.2, 0.7);
  bad(g); assert.deepEqual(g.wrongCount, { 2: 1 });
  applySpeech(g, { outcome: 'hit', hits: [{ id: 1, grade: 'perfect' }] });
  assert.deepEqual(g.wrongCount, { 2: 1 });
  assert.equal(aimedWord([]), null);
});

test('Free Play: noise, engine problems, nothing on screen and duplicate callbacks never cost points', () => {
  const g = withWords(0.5);
  applySpeech(g, judge([{ id: 1, word: 'w0' }], [], []));
  applySpeech(g, judge([{ id: 1, word: 'w0' }], ['uh'], [0.1]));
  assert.equal(g.score, 0);
  bad(g, 5); bad(g, 5); bad(g, 5);
  assert.equal(g.score, -30); assert.equal(g.stats.wrong, 1);
  const empty = newGame({ seed: 1 });
  bad(empty); assert.equal(empty.score, 0); assert.equal(empty.stats.wrong, 0);
});

test('Free Play: a new game resets the counters; gold, hearts and saved-word grades still work', () => {
  const g = withWords(0.5); bad(g); bad(g);
  const n = newGame({ seed: 9 });
  assert.deepEqual(n.wrongCount, {}); assert.equal(n.score, 0); assert.equal(n.seen.size, 0);
  n.words.push({ id: 1, word: 'gold', wordId: 'w1', kind: 'gold', y: 0.5, fallMs: 9000, heldMs: 0 });
  applySpeech(n, { outcome: 'hit', hits: [{ id: 1, grade: 'perfect' }] });
  assert.ok(n.slowUntil > n.t);
  n.lives = 1; n.words.push({ id: 2, word: 'heart', kind: 'heart', y: 0.5, fallMs: 9000, heldMs: 0 });
  applySpeech(n, { outcome: 'hit', hits: [{ id: 2, grade: 'good' }] });
  assert.equal(n.lives, 2);
  assert.deepEqual(summary(n).grades, [{ id: 'w1', quality: 4 }]);
});

test('timing and difficulty are unchanged by this update', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((w) => waveSpec(w)), [
    { fallMs: 11000, gapMs: 3400, maxActive: 1 }, { fallMs: 10010, gapMs: 3060, maxActive: 2 },
    { fallMs: 9109, gapMs: 2754, maxActive: 2 }, { fallMs: 8289, gapMs: 2479, maxActive: 3 }, { fallMs: 7543, gapMs: 2231, maxActive: 3 },
  ]);
  assert.equal(multiplier(8), 2);
});
