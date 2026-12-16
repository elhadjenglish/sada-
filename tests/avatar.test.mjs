import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanAvatar, loadAvatar, saveAvatar, DEFAULT_AVATAR, OPTIONS, LABELS } from '../src/lib/avatar.js';

test('unknown values fall back to the defaults', () => {
  assert.deepEqual(cleanAvatar(null), DEFAULT_AVATAR);
  const a = cleanAvatar({ kind: 'human', skin: '#000000', head: 'hijab', shirt: 'cape' });
  assert.equal(a.kind, 'human');
  assert.equal(a.head, 'hijab');
  assert.equal(a.skin, DEFAULT_AVATAR.skin);
  assert.equal(a.shirt, DEFAULT_AVATAR.shirt);
});

test('every text option has an Arabic label', () => {
  for (const k of Object.keys(LABELS)) for (const v of OPTIONS[k]) assert.ok(LABELS[k][v], `${k}.${v}`);
});

test('the choice is saved on the phone', () => {
  const m = new Map(); const st = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.deepEqual(loadAvatar(st), DEFAULT_AVATAR);
  saveAvatar({ ...DEFAULT_AVATAR, kind: 'human', hair: 'curly' }, st);
  assert.equal(loadAvatar(st).hair, 'curly');
  assert.deepEqual(loadAvatar({ getItem: () => '{broken' }), DEFAULT_AVATAR);
});
