// سباق الكلام (Speak Race), solo prototype. The runner moves by itself; rocks roll in carrying a word (English, or
// Arabic to say in English) and break when the word is said; a rock that reaches the runner freezes it for 2 s.
// Bridges are built by saying a short sentence in order, one plank per word; the runner waits at the edge.
// Pure functions (the screen draws and listens): everything here is unit-tested and deterministic from the seed.
import { WORLDS } from './worlds.js';
import { BRIDGE_SENTENCES } from './raceContent.js';
import { words, evaluate } from './pronounce.js';

export const RUN = 0.062;        // px per ms the runner covers (about 5 s between a rock appearing and contact)
export const VIEW = 320;         // px ahead of the runner that are on screen
export const CONTACT = 34;       // px: a rock this close hits the runner
export const FREEZE_MS = 2000;   // frozen after a hit
export const GAP = 460;          // px between obstacles (never two on screen at once)
export const START = 380;
export const PATTERN = ['rock', 'rockAr', 'rock', 'bridge', 'rockAr', 'rock', 'rockAr', 'bridge', 'rock', 'rockAr'];

function rng32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffled(list, rnd) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Single everyday words from World 1 (no P/B twins: a rock should test the word, not a minimal pair). */
export function raceWords() {
  const w = WORLDS[0];
  return w.items.filter((i) => i.level <= 4 && i.type !== 'Phrases' && !i.twin && /^[a-z]+$/i.test(i.en));
}

export function newRace(seed = Date.now()) {
  const rnd = rng32(seed);
  const pool = shuffled(raceWords(), rnd);
  const sentences = shuffled(BRIDGE_SENTENCES, rnd);
  let wi = 0, si = 0;
  const obstacles = PATTERN.map((kind, i) => {
    const at = START + i * GAP;
    if (kind === 'bridge') {
      const s = sentences[si++ % sentences.length];
      const ws = s.en.split(' ');
      // the planks show the words out of order (never already in order)
      let shown = shuffled(ws, rnd);
      if (shown.join(' ') === ws.join(' ')) shown = [...ws.slice(1), ws[0]];
      return { id: `b${i}`, kind, at, en: s.en, ar: s.ar, words: ws, shown, built: 0, done: false };
    }
    const it = pool[wi++ % pool.length];
    return { id: `r${i}`, kind, at, say: it.en, ar: it.ar, accept: it.accept || [], show: kind === 'rockAr' ? it.ar : it.en, state: 'idle' };
  });
  const finish = START + (PATTERN.length - 1) * GAP + 420;
  return { seed, t: 0, x: 0, finish, obstacles, frozenUntil: 0, waiting: false, over: false,
    stats: { perfect: 0, close: 0, hits: 0, wrong: 0, planks: 0 }, missed: [] };
}

const cleared = (o) => (o.kind === 'bridge' ? o.done : o.state !== 'idle');

/** Obstacles on screen that still need words: rocks not broken, a bridge not built. */
export function active(r) {
  return r.obstacles.filter((o) => !cleared(o) && o.at - r.x <= VIEW && o.at + 10 >= r.x);
}

/** What the speech engine should listen for: each rock's word; for a bridge, the rest of its sentence. */
export function targetsFor(r) {
  return active(r).map((o) => (o.kind === 'bridge'
    ? { id: o.id, word: o.words.slice(o.built).join(' ') }
    : { id: o.id, word: o.say, accept: o.accept }));
}

/** Move time on. Returns events: smash (a rock hit the runner), edge (waiting at a bridge), finish. */
export function tick(r, dt) {
  const ev = [];
  if (r.over) return ev;
  r.t += dt;
  if (r.t < r.frozenUntil) return ev;
  let nx = r.x + RUN * dt;
  r.waiting = false;
  for (const o of r.obstacles) {
    if (cleared(o)) continue;
    if (o.kind === 'bridge') {
      const edge = o.at - 12;
      if (nx >= edge && r.x <= edge + 0.001) { nx = edge; r.waiting = true; if (!o.reached) { o.reached = true; ev.push({ type: 'edge', o }); } }
      break; // nothing past an unbuilt bridge matters yet
    }
    if (nx >= o.at - CONTACT) {
      o.state = 'smashed';
      r.stats.hits += 1;
      r.missed.push({ en: o.say, ar: o.ar });
      r.frozenUntil = r.t + FREEZE_MS;
      nx = Math.min(nx, o.at - CONTACT);
      ev.push({ type: 'smash', o });
      break;
    }
    if (o.at > nx + VIEW) break;
  }
  r.x = nx;
  if (r.x >= r.finish) { r.over = true; r.x = r.finish; ev.push({ type: 'finish', t: r.t }); }
  return ev;
}

const SAME = { to: ['two', 'too'], two: ['to', 'too'], too: ['to', 'two'], for: ['four'], four: ['for'], read: ['red'], red: ['read'],
  the: ['the'], a: ['a', 'uh'], please: ['please', 'pls'], is: ['is', "'s"], i: ['i', 'eye'], tea: ['tea', 't', 'tee'], here: ['here', 'hear'], we: ['we', 'wee'] };
const eq = (heard, want) => heard === want || (SAME[want] || []).includes(heard);
const FILL = new Set(['uh', 'um', 'umm', 'hmm', 'er', 'erm', 'eh', 'oh', 'ah', 'okay', 'ok', 'so', 'and']);

/** How many words of `want` the guess says in order from its start (fillers ignored). */
export function prefixMatch(want, guess) {
  const ws = words(guess).filter((w) => !FILL.has(w));
  let k = 0;
  while (k < want.length && k < ws.length && eq(ws[k], want[k])) k += 1;
  return k;
}

/**
 * A bridge on screen: what the answer builds. The learner may go on from the next plank or start the sentence again.
 * Returns events: plank (n new planks), bridge (done), order (a later word said first).
 */
export function applyBridge(r, o, alts = []) {
  const ev = [];
  const want = o.words.map((w) => words(w)[0] || w.toLowerCase());
  let best = o.built;
  for (const a of alts.slice(0, 3)) {
    best = Math.max(best, prefixMatch(want, a), o.built + prefixMatch(want.slice(o.built), a));
  }
  if (best > o.built) {
    const n = best - o.built;
    o.built = best; r.stats.planks += n;
    ev.push({ type: 'plank', o, n });
    if (o.built >= o.words.length) { o.done = true; ev.push({ type: 'bridge', o }); }
    return ev;
  }
  const first = words(alts[0] || '').filter((w) => !FILL.has(w))[0];
  if (first && want.slice(o.built + 1).some((w) => eq(first, w))) ev.push({ type: 'order', o, heard: first });
  return ev;
}

/** A judged answer (pronounce.evaluate on the rocks' words): breaks rocks. */
export function applyRocks(r, judged) {
  const ev = [];
  if (judged.outcome === 'unclear') return [{ type: 'unclear', heard: judged.heard, reason: judged.reason }];
  if (judged.outcome === 'wrong') { r.stats.wrong += 1; return [{ type: 'wrong', heard: judged.heard }]; }
  for (const h of judged.hits || []) {
    const o = r.obstacles.find((x) => x.id === h.id);
    if (!o || o.kind === 'bridge' || o.state !== 'idle') continue;
    o.state = 'broken';
    r.stats[h.grade === 'perfect' ? 'perfect' : 'close'] += 1;
    ev.push({ type: 'break', o, grade: h.grade, ...(h.tip ? { tip: h.tip } : {}) });
  }
  return ev;
}

/** Stars: three for no hits and close to the best possible time; one at least for finishing. */
export function raceStars(r) {
  const bridges = r.obstacles.filter((o) => o.kind === 'bridge').length;
  const par = r.finish / RUN + bridges * 3500;
  if (r.stats.hits === 0 && r.t <= par) return 3;
  if (r.stats.hits <= 2) return 2;
  return 1;
}

export const RACE_BEST_KEY = 'sada-race-best';
export function loadRaceBest(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { return Number(storage?.getItem(RACE_BEST_KEY)) || 0; } catch { return 0; }
}
export function saveRaceBest(ms, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { const b = loadRaceBest(storage); if (!b || ms < b) { storage?.setItem(RACE_BEST_KEY, String(Math.round(ms))); return true; } } catch {}
  return false;
}

/* ---------- one rule set for the solo race, the race duel on the phone, and the server's replay ---------- */

export const STEP = 20;               // ms: the race always moves in fixed steps, so a replay lands on the same frames
export const RACE_MAX_MS = 240000;    // a race duel ends after 4 minutes whatever happens
export const FINISH_WAIT_MS = 3000;   // after the first runner crosses the line, the other has this long to have crossed first

/** Moves the race on in fixed steps until its clock reaches t. Returns the events. */
export function advance(r, t) {
  const ev = [];
  while (!r.over && r.t + STEP <= t) ev.push(...tick(r, STEP));
  return ev;
}

/** One recognised answer at the current race time: builds the bridge on screen, or else judges the rocks. */
export function applyAnswer(r, u) {
  const bridge = active(r).find((o) => o.kind === 'bridge');
  let ev = bridge ? applyBridge(r, bridge, u.alts || []) : [];
  const rocks = targetsFor(r).filter((x) => x.id[0] === 'r');
  if (!ev.some((x) => x.type === 'plank') && rocks.length) {
    ev = [...ev, ...applyRocks(r, evaluate(rocks, u.alts || [], u.conf || [], { acoustic: u.ac, snr: u.snr, phonemes: u.pk }))];
  }
  return ev;
}

/** Replays a runner's answer log (times in race ms, each a multiple of STEP) up to race time upTo. */
export function replayRace(seed, log = [], upTo = Infinity) {
  const r = newRace(seed);
  r.finishedAt = null;
  const mark = (ev) => { for (const e of ev) if (e.type === 'finish' && r.finishedAt == null) r.finishedAt = e.t; };
  for (const u of [...log].sort((a, b) => a.t - b.t)) {
    if (u.t > upTo || r.over) break;
    mark(advance(r, u.t));
    if (!r.over) applyAnswer(r, u);
  }
  mark(advance(r, Math.min(upTo, RACE_MAX_MS)));
  return r;
}

/** What the server tells phones about a runner. */
export function raceView(r) {
  return {
    x: Math.round(r.x), t: r.t, finishedAt: r.finishedAt ?? null, hits: r.stats.hits, broke: r.stats.perfect + r.stats.close,
    frozen: r.t < r.frozenUntil ? r.frozenUntil - r.t : 0, waiting: !!r.waiting,
  };
}

/**
 * The race's result once it is decided: the first across the line wins (once the other could no longer have been
 * earlier), or after RACE_MAX_MS the one further ahead. a, b: replays up to nowT. Returns null while still racing.
 */
export function raceDecide(a, b, nowT) {
  const fa = a?.finishedAt ?? null, fb = b?.finishedAt ?? null;
  if (fa != null && fb != null) return { winner: fa < fb ? 'A' : fb < fa ? 'B' : null, reason: 'finished' };
  if (fa != null && nowT > fa + FINISH_WAIT_MS) return { winner: 'A', reason: 'finished' };
  if (fb != null && nowT > fb + FINISH_WAIT_MS) return { winner: 'B', reason: 'finished' };
  if (nowT > RACE_MAX_MS) { const xa = a?.x || 0, xb = b?.x || 0; return { winner: xa > xb ? 'A' : xb > xa ? 'B' : null, reason: 'time' }; }
  return null;
}

/** Where the opponent probably is now, from the server's last view of them (it lags by a poll). */
export function oppNow(v, nowT, finish) {
  if (!v) return null;
  const elapsed = Math.max(0, nowT - (v.t ?? nowT));
  if (v.finishedAt != null) return { ...v, x: finish, finished: true, frozen: false };
  const frozenLeft = Math.max(0, (v.frozen || 0) - elapsed);
  if (v.waiting || frozenLeft > 0) return { ...v, frozen: frozenLeft > 0 };
  const run = Math.min(1500, elapsed - Math.max(0, v.frozen || 0));
  return { ...v, x: Math.min(finish, v.x + RUN * Math.max(0, run)), frozen: false };
}
