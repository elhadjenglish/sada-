// Judge v4 (accuracy pack) tests. Real numbers from the DEV runs only (8-9 Dec 2026, runs A, C, R1, R2, R4, X):
//  fixtures-phonemes-dev.json  the phone-format class scores of 3 dev takes + the Python reference's numbers for them
//  fixtures-judge-v4-dev.json  6 dev takes: what Parakeet heard, its audio scores, the phoneme numbers, both verdicts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { phonemeEntry, phonemeRecord, phonemeSeqs, needsPhonemes, phonemeSpecs, cleanPhonemes, applyPhonemes, PHONES, BLANK, V4 } from '../src/lib/phonemes.js';
import { CHECK_ITEMS, judgeAttempt, judgeBoth } from '../src/lib/speechCheck.js';
import { judge } from '../src/lib/rush.js';
import { replayDuel, cleanLog, logProblem, duelSchedule } from '../src/lib/battle.js';
import { withPhonemes } from '../src/lib/rushVoice.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures-phonemes-dev.json', import.meta.url)));
const CASES = JSON.parse(fs.readFileSync(new URL('./fixtures-judge-v4-dev.json', import.meta.url)));
const rows = (f) => Array.from({ length: f.T }, (_, t) => f.em.slice(t * 40, (t + 1) * 40));

test('phonemes: 39 classes + blank, in the phone\'s column order', () => {
  assert.equal(PHONES.length, 39); assert.equal(BLANK, 39);
  assert.equal(PHONES[28], 'P'); assert.equal(PHONES[33], 'TH'); assert.equal(PHONES[34], 'V');
});

test('phonemes: pronunciations from the lexicon, contractions as spoken, unknown words give no opinion', () => {
  const name = (seqs) => seqs.map((s) => s.map((c) => PHONES[c]).join(' '));
  assert.deepEqual(name(phonemeSeqs('pin')), ['P IH N']);
  assert.ok(name(phonemeSeqs("I'm proud of you")).includes('AY M P R AW D AH V Y UW'));
  assert.ok(name(phonemeSeqs("don't worry")).includes('D OW N T W ER IY'));
  assert.equal(phonemeSeqs('fife'), null);             // not in the lexicon: no guessed pronunciation
  assert.equal(phonemeSeqs("y'all"), null);
});

test('phonemes: the app\'s scoring equals the Python reference on 3 dev takes (phone-format scores)', () => {
  for (const f of FIX) {
    const e = phonemeEntry(rows(f), f.free, f.target, f.rival ? [f.rival] : []);
    for (const k of ['r', 'k', 'ts', 'pb', 'w', 'e', 'f']) {
      if (f.expect[k] === undefined) { assert.equal(e[k], undefined, `${f.recId} ${k}`); continue; }
      assert.ok(Math.abs(e[k] - f.expect[k]) <= 0.02, `${f.src} ${f.target} (${f.said}) ${k}: ${e[k]} vs ${f.expect[k]}`);
    }
    for (const k of ['kph', 'kto', 'tp']) assert.equal(e[k], f.expect[k], `${f.recId} ${k}`);
  }
});

test('phonemes: the phone\'s answer becomes the compact record (rounded; bad answers give nothing)', () => {
  const f = FIX[0];
  const rec = phonemeRecord({ ok: true, T: f.T, em: f.em, free: f.free, hi: f.hi, hf: f.hf, ms: 512.4 }, [{ word: f.target, rivals: [] }]);
  assert.equal(rec.v, 1); assert.equal(rec.ms, 512); assert.equal(rec.hi, f.hi);
  assert.deepEqual(Object.keys(rec.w), ['think']);
  assert.equal(phonemeRecord({ ok: false }, [{ word: 'think' }]), null);
  assert.equal(phonemeRecord({ ok: true, T: 3, em: [1, 2], free: [] }, [{ word: 'think' }]), null);   // wrong size
  assert.equal(phonemeRecord({ ok: true, T: f.T, em: f.em, free: f.free }, [{ word: 'fife' }]), null); // no known word
});

test('Judge v4 on 6 real dev takes: rival, different word, puff, lesson sound, th-not-s, unsure -> Close', () => {
  for (const c of CASES) {
    const it = CHECK_ITEMS.find((x) => x.n === c.n);
    const a = { alts: [c.heard], ac: c.ac, snr: c.snr };
    assert.equal(judgeAttempt(it, a).now, c.v31, `${c.src} ${c.target}: Judge v3.1`);
    const j = judgeAttempt(it, { ...a, pk: c.pk });
    assert.equal(j.now, c.v4, `${c.src} ${c.target} said "${c.said}", heard "${c.heard}": Judge v4`);
    assert.equal(j.detail.why4, c.why4);
    assert.equal(j.detail.judge, 'v4');
  }
});

test('Judge v4: the p rule. Your unaspirated "pin" (A, heard "Ben") is Close with the puff tip; "bull" on request stays Wrong', () => {
  const pin = CASES.find((c) => c.why4 === 'puff');
  const j = judgeAttempt(CHECK_ITEMS.find((x) => x.n === pin.n), { alts: [pin.heard], ac: pin.ac, snr: pin.snr, pk: pin.pk });
  assert.equal(j.now, 'close'); assert.equal(j.detail.hits[0].note, 'puff');
  assert.ok(pin.pk.w.pin.pb < V4.PUFF_P); // the phoneme model was not sure of b (dev: your p at most 3.2)
  const bull = CASES.find((c) => c.why4 === 'rival');
  assert.equal(judgeAttempt(CHECK_ITEMS.find((x) => x.n === bull.n), { alts: [bull.heard], ac: bull.ac, snr: bull.snr, pk: bull.pk }).now, 'wrong');
});

test('Judge v4 keeps Judge v3.1\'s rule: the recogniser\'s own word alone never gives Wrong', () => {
  // "Banana" for pen: Judge v3.1 says unclear; without the phoneme numbers it stays unclear
  const c = CASES.find((x) => x.why4 === 'word');
  const it = CHECK_ITEMS.find((x) => x.n === c.n);
  assert.equal(judgeAttempt(it, { alts: [c.heard], ac: c.ac, snr: c.snr }).now, 'unclear');
  // with them, the phoneme model's own reading must be far from the word as well
  const far = judgeAttempt(it, { alts: [c.heard], ac: c.ac, snr: c.snr, pk: c.pk });
  assert.equal(far.now, 'wrong'); assert.ok(c.pk.w.pen.f > V4.FREE && c.pk.w.pen.e >= V4.ED_WORD);
});

test('Judge v4: no phoneme numbers (no pack, browser, old logs) = Judge v3.1 exactly', () => {
  for (const c of CASES) {
    const it = CHECK_ITEMS.find((x) => x.n === c.n);
    const a = { alts: [c.heard], ac: c.ac, snr: c.snr };
    assert.deepEqual(judgeBoth({ ...it, ...a }).detail, judgeBoth({ ...it, ...a, pk: null }).detail);
  }
  const r = { outcome: 'unclear', reason: 'unsure', hits: [], heard: 'x' };
  assert.equal(applyPhonemes(r, [{ id: 1, word: 'pin' }], {}), r);
  assert.equal(applyPhonemes(r, [{ id: 1, word: 'pin' }], { phonemes: { v: 2, w: {} } }), r);
});

test('Judge v4: a noisy recording never becomes Wrong', () => {
  const c = CASES.find((x) => x.why4 === 'key');
  const it = CHECK_ITEMS.find((x) => x.n === c.n);
  assert.notEqual(judgeAttempt(it, { alts: [c.heard], ac: c.ac, snr: 3, pk: c.pk }).now, 'wrong');
});

test('Judge v4: asked only when Judge v3.1 is not sure', () => {
  assert.equal(needsPhonemes({ outcome: 'hit', hits: [{ id: 1, grade: 'perfect' }] }), false);
  assert.equal(needsPhonemes({ outcome: 'hit', hits: [{ id: 1, grade: 'good' }] }), true);
  assert.equal(needsPhonemes({ outcome: 'unclear', hits: [] }), true);
  assert.equal(needsPhonemes({ outcome: 'wrong', hits: [] }), true);
  assert.deepEqual(phonemeSpecs([{ id: 1, word: 'pin' }, { id: 2, word: 'fife' }], [{ word: 'bin', of: 1 }]), [{ word: 'pin', rivals: ['bin'] }]);
});

test('voice: the result waits for the phoneme model only when it can help (dev takes)', async () => {
  const c = CASES.find((x) => x.why4 === 'puff');
  const it = CHECK_ITEMS.find((x) => x.n === c.n);
  const f = FIX.find((x) => x.target === 'pin');
  const e = { type: 'result', sid: 7, alts: [c.heard], conf: [], ac: c.ac, snr: c.snr };
  const opts = { judgeTargets: () => ({ targets: [{ id: 1, word: it.target }], rivals: it.rival ? [{ word: it.rival, of: 1 }] : [] }) };
  const asked = [];
  const request = async (sid) => { asked.push(sid); return { ok: true, T: f.T, em: f.em, free: f.free, hi: f.hi, hf: f.hf, ms: 500 }; };
  const out = await withPhonemes(e, opts, { usable: () => true, request });
  assert.deepEqual(asked, [7]); assert.equal(out.pk.v, 1); assert.ok(out.pk.w.pin);
  // no accuracy pack / no answer in time / no judge targets: delivered as it came
  assert.equal(await withPhonemes(e, opts, { usable: () => false, request }), e);
  assert.equal(await withPhonemes(e, opts, { usable: () => true, request: async () => null }), e);
  assert.equal(await withPhonemes(e, {}, { usable: () => true, request }), e);
  // a clear Perfect is not held up
  const perfect = { ...e, alts: ['pin'], ac: [{ w: 'pin', p: 0.999, ll: -0.5 }, { w: 'bin', p: 0.001, ll: -12 }] };
  const before = asked.length;
  if (!needsPhonemes(judge([{ id: 1, word: 'pin' }], perfect.alts, [], { acoustic: perfect.ac, snr: perfect.snr }))) {
    assert.equal(await withPhonemes(perfect, opts, { usable: () => true, request }), perfect);
    assert.equal(asked.length, before);
  }
});

test('Duel: the log keeps the small numbers, the server replays Judge v4; old logs replay as Judge v3.1', () => {
  const sched = duelSchedule(42);
  const c = CASES.find((x) => x.why4 === 'rival'); // pull, said "bull", heard "Bom."
  const w = sched[0];
  const t = w.at + 100;
  const pkFor = { ...c.pk, w: { [w.word.toLowerCase()]: c.pk.w.pull } };
  const old = [{ t, alts: [c.heard], conf: [], ac: c.ac, snr: c.snr }];
  const now = [{ ...old[0], pk: pkFor }];
  assert.equal(logProblem(cleanLog(now)), null);
  const r31 = replayDuel(sched, cleanLog(old)), r4 = replayDuel(sched, cleanLog(now));
  assert.equal(cleanLog(old)[0].pk, undefined);
  assert.deepEqual(cleanLog(now)[0].pk.w[w.word.toLowerCase()], cleanPhonemes(pkFor).w[w.word.toLowerCase()]);
  // same log -> same result, twice (deterministic)
  assert.deepEqual(replayDuel(sched, cleanLog(now)), r4);
  // the dev take's numbers on the first falling word: Judge v3.1 "not sure", Judge v4 Wrong (the rival clearly won)
  assert.deepEqual(r31.events.map((e) => e.type), ['unclear']);
  assert.deepEqual(r4.events.map((e) => e.type), ['wrong']);
  assert.ok(r4.score < r31.score);
});

test('Duel: bad or oversized phoneme numbers are dropped or refused', () => {
  assert.equal(cleanPhonemes(null), null);
  assert.equal(cleanPhonemes({ v: 1, w: { pin: { k: 'x' } } }), null);
  const big = { v: 1, hi: -20, hf: -30, w: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`w${i}`, { k: 1, w: 1, e: 0.5, f: 1, kph: 'P', kto: 'B', junk: 'x'.repeat(50) }])) };
  const c = cleanPhonemes(big);
  assert.equal(Object.keys(c.w).length, 8); assert.equal(c.w.w0.junk, undefined); assert.equal(c.w.w0.kph, 'P');
  assert.equal(cleanPhonemes({ v: 1, w: { pin: { k: 1, w: 1, e: 0.5, f: 1, kph: 'Q', kto: 'B' } } }).w.pin.kph, undefined);
  assert.equal(logProblem([{ t: 0, alts: ['x'], conf: [], pk: { v: 1, w: { a: { s: 'x'.repeat(5000) } } } }]), 'bad phoneme scores');
});

test('puff tip (advice only): dev R4 "Mab" for map stays Close, same reason and points, and gets "add a puff of air"', async () => {
  const { reasonOf } = await import('../src/lib/speechCheck.js');
  const { judge: judgeRush } = await import('../src/lib/rush.js');
  // the real dev take (R4, 9 Dec): Parakeet heard "Map"; the phoneme model leaned to b (pb 1.22) but not clearly
  const take = { n: 28, heard: 'Map', ac: [{ w: 'map', p: 0.516, ll: -1.9 }, { w: 'mab', p: 0.484, ll: -1.96 }], snr: 19.9,
    pk: { v: 1, hi: -44.67, hf: -37.47, w: { map: { k: 1.22, kph: 'P', kto: 'B', pb: 1.22, w: 1.22, e: 0.667, f: 0.12 } } } };
  const it = CHECK_ITEMS.find((x) => x.n === take.n);
  const without = judgeAttempt(it, { alts: [take.heard], ac: take.ac, snr: take.snr });
  const withPk = judgeAttempt(it, { alts: [take.heard], ac: take.ac, snr: take.snr, pk: take.pk });
  assert.equal(withPk.now, without.now); assert.equal(withPk.now, 'close');
  assert.equal(reasonOf(withPk.detail), reasonOf(without.detail));
  assert.equal(withPk.detail.tip4, 'puff'); assert.equal(withPk.detail.hits[0].tip, 'puff');
  // in a game: same grade and note, the tip rides along for the label
  const t = [{ id: 1, word: 'map' }];
  const g0 = judgeRush(t, [take.heard], [], { acoustic: take.ac, snr: take.snr });
  const g1 = judgeRush(t, [take.heard], [], { acoustic: take.ac, snr: take.snr, phonemes: take.pk });
  assert.equal(g1.hits[0].grade, g0.hits[0].grade); assert.equal(g1.hits[0].note, g0.hits[0].note); assert.equal(g1.hits[0].tip, 'puff');
  // no tip when the phoneme model heard a p (pb <= 0), or on a Perfect
  const p = { ...take.pk, w: { map: { ...take.pk.w.map, pb: -0.77, k: -0.77 } } };
  assert.equal(judgeAttempt(it, { alts: [take.heard], ac: take.ac, snr: take.snr, pk: p }).detail.tip4, undefined);
});
