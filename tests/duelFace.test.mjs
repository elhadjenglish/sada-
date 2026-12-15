import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCountry, countryOf, flagOf, initialsOf, hueOf } from '../src/lib/duelFace.js';

test('country comes from the phone language, never invented', () => {
  assert.equal(countryOf(['ar-DZ', 'fr-FR']), 'DZ');
  assert.equal(countryOf(['fr', 'en-US']), 'US');
  assert.equal(countryOf(['zh-Hans-CN']), 'CN');
  assert.equal(countryOf(['ar', 'en']), '');
  assert.equal(countryOf([]), '');
});

test('only two-letter codes pass', () => {
  assert.equal(cleanCountry('dz'), 'DZ');
  assert.equal(cleanCountry('DZA'), '');
  assert.equal(cleanCountry('<b>'), '');
  assert.equal(cleanCountry(null), '');
});

test('flags and avatars', () => {
  assert.equal(flagOf('DZ'), '🇩🇿');
  assert.equal(flagOf(''), '');
  assert.equal(initialsOf('Hadj Benhiji'), 'HB');
  assert.equal(initialsOf('الحاج'), 'ا');
  assert.equal(initialsOf(''), '?');
  assert.equal(hueOf('Hadj'), hueOf('Hadj'));
  assert.ok(hueOf('Hadj') >= 0 && hueOf('Hadj') < 360);
});
