// The optional accuracy pack (Judge v4): a second, sound-by-sound listener next to the offline speech engine. Its own
// download (size shown first, Wi-Fi recommended), progress, retry and delete. Android app only, after the speech pack.
// Without it, or on a phone with too little free memory, every answer is judged as before (Judge v3.1).
import React, { useEffect, useRef, useState } from 'react';
import { accSupported, accStatus, onAcc, accDownload, accCancel, accDelete } from '../lib/accuracyPack.js';
import { packStatus, onPack } from '../lib/speechPack.js';

export const DEV_KEY = 'sada.devtest';
/** The hidden developer test (speed panel in Speech check): tap the Accuracy pack title 7 times to show or hide it. */
export const devTestOn = () => { try { return localStorage.getItem(DEV_KEY) === '1'; } catch { return false; } };

export default function AccuracyPackPanel({ compact = false }) {
  const [st, setSt] = useState(() => accStatus());
  const [speech, setSpeech] = useState(() => packStatus());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const taps = useRef({ n: 0, t: 0 });
  useEffect(() => onAcc((e) => { if (e.type === 'accpack') setSt((s) => ({ ...s, ...e })); }), []);
  useEffect(() => onPack((e) => setSpeech((s) => ({ ...s, ...e }))), []);
  if (!accSupported() || !st || st.state === 'unsupported') return null;
  if (speech?.state !== 'ready' && st.state !== 'ready') return null; // first the speech engine, then this

  const tapTitle = () => {
    const now = Date.now();
    taps.current = now - taps.current.t < 1500 ? { n: taps.current.n + 1, t: now } : { n: 1, t: now };
    if (taps.current.n >= 7) {
      taps.current = { n: 0, t: 0 };
      try { localStorage.setItem(DEV_KEY, devTestOn() ? '0' : '1'); } catch {}
      try { window.dispatchEvent(new Event('sada-devtest')); } catch {}
    }
  };
  const pct = Math.round((st.progress || 0) * 100);
  const size = `${st.sizeMb} MB`;
  return (
    <section className={`spack${compact ? ' compact' : ''}`} aria-label="Accuracy pack">
      <div className="spack-head">
        <b onClick={tapTitle}>Accuracy pack <span className="fine">(optional)</span></b>
        <span className={`spack-tag ${st.state}`}>{{ none: 'not installed', downloading: 'downloading', verifying: 'checking', ready: 'on', failed: 'not installed' }[st.state] || st.state}</span>
      </div>
      {st.state === 'none' && (
        <>
          <p>A second listener that checks each sound, so mistakes like “fife” for five or “Mab” for map are caught, and “say it again” comes up less. It is asked only when the speech engine is not sure (about half a second more then). One download of <b>{size}</b>. <b>Wi-Fi recommended.</b> Uses about 400 MB of memory while you play.</p>
          {st.oldVersion && <p className="fine">A newer version replaces the one on this phone (it is removed first).</p>}
          <button className="btn primary" onClick={() => { accDownload(); setSt((s) => ({ ...s, state: 'downloading', progress: 0 })); }}>Download {size}</button>
        </>
      )}
      {(st.state === 'downloading' || st.state === 'verifying') && (
        <>
          <div className="spack-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
          <p>{st.state === 'verifying' ? 'Checking that the download is complete and undamaged…' : `${pct}% of ${size} · you can keep using Sada`}</p>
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
          {st.usable === false
            ? <p className="spack-err">{st.loadError ? 'It could not be loaded on this phone.' : `Not used right now: ${st.memoryBlock || 'not enough free memory'}.`} Answers are judged as before.</p>
            : <p>On: when the speech engine is not sure, it checks each sound before you get your result.</p>}
          {confirmDelete
            ? <button className="btn ghost danger" onClick={() => { accDelete(); setConfirmDelete(false); }}>Delete ({st.diskMb} MB)?</button>
            : <button className="btn ghost" onClick={() => setConfirmDelete(true)}>Delete</button>}
        </>
      )}
    </section>
  );
}
