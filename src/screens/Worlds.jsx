import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { logActivity } from '../lib/store.js';
import { speakOnce } from '../lib/speech.js';
import { nativeAvailable, nativePause } from '../lib/native.js';
import { Icon } from '../ui.jsx';
import { LIVES, SLOW_MS, unclearText } from '../lib/rush.js';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import { listenCandidates } from '../lib/pronounce.js';
import { packWarmUp } from '../lib/speechPack.js';
import { laneX, useFieldHeight, FallWord, FxLayer, Hearts, sizeCls } from '../components/RushField.jsx';
import {
  WORLDS, STAGES, STAGE_SPEC, STAGE_COUNT, world, stageInfo, buildStage, newStage, tickStage, judgeStage, applyStage,
  stageResult, loadProgress, saveProgress, recordStage, isUnlocked, worldUnlocked, worldStars, worldComplete, currentStage,
  stageRecord, practiseList, nextAfter, stageTargets } from '../lib/worlds.js';
import { initialNav, navReduce } from '../lib/worldsNav.js';

// Node positions on the winding path (% from the left), one per stage.
const PATH_X = [50, 74, 78, 58, 32, 22, 34, 58, 76, 50];
const ROW = 108;
const STAGE_NAME = { Learn: 'Learn', Sound: 'Sound', Twins: 'Twins', Recall: 'Recall', Phrases: 'Phrases', Review: 'Review', Speed: 'Speed', Boss: 'Boss' };
const OUT_LABEL = { lost: 'Missed', close: 'Close', twin: 'Mixed up with its twin' };

const Stars = ({ n, size = 14 }) => (
  <span className="wstars" aria-label={`${n} of 3 stars`}>
    {[0, 1, 2].map((i) => (
      <svg key={i} width={size} height={size} viewBox="0 0 24 24" className={i < n ? 'on' : ''} aria-hidden="true">
        <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z" />
      </svg>
    ))}
  </span>
);
const Lock = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" strokeWidth="2.2" /><rect x="5" y="10" width="14" height="10" rx="2.5" fill="currentColor" /></svg>
);
const Crown = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" fill="currentColor" /></svg>
);
const stageTitle = (no) => `Stage ${no} · ${STAGE_NAME[stageInfo(no).type]}`;

/* ============================================================ map */

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2); // easeInOutCubic
const bez = (a, b, t) => { // the same curve the path draws between two nodes
  const m = (a.y + b.y) / 2, u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * m + 3 * u * t * t * m + t * t * t * b.y,
  };
};
const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

// Decorative shapes for each world, drawn faintly along the sides of the path (static: no animation, no filters).
const MOTIF = {
  w1: (k) => <g key={k}><rect x="-14" y="-6" width="28" height="22" rx="3" /><path d="M-18 -6 L0 -20 L18 -6Z" /><rect x="-5" y="2" width="10" height="9" rx="1.5" className="lit" /></g>,
  w2: (k) => <g key={k}><path d="M-14 -4 h28 l-3 18 a4 4 0 0 1 -4 3 h-14 a4 4 0 0 1 -4 -3z" /><path d="M14 0 a6 6 0 0 1 0 10" fill="none" strokeWidth="3" /><path d="M-6 -10 q3 -5 0 -10 M2 -10 q3 -5 0 -10" fill="none" strokeWidth="2" className="lit" /></g>,
  w3: (k) => <g key={k}><path d="M0 14 C-22 0 -14 -16 0 -6 C14 -16 22 0 0 14Z" /><path d="M10 -20 h22 a5 5 0 0 1 5 5 v8 a5 5 0 0 1 -5 5 h-14 l-6 5 v-5 h-2 a5 5 0 0 1 -5 -5 v-8 a5 5 0 0 1 5 -5z" className="lit" /></g>,
};

function WorldMap({ worldId, progress, picked, trans, onTap, onTransitionDone, paused }) {
  const scroller = useRef(null);
  const pathBox = useRef(null);
  const token = useRef(null);
  const overlay = useRef(null);
  const [W, setW] = useState(0);
  const [landed, setLanded] = useState(null);
  const H = STAGE_COUNT * ROW + 150;
  const pts = STAGES.map((s, i) => ({ x: (PATH_X[i] / 100) * (W || 360), y: H - 70 - i * ROW })); // stage 1 at the bottom
  const current = currentStage(progress, worldId);
  const anim = trans && trans.from.worldId === worldId && trans.to.worldId === worldId ? trans : null;
  const lastDone = STAGES.reduce((n, s) => (stageRecord(progress, worldId, s.no).stars ? s.no : n), 0);
  const tokenAt = anim ? anim.from.stageNo : current;

  useEffect(() => {
    const el = scroller.current; // the scroller stays mounted when the world changes (the path box is replaced)
    if (!el) return undefined;
    const measure = () => { const w = Math.min(440, el.clientWidth); if (w > 0) setW(w); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const centerOn = (stageNo) => {
    const sc = scroller.current;
    if (!sc) return 0;
    const y = pts[stageNo - 1].y;
    return Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, y - sc.clientHeight * 0.55));
  };

  // Without a transition: show the current stage.
  useEffect(() => {
    if (!W || trans) return;
    const sc = scroller.current;
    if (sc) sc.scrollTop = centerOn(picked || current);
  }, [W, worldId]); // eslint-disable-line

  // Next stage: the token travels along the path while the map follows it, the path fills in, then the card opens.
  useEffect(() => {
    if (!trans || !W) return undefined;
    const sc = scroller.current;
    const toI = trans.to.stageNo - 1;
    let raf = 0, timer = 0, finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      setLanded(trans.to.stageNo);
      timer = setTimeout(onTransitionDone, reducedMotion() ? 0 : 260);
    };
    if (reducedMotion() || !anim) { // other world, or reduced motion: position, then open the card
      if (sc) sc.scrollTop = centerOn(trans.to.stageNo);
      timer = setTimeout(done, reducedMotion() ? 0 : 350);
      return () => { clearTimeout(timer); };
    }
    const a = pts[trans.from.stageNo - 1], b = pts[toI];
    const s0 = centerOn(trans.from.stageNo), s1 = centerOn(trans.to.stageNo);
    if (sc) sc.scrollTop = s0;
    const len = overlay.current?.getTotalLength?.() || 0;
    const t0 = performance.now(), D = 1150;
    const step = (now) => {
      const k = Math.min(1, (now - t0 - 200) / D);
      const e = ease(Math.max(0, k));
      const q = bez(a, b, e);
      if (token.current) token.current.style.transform = `translate3d(${q.x}px, ${q.y}px, 0)`;
      if (overlay.current && len) overlay.current.style.strokeDashoffset = String(len * (1 - e));
      if (sc) sc.scrollTop = s0 + (s1 - s0) * e;
      if (k < 1) raf = requestAnimationFrame(step); else done();
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [trans, W]); // eslint-disable-line

  useEffect(() => { if (!landed) return undefined; const t = setTimeout(() => setLanded(null), 700); return () => clearTimeout(t); }, [landed]);

  const seg = (a, b) => `C${a.x} ${(a.y + b.y) / 2} ${b.x} ${(a.y + b.y) / 2} ${b.x} ${b.y}`;
  const chain = (from, to) => { let d = `M${pts[from].x} ${pts[from].y}`; for (let i = from + 1; i <= to; i++) d += ' ' + seg(pts[i - 1], pts[i]); return d; };
  const full = chain(0, STAGE_COUNT - 1);
  const staticWon = anim ? (anim.from.stageNo > 1 ? chain(0, anim.from.stageNo - 1) : null) : lastDone > 0 ? chain(0, Math.min(STAGE_COUNT - 1, lastDone)) : null;
  const tp = pts[tokenAt - 1];
  const Motif = MOTIF[worldId] || MOTIF.w1;
  const deco = [0.08, 0.92].flatMap((side, si) => [0.12, 0.38, 0.62, 0.86].map((f, k) => ({ x: side * (W || 360), y: H * f + (si ? 40 : -20), r: (k % 2 ? 1 : -1) * 8, s: 0.9 + ((k + si) % 3) * 0.2, k: `${si}${k}` })));

  return (
    <div className={`wmap${paused ? ' paused' : ''}`} ref={scroller}>
      <div className="wpath" ref={pathBox} style={{ height: H }} key={worldId}>
        <div className="wglow g1" aria-hidden="true" /><div className="wglow g2" aria-hidden="true" /><div className="wglow g3" aria-hidden="true" />
        {W > 0 && (
          <svg className="wroad" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            <g className="wdeco">{deco.map((d) => <g key={d.k} transform={`translate(${d.x} ${d.y}) rotate(${d.r}) scale(${d.s})`}>{Motif(d.k)}</g>)}</g>
            <path d={full} className="road-shadow" />
            <path d={full} className="road-base" />
            <path d={full} className="road-dots" />
            {staticWon && <path d={staticWon} className="road-won" />}
            {staticWon && <path d={staticWon} className="road-shine" />}
            {anim && <path ref={overlay} d={`M${pts[anim.from.stageNo - 1].x} ${pts[anim.from.stageNo - 1].y} ${seg(pts[anim.from.stageNo - 1], pts[anim.to.stageNo - 1])}`}
              className="road-won" style={{ strokeDasharray: 4000, strokeDashoffset: 4000 }} />}
          </svg>
        )}
        {W > 0 && STAGES.map((s, i) => {
          const rec = stageRecord(progress, worldId, s.no);
          const open = isUnlocked(progress, worldId, s.no) && !(anim && s.no === anim.to.stageNo && !landed && !picked);
          const isCur = !anim && s.no === current && !rec.stars && isUnlocked(progress, worldId, s.no);
          const state = !open ? 'locked' : isCur ? 'current' : rec.stars ? 'done' : 'open';
          const boss = s.no === STAGE_COUNT;
          return (
            <button key={s.no} data-stage={s.no}
              className={`wnode ${state}${boss ? ' boss' : ''}${picked === s.no ? ' picked' : ''}${landed === s.no ? ' landed' : ''}`}
              style={{ transform: `translate3d(${pts[i].x}px, ${pts[i].y}px, 0)` }} onClick={() => onTap(s.no)}
              aria-label={`${stageTitle(s.no)}${open ? '' : ', locked'}${rec.stars ? `, ${rec.stars} stars` : ''}`}>
              {boss && <span className="wcrown" aria-hidden="true"><Crown /></span>}
              <span className="wdot">
                {boss && open && <span className="wring" aria-hidden="true" />}
                <span className="wface">{!open ? <Lock /> : boss ? 'B' : s.no}</span>
              </span>
              {rec.stars > 0 ? <span className="wstarpill"><Stars n={rec.stars} /></span> : <span className="wlabel">{STAGE_NAME[s.type]}</span>}
              {state === 'current' && <span className="wsparks" aria-hidden="true"><i /><i /><i /></span>}
            </button>
          );
        })}
        {W > 0 && tp && (
          <div className={`wtoken${anim ? ' moving' : ''}`} ref={token} aria-hidden="true"
            style={anim ? { transform: `translate3d(${pts[anim.from.stageNo - 1].x}px, ${pts[anim.from.stageNo - 1].y}px, 0)` } : { transform: `translate3d(${tp.x}px, ${tp.y}px, 0)` }}>
            <span className="wtoken-in">S</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Worlds({ onClose, onFreePlay, onDuel }) {
  const [progress, setProgress] = useState(() => loadProgress());
  const progressRef = useRef(progress);
  const [nav, dispatch] = useReducer(navReduce, null, () =>
    initialNav([...WORLDS].reverse().find((w) => worldUnlocked(progress, w.id))?.id || WORLDS[0].id));
  const [paused, setPaused] = useState(false);
  const worldId = nav.worldId;
  const w = world(worldId);

  useEffect(() => {
    const vis = () => setPaused(document.hidden);
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, []);

  if (nav.mode === 'playing' && nav.run) {
    return (
      <StageRun key={nav.run.attempt} worldId={nav.run.worldId} stageNo={nav.run.stageNo} progress={progress}
        onDone={(p) => { progressRef.current = p; setProgress(p); saveProgress(p); }}
        onRetry={() => dispatch({ type: 'RETRY' })}
        onNext={() => dispatch({ type: 'NEXT', progress: progressRef.current })}
        onMap={() => dispatch({ type: 'TO_MAP' })} />
    );
  }

  const stars = worldStars(progress, worldId);
  const done = worldComplete(progress, worldId);
  const picked = nav.mode === 'card' ? nav.picked : null;
  const info = picked ? stageInfo(picked) : null;
  const pickedRec = picked ? stageRecord(progress, worldId, picked) : null;
  const pickedOpen = picked ? isUnlocked(progress, worldId, picked) : false;
  const busy = nav.mode === 'transition';

  return (
    <div className={`rush worlds${paused ? ' paused' : ''}`} data-world={worldId} role="dialog" aria-label="Speaking Rush worlds">
      <header className="wtop">
        <button className="rush-pause" onClick={onClose} aria-label="Close"><Icon name="close" size={20} /></button>
        <span className="wtitle">Speaking Rush</span>
        <button className="wmode" onClick={onFreePlay} disabled={busy}>Free play</button>
        <button className="wmode" onClick={onDuel} disabled={busy}>Duel</button>
      </header>

      <nav className="wtabs" aria-label="Worlds">
        {WORLDS.map((x) => {
          const open = worldUnlocked(progress, x.id);
          return (
            <button key={x.id} data-w={x.id} className={`wtab ${x.id === worldId ? 'on' : ''} ${open ? '' : 'locked'}`} disabled={busy}
              onClick={() => dispatch({ type: 'SWITCH_WORLD', worldId: x.id })}
              aria-pressed={x.id === worldId} aria-label={`World ${x.no}: ${x.name}${open ? '' : ' (locked)'}`}>
              <b>{open ? x.no : <Lock />}</b>
              <span>{x.name}</span>
              <small>{worldStars(progress, x.id)}/{STAGE_COUNT * 3} ★</small>
            </button>
          );
        })}
      </nav>

      <section className="wbanner" key={`b${worldId}`}>
        <div className="wbanner-l">
          <p className="wname">{w.name}</p>
          <p className="wsound"><span className="wchip-s">Sound · {w.sound.replace('/', ' / ')}</span>{done ? <span className="wdone">Complete</span> : null}</p>
        </div>
        <div className="wprog" aria-label={`${stars} of ${STAGE_COUNT * 3} stars`}>
          <span className="wprog-n"><Stars n={1} size={16} /> {stars}<small>/{STAGE_COUNT * 3}</small></span>
          <div className="wbar"><i style={{ width: `${(stars / (STAGE_COUNT * 3)) * 100}%` }} /></div>
        </div>
      </section>

      {!worldUnlocked(progress, worldId) && (
        <p className="wgate">Pass the Boss of {WORLDS[WORLDS.findIndex((x) => x.id === worldId) - 1]?.name} to open this world.</p>
      )}
      <WorldMap worldId={worldId} progress={progress} picked={picked} trans={nav.trans} paused={paused}
        onTap={(no) => dispatch({ type: 'TAP_NODE', stageNo: no })}
        onTransitionDone={() => dispatch({ type: 'TRANSITION_DONE' })} />

      {info && (
        <div className="wsheet" role="dialog" aria-label={stageTitle(picked)}>
          <button className="wsheet-x" onClick={() => dispatch({ type: 'CLOSE_CARD' })} aria-label="Close"><Icon name="close" size={18} /></button>
          <p className="wsheet-k">{w.name}</p>
          <p className="wsheet-t">{stageTitle(picked)}</p>
          <p className="wsheet-d">{info.what}</p>
          <p className="wsheet-m">{info.falls} {picked === 7 ? 'phrases' : 'words'} · {STAGE_SPEC[picked].arabic === 'none' ? 'no Arabic hints' : STAGE_SPEC[picked].arabic === 'only' ? 'Arabic meaning only' : 'Arabic meaning shown'}</p>
          {pickedRec.plays > 0 && <p className="wsheet-b"><Stars n={pickedRec.stars} size={18} /> Best {pickedRec.best} · {Math.round(pickedRec.acc * 100)}%</p>}
          {pickedOpen ? (
            <button className="btn primary big rush-go" onClick={() => dispatch({ type: 'START', progress })}>{pickedRec.plays ? 'Play again' : 'Start'}</button>
          ) : (
            <p className="wsheet-lock"><Lock /> {picked === 1 ? 'Pass the previous world’s Boss to open this world.' : `Get at least 1 star in stage ${picked - 1} to open this stage.`}</p>
          )}
        </div>
      )}
    </div>
  );
}

/* ============================================================ one stage: intro, play, result */

let ac = null;
function sfx(kind) {
  try {
    if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; ac = new C(); }
    if (ac.state === 'suspended') ac.resume();
    const notes = { perfect: [[880, 0.07], [1320, 0.12]], good: [[660, 0.1]], wrong: [[180, 0.18, 'sawtooth']],
      lost: [[220, 0.12, 'square'], [140, 0.2, 'square']], go: [[740, 0.12]], star: [[784, 0.08], [1046, 0.16]] }[kind] || [];
    let t = ac.currentTime;
    for (const [f, d, type] of notes) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.02); t += d * 0.8;
    }
  } catch {}
}

const PAUSE_TEXT = {
  user: ['Paused', 'Take a breath.'],
  hidden: ['Paused', 'The stage pauses when you leave it.'],
  technical: ['Sada can’t hear you right now', 'The speech service didn’t answer. Check your internet connection, then try again. Nothing was counted against you.'],
  permission: ['Microphone needed', 'Allow the microphone for Sada to play. Nothing was counted against you.'],
  unavailable: ['English speech recognition isn’t available', 'Install or enable English (US) in your phone’s speech recognition settings, then try again.'],
};
function ResultStars({ n }) {
  return (
    <div className="wresult-stars" aria-label={`${n} of 3 stars`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={`wbig ${i < n ? 'on' : ''}`} style={{ animationDelay: `${0.3 + i * 0.38}s` }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z" /></svg>
        </span>
      ))}
    </div>
  );
}

function StageRun({ worldId, stageNo, progress, onDone, onRetry, onNext, onMap }) {
  const w = world(worldId);
  const info = stageInfo(stageNo);
  const spec = STAGE_SPEC[stageNo];
  const support = useMemo(() => rushVoiceSupport(), []);
  const plays = stageRecord(progress, worldId, stageNo).plays;
  const items = useMemo(() => buildStage(worldId, stageNo, { history: progress.history[worldId] || {}, plays }), []); // eslint-disable-line
  const [phase, setPhase] = useState('intro'); // intro | count | play | pause | result
  const [pauseWhy, setPauseWhy] = useState('user');
  const [count, setCount] = useState(3);
  const [, setFrame] = useState(0);
  const [mic, setMic] = useState('idle');
  const [caption, setCaption] = useState(null);
  const [tipFlash, setTipFlash] = useState(null);
  const [fx, setFx] = useState([]);
  const [shake, setShake] = useState(false);
  const [result, setResult] = useState(null);

  const game = useRef(null);
  const voice = useRef(null);
  const phaseRef = useRef('intro');
  const listening = useRef(false);
  const speaking = useRef(false);
  const tech = useRef(0);
  const restartT = useRef(null);
  const tipT = useRef(null);
  const fxId = useRef(1);
  const wiggle = useRef({ id: null, until: 0 });
  const [fieldRef, fieldH] = useFieldHeight();
  const setP = (p) => { phaseRef.current = p; setPhase(p); };

  const sounds = useMemo(() => {
    if (!spec.tips) return [];
    const seen = new Map();
    for (const it of items) {
      if (it.sound && it.tip && !seen.has(it.sound)) seen.set(it.sound, it.tip);
      if (it.twin) { const o = w.items.find((x) => x.en === it.twin.decoy); if (o?.sound && o.tip && !seen.has(o.sound)) seen.set(o.sound, o.tip); }
    }
    const order = (x) => { const i = w.sound.split('/').findIndex((k) => x.toUpperCase().includes(k.trim())); return i < 0 ? 9 : i; };
    return [...seen.entries()].map(([sound, tip]) => ({ sound, tip })).sort((a, b) => order(a.sound) - order(b.sound) || a.sound.localeCompare(b.sound));
  }, [items]); // eslint-disable-line

  const addFx = (word, text, cls) => {
    const id = fxId.current++;
    const x = word ? Math.max(26, Math.min(74, laneX(word.lane))) : 50;
    const y = word ? Math.min(1, word.y) : 0.4;
    const ghost = word && cls !== 'wrong' ? { x: laneX(word.lane), text: word.item?.show ?? word.word, kind: word.kind } : null;
    setFx((f) => [...f.slice(-6), { id, x, y, text, cls, ghost }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 950);
  };
  const flash = (kind, label) => {
    const id = fxId.current++;
    setFx((f) => [...f.slice(-6), { id, flash: kind, label }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 950);
  };
  const flashTip = (it) => {
    if (!spec.tips || !it?.tip) return;
    clearTimeout(tipT.current);
    setTipFlash(it.tip);
    tipT.current = setTimeout(() => setTipFlash(null), 4000);
  };

  const handle = (events) => {
    for (const e of events) {
      if (e.type === 'hit') {
        const label = e.grade === 'perfect' ? 'Perfect' : (e.note === 'puff' || e.tip === 'puff') ? 'Close · add a puff of air' : e.note === 'twin' ? `Close (“${e.heardAs}”)` : e.note === 'close' ? `Close (“${e.heardAs}”)` : 'Close';
        addFx(e.word, `+${e.points} ${label}`, e.grade === 'perfect' ? 'perfect' : 'good');
        sfx(e.grade === 'perfect' ? 'perfect' : 'good');
        if (e.grade !== 'perfect') flashTip(e.word.item);
        if (e.word.kind === 'gold') flash('gold', 'Slow time');
      } else if (e.type === 'wrong') {
        wiggle.current = { id: e.word?.id, until: performance.now() + 420 };
        addFx(null, e.twin ? `That was its twin “${e.heard}” · −${e.penalty}` : `Heard “${e.heard}” · −${e.penalty}`, 'wrong');
        setShake(true); setTimeout(() => setShake(false), 380); sfx('wrong');
        if (e.twin) flashTip(game.current?.words.find((x) => !x.decoy)?.item);
      } else if (e.type === 'unclear') addFx(null, unclearText(e), 'unclear');
      else if (e.type === 'lost') { addFx({ ...e.word, y: 1 }, `Missed “${e.word.item.say}”`, 'lost'); sfx('lost'); flashTip(e.word.item); }
      else if (e.type === 'done' || e.type === 'over') finish();
    }
  };

  /* voice loop: same rules as Free Play; engine problems pause the stage and never cost anything */
  const session = useRef(0); // one listening session = at most one answer
  const listen = () => {
    if (phaseRef.current !== 'play' || listening.current || !voice.current) return;
    listening.current = true;
    session.current += 1;
    const g0 = game.current;
    const tg = (g0?.words || []).filter((w) => !w.decoy).map((w) => ({ id: w.id, word: w.word }));
    const rv = (g0?.words || []).filter((w) => w.decoy).map((d) => ({ word: d.word, of: d.of }));
    voice.current.start({ candidates: listenCandidates(tg, rv), judgeTargets: () => (game.current ? stageTargets(game.current) : { targets: [] }) });
  };
  const again = (ms) => { listening.current = false; speaking.current = false; clearTimeout(restartT.current); restartT.current = setTimeout(listen, ms); };
  const pause = (why) => {
    if (phaseRef.current !== 'play' && phaseRef.current !== 'count') return;
    clearTimeout(restartT.current);
    voice.current?.stop(); listening.current = false; speaking.current = false;
    setPauseWhy(why); setMic('idle'); setP('pause');
  };
  const onVoice = (e) => {
    switch (e.type) {
      case 'ready': setMic('listening'); break;
      case 'speech': speaking.current = true; setMic('hearing'); break;
      case 'endspeech': setMic('thinking'); break;
      case 'partial': setCaption({ text: e.text, live: true }); break;
      case 'result': {
        tech.current = 0;
        const g = game.current;
        if (g && phaseRef.current === 'play') {
          const r = judgeStage(g, e.alts || [], e.conf || [], e.ac, e.snr, e.pk);
          setCaption({ text: r.heard, live: false, ok: r.outcome === 'hit' });
          handle(applyStage(g, r, session.current)); // a second callback for the same session is ignored
        }
        again(60);
        break;
      }
      case 'permission': if (e.granted) again(100); else pause('permission'); break;
      case 'error':
        if (e.kind === 'neutral') again(60);
        else if (e.kind === 'busy') again(400);
        else if (e.kind === 'technical') { tech.current += 1; if (tech.current >= 3) pause('technical'); else again(700); }
        else pause(e.kind);
        break;
      default: break;
    }
  };

  useEffect(() => {
    voice.current = createRushVoice((e) => onVoice(e));
    packWarmUp(); // the offline speech engine (if installed) loads now, not on the first word
    const vis = () => { if (document.hidden) pause('hidden'); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); clearTimeout(restartT.current); clearTimeout(tipT.current); voice.current?.destroy(); };
  }, []); // eslint-disable-line

  useEffect(() => {
    if (phase !== 'play') return undefined;
    let raf = 0, last = performance.now();
    const loop = (now) => {
      const g = game.current;
      if (!g || phaseRef.current !== 'play') return;
      handle(tickStage(g, now - last, { hold: speaking.current }));
      last = now;
      setFrame((n) => (n + 1) % 1e6);
      if (!g.over && !g.done) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    listen();
    return () => cancelAnimationFrame(raf);
  }, [phase]); // eslint-disable-line

  useEffect(() => {
    if (phase !== 'count') return undefined;
    if (count <= 0) { sfx('go'); setP('play'); return undefined; }
    const t = setTimeout(() => setCount((c) => c - 1), 700);
    return () => clearTimeout(t);
  }, [phase, count]); // eslint-disable-line

  const start = () => {
    if (nativeAvailable) { try { nativePause(); } catch {} } // the podcast never plays over the game
    sfx('go');
    game.current = newStage(worldId, stageNo, items);
    tech.current = 0; setFx([]); setCaption(null); setTipFlash(null);
    setCount(3); setP('count');
  };

  function finish() {
    clearTimeout(restartT.current);
    voice.current?.stop(); listening.current = false; speaking.current = false;
    const g = game.current;
    const { progress: p, result: res } = recordStage(progress, g);
    onDone(p);
    if (res.perfect + res.close > 0) logActivity('spoken', res.perfect + res.close);
    setResult({ ...res, practise: practiseList(g), next: nextAfter(p, worldId, stageNo), worldDone: stageNo === STAGE_COUNT && res.stars > 0 });
    for (let k = 0; k < res.stars; k++) setTimeout(() => sfx('star'), 350 + k * 380);
    setMic('idle');
    setP('result');
  }

  // One button press = one action: later taps (and taps on other buttons) are ignored once one has been taken.
  const leaving = useRef(false);
  const leave = (fn) => { if (leaving.current) return; leaving.current = true; clearTimeout(restartT.current); voice.current?.stop(); listening.current = false; phaseRef.current = 'left'; fn(); };
  const exit = () => leave(onMap);

  /* ---------- intro ---------- */
  if (phase === 'intro') {
    return (
      <div className="rush rush-intro worlds" data-world={worldId} role="dialog" aria-label={stageTitle(stageNo)}>
        <button className="rush-x" onClick={() => exit()} aria-label="Back to the map"><Icon name="close" /></button>
        <p className="wkicker">{w.name} · {stageTitle(stageNo)}</p>
        <h1 className="rush-title small">{STAGE_NAME[info.type]}</h1>
        <p className="rush-sub">{info.what}</p>
        {sounds.length > 0 && (
          <div className="wtips">
            {sounds.map((s) => <p key={s.sound} className="wtip" dir="rtl" lang="ar">{s.tip}</p>)}
          </div>
        )}
        {[1, 2, 4, 7].includes(stageNo) && (
          <div className="wpreview" aria-label="New in this stage">
            {items.map((it) => <span key={it.key} className="wchip"><b>{it.say}</b><span dir="rtl" lang="ar">{it.ar}</span></span>)}
          </div>
        )}
        {stageNo === 6 && <p className="wnote">The Arabic meaning falls. Say the English word.</p>}
        {(stageNo === 5 || (stageNo === 10 && items.some((i) => i.twin))) && <p className="wnote">Twins fall side by side. Say the <b>glowing</b> word; its twin is a trap.</p>}
        <p className="wsheet-m">{items.length} {stageNo === 7 ? 'phrases' : 'words'} · {LIVES} lives</p>
        {support ? <button className="btn primary big rush-go" onClick={start}>Start</button>
          : <p className="error">Speech recognition isn’t available here. Play in the Sada Android app or in Chrome.</p>}
      </div>
    );
  }

  /* ---------- result ---------- */
  if (phase === 'result' && result) {
    const r = result;
    return (
      <div className="rush rush-over worlds" data-world={worldId} role="dialog" aria-label="Stage result">
        <button className="rush-x" onClick={() => exit()} aria-label="Back to the map"><Icon name="close" /></button>
        <p className="wkicker">{w.name} · {stageTitle(stageNo)}</p>
        {r.finished ? <ResultStars n={r.stars} /> : <p className="duel-result opp">Out of lives</p>}
        {r.worldDone && <p className="rush-newbest">{w.name} complete!</p>}
        {r.finished && r.stars === 0 && <p className="rush-sub">At least 60% accuracy earns the first star.</p>}
        <div className="rush-stats">
          <div><b>{Math.round(r.accuracy * 100)}%</b><span>Accuracy</span></div>
          <div><b>{r.perfect}</b><span>Perfect</span></div>
          <div><b>{r.close}</b><span>Close</span></div>
          <div><b>{r.lost + r.wrong}</b><span>Missed</span></div>
        </div>
        <p className="rush-sub">Score {r.score} · best combo {r.bestCombo}</p>
        {r.practise.length > 0 && (
          <section className="rush-practise">
            <p className="label">Practise these</p>
            {r.practise.slice(0, 10).map((p) => (
              <div key={p.key} className="rush-p">
                <button className="rush-say" onClick={() => speakOnce(p.en)} aria-label={`Hear ${p.en}`}><span>{p.en}</span><Icon name="speaker" size={20} /></button>
                <span className="wpar" dir="rtl" lang="ar">{p.ar}</span>
                <p className="fine">{OUT_LABEL[p.out] || ''}</p>
                {spec.tips && p.tip && <p className="fine" dir="rtl" lang="ar">{p.tip}</p>}
              </div>
            ))}
          </section>
        )}
        {r.next && <button className="btn primary big rush-go" onClick={() => leave(onNext)}>{r.next.stageNo === 1 ? `Next world: ${world(r.next.worldId).name}` : 'Next stage'}</button>}
        <button className={`btn big wide ${r.next ? 'duel-alt' : 'primary rush-go'}`} onClick={() => leave(onRetry)}>Try again</button>
        <button className="btn ghost wide" onClick={() => exit()}>Back to the map</button>
      </div>
    );
  }

  /* ---------- play ---------- */
  const g = game.current;
  const slow = g && g.t < g.slowUntil;
  const resolved = g ? g.total - g.queue.length - g.words.filter((x) => !x.decoy).length : 0;
  return (
    <div className={`rush rush-play worlds${shake ? ' shake' : ''}${slow ? ' slow' : ''}`} data-world={worldId} role="application" aria-label={stageTitle(stageNo)}>
      <header className="rush-hud">
        <Hearts lives={g?.lives ?? LIVES} max={LIVES} />
        <span className="rush-score">{g?.score ?? 0}</span>
        <span className="rush-meta"><span className="rush-wave">{resolved}/{g?.total ?? items.length}</span><span className="rush-wave">{STAGE_NAME[info.type]}</span></span>
        <button className="rush-pause" onClick={() => pause('user')} aria-label="Pause"><Icon name="pause" size={20} /></button>
      </header>
      <div className="wstagebar"><i style={{ width: `${(resolved / (g?.total || 1)) * 100}%` }} /></div>

      <div className="rush-field" ref={fieldRef}>
        {slow && <div className="rush-slowbar" style={{ width: `${((g.slowUntil - g.t) / SLOW_MS) * 100}%` }} />}
        {phase === 'count' && <div className="rush-count" key={count}>{count || 'Go!'}</div>}
        {g?.words.map((x) => {
          const it = x.item;
          const text = x.decoy ? x.word : it.show;
          const arabicMain = !x.decoy && it.recall;
          return (
            <FallWord key={x.id} x={laneX(x.lane)} y={x.y} h={fieldH}
              cls={`${x.decoy ? 'decoy' : x.kind}${!x.decoy && it.twin ? ' glow' : ''}${sizeCls(text)}${arabicMain ? ' ar' : ''}`}
              danger={x.y > 0.82 && !x.decoy} wiggle={wiggle.current.id === x.id && performance.now() < wiggle.current.until}>
              <span dir={arabicMain ? 'rtl' : 'ltr'} lang={arabicMain ? 'ar' : 'en'}>{text}</span>
              {!x.decoy && !arabicMain && spec.arabic === 'below' && <small dir="rtl" lang="ar">{it.ar}</small>}
            </FallWord>
          );
        })}
        <FxLayer fx={fx} />
        <div className="rush-ground" />
      </div>

      {tipFlash && <p className="wtip flash" dir="rtl" lang="ar" role="status">{tipFlash}</p>}
      <footer className={`rush-mic ${mic}`}>
        <span className="rush-dot" />
        <span className="rush-cap">
          {caption?.text ? <span className={caption.live ? 'live' : caption.ok ? 'ok' : 'no'}>“{caption.text}”</span>
            : phase === 'count' ? 'Get ready…' : mic === 'listening' ? 'Listening… say a word' : mic === 'thinking' ? 'Checking…' : mic === 'hearing' ? 'Hearing you…' : 'Starting the microphone…'}
        </span>
      </footer>

      {phase === 'pause' && (
        <div className="rush-overlay">
          <div className="rush-card">
            <p className="h3">{PAUSE_TEXT[pauseWhy]?.[0]}</p>
            <p className="muted">{PAUSE_TEXT[pauseWhy]?.[1]}</p>
            <button className="btn primary big" onClick={() => { tech.current = 0; setP('play'); }}>{pauseWhy === 'user' || pauseWhy === 'hidden' ? 'Resume' : 'Try again'}</button>
            <button className="btn ghost wide" onClick={() => exit()}>Leave the stage</button>
          </div>
        </div>
      )}
    </div>
  );
}
