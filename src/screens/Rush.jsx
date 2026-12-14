import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, gradeWord, logActivity } from '../lib/store.js';
import { speakOnce } from '../lib/speech.js';
import { nativeAvailable, nativePause } from '../lib/native.js';
import { Icon } from '../ui.jsx';
import {
  newGame, tick, applySpeech, judge, summary, savedForRush, multiplier, loadRushStats, recordRush, saveRushStats, LIVES, SLOW_MS, unclearText,
} from '../lib/rush.js';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import SpeechCheck from './SpeechCheck.jsx';
import { devMode } from '../lib/nav.js';
import SpeechPackPanel from '../components/SpeechPackPanel.jsx';
import AccuracyPackPanel from '../components/AccuracyPackPanel.jsx';
import CrashReportCard, { crashStep } from '../components/CrashReportCard.jsx';
import { listenCandidates } from '../lib/pronounce.js';
import { packWarmUp, packStatus } from '../lib/speechPack.js';
import { laneX, useFieldHeight, FallWord, FxLayer, Hearts, sizeCls } from '../components/RushField.jsx';

/* small sound effects (Web Audio, no files) */
let ac = null;
function sfx(kind) {
  try {
    if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; ac = new C(); }
    if (ac.state === 'suspended') ac.resume();
    const notes = {
      perfect: [[880, 0.07], [1320, 0.12]], good: [[660, 0.1]], wrong: [[180, 0.18, 'sawtooth']],
      lost: [[220, 0.12, 'square'], [140, 0.2, 'square']], wave: [[523, 0.08], [659, 0.08], [784, 0.16]],
      gold: [[1046, 0.08], [1568, 0.2]], go: [[740, 0.12]],
    }[kind] || [];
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
  hidden: ['Paused', 'The game pauses when you leave it.'],
  technical: ['Sada can’t hear you right now', 'The speech service didn’t answer. Check your internet connection, then try again. Nothing was counted against you.'],
  permission: ['Microphone needed', 'Allow the microphone for Sada to play. Nothing was counted against you.'],
  unavailable: ['English speech recognition isn’t available', 'Install or enable English (US) in your phone’s speech recognition settings, then try again.'],
};

export default function Rush({ onClose }) {
  const s = useStore();
  const saved = useMemo(() => savedForRush(s.words), []); // eslint-disable-line
  const support = useMemo(() => rushVoiceSupport(), []);
  const [phase, setPhase] = useState('intro');
  const [pauseWhy, setPauseWhy] = useState('user');
  const [count, setCount] = useState(3);
  const [, setFrame] = useState(0);
  const [mic, setMic] = useState('idle');
  const [caption, setCaption] = useState(null);
  const [fx, setFx] = useState([]);
  const [shake, setShake] = useState(false);
  const [result, setResult] = useState(null);
  const [stats, setStats] = useState(() => loadRushStats());

  const game = useRef(null);
  const voice = useRef(null);
  const phaseRef = useRef('intro');
  const listening = useRef(false);
  const speaking = useRef(false);
  const tech = useRef(0);
  const level = useRef(0);
  const restartT = useRef(null);
  const fxId = useRef(1);
  const session = useRef(0);               // one listening session = at most one answer
  const wiggle = useRef({ id: null, until: 0 });
  const [fieldRef, fieldH] = useFieldHeight();

  const setP = (p) => { phaseRef.current = p; setPhase(p); };

  const addFx = (word, text, cls) => {
    const id = fxId.current++;
    const lanes = game.current?.lanes || 3;
    const x = word ? Math.max(26, Math.min(74, laneX(word.lane, lanes))) : 50;
    const y = word ? Math.min(1, word.y) : 0.5;
    const ghost = word && cls !== 'wrong' ? { x: laneX(word.lane, lanes), text: word.word, kind: word.kind } : null;
    setFx((f) => [...f.slice(-6), { id, x, y, text, cls, ghost }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 950);
  };
  const flash = (kind, label) => {
    const id = fxId.current++;
    setFx((f) => [...f.slice(-6), { id, flash: kind, label }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 950);
  };

  const handle = (events) => {
    for (const e of events) {
      if (e.type === 'hit') {
        const special = e.word.kind === 'gold' ? ' · slow time!' : e.word.kind === 'heart' ? ' · +1 ♥' : '';
        const label = e.grade === 'perfect' ? 'Perfect' : (e.note === 'puff' || e.tip === 'puff') ? 'Close · add a puff of air' : e.note === 'close' ? `Close (heard “${e.heardAs}”)` : 'Good';
        addFx(e.word, `+${e.points} ${label}${special}`, e.grade);
        sfx(e.word.kind === 'gold' ? 'gold' : e.grade === 'perfect' ? 'perfect' : 'good');
        if (e.word.kind === 'gold') flash('gold', 'Slow time');
        else if (e.word.kind === 'heart') flash('heart');
        if (game.current?.combo === 8) flash('fever', 'Fever ×2');
      } else if (e.type === 'wrong') {
        addFx(null, `Heard “${e.heard}” · −${e.penalty}`, 'wrong');
        wiggle.current = { id: e.word?.id, until: performance.now() + 420 };
        setShake(true); setTimeout(() => setShake(false), 380); sfx('wrong');
      } else if (e.type === 'unclear') {
        addFx(null, unclearText(e), 'unclear');
      } else if (e.type === 'lost') {
        addFx({ ...e.word, y: 1 }, `Missed “${e.word.word}”`, 'lost'); sfx('lost');
      } else if (e.type === 'wave') {
        sfx('wave');
      } else if (e.type === 'over') {
        finish();
      }
    }
  };

  /* ---------- voice loop ---------- */
  const listen = () => {
    if (phaseRef.current !== 'play' || listening.current || !voice.current) return;
    listening.current = true;
    session.current += 1;
    // the Sada engine scores the audio against each word on screen and its twins (pen / ben)
    voice.current.start({
      candidates: listenCandidates((game.current?.words || []).map((w) => ({ id: w.id, word: w.word }))),
      // Judge v4: the words on screen when the answer comes (asked only when Judge v3.1 is not sure)
      judgeTargets: () => ({ targets: (game.current?.words || []).map((w) => ({ id: w.id, word: w.word })), rivals: [] }),
    });
  };
  const again = (ms) => {
    listening.current = false; speaking.current = false;
    clearTimeout(restartT.current);
    restartT.current = setTimeout(listen, ms);
  };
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
      case 'level': level.current = e.v; break;
      case 'partial': setCaption({ text: e.text, live: true }); break;
      case 'result': {
        tech.current = 0;
        const g = game.current;
        if (g && phaseRef.current === 'play') {
          const r = judge(g.words.map((w) => ({ id: w.id, word: w.word })), e.alts || [], e.conf || [], { acoustic: e.ac, snr: e.snr, phonemes: e.pk });
          setCaption({ text: r.heard, live: false, ok: r.outcome === 'hit' });
          handle(applySpeech(g, r, session.current)); // a second callback for the same session is ignored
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
    return () => { document.removeEventListener('visibilitychange', vis); clearTimeout(restartT.current); voice.current?.destroy(); };
  }, []); // eslint-disable-line

  /* ---------- game loop ---------- */
  useEffect(() => {
    if (phase !== 'play') return undefined;
    let raf = 0, last = performance.now();
    const loop = (now) => {
      const g = game.current;
      if (!g || phaseRef.current !== 'play') return;
      handle(tick(g, now - last, { hold: speaking.current }));
      last = now;
      setFrame((n) => (n + 1) % 1e6);
      if (!g.over) raf = requestAnimationFrame(loop);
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
    game.current = newGame({ saved, level: s.profile?.level || 'A2' });
    tech.current = 0; setFx([]); setCaption(null); setResult(null);
    setCount(3); setP('count');
  };

  const resume = () => { tech.current = 0; setP('play'); };

  function finish() {
    clearTimeout(restartT.current);
    voice.current?.stop(); listening.current = false; speaking.current = false;
    const g = game.current;
    const sum = summary(g);
    for (const gr of sum.grades) gradeWord(gr.id, gr.quality, 'rush');
    if (sum.perfect + sum.good > 0) logActivity('spoken', sum.perfect + sum.good);
    const prev = loadRushStats();
    const next = recordRush(prev, sum);
    saveRushStats(next); setStats(next);
    setResult({ ...sum, newBest: sum.score > (prev.best || 0) && sum.score > 0 });
    setMic('idle');
    setP('over');
  }

  const quit = () => { clearTimeout(restartT.current); voice.current?.stop(); onClose(); };

  /* ---------- screens ---------- */
  if (phase === 'check') return <SpeechCheck onClose={() => setPhase('intro')} />;

  if (phase === 'intro') {
    return (
      <div className="rush rush-intro" role="dialog" aria-label="Speaking Rush">
        <button className="rush-x" onClick={quit} aria-label="Close"><Icon name="close" /></button>
        <div className="rush-demo" aria-hidden="true">
          <span className="rw plain" style={{ left: '22%', animationDelay: '0s' }}>very</span>
          <span className="rw gold" style={{ left: '55%', animationDelay: '-1.4s' }}>people</span>
          <span className="rw plain" style={{ left: '80%', animationDelay: '-2.6s' }}>think</span>
        </div>
        <h1 className="rush-title">Speaking Rush</h1>
        <p className="rush-sub">Say each word before it lands.</p>
        <ul className="rush-how">
          <li><b>Say it clearly</b> and the word bursts. Say it early for more points.</li>
          <li><b>Perfect</b> = Sada heard exactly your word. <b>Close</b> = almost (like “sheep” for “ship”).</li>
          <li><b className="gold-t">Gold</b> words slow time, <b className="heart-t">♥</b> words heal, your tricky words count double.</li>
          <li>Wrong word: −30 and your combo breaks. Wrong again on the same word: −15, then −5. Noise or a glitch never costs you anything.</li>
        </ul>
        <p className="rush-src">{saved.length ? `${saved.length} of your words + Sada’s sound-practice words` : 'Sada’s sound-practice words. Save words to play with your own.'}</p>
        {stats.best > 0 && <p className="rush-best">Best score <b>{stats.best}</b></p>}
        {support ? (
          <button className="btn primary big rush-go" onClick={start}>Start</button>
        ) : (
          <p className="error">Speech recognition isn’t available here. Play in the Sada Android app or in Chrome.</p>
        )}
        <p className="fine">{(() => { const ps = packStatus(); return ps.state === 'ready' && ps.engine !== 'android'
          ? 'Listens with Sada’s offline speech engine, on this phone. Your voice never leaves the phone and is not stored.'
          : 'Uses your phone’s speech recognition (free). Your voice is handled by the phone’s speech service, not stored by Sada.'; })()}</p>
        <CrashReportCard />
        <SpeechPackPanel compact />
        <AccuracyPackPanel compact />
        {support && devMode() && <button className="rush-check-link" onClick={() => { crashStep('tap: speech check link'); setPhase('check'); }}>Speech check: how well does this phone understand you?</button>}
      </div>
    );
  }

  if (phase === 'over' && result) {
    const r = result;
    return (
      <div className="rush rush-over" role="dialog" aria-label="Results">
        <button className="rush-x" onClick={quit} aria-label="Close"><Icon name="close" /></button>
        {r.newBest && <p className="rush-newbest">New best!</p>}
        <p className="rush-final">{r.score}</p>
        <p className="rush-sub">Wave {r.wave} · best combo {r.bestCombo}</p>
        <div className="rush-stats">
          <div><b>{r.perfect}</b><span>Perfect</span></div>
          <div><b>{r.good}</b><span>Close</span></div>
          <div><b>{r.wrong + r.lost}</b><span>Missed</span></div>
          <div><b>{r.accuracy}%</b><span>Accuracy</span></div>
        </div>
        {r.practise.length > 0 && (
          <section className="rush-practise">
            <p className="label">Practise these</p>
            {r.practise.slice(0, 8).map((p) => (
              <div key={p.word} className="rush-p">
                <button className="rush-say" onClick={() => speakOnce(p.word)} aria-label={`Hear ${p.word}`}>
                  <span>{p.word}</span><Icon name="speaker" size={20} />
                </button>
                {p.tip && <p className="fine">{p.tip}</p>}
              </div>
            ))}
          </section>
        )}
        <button className="btn primary big rush-go" onClick={start}>Play again</button>
        <button className="btn ghost wide" onClick={quit}>Done</button>
      </div>
    );
  }

  const g = game.current;
  const slow = g && g.t < g.slowUntil;
  const fever = g && g.combo >= 8;
  return (
    <div className={`rush rush-play${shake ? ' shake' : ''}${slow ? ' slow' : ''}${fever ? ' fever' : ''}`} role="application" aria-label="Speaking Rush game">
      <header className="rush-hud">
        <Hearts lives={g?.lives ?? LIVES} max={LIVES} />
        <span className="rush-score">{g?.score ?? 0}</span>
        <span className="rush-meta">
          {g && g.combo >= 2 && <b className={`rush-combo${fever ? ' hot' : ''}`} key={g.combo}>×{multiplier(g.combo)} · {g.combo}</b>}
          <span className="rush-wave">Wave {g?.wave ?? 1}</span>
        </span>
        <button className="rush-pause" onClick={() => pause('user')} aria-label="Pause"><Icon name="pause" size={20} /></button>
      </header>

      <div className="rush-field" ref={fieldRef}>
        {slow && <div className="rush-slowbar" style={{ width: `${((g.slowUntil - g.t) / SLOW_MS) * 100}%` }} />}
        {g && g.t < g.bannerUntil && g.wave > 1 && <div className="rush-banner">Wave {g.wave}</div>}
        {phase === 'count' && <div className="rush-count" key={count}>{count || 'Go!'}</div>}
        {g?.words.map((w) => (
          <FallWord key={w.id} x={laneX(w.lane, g.lanes)} y={w.y} h={fieldH} cls={`${w.kind}${sizeCls(w.word)}`}
            danger={w.y > 0.82} wiggle={wiggle.current.id === w.id && performance.now() < wiggle.current.until}>
            {w.kind === 'heart' && <em>♥ </em>}{w.word}
          </FallWord>
        ))}
        <FxLayer fx={fx} />
        <div className="rush-ground" />
      </div>

      <footer className={`rush-mic ${mic}`}>
        <span className="rush-dot" style={{ transform: `scale(${1 + (mic === 'hearing' ? level.current : 0) * 0.8})` }} />
        <span className="rush-cap">
          {caption?.text ? <span className={caption.live ? 'live' : caption.ok ? 'ok' : 'no'}>“{caption.text}”</span>
            : mic === 'listening' ? 'Listening… say a word' : mic === 'thinking' ? 'Checking…' : mic === 'hearing' ? 'Hearing you…' : 'Starting the microphone…'}
        </span>
      </footer>

      {phase === 'pause' && (
        <div className="rush-overlay">
          <div className="rush-card">
            <p className="h3">{PAUSE_TEXT[pauseWhy]?.[0]}</p>
            <p className="muted">{PAUSE_TEXT[pauseWhy]?.[1]}</p>
            <button className="btn primary big" onClick={resume}>{pauseWhy === 'user' || pauseWhy === 'hidden' ? 'Resume' : 'Try again'}</button>
            <button className="btn ghost wide" onClick={finish}>End game</button>
          </div>
        </div>
      )}
    </div>
  );
}
