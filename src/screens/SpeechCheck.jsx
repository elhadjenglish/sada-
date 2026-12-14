// Speech check: measures recognition on THIS phone with real speech. You say a fixed list of words; some cards show a
// lesson word's twin or another word on purpose, to check that mistakes are caught. The big word on screen is always
// the word to say.
//
// The run itself is src/lib/speechCheckFlow.js (a plain state machine, tested with a fake microphone); this screen
// only draws its state and forwards taps. One card: the offline engine (Parakeet) hears ONE take, kept as one
// recording (only audio from after the take started; beeps and taps don't end it); then a short review names that
// recording ("Card 3 · Parakeet heard 'Pack.'") and asks what you actually said (optional, moves on by itself); then,
// only if chosen, ONE live take for the phone's recogniser (Sada's microphone is closed first; not recorded).
// Recordings stay in the app's private storage so they can be judged again after an update. Nothing is uploaded.
// Every attempt is labelled before the microphone opens; the app keeps that label with the recording, and each
// judgement and answer is added to the same recording (see speechCheck.js). Answers never change a verdict or a score.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import { CHECK_ITEMS, judgeAttempt, metrics, median, judgementRecord, truthLabelable } from '../lib/speechCheck.js';
import { createCheckFlow, candidatesOf, judgeTargetsOf, cardHint, storeTruth, REVIEW_MS } from '../lib/speechCheckFlow.js';
import { packStatus } from '../lib/speechPack.js';
import SpeechPackPanel from '../components/SpeechPackPanel.jsx';
import AccuracyPackPanel from '../components/AccuracyPackPanel.jsx';
import AccuracyProbePanel from '../components/AccuracyProbePanel.jsx';
import CrashReportCard, { crashStep } from '../components/CrashReportCard.jsx';

const KEY = 'sada-speech-check-v2';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (runs) => { try { localStorage.setItem(KEY, JSON.stringify(runs.slice(-8))); } catch {} };
const LABEL = { perfect: 'Perfect', close: 'Close', wrong: 'Wrong', unclear: 'Not sure' };
const N = typeof window !== 'undefined' ? window.SadaNative : null;
const STATUS = { wait: 'Wait…', listening: 'Say it now', hearing: 'Listening…', thinking: 'Checking…', done: '' };

function TruthPicker({ attempt, onAnswer, onTyping }) {
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const t = attempt.truth;
  const now = !t ? null : t.status === 'unknown' ? 'not sure' : `“${t.said}”`;
  return (
    <div className="scheck-truth">
      <p>{now ? <>You said {now}{t.stored === false ? ' (not saved with the recording)' : ''}</> : 'What did you actually say? (optional)'}</p>
      <div className="scheck-truth-btns">
        <button className={`chip${t?.status === 'as-asked' ? ' on' : ''}`} onClick={() => { setTyping(false); onAnswer('as-asked'); }}>I said “{attempt.say}”</button>
        <button className={`chip${t?.status === 'other' || typing ? ' on' : ''}`} onClick={() => { setText(t?.status === 'other' ? t.said : ''); setTyping(true); onTyping?.(); }}>Something else</button>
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

/** What Judge v4 (the accuracy pack) found, for the review line. */
const WHY4 = { key: 'a lesson sound was clearly wrong', rival: 'the rival word', word: 'a different word', 'th-not-s': 'th, not s (no hiss)',
  puff: 'add a puff of air on p', phonemes: 'the sounds fit the word' };

export default function SpeechCheck({ onClose }) {
  const support = rushVoiceSupport();
  const [phase, setPhase] = useState('intro'); // intro | run | done
  const [mic, setMic] = useState('phone');
  const [phoneTest, setPhoneTest] = useState(false);
  const [fs, setFs] = useState(null); // the flow's state while a run is on
  const [runs, setRuns] = useState(load);
  const [copied, setCopied] = useState(false);
  const [pack, setPack] = useState(() => packStatus());
  const voice = useRef(null);
  const flow = useRef(null);

  useEffect(() => {
    crashStep('speech check: mounted');
    requestAnimationFrame(() => requestAnimationFrame(() => crashStep('speech check: painted')));
    voice.current = createRushVoice((e) => flow.current?.onVoice(e));
    return () => { flow.current?.stop(); voice.current?.destroy(); };
  }, []); // eslint-disable-line

  const begin = () => {
    const p = packStatus(); setPack(p);
    const useSada = p.state === 'ready';
    voice.current = createRushVoice((e) => flow.current?.onVoice(e));
    flow.current = createCheckFlow({
      voice: () => voice.current, native: N, useSada, phoneTest: phoneTest && support === 'native', mic,
      onChange: setFs,
      onFinish: (run) => {
        const done = { ...run, kind: support, ua: navigator.userAgent, engine: useSada ? { model: p.model, loadMs: p.loadMs } : null };
        const all = [...load(), done];
        save(all); setRuns(all); setPhase('done');
      },
    });
    setPhase('run');
    flow.current.start();
  };

  // a judgement goes into the results and into that recording's own metadata
  const keepAttempt = (r, rec) => {
    rec.at = Date.now();
    r.attempts = [...(r.attempts || []), rec];
    if (rec.recId) { try { N?.rushLabelRecording?.(String(rec.recId), JSON.stringify(rec)); } catch {} }
  };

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
        save(all); setRuns(all); setRechecking(false); voice.current = createRushVoice((e) => flow.current?.onVoice(e)); return;
      }
      const r = todo[k];
      const it = CHECK_ITEMS.find((x) => x.n === r.n) || r;
      sids[k] = voice.current.replay(r.sadaRaw.recId, 'sada', { candidates: candidatesOf(it), judgeTargets: () => judgeTargetsOf(it) });
    };
    voice.current = createRushVoice((e) => {
      if (e.type !== 'result' && e.type !== 'error') return;
      const r = todo[k]; const o = out.find((x) => x.n === r.n);
      const it = CHECK_ITEMS.find((x) => x.n === r.n) || r;
      const recId = o.sadaRaw.recId;
      if (e.type === 'result') {
        o.sadaRaw = { ...o.sadaRaw, alts: e.alts || [], ac: e.ac, snr: e.snr, asrMs: e.asrMs, refereeMs: e.refereeMs, engineMode: e.engineMode ?? null, pk: e.pk || null }; o.sada = judgeAttempt(it, o.sadaRaw).now;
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
          <li>Always say the <b>big word on the screen</b>. Some cards show a lesson word’s twin or another word: that checks that mistakes are caught too.</li>
          <li>After each word you can say what you actually said. It is optional and the next word comes by itself.</li>
          <li>Do it twice: once with the earbuds <b>disconnected</b>, once with your <b>earbuds connected</b>. Pick which one now.</li>
        </ul>
        <div className="scheck-mic" role="radiogroup" aria-label="Microphone">
          {[['phone', 'No earbuds'], ['earbuds', 'Earbuds connected']].map(([k, l]) => (
            <button key={k} role="radio" aria-checked={mic === k} className={`chip${mic === k ? ' on' : ''}`} onClick={() => setMic(k)}>{l}</button>
          ))}
        </div>
        {support === 'native' && (
          <label className="scheck-opt">
            <input type="checkbox" checked={phoneTest} onChange={(e) => setPhoneTest(e.target.checked)} />
            <span>Also test the phone’s recogniser <span className="fine">(one extra take per word, not recorded)</span></span>
          </label>
        )}
        <CrashReportCard />
        <SpeechPackPanel compact />
        <AccuracyPackPanel compact />
        <AccuracyProbePanel />
        {support ? <button className="btn primary big rush-go" onClick={begin}>Start</button>
          : <p className="error">Speech recognition isn’t available here.</p>}
        {runs.length > 0 && <button className="btn ghost" onClick={() => setPhase('done')}>See earlier results ({runs.length})</button>}
        <p className="fine">Recordings and results stay on this phone. Nothing is sent anywhere unless you copy the results.</p>
      </div>
    );
  }

  if (phase === 'run' && fs) {
    const f = flow.current;
    const it = fs.item;
    const hint = cardHint(it);
    const rv = fs.review;
    return (
      <div className="rush rush-intro scheck" role="dialog" aria-label="Speech check">
        <button className="rush-x" onClick={() => f.stop()} aria-label="Stop"><Icon name="close" /></button>
        <p className="scheck-n">{fs.i + 1} / {CHECK_ITEMS.length} · {mic === 'phone' ? 'no earbuds' : 'earbuds connected'}{pack.state === 'ready' ? ' · offline engine' : ''}</p>
        <p className="scheck-word">{it.say}</p>
        {hint && <p className="scheck-hint">{hint}</p>}
        {fs.prompt && <p className="scheck-hint">{fs.prompt}</p>}
        {rv ? (
          <div className="scheck-review">
            <p className="scheck-last">Card {rv.index + 1} · this recording: Parakeet heard “{rv.heard}” → <b>{LABEL[rv.verdict] || 'no result'}</b>{rv.why4 ? <span> · accuracy pack: {WHY4[rv.why4] || rv.why4}</span> : null}{rv.tip4 === 'puff' && rv.why4 !== 'puff' ? <span> · tip: add a puff of air on p</span> : null}</p>
            <TruthPicker key={rv.attempt.attemptId} attempt={rv.attempt} onAnswer={(st, text) => f.answer(st, text)} onTyping={() => f.holdReview()} />
            <p className="fine">{rv.holding ? 'Waiting for your answer.' : `Next word in ${Math.round(REVIEW_MS / 1000)} s, or answer now.`}</p>
          </div>
        ) : (
          <>
            <p className={`scheck-state ${fs.status}`}><i aria-hidden="true" /> {STATUS[fs.status] ?? ''}</p>
            {fs.last && (fs.last.note ? <p className="scheck-last">{fs.last.note}</p> : (
              <p className="scheck-last">{fs.last.engine}: “{fs.last.heard}” → <b>{LABEL[fs.last.verdict]}</b>{fs.last.before ? <span> (before: {LABEL[fs.last.before]})</span> : null}</p>
            ))}
          </>
        )}
        <div className="scheck-btns">
          {rv && <button className="btn primary" onClick={() => f.nextNow()}>Next</button>}
          <button className="btn ghost" onClick={() => f.redo()}>Again</button>
          <button className="btn ghost" onClick={() => f.skip()}>Skip</button>
        </div>
      </div>
    );
  }

  const latest = runs[runs.length - 1];
  const toLabel = (latest?.rows || []).flatMap((r) => (r.attempts || []).filter(truthLabelable).map((a) => ({ a, r })));
  const answer = (a, st, text) => {
    const rec = storeTruth(N, a, st, text);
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
