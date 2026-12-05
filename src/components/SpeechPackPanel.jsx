// The Sada speech pack: download (only when asked, size shown first), progress, retry, delete, and a switch back
// to the phone's recogniser. Shown on the Android app only.
import React, { useEffect, useState } from 'react';
import { packSupported, packStatus, onPack, packDownload, packCancel, packDelete, packSetEngine } from '../lib/speechPack.js';

export default function SpeechPackPanel({ compact = false }) {
  const [st, setSt] = useState(() => packStatus());
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => onPack((e) => setSt((s) => ({ ...s, ...e }))), []);
  if (!packSupported() || !st || st.state === 'unsupported') return null;

  const size = `${st.sizeMb || '?'} MB`;
  const pct = Math.round((st.progress || 0) * 100);
  return (
    <section className={`spack${compact ? ' compact' : ''}`} aria-label="Offline speech engine">
      <div className="spack-head">
        <b>Offline speech engine</b>
        <span className={`spack-tag ${st.state}`}>{{ none: 'not installed', downloading: 'downloading', verifying: 'checking', ready: st.engine === 'android' ? 'off' : 'on', failed: 'not installed' }[st.state] || st.state}</span>
      </div>
      {st.state === 'none' && (
        <>
          <p>Understands short words and sound pairs (pull / bull, van / fan) on the phone itself: no internet while you play, no guessed names. One download of <b>{size}</b>, using about <b>{st.diskMb} MB</b> of space. Wi-Fi is best.</p>
          <button className="btn primary" onClick={() => { packDownload(); setSt((s) => ({ ...s, state: 'downloading', progress: 0 })); }}>Download {size}</button>
        </>
      )}
      {(st.state === 'downloading' || st.state === 'verifying') && (
        <>
          <div className="spack-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
          <p>{st.state === 'verifying' ? 'Checking that the download is complete and undamaged…' : `${Math.round((st.bytes || 0) / 1048576)} of ${size} · you can keep using Sada`}</p>
          {st.state === 'downloading' && <button className="btn ghost" onClick={packCancel}>Cancel</button>}
        </>
      )}
      {st.state === 'failed' && (
        <>
          <p className="spack-err">{st.error || 'The download did not finish.'}</p>
          <button className="btn primary" onClick={() => { packDownload(); setSt((s) => ({ ...s, state: 'downloading', progress: 0, error: '' })); }}>Try again</button>
        </>
      )}
      {st.state === 'ready' && (
        <>
          <p>{st.engine === 'android' ? 'Installed but switched off: the game uses the phone’s recogniser.' : 'Speaking Rush listens with the offline engine and the phone’s own microphone (also when earbuds are connected).'}</p>
          <div className="spack-row">
            <button className="btn ghost" onClick={() => { const e = st.engine === 'android' ? 'auto' : 'android'; packSetEngine(e); setSt((s) => ({ ...s, engine: e })); }}>
              {st.engine === 'android' ? 'Use the offline engine' : 'Use the phone’s recogniser'}
            </button>
            {confirmDelete
              ? <button className="btn ghost danger" onClick={() => { packDelete(); setConfirmDelete(false); }}>Delete ({st.diskMb} MB)?</button>
              : <button className="btn ghost" onClick={() => setConfirmDelete(true)}>Delete</button>}
          </div>
        </>
      )}
    </section>
  );
}
