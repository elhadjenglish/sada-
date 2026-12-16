import test from 'node:test';
import assert from 'node:assert/strict';
import { newRace, advance, applyAnswer, active, replayRace, raceView, raceDecide, oppNow, STEP, RACE_MAX_MS, FINISH_WAIT_MS } from '../src/lib/race.js';
import { cleanLog } from '../src/lib/battle.js';

/** A phone playing a race with uneven frame times; `skill` 1 says everything, 0 says nothing. */
function playOnPhone(seed, skill = 1, rand = mulberry(seed)) {
  const r = newRace(seed);
  const log = [];
  let t = 0, finishedAt = null;
  const said = new Set();
  while (!r.over && t < 200000) {
    t += 8 + Math.floor(rand() * 40);               // 8..48 ms frames
    for (const e of advance(r, t)) if (e.type === 'finish') finishedAt = e.t;
    if (r.over) break;
    const last = log[log.length - 1];
    if (last && r.t - last.t < 270) continue;
    const o = active(r)[0];
    if (!o || rand() > skill) continue;
    let alts = null;
    if (o.kind === 'bridge' && r.waiting) alts = [o.words.join(' ')];
    if (o.kind !== 'bridge' && o.state === 'idle' && o.at - r.x < 160 && !said.has(o.id)) { alts = [o.say]; said.add(o.id); }
    if (!alts) continue;
    const [u] = cleanLog([{ t: r.t, alts, conf: [0.92] }]);
    log.push(u);
    applyAnswer(r, u);
  }
  return { r, log, finishedAt };
}
function mulberry(a) { return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('the server replay of a phone log lands exactly where the phone did', () => {
  for (const seed of [1, 7, 42, 999]) {
    const phone = playOnPhone(seed, 1);
    assert.ok(phone.r.over, 'a good runner finishes');
    const server = replayRace(seed, phone.log);
    assert.equal(server.finishedAt, phone.finishedAt);
    assert.deepEqual(server.stats, phone.r.stats);
    assert.equal(phone.r.stats.hits, 0);
    assert.ok(phone.log.every((u) => u.t % STEP === 0));
  }
});

test('a runner who says nothing still crosses later, frozen at every rock and stuck at the first bridge', () => {
  const r = replayRace(3, [], 100000);
  assert.equal(r.finishedAt, null);
  assert.ok(r.waiting);
  assert.equal(raceView(r).hits, 3);
});

test('who wins', () => {
  assert.deepEqual(raceDecide({ finishedAt: 70000 }, { finishedAt: 72000 }, 72000), { winner: 'A', reason: 'finished' });
  assert.equal(raceDecide({ finishedAt: 70000 }, { finishedAt: null }, 70000 + FINISH_WAIT_MS - 1), null, 'B might still have crossed first');
  assert.deepEqual(raceDecide({ finishedAt: 70000 }, { finishedAt: null }, 70000 + FINISH_WAIT_MS + 1), { winner: 'A', reason: 'finished' });
  assert.deepEqual(raceDecide({ x: 10 }, { x: 900 }, RACE_MAX_MS + 1), { winner: 'B', reason: 'time' });
  assert.equal(raceDecide({ x: 10 }, { x: 900 }, 1000), null);
});

test('the opponent moves on between polls, but not while frozen or waiting', () => {
  const v = { x: 100, t: 10000, frozen: 0, waiting: false, finishedAt: null };
  assert.ok(oppNow(v, 10500, 5000).x > 100);
  assert.ok(oppNow(v, 30000, 5000).x <= 100 + 0.062 * 1500 + 0.01, 'never guesses far ahead');
  assert.equal(oppNow({ ...v, frozen: 1500 }, 10500, 5000).x, 100);
  assert.equal(oppNow({ ...v, frozen: 1500 }, 10500, 5000).frozen, true);
  assert.equal(oppNow({ ...v, waiting: true }, 12000, 5000).x, 100);
  assert.equal(oppNow({ ...v, finishedAt: 9000 }, 12000, 5000).x, 5000);
});

/* ---------------- server: race rooms over a fake Redis ---------------- */
function fakeRedis() {
  const db = new Map();
  const get = (k) => { const v = db.get(k); if (!v) return null; if (v.exp && v.exp < Date.now()) { db.delete(k); return null; } return v.val; };
  globalThis.fetch = async (url, opts) => {
    const out = JSON.parse(opts.body).map(([c, key, ...a]) => {
      switch (c) {
        case 'GET': return { result: get(key) };
        case 'GETDEL': { const v = get(key); db.delete(key); return { result: v }; }
        case 'DEL': db.delete(key); return { result: 1 };
        case 'INCR': { const n = Number(get(key) || 0) + 1; db.set(key, { val: String(n) }); return { result: n }; }
        case 'EXPIRE': return { result: 1 };
        case 'SET': { const nx = a.includes('NX'); const ex = a.indexOf('EX'); if (nx && get(key) !== null) return { result: null };
          db.set(key, { val: a[0], exp: ex >= 0 ? Date.now() + Number(a[ex + 1]) * 1000 : 0 }); return { result: 'OK' }; }
        default: return { error: 'unknown' };
      }
    });
    return { ok: true, json: async () => out };
  };
}
process.env.UPSTASH_REDIS_REST_URL = 'https://fake';
process.env.UPSTASH_REDIS_REST_TOKEN = 't';
process.env.MODEL_API_KEY = 'x';
const { default: handler } = await import('../api/battle.js');
async function call(body) {
  const req = { method: 'POST', headers: { 'content-type': 'application/json', 'x-sada-client': 'android', 'x-forwarded-for': '9.9.9.' + Math.floor(Math.random() * 200) }, body };
  let status = 200, data = null;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(d) { data = d; return this; } };
  await handler(req, res);
  return { status, ...data };
}
const realNow = Date.now;

test('server: a race room, the opponent look, replayed positions and one result', async () => {
  fakeRedis();
  const clock = { t: realNow() };
  Date.now = () => clock.t;
  try {
    const a = await call({ action: 'create', game: 'race', name: 'Hadj', country: 'DZ', look: { kind: 'human', head: 'cap', hack: '<x>' } });
    const duelRoom = await call({ action: 'create', name: 'Sam' });
    const wrong = await call({ action: 'join', game: 'race', code: duelRoom.code, name: 'Lina' });
    assert.equal(wrong.status, 409, 'a duel code does not open a race');
    const b = await call({ action: 'join', game: 'race', code: a.code, name: 'Lina', look: { kind: 'fennec' } });
    assert.equal(b.opponent, 'Hadj');
    assert.equal(b.opponentLook.kind, 'human');
    assert.equal(b.opponentLook.head, 'cap');
    assert.equal(b.opponentLook.hack, undefined);
    const fast = playOnPhone(a.seed, 1), slow = playOnPhone(a.seed, 0.4, mulberry(5));
    clock.t = b.startAt;
    const poll = (p, log, upTo) => call({ action: 'poll', code: a.code, pid: p.pid, token: p.token, log: log.filter((u) => u.t <= upTo) });
    let endA = null, endB = null;
    for (let t = 0; t < 200000 && !(endA && endB); t += 2000) {
      clock.t = b.startAt + t;
      const ra = await poll(a, fast.log, t), rb = await poll(b, slow.log, t);
      if (t === 20000) { assert.ok(ra.opp.x >= 0); assert.equal(ra.opp.look.kind, 'fennec'); assert.equal(rb.opp.name, 'Hadj'); }
      endA = endA || ra.end; endB = endB || rb.end;
    }
    assert.equal(endA.winner, 'me');
    assert.equal(endB.winner, 'opp');
    assert.equal(endA.me.finishedAt, fast.finishedAt, 'the official time is the replay of the log');
    const tampered = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token, log: [{ t: 10 ** 9, alts: ['x'] }] });
    assert.equal(tampered.end.winner, 'me', 'once decided, the result never changes');
  } finally { Date.now = realNow; }
});

test('server: cages thrown by one runner land on the other, the same for both phones', async () => {
  const { CHARGE_MAX, FIRE } = await import('../src/lib/race.js');
  fakeRedis();
  const clock = { t: realNow() };
  Date.now = () => clock.t;
  try {
    const a = await call({ action: 'create', game: 'race', name: 'A' });
    const b = await call({ action: 'join', game: 'race', code: a.code, name: 'B' });
    // A: a good runner who throws a cage as soon as it can
    const r = newRace(a.seed); const logA = []; let t = 0; const said = new Set();
    while (!r.over && t < 200000) {
      t += 20; advance(r, t); if (r.over) break;
      const last = logA.at(-1); if (last && r.t - last.t < 270) continue;
      let alts = null;
      const o = active(r)[0];
      if (r.charge >= CHARGE_MAX) alts = [FIRE];
      else if (o && o.kind === 'bridge' && r.waiting) alts = [o.words.join(' ')];
      else if (o && o.kind !== 'bridge' && o.state === 'idle' && o.at - r.x < 160 && !said.has(o.id)) { alts = [o.say]; said.add(o.id); }
      if (!alts) continue;
      const [u] = cleanLog([{ t: r.t, alts, conf: [0.92] }]); logA.push(u); applyAnswer(r, u);
    }
    assert.ok(r.fired.length >= 1);
    clock.t = b.startAt;
    let seenB = null, endA = null, endB = null;
    for (let tt = 0; tt < 220000 && !(endA && endB); tt += 700) {
      clock.t = b.startAt + tt;
      const ra = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token, log: logA.filter((u) => u.t <= tt) });
      const rb = await call({ action: 'poll', code: a.code, pid: 'B', token: b.token, log: [] });
      if (rb.attacks?.length && !seenB) { seenB = rb.attacks[0]; assert.ok(seenB.landAt > tt, 'B hears of the cage before it lands'); }
      if (seenB && rb.attacks?.[0]) assert.equal(rb.attacks[0].landAt, seenB.landAt, 'a stored cage never moves');
      endA = endA || ra.end; endB = endB || rb.end;
    }
    assert.ok(seenB, 'the cage reached B');
    assert.equal(endA.winner, 'me');
    assert.ok(endB.me.cages >= 1);
  } finally { Date.now = realNow; }
});
