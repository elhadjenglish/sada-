import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, buildContent } from '../src/lib/worldsCsv.js';
import { CONTENT } from '../src/lib/worldsContent.js';
import {
  WORLDS, STAGES, buildStage, newStage, tickStage, judgeStage, applyStage, stageResult, reviewPick, seedFor,
  loadProgress, saveProgress, sanitize, emptyProgress, isUnlocked, worldUnlocked, recordStage, currentStage, worldStars,
  practiseList, stageRecord, PROGRESS_KEY, STAGE_SPEC,
} from '../src/lib/worlds.js';
import { LIVES } from '../src/lib/rush.js';

const csv = (f) => parseCsv(readFileSync(new URL(`../content/${f}`, import.meta.url), 'utf8'));

/* ---------------- workbook content ---------------- */

test('the app content is exactly the reviewed workbook (generated file is up to date)', () => {
  assert.deepEqual(buildContent(csv('speaking-rush-words.csv'), csv('speaking-rush-levels.csv')), CONTENT);
});

test('workbook: 3 worlds, 10 stages in the agreed order, 50 new items per world, all with Arabic', () => {
  assert.deepEqual(WORLDS.map((w) => [w.name, w.sound]), [['Everyday Life', 'P/B'], ['Food & Drinks', 'V/F'], ['People & Feelings', 'TH']]);
  assert.deepEqual(STAGES.map((s) => s.type), ['Learn', 'Learn', 'Sound', 'Learn', 'Twins', 'Recall', 'Phrases', 'Review', 'Speed', 'Boss']);
  assert.deepEqual(STAGES.map((s) => s.falls), [8, 8, 8, 8, 10, 12, 8, 12, 14, 16]);
  for (const w of WORLDS) {
    assert.equal(w.items.length, 50);
    for (const i of w.items) { assert.ok(i.en && /[؀-ۿ]/.test(i.ar), i.key); }
    // every Sound / Twins word has its own sound and a tip for exactly that sound
    for (const i of w.items.filter((x) => x.level === 3 || x.level === 5)) {
      assert.ok(i.sound && i.tip.startsWith(i.sound.split(' ')[0]), `${i.key} ${i.sound}`);
    }
  }
});

test('workbook parsing refuses inconsistent content', () => {
  const words = csv('speaking-rush-words.csv'), levels = csv('speaking-rush-levels.csv');
  assert.throws(() => buildContent(words.slice(0, -1), levels), /has 7 items/);
  const badTwin = words.map((r) => [...r]);
  const i = badTwin.findIndex((r) => r[3] === 'pin');
  badTwin[i][12] = 'Pair: pin / ben.';
  assert.throws(() => buildContent(badTwin, levels), /not a pair/);
  assert.equal(parseCsv('a,"b, c","d ""e"""\n1,2,3\n')[0][2], 'd "e"');
});

test('workbook details kept: accepted spellings, twin rules, leave/leaf is Close, mouth/mouse not used', () => {
  const w1 = WORLDS[0], w2 = WORLDS[1], w3 = WORLDS[2];
  assert.deepEqual(w1.items.find((i) => i.en === 'week').accept, ['weak']);
  assert.deepEqual(w1.items.find((i) => i.en === 'pear').accept, ['pair', 'pare']);
  assert.equal(w2.items.find((i) => i.en === 'leave').twin.ifOtherHeard, 'close');
  assert.equal(w2.items.find((i) => i.en === 'van').twin.ifOtherHeard, 'wrong');
  assert.ok(!w3.items.some((i) => i.en === 'mouth' || i.en === 'mouse'));
  assert.equal(w3.items.find((i) => i.en === 'thirst').twin.with, 'first');
});

/* ---------------- what each stage contains ---------------- */

test('each stage has the workbook number of falling items, from the right levels, never repeated', () => {
  for (const w of WORLDS) {
    for (const s of STAGES) {
      const items = buildStage(w.id, s.no);
      assert.equal(items.length, s.falls, `${w.id} stage ${s.no}`);
      assert.equal(new Set(items.map((i) => i.key)).size, items.length, `${w.id} stage ${s.no} repeats`);
      const lv = items.map((i) => i.level);
      if ([1, 2, 3, 4, 7].includes(s.no)) assert.ok(lv.every((l) => l === s.no));
      if (s.no === 5) assert.ok(lv.every((l) => l === 5) && items.every((i) => i.twin));
      if (s.no === 6) assert.ok(items.every((i) => [1, 2, 4].includes(i.level) && i.recall && i.show === i.ar));
      if (s.no === 9) { assert.ok(lv.every((l) => l >= 1 && l <= 4)); assert.equal(items.filter((i) => i.gold).length, 2); }
    }
  }
});

test('Learn keeps workbook order; selections are deterministic and change between plays', () => {
  assert.deepEqual(buildStage('w1', 1).map((i) => i.say), ['bed', 'door', 'window', 'table', 'chair', 'phone', 'cup', 'bag']);
  assert.deepEqual(buildStage('w2', 6, { plays: 3 }), buildStage('w2', 6, { plays: 3 }));
  assert.notDeepEqual(buildStage('w2', 6, { plays: 0 }).map((i) => i.key), buildStage('w2', 6, { plays: 1 }).map((i) => i.key));
  assert.notEqual(seedFor('w1', 6, 0), seedFor('w2', 6, 0));
});

test('Boss: 6 words + 2 full twin pairs + 2 phrases + 4 recall items, no word twice', () => {
  for (const w of WORLDS) for (let plays = 0; plays < 5; plays++) {
    const b = buildStage(w.id, 10, { plays });
    const twins = b.filter((i) => i.twin);
    assert.equal(b.filter((i) => !i.twin && !i.recall && !i.phrase).length, 6);
    assert.equal(twins.length, 4);
    for (const t of twins) assert.ok(twins.some((x) => x.say === t.twin.decoy), 'pairs are complete');
    assert.equal(b.filter((i) => i.phrase).length, 2);
    assert.equal(b.filter((i) => i.recall).length, 4);
    assert.equal(new Set(b.map((i) => i.key)).size, 16);
  }
});

test('Review: missed and twin mix-ups first, then Close, then filler; never phrases; fills when history is empty', () => {
  const w = WORLDS[0];
  const k = (en) => `w1:${en}`;
  const history = {
    [k('bed')]: { last: 'close', misses: 0 },
    [k('pin')]: { last: 'wrong', misses: 1 },
    [k('paper')]: { last: 'lost', misses: 3 },
    [k('door')]: { last: 'perfect', misses: 2 },
    [k('good morning')]: { last: 'lost', misses: 1 },
  };
  const picks = reviewPick(w, history, () => 0.5, 12).map((i) => i.en);
  assert.deepEqual(picks.slice(0, 3), ['paper', 'pin', 'bed']);
  assert.equal(picks.length, 12);
  assert.ok(!picks.includes('good morning'));
  assert.equal(new Set(picks).size, 12);
  const fresh = buildStage('w1', 8).map((i) => i.level);
  assert.ok(fresh.every((l) => l >= 1 && l <= 4));
});

/* ---------------- playing a stage ---------------- */

const play = (g, ms, opts) => { const ev = []; for (let t = 0; t < ms; t += 50) ev.push(...tickStage(g, 50, opts)); return ev; };
const sayAllOnScreen = (g, grade = 'perfect') => {
  for (const w of g.words.filter((x) => !x.decoy)) applyStage(g, judgeStage(g, grade === 'perfect' ? [w.word] : ['zzz'], [0.9]));
};
function runPerfect(worldId, stageNo, items = buildStage(worldId, stageNo)) {
  const g = newStage(worldId, stageNo, items);
  for (let i = 0; i < 2000 && !g.done && !g.over; i++) { tickStage(g, 100); sayAllOnScreen(g); }
  return g;
}

test('a perfect run finishes every stage of every world with 3 stars', () => {
  for (const w of WORLDS) for (const s of STAGES) {
    const g = runPerfect(w.id, s.no);
    const r = stageResult(g);
    assert.ok(g.done && !g.over, `${w.id}/${s.no}`);
    assert.equal(r.stars, 3, `${w.id}/${s.no}`);
    assert.equal(g.stats.perfect, s.falls);
  }
});

test('Recall: the Arabic meaning is shown, the English word must be said', () => {
  const items = buildStage('w2', 6);
  const g = newStage('w2', 6, items);
  play(g, 1300);
  const w = g.words[0];
  assert.equal(w.item.show, w.item.ar);
  assert.equal(judgeStage(g, [w.item.ar], [0.9]).outcome, 'unclear'); // saying the Arabic is not counted either way
  assert.equal(judgeStage(g, [w.item.say], [0.9]).outcome, 'hit');
});

test('accepted spellings count as Perfect (week / weak)', () => {
  const g = newStage('w1', 4, buildStage('w1', 4).filter((i) => i.say === 'week'));
  play(g, 1300);
  const r = judgeStage(g, ['weak'], [0.9]);
  assert.equal(r.outcome, 'hit'); assert.equal(r.hits[0].grade, 'perfect');
});

test('Twins: the decoy falls beside the word, costs nothing when it lands; saying it is Wrong (−30)', () => {
  const items = buildStage('w1', 5).filter((i) => i.say === 'pin');
  const g = newStage('w1', 5, items);
  play(g, 1300);
  assert.equal(g.words.length, 2);
  const [t, d] = [g.words.find((w) => !w.decoy), g.words.find((w) => w.decoy)];
  assert.equal(d.word, 'bin'); assert.notEqual(t.lane, d.lane);
  g.score = 100;
  const ev = applyStage(g, judgeStage(g, ['bin'], [0.9]));
  assert.equal(ev[0].type, 'wrong'); assert.equal(g.score, 70); assert.equal(g.stats.wrong, 1);
  applyStage(g, judgeStage(g, ['pin'], [0.9]));
  assert.equal(g.results['w1:pin'], 'perfect');
  assert.ok(!g.words.length, 'its decoy goes with it');
  tickStage(g, 50);
  assert.ok(g.done);
  assert.equal(stageResult(g).accuracy, 0.5, 'a twin mix-up lowers accuracy: 1 perfect / (1 perfect + 1 wrong)');
  assert.equal(stageResult(g).stars, 0, '50% is below the first star');
  assert.equal(practiseList(g)[0].out, 'twin');
});

test('Twins: leave / leaf (sound at the end of the word) counts as Close, never Wrong', () => {
  const items = buildStage('w2', 5).filter((i) => i.say === 'leave');
  const g = newStage('w2', 5, items);
  play(g, 1300);
  const r = judgeStage(g, ['leaf'], [0.9]);
  assert.equal(r.outcome, 'hit'); assert.equal(r.hits[0].grade, 'good'); assert.equal(r.hits[0].note, 'twin');
  applyStage(g, r);
  assert.equal(g.stats.wrong, 0); assert.equal(g.results['w2:leave'], 'close');
});

test('a twin decoy landing never costs a life; the word itself landing does', () => {
  const g = newStage('w3', 5, buildStage('w3', 5).slice(0, 1));
  play(g, 1300);
  const t = g.words.find((w) => !w.decoy);
  const d = g.words.find((w) => w.decoy);
  d.y = 0.999; t.y = 0.5;
  play(g, 200);
  assert.equal(g.lives, LIVES);
  t.y = 0.999;
  play(g, 200);
  assert.equal(g.lives, LIVES - 1); assert.equal(g.results[t.item.key], 'lost');
});

test('while speech is being processed, a word waits at the bottom instead of being lost', () => {
  const g = newStage('w1', 1, buildStage('w1', 1).slice(0, 1));
  play(g, 1300);
  g.words[0].y = 0.999;
  play(g, 1200, { hold: true });
  assert.equal(g.lives, LIVES);
});

/* ---------------- stars ---------------- */

const fake = (o) => ({ done: true, over: false, score: 0, bestCombo: 0, stats: { perfect: 0, close: 0, wrong: 0, lost: 0, unclear: 0, ...o } });

test('stars: (Perfect + 0.6 Close) / (Perfect + Close + Wrong + Missed); 60/75/90% and no wrong words; noise not counted', () => {
  assert.equal(stageResult(fake({ perfect: 6, lost: 4 })).stars, 1);   // 60%
  assert.equal(stageResult(fake({ perfect: 5, lost: 5 })).stars, 0);   // 50%
  assert.equal(stageResult(fake({ perfect: 6, close: 4, lost: 0 })).stars, 2); // (6 + 2.4) / 10 = 84%
  assert.equal(stageResult(fake({ perfect: 9, lost: 1 })).stars, 3);   // 90%
  assert.equal(stageResult(fake({ perfect: 10, wrong: 1 })).stars, 2); // 10/11 = 91%, but a wrong word: no 3rd star
  assert.equal(stageResult(fake({ perfect: 8, wrong: 2 })).accuracy, 0.8); // wrong words lower accuracy
  assert.equal(stageResult(fake({ perfect: 6, wrong: 1 })).stars, 2);       // 6/7 = 86%
  assert.equal(stageResult(fake({ perfect: 6, wrong: 4 })).stars, 1);       // 6/10 = 60%
  assert.equal(stageResult(fake({ perfect: 6, wrong: 3, lost: 2 })).stars, 0); // 6/11 = 55%
  const both = stageResult(fake({ perfect: 5, close: 5, wrong: 2, lost: 3 }));
  assert.ok(Math.abs(both.accuracy - 8 / 15) < 1e-9);                       // (5 + 3) / (5 + 5 + 2 + 3)
  const noisy = stageResult(fake({ perfect: 8, unclear: 40 }));
  assert.equal(noisy.accuracy, 1); assert.equal(noisy.stars, 3);       // "didn't catch that" never lowers accuracy
  assert.equal(stageResult({ ...fake({ perfect: 10 }), done: false, over: true }).stars, 0); // lives gone: not finished
});

test('losing all lives ends the stage without stars', () => {
  const g = newStage('w1', 9, buildStage('w1', 9));
  play(g, 120000);
  assert.ok(g.over); assert.equal(stageResult(g).stars, 0);
});

/* ---------------- progress ---------------- */

function mem(init = {}) { const m = { ...init }; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; }, m }; }
const finish = (p, w, s, stars) => {
  const g = newStage(w, s, []);
  g.done = true; g.stats.perfect = stars >= 3 ? 10 : stars === 2 ? 8 : stars === 1 ? 6 : 0; g.stats.lost = 10 - g.stats.perfect;
  return recordStage(p, g).progress;
};

test('unlocking: stage by stage with 1 star; the next world opens after the Boss; nothing opens by itself', () => {
  let p = emptyProgress();
  assert.ok(isUnlocked(p, 'w1', 1)); assert.ok(!isUnlocked(p, 'w1', 2)); assert.ok(!worldUnlocked(p, 'w2'));
  p = finish(p, 'w1', 1, 0);
  assert.ok(!isUnlocked(p, 'w1', 2), 'no stars, no unlock');
  for (let s = 1; s <= 9; s++) p = finish(p, 'w1', s, 1);
  assert.ok(isUnlocked(p, 'w1', 10)); assert.ok(!worldUnlocked(p, 'w2'));
  p = finish(p, 'w1', 10, 1);
  assert.ok(worldUnlocked(p, 'w2')); assert.ok(!worldUnlocked(p, 'w3'));
  assert.equal(currentStage(p, 'w2'), 1); assert.equal(worldStars(p, 'w1'), 10);
});

test('best result is kept when a replay goes worse', () => {
  let p = finish(emptyProgress(), 'w1', 1, 3);
  p = finish(p, 'w1', 1, 1);
  assert.equal(stageRecord(p, 'w1', 1).stars, 3); assert.equal(stageRecord(p, 'w1', 1).plays, 2);
});

test('progress survives a restart; broken or old data never crashes and is not silently thrown away', () => {
  const st = mem();
  let p = finish(emptyProgress(), 'w1', 1, 2);
  assert.ok(saveProgress(p, st));
  assert.deepEqual(loadProgress(st), p);
  const bad = mem({ [PROGRESS_KEY]: '{not json' });
  assert.deepEqual(loadProgress(bad), emptyProgress());
  assert.equal(bad.m['sada-rush-worlds-v1-unreadable'], '{not json'); // a copy is kept
  const old = sanitize({ stages: { w1s1: { stars: 7, best: 'x' }, w9s1: { stars: 3 }, junk: 1 }, history: { w1: { 'w1:bed': { last: 'lost', misses: 2 }, 'w1:nope': { last: 'lost' } } } });
  assert.deepEqual(old.stages, { w1s1: { stars: 3, best: 0, acc: 0, plays: 0 } });
  assert.deepEqual(old.history, { w1: { 'w1:bed': { last: 'lost', misses: 2 } } });
  assert.deepEqual(loadProgress({ getItem() { throw new Error('blocked'); } }), emptyProgress());
  assert.deepEqual(sanitize(null), emptyProgress()); assert.deepEqual(sanitize('x'), emptyProgress());
});

test('Worlds progress is stored apart from Free Play and from the saved words', () => {
  const st = mem({ 'sada-rush-v1': JSON.stringify({ best: 900, games: 4, words: 50 }), 'sada:v1': '{"words":[]}' });
  saveProgress(finish(emptyProgress(), 'w1', 1, 3), st);
  assert.equal(st.m['sada-rush-v1'], JSON.stringify({ best: 900, games: 4, words: 50 }));
  assert.equal(st.m['sada:v1'], '{"words":[]}');
  assert.ok(st.m[PROGRESS_KEY]);
});

test('word history feeds the next Review: what was missed comes back first', () => {
  const items = buildStage('w1', 1);
  const g = newStage('w1', 1, items);
  play(g, 1300);
  const first = g.words[0];
  first.y = 0.999; play(g, 100);                         // "bed" is missed
  for (let i = 0; i < 400 && !g.done && !g.over; i++) { tickStage(g, 100); sayAllOnScreen(g); }
  const { progress } = recordStage(emptyProgress(), g);
  assert.equal(progress.history.w1['w1:bed'].last, 'lost');
  assert.equal(buildStage('w1', 8, { history: progress.history.w1 })[0].say, 'bed');
});

test('stage timing makes sense: Speed and Boss fall faster than Learn; phrases get the most time', () => {
  assert.ok(STAGE_SPEC[9].fallMs < STAGE_SPEC[1].fallMs && STAGE_SPEC[10].fallMs < STAGE_SPEC[1].fallMs);
  assert.ok(STAGE_SPEC[7].fallMs >= Math.max(...Object.values(STAGE_SPEC).map((s) => s.fallMs)));
  assert.ok(STAGE_SPEC[3].tips && STAGE_SPEC[5].tips && !STAGE_SPEC[1].tips && !STAGE_SPEC[2].tips && !STAGE_SPEC[4].tips);
});

/* ---------------- progressive wrong-answer penalties ---------------- */
import { wrongPenalty, nextAfter } from '../src/lib/worlds.js';
import { initialNav, navReduce } from '../src/lib/worldsNav.js';

const onScreen = (worldId, stageNo, n = 1) => {
  const g = newStage(worldId, stageNo, buildStage(worldId, stageNo).slice(0, n));
  play(g, 1300);
  return g;
};
const wrong = (g, id) => applyStage(g, { outcome: 'wrong', hits: [], heard: 'banana' }, id);

test('penalties per word: -30, then -15, then -5 each; the score may go below zero', () => {
  assert.deepEqual([1, 2, 3, 4, 9].map(wrongPenalty), [30, 15, 5, 5, 5]);
  const g = onScreen('w1', 1);
  g.score = 10;
  const seq = [];
  for (let i = 0; i < 3; i++) { wrong(g); seq.push(g.score); }
  assert.deepEqual(seq, [-20, -35, -40]);
  wrong(g); assert.equal(g.score, -45);
  assert.equal(g.stats.wrong, 4);
  const g0 = onScreen('w1', 1);
  wrong(g0); assert.equal(g0.score, -30, 'applies even at zero');
});

test('a different word starts again at -30; points earned afterwards lift a negative score', () => {
  const g = newStage('w1', 1, buildStage('w1', 1).slice(0, 2));
  play(g, 1300);
  wrong(g); wrong(g);                                     // first word: -30, -15
  assert.equal(g.score, -45);
  const first = g.words[0];
  applyStage(g, judgeStage(g, [first.word], [0.9]));      // say it right
  const afterHit = g.score;
  assert.ok(afterHit > -45);
  play(g, 4000);                                          // the second word appears
  assert.ok(g.words.length >= 1);
  wrong(g);
  assert.equal(g.score, afterHit - 30, 'new word, new sequence');
});

test('a retry is a fresh game: counters, score, lives and combo start again', () => {
  const g = onScreen('w1', 1);
  wrong(g); wrong(g);
  const again = newStage('w1', 1, buildStage('w1', 1, { plays: 1 }));
  assert.deepEqual(again.wrongCount, {}); assert.equal(again.score, 0); assert.equal(again.lives, LIVES); assert.equal(again.combo, 0);
  play(again, 1300);
  wrong(again); assert.equal(again.score, -30);
});

test('technical problems and noise never cost points or count as wrong', () => {
  const g = onScreen('w2', 1);
  applyStage(g, judgeStage(g, [], []));
  applyStage(g, judgeStage(g, ['uh'], [0.1]));
  applyStage(g, { outcome: 'unclear', hits: [], heard: '' });
  assert.equal(g.score, 0); assert.equal(g.stats.wrong, 0); assert.deepEqual(g.wrongCount, {});
  const empty = newStage('w2', 1, []);                    // nothing on screen: nothing to answer
  wrong(empty); assert.equal(empty.score, 0); assert.equal(empty.stats.wrong, 0);
});

test('the same recogniser answer delivered twice is applied once', () => {
  const g = onScreen('w1', 1);
  wrong(g, 7); wrong(g, 7);
  assert.equal(g.score, -30); assert.equal(g.stats.wrong, 1);
  wrong(g, 8);
  assert.equal(g.score, -45);
  const h = onScreen('w1', 2);
  const w = h.words[0];
  const r = judgeStage(h, [w.word], [0.9]);
  applyStage(h, r, 1); applyStage(h, r, 1);
  assert.equal(h.stats.perfect, 1);
});

test('a twin mix-up counts against the word that was aimed at', () => {
  const g = newStage('w1', 5, buildStage('w1', 5).filter((i) => i.say === 'pin'));
  play(g, 1300);
  applyStage(g, judgeStage(g, ['bin'], [0.9]));
  applyStage(g, judgeStage(g, ['bin'], [0.9]));
  assert.equal(g.score, -45); assert.equal(g.wrongCount['w1:pin'], 2);
});

test('stars come from accuracy, never from the score', () => {
  const rich = stageResult({ ...fake({ perfect: 5, lost: 5 }), score: 999999 });
  const poor = stageResult({ ...fake({ perfect: 9, lost: 1 }), score: -500 });
  assert.equal(rich.stars, 0); assert.equal(poor.stars, 3);
});

/* ---------------- navigation ---------------- */

const opened = (upTo) => { let p = emptyProgress(); for (let s = 1; s <= upTo; s++) p = finish(p, 'w1', s, 2); return p; };

test('nextAfter: next stage, next world after the Boss, never a locked stage', () => {
  let p = opened(3);
  assert.deepEqual(nextAfter(p, 'w1', 3), { worldId: 'w1', stageNo: 4 });
  assert.equal(nextAfter(p, 'w1', 4), null, 'stage 5 is still locked');
  p = opened(10);
  assert.deepEqual(nextAfter(p, 'w1', 10), { worldId: 'w2', stageNo: 1 });
  assert.equal(nextAfter(emptyProgress(), 'w3', 10), null);
});

test('Next stage: back to the map, transition, then the card of the next stage; the game starts only on Start', () => {
  const p = opened(1);
  let s = initialNav('w1');
  s = navReduce(s, { type: 'TAP_NODE', stageNo: 1 });
  s = navReduce(s, { type: 'START', progress: emptyProgress() });
  assert.equal(s.mode, 'playing'); assert.deepEqual(s.run, { worldId: 'w1', stageNo: 1, attempt: 1 });
  s = navReduce(s, { type: 'NEXT', progress: p });
  assert.equal(s.mode, 'transition'); assert.equal(s.run, null); assert.equal(s.picked, null);
  assert.deepEqual(s.trans, { from: { worldId: 'w1', stageNo: 1 }, to: { worldId: 'w1', stageNo: 2 } });
  const tapDuring = navReduce(s, { type: 'TAP_NODE', stageNo: 1 });
  assert.equal(tapDuring, s, 'taps are ignored while the map moves');
  assert.equal(navReduce(s, { type: 'START', progress: p }), s, 'no game before the card');
  assert.equal(navReduce(s, { type: 'NEXT', progress: p }), s, 'a second Next does nothing');
  s = navReduce(s, { type: 'TRANSITION_DONE' });
  assert.equal(s.mode, 'card'); assert.equal(s.picked, 2);
  assert.equal(navReduce(s, { type: 'TRANSITION_DONE' }), s);
  s = navReduce(s, { type: 'START', progress: p });
  assert.deepEqual(s.run, { worldId: 'w1', stageNo: 2, attempt: 2 });
  assert.equal(navReduce(s, { type: 'START', progress: p }), s, 'a double tap on Start cannot start two games');
});

test('Next after the Boss moves to the next world; with nothing open it just returns to the map', () => {
  const p = opened(10);
  let s = { ...initialNav('w1'), mode: 'playing', run: { worldId: 'w1', stageNo: 10, attempt: 3 }, attempts: 3 };
  const n = navReduce(s, { type: 'NEXT', progress: p });
  assert.equal(n.worldId, 'w2'); assert.deepEqual(n.trans.to, { worldId: 'w2', stageNo: 1 });
  s = { ...initialNav('w1'), mode: 'playing', run: { worldId: 'w1', stageNo: 4, attempt: 1 }, attempts: 1 };
  const m = navReduce(s, { type: 'NEXT', progress: opened(3) });
  assert.equal(m.mode, 'map'); assert.equal(m.trans, null);
});

test('Try again restarts the same stage as a new attempt and keeps saved progress; locked stages never start', () => {
  const p = opened(4);
  for (const stageNo of [1, 2, 3, 4, 5]) {
    let s = navReduce({ ...initialNav('w1'), attempts: 5 }, { type: 'TAP_NODE', stageNo });
    s = navReduce(s, { type: 'START', progress: p });
    const r = navReduce(s, { type: 'RETRY' });
    assert.equal(r.mode, 'playing'); assert.equal(r.run.stageNo, stageNo); assert.notEqual(r.run.attempt, s.run.attempt);
  }
  assert.equal(stageRecord(p, 'w1', 1).stars, 2, 'progress untouched');
  let s = navReduce(initialNav('w1'), { type: 'TAP_NODE', stageNo: 6 });
  assert.equal(s.mode, 'card');
  assert.equal(navReduce(s, { type: 'START', progress: p }).mode, 'card', 'locked stage 6 cannot start');
  s = navReduce({ ...s, mode: 'playing', run: { worldId: 'w1', stageNo: 3, attempt: 9 } }, { type: 'TO_MAP' });
  assert.equal(s.mode, 'map'); assert.equal(s.run, null);
});
