// Speech check: measures recognition on THIS phone with real speech. You say a fixed list of words (some twins on
// purpose, to check that mistakes are caught).
//
// With the offline speech engine installed, each card is heard ONCE and judged three ways on the same recording:
//   Before  the phone's recogniser + the judge as it was before the recognition update
//   Phone   the phone's recogniser + the current judge
//   Sada    the offline speech engine + acoustic referee + the current judge
// (the phone's recogniser gets the stored recording through Android 13's audio-source option; if the phone refuses,
// it gets a second, live take instead and the results say so).
// Recordings stay in the app's private storage so they can be judged again after an update. Nothing is uploaded.
// For the real-speech benchmark every attempt is labelled before the microphone opens (run, attempt, what to say, take);
// the app keeps that label with the recording, and each judgement is added to the same recording (see speechCheck.js).
// After a card you can say what you actually said (optional, never blocks the run, can be changed on the results
// screen). That answer is stored with the recording for the benchmark only; no verdict or score ever reads it.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import { CHECK_ITEMS, judgeAttempt, metrics, median, attemptLabel, judgementRecord, truthLabelable, truthRecord } from '../lib/speechCheck.js';
import { listenCandidates } from '../lib/pronounce.js';
import { packStatus } from '../lib/speechPack.js';
import SpeechPackPanel from '../components/SpeechPackPanel.jsx';
import CrashReportCard, { crashStep } from '../components/CrashReportCard.jsx';

const KEY = 'sada-speech-check-v2';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (runs) => { try { localStorage.setItem(KEY, JSON.stringify(runs.slice(-8))); } catch {} };
const LABEL = { perfect: 'Perfect', close: 'Close', wrong: 'Wrong', unclear: 'Not sure' };
const candidatesOf = (it) => listenCandidates([{ id: 1, word: it.target }], it.rival ? [{ word: it.rival, of: 1 }] : []);
const N = typeof window !== 'undefined' ? window.SadaNative : null;

/** Stores what the learner actually said with that attempt's recording. -> the record, or null if not usable. */
function storeTruth(attempt, status, text) {
  const rec = truthRecord(attempt, status, text);
  if (!rec) return null;
  let stored = false;
  try { stored = !!N?.rushTruthRecording?.(String(attempt.recId), JSON.stringify(rec)); } catch {}
  return { ...rec, stored };
}

function TruthPicker({ attempt, onAnswer }) {
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const t = attempt.truth;
  const now = !t ? null : t.status === 'unknown' ? 'not sure' : `“${t.said}”`;
  return (
    <div className="scheck-truth">
      <p>{now ? <>You said {now}{t.stored === false ? ' (not saved with the recording)' : ''}</> : 'What did you actually say? (optional)'}</p>
      <div className="scheck-truth-btns">
        <button className={`chip${t?.status === 'as-asked' ? ' on' : ''}`} onClick={() => { setTyping(false); onAnswer('as-asked'); }}>I said “{attempt.say}”</button>
        <button className={`chip${t?.status === 'other' || typing ? ' on' : ''}`} onClick={() => { setText(t?.status === 'other' ? t.said : ''); setTyping(true); }}>Something else</button>
        <button className={`chip${t?.status === 'unknown' ? ' on' : ''}`} onClick={() => { setTyping(false); onAnswer('unknown'); }}>Not sure</button>
      </div>
      {typing && (
        <form className="scheck-truth-other" onSubmit={(e) => { e.preventDefault(); if (onAnswer('other', text)) setTyping(false); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={80} placeholder="What you said" aria-label="What you actually said" autoFocus />
          <button className="btn ghost" type="submit" disabled={!text.trim()}>Save</button>
        </form>
      )}
    </div>
  );
}

export default function SpeechCheck({ onClose }) {
  const support = rushVoiceSupport();
  const [phase, setPhase] = useState('intro'); // intro | run | done
  const [mic, setMicState] = useState('phone');
  const micRef = useRef('phone');
  const setMic = (m) => { micRef.current = m; setMicState(m); };
  const [i, setI] = useState(0);
  const [state, setState] = useState('idle'); // idle | listening | hearing | thinking | comparing
  const [prompt, setPrompt] = useState('');
  const [last, setLast] = useState(null);
  const [ask, setAsk] = useState(null); // the last labellable attempt of this run (what did you actually say?)
  const [runs, setRuns] = useState(load);
  const [copied, setCopied] = useState(false);
  const [pack, setPack] = useState(() => packStatus());
  const voice = useRef(null);
  const idx = useRef(0);
  const tries = useRef(0);
  const live = useRef(false);
  const rows = useRef([]);
  const step = useRef('main');       // main (first listen) | compare (phone recogniser on the same audio) | second (live 2nd take)
  const useSada = useRef(false);
  const canReplay = useRef(true);
  const runId = useRef(null);
  const seq = useRef(0);
  const cur = useRef(null);   // the attempt being heard: { label, engine, sessionId, recId?, done }
  const cause = useRef(null); // why the next take of this card is a retry

  const item = CHECK_ITEMS[i];

  const row = () => {
    const it = CHECK_ITEMS[idx.current];
    let r = rows.current.find((x) => x.n === it.n);
    if (!r) { r = { n: it.n, target: it.target, say: it.say, rival: it.rival || null, said: it.said, mode: it.mode, cat: it.cat }; rows.current = [...rows.current, r]; }
    return r;
  };

  // a judgement goes into the results and, when there is a recording, into that recording's own metadata
  const keepAttempt = (r, rec) => {
    r.attempts = [...(r.attempts || []), rec];
    if (rec.recId) { try { N?.rushLabelRecording?.(String(rec.recId), JSON.stringify(rec)); } catch {} }
  };
  const newLabel = (it, take) => {
    seq.current += 1;
    const r = row();
    const earlier = (r.attempts || []).filter((a) => a.engine !== 'phone-replay' && a.kind !== 'recheck' && a.take !== 'second').length;
    const t = take || (earlier === 0 ? 'first' : 'retry');
    return attemptLabel(it, { runId: runId.current, attemptId: `${runId.current}-a${seq.current}`, take: t, tryIndex: t === 'second' ? 0 : earlier,
      retryCause: t === 'retry' ? (cause.current || 'unknown') : null, condition: micRef.current });
  };
  // the attempt being heard ended without an answer (Again, Skip, Stop): it is kept as cancelled, never re-used
  const cancelPending = (why) => {
    const c = cur.current;
    if (!c || c.done) return;
    c.done = true;
    const it = CHECK_ITEMS.find((x) => x.n === c.label?.item);
    const r = it && rows.current.find((x) => x.n === it.n);
    if (r) { r.attempts = [...(r.attempts || []), { ...judgementRecord(it, c.label, { recId: c.recId }, { engine: c.engine, sessionId: c.sessionId }), reason: `cancelled-${why}` }]; rows.current = [...rows.current]; }
  };

  const next = () => {
    tries.current = 0; step.current = 'main';
    if (idx.current + 1 >= CHECK_ITEMS.length) { finish(); return; }
    idx.current += 1; setI(idx.current);
    setTimeout(listen, 700);
  };

  const listen = () => {
    if (!live.current) return;
    const it = CHECK_ITEMS[idx.current];
    if (step.current === 'second') {
      setPrompt('Once more, for the phone’s recogniser'); setState('listening');
      const label = newLabel(it, 'second');
      cur.current = { label, engine: 'android', sessionId: voice.current?.start({ engine: 'android' }) ?? null };
      return;
    }
    setPrompt(''); setState('listening');
    const label = newLabel(it);
    cause.current = null;
    const sada = useSada.current;
    cur.current = { label, engine: sada ? 'sada' : 'android', sessionId: null };
    cur.current.sessionId = voice.current?.start(sada ? { engine: 'sada', keep: true, candidates: candidatesOf(it), label } : { engine: 'android' }) ?? null;
  };

  const recordAndroid = (r, e, same) => {
    const a = { alts: e.alts || [], conf: e.conf || [], latencyMs: e.latencyMs ?? null, same };
    const it = CHECK_ITEMS[idx.current];
    const j = judgeAttempt(it, a);
    r.androidRaw = a; r.android = j.now; r.before = j.before;
    const c = cur.current;
    if (c && !c.done) { c.done = true; keepAttempt(r, judgementRecord(it, c.label, { ...a, recId: same ? c.recId : null }, { engine: same ? 'phone-replay' : 'android', sessionId: c.sessionId })); }
  };

  const onVoice = (e) => {
    if (!live.current) return;
    const it = CHECK_ITEMS[idx.current];
    // a result or error from any session but the attempt's own is never attached to it (the gate drops those already)
    const c = cur.current;
    const mine = !!c && (c.sessionId == null || e.session == null || e.session === c.sessionId);
    if (e.type === 'speech') setState('hearing');
    else if (e.type === 'endspeech') setState('thinking');
    else if (e.type === 'result') {
      const r = row();
      if (e.engine === 'sada') {
        const a = { alts: e.alts || [], ac: e.ac, snr: e.snr, mic: e.mic, asrMs: e.asrMs, refereeMs: e.refereeMs, latencyMs: e.latencyMs ?? null, recId: e.recId || null, engineMode: e.engineMode ?? null };
        r.sadaRaw = a; r.sada = judgeAttempt(it, a).now;
        if (mine && !c.done) {
          c.done = true;
          const rec = judgementRecord(it, c.label, a, { engine: 'sada', sessionId: e.session ?? c.sessionId });
          keepAttempt(r, rec);
          if (truthLabelable(rec)) setAsk(rec);
        }
        rows.current = [...rows.current];
        setLast({ heard: a.alts[0] || '', verdict: r.sada, engine: 'Sada' });
        // the phone's recogniser on exactly the same recording
        if (a.recId && canReplay.current && voice.current?.replay) {
          step.current = 'compare'; setState('comparing');
          const rs = voice.current.replay(a.recId, 'android');
          if (rs) { cur.current = { label: c?.label ?? null, engine: 'phone-replay', sessionId: typeof rs === 'number' ? rs : null, recId: a.recId }; return; }
        }
        step.current = 'second'; tries.current = 0; setTimeout(listen, 500); return;
      }
      // The phone's recogniser given the stored recording answered with nothing at all (seen on Android 13 with Google's
      // recogniser): it does not really accept stored audio. Its result would say nothing about the recogniser, so it gets a
      // live second take instead, from now on.
      if (step.current === 'compare' && !(e.alts || []).some((x) => String(x).trim())) {
        if (mine && !c.done) { c.done = true; keepAttempt(row(), judgementRecord(it, c.label, { alts: [], recId: c.recId }, { engine: 'phone-replay', sessionId: c.sessionId })); }
        canReplay.current = false; step.current = 'second'; tries.current = 0; setTimeout(listen, 400); return;
      }
      recordAndroid(r, e, step.current === 'compare');
      rows.current = [...rows.current];
      setLast({ heard: e.alts?.[0] || '', verdict: r.android, before: r.before, engine: 'Phone' });
      setState('idle'); next();
    } else if (e.type === 'error') {
      tries.current += 1;
      const r = row();
      if (mine && !c.done) {
        c.done = true;
        const recId = c.engine === 'phone-replay' ? c.recId : (e.recId || null);
        keepAttempt(r, { ...judgementRecord(it, c.label, { recId }, { engine: c.engine, sessionId: c.sessionId }), reason: `error-${e.kind}${e.code != null ? `-${e.code}` : ''}` });
      }
      cause.current = e.kind === 'neutral' ? 'nothing-heard' : e.kind === 'busy' ? 'busy' : `error-${e.kind}`;
      if (step.current === 'compare') {
        // this phone's recogniser does not take stored audio: from now on it gets a second, live take
        if (String(e.code) === '14' || e.kind === 'technical') canReplay.current = false;
        if (e.kind === 'neutral' && tries.current < 2) { r.android = 'unclear'; r.before = 'unclear'; r.androidRaw = { alts: [], same: true, nothing: true }; setState('idle'); next(); return; }
        step.current = 'second'; tries.current = 0; setTimeout(listen, 400); return;
      }
      if (e.kind === 'neutral' && tries.current < 3) { setLast({ note: 'Nothing heard. Say it again.' }); setTimeout(listen, 400); return; }
      if (e.kind === 'busy' && tries.current < 4) { setTimeout(listen, 500); return; }
      const which = step.current === 'main' && useSada.current ? 'sada' : 'android';
      r.failures = { ...(r.failures || {}), [which]: `${e.kind}${e.code != null ? ` (${e.code})` : ''}` };
      rows.current = [...rows.current];
      setLast({ note: e.kind === 'permission' ? 'Microphone not allowed.' : `No answer from the ${which === 'sada' ? 'offline engine' : 'phone’s recogniser'} (${e.kind}).` });
      setState('idle');
      if (e.kind === 'permission' || e.kind === 'unavailable') { finish(); return; }
      if (which === 'sada') { step.current = 'second'; tries.current = 0; setTimeout(listen, 400); return; }
      next();
    } else if (e.type === 'permission' && e.granted) listen();
  };

  useEffect(() => {
    crashStep('speech check: mounted');
    requestAnimationFrame(() => requestAnimationFrame(() => crashStep('speech check: painted')));
    voice.current = createRushVoice((e) => onVoice(e));
    return () => { live.current = false; voice.current?.destroy(); };
  }, []); // eslint-disable-line

  const begin = () => {
    const p = packStatus(); setPack(p);
    useSada.current = p.state === 'ready';
    canReplay.current = true;
    runId.current = `run${Date.now()}`; seq.current = 0; cur.current = null; cause.current = null; setAsk(null);
    rows.current = []; idx.current = 0; setI(0); tries.current = 0; step.current = 'main'; setLast(null);
    live.current = true; setPhase('run'); setTimeout(listen, 500);
  };
  const finish = () => {
    live.current = false; voice.current?.stop(); setState('idle');
    const p = packStatus();
    cancelPending('stopped');
    const run = { v: 2, runId: runId.current, at: new Date().toISOString(), mic: micRef.current, kind: support, ua: navigator.userAgent,
      engine: useSada.current ? { model: p.model, loadMs: p.loadMs } : null, rows: rows.current };
    const all = [...load(), run];
    save(all); setRuns(all); setPhase('done');
  };
  const skip = () => { voice.current?.stop(); cancelPending('skipped'); row().skipped = true; next(); };
  const redo = () => { voice.current?.stop(); cancelPending('again'); cause.current = 'user-again'; tries.current = 0; step.current = 'main'; setTimeout(listen, 300); };

  // judge the kept recordings of the latest run again with the current engine (after an update)
  const [rechecking, setRechecking] = useState(false);
  const recheck = () => {
    const run = runs[runs.length - 1];
    const todo = (run?.rows || []).filter((r) => r.sadaRaw?.recId);
    if (!todo.length || !voice.current?.replay) return;
    setRechecking(true);
    let k = 0;
    const out = run.rows.map((r) => ({ ...r }));
    const sids = [];
    // a recheck judgement belongs to the attempt that made the recording (found by its recording id, never guessed)
    const origin = (o) => {
      const a = (o.attempts || []).find((x) => x.engine === 'sada' && x.kind === 'live' && x.recId && x.recId === o.sadaRaw?.recId);
      return a ? { attemptId: a.attemptId, runId: a.runId, take: a.take } : null;
    };
    const go = () => {
      if (k >= todo.length) {
        const all = [...load(), { ...run, at: new Date().toISOString(), recheckOf: run.at, rows: out }];
        save(all); setRuns(all); setRechecking(false); voice.current = createRushVoice((e) => onVoice(e)); return;
      }
      const r = todo[k];
      const it = CHECK_ITEMS.find((x) => x.n === r.n) || r;
      sids[k] = voice.current.replay(r.sadaRaw.recId, 'sada', { candidates: candidatesOf(it) });
    };
    voice.current = createRushVoice((e) => {
      if (e.type !== 'result' && e.type !== 'error') return;
      const r = todo[k]; const o = out.find((x) => x.n === r.n);
      const it = CHECK_ITEMS.find((x) => x.n === r.n) || r;
      const recId = o.sadaRaw.recId;
      if (e.type === 'result') {
        o.sadaRaw = { ...o.sadaRaw, alts: e.alts || [], ac: e.ac, snr: e.snr, asrMs: e.asrMs, refereeMs: e.refereeMs, engineMode: e.engineMode ?? null }; o.sada = judgeAttempt(it, o.sadaRaw).now;
        keepAttempt(o, judgementRecord(it, origin(o), o.sadaRaw, { engine: 'sada', kind: 'recheck', sessionId: e.session ?? sids[k] ?? null }));
      } else keepAttempt(o, { ...judgementRecord(it, origin(o), { recId }, { engine: 'sada', kind: 'recheck', sessionId: e.session ?? sids[k] ?? null }), reason: `error-${e.kind}` });
      k += 1; setTimeout(go, 50);
    });
    go();
  };

  const copy = async () => {
    const text = JSON.stringify({ app: 'Sada speech check v2', runs }, null, 1);
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); setCopied(true); } catch {} ta.remove();
    }
  };
  const deleteRecordings = () => { try { N?.rushDeleteRecordings?.(); } catch {} };
  const [saved, setSaved] = useState('');
  const canExport = !!(N && typeof N.rushExportRecordings === 'function');
  const exportRecordings = () => {
    try { setSaved(String(N.rushExportRecordings(JSON.stringify({ app: 'Sada speech check v2', runs })))); }
    catch (e) { setSaved(`error: ${e?.message || e}`); }
  };

  if (phase === 'intro') {
    return (
      <div className="rush rush-intro scheck" role="dialog" aria-label="Speech check">
        <button className="rush-x" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        <h1 className="rush-title">Speech check</h1>
        <p className="rush-sub">How well does this phone understand you? {CHECK_ITEMS.length} words, about 4 minutes.</p>
        <ul className="rush-how">
          <li>Say each word at your <b>normal volume</b>, once, when the dot turns green.</li>
          <li>Some cards ask you to say the <b>other</b> word on purpose. That checks that mistakes are caught too.</li>
          <li>Do it twice: once with the earbuds <b>disconnected</b>, once with your <b>earbuds connected</b>. Pick which one now.</li>
        </ul>
        <div className="scheck-mic" role="radiogroup" aria-label="Microphone">
          {[['phone', 'No earbuds'], ['earbuds', 'Earbuds connected']].map(([k, l]) => (
            <button key={k} role="radio" aria-checked={mic === k} className={`chip${mic === k ? ' on' : ''}`} onClick={() => setMic(k)}>{l}</button>
          ))}
        </div>
        <CrashReportCard />
        <SpeechPackPanel compact />
        {support ? <button className="btn primary big rush-go" onClick={begin}>Start</button>
          : <p className="error">Speech recognition isn’t available here.</p>}
        {runs.length > 0 && <button className="btn ghost" onClick={() => setPhase('done')}>See earlier results ({runs.length})</button>}
        <p className="fine">Recordings and results stay on this phone. Nothing is sent anywhere unless you copy the results.</p>
      </div>
    );
  }

  if (phase === 'run') {
    const twin = item.say !== item.target;
    return (
      <div className="rush rush-intro scheck" role="dialog" aria-label="Speech check">
        <button className="rush-x" onClick={finish} aria-label="Stop"><Icon name="close" /></button>
        <p className="scheck-n">{i + 1} / {CHECK_ITEMS.length} · {mic === 'phone' ? 'no earbuds' : 'earbuds connected'}{useSada.current ? ' · offline engine' : ''}</p>
        {twin && <p className="scheck-hint">The word on screen is <b>{item.target}</b>. Say <b>{item.say}</b> on purpose.</p>}
        <p className="scheck-word">{item.say}</p>
        {prompt && <p className="scheck-hint">{prompt}</p>}
        <p className={`scheck-state ${state}`}><i aria-hidden="true" /> {{ idle: 'Wait…', listening: 'Say it now', hearing: 'Listening…', thinking: 'Checking…', comparing: 'Comparing engines…' }[state]}</p>
        {last && (last.note ? <p className="scheck-last">{last.note}</p> : (
          <p className="scheck-last">{last.engine}: “{last.heard}” → <b>{LABEL[last.verdict]}</b>{last.before ? <span> (before: {LABEL[last.before]})</span> : null}</p>
        ))}
        {ask && <TruthPicker key={ask.attemptId} attempt={ask} onAnswer={(st, text) => {
          const rec = storeTruth(ask, st, text);
          if (!rec) return false;
          // the attempt object in this run's rows gets the answer (saved with the run when it ends)
          for (const r of rows.current) for (const x of r.attempts || []) if (x.attemptId === ask.attemptId) x.truth = rec;
          setAsk({ ...ask, truth: rec });
          return true;
        }} />}
        <div className="scheck-btns">
          <button className="btn ghost" onClick={redo}>Again</button>
          <button className="btn ghost" onClick={skip}>Skip</button>
        </div>
      </div>
    );
  }

  const latest = runs[runs.length - 1];
  const toLabel = (latest?.rows || []).flatMap((r) => (r.attempts || []).filter(truthLabelable).map((a) => ({ a, r })));
  const answer = (a, st, text) => {
    const rec = storeTruth(a, st, text);
    if (!rec) return false;
    // the same attempt can appear in a later "judged again" run: every copy gets the answer
    const all = runs.map((run) => ({ ...run, rows: (run.rows || []).map((r) => ({ ...r, attempts: (r.attempts || []).map((x) => (x.attemptId === a.attemptId && x.recId === a.recId ? { ...x, truth: rec } : x)) })) }));
    save(all); setRuns(all);
    return true;
  };
  return (
    <div className="rush rush-intro scheck" role="dialog" aria-label="Speech check results">
      <button className="rush-x" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
      <h1 className="rush-title">Results</h1>
      {latest ? <RunSummary run={latest} /> : <p className="rush-sub">No results yet.</p>}
      {runs.length > 1 && <p className="fine">{runs.length} runs saved on this phone ({runs.map((r) => (r.recheckOf ? 'recheck' : r.mic === 'phone' ? 'no earbuds' : 'earbuds')).join(', ')}).</p>}
      <div className="scheck-btns">
        <button className="btn primary" onClick={copy}>{copied ? 'Copied' : 'Copy all results'}</button>
        <button className="btn ghost" onClick={() => setPhase('intro')}>New check</button>
        {latest?.rows?.some((r) => r.sadaRaw?.recId) && <button className="btn ghost" disabled={rechecking} onClick={recheck}>{rechecking ? 'Judging again…' : 'Judge recordings again'}</button>}
        {canExport && <button className="btn ghost" onClick={exportRecordings}>Save recordings to Downloads</button>}
        <button className="btn ghost" onClick={deleteRecordings}>Delete recordings</button>
      </div>
      {saved && <p className="fine">{saved.startsWith('error') ? `Could not save: ${saved.slice(7)}` : `Saved: ${saved}. Upload this zip to the chat with Claude for a real-speech benchmark.`}</p>}
      <p className="fine">Paste the copied results into the chat with Claude so the engine can be tuned with your real speech.</p>
      {toLabel.length > 0 && (
        <details className="scheck-truth-list">
          <summary>What did you actually say? ({toLabel.filter(({ a }) => a.truth).length} of {toLabel.length} answered)</summary>
          <p className="fine">Optional. Only for the benchmark: it never changes a result or a score. “Not sure” is kept as unknown.</p>
          {toLabel.map(({ a, r }) => (
            <div key={a.attemptId} className="scheck-truth-row">
              <p className="scheck-last">#{r.n} {a.say}{a.take === 'retry' ? ' (again)' : ''} · heard “{a.transcript}” → {LABEL[a.verdict] || 'no result'}</p>
              <TruthPicker attempt={a} onAnswer={(st, text) => answer(a, st, text)} />
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function RunSummary({ run }) {
  const rows = (run.rows || []).filter((r) => !r.skipped);
  const cols = [['before', 'Before'], ['android', 'Phone'], ['sada', 'Sada']].filter(([k]) => rows.some((r) => r[k]));
  const m = Object.fromEntries(cols.map(([k]) => [k, metrics(rows, k)]));
  const fails = (k) => rows.filter((r) => r.failures?.[k === 'before' ? 'android' : k]).length;
  const line = (label, key) => <tr key={key}><td>{label}</td>{cols.map(([k]) => <td key={k}>{m[k][key] ?? '–'}%</td>)}</tr>;
  const latA = median(rows.map((r) => r.androidRaw?.same === false ? r.androidRaw.latencyMs : null));
  const latS = median(rows.map((r) => r.sadaRaw?.latencyMs));
  const asr = median(rows.map((r) => r.sadaRaw?.asrMs)), ref = median(rows.map((r) => r.sadaRaw?.refereeMs));
  const sameAudio = rows.filter((r) => r.androidRaw?.same).length;
  return (
    <>
      <p className="rush-sub">{run.recheckOf ? 'Recordings judged again · ' : ''}{run.mic === 'phone' ? 'No earbuds' : 'Earbuds connected'} · {rows.length} cards
        {cols.some(([k]) => k === 'sada') ? ` · phone recogniser on the same recording for ${sameAudio}` : ''}</p>
      <table className="scheck-table">
        <thead><tr><th />{cols.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
        <tbody>
          {line('Said right → scored', 'correctRecognition')}
          {line('Said right → Wrong', 'falseRejection')}
          {line('Said right → not sure', 'notJudged')}
          {line('Said the other word → scored', 'falseAcceptance')}
          {line('Said the other word → Wrong', 'errorDetection')}
          {line('Twins: right decision', 'minimalPairs')}
          {line('Short words: right decision', 'shortWords')}
          <tr><td>No answer (technical)</td>{cols.map(([k]) => <td key={k}>{fails(k)}</td>)}</tr>
        </tbody>
      </table>
      {(latS != null || latA != null) && (
        <p className="fine">Waiting time after you stop speaking (median): {latA != null ? `phone ${(latA / 1000).toFixed(1)} s` : ''}{latA != null && latS != null ? ' · ' : ''}
          {latS != null ? `Sada ${(latS / 1000).toFixed(1)} s (model ${asr ?? "–"} ms, audio scores ${ref ?? "–"} ms)` : ''}{run.engine?.loadMs ? ` · engine loaded in ${(run.engine.loadMs / 1000).toFixed(1)} s` : ''}</p>
      )}
    </>
  );
}
