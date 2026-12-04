import test from 'node:test';
import assert from 'node:assert/strict';
import {
  duelSchedule, duelLength, replayDuel, duelPoints, duelWinner, logProblem, cleanLog, roomCode, validCode, clockSample,
  activeAt, DUEL_WORDS, GRACE_MS,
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
  assert.equal(wrong.wrong, 1); assert.equal(wrong.score, 0);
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

test('server: replays logs itself, rejects future times, ends with a winner; a leaver loses', async () => {
  fakeRedis();
  const a = await call({ action: 'create', name: 'A' });
  const b = await call({ action: 'join', code: a.code, name: 'B' });
  const s = duelSchedule(a.seed);
  // pretend the match started long ago so the whole log is "in the past" for the server
  const realNow = Date.now;
  const shift = duelLength(s) + 2000 + (b.startAt - realNow());
  Date.now = () => realNow() + shift;
  try {
    const future = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token, log: [{ t: 10 * 60 * 1000, alts: ['x'] }] });
    assert.equal(future.status, 400);
    const logA = sayAll(s);
    const fake = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token, log: logA, score: 999999 });
    assert.equal(fake.me.perfect, DUEL_WORDS); assert.notEqual(fake.me.score, 999999);
    await call({ action: 'poll', code: a.code, pid: 'A', token: a.token, log: logA, final: true });
    const endB = await call({ action: 'poll', code: b.code, pid: 'B', token: b.token, log: sayAll(s).slice(0, 10), final: true });
    assert.equal(endB.end.winner, 'opp');
    const endA = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token });
    assert.equal(endA.end.winner, 'me'); assert.equal(endA.end.me.perfect, DUEL_WORDS); assert.equal(endA.end.opp.perfect, 10);
  } finally { Date.now = realNow; }

  fakeRedis();
  const c = await call({ action: 'create', name: 'C' });
  const d = await call({ action: 'join', code: c.code, name: 'D' });
  await call({ action: 'leave', code: d.code, pid: 'B', token: d.token });
  const r = await call({ action: 'poll', code: c.code, pid: 'A', token: c.token });
  assert.equal(r.end.winner, 'me'); assert.equal(r.end.reason, 'opponent-left');
});

test('server: a log that arrives late (after a reconnect) is accepted; an older copy never replaces a newer one', async () => {
  fakeRedis();
  const a = await call({ action: 'create', name: 'A' });
  const b = await call({ action: 'join', code: a.code, name: 'B' });
  const s = duelSchedule(a.seed);
  const realNow = Date.now;
  Date.now = () => realNow() + (b.startAt - realNow()) + 40000;
  try {
    const log = sayAll(s).filter((u) => u.t < 30000);
    const r1 = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token, log });
    const r2 = await call({ action: 'poll', code: a.code, pid: 'A', token: a.token, log: log.slice(0, 2) });
    assert.equal(r2.me.perfect, r1.me.perfect);
  } finally { Date.now = realNow; }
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
