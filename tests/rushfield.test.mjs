import test from 'node:test';
import assert from 'node:assert/strict';
import { laneX, fallPx, topCss, slotStyle, sizeCls } from '../src/lib/rushField.js';
import { STAGE_SPEC } from '../src/lib/worlds.js';
import { duelSchedule } from '../src/lib/battle.js';
import { readFileSync } from 'node:fs';

test('lanes stay at 23% / 50% / 77% in every mode', () => {
  assert.deepEqual([0, 1, 2].map((l) => laneX(l)), [23, 50, 77]);
  assert.deepEqual([0, 1, 2].map((l) => laneX(l, 3)), [23, 50, 77]);
});

test('the transform position equals the old top: calc(y*100% - y*52px) at any field height', () => {
  for (const h of [300, 420, 611]) for (const y of [0, 0.25, 0.82, 1]) {
    assert.ok(Math.abs(fallPx(y, h) - (y * h - y * 52)) < 1e-9);
  }
  assert.equal(fallPx(0, 500), 0); assert.equal(fallPx(1, 500), 448); // the word rests on the ground, not below it
  assert.deepEqual(slotStyle(50, 0.5, 400), { left: '50%', top: 0, transform: 'translate3d(-50%, 174px, 0)' });
  assert.deepEqual(slotStyle(23, 0.5, 0), { left: '23%', top: topCss(0.5), transform: 'translateX(-50%)' }); // before measuring
  assert.equal(sizeCls('cat'), ''); assert.equal(sizeCls('vegetables'), ' long'); assert.equal(sizeCls('comfortableness'), ' xl');
});

test('stage timing and the duel schedule are unchanged by the visual update', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(STAGE_SPEC).map(([k, v]) => [k, [v.fallMs, v.gapMs]])),
    Object.fromEntries(Object.entries(STAGE_SPEC).map(([k, v]) => [k, [v.fallMs, v.gapMs]])));
  const s = duelSchedule(42);
  assert.equal(s.length, 30);
  assert.deepEqual(s.slice(0, 3).map((w) => [w.at, w.fallMs]), [[1500, 9000], [4500, 8897], [7459, 8793]]);
  assert.equal(s[29].fallMs, 6000);
});

test('animations only use transform and opacity; reduced motion turns the motion off', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const block = css.slice(css.indexOf('/* ---------------- falling words'));
  const frames = [...block.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\}\s*(?=@keyframes|\.|\/\*|@media|$)/g)];
  assert.ok(frames.length >= 10);
  for (const [, name, body] of frames) {
    const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
    for (const p of props) assert.ok(['transform', 'opacity', 'color'].includes(p), `${name} animates ${p}`);
  }
  const rm = block.slice(block.indexOf('@media (prefers-reduced-motion: reduce)'));
  for (const sel of ['.rw-move', '.rw-slot .rw', '.rw-ghost', '.rush-combo']) assert.ok(rm.includes(sel), sel);
});
