import { WORLDS, STAGE_COUNT, loadProgress, worldUnlocked, currentStage } from './worlds.js';

// The app's four tabs (Arabic interface, right to left: the first tab sits on the right).
// Each tab has one job. Vocabulary practice ('practice') is a page inside كلماتي, not a tab of its own.
export const TABS = [
  { id: 'today', label: 'اليوم', icon: 'today' },
  { id: 'listen', label: 'استمع', icon: 'listen' },
  { id: 'speak', label: 'تكلّم', icon: 'mic' },
  { id: 'words', label: 'كلماتي', icon: 'words' },
];

/** Which tab is highlighted for a route ('practice' belongs to كلماتي; unknown routes fall back to اليوم). */
export function tabOf(route) {
  if (route === 'practice') return 'words';
  return TABS.some((t) => t.id === route) ? route : 'today';
}

/** Vocabulary exercises open once this many words are saved. */
export const PRACTICE_MIN_WORDS = 3;

/* ---------- developer mode: Speech check stays hidden from learners ---------- */

export const DEV_KEY = 'sada-dev-mode';
export const DEV_TAPS = 7;

const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);

export function devMode(storage = store()) {
  try { return storage?.getItem(DEV_KEY) === '1'; } catch { return false; }
}

export function setDevMode(on, storage = store()) {
  try { if (on) storage?.setItem(DEV_KEY, '1'); else storage?.removeItem(DEV_KEY); } catch { /* storage blocked */ }
}

/**
 * Counts taps on the "about" line: DEV_TAPS taps within 4 s of each other switch developer mode on (or off).
 * Returns { taps, at, toggled }.
 */
export function countTap(prev = { taps: 0, at: 0 }, now = Date.now()) {
  const taps = now - (prev.at || 0) < 4000 ? (prev.taps || 0) + 1 : 1;
  return taps >= DEV_TAPS ? { taps: 0, at: now, toggled: true } : { taps, at: now, toggled: false };
}

/** Where the learner is in Worlds: the last unlocked world and its current stage (for اليوم and تكلّم). */
export function worldsPosition(progress = loadProgress()) {
  const idx = Math.max(0, WORLDS.map((w) => worldUnlocked(progress, w.id)).lastIndexOf(true));
  const w = WORLDS[idx] || WORLDS[0];
  return { worldNo: idx + 1, worldId: w.id, stage: currentStage(progress, w.id), of: STAGE_COUNT };
}
