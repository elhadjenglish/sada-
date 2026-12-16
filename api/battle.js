// Speaking Rush Duel: rooms, quick match, clock sync and the official score.
// The server never trusts a phone's score: it stores each player's utterance log and replays it with the same
// code the phones use (src/lib/battle.js). It cannot check the audio itself (speech is recognised on the phone).
import { randomBytes } from 'node:crypto';
import { guard, readBody } from './_guard.js';
import { pipe, redisReady, RedisDown } from './_redis.js';
import {
  duelSchedule, duelLength, replayDuel, duelWinner, logProblem, cleanLog, roomCode, validCode, connection, decideEnd,
} from '../src/lib/battle.js';
import { cleanCountry } from '../src/lib/duelFace.js';
import { replayRace, raceView, raceDecide, cleanAttacks, landAttacks } from '../src/lib/race.js';
import { cleanAvatar } from '../src/lib/avatar.js';

export const config = { maxDuration: 10 };

const TTL = 1800;                // rooms live 30 minutes
const START_DELAY = 8000;        // shared countdown after the second player joins (VS screen, then 3-2-1)
const QUEUE = 'sb:q';
const RACE_QUEUE = 'sr:q';          // Speak Race has its own quick-match queue
const queueOf = (game) => (game === 'race' ? RACE_QUEUE : QUEUE);
const cleanGame = (g) => (g === 'race' ? 'race' : 'duel');
const k = (code, part = '') => `sb:r:${code}${part}`;
const now = () => Date.now();
const cleanName = (n) => String(n || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 20) || 'Player';
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** The shared result, seen from one player's side. */
export function viewEnd(r, pid) {
  const oid = pid === 'A' ? 'B' : 'A';
  const winner = r.winner === pid ? 'me' : r.winner === oid ? 'opp' : 'draw';
  const reason = r.reason === 'finished' ? 'finished' : `${r.loser === pid ? 'you' : 'opponent'}-${r.reason}`;
  return { winner, reason, me: r[pid], opp: r[oid] };
}

function pub(r) {
  if (!r) return null;
  const { score, combo, bestCombo, perfect, good, wrong, missed, done, bestWord, hardWords } = r;
  return { score, combo, bestCombo, perfect, good, wrong, missed, done, bestWord, hardWords };
}

async function createRoom(name, quick, country = '', game = 'duel', look = null) {
  const seed = randomBytes(4).readUInt32LE(0);
  const tok = randomBytes(16).toString('hex');
  for (let i = 0; i < 6; i++) {
    const code = roomCode();
    const [ok] = await pipe([['SET', k(code), JSON.stringify({ seed, created: now(), quick: !!quick, game }), 'NX', 'EX', TTL]]);
    if (ok !== 'OK') continue;
    await pipe([['SET', k(code, ':p:A'), JSON.stringify({ token: tok, name, country, look }), 'EX', TTL]]);
    return { code, pid: 'A', token: tok, seed, game };
  }
  throw new Error('no free room code');
}

async function joinRoom(code, name, country = '', game = 'duel', look = null) {
  const [meta, seatA] = await pipe([['GET', k(code)], ['GET', k(code, ':p:A')]]);
  const m = parse(meta);
  if (!m) return { status: 404, error: 'No room with this code. Check it and try again.' };
  if (cleanGame(m.game) !== game) return { status: 409, error: game === 'race' ? 'This code is for a Duel, not a race.' : 'This code is for a Speak Race, not a Duel.' };
  const tok = randomBytes(16).toString('hex');
  const [ok] = await pipe([['SET', k(code, ':p:B'), JSON.stringify({ token: tok, name, country, look }), 'NX', 'EX', TTL]]);
  if (ok !== 'OK') return { status: 409, error: 'This room already has two players.' };
  const startAt = now() + START_DELAY;
  await pipe([['SET', k(code, ':start'), String(startAt), 'NX', 'EX', TTL]]);
  const [st] = await pipe([['GET', k(code, ':start')]]);
  return { code, pid: 'B', token: tok, seed: m.seed, startAt: Number(st) || startAt, opponent: parse(seatA)?.name || 'Player', opponentCountry: parse(seatA)?.country || '', opponentLook: parse(seatA)?.look || null, game };
}

/**
 * Speak Race: the same rooms, seats, clock and disconnection rules as the Duel; the official race is the server's
 * replay of each runner's answer log (src/lib/race.js), so a phone can't move its runner by itself.
 */
async function pollRace({ b, code, pid, m, me, opp, prev, os, t0, n, nowT, out }) {
  const before = decideEnd({ t0, len: Infinity, now: n, A: pid === 'A' ? prev : os, B: pid === 'A' ? os : prev }); // left / disconnected
  const state = { log: prev.log, lastSeen: n, final: false, left: !!prev.left, leftAt: prev.leftAt || 0 };
  const iLost = !!before && before.loser === pid;
  if (!iLost) {
    if (b.action === 'leave') {
      state.left = true; state.leftAt = n;
      if (!t0) { const [q] = await pipe([['GET', RACE_QUEUE]]); if (q === code) await pipe([['DEL', RACE_QUEUE]]); }
    }
    if (Array.isArray(b.log) && t0) {
      const log = cleanLog(b.log);
      const bad = logProblem(log, nowT);
      if (bad) return { ...out, error: `Rejected: ${bad}.`, rejected: true };
      if (log.length >= prev.log.length) state.log = log;
    }
    await pipe([['SET', k(code, `:s:${pid}`), JSON.stringify(state), 'EX', TTL]]);
  }
  if (!opp) return { ...out, waiting: true };
  const c = connection(os, t0, n);
  const oppInfo = { name: opp.name, country: opp.country || '', look: opp.look || null, conn: c.conn };
  if (!t0) return { ...out, opp: oppInfo };

  const meNow = iLost ? prev : state;
  const A = pid === 'A' ? meNow : os, B = pid === 'A' ? os : meNow;
  // cages: the list of cages thrown at each runner is fixed by that runner's own poll, so it always hears of a cage
  // before it lands; once stored, the same list is used by both phones and every replay
  const [atkA, atkB] = await pipe([['GET', k(code, ':atk:A')], ['GET', k(code, ':atk:B')]]);
  const atk = { A: cleanAttacks(parse(atkA)), B: cleanAttacks(parse(atkB)) };
  const oppSide = pid === 'A' ? 'B' : 'A';
  const oppRun = replayRace(m.seed, (pid === 'A' ? B : A)?.log || [], nowT, atk[oppSide]);
  const mine = landAttacks(atk[pid], oppRun.fired, oppSide, nowT + 600);
  if (!iLost && mine.length !== atk[pid].length) { atk[pid] = mine; await pipe([['SET', k(code, `:atk:${pid}`), JSON.stringify(mine), 'EX', TTL]]); }
  out.attacks = atk[pid];
  const ra = replayRace(m.seed, A?.log || [], nowT, atk.A), rb = replayRace(m.seed, B?.log || [], nowT, atk.B);
  const [rMe, rOpp] = pid === 'A' ? [ra, rb] : [rb, ra];
  out.me = raceView(rMe);
  out.opp = { ...oppInfo, graceLeftMs: c.graceLeftMs, left: !!os?.left, ...raceView(rOpp) };
  let decision = null;
  if (before) decision = { winner: before.loser === 'A' ? 'B' : 'A', loser: before.loser, reason: before.reason };
  else { const d = raceDecide(ra, rb, nowT); if (d) decision = { ...d, loser: null }; }
  if (decision) {
    const [seatA, seatB] = pid === 'A' ? [me, opp] : [opp, me];
    const result = { game: 'race', winner: decision.winner, loser: decision.loser, reason: decision.reason, at: n,
      A: { name: seatA.name, ...raceView(ra) }, B: { name: seatB.name, ...raceView(rb) } };
    await pipe([['SET', k(code, ':end'), JSON.stringify(result), 'NX', 'EX', TTL]]);
    const [saved] = await pipe([['GET', k(code, ':end')]]);
    out.end = viewEnd(parse(saved) || result, pid);
  }
  return out;
}

export default async function handler(req, res) {
  const ok = await guard(req, res, {
    maxBodyBytes: 64 * 1024,
    limits: [{ name: 'battle-min', max: 300, windowSec: 60 }], // ~1.5 polls/s per phone; not counted in the AI daily cap
  });
  if (!ok) return;
  if (!redisReady()) {
    return res.status(503).json({ error: 'Duels are not switched on on the server yet (Upstash Redis is not connected).', setup: true });
  }
  const b = readBody(req) || {};
  try {
    switch (b.action) {
      case 'status': return res.status(200).json({ ready: true, now: now() });

      case 'create': {
        const r = await createRoom(cleanName(b.name), false, cleanCountry(b.country), cleanGame(b.game), b.game === 'race' ? cleanAvatar(b.look) : null);
        return res.status(200).json({ ...r, now: now() });
      }

      case 'join': {
        const code = String(b.code || '').toUpperCase();
        if (!validCode(code)) return res.status(400).json({ error: 'A room code has 4 letters or numbers.' });
        const r = await joinRoom(code, cleanName(b.name), cleanCountry(b.country), cleanGame(b.game), b.game === 'race' ? cleanAvatar(b.look) : null);
        if (r.error) return res.status(r.status).json({ error: r.error });
        return res.status(200).json({ ...r, now: now() });
      }

      case 'quick': {
        const name = cleanName(b.name);
        const country = cleanCountry(b.country);
        const game = cleanGame(b.game);
        const look = game === 'race' ? cleanAvatar(b.look) : null;
        const QUEUE_G = queueOf(game);
        for (let i = 0; i < 3; i++) {
          const [waiting] = await pipe([['GETDEL', QUEUE_G]]);
          if (!waiting) break;
          if (b.exclude && waiting === b.exclude) continue; // never match yourself
          const [hostState] = await pipe([['GET', k(waiting, ':s:A')]]);
          const hs = parse(hostState);
          if (!hs || hs.left || now() - (hs.lastSeen || 0) > 8000) continue; // the waiting player has gone
          const r = await joinRoom(waiting, name, country, game, look);
          if (!r.error) return res.status(200).json({ ...r, now: now() });
        }
        const r = await createRoom(name, true, country, game, look);
        await pipe([['SET', QUEUE_G, r.code, 'EX', 30]]);
        return res.status(200).json({ ...r, waiting: true, now: now() });
      }

      case 'requeue': { // the waiting player keeps its place in the quick-match queue
        const code = String(b.code || '');
        if (!validCode(code)) return res.status(400).json({ error: 'Bad room.' });
        const [seatB, metaR] = await pipe([['GET', k(code, ':p:B')], ['GET', k(code)]]);
        if (!seatB) await pipe([['SET', queueOf(parse(metaR)?.game), code, 'EX', 30]]);
        return res.status(200).json({ ok: true, now: now() });
      }

      case 'poll': case 'leave': {
        const code = String(b.code || '');
        const pid = b.pid === 'B' ? 'B' : 'A';
        const oid = pid === 'A' ? 'B' : 'A';
        if (!validCode(code)) return res.status(400).json({ error: 'Bad room.' });
        const [meta, seatMe, seatOpp, start, stMe, stOpp, endSaved] = await pipe([
          ['GET', k(code)], ['GET', k(code, `:p:${pid}`)], ['GET', k(code, `:p:${oid}`)],
          ['GET', k(code, ':start')], ['GET', k(code, `:s:${pid}`)], ['GET', k(code, `:s:${oid}`)], ['GET', k(code, ':end')],
        ]);
        const m = parse(meta), me = parse(seatMe);
        if (!m || !me) return res.status(404).json({ error: 'This match has ended.', gone: true });
        if (typeof b.token !== 'string' || b.token !== me.token) return res.status(403).json({ error: 'Not your seat.' });
        const t0 = Number(start) || null;
        const n = now();
        const nowT = t0 ? n - t0 : -1;
        const opp = parse(seatOpp);
        const out = { now: n, startAt: t0, seed: m.seed, me: null, opp: null, end: null };

        // The match already has its one official result: everybody gets exactly that.
        const frozen = parse(endSaved);
        if (frozen) { out.end = viewEnd(frozen, pid); return res.status(200).json(out); }

        const prev = parse(stMe) || { log: [] };
        const os = parse(stOpp);
        if (cleanGame(m.game) === 'race') return res.status(200).json(await pollRace({ b, code, pid, oid, m, me, opp, prev, os, t0, n, nowT, out }));
        // Elimination is judged on the state BEFORE this poll: coming back after the grace period doesn't undo it.
        const before = decideEnd({ t0, len: t0 ? duelLength(duelSchedule(m.seed)) : 0, now: n, A: pid === 'A' ? prev : os, B: pid === 'A' ? os : prev });
        const state = { log: prev.log, lastSeen: n, final: !!prev.final, left: !!prev.left, leftAt: prev.leftAt || 0 };
        const iLost = !!before && before.loser === pid; // I was already eliminated: my late updates don't count
        if (!iLost) {
          if (b.action === 'leave') {
            state.left = true; state.leftAt = n;
            if (!t0) { const [q] = await pipe([['GET', QUEUE]]); if (q === code) await pipe([['DEL', QUEUE]]); } // stop waiting for a match
          }
          if (Array.isArray(b.log) && t0 && !state.final) {
            const log = cleanLog(b.log);
            const bad = logProblem(log, nowT);
            if (bad) return res.status(400).json({ error: `Rejected: ${bad}.` });
            if (log.length >= prev.log.length) state.log = log; // logs only grow; an older (delayed) copy never replaces a newer one
          }
          if (b.final && t0) state.final = true;
          await pipe([['SET', k(code, `:s:${pid}`), JSON.stringify(state), 'EX', TTL]]);
        }

        if (!opp) { out.waiting = true; return res.status(200).json(out); }
        const c = connection(os, t0, n);
        if (!t0) { out.opp = { name: opp.name, country: opp.country || '', conn: c.conn }; return res.status(200).json(out); }

        const sched = duelSchedule(m.seed);
        const len = duelLength(sched);
        const meNow = iLost ? prev : state;
        out.me = pub(replayDuel(sched, meNow.log, nowT));
        out.opp = { name: opp.name, country: opp.country || '', conn: c.conn, graceLeftMs: c.graceLeftMs, left: !!os?.left, final: !!os?.final, ...pub(replayDuel(sched, os?.log || [], nowT)) };

        const A = pid === 'A' ? meNow : os, B = pid === 'A' ? os : meNow;
        const decision = before || decideEnd({ t0, len, now: n, A, B });
        if (decision) {
          const [seatA, seatB] = pid === 'A' ? [me, opp] : [opp, me];
          const ra = pub(replayDuel(sched, A?.log || [])), rb = pub(replayDuel(sched, B?.log || []));
          let winner;
          if (decision.loser) winner = decision.loser === 'A' ? 'B' : 'A';
          else { const w = duelWinner(ra, rb); winner = w === 'a' ? 'A' : w === 'b' ? 'B' : null; }
          const result = { winner, loser: decision.loser, reason: decision.reason, at: n, A: { name: seatA.name, ...ra }, B: { name: seatB.name, ...rb } };
          // Only the first decision is kept (NX): both players always see the same final result.
          await pipe([['SET', k(code, ':end'), JSON.stringify(result), 'NX', 'EX', TTL]]);
          const [saved] = await pipe([['GET', k(code, ':end')]]);
          out.end = viewEnd(parse(saved) || result, pid);
        }
        return res.status(200).json(out);
      }

      default: return res.status(400).json({ error: 'Unknown action.' });
    }
  } catch (e) {
    if (e instanceof RedisDown) return res.status(503).json({ error: 'The duel server is not reachable right now. Try again.' });
    console.error('[battle]', e?.message || e);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
}
