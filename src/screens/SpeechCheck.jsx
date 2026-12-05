// Speech check: measures recognition on THIS phone with real speech. You say a fixed list of words (some twins on
// purpose, to check mistakes are caught). For each one the phone's raw recogniser output is kept and judged twice:
// by the current judge and by the judge as it was before the recognition update. Nothing leaves the phone unless
// you copy the results.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import { CHECK_ITEMS, judgeBoth, metrics } from '../lib/speechCheck.js';

const KEY = 'sada-speech-check-v1';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (runs) => { try { localStorage.setItem(KEY, JSON.stringify(runs.slice(-6))); } catch {} };
const LABEL = { perfect: 'Perfect', close: 'Close', wrong: 'Wrong', unclear: 'Not sure' };

export default function SpeechCheck({ onClose }) {
  const support = rushVoiceSupport();
  const [phase, setPhase] = useState('intro'); // intro | run | done
  const [mic, setMicState] = useState('phone');
  const micRef = useRef('phone');
  const setMic = (m) => { micRef.current = m; setMicState(m); };
  const [i, setI] = useState(0);
  const [state, setState] = useState('idle'); // idle | listening | hearing | thinking
  const [last, setLast] = useState(null);
  const [rows, setRows] = useState([]);
  const [runs, setRuns] = useState(load);
  const [copied, setCopied] = useState(false);
  const voice = useRef(null);
  const idx = useRef(0);
  const tries = useRef(0);
  const live = useRef(false);
  const rowsRef = useRef([]);

  const item = CHECK_ITEMS[i];

  const record = (row) => {
    rowsRef.current = [...rowsRef.current, row];
    setRows(rowsRef.current);
  };
  const next = () => {
    tries.current = 0;
    if (idx.current + 1 >= CHECK_ITEMS.length) { finish(); return; }
    idx.current += 1; setI(idx.current);
    setTimeout(listen, 700);
  };
  const listen = () => { if (!live.current) return; setState('listening'); voice.current?.start(); };

  const onVoice = (e) => {
    if (!live.current) return;
    const it = CHECK_ITEMS[idx.current];
    if (e.type === 'speech') setState('hearing');
    else if (e.type === 'endspeech') setState('thinking');
    else if (e.type === 'result') {
      const j = judgeBoth({ ...it, alts: e.alts || [], conf: e.conf || [] });
      const row = { n: it.n, target: it.target, say: it.say, rival: it.rival || null, said: it.said, mode: it.mode, cat: it.cat,
        alts: e.alts || [], conf: e.conf || [], latencyMs: e.latencyMs ?? null, now: j.now, before: j.before };
      record(row); setLast(row); setState('idle');
      next();
    } else if (e.type === 'error') {
      tries.current += 1;
      if (e.kind === 'neutral' && tries.current < 3) { setLast({ note: 'Nothing heard. Say it again.' }); setTimeout(listen, 400); return; }
      if (e.kind === 'busy' && tries.current < 4) { setTimeout(listen, 500); return; }
      record({ n: it.n, target: it.target, say: it.say, said: it.said, mode: it.mode, cat: it.cat, failure: e.kind, code: String(e.code) });
      setLast({ note: e.kind === 'permission' ? 'Microphone not allowed.' : `No answer from the speech service (${e.kind}).` });
      setState('idle');
      if (e.kind === 'permission' || e.kind === 'unavailable') { finish(); return; }
      next();
    } else if (e.type === 'permission' && e.granted) listen();
  };

  useEffect(() => {
    voice.current = createRushVoice((e) => onVoice(e));
    return () => { live.current = false; voice.current?.destroy(); };
  }, []); // eslint-disable-line

  const begin = () => {
    rowsRef.current = []; setRows([]); idx.current = 0; setI(0); tries.current = 0; setLast(null);
    live.current = true; setPhase('run'); setTimeout(listen, 500);
  };
  const finish = () => {
    live.current = false; voice.current?.stop(); setState('idle');
    const run = { at: new Date().toISOString(), mic: micRef.current, kind: support, ua: navigator.userAgent, rows: rowsRef.current };
    const all = [...load(), run];
    save(all); setRuns(all); setPhase('done');
  };
  const skip = () => { voice.current?.stop(); record({ n: item.n, target: item.target, say: item.say, said: item.said, mode: item.mode, cat: item.cat, skipped: true }); next(); };
  const redo = () => { voice.current?.stop(); tries.current = 0; setTimeout(listen, 300); };

  const copy = async () => {
    const text = JSON.stringify({ app: 'Sada speech check v1', runs }, null, 1);
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); setCopied(true); } catch {} ta.remove();
    }
  };

  if (phase === 'intro') {
    return (
      <div className="rush rush-intro scheck" role="dialog" aria-label="Speech check">
        <button className="rush-x" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        <h1 className="rush-title">Speech check</h1>
        <p className="rush-sub">How well does this phone understand you? {CHECK_ITEMS.length} words, about 3 minutes.</p>
        <ul className="rush-how">
          <li>Say each word at your <b>normal volume</b>, once, when the dot turns green.</li>
          <li>Some cards ask you to say the <b>other</b> word on purpose. That checks that mistakes are caught too.</li>
          <li>Do it twice: once with the <b>phone’s microphone</b>, once with your <b>earbuds</b>. Pick which one now.</li>
        </ul>
        <div className="scheck-mic" role="radiogroup" aria-label="Microphone">
          {[['phone', 'Phone microphone'], ['earbuds', 'Earbuds']].map(([k, l]) => (
            <button key={k} role="radio" aria-checked={mic === k} className={`chip${mic === k ? ' on' : ''}`} onClick={() => setMic(k)}>{l}</button>
          ))}
        </div>
        {support ? <button className="btn primary big rush-go" onClick={begin}>Start</button>
          : <p className="error">Speech recognition isn’t available here.</p>}
        {runs.length > 0 && <button className="btn ghost" onClick={() => setPhase('done')}>See earlier results ({runs.length})</button>}
        <p className="fine">The results stay on this phone. Nothing is sent anywhere unless you copy them.</p>
      </div>
    );
  }

  if (phase === 'run') {
    const twin = item.say !== item.target;
    return (
      <div className="rush rush-intro scheck" role="dialog" aria-label="Speech check">
        <button className="rush-x" onClick={finish} aria-label="Stop"><Icon name="close" /></button>
        <p className="scheck-n">{i + 1} / {CHECK_ITEMS.length} · {mic === 'phone' ? 'phone mic' : 'earbuds'}</p>
        {twin && <p className="scheck-hint">The word on screen is <b>{item.target}</b>. Say <b>{item.say}</b> on purpose.</p>}
        <p className="scheck-word">{item.say}</p>
        <p className={`scheck-state ${state}`}><i aria-hidden="true" /> {{ idle: 'Wait…', listening: 'Say it now', hearing: 'Listening…', thinking: 'Checking…' }[state]}</p>
        {last && (last.note ? <p className="scheck-last">{last.note}</p> : (
          <p className="scheck-last">“{last.alts[0] || ''}” → <b>{LABEL[last.now]}</b> <span>(before: {LABEL[last.before]})</span></p>
        ))}
        <div className="scheck-btns">
          <button className="btn ghost" onClick={redo}>Again</button>
          <button className="btn ghost" onClick={skip}>Skip</button>
        </div>
      </div>
    );
  }

  const latest = runs[runs.length - 1];
  return (
    <div className="rush rush-intro scheck" role="dialog" aria-label="Speech check results">
      <button className="rush-x" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
      <h1 className="rush-title">Results</h1>
      {latest ? <RunSummary run={latest} /> : <p className="rush-sub">No results yet.</p>}
      {runs.length > 1 && <p className="fine">{runs.length} runs saved on this phone ({runs.map((r) => r.mic).join(', ')}).</p>}
      <div className="scheck-btns">
        <button className="btn primary" onClick={copy}>{copied ? 'Copied' : 'Copy all results'}</button>
        <button className="btn ghost" onClick={() => setPhase('intro')}>New check</button>
      </div>
      <p className="fine">Paste the copied results into the chat with Claude so the judge can be tuned with your real speech.</p>
    </div>
  );
}

function RunSummary({ run }) {
  const judged = run.rows.filter((r) => r.now);
  const fails = run.rows.filter((r) => r.failure).length;
  const lat = judged.map((r) => r.latencyMs).filter((x) => typeof x === 'number').sort((a, b) => a - b);
  const med = lat.length ? lat[Math.floor(lat.length / 2)] : null;
  const b = metrics(judged, 'before'), n = metrics(judged, 'now');
  const line = (label, k) => <tr key={k}><td>{label}</td><td>{b[k] ?? '–'}%</td><td>{n[k] ?? '–'}%</td></tr>;
  return (
    <>
      <p className="rush-sub">{run.mic === 'phone' ? 'Phone microphone' : 'Earbuds'} · {judged.length} judged · {fails} with no answer from the speech service{med != null ? ` · typical wait ${(med / 1000).toFixed(1)} s` : ''}</p>
      <table className="scheck-table">
        <thead><tr><th /><th>Before</th><th>Now</th></tr></thead>
        <tbody>
          {line('Said right → scored', 'correctRecognition')}
          {line('Said right → Wrong', 'falseRejection')}
          {line('Said right → not sure', 'notJudged')}
          {line('Said the other word → scored', 'falseAcceptance')}
          {line('Said the other word → Wrong', 'errorDetection')}
          {line('Twins: right decision', 'minimalPairs')}
          {line('Short words: right decision', 'shortWords')}
        </tbody>
      </table>
    </>
  );
}
