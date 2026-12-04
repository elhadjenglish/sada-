// Speaking Rush Duel: rooms, quick match, clock sync and the official score.
// The server never trusts a phone's score: it stores each player's utterance log and replays it with the same
// code the phones use (src/lib/battle.js). It cannot check the audio itself (speech is recognised on the phone).
import { randomBytes } from 'node:crypto';
import { guard, readBody } from './_guard.js';
import { pipe, redisReady, RedisDown } from './_redis.js';
import {
  duelSchedule, duelLength, replayDuel, duelWinner, logProblem, cleanLog, roomCode, validCode,
} from '../src/lib/battle.js';

export const config = { maxDuration: 10 };

const TTL = 1800;                // rooms live 30 minutes
const START_DELAY = 5000;        // shared countdown after the second player joins
export const WEAK_MS = 5000;     // opponent shown as "weak connection"
export const LOST_MS = 20000;    // opponent counted as disconnected
const QUEUE = 'sb:q';
const k = (code, part = '') => `sb:r:${code}${part}`;
const now = () => Date.now();
const cleanName = (n) => String(n || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 20) || 'Player';
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

function pub(r) {
  if (!r) return null;
  const { score, combo, bestCombo, perfect, good, wrong, missed, done, bestWord, hardWords } = r;
  return { score, combo, bestCombo, perfect, good, wrong, missed, done, bestWord, hardWords };
}

async function createRoom(name, quick) {
  const seed = randomBytes(4).readUInt32LE(0);
  const tok = randomBytes(16).toString('hex');
  for (let i = 0; i < 6; i++) {
    const code = roomCode();
    const [ok] = await pipe([['SET', k(code), JSON.stringify({ seed, created: now(), quick: !!quick }), 'NX', 'EX', TTL]]);
    if (ok !== 'OK') continue;
    await pipe([['SET', k(code, ':p:A'), JSON.stringify({ token: tok, name }), 'EX', TTL]]);
    return { code, pid: 'A', token: tok, seed };
  }
  throw new Error('no free room code');
}

async function joinRoom(code, name) {
  const [meta, seatA] = await pipe([['GET', k(code)], ['GET', k(code, ':p:A')]]);
  const m = parse(meta);
  if (!m) return { status: 404, error: 'No room with this code. Check it and try again.' };
  const tok = randomBytes(16).toString('hex');
  const [ok] = await pipe([['SET', k(code, ':p:B'), JSON.stringify({ token: tok, name }), 'NX', 'EX', TTL]]);
  if (ok !== 'OK') return { status: 409, error: 'This room already has two players.' };
  const startAt = now() + START_DELAY;
  await pipe([['SET', k(code, ':start'), String(startAt), 'NX', 'EX', TTL]]);
  const [st] = await pipe([['GET', k(code, ':start')]]);
  return { code, pid: 'B', token: tok, seed: m.seed, startAt: Number(st) || startAt, opponent: parse(seatA)?.name || 'Player' };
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
        const r = await createRoom(cleanName(b.name), false);
        return res.status(200).json({ ...r, now: now() });
      }

      case 'join': {
        const code = String(b.code || '').toUpperCase();
        if (!validCode(code)) return res.status(400).json({ error: 'A room code has 4 letters or numbers.' });
        const r = await joinRoom(code, cleanName(b.name));
        if (r.error) return res.status(r.status).json({ error: r.error });
        return res.status(200).json({ ...r, now: now() });
      }

      case 'quick': {
        const name = cleanName(b.name);
        for (let i = 0; i < 3; i++) {
          const [waiting] = await pipe([['GETDEL', QUEUE]]);
          if (!waiting) break;
          if (b.exclude && waiting === b.exclude) continue; // never match yourself
          const [hostState] = await pipe([['GET', k(waiting, ':s:A')]]);
          const hs = parse(hostState);
          if (!hs || hs.left || now() - (hs.lastSeen || 0) > 8000) continue; // the waiting player has gone
          const r = await joinRoom(waiting, name);
          if (!r.error) return res.status(200).json({ ...r, now: now() });
        }
        const r = await createRoom(name, true);
        await pipe([['SET', QUEUE, r.code, 'EX', 30]]);
        return res.status(200).json({ ...r, waiting: true, now: now() });
      }

      case 'requeue': { // the waiting player keeps its place in the quick-match queue
        const code = String(b.code || '');
        if (!validCode(code)) return res.status(400).json({ error: 'Bad room.' });
        const [seatB] = await pipe([['GET', k(code, ':p:B')]]);
        if (!seatB) await pipe([['SET', QUEUE, code, 'EX', 30]]);
        return res.status(200).json({ ok: true, now: now() });
      }

      case 'poll': case 'leave': {
        const code = String(b.code || '');
        const pid = b.pid === 'B' ? 'B' : 'A';
        const oid = pid === 'A' ? 'B' : 'A';
        if (!validCode(code)) return res.status(400).json({ error: 'Bad room.' });
        const [meta, seatMe, seatOpp, start, stMe, stOpp] = await pipe([
          ['GET', k(code)], ['GET', k(code, `:p:${pid}`)], ['GET', k(code, `:p:${oid}`)],
          ['GET', k(code, ':start')], ['GET', k(code, `:s:${pid}`)], ['GET', k(code, `:s:${oid}`)],
        ]);
        const m = parse(meta), me = parse(seatMe);
        if (!m || !me) return res.status(404).json({ error: 'This match has ended.', gone: true });
        if (typeof b.token !== 'string' || b.token !== me.token) return res.status(403).json({ error: 'Not your seat.' });
        const t0 = Number(start) || null;
        const n = now();
        const nowT = t0 ? n - t0 : -1;
        const prev = parse(stMe) || { log: [] };
        const state = { log: prev.log, lastSeen: n, final: !!prev.final, left: !!prev.left };
        if (b.action === 'leave') {
          state.left = true;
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

        const opp = parse(seatOpp);
        const os = parse(stOpp);
        const out = { now: n, startAt: t0, seed: m.seed, me: null, opp: null, end: null };
        if (!opp) { out.waiting = true; return res.status(200).json(out); }
        const seen = os?.lastSeen || 0;
        const conn = !os ? (t0 && nowT > LOST_MS ? 'lost' : 'ok') : n - seen < WEAK_MS ? 'ok' : n - seen < LOST_MS ? 'weak' : 'lost';
        if (!t0) { out.opp = { name: opp.name, conn }; return res.status(200).json(out); }

        const sched = duelSchedule(m.seed);
        const len = duelLength(sched);
        const rMe = replayDuel(sched, state.log, nowT);
        const rOpp = replayDuel(sched, os?.log || [], nowT);
        out.me = pub(rMe);
        out.opp = { name: opp.name, conn, left: !!os?.left, final: !!os?.final, ...pub(rOpp) };

        const meDone = state.final || state.left || nowT > len + 15000;
        const oppDone = os?.final || os?.left || conn === 'lost' || nowT > len + 30000;
        if ((meDone && oppDone) || os?.left || state.left) {
          const a = { ...pub(replayDuel(sched, state.log)), left: state.left };
          const o = { ...pub(replayDuel(sched, os?.log || [])), left: !!os?.left };
          const w = duelWinner(a, o);
          out.end = {
            winner: w === 'a' ? 'me' : w === 'b' ? 'opp' : 'draw',
            reason: os?.left ? 'opponent-left' : state.left ? 'you-left' : conn === 'lost' && !os?.final ? 'opponent-lost' : 'finished',
            me: a, opp: { name: opp.name, ...o },
          };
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
