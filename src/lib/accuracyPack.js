// The optional accuracy pack: a phoneme model (Facebook wav2vec2 lv-60 espeak, Apache-2.0) downloaded separately from
// the speech pack. TEST STAGE (12 Dec 2026): Speech check can measure it on the phone (time per word, memory); no
// verdict uses it yet, so every game and Speech check result is Judge v3.1. Android app only.
const N = () => (typeof window !== 'undefined' ? window.SadaNative : null);

export const accSupported = () => { const n = N(); return !!(n && typeof n.accuracyPackStatus === 'function'); };

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

/** { state: none|downloading|verifying|ready|failed, probe, progress, sizeMb, error, phoneMb, freeMb, memoryBlock, loaded, loadMs } */
export function accStatus() {
  if (!accSupported()) return { state: 'unsupported' };
  return parse(N().accuracyPackStatus()) || { state: 'unsupported' };
}

const listeners = new Set();
if (typeof window !== 'undefined') {
  window.__sadaAcc = (e) => { for (const f of [...listeners]) { try { f(e); } catch {} } };
}
/** Events: { type: 'accpack', ...status } and { type: 'accprobe', ms, totalMs, peakMb, ... } (one measured take). */
export function onAcc(f) { listeners.add(f); return () => listeners.delete(f); }

const call = (name, ...a) => { try { N()?.[name]?.(...a); } catch {} };
export const accDownload = () => call('accuracyPackDownload');
export const accCancel = () => call('accuracyPackCancel');
export const accDelete = () => call('accuracyPackDelete');
export const accSetProbe = (on) => call('accuracyPackSetProbe', !!on);

/** Summary of measured takes (only those with a result): median and slowest time with 2 and with 4 CPU threads, peak memory. */
export function probeSummary(probes) {
  const ok = (probes || []).filter((p) => p && p.outcome === 'result' && typeof p.ms === 'number');
  if (!ok.length) return null;
  const sorted = (k) => ok.map((p) => p[k]).filter((v) => typeof v === 'number').sort((a, b) => a - b);
  const med = (v) => (v.length ? v[Math.floor(v.length / 2)] : null);
  const ms = sorted('ms'), total = sorted('totalMs'), peak = sorted('peakMb'), ms4 = sorted('ms4');
  return { n: ok.length, medianMs: med(ms), maxMs: ms[ms.length - 1], medianTotalMs: med(total), peakMb: peak.length ? peak[peak.length - 1] : null,
    loadMs: ok.find((p) => p.loadMs)?.loadMs ?? null,
    n4: ms4.length, medianMs4: med(ms4), maxMs4: ms4.length ? ms4[ms4.length - 1] : null };
}
