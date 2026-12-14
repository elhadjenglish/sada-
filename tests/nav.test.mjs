import test from 'node:test';
import assert from 'node:assert/strict';
import { TABS, tabOf, countTap, DEV_TAPS, devMode, setDevMode, worldsPosition } from '../src/lib/nav.js';
import { emptyProgress, STAGE_COUNT } from '../src/lib/worlds.js';

test('four tabs, one job each, in the approved order', () => {
  assert.deepEqual(TABS.map((t) => t.id), ['today', 'listen', 'speak', 'words']);
  assert.deepEqual(TABS.map((t) => t.label), ['اليوم', 'استمع', 'تكلّم', 'كلماتي']);
});

test('routes map to the highlighted tab', () => {
  assert.equal(tabOf('practice'), 'words');
  assert.equal(tabOf('speak'), 'speak');
  assert.equal(tabOf('listen'), 'listen');
  assert.equal(tabOf('nope'), 'today');
});

test('seven quick taps toggle developer mode; slow taps start again', () => {
  let st = { taps: 0, at: 0 };
  for (let i = 1; i < DEV_TAPS; i++) { st = countTap(st, 1000 + i * 300); assert.equal(st.toggled, false); assert.equal(st.taps, i); }
  st = countTap(st, 1000 + DEV_TAPS * 300);
  assert.equal(st.toggled, true);
  const slow = countTap({ taps: 5, at: 0 }, 10000);
  assert.equal(slow.taps, 1);
});

test('developer mode is remembered, and off by default', () => {
  const m = new Map();
  const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  assert.equal(devMode(storage), false);
  setDevMode(true, storage);
  assert.equal(devMode(storage), true);
  setDevMode(false, storage);
  assert.equal(devMode(storage), false);
  assert.equal(devMode({ getItem: () => { throw new Error('blocked'); } }), false);
});

test('a new learner starts at world 1, stage 1', () => {
  assert.deepEqual(worldsPosition(emptyProgress()), { worldNo: 1, worldId: 'w1', stage: 1, of: STAGE_COUNT });
});
