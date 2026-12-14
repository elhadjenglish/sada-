// Speaking Rush Worlds: stages built from the reviewed workbook (worldsContent.js), a stage game that reuses
// Speaking Rush's judging and scoring, stars, unlocking and saved progress. Pure functions: everything is unit-tested.
import { CONTENT } from './worldsContent.js';
import { judge, multiplier, LIVES, HOLD_MS, SLOW_MS, wrongPenalty } from './rush.js';
import { norm } from './text.js';

export const WORLDS = CONTENT.worlds;
export const STAGES = CONTENT.stages;
export const STAGE_COUNT = STAGES.length;

export const world = (id) => WORLDS.find((w) => w.id === id) || null;
export const stageInfo = (no) => STAGES.find((s) => s.no === no) || null;
const itemsOf = (w, levels) => w.items.filter((i) => levels.includes(i.level));

/* ---------------------------------------------------------------- deterministic choice */

function rng32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function seedFor(worldId, stageNo, plays = 0) {
  let h = 2166136261;
  for (const c of `${worldId}|${stageNo}|${plays}`) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function shuffled(list, rnd) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* ---------------------------------------------------------------- what falls in each stage */

// How each stage plays. Fall times are top-to-bottom in ms; maxActive counts words to say (not twin decoys).
export const STAGE_SPEC = {
  1: { fallMs: 11000, gapMs: 3400, maxActive: 2, arabic: 'below', tips: false },
  2: { fallMs: 11000, gapMs: 3400, maxActive: 2, arabic: 'below', tips: false },
  3: { fallMs: 10500, gapMs: 3400, maxActive: 2, arabic: 'below', tips: true },
  4: { fallMs: 9500, gapMs: 3000, maxActive: 2, arabic: 'below', tips: false },
  5: { fallMs: 11000, gapMs: 1500, maxActive: 1, arabic: 'below', tips: true },
  6: { fallMs: 11500, gapMs: 3400, maxActive: 2, arabic: 'only', tips: false },
  7: { fallMs: 13000, gapMs: 4200, maxActive: 2, arabic: 'below', tips: false },
  8: { fallMs: 9500, gapMs: 3000, maxActive: 2, arabic: 'none', tips: false },
  9: { fallMs: 7200, gapMs: 1900, maxActive: 3, arabic: 'none', tips: false },
  10: { fallMs: 8000, gapMs: 2200, maxActive: 3, arabic: 'none', tips: false },
};

/** One falling item. say = what must be said; show = what is drawn (the Arabic meaning in Recall). */
const asItem = (i, extra = {}) => ({
  key: i.key, say: i.en, show: i.en, ar: i.ar, accept: i.accept, sound: i.sound, tip: i.tip, level: i.level,
  phrase: i.type === 'Phrases', twin: null, gold: false, recall: false, ...extra,
});
const asTwin = (w, i) => {
  const other = w.items.find((x) => x.en === i.twin.with);
  return asItem(i, { twin: { decoy: other.en, decoyAccept: other.accept, ifOtherHeard: i.twin.ifOtherHeard } });
};
const asRecall = (i) => asItem(i, { show: i.ar, recall: true });

/** The level history says which words need review: missed (or twin mix-up) first, then Close. Deterministic. */
export function reviewPick(w, history = {}, rnd, count) {
  const eligible = itemsOf(w, [1, 2, 3, 4, 5]); // single words only: phrases are not reviewed (see README)
  const h = (i) => history[i.key];
  const rank = (i) => (h(i)?.last === 'lost' || h(i)?.last === 'wrong' ? 0 : h(i)?.last === 'close' ? 1 : 2);
  const need = eligible.filter((i) => rank(i) < 2)
    .sort((a, b) => rank(a) - rank(b) || (h(b).misses || 0) - (h(a).misses || 0) || eligible.indexOf(a) - eligible.indexOf(b));
  const picked = need.slice(0, count);
  const fill = shuffled(itemsOf(w, [1, 2, 3, 4]).filter((i) => !picked.includes(i)), rnd);
  return [...picked, ...fill].slice(0, count);
}

/**
 * The items of a stage, in falling order. history = this world's word history (for Review).
 * Counts and sources follow the Levels sheet exactly.
 */
export function buildStage(worldId, stageNo, { history = {}, plays = 0 } = {}) {
  const w = world(worldId);
  const s = stageInfo(stageNo);
  if (!w || !s) throw new Error(`No stage ${worldId}/${stageNo}`);
  const rnd = rng32(seedFor(worldId, stageNo, plays));
  let items;
  switch (stageNo) {
    case 1: case 2: case 3: case 4: case 7:
      items = itemsOf(w, [stageNo]).map((i) => asItem(i));                       // new items, in workbook order
      break;
    case 5:
      items = shuffled(itemsOf(w, [5]), rnd).map((i) => asTwin(w, i));            // each twin is the word to say once
      break;
    case 6:
      items = shuffled(itemsOf(w, [1, 2, 4]), rnd).slice(0, s.falls).map(asRecall);
      break;
    case 8:
      items = reviewPick(w, history, rnd, s.falls).map((i) => asItem(i));
      break;
    case 9:
      items = shuffled(itemsOf(w, [1, 2, 3, 4]), rnd).slice(0, s.falls).map((i, k) => asItem(i, { gold: k % 5 === 4 }));
      break;
    case 10: {
      const words = shuffled(itemsOf(w, [1, 2, 3, 4]), rnd).slice(0, 6);
      const pool = shuffled(itemsOf(w, [1, 2, 4]).filter((i) => !words.includes(i)), rnd).slice(0, 4);
      const firsts = shuffled(itemsOf(w, [5]), rnd);
      const pairs = [];
      for (const i of firsts) { if (pairs.length < 2 && !pairs.some((p) => p.en === i.twin.with || p.en === i.en)) pairs.push(i); }
      const twins = pairs.flatMap((i) => [i, w.items.find((x) => x.en === i.twin.with)]);
      const phrases = shuffled(itemsOf(w, [7]), rnd).slice(0, 2);
      items = shuffled([
        ...words.map((i) => asItem(i)), ...twins.map((i) => asTwin(w, i)),
        ...phrases.map((i) => asItem(i)), ...pool.map(asRecall),
      ], rnd).map((it, k) => ({ ...it, gold: k === 7 || k === 13 }));
      break;
    }
    default: throw new Error('stage');
  }
  return items;
}

/* ---------------------------------------------------------------- the stage game */

export function newStage(worldId, stageNo, items, { lanes = 3 } = {}) {
  return {
    worldId, stageNo, spec: STAGE_SPEC[stageNo], lanes, t: 0, queue: [...items], total: items.length,
    words: [], nextId: 1, lives: LIVES, score: 0, combo: 0, bestCombo: 0, lastSpawn: -1e9, slowUntil: 0,
    startAt: 1200, over: false, done: false,
    stats: { perfect: 0, close: 0, wrong: 0, lost: 0, unclear: 0 },
    results: {}, // item key -> 'perfect' | 'close' | 'lost'  (+ twinWrong flag)
    twinWrong: {},
    wrongCount: {},  // item key -> wrong attempts on that word in THIS attempt (a retry starts a new game, so they reset)
    seen: new Set(), // utterance ids already applied (a recogniser callback that fires twice counts once)
  };
}

const targetsOf = (g) => g.words.filter((w) => !w.decoy);

function spawnNext(g) {
  const it = g.queue.shift();
  const busy = (l) => g.words.some((w) => w.lane === l && w.y < 0.35);
  const lanes = Array.from({ length: g.lanes }, (_, l) => l).sort((a, b) => Number(busy(a)) - Number(busy(b)) || ((a * 7 + g.nextId) % 3) - ((b * 7 + g.nextId) % 3));
  const id = g.nextId++;
  const target = { id, item: it, word: it.say, lane: lanes[0], y: 0, fallMs: g.spec.fallMs, heldMs: 0, kind: it.gold ? 'gold' : 'plain' };
  g.words.push(target);
  if (it.twin) {
    // the twin falls beside it as a decoy: it doesn't need saying and costs nothing when it lands
    const decoyFirst = (id % 2) === 0;
    const pair = [lanes[0], lanes[1]].sort((a, b) => a - b);
    target.lane = decoyFirst ? pair[1] : pair[0];
    g.words.push({ id: g.nextId++, decoy: true, of: id, word: it.twin.decoy, accept: it.twin.decoyAccept, lane: decoyFirst ? pair[0] : pair[1], y: 0, fallMs: g.spec.fallMs, heldMs: 0, kind: 'decoy' });
  }
  g.lastSpawn = g.t;
  return target;
}

/** Advances the stage by dt ms. hold = the recogniser is still working on what was said (words wait at the bottom). */
export function tickStage(g, dt, { hold = false } = {}) {
  const ev = [];
  if (g.over || g.done) return ev;
  dt = Math.max(0, Math.min(dt, 100));
  g.t += dt;
  const speed = g.t < g.slowUntil ? 0.5 : 1;
  for (const w of [...g.words]) {
    if (!g.words.includes(w)) continue;
    w.y += (dt * speed) / w.fallMs;
    if (w.y < 1) continue;
    if (w.decoy) { g.words = g.words.filter((x) => x !== w); continue; }
    if (hold && w.heldMs < HOLD_MS) { w.y = 1; w.heldMs += dt; continue; }
    g.words = g.words.filter((x) => x !== w && x.of !== w.id);
    g.lives -= 1; g.combo = 0; g.stats.lost += 1;
    g.results[w.item.key] = 'lost';
    ev.push({ type: 'lost', word: w });
    if (g.lives <= 0) { g.over = true; ev.push({ type: 'over' }); return ev; }
  }
  const active = targetsOf(g).length;
  if (g.queue.length && g.t >= g.startAt && active < g.spec.maxActive && (g.t - g.lastSpawn >= g.spec.gapMs || active === 0)) {
    ev.push({ type: 'spawn', word: spawnNext(g) });
  }
  if (!g.queue.length && !targetsOf(g).length) { g.done = true; ev.push({ type: 'done' }); }
  return ev;
}

/**
 * Judges what was heard against the words on screen (Speaking Rush's own judge, with the workbook's accepted spellings),
 * plus the twin rule: saying the decoy is Wrong, or Close for pairs the workbook marks so (sound at the end of the word).
 */
export function judgeStage(g, alts, conf = [], acoustic, snr, phonemes) {
  const targets = targetsOf(g).map((w) => ({ id: w.id, word: w.word, accept: w.item.accept }));
  const rivals = g.words.filter((w) => w.decoy).map((d) => {
    const t = g.words.find((w) => w.id === d.of);
    return { word: d.word, accept: d.accept, of: d.of, ifOtherHeard: t?.item.twin?.ifOtherHeard === 'close' ? 'close' : 'wrong' };
  });
  return judge(targets, alts, conf, { rivals, acoustic, snr, phonemes });
}

/** The words on screen and their twins, as judgeStage passes them to the judge (for the accuracy pack's request). */
export function stageTargets(g) {
  const targets = targetsOf(g).map((w) => ({ id: w.id, word: w.word }));
  const rivals = g.words.filter((w) => w.decoy).map((d) => ({ word: d.word, of: d.of }));
  return { targets, rivals };
}

export { wrongPenalty }; // shared by all modes (rush.js)

/**
 * Applies a judged utterance (same points as Speaking Rush: 100 / 60, combo, earlier = more, gold x2).
 * utteranceId (optional): the same id is applied only once.
 * A wrong answer counts against the word it was aimed at: the twin it was mistaken for, otherwise the word closest
 * to the ground. With no word on screen there is nothing to answer, so nothing is counted. The score may go negative.
 */
export function applyStage(g, r, utteranceId) {
  const ev = [];
  if (g.over || g.done) return ev;
  if (utteranceId != null) {
    if (g.seen.has(utteranceId)) return ev;
    g.seen.add(utteranceId);
  }
  if (r.outcome === 'unclear') { g.stats.unclear += 1; ev.push({ type: 'unclear', heard: r.heard, reason: r.reason }); return ev; }
  if (r.outcome === 'wrong') {
    const targets = targetsOf(g);
    const aimed = (r.twinOf && targets.find((w) => w.id === r.twinOf)) || (r.aim != null && targets.find((w) => w.id === r.aim)) || [...targets].sort((a, b) => b.y - a.y)[0];
    if (!aimed) { g.stats.unclear += 1; ev.push({ type: 'unclear', heard: r.heard }); return ev; }
    const key = aimed.item.key;
    const n = (g.wrongCount[key] || 0) + 1;
    g.wrongCount[key] = n;
    const penalty = wrongPenalty(n);
    g.combo = 0; g.stats.wrong += 1; g.score -= penalty; // no floor: the score can go below zero
    if (r.twinOf) g.twinWrong[key] = true;
    ev.push({ type: 'wrong', heard: r.heard, penalty, twin: !!r.twinOf, word: aimed, attempt: n });
    return ev;
  }
  for (const h of r.hits) {
    const w = g.words.find((x) => x.id === h.id);
    if (!w) continue;
    g.words = g.words.filter((x) => x !== w && x.of !== w.id);
    g.combo += 1; g.bestCombo = Math.max(g.bestCombo, g.combo);
    const grade = h.grade === 'perfect' ? 'perfect' : 'close';
    const points = Math.round((grade === 'perfect' ? 100 : 60) * multiplier(g.combo) * (1 + 0.5 * (1 - Math.min(1, w.y))) * (w.kind === 'gold' ? 2 : 1));
    g.score += points;
    g.stats[grade] += 1;
    g.results[w.item.key] = grade;
    if (w.kind === 'gold') g.slowUntil = g.t + SLOW_MS;
    ev.push({ type: 'hit', word: w, grade, note: h.note, heardAs: h.heardAs, points, ...(h.tip ? { tip: h.tip } : {}) });
  }
  return ev;
}

/* ---------------------------------------------------------------- stars */

/**
 * Accuracy = (Perfect + 0.6 x Close) / (Perfect + Close + Wrong + Missed).
 * Wrong words (including twin mix-ups) lower accuracy, cost 30 points and rule out 3 stars.
 * "Didn't catch that" and speech-engine problems are never counted (the game pauses on engine problems).
 */
export function stageResult(g) {
  const { perfect, close, lost, wrong } = g.stats;
  const judged = perfect + close + wrong + lost;
  const accuracy = judged ? (perfect + 0.6 * close) / judged : 0;
  const finished = g.done && !g.over;
  let stars = 0;
  if (finished && accuracy >= 0.6) stars = 1;
  if (stars && accuracy >= 0.75) stars = 2;
  if (stars && accuracy >= 0.9 && wrong === 0) stars = 3;
  return { stars, accuracy, finished, score: g.score, perfect, close, lost, wrong, bestCombo: g.bestCombo };
}

/* ---------------------------------------------------------------- progress (saved on the phone) */

export const PROGRESS_KEY = 'sada-rush-worlds-v1';
const BAD_KEY = 'sada-rush-worlds-v1-unreadable';
const stageId = (w, s) => `${w}s${s}`;
export const emptyProgress = () => ({ v: 1, stages: {}, history: {} });

/** Reads progress; never throws. Unknown or broken parts are dropped, not guessed. */
export function loadProgress(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  let raw = null;
  try { raw = storage?.getItem(PROGRESS_KEY); } catch { return emptyProgress(); }
  if (!raw) return emptyProgress();
  let d;
  try { d = JSON.parse(raw); } catch {
    try { storage.setItem(BAD_KEY, raw); } catch {} // keep a copy instead of silently losing it
    return emptyProgress();
  }
  return sanitize(d);
}

export function sanitize(d) {
  const out = emptyProgress();
  if (!d || typeof d !== 'object') return out;
  const ids = new Set(WORLDS.flatMap((w) => STAGES.map((s) => stageId(w.id, s.no))));
  for (const [k, v] of Object.entries(d.stages || {})) {
    if (!ids.has(k) || !v || typeof v !== 'object') continue;
    const stars = Math.max(0, Math.min(3, Math.floor(Number(v.stars) || 0)));
    out.stages[k] = { stars, best: Math.max(0, Number(v.best) || 0), acc: Math.max(0, Math.min(1, Number(v.acc) || 0)), plays: Math.max(0, Math.floor(Number(v.plays) || 0)) };
  }
  for (const w of WORLDS) {
    const h = d.history?.[w.id];
    if (!h || typeof h !== 'object') continue;
    const keys = new Set(w.items.map((i) => i.key));
    out.history[w.id] = {};
    for (const [k, v] of Object.entries(h)) {
      if (!keys.has(k) || !v || !['perfect', 'close', 'lost', 'wrong'].includes(v.last)) continue;
      out.history[w.id][k] = { last: v.last, misses: Math.max(0, Math.floor(Number(v.misses) || 0)) };
    }
  }
  return out;
}

export function saveProgress(p, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { storage?.setItem(PROGRESS_KEY, JSON.stringify(p)); return true; } catch { return false; }
}

export const stageRecord = (p, w, s) => p.stages[stageId(w, s)] || { stars: 0, best: 0, acc: 0, plays: 0 };

/** Stage 1 of world 1 is open; a stage opens with 1 star on the one before; a world opens with its predecessor's Boss passed. */
export function isUnlocked(p, worldId, stageNo) {
  const wi = WORLDS.findIndex((w) => w.id === worldId);
  if (wi < 0) return false;
  if (stageNo === 1) return wi === 0 || stageRecord(p, WORLDS[wi - 1].id, STAGE_COUNT).stars >= 1;
  return stageRecord(p, worldId, stageNo - 1).stars >= 1;
}
export const worldUnlocked = (p, worldId) => isUnlocked(p, worldId, 1);
export const worldStars = (p, worldId) => STAGES.reduce((n, s) => n + stageRecord(p, worldId, s.no).stars, 0);
export const worldComplete = (p, worldId) => stageRecord(p, worldId, STAGE_COUNT).stars >= 1;
/** The stage to play next in a world: the first open one without stars, or the last open one. */
export function currentStage(p, worldId) {
  let last = 1;
  for (const s of STAGES) {
    if (!isUnlocked(p, worldId, s.no)) break;
    last = s.no;
    if (stageRecord(p, worldId, s.no).stars === 0) return s.no;
  }
  return last;
}

/** Saves a finished (or failed) stage: best stars/score/accuracy kept, word history updated. Returns new progress. */
export function recordStage(p, g) {
  const res = stageResult(g);
  const id = stageId(g.worldId, g.stageNo);
  const prev = stageRecord(p, g.worldId, g.stageNo);
  const next = { ...p, stages: { ...p.stages }, history: { ...p.history } };
  next.stages[id] = { stars: Math.max(prev.stars, res.stars), best: Math.max(prev.best, res.score), acc: Math.max(prev.acc, res.accuracy), plays: prev.plays + 1 };
  const h = { ...(p.history[g.worldId] || {}) };
  for (const [key, out] of Object.entries(g.results)) {
    const item = world(g.worldId).items.find((i) => i.key === key);
    if (!item || item.type === 'Phrases') continue; // phrases are not part of word review
    const last = out === 'perfect' && g.twinWrong[key] ? 'wrong' : out;
    const old = h[key] || { misses: 0 };
    h[key] = { last, misses: old.misses + (last === 'lost' || last === 'wrong' ? 1 : 0) };
  }
  next.history[g.worldId] = h;
  return { progress: next, result: res };
}

/** Words to practise after a stage: missed, mixed up with their twin, or only Close. */
export function practiseList(g) {
  const items = Object.entries(g.results)
    .filter(([key, out]) => out !== 'perfect' || g.twinWrong[key])
    .map(([key, out]) => ({ key, out: g.twinWrong[key] ? 'twin' : out }));
  const w = world(g.worldId);
  return items.map(({ key, out }) => ({ ...w.items.find((i) => i.key === key), out }));
}

/** The stage after this one, if it is open now: the next stage, or stage 1 of the next world after a Boss. Else null. */
export function nextAfter(p, worldId, stageNo) {
  const wi = WORLDS.findIndex((w) => w.id === worldId);
  const next = stageNo < STAGE_COUNT ? { worldId, stageNo: stageNo + 1 } : WORLDS[wi + 1] ? { worldId: WORLDS[wi + 1].id, stageNo: 1 } : null;
  return next && isUnlocked(p, next.worldId, next.stageNo) ? next : null;
}
