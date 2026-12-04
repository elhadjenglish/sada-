// Speech input for Speaking Rush. On the Android app: the phone's own recogniser through the native bridge.
// In a browser: the Web Speech API (Chrome). Both report the same events:
//   ready | speech | endspeech | level {v} | partial {text} | result {alts, conf} | error {kind} | permission {granted}
import { classifyNativeError, classifyWebError } from './rush.js';

const N = typeof window !== 'undefined' ? window.SadaNative : null;
const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export function rushVoiceSupport() {
  if (N && typeof N.rushStart === 'function') {
    try { return N.rushAvailable() ? 'native' : null; } catch { return null; }
  }
  return SR ? 'web' : null;
}

export function createRushVoice(onEvent) {
  const kind = rushVoiceSupport();
  if (kind === 'native') {
    window.__sadaRush = (e) => {
      if (!e || !e.type) return;
      if (e.type === 'error') onEvent({ type: 'error', kind: classifyNativeError(e.code), code: e.code });
      else onEvent(e);
    };
    return {
      kind,
      start: () => N.rushStart(),
      stop: () => N.rushStop(),
      destroy: () => { try { N.rushStop(); } catch {} window.__sadaRush = null; },
    };
  }
  if (kind === 'web') {
    let rec = null;
    const start = () => {
      const me = new SR();
      rec = me;
      let done = false;
      me.lang = 'en-US'; me.continuous = false; me.interimResults = true; me.maxAlternatives = 5;
      me.onstart = () => rec === me && onEvent({ type: 'ready' });
      me.onspeechstart = () => rec === me && onEvent({ type: 'speech' });
      me.onspeechend = () => rec === me && onEvent({ type: 'endspeech' });
      me.onresult = (e) => {
        if (rec !== me) return;
        const r = e.results[e.results.length - 1];
        if (!r) return;
        if (!r.isFinal) { onEvent({ type: 'partial', text: r[0]?.transcript || '' }); return; }
        done = true;
        const alts = [], conf = [];
        for (let i = 0; i < r.length; i++) { alts.push(r[i].transcript); conf.push(r[i].confidence); }
        onEvent({ type: 'result', alts, conf });
      };
      me.onerror = (e) => { if (rec !== me) return; done = true; onEvent({ type: 'error', kind: classifyWebError(e.error), code: e.error }); };
      me.onend = () => { if (rec === me && !done) onEvent({ type: 'error', kind: 'neutral', code: 'end' }); };
      try { me.start(); } catch { onEvent({ type: 'error', kind: 'busy', code: 'start' }); }
    };
    const stop = () => { const r = rec; rec = null; try { r?.abort(); } catch {} };
    return { kind, start, stop, destroy: stop };
  }
  return { kind: null, start() {}, stop() {}, destroy() {} };
}
