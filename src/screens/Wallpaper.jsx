import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store.js';
import { Icon, toast } from '../ui.jsx';
import { nativeAvailable, nativeWallpaper } from '../lib/native.js';
import { STYLES, FACES, PALETTES, MAX_WORDS, toItem, render, pickDaily, pickRecent } from '../lib/wallpaper.js';

export default function Wallpaper({ onClose }) {
  const s = useStore();
  const words = s.words;
  const [picked, setPicked] = useState(() => pickRecent(words, 5).map((w) => w.id));
  const [style, setStyle] = useState('aesthetic');
  const [face, setFace] = useState('modern');
  const [seed, setSeed] = useState(0);
  const [arabic, setArabic] = useState(true);
  const [example, setExample] = useState(true);
  const [busy, setBusy] = useState('');
  const [fontsTick, setFontsTick] = useState(0);
  const canvas = useRef(null);
  const [shown, setShown] = useState(null);

  useEffect(() => { document.fonts?.ready?.then(() => setFontsTick((t) => t + 1)).catch(() => {}); }, []);

  const items = useMemo(
    () => picked.map((id) => words.find((w) => w.id === id)).filter(Boolean).map((w) => toItem(w, { arabic, example })),
    [picked, words, arabic, example]
  );

  useEffect(() => {
    if (!canvas.current) return;
    if (!items.length) { const c = canvas.current.getContext('2d'); c.clearRect(0, 0, canvas.current.width, canvas.current.height); setShown(null); return; }
    try { setShown(render(canvas.current, items, { style, face, seed })); } catch { setShown(null); }
  }, [items, style, face, seed, fontsTick]);

  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_WORDS ? (toast(`Up to ${MAX_WORDS} words fit well`), p) : [...p, id]));

  const toBase64 = () => new Promise((res, rej) => canvas.current.toBlob((b) => {
    if (!b) return rej(new Error('empty'));
    const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(b);
  }, 'image/png'));

  const act = async (target) => {
    if (!items.length || busy) return;
    setBusy(target);
    try {
      const name = `sada-wallpaper-${Date.now()}.png`;
      if (!nativeAvailable) {
        const a = document.createElement('a'); a.href = canvas.current.toDataURL('image/png'); a.download = name; a.click();
        toast('Image downloaded');
      } else {
        const r = await nativeWallpaper(target, await toBase64(), name);
        toast(r.message || (r.ok ? 'Done' : 'Something went wrong'));
      }
    } catch { toast('Could not create the image. Try fewer words.'); }
    setBusy('');
  };

  const ratio = canvas.current && canvas.current.width ? canvas.current.width / canvas.current.height : 0.45;

  return (
    <div className="screen">
      <header className="top row">
        <button className="icon-btn" onClick={onClose} aria-label="Back"><Icon name="back" /></button>
        <h1 className="h1 grow">Wallpaper</h1>
      </header>
      <p className="muted small">Your saved words, on your screen. Made on this phone, no internet needed.</p>

      <div style={{ display: 'grid', placeItems: 'center' }}>
        <canvas ref={canvas} aria-label="Wallpaper preview" style={{ height: 380, width: 'auto', aspectRatio: ratio, borderRadius: 22, border: '1px solid var(--line)', boxShadow: '0 10px 28px rgba(36,27,58,.18)', background: 'var(--card)' }} />
      </div>
      {shown?.dropped > 0 && <p className="muted small">{shown.dropped} word{shown.dropped > 1 ? 's' : ''} didn’t fit and {shown.dropped > 1 ? 'were' : 'was'} left out. Pick fewer for bigger text.</p>}
      {!items.length && <p className="muted small">Pick at least one word below.</p>}

      <h2 className="h3">Style</h2>
      <div className="chips scroll" role="group" aria-label="Style">
        {Object.entries(STYLES).map(([k, v]) => <button key={k} className={`chip ${style === k ? 'on' : ''}`} onClick={() => setStyle(k)} aria-pressed={style === k}>{v.label}</button>)}
      </div>
      <div className="chips">
        {Object.entries(FACES).map(([k, v]) => <button key={k} className={`chip ${face === k ? 'on' : ''}`} onClick={() => setFace(k)} aria-pressed={face === k}>{v.label} type</button>)}
        <button className={`chip ${arabic ? 'on' : ''}`} onClick={() => setArabic(!arabic)} aria-pressed={arabic}>Arabic</button>
        <button className={`chip ${example ? 'on' : ''}`} onClick={() => setExample(!example)} aria-pressed={example}>Examples</button>
        <button className="chip" onClick={() => setSeed((x) => (x + 1) % PALETTES)}>↻ Regenerate</button>
      </div>

      <h2 className="h3">Words <span className="count">{picked.length}</span></h2>
      <div className="chips">
        <button className="chip" onClick={() => setPicked(pickDaily(words).map((w) => w.id))}>Daily words</button>
        <button className="chip" onClick={() => setPicked(pickRecent(words, 5).map((w) => w.id))}>Latest 5</button>
        <button className="chip" onClick={() => setPicked([])}>Clear</button>
      </div>
      <div className="chips">
        {words.map((w) => <button key={w.id} className={`chip ${picked.includes(w.id) ? 'on' : ''}`} onClick={() => toggle(w.id)} aria-pressed={picked.includes(w.id)}>{w.word}</button>)}
      </div>

      {nativeAvailable ? (
        <div className="card">
          <button className="btn primary big" disabled={!items.length || !!busy} onClick={() => act('both')}>{busy === 'both' ? 'Setting…' : 'Set as home and lock screen'}</button>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn secondary grow" disabled={!items.length || !!busy} onClick={() => act('home')}>Home screen</button>
            <button className="btn secondary grow" disabled={!items.length || !!busy} onClick={() => act('lock')}>Lock screen</button>
          </div>
          <button className="btn ghost" disabled={!items.length || !!busy} onClick={() => act('save')}>{busy === 'save' ? 'Saving…' : 'Save to Photos'}</button>
        </div>
      ) : (
        <button className="btn primary big" disabled={!items.length} onClick={() => act('save')}>Download image</button>
      )}
    </div>
  );
}
