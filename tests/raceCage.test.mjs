import test from 'node:test';
import assert from 'node:assert/strict';
import { newRace, advance, applyAnswer, active, replayRace, landAttacks, cageWord, cleanAttacks, targetsFor, raceView, CHARGE_MAX, CAGE_MS, CAGE_DELAY, FIRE } from '../src/lib/race.js';
import { cleanLog } from '../src/lib/battle.js';
import { loadPlayer, savePlayer, guessPlayer, cleanPlayerName, COUNTRIES, countryNameAr } from '../src/lib/player.js';

const entry = (t, alts) => cleanLog([{ t, alts, conf: [0.92] }])[0];

/** A phone: says the words, throws cages when full; `attacks` arrive at given race times (as polls bring them). */
function phone(seed, { fire = false, escape = true, incoming = [] } = {}) {
  const r = newRace(seed);
  const log = [];
  let t = 0;
  const said = new Set();
  const say = (alts) => { const last = log.at(-1); if (last && r.t - last.t < 270) return false; const u = entry(r.t, alts); log.push(u); applyAnswer(r, u); return true; };
  while (!r.over && t < 200000) {
    t += 20;
    for (const a of incoming) if (!a.known && t >= a.knownAt) { a.known = true; r.attacks.push({ i: a.i, from: a.from, landAt: a.landAt }); r.attacks.sort((x, y) => x.landAt - y.landAt); }
    advance(r, t);
    if (r.over) break;
    if (fire && r.charge >= CHARGE_MAX) { say([FIRE]); continue; }
    if (r.cage) { if (escape && r.t - r.cage.at > 900) say([r.cage.say]); continue; }
    const o = active(r)[0];
    if (!o) continue;
    if (o.kind === 'bridge' && r.waiting) say([o.words.join(' ')]);
    else if (o.kind !== 'bridge' && o.state === 'idle' && o.at - r.x < 160 && !said.has(o.id)) { if (say([o.say])) said.add(o.id); }
  }
  return { r, log };
}

test('perfect rocks and built bridges fill the cage; throwing empties it; an empty cage cannot be thrown', () => {
  const r = newRace(1);
  assert.deepEqual(applyAnswer(r, entry(0, [FIRE])), [], 'nothing to throw yet');
  const { r: full, log } = phone(1, { fire: true });
  assert.ok(full.fired.length >= 1, 'a good runner throws cages');
  assert.ok(log.filter((u) => u.alts[0] === FIRE).length >= full.fired.length);
  const replay = replayRace(1, log);
  assert.deepEqual(replay.fired, full.fired, 'the server counts the same throws');
});

test('a cage stops the runner until its word is said, or opens by itself after 4 s', () => {
  const r = newRace(2);
  r.attacks = cleanAttacks([{ i: 0, from: 'A', landAt: 1000 }]);
  advance(r, 1000);
  assert.ok(r.cage);
  const x = r.x;
  advance(r, 2500);
  assert.equal(r.x, x, 'caged: no running');
  assert.deepEqual(targetsFor(r), [{ id: 'cage', word: r.cage.say, accept: r.cage.accept }]);
  assert.equal(applyAnswer(r, entry(r.t, ['zebra']))[0].type, 'wrong');
  const ev = applyAnswer(r, entry(r.t, [r.cage.say]));
  assert.equal(ev[0].type, 'free'); assert.equal(ev[0].how, 'word');
  advance(r, 3000);
  assert.ok(r.x > x, 'runs again');

  const q = newRace(2);
  q.attacks = cleanAttacks([{ i: 0, from: 'A', landAt: 1000 }]);
  advance(q, 1000 + CAGE_MS - 20);
  assert.ok(q.cage);
  const ev2 = advance(q, 1000 + CAGE_MS + 20);
  assert.ok(ev2.some((e) => e.type === 'free' && e.how === 'time'));
  assert.equal(q.missed.at(-1).en, cageWord(2, 0, 'A').say, 'the missed cage word goes to the end screen');
});

test('a cage lands after its delay and never before the victim can know about it', () => {
  const a = landAttacks([], [5000, 9000], 'A', 6000);
  assert.deepEqual(a, [{ i: 0, from: 'A', landAt: 7000 }, { i: 1, from: 'A', landAt: 11000 }]);
  const b = landAttacks(a, [5000, 9000, 12000], 'A', 20000);
  assert.equal(b.length, 3);
  assert.equal(b[0].landAt, 7000, 'stored cages never move');
  assert.equal(b[2].landAt, 20000, 'a late-seen cage lands after the victim hears of it');
  assert.equal(CAGE_DELAY, 2000);
});

test('the victim phone and the server replay agree when cages arrive by poll', () => {
  const thrower = phone(11, { fire: true });
  const attacks = landAttacks([], thrower.r.fired, 'A', 0);
  // the victim's phone hears of each cage 700 ms after it was thrown (a poll), always before it lands
  const incoming = attacks.map((a) => ({ ...a, knownAt: thrower.r.fired[a.i] + 700 }));
  const victim = phone(11, { incoming });
  const server = replayRace(11, victim.log, Infinity, attacks);
  assert.equal(server.finishedAt ?? null, victim.r.over ? victim.r.t : null);
  assert.deepEqual(server.stats, victim.r.stats);
  assert.ok(victim.r.stats.cages >= 1);
  assert.ok(raceView(server).escaped >= 1);
});

test('player name and country', () => {
  const m = new Map(); const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.equal(loadPlayer(st), null, 'first time: the game asks');
  savePlayer({ name: '  الحاج <b>  ', country: 'dz' }, st);
  assert.deepEqual(loadPlayer(st), { name: 'الحاج b', country: 'DZ' });
  assert.equal(cleanPlayerName('x'.repeat(40)).length, 20);
  assert.equal(guessPlayer('Hadj', ['ar-DZ']).country, 'DZ');
  assert.equal(COUNTRIES[0], 'DZ');
  assert.ok(countryNameAr('DZ').length > 0);
});
