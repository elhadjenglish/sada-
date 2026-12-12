import test from 'node:test';
import assert from 'node:assert/strict';

// a fake Android bridge, installed before the module is loaded
const calls = [];
globalThis.window = {
  SadaNative: {
    accuracyPackStatus: () => JSON.stringify({ state: 'ready', probe: false, sizeMb: 303, phoneMb: 7690, freeMb: 3100, memoryBlock: '' }),
    accuracyPackDownload: () => calls.push(['download']),
    accuracyPackCancel: () => calls.push(['cancel']),
    accuracyPackDelete: () => calls.push(['delete']),
    accuracyPackSetProbe: (on) => calls.push(['probe', on]),
  },
};
const acc = await import('../src/lib/accuracyPack.js');

test('accuracy pack: status and calls go through the Android bridge', () => {
  assert.equal(acc.accSupported(), true);
  assert.equal(acc.accStatus().state, 'ready');
  acc.accSetProbe(1); acc.accSetProbe(0); acc.accDownload(); acc.accCancel(); acc.accDelete();
  assert.deepEqual(calls, [['probe', true], ['probe', false], ['download'], ['cancel'], ['delete']]);
});

test('accuracy pack: events reach listeners; unsubscribe works', () => {
  const got = [];
  const off = acc.onAcc((e) => got.push(e.type));
  window.__sadaAcc({ type: 'accpack', state: 'downloading' });
  window.__sadaAcc({ type: 'accprobe', outcome: 'result', ms: 900 });
  off();
  window.__sadaAcc({ type: 'accpack' });
  assert.deepEqual(got, ['accpack', 'accprobe']);
});

test('accuracy pack: probe summary uses only measured takes (median, slowest, peak memory)', () => {
  const s = acc.probeSummary([
    { outcome: 'result', ms: 700, totalMs: 800, peakMb: 900, loadMs: 2500 },
    { outcome: 'skipped', why: 'low memory' },
    { outcome: 'result', ms: 1200, totalMs: 1300, peakMb: 950 },
    { outcome: 'result', ms: 900, totalMs: 1000, peakMb: 940 },
  ]);
  assert.deepEqual(s, { n: 3, medianMs: 900, maxMs: 1200, medianTotalMs: 1000, peakMb: 950, loadMs: 2500, n4: 0, medianMs4: null, maxMs4: null });
  // second test build: each take also has the 4-thread time
  const t = acc.probeSummary([
    { outcome: 'result', ms: 520, ms2: 520, ms4: 430, totalMs: 610, peakMb: 1300 },
    { outcome: 'result', ms: 610, ms2: 610, ms4: 400, totalMs: 700, peakMb: 1310 },
    { outcome: 'result', ms: 480, ms2: 480, ms4: 470, totalMs: 570, peakMb: 1305 },
  ]);
  assert.equal(t.medianMs, 520); assert.equal(t.medianMs4, 430); assert.equal(t.maxMs4, 470); assert.equal(t.n4, 3);
  assert.equal(acc.probeSummary([{ outcome: 'error' }]), null);
  assert.equal(acc.probeSummary(undefined), null);
});

test('accuracy pack: without the Android app (browser) nothing is offered', async () => {
  const saved = window.SadaNative; window.SadaNative = undefined;
  assert.equal(acc.accSupported(), false);
  assert.equal(acc.accStatus().state, 'unsupported');
  acc.accDownload(); // no bridge: no error
  window.SadaNative = saved;
});
