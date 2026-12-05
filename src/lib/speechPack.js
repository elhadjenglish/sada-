// The Sada speech pack: an offline English speech model (downloaded once, kept across app updates) that the
// Android app uses instead of the phone's recogniser for Speaking Rush. Everything runs on the phone.
// The web version has no speech pack (it uses the browser's recogniser).
const N = typeof window !== 'undefined' ? window.SadaNative : null;

export const packSupported = () => !!(N && typeof N.speechPackStatus === 'function');

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

/**
 * { state: 'none'|'downloading'|'verifying'|'ready'|'failed', progress (0..1), bytes, total, error,
 *   sizeMb (download), diskMb (space it takes), engine: 'auto'|'android', loaded, model }
 */
export function packStatus() {
  if (!packSupported()) return { state: 'unsupported' };
  return parse(N.speechPackStatus()) || { state: 'unsupported' };
}

const listeners = new Set();
if (typeof window !== 'undefined') {
  window.__sadaPack = (e) => { for (const f of [...listeners]) { try { f(e); } catch {} } };
}
/** Pack events: { type: 'pack', ...status }. Returns an unsubscribe function. */
export function onPack(f) { listeners.add(f); return () => listeners.delete(f); }

export const packDownload = () => { try { N?.speechPackDownload(); } catch {} };
export const packCancel = () => { try { N?.speechPackCancel(); } catch {} };
export const packDelete = () => { try { N?.speechPackDelete(); } catch {} };
/** 'auto' = use the speech pack when installed; 'android' = always the phone's recogniser. */
export const packSetEngine = (e) => { try { N?.speechPackSetEngine(e); } catch {} };
/** Loads the model into memory before a game starts (no-op if not installed). */
export const packWarmUp = () => { try { N?.speechPackWarmUp?.(); } catch {} };

export const mb = (bytes) => `${Math.round((bytes || 0) / 1048576)} MB`;
