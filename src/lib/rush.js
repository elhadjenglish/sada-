// Sada Speaking Rush: game rules, word choice and pronunciation judging. Pure functions (no DOM), so it is all unit-tested.
import { norm, levenshtein } from './text.js';

/* ------------------------------------------------------------------ words */

// Starter words, chosen for sounds Arabic speakers often find hard: P/B, V/F, TH, consonant clusters, short/long vowels.
export const STARTER = {
  easy: ['pen', 'map', 'cup', 'park', 'very', 'five', 'love', 'happy', 'paper', 'people', 'open', 'help', 'apple', 'seven',
    'over', 'river', 'bus', 'pop', 'van', 'fan', 'ship', 'sheep', 'sit', 'seat', 'bed', 'bad', 'think', 'three', 'thank', 'mother'],
  medium: ['problem', 'perfect', 'between', 'travel', 'favorite', 'important', 'prepare', 'develop', 'village', 'vegetable',
    'pleasure', 'stop', 'spring', 'street', 'splash', 'helpful', 'worked', 'asked', 'opinion', 'pepper', 'brother', 'weather',
    'healthy', 'month', 'clothes', 'sixth', 'busy', 'women', 'water', 'birthday'],
  hard: ['vulnerable', 'pronunciation', 'particularly', 'development', 'environment', 'comfortable', 'temperature', 'strengths',
    'thoroughly', 'appropriate', 'probably', 'available', 'opportunity', 'responsibility', 'extraordinary', 'psychology',
    'sophisticated', 'enthusiastic', 'specifically', 'vocabulary', 'rural', 'squirrel', 'world', 'clothes', 'months',
    'February', 'Wednesday', 'library', 'every', 'thousand'],
};
const TIERS = ['easy', 'medium', 'hard'];
const LEVEL_SHIFT = { A1: 0, A2: 0, B1: 1, B2: 1, C1: 2 };

/** Which starter list to use: harder with every wave, starting higher for stronger learners. */
export function tierFor(wave, level) {
  const i = Math.min(2, (LEVEL_SHIFT[level] || 0) + (wave <= 2 ? 0 : wave <= 4 ? 1 : 2));
  return TIERS[i];
}

const okWord = (w) => /^[A-Za-z][A-Za-z'-]{1,22}$/.test(String(w || '').trim());

/** The learner's own single words that can be said (no phrases), hardest-for-them first. */
export function savedForRush(words, now = Date.now()) {
  return (words || [])
    .filter((w) => w && w.kind !== 'phrase' && okWord(w.word))
    .map((w) => ({
      word: w.word.trim(),
      wordId: w.id,
      boss: (w.srs?.lapses || 0) >= 2 || (w.asks || 1) >= 2,
      rank: ((w.srs?.lapses || 0) >= 2 ? 0 : 2) + ((w.srs?.due ?? now) <= now ? 0 : 1),
    }))
    .sort((a, b) => a.rank - b.rank);
}

/* --------------------------------------------------------------- judging */

/** A rough "sounds like" key. Keeps P≠B and V≠F (the sounds being practised) but ignores vowel length and spelling. */
export function soundKey(word) {
  let s = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return '';
  s = s.replace(/^(kn|gn|pn|wr)/, (m) => m[1]).replace(/^x/, 's')
    .replace(/ph/g, 'f').replace(/tch/g, 'ch').replace(/ck/g, 'k').replace(/q/g, 'k').replace(/dg/g, 'j')
    .replace(/sh|ch/g, 'X').replace(/th/g, '0').replace(/wh/g, 'w').replace(/gh/g, '')
    .replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/x/g, 'ks').replace(/z/g, 's').replace(/e$/, '');
  const first = /[aeiou]/.test(s[0]) ? 'A' : s[0];
  const rest = s.slice(1).replace(/[aeiouy]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}

const tokens = (t) => norm(t).split(' ').filter(Boolean);
const known = (c) => typeof c === 'number' && Number.isFinite(c) && c > 0;

/**
 * Judges what the speech recogniser heard against the words on screen.
 * The recogniser is NOT biased towards the targets, so an exact match is real evidence the word was said clearly.
 *   perfect: the target is the recogniser's first guess (and it was not unsure)
 *   good:    the target was among its other guesses, or it was unsure, or it heard a word that sounds almost the same
 *            (e.g. "sheep" for "ship": close, but the vowel is off)
 *   wrong:   it clearly heard other words            -> small penalty
 *   unclear: nothing usable / it was too unsure      -> no penalty (could be noise or a technical problem)
 */
export function judge(targets, alts, conf = []) {
  const list = (alts || []).map((a) => tokens(a)).filter((t) => t.length);
  const heard = (alts || [])[0] ? String(alts[0]).trim() : '';
  if (!list.length || !tokens(alts[0]).length) return { outcome: 'unclear', hits: [], heard };
  const topConf = known(conf[0]) ? conf[0] : null;
  const hits = [];
  for (const t of targets) {
    const want = norm(t.word);
    if (!want) continue;
    // t.accept (optional): other spellings the recogniser may write for the same spoken word (week / weak)
    const forms = [want, ...(t.accept || []).map(norm).filter(Boolean)];
    const hasForm = (toks, f) => (f.includes(' ') ? norm(toks.join(' ')).includes(f) : toks.includes(f));
    const has = (toks) => forms.some((f) => hasForm(toks, f));
    if (has(list[0])) {
      hits.push({ id: t.id, grade: topConf !== null && topConf < 0.5 ? 'good' : 'perfect', note: topConf !== null && topConf < 0.5 ? 'unsure' : '' });
      continue;
    }
    const other = list.slice(1).findIndex(has);
    if (other >= 0) { hits.push({ id: t.id, grade: 'good', note: 'second', heardAs: list[0].join(' ') }); continue; }
    const key = soundKey(want);
    const close = list[0].find((h) => key && soundKey(h) === key && levenshtein(h, want) <= 2);
    if (close) hits.push({ id: t.id, grade: 'good', note: 'close', heardAs: close });
  }
  if (hits.length) return { outcome: 'hit', hits, heard };
  if (topConf !== null && topConf < 0.4) return { outcome: 'unclear', hits: [], heard };
  return { outcome: 'wrong', hits: [], heard };
}

/** Error from the recogniser -> how the game treats it. Only 'permission' and 'technical' streaks pause the game; none cost points. */
export function classifyNativeError(code) {
  switch (Number(code)) {
    case 6: case 7: case 5: return 'neutral';      // no speech / not understood / cancelled
    case 8: return 'busy';
    case 9: return 'permission';
    case 12: case 13: return 'unavailable';         // English not available on this phone
    default: return 'technical';                    // network, server, audio
  }
}
export function classifyWebError(name) {
  if (name === 'no-speech' || name === 'aborted' || name === 'no-match') return 'neutral';
  if (name === 'not-allowed' || name === 'service-not-allowed') return 'permission';
  if (name === 'language-not-supported') return 'unavailable';
  return 'technical';
}

/** A short tip for a sound that is often hard for Arabic speakers, or null. */
export function soundTip(word) {
  const w = String(word || '').toLowerCase();
  if (/p/.test(w)) return 'P: close your lips and let out a small puff of air. “pen”, not “ben”.';
  if (/v/.test(w)) return 'V: top teeth on your lower lip, then buzz. “very”, not “fery”.';
  if (/th/.test(w)) return 'TH: put the tip of your tongue between your teeth. “think”, not “sink”.';
  if (/^s[ptkl]|^str|^spr|^spl/.test(w)) return 'Start straight on the S: “street”, not “estreet”.';
  if (/ed$/.test(w)) return '-ED is usually just a t or d sound: “worked” = “workt”.';
  if (/ng$/.test(w)) return 'NG: end at the back of your mouth, without a hard g.';
  return null;
}

/* ----------------------------------------------------------------- engine */

export const LIVES = 3;
export const WAVE_SIZE = 8;
export const HOLD_MS = 1500;   // a word waits at the bottom while the recogniser is still working on what you said
export const SLOW_MS = 6000;

export function waveSpec(wave) {
  return {
    fallMs: Math.max(5200, Math.round(11000 * Math.pow(0.91, wave - 1))),
    gapMs: Math.max(1400, Math.round(3400 * Math.pow(0.9, wave - 1))),
    maxActive: wave === 1 ? 1 : wave <= 3 ? 2 : 3,
  };
}
export const multiplier = (combo) => Math.min(3, 1 + Math.floor(combo / 4) * 0.5);

function rng32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function newGame({ saved = [], level = 'A2', seed = Date.now(), lanes = 3 } = {}) {
  return {
    t: 0, words: [], nextId: 1, lives: LIVES, score: 0, combo: 0, bestCombo: 0, wave: 1, cleared: 0, spawned: 0,
    lastSpawn: -1e9, slowUntil: 0, bannerUntil: 1200, over: false, level, lanes,
    saved, savedIdx: 0, recent: [], rnd: rng32(seed),
    stats: { perfect: 0, good: 0, wrong: 0, lost: 0, unclear: 0 },
    outcomes: {}, // word -> { word, wordId, best: 'perfect'|'good'|null, lost: n }
    wrongCount: {}, // word id on screen -> wrong answers aimed at it in this game
    seen: new Set(), // utterance ids already applied
  };
}

function nextWord(g) {
  const onScreen = new Set(g.words.map((w) => w.word.toLowerCase()));
  const fresh = (w) => !onScreen.has(w.toLowerCase()) && !g.recent.includes(w.toLowerCase());
  if (g.saved.length && g.rnd() < 0.55) {
    for (let k = 0; k < g.saved.length; k++) {
      const s = g.saved[(g.savedIdx + k) % g.saved.length];
      if (fresh(s.word) || g.saved.length <= 3) { g.savedIdx = (g.savedIdx + k + 1) % g.saved.length; return { ...s }; }
    }
  }
  const list = STARTER[tierFor(g.wave, g.level)];
  for (let k = 0; k < 20; k++) {
    const w = list[Math.floor(g.rnd() * list.length)];
    if (fresh(w)) return { word: w };
  }
  return { word: list[Math.floor(g.rnd() * list.length)] };
}

function spawn(g) {
  const spec = waveSpec(g.wave);
  const pick = nextWord(g);
  g.spawned += 1;
  // lanes: prefer the lane whose newest word is lowest, so words don't overlap
  const laneTop = Array.from({ length: g.lanes }, (_, l) => Math.min(1, ...g.words.filter((w) => w.lane === l).map((w) => w.y)));
  const free = laneTop.map((y, l) => ({ y, l })).sort((a, b) => b.y - a.y || g.rnd() - 0.5);
  const kind = g.lives < LIVES && g.spawned % 11 === 6 ? 'heart' : g.spawned % 9 === 0 ? 'gold' : pick.boss ? 'boss' : 'plain';
  const w = { id: g.nextId++, word: pick.word, wordId: pick.wordId, kind, lane: free[0].l, y: 0, fallMs: spec.fallMs, heldMs: 0, born: g.t };
  g.words.push(w);
  g.recent = [pick.word.toLowerCase(), ...g.recent].slice(0, 6);
  g.lastSpawn = g.t;
  return w;
}

const outcome = (g, w) => (g.outcomes[w.word.toLowerCase()] ||= { word: w.word, wordId: w.wordId, best: null, lost: 0 });

/** Advances the game by dt ms. hold = the recogniser is still processing speech (words wait at the bottom, briefly). */
export function tick(g, dt, { hold = false } = {}) {
  const ev = [];
  if (g.over) return ev;
  dt = Math.max(0, Math.min(dt, 100));
  g.t += dt;
  const speed = g.t < g.slowUntil ? 0.5 : 1;
  for (const w of [...g.words]) {
    w.y += (dt * speed) / w.fallMs;
    if (w.y < 1) continue;
    if (hold && w.heldMs < HOLD_MS) { w.y = 1; w.heldMs += dt; continue; }
    g.words = g.words.filter((x) => x !== w);
    g.lives -= 1; g.combo = 0; g.stats.lost += 1;
    outcome(g, w).lost += 1;
    ev.push({ type: 'lost', word: w });
    if (g.lives <= 0) { g.over = true; ev.push({ type: 'over' }); return ev; }
  }
  const spec = waveSpec(g.wave);
  if (g.t >= g.bannerUntil && g.words.length < spec.maxActive && (g.t - g.lastSpawn >= spec.gapMs || g.words.length === 0)) {
    ev.push({ type: 'spawn', word: spawn(g) });
  }
  return ev;
}

/** Applies a judged utterance. Returns events for effects and sounds. */
/** Penalty for the nth wrong answer on the same word (all modes): -30, then -15, then -5 each. */
export const wrongPenalty = (n) => (n <= 1 ? 30 : n === 2 ? 15 : 5);

/** The word a wrong answer was aimed at: the one closest to the ground (or null when nothing is on screen). */
export const aimedWord = (words) => words.reduce((a, w) => (!a || w.y > a.y ? w : a), null);

/**
 * Applies a judged utterance. utteranceId (optional): the same id is applied once (a recogniser callback that fires
 * twice). Wrong answers cost 30 / 15 / 5 for the same word and may take the score below zero.
 */
export function applySpeech(g, result, utteranceId) {
  const ev = [];
  if (g.over) return ev;
  if (utteranceId != null) {
    g.seen ||= new Set();
    if (g.seen.has(utteranceId)) return ev;
    g.seen.add(utteranceId);
  }
  if (result.outcome === 'unclear') { g.stats.unclear += 1; ev.push({ type: 'unclear', heard: result.heard }); return ev; }
  if (result.outcome === 'wrong') {
    const aimed = aimedWord(g.words);
    if (!aimed) { g.stats.unclear += 1; ev.push({ type: 'unclear', heard: result.heard }); return ev; } // nothing to answer
    g.wrongCount ||= {};
    const n = (g.wrongCount[aimed.id] || 0) + 1;
    g.wrongCount[aimed.id] = n;
    const penalty = wrongPenalty(n);
    g.combo = 0; g.stats.wrong += 1; g.score -= penalty;
    ev.push({ type: 'wrong', heard: result.heard, penalty, word: aimed, attempt: n });
    return ev;
  }
  for (const h of result.hits) {
    const w = g.words.find((x) => x.id === h.id);
    if (!w) continue;
    g.words = g.words.filter((x) => x !== w);
    g.combo += 1; g.bestCombo = Math.max(g.bestCombo, g.combo);
    const base = h.grade === 'perfect' ? 100 : 60;
    const height = 1 + 0.5 * (1 - Math.min(1, w.y));           // say it early = up to +50%
    const special = w.kind === 'gold' || w.kind === 'boss' ? 2 : 1;
    const points = Math.round(base * multiplier(g.combo) * height * special);
    g.score += points;
    g.stats[h.grade] += 1;
    const o = outcome(g, w);
    if (o.best !== 'perfect') o.best = h.grade;
    if (w.kind === 'gold') g.slowUntil = g.t + SLOW_MS;
    if (w.kind === 'heart') g.lives = Math.min(LIVES, g.lives + 1);
    ev.push({ type: 'hit', word: w, grade: h.grade, note: h.note, heardAs: h.heardAs, points });
    g.cleared += 1;
    if (g.cleared % WAVE_SIZE === 0) { g.wave += 1; g.bannerUntil = g.t + 1500; ev.push({ type: 'wave', wave: g.wave }); }
  }
  return ev;
}

/** End-of-game summary, plus what to grade in the learner's spaced-repetition schedule (saved words only, once each). */
export function summary(g) {
  const s = g.stats;
  const tries = s.perfect + s.good + s.wrong + s.lost;
  const list = Object.values(g.outcomes);
  return {
    score: g.score, wave: g.wave, bestCombo: g.bestCombo, ...s,
    accuracy: tries ? Math.round(((s.perfect + s.good * 0.6) / tries) * 100) : 0,
    practise: list.filter((o) => o.best !== 'perfect').map((o) => ({ word: o.word, tip: soundTip(o.word), close: o.best === 'good' })),
    grades: list.filter((o) => o.wordId).map((o) => ({ id: o.wordId, quality: o.best === 'perfect' ? 4 : o.best === 'good' ? 3 : 1 })),
  };
}

/* ------------------------------------------------------------------ stats */

const KEY = 'sada-rush-v1';
export function loadRushStats(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { const v = JSON.parse(storage?.getItem(KEY) || 'null'); if (v && typeof v.best === 'number') return v; } catch {}
  return { best: 0, games: 0, words: 0 };
}
export function recordRush(prev, sum) {
  return { best: Math.max(prev.best || 0, sum.score), games: (prev.games || 0) + 1, words: (prev.words || 0) + sum.perfect + sum.good, last: sum.score };
}
export function saveRushStats(stats, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { storage?.setItem(KEY, JSON.stringify(stats)); } catch {}
}
