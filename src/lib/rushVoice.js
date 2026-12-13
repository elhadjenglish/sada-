// Speech input for Speaking Rush. On the Android app: the phone's own recogniser through the native bridge.
// In a browser: the Web Speech API (Chrome). Both report the same events:
//   ready | speech | endspeech | level {v} | partial {text} | result {alts, conf, latencyMs} | error {kind} | permission {granted}
//   (Speech check also: ignored {voicedMs, tonalMs, loudestDb} = a non-speech sound was dropped; mic {sadaMic})
//
// Sessions: every start() opens a new numbered session and closes the previous one. Only the open session's events
// reach the game, and each session ends with exactly ONE final event (result or error). So:
//   - a late result or error from an earlier session (stale) is dropped,
//   - a second final event of the same session (duplicate callback) is dropped,
//   - a recogniser that never answers is ended by a watchdog as a technical problem (never a pronunciation mistake).
import { classifyNativeError, classifyWebError } from './rush.js';
import { evaluate } from './pronounce.js';
import { needsPhonemes, phonemeSpecs, phonemeRecord } from './phonemes.js';
import { accUsable, accWarmUp, requestPhonemes } from './accuracyPack.js';

/**
 * Judge v4 (Android app with the accuracy pack): before a Sada-engine result reaches the screen, ask the phoneme model
 * about it when Judge v3.1 would not give a clear Perfect. The screen's own judge then gets e.pk (phonemes.js).
 * opts.judgeTargets(): { targets, rivals } as the screen will judge them. Resolves with the event to deliver.
 */
export async function withPhonemes(e, opts, { usable = accUsable, request = requestPhonemes } = {}) {
  if (!e || e.type !== 'result' || !Array.isArray(e.ac) || !e.ac.length || typeof opts?.judgeTargets !== 'function') return e;
  if (!usable()) return e;
  let spec;
  try { spec = opts.judgeTargets() || {}; } catch { return e; }
  const targets = spec.targets || [], rivals = spec.rivals || [];
  if (!targets.length) return e;
  const r = evaluate(targets, e.alts || [], e.conf || [], { rivals, acoustic: e.ac, snr: e.snr });
  if (!needsPhonemes(r)) return e;
  const specs = phonemeSpecs(targets, rivals);
  if (!specs.length) return e;
  const native = await request(e.sid);
  const pk = phonemeRecord(native, specs);
  return pk ? { ...e, pk } : e;
}

const N = typeof window !== 'undefined' ? window.SadaNative : null;
const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export const WATCHDOG_MS = 12000;       // a session with no final answer after this long is ended
export const AFTER_SPEECH_MS = 6000;    // ... or this long after the speaker stopped

export function rushVoiceSupport() {
  if (N && typeof N.rushStart === 'function') {
    try { return N.rushAvailable() ? 'native' : null; } catch { return null; }
  }
  return SR ? 'web' : null;
}

/**
 * Session bookkeeping shared by both engines (exported for tests).
 * deliver(sid, e): pass an engine event; returns true if it was forwarded to the game.
 */
export function createSessionGate(onEvent, { now = () => Date.now(), setT = setTimeout, clearT = clearTimeout, onTimeout = () => {} } = {}) {
  let sid = 0;
  let open = 0;
  let timer = null;
  let t0 = 0, tEnd = 0;
  const arm = (ms) => {
    clearT(timer);
    const mine = open;
    timer = setT(() => {
      if (open !== mine || !mine) return;
      open = 0;
      onTimeout();
      onEvent({ type: 'error', kind: 'technical', code: 'timeout', session: mine });
    }, ms);
  };
  return {
    begin() { sid += 1; open = sid; t0 = now(); tEnd = 0; arm(WATCHDOG_MS); return sid; },
    end() { open = 0; clearT(timer); },
    get open() { return open; },
    deliver(from, e) {
      if (!e || !e.type) return false;
      if (e.type === 'permission') { onEvent(e); return true; } // not tied to a session
      if (!open || (from != null && from !== open)) return false; // stale or already finished
      if (e.type === 'endspeech') { tEnd = now(); arm(AFTER_SPEECH_MS); }
      // Speech check: a beep or tap was dropped and the take goes on listening, so it gets its full time again
      if (e.type === 'ignored') { tEnd = 0; arm(WATCHDOG_MS); }
      if (e.type === 'result' || e.type === 'error') {
        const s = open;
        open = 0; clearT(timer);
        if (e.type === 'result') onEvent({ ...e, session: s, latencyMs: now() - (tEnd || t0) });
        else onEvent({ ...e, session: s });
        return true;
      }
      onEvent({ ...e, session: open });
      return true;
    },
  };
}

export function createRushVoice(onEvent) {
  const kind = rushVoiceSupport();
  if (kind === 'native') {
    const stopNative = () => { try { N.rushStop(); } catch {} };
    const gate = createSessionGate(onEvent, { onTimeout: stopNative });
    const withSid = typeof N.rushStartSession === 'function' || typeof N.rushStartSession2 === 'function'; // newer app: events carry their session
    const withOpts = typeof N.rushStartSession2 === 'function'; // newest app: Sada speech engine + candidate words
    const optsBySid = new Map(); // session -> the screen's opts (Judge v4 needs its judgeTargets)
    const handler = (e) => {
      if (!e || !e.type) return;
      const ev = e.type === 'error' ? { type: 'error', kind: classifyNativeError(e.code), code: e.code, ...(e.recId ? { recId: e.recId } : {}) } : e;
      const from = withSid && e.sid != null ? e.sid : null;
      if (ev.type === 'result' && from != null && gate.open === from && Array.isArray(ev.ac) && ev.ac.length
          && typeof optsBySid.get(from)?.judgeTargets === 'function' && accUsable()) {
        // Judge v4: the result waits for the phoneme model (only when Judge v3.1 was not sure; at most 4 s)
        withPhonemes(ev, optsBySid.get(from)).then((x) => gate.deliver(from, x), () => gate.deliver(from, ev));
        return;
      }
      gate.deliver(from, ev);
    };
    window.__sadaRush = handler;
    const remember = (s, opts) => {
      optsBySid.set(s, opts || {});
      for (const k of optsBySid.keys()) if (k < s - 4) optsBySid.delete(k);
      if (opts && typeof opts.judgeTargets === 'function') accWarmUp();
    };
    return {
      kind,
      // opts.candidates: word groups the Sada engine scores from the audio ([['pull', 'bull'], ...])
      // opts.engine: 'auto' (Sada engine when installed, else the phone's recogniser) | 'android' | 'sada'
      // opts.keep: keep this recording on the phone (Speech check) and report its id
      start: (opts = {}) => {
        window.__sadaRush = handler; // the screen that listens last receives the events (Speech check vs the game)
        const s = gate.begin();
        remember(s, opts);
        try {
          if (withOpts) N.rushStartSession2(s, JSON.stringify(opts || {}));
          else if (withSid) N.rushStartSession(s);
          else N.rushStart();
        } catch { gate.deliver(s, { type: 'error', kind: 'busy', code: 'start' }); }
        return s; // the session id (Speech check keeps it with the attempt)
      },
      /** Speech check: judge a kept recording again with an engine ('sada' | 'android'). Its session id, false if this app can't. */
      replay: (recId, engine, opts = {}) => {
        if (typeof N.rushReplay !== 'function') return false;
        window.__sadaRush = handler;
        const s = gate.begin();
        remember(s, opts);
        try { N.rushReplay(s, String(recId), engine, JSON.stringify(opts || {})); } catch { gate.deliver(s, { type: 'error', kind: 'busy', code: 'start' }); }
        return s;
      },
      stop: () => { gate.end(); stopNative(); },
      destroy: () => { gate.end(); stopNative(); if (window.__sadaRush === handler) window.__sadaRush = null; },
    };
  }
  if (kind === 'web') {
    let rec = null;
    const abort = () => { const r = rec; rec = null; try { r?.abort(); } catch {} };
    const gate = createSessionGate(onEvent, { onTimeout: abort });
    const start = () => {
      abort(); // never two sessions at once
      const s = gate.begin();
      const me = new SR();
      rec = me;
      me.lang = 'en-US'; me.continuous = false; me.interimResults = true; me.maxAlternatives = 5;
      const send = (e) => gate.deliver(s, e);
      me.onstart = () => send({ type: 'ready' });
      me.onspeechstart = () => send({ type: 'speech' });
      me.onspeechend = () => send({ type: 'endspeech' });
      me.onresult = (e) => {
        const r = e.results[e.results.length - 1];
        if (!r) return;
        if (!r.isFinal) { send({ type: 'partial', text: r[0]?.transcript || '' }); return; }
        const alts = [], conf = [];
        for (let i = 0; i < r.length; i++) { alts.push(r[i].transcript); conf.push(r[i].confidence); }
        send({ type: 'result', alts, conf });
      };
      me.onerror = (e) => send({ type: 'error', kind: classifyWebError(e.error), code: e.error });
      me.onend = () => send({ type: 'error', kind: 'neutral', code: 'end' }); // ended without a result (ignored if one came)
      try { me.start(); } catch { send({ type: 'error', kind: 'busy', code: 'start' }); }
    };
    const stop = () => { gate.end(); abort(); };
    return { kind, start, stop, destroy: stop };
  }
  return { kind: null, start() {}, stop() {}, destroy() {} };
}
