import test from 'node:test';
import assert from 'node:assert/strict';
import { newRace, tick, active, targetsFor, applyBridge, applyRocks, prefixMatch, raceStars, raceWords, RUN, FREEZE_MS, PATTERN, saveRaceBest, loadRaceBest } from '../src/lib/race.js';
import { BRIDGE_SENTENCES } from '../src/lib/raceContent.js';

const run = (r, ms, step = 16) => { const ev = []; for (let t = 0; t < ms && !r.over; t += step) ev.push(...tick(r, step)); return ev; };

test('the same seed gives the same race; obstacles never overlap on screen', () => {
  const a = newRace(42), b = newRace(42);
  assert.deepEqual(a.obstacles.map((o) => o.show || o.en), b.obstacles.map((o) => o.show || o.en));
  assert.equal(a.obstacles.length, PATTERN.length);
  for (let i = 1; i < a.obstacles.length; i++) assert.ok(a.obstacles[i].at - a.obstacles[i - 1].at > 320);
  assert.ok(raceWords().length >= 20);
  for (const o of a.obstacles.filter((x) => x.kind === 'bridge')) assert.notEqual(o.shown.join(' '), o.words.join(' '));
});

test('a rock that is not said freezes the runner for 2 s', () => {
  const r = newRace(1);
  let ev = [];
  for (let i = 0; i < 2000 && !ev.some((e) => e.type === 'smash'); i++) ev = ev.concat(tick(r, 16));
  assert.ok(ev.some((e) => e.type === 'smash'));
  assert.equal(r.stats.hits, 1);
  const x = r.x;
  tick(r, FREEZE_MS / 2);
  assert.equal(r.x, x, 'frozen');
  assert.equal(r.missed[0].en, r.obstacles[0].say);
});

test('saying the rock word breaks it, and the runner goes on', () => {
  const r = newRace(1);
  run(r, 2000);
  const rock = active(r)[0];
  assert.ok(rock && rock.kind === 'rock');
  assert.deepEqual(targetsFor(r)[0], { id: rock.id, word: rock.say, accept: rock.accept });
  const ev = applyRocks(r, { outcome: 'hit', hits: [{ id: rock.id, grade: 'perfect' }] });
  assert.equal(ev[0].type, 'break');
  run(r, 10000);
  assert.equal(r.stats.hits, 0);
  assert.equal(r.stats.perfect, 1);
  assert.deepEqual(applyRocks(r, { outcome: 'unclear', heard: 'x' })[0].type, 'unclear');
});

test('a bridge is built word by word, in order; the runner waits at the edge', () => {
  const r = newRace(3);
  const br = r.obstacles.find((o) => o.kind === 'bridge');
  // skip the rocks before it
  for (const o of r.obstacles) if (o.kind !== 'bridge' && o.at < br.at) o.state = 'broken';
  const ev = run(r, 60000);
  assert.ok(ev.some((e) => e.type === 'edge'));
  assert.ok(r.waiting);
  assert.ok(r.x < br.at);
  const w = br.words;
  assert.deepEqual(applyBridge(r, br, [`um ${w[0]} ${w[1]}`]).map((e) => e.type), ['plank']);
  assert.equal(br.built, 2);
  if (w.length > 3) assert.deepEqual(applyBridge(r, br, [w[w.length - 1]]).map((e) => e.type), ['order']);
  applyBridge(r, br, [w.join(' ')]); // starting the sentence again also works
  assert.ok(br.done);
  run(r, 3000);
  assert.ok(r.x > br.at);
});

test('order matters; homophones count', () => {
  assert.equal(prefixMatch(['i', 'like', 'green', 'tea'], 'I like green tea'), 4);
  assert.equal(prefixMatch(['i', 'like', 'green', 'tea'], 'like I'), 0);
  assert.equal(prefixMatch(['we', 'go', 'to', 'school'], 'we go two school'), 4);
  for (const s of BRIDGE_SENTENCES) assert.ok(s.en.split(' ').length >= 3 && s.en.split(' ').length <= 5 && s.ar);
});

test('finishing, stars and best time', () => {
  const r = newRace(5);
  for (const o of r.obstacles) { if (o.kind === 'bridge') { o.built = o.words.length; o.done = true; } else o.state = 'broken'; }
  const ev = run(r, 200000, 50);
  assert.equal(ev.at(-1).type, 'finish');
  assert.ok(Math.abs(r.t - r.finish / RUN) < 200);
  assert.equal(raceStars(r), 3);
  const m = new Map(); const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.equal(saveRaceBest(80000, st), true);
  assert.equal(saveRaceBest(90000, st), false);
  assert.equal(loadRaceBest(st), 80000);
});

test('an Arabic rock shows one short meaning', async () => {
  const { shortAr } = await import('../src/lib/race.js');
  assert.equal(shortAr('حديقة عامة (ويعني أيضًا: يركن السيارة)'), 'حديقة عامة');
  assert.equal(shortAr('رضيع / طفل صغير'), 'رضيع');
  assert.equal(shortAr('نافذة'), 'نافذة');
  for (const s of [1, 2, 3, 4, 5]) for (const o of newRace(s).obstacles.filter((x) => x.kind === 'rockAr')) assert.ok(o.show.length <= 14, o.show);
});
