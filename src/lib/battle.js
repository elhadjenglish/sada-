// Speaking Rush Duel: the shared match. Pure code used by BOTH the phones and the server, so the server can replay a
// player's log and compute the official score itself (the server is the source of truth).
//
// Fairness: the match is a fixed schedule built from a seed: the same words, lanes and timings for both players.
// Nothing in the schedule depends on what a player does or on the network, so a slow connection only delays how
// fast you SEE your opponent's score, never your own words.
import { STARTER, judge } from './rush.js';

export const DUEL_WORDS = 30;
export const GRACE_MS = 1500;        // a word can still be said this long after it lands (slow recogniser)
export const MIN_GAP_MS = 250;       // two utterances closer than this are impossible -> rejected
export const MAX_LOG = 200;
export const WRONG_PENALTY = 30;

function rng32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The match: DUEL_WORDS words, easy -> medium -> hard, appearing faster and falling faster as it goes. */
export function duelSchedule(seed, lanes = 3) {
  const rnd = rng32(seed);
  const used = new Set();
  const out = [];
  let at = 1500, lane = -1;
  for (let i = 0; i < DUEL_WORDS; i++) {
    const tier = i < 10 ? STARTER.easy : i < 20 ? STARTER.medium : STARTER.hard;
    let word;
    for (let k = 0; k < 40; k++) { word = tier[Math.floor(rnd() * tier.length)]; if (!used.has(word.toLowerCase())) break; }
    used.add(word.toLowerCase());
    let l = Math.floor(rnd() * lanes);
    if (l === lane) l = (l + 1 + Math.floor(rnd() * (lanes - 1))) % lanes;
    lane = l;
    const p = i / (DUEL_WORDS - 1);
    const fallMs = Math.round(9000 - 3000 * p);
    out.push({ i, word, lane: l, at, fallMs, kind: i % 7 === 6 ? 'gold' : 'plain' });
    at += Math.round(3000 - 1200 * p);
  }
  return out;
}

export const duelLength = (schedule) => Math.max(...schedule.map((w) => w.at + w.fallMs)) + GRACE_MS;

/** Points for a word: quality first. Speed adds at most 20%, so talking fast alone can't win. */
export function duelPoints(grade, y, combo, gold) {
  const base = grade === 'perfect' ? 100 : 60;
  const speed = 1 + 0.2 * (1 - Math.min(1, Math.max(0, y)));
  const mult = Math.min(2, 1 + Math.floor(combo / 4) * 0.25);
  return Math.round(base * speed * mult * (gold ? 2 : 1));
}

/** Words a player can say at match time t (ms), given which ones they already cleared. */
export function activeAt(schedule, t, cleared, grace = GRACE_MS) {
  return schedule.filter((w) => !cleared.has(w.i) && t >= w.at && t <= w.at + w.fallMs + grace);
}

/** Checks a log sent by a phone. Returns an error text or null. nowT = server's current match time (ms). */
export function logProblem(log, nowT = Infinity, tolerance = 3000) {
  if (!Array.isArray(log)) return 'bad log';
  if (log.length > MAX_LOG) return 'log too long';
  let prev = -Infinity;
  for (const u of log) {
    if (!u || typeof u.t !== 'number' || !Number.isFinite(u.t)) return 'bad time';
    if (u.t < 0 || u.t > nowT + tolerance) return 'time in the future';
    if (u.t - prev < MIN_GAP_MS) return 'too fast';
    prev = u.t;
    if (!Array.isArray(u.alts) || u.alts.length > 5 || u.alts.some((a) => typeof a !== 'string' || a.length > 80)) return 'bad words';
    if (u.conf != null && (!Array.isArray(u.conf) || u.conf.length > 5 || u.conf.some((c) => typeof c !== 'number'))) return 'bad confidence';
  }
  return null;
}

/** Keeps only what the server needs from a log entry (and drops anything else a client might add). */
export const cleanLog = (log) => (Array.isArray(log) ? log : []).slice(0, MAX_LOG).map((u) => ({
  t: Math.round(Number(u?.t)),
  alts: (Array.isArray(u?.alts) ? u.alts : []).slice(0, 5).map((a) => String(a).slice(0, 80)),
  conf: (Array.isArray(u?.conf) ? u.conf : []).slice(0, 5).map(Number).filter(Number.isFinite),
}));

/**
 * Replays a player's utterance log against the schedule. Used live on the phone and, identically, on the server.
 * upTo: match time to evaluate missed words at (default: end of match).
 */
export function replayDuel(schedule, log, upTo = Infinity) {
  const cleared = new Map(); // i -> { grade, points }
  let score = 0, combo = 0, bestCombo = 0, perfect = 0, good = 0, wrong = 0, unclear = 0;
  const events = [];
  for (const u of log) {
    const targets = activeAt(schedule, u.t, cleared);
    const r = judge(targets.map((w) => ({ id: w.i, word: w.word })), u.alts, u.conf || []);
    if (r.outcome === 'unclear') { unclear += 1; events.push({ t: u.t, type: 'unclear' }); continue; }
    if (r.outcome === 'wrong') {
      combo = 0; wrong += 1; score = Math.max(0, score - WRONG_PENALTY);
      events.push({ t: u.t, type: 'wrong', heard: r.heard });
      continue;
    }
    for (const h of r.hits) {
      const w = schedule[h.id];
      combo += 1; bestCombo = Math.max(bestCombo, combo);
      const y = (u.t - w.at) / w.fallMs;
      const pts = duelPoints(h.grade, y, combo, w.kind === 'gold');
      score += pts;
      if (h.grade === 'perfect') perfect += 1; else good += 1;
      cleared.set(w.i, { grade: h.grade, points: pts });
      events.push({ t: u.t, type: 'hit', i: w.i, grade: h.grade, points: pts, note: h.note, heardAs: h.heardAs });
    }
  }
  // Missed words break the combo at the moment they land; recompute the combo as of upTo for display.
  const landed = schedule.filter((w) => w.at + w.fallMs + GRACE_MS <= upTo);
  const missed = landed.filter((w) => !cleared.has(w.i));
  if (missed.length) {
    const lastMiss = Math.max(...missed.map((w) => w.at + w.fallMs + GRACE_MS));
    const after = events.filter((e) => e.t > lastMiss);
    combo = 0;
    for (const e of after) { if (e.type === 'hit') combo += 1; else if (e.type === 'wrong') combo = 0; }
  }
  const best = [...cleared.entries()].sort((a, b) => b[1].points - a[1].points)[0];
  return {
    score, combo, bestCombo, perfect, good, wrong, unclear, missed: missed.length,
    done: cleared.size + missed.length, cleared,
    bestWord: best ? schedule[best[0]].word : null,
    hardWords: [...missed.map((w) => w.word), ...[...cleared.entries()].filter(([, v]) => v.grade === 'good').map(([i]) => schedule[i].word)].slice(0, 4),
    events,
  };
}

/** Who won: score, then perfect words, then fewer wrong words. A player who left loses. */
export function duelWinner(a, b) {
  if (a.left && !b.left) return 'b';
  if (b.left && !a.left) return 'a';
  if (a.score !== b.score) return a.score > b.score ? 'a' : 'b';
  if (a.perfect !== b.perfect) return a.perfect > b.perfect ? 'a' : 'b';
  if (a.wrong !== b.wrong) return a.wrong < b.wrong ? 'a' : 'b';
  return 'draw';
}

/** Room codes: 4 letters, no look-alikes (no I, L, O, 0, 1). */
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function roomCode(rand = Math.random) { let s = ''; for (let i = 0; i < 4; i++) s += ALPHA[Math.floor(rand() * ALPHA.length)]; return s; }
export const validCode = (c) => typeof c === 'string' && /^[A-HJ-KM-NP-Z2-9]{4}$/.test(c);

/** Clock sync: keeps the sample with the smallest round trip (the most accurate). */
export function clockSample(prev, sentAt, recvAt, serverNow) {
  const rtt = recvAt - sentAt;
  const offset = serverNow - (sentAt + recvAt) / 2;
  if (!prev || rtt < prev.rtt) return { offset, rtt };
  return prev;
}
