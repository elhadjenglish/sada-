import test from 'node:test';
import assert from 'node:assert/strict';
import { planWallpaper, drawWallpaper, toItem, pickDaily, deviceSize, STYLES, SAFE, MAX_WORDS } from '../src/lib/wallpaper.js';

const fake = () => { const calls = []; const ctx = { font: '', measureText(t) { const m = /(\d+)px/.exec(this.font); return { width: t.length * (m ? +m[1] : 20) * 0.55 }; },
  createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, beginPath() {}, arc() {}, stroke() {}, fill() {}, rect() {}, save() {}, restore() {}, fillText(t, x, y) { calls.push({ t, x, y, font: this.font, dir: this.direction }); } };
  return { ctx, calls }; };
const W = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: 'i' + i, word: 'word' + i, ipa: '/wɜːd/', meaning_en: 'a short meaning of the word number ' + i, meaning_ar: 'كلمة ' + i, example: 'An example sentence ' + i + '.', createdAt: i, srs: { due: i }, ...extra }));
const SIZES = [[1080, 2400], [720, 1600], [1440, 3200], [1080, 1920], [1200, 2000], [1080, 2640]];

function assertInside(plan) {
  const { box } = plan;
  for (const b of plan.blocks) for (const l of b.lines) {
    assert.ok(l.y <= box.y + box.h + 1 && l.y >= box.y, `line y ${l.y} outside safe box`);
    assert.ok(l.x >= box.x - 1 && l.x <= box.x + box.w + 1);
  }
}

test('every word count and screen size stays inside the safe area', () => {
  for (const [w, h] of SIZES) for (const style of Object.keys(STYLES)) for (const n of [1, 2, 3, 5, 8, 12]) {
    const { ctx } = fake();
    const plan = planWallpaper(ctx, W(n).map((x) => toItem(x)), w, h, { style });
    assert.ok(plan.shown >= 1, `${w}x${h} ${style} n=${n}`);
    assert.equal(plan.shown + plan.dropped, Math.min(n, MAX_WORDS));
    assertInside(plan);
    const last = plan.blocks.at(-1); assert.ok(last.y + last.h <= h * (1 - SAFE.bottom) + 2);
  }
});

test('long words and long meanings are cut, never overflow', () => {
  const { ctx } = fake();
  const it = toItem({ word: 'pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(2), meaning_en: 'very long meaning '.repeat(40), meaning_ar: 'شرح طويل جدا '.repeat(30), example: 'x '.repeat(200) });
  const plan = planWallpaper(ctx, [it], 1080, 2400, { style: 'editorial' });
  for (const l of plan.blocks[0].lines) { ctx.font = l.font; assert.ok(ctx.measureText(l.t).width <= plan.box.w + 1, l.t); }
});

test('missing translation and example are left out without errors', () => {
  const { ctx } = fake();
  const it = toItem({ word: 'solo' });
  assert.equal(it.ar, ''); assert.equal(it.ex, ''); assert.equal(it.en, '');
  const plan = planWallpaper(ctx, [it], 1080, 2400, {});
  assert.equal(plan.blocks[0].lines.length, 1);
});

test('Arabic is drawn right-to-left, English left-to-right; non-Arabic text in the Arabic field is ignored', () => {
  const { ctx, calls } = fake();
  const plan = planWallpaper(ctx, [toItem(W(1)[0])], 1080, 2400, {});
  drawWallpaper(ctx, plan, { style: 'dark' });
  assert.ok(calls.some((c) => c.dir === 'rtl' && /[؀-ۿ]/.test(c.t)));
  assert.ok(calls.some((c) => c.dir === 'ltr' && c.t === 'word0'));
  assert.equal(toItem({ word: 'a', meaning_ar: 'French text' }).ar, '');
  assert.equal(toItem({ word: 'a', meaning_ar: 'كلمة' }, { arabic: false }).ar, '');
});

test('no network: generation never touches fetch or XMLHttpRequest', () => {
  const f = globalThis.fetch; let hit = 0; globalThis.fetch = () => { hit++; throw new Error('net'); };
  const { ctx } = fake();
  for (const style of Object.keys(STYLES)) drawWallpaper(ctx, planWallpaper(ctx, W(5).map((x) => toItem(x)), 1080, 2400, { style }), { style, seed: 3 });
  globalThis.fetch = f; assert.equal(hit, 0);
});

test('daily words: stable within a day, rotate across days, handle few words', () => {
  const words = W(12);
  const d1 = pickDaily(words, new Date(2026, 11, 3)).map((w) => w.id);
  assert.deepEqual(d1, pickDaily(words, new Date(2026, 11, 3)).map((w) => w.id));
  assert.notDeepEqual(d1, pickDaily(words, new Date(2026, 11, 4)).map((w) => w.id));
  assert.equal(pickDaily(W(2), new Date()).length, 2);
  assert.deepEqual(pickDaily([], new Date()), []);
});

test('device size follows the screen, portrait, capped', () => {
  assert.deepEqual(deviceSize({ width: 360, height: 800 }, 3), { width: 1080, height: 2400 });
  assert.deepEqual(deviceSize({ width: 800, height: 360 }, 3), { width: 1080, height: 2400 });
  const big = deviceSize({ width: 1000, height: 3000 }, 4); assert.ok(Math.max(big.width, big.height) <= 3200);
  assert.deepEqual(deviceSize({ width: 0, height: 0 }, 1), { width: 1080, height: 2400 });
});

test('a saved sentence wraps and stays inside the safe area, with other words', () => {
  const sentence = { id: 's', kind: 'phrase', word: "I think I'll give the meeting a miss, but let's talk about it tomorrow morning.", meaning_ar: 'أعتقد أنني سأفوّت الاجتماع.', meaning_en: '', createdAt: 1, srs: { due: 1 } };
  for (const [w, h] of SIZES) for (const n of [1, 3, 6]) {
    const { ctx } = fake();
    const plan = planWallpaper(ctx, [sentence, ...W(n)].map((x) => toItem(x)), w, h, { style: 'editorial' });
    assert.ok(plan.shown >= 1); assertInside(plan);
    const first = plan.blocks[0].lines.filter((l) => l.t.length > 3 && !/[؀-ۿ]/.test(l.t));
    assert.ok(first.length >= 2 || first[0].t.length > 20); // wrapped over several lines, not one tiny/cut line
  }
});
