import test from 'node:test';
import assert from 'node:assert/strict';
import {
  duelSchedule, duelLength, replayDuel, duelPoints, duelWinner, logProblem, cleanLog, roomCode, validCode, clockSample,
  activeAt, DUEL_WORDS, GRACE_MS, decideEnd, connection,
} from '../src/lib/battle.js';

/* ---------------- shared match logic ---------------- */

test('same seed = same words, lanes and timing for both players; different seed = different match', () => {
  const a = duelSchedule(42), b = duelSchedule(42), c = duelSchedule(43);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map((w) => w.word), c.map((w) => w.word));
  assert.equal(a.length, DUEL_WORDS);
  assert.equal(new Set(a.map((w) => w.word.toLowerCase())).size, DUEL_WORDS); // no repeats
  for (let i = 1; i < a.length; i++) { assert.ok(a[i].at > a[i - 1].at); assert.notEqual(a[i].lane, a[i - 1].lane); }
  assert.ok(a[29].fallMs < a[0].fallMs);
  assert.ok(duelLength(a) > 60000 && duelLength(a) < 150000);
});

const sayAll = (sched, grade = 'perfect', when = 0.3) =>
  sched.map((w, k) => ({ t: Math.round(w.at + w.fallMs * when) + k, alts: grade === 'perfect' ? [w.word] : ['zzz ' + w.word], conf: grade === 'perfect' ? [0.9] : [0.9] }));

test('replay: perfect run, missed words, wrong words', () => {
  const s = duelSchedule(7);
  const all = replayDuel(s, sayAll(s));
  assert.equal(all.perfect, DUEL_WORDS); assert.equal(all.missed, 0); assert.ok(all.score > 0);
  const none = replayDuel(s, []);
  assert.equal(none.missed, DUEL_WORDS); assert.equal(none.score, 0);
  const wrong = replayDuel(s, [{ t: s[0].at + 100, alts: ['banana'], conf: [0.9] }]);
  assert.equal(wrong.wrong, 1); assert.equal(wrong.score, -30); // negative scores are allowed
});

test('fairness: speed adds at most 20%, quality matters more', () => {
  assert.equal(duelPoints('perfect', 0, 0, false), 120);
  assert.equal(duelPoints('perfect', 1, 0, false), 100);
  assert.ok(duelPoints('good', 0, 0, false) < duelPoints('perfect', 1, 0, false)); // a fast "close" loses to a slow "perfect"
  const s = duelSchedule(9);
  const fast = replayDuel(s, s.map((w, k) => ({ t: w.at + 300 + k, alts: ['x'], conf: [0.2] }))); // fast but unclear: 0
  const slowGood = replayDuel(s, sayAll(s, 'perfect', 0.9));
  assert.equal(fast.score, 0); assert.ok(slowGood.score > 0);
});

test('a word can be said until shortly after it lands (slow recogniser), not later', () => {
  const s = duelSchedule(5);
  const w = s[0];
  assert.equal(replayDuel(s, [{ t: w.at + w.fallMs + GRACE_MS - 10, alts: [w.word], conf: [0.9] }]).perfect, 1);
  assert.equal(replayDuel(s, [{ t: w.at + w.fallMs + GRACE_MS + 10, alts: [w.word], conf: [0.9] }]).perfect, 0);
  assert.equal(activeAt(s, w.at - 1, new Map()).length, 0); // not before it appears
});

test('the same word cannot be scored twice', () => {
  const s = duelSchedule(11);
  const w = s[0];
  const r = replayDuel(s, [{ t: w.at + 500, alts: [w.word] }, { t: w.at + 900, alts: [w.word] }]);
  assert.equal(r.perfect, 1);
});

test('server log checks reject tampering', () => {
  assert.equal(logProblem([{ t: 1000, alts: ['a'] }], 5000), null);
  assert.equal(logProblem([{ t: 9000, alts: ['a'] }], 5000), 'time in the future');
  assert.equal(logProblem([{ t: 1000, alts: ['a'] }, { t: 1100, alts: ['b'] }], 5000), 'too fast');
  assert.equal(logProblem([{ t: 1000, alts: ['a', 'b', 'c', 'd', 'e', 'f'] }]), 'bad words');
  assert.equal(logProblem([{ t: -5, alts: [] }]), 'time in the future');
  assert.equal(logProblem('x'), 'bad log');
  assert.equal(logProblem(Array.from({ length: 201 }, (_, i) => ({ t: i * 300, alts: [] }))), 'log too long');
  assert.deepEqual(cleanLog([{ t: 10.4, alts: ['a'], conf: [0.5], score: 99999 }]), [{ t: 10, alts: ['a'], conf: [0.5] }]);
});

test('winner: score, then perfect words, then fewer mistakes; leaving loses', () => {
  assert.equal(duelWinner({ score: 10, perfect: 0, wrong: 0 }, { score: 5, perfect: 9, wrong: 0 }), 'a');
  assert.equal(duelWinner({ score: 10, perfect: 1, wrong: 0 }, { score: 10, perfect: 2, wrong: 0 }), 'b');
  assert.equal(duelWinner({ score: 10, perfect: 2, wrong: 3 }, { score: 10, perfect: 2, wrong: 1 }), 'b');
  assert.equal(duelWinner({ score: 10, perfect: 2, wrong: 1 }, { score: 10, perfect: 2, wrong: 1 }), 'draw');
  assert.equal(duelWinner({ score: 999, perfect: 9, wrong: 0, left: true }, { score: 0, perfect: 0, wrong: 0 }), 'b');
});

test('room codes and clock sync', () => {
  for (let i = 0; i < 200; i++) assert.ok(validCode(roomCode()));
  assert.ok(!validCode('ABI1')); assert.ok(!validCode('abcd')); assert.ok(!validCode('ABCDE'));
  let c = clockSample(null, 1000, 1400, 5000);          // rtt 400
  c = clockSample(c, 2000, 2100, 6100);                 // rtt 100 -> better
  assert.equal(c.rtt, 100); assert.equal(c.offset, 4050);
  assert.equal(clockSample(c, 3000, 3900, 9000).rtt, 100); // worse sample ignored
});

test('decideEnd: grace period, elimination, leaving, finishing', () => {
  const t0 = 1_000_000, len = 80000;
  const ok = (at) => ({ lastSeen: at });
  assert.equal(decideEnd({ t0: null, len, now: t0, A: ok(0), B: ok(0) }), null);
  assert.equal(decideEnd({ t0, len, now: t0 + 30000, A: ok(t0 + 29000), B: ok(t0 + 16000) }), null);           // B silent 14 s
  assert.deepEqual(decideEnd({ t0, len, now: t0 + 30000, A: ok(t0 + 29000), B: ok(t0 + 14000) }), { loser: 'B', reason: 'disconnected' });
  assert.deepEqual(decideEnd({ t0, len, now: t0 + 40000, A: ok(t0 + 10000), B: ok(t0 + 20000) }), { loser: 'A', reason: 'disconnected' }); // both: earliest loses
  assert.deepEqual(decideEnd({ t0, len, now: t0 + 1000, A: { ...ok(t0), left: true }, B: ok(t0) }), { loser: 'A', reason: 'left' });
  assert.equal(decideEnd({ t0, len, now: t0 + len + 1000, A: { ...ok(t0 + len), final: true }, B: ok(t0 + len + 500) }), null);
  assert.deepEqual(decideEnd({ t0, len, now: t0 + len + 1000, A: { ...ok(t0 + len), final: true }, B: { ...ok(t0 + len + 900), final: true } }), { loser: null, reason: 'finished' });
  // a finished player who then closes the app is not eliminated
  assert.deepEqual(decideEnd({ t0, len, now: t0 + len + 60000, A: { ...ok(t0 + len), final: true }, B: { ...ok(t0 + len + 59000) } }), { loser: null, reason: 'finished' });
  assert.equal(connection({ lastSeen: t0 + 5000 }, t0, t0 + 6000).conn, 'ok');
  const c = connection({ lastSeen: t0 + 5000 }, t0, t0 + 15000);
  assert.equal(c.conn, 'lost'); assert.equal(c.graceLeftMs, 5000);
  assert.equal(connection({ lastSeen: t0 - 5000 }, t0, t0 + 2000).conn, 'ok'); // the grace counts from the start, not the lobby
});

/* ---------------- server: rooms over a fake Redis ---------------- */

function fakeRedis() {
  const db = new Map();
  const get = (k) => { const v = db.get(k); if (!v) return null; if (v.exp && v.exp < Date.now()) { db.delete(k); return null; } return v.val; };
  globalThis.fetch = async (url, opts) => {
    const cmds = JSON.parse(opts.body);
    const out = cmds.map(([c, key, ...a]) => {
      switch (c) {
        case 'GET': return { result: get(key) };
        case 'GETDEL': { const v = get(key); db.delete(key); return { result: v }; }
        case 'DEL': db.delete(key); return { result: 1 };
        case 'INCR': { const n = Number(get(key) || 0) + 1; db.set(key, { val: String(n) }); return { result: n }; }
        case 'EXPIRE': return { result: 1 };
        case 'SET': {
          const nx = a.includes('NX'); const ex = a.indexOf('EX');
          if (nx && get(key) !== null) return { result: null };
          db.set(key, { val: a[0], exp: ex >= 0 ? Date.now() + Number(a[ex + 1]) * 1000 : 0 });
          return { result: 'OK' };
        }
        default: return { error: 'unknown' };
      }
    });
    return { ok: true, json: async () => out };
  };
  return db;
}

process.env.UPSTASH_REDIS_REST_URL = 'https://fake';
process.env.UPSTASH_REDIS_REST_TOKEN = 't';
process.env.MODEL_API_KEY = 'x';
const { default: handler } = await import('../api/battle.js');

async function call(body) {
  const req = { method: 'POST', headers: { 'content-type': 'application/json', 'x-sada-client': 'android', 'x-forwarded-for': '1.2.3.' + Math.floor(Math.random() * 200) }, body };
  let status = 200, data = null;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(d) { data = d; return this; } };
  await handler(req, res);
  return { status, ...data };
}

test('server: create, join, shared start, live scores, results', async () => {
  fakeRedis();
  const a = await call({ action: 'create', name: 'Hadj' });
  assert.ok(validCode(a.code)); assert.equal(a.pid, 'A');
  const w = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token });
  assert.ok(w.waiting);
  const b = await call({ action: 'join', code: a.code, name: 'Sam' });
  assert.equal(b.pid, 'B'); assert.equal(b.seed, a.seed); assert.equal(b.opponent, 'Hadj');
  assert.ok(b.startAt > Date.now());
  const third = await call({ action: 'join', code: a.code, name: 'X' });
  assert.equal(third.status, 409);
  const bad = await call({ action: 'poll', code: a.code, pid: 'A', token: 'wrong' });
  assert.equal(bad.status, 403);
  const p = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token });
  assert.equal(p.startAt, b.startAt); assert.equal(p.opp.name, 'Sam');
});

// Fake clock: every call to Date.now() returns `clock.t`.
const realNow = Date.now;
const clock = { t: 0 };
const useClock = () => { clock.t = realNow(); Date.now = () => clock.t; };
const restoreClock = () => { Date.now = realNow; };
const poll = (p, extra = {}) => call({ action: 'poll', code: p.code, pid: p.pid, token: p.token, ...extra });
// Moves time forward in steps; `online` players poll at each step (sending their log so far).
async function play(ms, players, step = 2000) {
  for (let t = 0; t < ms; t += step) {
    clock.t += step;
    for (const p of players) await poll(p, p.log ? { log: p.log.filter((u) => u.t <= clock.t - p.startAt) } : {});
  }
}
async function startMatch() {
  fakeRedis(); useClock();
  const a = await call({ action: 'create', name: 'A' });
  const b = await call({ action: 'join', code: a.code, name: 'B' });
  a.startAt = b.startAt;
  const sched = duelSchedule(a.seed);
  clock.t = b.startAt; // countdown over
  await poll(a); await poll(b);
  return { a, b, sched, len: duelLength(sched) };
}

test('server: replays logs itself, rejects future times and tampering, one shared result', async () => {
  const { a, b, sched, len } = await startMatch();
  try {
    const future = await poll(a, { log: [{ t: 10 * 60 * 1000, alts: ['x'] }] });
    assert.equal(future.status, 400);
    a.log = sayAll(sched); b.log = sayAll(sched).slice(0, 10);
    await play(len + 2000, [a, b]);
    const fake = await poll(a, { log: a.log, score: 999999 });
    assert.equal(fake.me.perfect, DUEL_WORDS); assert.notEqual(fake.me.score, 999999);
    await poll(a, { log: a.log, final: true });
    const endB = await poll(b, { log: b.log, final: true });
    assert.equal(endB.end.winner, 'opp'); assert.equal(endB.end.reason, 'finished');
    const endA = await poll(a);
    assert.equal(endA.end.winner, 'me'); assert.equal(endA.end.me.perfect, DUEL_WORDS); assert.equal(endA.end.opp.perfect, 10);
    assert.deepEqual(endA.end.me, endB.end.opp); assert.deepEqual(endA.end.opp, endB.end.me); // identical numbers on both phones
  } finally { restoreClock(); }

  fakeRedis();
  const c = await call({ action: 'create', name: 'C' });
  const d = await call({ action: 'join', code: c.code, name: 'D' });
  await call({ action: 'leave', code: d.code, pid: 'B', token: d.token });
  const r = await call({ action: 'poll', code: c.code, pid: 'A', token: c.token });
  assert.equal(r.end.winner, 'me'); assert.equal(r.end.reason, 'opponent-left');
});

test('server: a disconnection shorter than 15 s is forgiven; its saved words arrive in order, counted once', async () => {
  const { a, b, sched } = await startMatch();
  try {
    a.log = sayAll(sched); b.log = sayAll(sched);
    await play(20000, [a, b]);
    // B goes offline for 12 s (keeps playing on the phone, its log keeps growing locally)
    await play(12000, [a]);
    const seen = await poll(a);
    assert.equal(seen.opp.conn, 'lost'); assert.ok(seen.opp.graceLeftMs > 0 && seen.opp.graceLeftMs <= 4000);
    assert.equal(seen.end, null);
    const back = await poll(b, { log: b.log.filter((u) => u.t <= clock.t - b.startAt) });
    assert.equal(back.end, null);
    const again = await poll(b, { log: b.log.filter((u) => u.t <= clock.t - b.startAt) });
    assert.equal(again.me.perfect, back.me.perfect); // resending the same log never counts words twice
    const old = await poll(b, { log: b.log.slice(0, 1) });   // an older, delayed copy can't lower the score
    assert.equal(old.me.perfect, back.me.perfect);
    const a2 = await poll(a);
    assert.equal(a2.opp.conn, 'ok'); assert.equal(a2.opp.perfect, back.me.perfect);
  } finally { restoreClock(); }
});

test('server: more than 15 s without contact eliminates the player; the connected one wins and keeps playing until then', async () => {
  const { a, b, sched } = await startMatch();
  try {
    a.log = sayAll(sched); b.log = sayAll(sched);
    await play(20000, [a, b]);
    await play(14000, [a]);
    assert.equal((await poll(a)).end, null);            // still inside the grace period
    clock.t += 2000;
    const endA = await poll(a);
    assert.equal(endA.end.winner, 'me'); assert.equal(endA.end.reason, 'opponent-disconnected');
    // B comes back: it is told it was eliminated, with exactly the same numbers
    const endB = await poll(b, { log: b.log, final: true });
    assert.equal(endB.end.winner, 'opp'); assert.equal(endB.end.reason, 'you-disconnected');
    assert.deepEqual(endB.end.me, endA.end.opp); assert.deepEqual(endB.end.opp, endA.end.me);
    // nothing B sends now changes the official result
    const later = await poll(a);
    assert.deepEqual(later.end, endA.end);
  } finally { restoreClock(); }
});

test('server: if the opponent never reconnects after the start, they are eliminated after 15 s', async () => {
  fakeRedis(); useClock();
  try {
    const a = await call({ action: 'create', name: 'A' });
    const b = await call({ action: 'join', code: a.code, name: 'B' });
    clock.t = b.startAt + 10000;
    assert.equal((await poll(a)).end, null);
    clock.t = b.startAt + 16000;
    const r = await poll(a);
    assert.equal(r.end.reason, 'opponent-disconnected'); assert.equal(r.end.winner, 'me');
  } finally { restoreClock(); }
});

test('server: quick match pairs two waiting players and skips abandoned rooms', async () => {
  const db = fakeRedis();
  const q1 = await call({ action: 'quick', name: 'One' });
  assert.ok(q1.waiting);
  await call({ action: 'poll', code: q1.code, pid: 'A', token: q1.token }); // host is alive
  const q2 = await call({ action: 'quick', name: 'Two' });
  assert.equal(q2.code, q1.code); assert.equal(q2.pid, 'B');

  // an abandoned waiting room (host stopped polling) is skipped
  const q3 = await call({ action: 'quick', name: 'Ghost' });
  await call({ action: 'poll', code: q3.code, pid: 'A', token: q3.token });
  const st = JSON.parse(db.get(`sb:r:${q3.code}:s:A`).val); st.lastSeen -= 60000;
  db.set(`sb:r:${q3.code}:s:A`, { val: JSON.stringify(st) });
  const q4 = await call({ action: 'quick', name: 'New' });
  assert.notEqual(q4.code, q3.code); assert.ok(q4.waiting);
});

test('server: clear message when Redis is not configured', async () => {
  const u = process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  try {
    const r = await call({ action: 'status' });
    assert.equal(r.status, 503); assert.ok(r.setup);
  } finally { process.env.UPSTASH_REDIS_REST_URL = u; }
});

/* ---------------- unified progressive penalties (Duel) ---------------- */
test('Duel replay: -30 / -15 / -5 on the same word, a new word restarts at -30, negative allowed', () => {
  const s = duelSchedule(21);
  const w0 = s[0], w1 = s[1];
  const t = w0.at + 200;
  const log = [0, 1, 2, 3].map((k) => ({ t: t + k * 300, alts: ['banana'], conf: [0.9] }));
  const r = replayDuel(s, log);
  assert.equal(r.score, -55); assert.equal(r.wrong, 4);
  assert.deepEqual(r.events.filter((e) => e.type === 'wrong').map((e) => e.penalty), [30, 15, 5, 5]);
  // later, the second word is the one closest to the ground once the first is cleared
  const log2 = [{ t: w0.at + 200, alts: ['banana'], conf: [0.9] }, { t: w1.at + 100, alts: [w0.word], conf: [0.9] }, { t: w1.at + 500, alts: ['banana'], conf: [0.9] }];
  const r2 = replayDuel(s, log2);
  assert.deepEqual(r2.events.filter((e) => e.type === 'wrong').map((e) => [e.i, e.penalty]), [[0, 30], [1, 30]]);
});

test('Duel: nothing on screen or noise never costs points', () => {
  const s = duelSchedule(22);
  const r = replayDuel(s, [{ t: 100, alts: ['banana'], conf: [0.9] }, { t: s[0].at + 200, alts: ['uh'], conf: [0.1] }]);
  assert.equal(r.score, 0); assert.equal(r.wrong, 0);
});

test('Duel: both phones and the server get the same score from the same log; a duplicated event is refused', () => {
  const s = duelSchedule(23);
  const log = [{ t: s[0].at + 100, alts: ['banana'], conf: [0.9] }, { t: s[0].at + 400, alts: ['nope'], conf: [0.9] }, { t: s[0].at + 700, alts: [s[0].word], conf: [0.9] }];
  const phoneA = replayDuel(s, cleanLog(JSON.parse(JSON.stringify(log))));
  const server = replayDuel(duelSchedule(23), cleanLog(log));
  assert.deepEqual({ ...phoneA, cleared: [...phoneA.cleared] }, { ...server, cleared: [...server.cleared] });
  assert.equal(server.score, -45 + server.events.find((e) => e.type === 'hit').points);
  assert.equal(logProblem([log[0], log[0]], 1e9), 'too fast'); // the same answer twice can't be sent
});

test('server: progressive penalties in the official result, identical on both phones', async () => {
  const { a, b, sched, len } = await startMatch();
  try {
    const w = sched[0];
    a.log = [{ t: w.at + 100, alts: ['banana'], conf: [0.9] }, { t: w.at + 400, alts: ['banana'], conf: [0.9] }, { t: w.at + 700, alts: ['banana'], conf: [0.9] }];
    b.log = [{ t: w.at + 100, alts: [w.word], conf: [0.9] }];
    await play(len + 2000, [a, b]);
    await poll(a, { log: a.log, final: true });
    const endB = await poll(b, { log: b.log, final: true });
    const endA = await poll(a);
    assert.equal(endA.end.me.score, -50); assert.equal(endA.end.me.wrong, 3);
    assert.deepEqual(endA.end.me, endB.end.opp); assert.deepEqual(endA.end.opp, endB.end.me);
    assert.equal(endA.end.winner, 'opp');
  } finally { restoreClock(); }
});

test('server: the official replay uses the new judge (unsure guesses free, agreeing guesses Wrong, digits right)', async () => {
  const { a, b, sched, len } = await startMatch();
  try {
    const w = sched[0];
    a.log = [
      { t: w.at + 100, alts: ['Kevin'], conf: [] },                 // one unconfident name: not sure, no penalty
      { t: w.at + 400, alts: ['hello', 'hollow'], conf: [] },        // two guesses agree it wasn't the word: Wrong
      { t: w.at + 700, alts: [w.word.toUpperCase()], conf: [0.9] },  // the word
    ];
    b.log = [{ t: w.at + 100, alts: ['um'], conf: [0.6] }];          // a filler: nothing
    await play(len + 2000, [a, b]);
    await poll(a, { log: a.log, final: true });
    const endB = await poll(b, { log: b.log, final: true });
    const endA = await poll(a);
    assert.equal(endA.end.me.wrong, 1); assert.equal(endA.end.me.perfect, 1);
    assert.equal(endB.end.me.wrong, 0); assert.equal(endB.end.me.score, 0);
    const local = replayDuel(sched, a.log); // what A's phone computed during the match
    assert.equal(endA.end.me.score, local.score);
    assert.deepEqual(endA.end.me, endB.end.opp);
  } finally { restoreClock(); }
});
