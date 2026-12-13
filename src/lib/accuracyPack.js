// The optional accuracy pack: a phoneme model (Facebook wav2vec2 lv-60 espeak, Apache-2.0) downloaded separately from
// the speech pack. Judge v4: every mode asks it for a second opinion when Judge v3.1 is not sure (phonemes.js).
// Without it (or in the browser) everything is Judge v3.1. Android app only. A hidden Speech check panel measures it.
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

/** Summary of measured takes (only those with a result): median and slowest time, peak memory. */
export function probeSummary(probes) {
  const ok = (probes || []).filter((p) => p && p.outcome === 'result' && typeof p.ms === 'number');
  if (!ok.length) return null;
  const sorted = (k) => ok.map((p) => p[k]).filter((v) => typeof v === 'number').sort((a, b) => a - b);
  const med = (v) => (v.length ? v[Math.floor(v.length / 2)] : null);
  const ms = sorted('ms'), total = sorted('totalMs'), peak = sorted('peakMb');
  return { n: ok.length, medianMs: med(ms), maxMs: ms[ms.length - 1], medianTotalMs: med(total), peakMb: peak.length ? peak[peak.length - 1] : null,
    loadMs: ok.find((p) => p.loadMs)?.loadMs ?? null };
}

/* ------------------------------------------------------------------ Judge v4 */

let usableCache = { at: 0, ok: false };
/** Can the accuracy pack judge now? (installed, loads, enough memory). Cached for 5 s: asked on every answer. */
export function accUsable(now = Date.now()) {
  if (!accSupported()) return false;
  if (now - usableCache.at < 5000) return usableCache.ok;
  const s = accStatus();
  usableCache = { at: now, ok: s.state === 'ready' && !!s.usable };
  return usableCache.ok;
}
/** Load the phoneme model ahead of the first answer (its first load takes about 2 s). */
export const accWarmUp = () => { if (accUsable()) call('accuracyPackWarmUp'); };

export const PHONEME_TIMEOUT_MS = 4000;
/**
 * Asks the phoneme model about session [sid]'s recording. Resolves with the phone's answer
 * ({ ok, ms, T, em, free, hi, hf }) or null (no answer in time, or not ok): then the answer is judged by Judge v3.1.
 */
export function requestPhonemes(sid, { timeoutMs = PHONEME_TIMEOUT_MS, setT = setTimeout, clearT = clearTimeout } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; off(); clearT(timer); resolve(v); };
    const off = onAcc((e) => { if (e && e.type === 'phonemes' && e.sid === sid) finish(e.ok ? e : null); });
    const timer = setT(() => finish(null), timeoutMs);
    try { N().rushPhonemes(sid); } catch { finish(null); }
  });
}
