// Developer test (collapsed, Speech check only): download the optional accuracy pack and measure it on this phone.
// It never changes a result: the measurements are stored with each recording and come out in the export.
import React, { useEffect, useState } from 'react';
import { accSupported, accStatus, onAcc, accDownload, accCancel, accDelete, accSetProbe, probeSummary } from '../lib/accuracyPack.js';
import { devTestOn } from './AccuracyPackPanel.jsx';

export default function AccuracyProbePanel() {
  const [st, setSt] = useState(() => accStatus());
  const [probes, setProbes] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dev, setDev] = useState(() => devTestOn());
  useEffect(() => { const f = () => setDev(devTestOn()); window.addEventListener('sada-devtest', f); return () => window.removeEventListener('sada-devtest', f); }, []);
  useEffect(() => onAcc((e) => {
    if (e.type === 'accprobe') setProbes((p) => [...p, e].slice(-200));
    else if (e.type === 'accpack') setSt((s) => ({ ...s, ...e }));
  }), []);
  if (!dev || !accSupported() || !st || st.state === 'unsupported') return null; // hidden: 7 taps on "Accuracy pack"

  const pct = Math.round((st.progress || 0) * 100);
  const sum = probeSummary(probes);
  const last = probes[probes.length - 1];
  return (
    <details className="scheck-truth-list">
      <summary>Developer test: accuracy pack speed (hidden)</summary>
      <section className="spack compact" aria-label="Accuracy pack test">
        <p>Measures the accuracy pack's model on this phone after every take (time, memory). Results are not affected. Download <b>{st.sizeMb} MB</b>, Wi-Fi is best.</p>
        {st.state === 'none' && st.oldVersion && <p className="fine">A new test version of the model is needed. The earlier file is removed first.</p>}
        {st.state === 'none' && <button className="btn primary" onClick={() => { accDownload(); setSt((s) => ({ ...s, state: 'downloading', progress: 0 })); }}>Download {st.sizeMb} MB</button>}
        {(st.state === 'downloading' || st.state === 'verifying') && (
          <>
            <div className="spack-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
            <p>{st.state === 'verifying' ? 'Checking the download…' : `${pct}%`}</p>
            {st.state === 'downloading' && <button className="btn ghost" onClick={accCancel}>Cancel</button>}
          </>
        )}
        {st.state === 'failed' && (
          <>
            <p className="spack-err">{st.error || 'The download did not finish.'}</p>
            <button className="btn primary" onClick={() => { accDownload(); setSt((s) => ({ ...s, state: 'downloading', progress: 0, error: '' })); }}>Try again</button>
          </>
        )}
        {st.state === 'ready' && (
          <>
            <label className="scheck-opt">
              <input type="checkbox" checked={!!st.probe} onChange={(e) => { accSetProbe(e.target.checked); setSt((s) => ({ ...s, probe: e.target.checked })); }} />
              <span>Measure it after every take <span className="fine">(also when you tap “Judge recordings again”)</span></span>
            </label>
            {st.memoryBlock ? <p className="spack-err">Not run now: {st.memoryBlock}.</p> : null}
            {st.loadError ? <p className="spack-err">The model could not be loaded: {st.loadError}</p> : null}
            {sum && <p className="fine">{sum.n} takes · model {sum.medianMs} ms (slowest {sum.maxMs} ms) · with Sada {sum.medianTotalMs} ms · app memory peak {sum.peakMb} MB{sum.loadMs ? ` · loaded in ${(sum.loadMs / 1000).toFixed(1)} s` : ''}</p>}
            {last && last.outcome !== 'result' && <p className="spack-err">Last take: {last.outcome} {last.why || ''}</p>}
            {confirmDelete
              ? <button className="btn ghost danger" onClick={() => { accDelete(); setConfirmDelete(false); setProbes([]); }}>Delete ({st.diskMb} MB)?</button>
              : <button className="btn ghost" onClick={() => setConfirmDelete(true)}>Delete</button>}
          </>
        )}
        <p className="fine">Phone memory {st.phoneMb} MB, {st.freeMb} MB free now. Measurements are saved with each recording (“Save recordings to Downloads”).</p>
      </section>
    </details>
  );
}
