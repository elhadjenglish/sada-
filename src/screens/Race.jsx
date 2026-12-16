// سباق الكلام (Speak Race), solo prototype. The fennec runs by itself; say the word on a rock to break it, say an
// Arabic rock's word in English, and say a sentence in order to build a bridge. A rock that reaches you freezes you
// for 2 s. Judging is Sada's usual judge (pronounce.evaluate); the game logic is in lib/race.js.
import React, { useEffect, useRef, useState } from 'react';
import { useStore, logActivity } from '../lib/store.js';
import { nativeAvailable, nativePause } from '../lib/native.js';
import { speakOnce } from '../lib/speech.js';
import { Icon } from '../ui.jsx';
import { Avatar } from '../components/Person.jsx';
import { OPTIONS, LABELS, loadAvatar, saveAvatar } from '../lib/avatar.js';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import { listenCandidates } from '../lib/pronounce.js';
import { packWarmUp } from '../lib/speechPack.js';
import { newRace, advance, applyAnswer, active, targetsFor, raceStars, loadRaceBest, saveRaceBest, FREEZE_MS } from '../lib/race.js';
import { flagOf } from '../lib/duelFace.js';

export const RUNNER_X = 96;   // px from the left where the runner's nose meets a rock
const GAP_W = 150;     // px width of a bridge gap

let ac = null;
export function sfx(kind) {
  try {
    if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; ac = new C(); }
    if (ac.state === 'suspended') ac.resume();
    const notes = { break: [[660, 0.06], [990, 0.1]], plank: [[523, 0.07]], bridge: [[523, 0.08], [659, 0.08], [784, 0.14]],
      smash: [[140, 0.2, 'sawtooth']], wrong: [[200, 0.14, 'square']], go: [[740, 0.12]], win: [[523, 0.1], [659, 0.1], [784, 0.1], [1046, 0.28]] }[kind] || [];
    let t = ac.currentTime;
    for (const [f, d, type] of notes) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.02); t += d * 0.8;
    }
  } catch {}
}
export const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch {} };
export const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export default function Race({ onClose, onDuel }) {
  const s = useStore();
  const support = useRef(rushVoiceSupport()).current;
  const [phase, setPhase] = useState('intro'); // intro | count | play | pause | over
  const phaseRef = useRef('intro');
  const setP = (p) => { phaseRef.current = p; setPhase(p); };
  const [count, setCount] = useState(3);
  const [, setFrame] = useState(0);
  const [mic, setMic] = useState('idle');
  const [caption, setCaption] = useState(null);
  const [fx, setFx] = useState([]);
  const [pauseWhy, setPauseWhy] = useState('');
  const [best, setBest] = useState(loadRaceBest());
  const [newBest, setNewBest] = useState(false);
  const [look, setLook] = useState(loadAvatar);
  const race = useRef(null);
  const voice = useRef(null);
  const listening = useRef(false);
  const speaking = useRef(false);
  const restartT = useRef(0);
  const tech = useRef(0);
  const activeKey = useRef('');
  const session = useRef(0);
  const seen = useRef(new Set());
  const clockT = useRef(0);

  const addFx = (text, kind, x = RUNNER_X + 40) => {
    const id = Math.random().toString(36).slice(2);
    setFx((f) => [...f.slice(-5), { id, text, kind, x }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 1300);
  };

  /* ---------- voice ---------- */
  const listen = () => {
    if (phaseRef.current !== 'play' || listening.current || !voice.current || !race.current) return;
    listening.current = true;
    session.current += 1;
    const targets = targetsFor(race.current);
    activeKey.current = targets.map((t) => `${t.id}:${t.word}`).join('|');
    voice.current.start({
      candidates: listenCandidates(targets.map((t) => ({ id: t.id, word: t.word }))),
      judgeTargets: () => ({ targets: targetsFor(race.current || { obstacles: [] }).filter((t) => t.id[0] === 'r'), rivals: [] }),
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

  const onEvents = (evs) => {
    for (const e of evs) {
      const x = e.o ? RUNNER_X + (e.o.at - race.current.x) : RUNNER_X + 40;
      if (e.type === 'break') { sfx('break'); buzz(25); addFx(e.grade === 'perfect' ? 'ممتاز!' : 'قريب', e.grade, x); if (e.tip) addFx(e.tip, 'tip', x); }
      else if (e.type === 'plank') { sfx('plank'); addFx(`+${e.n}`, 'perfect', x); }
      else if (e.type === 'bridge') { sfx('bridge'); addFx('الجسر جاهز!', 'perfect', x); }
      else if (e.type === 'order') { addFx('ليس هذه الكلمة بعد', 'wrong', x); }
      else if (e.type === 'wrong') { sfx('wrong'); addFx(`سمعتُ «${e.heard}»`, 'wrong'); }
      else if (e.type === 'unclear') { addFx('لم أسمع جيداً، أعد', 'unclear'); }
      else if (e.type === 'smash') { sfx('smash'); buzz(120); addFx('تجمّدت!', 'smash', RUNNER_X + 20); }
      else if (e.type === 'finish') finish();
    }
  };

  const onVoice = (e) => {
    switch (e.type) {
      case 'ready': setMic('listening'); break;
      case 'speech': speaking.current = true; setMic('hearing'); break;
      case 'endspeech': setMic('thinking'); break;
      case 'partial': setCaption({ text: e.text, live: true }); break;
      case 'result': {
        tech.current = 0;
        const r = race.current;
        if (r && phaseRef.current === 'play' && !seen.current.has(session.current)) {
          seen.current.add(session.current);
          const alts = e.alts || [];
          setCaption({ text: alts[0] || '', live: false });
          onEvents(applyAnswer(r, { alts, conf: e.conf, ac: e.ac, snr: e.snr, pk: e.pk }));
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
    packWarmUp();
    const vis = () => { if (document.hidden) pause('hidden'); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); clearTimeout(restartT.current); voice.current?.destroy(); };
  }, []); // eslint-disable-line

  /* ---------- loop ---------- */
  useEffect(() => {
    if (phase !== 'play') return undefined;
    let raf = 0, last = performance.now();
    const loop = (now) => {
      const r = race.current;
      if (!r || phaseRef.current !== 'play') return;
      clockT.current += Math.min(64, now - last);
      onEvents(advance(r, clockT.current));
      last = now;
      // a new rock or bridge on screen: listen again for its words (unless the learner is mid-word)
      const key = targetsFor(r).map((t) => `${t.id}:${t.word}`).join('|');
      if (key !== activeKey.current && listening.current && !speaking.current) {
        voice.current?.stop(); listening.current = false; listen();
      }
      setFrame((n) => (n + 1) % 1e6);
      if (!r.over) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    listen();
    return () => cancelAnimationFrame(raf);
  }, [phase]); // eslint-disable-line

  useEffect(() => {
    if (phase !== 'count') return undefined;
    if (count <= 0) { sfx('go'); setP('play'); return undefined; }
    const t = setTimeout(() => setCount((c) => c - 1), 750);
    return () => clearTimeout(t);
  }, [phase, count]); // eslint-disable-line

  const start = () => {
    if (nativeAvailable) { try { nativePause(); } catch {} }
    race.current = newRace(Date.now());
    clockT.current = 0;
    seen.current = new Set(); tech.current = 0; setFx([]); setCaption(null); setNewBest(false);
    setCount(3); setP('count');
  };

  function finish() {
    clearTimeout(restartT.current);
    voice.current?.stop(); listening.current = false;
    const r = race.current;
    sfx('win');
    const nb = saveRaceBest(r.t);
    setNewBest(nb); setBest(loadRaceBest());
    try { logActivity(); } catch {}
    setP('over');
  }

  const close = () => { clearTimeout(restartT.current); voice.current?.stop(); onClose(); };

  /* ---------- screens ---------- */
  if (!support) {
    return (
      <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        <div className="race-panel"><p className="h2">سباق الكلام</p><p>هذا الهاتف لا يدعم الاستماع. ثبّت حزمة الكلام من «تكلّم» ثم عد.</p></div>
      </div>
    );
  }

  if (phase === 'wardrobe') {
    return <Wardrobe look={look} onChange={(l) => setLook(saveAvatar(l))} onDone={() => setP('intro')} />;
  }

  if (phase === 'intro') {
    return (
      <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        <div className="race-panel">
          <div className="race-hero" aria-hidden="true"><Avatar look={look} mode="idle" size={130} /></div>
          <p className="race-title">سباق الكلام <span className="race-beta">تجريبي</span></p>
          <ul className="race-rules">
            <li><span className="race-rule-ico rock" aria-hidden="true" /> صخرة عليها كلمة: قلها لتكسرها.</li>
            <li><span className="race-rule-ico rock ar" aria-hidden="true" /> صخرة بالعربية: قل معناها بالإنجليزية.</li>
            <li><span className="race-rule-ico plank" aria-hidden="true" /> جسر ناقص: قل الجملة بالترتيب، كل كلمة لوح.</li>
            <li><span className="race-rule-ico ice" aria-hidden="true" /> إن وصلتك الصخرة تتجمّد ثانيتين.</li>
          </ul>
          <button className="btn ghost wide race-dress" onClick={() => setP('wardrobe')}>غيّر شخصيتك</button>
          {onDuel && <button className="btn ghost wide race-dress" onClick={() => { voice.current?.stop(); onDuel(); }}>سابق لاعباً آخر</button>}
          {best > 0 && <p className="small race-best">أفضل وقت لك: {mmss(best)}</p>}
          <button className="btn big wide race-go" onClick={start}>ابدأ السباق</button>
        </div>
      </div>
    );
  }

  const r = race.current;
  if (phase === 'over' && r) {
    const stars = raceStars(r);
    return (
      <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        <div className="race-panel">
          <div className="race-hero" aria-hidden="true"><Avatar look={look} mode="cheer" size={130} /></div>
          <p className="race-title">وصلت!</p>
          <p className="race-stars" aria-label={`${stars} من 3 نجوم`}>{[1, 2, 3].map((i) => <span key={i} className={i <= stars ? 'on' : ''}>★</span>)}</p>
          <div className="race-stat-row">
            <span><b>{mmss(r.t)}</b><small>الوقت{newBest ? ' · رقم جديد!' : ''}</small></span>
            <span><b>{r.stats.perfect + r.stats.close}</b><small>صخور كسرتها</small></span>
            <span><b>{r.stats.hits}</b><small>مرات التجمّد</small></span>
          </div>
          {r.missed.length > 0 && (
            <div className="race-missed">
              <p className="h3">كلمات فاتتك</p>
              <ul>
                {r.missed.map((m, i) => (
                  <li key={i}>
                    <button className="race-say" onClick={() => speakOnce(m.en)} aria-label={`استمع إلى ${m.en}`}><Icon name="speaker" size={18} /></button>
                    <span className="race-missed-en" dir="ltr" lang="en">{m.en}</span><span className="muted">{m.ar}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button className="btn big wide race-go" onClick={start}>سباق جديد</button>
          <button className="btn ghost wide" onClick={close}>رجوع</button>
        </div>
      </div>
    );
  }

  return (
    <Track r={r} look={look} fx={fx} caption={caption} mic={mic} onMenu={() => pause('menu')}>
      {phase === 'count' && <div className="race-count" key={count}>{count || 'انطلق!'}</div>}
      {phase === 'pause' && (
        <div className="race-overlay ar-ui" dir="rtl" lang="ar">
          <div className="race-panel">
            <p className="h2">{pauseWhy === 'permission' ? 'نحتاج إذن الميكروفون' : pauseWhy === 'technical' ? 'تعذّر الاستماع' : 'متوقف مؤقتاً'}</p>
            <button className="btn big wide race-go" onClick={() => { tech.current = 0; setP('play'); }}>تابع</button>
            <button className="btn ghost wide" onClick={close}>خروج</button>
          </div>
        </div>
      )}
    </Track>
  );
}

/** The race on screen: sky, ground, rocks, bridges, the finish flag, your runner and, in a race duel, your opponent. */
export function Track({ r, look, fx = [], caption, mic, onMenu, opp = null, weapon = null, shots = [], incoming = 0, children }) {
  const x = r ? r.x : 0;
  const frozen = r && r.t < r.frozenUntil;
  const freezeLeft = frozen ? (r.frozenUntil - r.t) / FREEZE_MS : 0;
  const onScreen = r ? r.obstacles.filter((o) => o.at - x < 460 && o.at - x > -260) : [];
  const bridge = r ? active(r).find((o) => o.kind === 'bridge') : null;

  return (
    <div className={`race race-play${frozen ? ' frozen' : ''}`} role="application" aria-label="سباق الكلام">
      <div className="race-sky" aria-hidden="true">
        <i className="race-sun" />
        <i className="race-dunes far" style={{ transform: `translate3d(${-(x * 0.15) % 400}px,0,0)` }} />
        <i className="race-dunes near" style={{ transform: `translate3d(${-(x * 0.4) % 400}px,0,0)` }} />
      </div>

      <header className="race-hud ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={onMenu} aria-label={opp ? 'خروج' : 'إيقاف مؤقت'}><Icon name={opp ? 'close' : 'pause'} /></button>
        <div className="race-progress" role="progressbar" aria-label="المسافة" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((x / (r?.finish || 1)) * 100)}>
          <i style={{ transform: `scaleX(${x / (r?.finish || 1)})` }} />
          {opp && <b className="race-progress-opp" style={{ right: `calc(${Math.min(1, opp.x / (r?.finish || 1)) * 100}% - 7px)` }} aria-hidden="true" />}
        </div>
        <span className="race-time">{mmss(r?.t || 0)}</span>
      </header>

      {incoming > 0 && <div className="race-incoming" dir="rtl" lang="ar" role="alert"><Icon name="flame" size={18} fill /> قفص قادم من {opp?.name || 'منافسك'}!</div>}
      <div className="race-world">
        {opp && <div className="race-lane-back" style={{ backgroundPosition: `${-x}px 0` }} aria-hidden="true" />}
        <div className="race-ground" style={{ backgroundPosition: `${-x}px 0` }} />
        {onScreen.map((o) => {
          const sx = RUNNER_X + (o.at - x);
          if (o.kind === 'bridge') {
            const left = sx - 12;
            return (
              <div key={o.id} className={`race-gap${o.done ? ' done' : ''}`} style={{ transform: `translate3d(${left}px,0,0)`, width: GAP_W }}>
                <div className="race-planks">
                  {o.words.map((w, i) => <span key={i} className={`race-plank${i < o.built ? ' on' : ''}`} dir="ltr" lang="en">{i < o.built ? w : ''}</span>)}
                </div>
              </div>
            );
          }
          if (o.state === 'smashed') return null;
          const spin = ((o.at - x) / 30) * 57.3;
          return (
            <div key={o.id} className={`race-rock-wrap${o.state === 'broken' ? ' broken' : ''}`} style={{ transform: `translate3d(${sx}px,0,0)` }}>
              {o.state === 'idle' && <span className={`race-label${o.kind === 'rockAr' ? ' ar' : ''}`} dir={o.kind === 'rockAr' ? 'rtl' : 'ltr'} lang={o.kind === 'rockAr' ? 'ar' : 'en'}>{o.show}</span>}
              <span className="race-rock" style={{ transform: `rotate(${-spin}deg)` }}><i /><i /><i /></span>
              {o.state === 'broken' && <span className="race-shards" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} style={{ '--a': `${i * 60 + 15}deg` }} />)}</span>}
            </div>
          );
        })}
        {r && r.finish - x < 460 && <div className="race-flag" style={{ transform: `translate3d(${RUNNER_X + r.finish - x}px,0,0)` }} aria-hidden="true" />}
        {opp && <Opponent opp={opp} myX={x} />}
        <div className={`race-runner${frozen ? ' ice' : ''}${r?.waiting ? ' wait' : ''}`} style={{ left: RUNNER_X - 100 }}>
          <Avatar look={look} mode={frozen || r?.cage ? 'frozen' : r?.waiting ? 'idle' : 'run'} size={look.kind === 'human' ? 100 : 112} />
          {frozen && <span className="race-ice" style={{ opacity: 0.4 + 0.6 * freezeLeft }} aria-hidden="true" />}
          {r?.cage && <span className="race-cage drop" aria-hidden="true"><i /><i /><i /><i /></span>}
        </div>
        {r?.cage && (
          <div className="race-cage-word" style={{ left: RUNNER_X - 50 }} dir="rtl" lang="ar">
            <span>قل لتخرج:</span>
            <b dir={r.cage.isAr ? 'rtl' : 'ltr'} lang={r.cage.isAr ? 'ar' : 'en'}>{r.cage.show}</b>
            <i key={r.cage.at} style={{ animationDuration: `${Math.max(0, r.cage.until - r.t)}ms` }} />
          </div>
        )}
        {shots.map((sh) => <span key={sh.id} className="race-shot" style={{ '--dx': `${Math.max(40, Math.min(330, RUNNER_X + sh.dx)) - RUNNER_X}px` }} aria-hidden="true"><i /><i /><i /></span>)}
        {fx.map((f) => <span key={f.id} className={`race-fx ${f.kind}`} style={{ left: Math.max(16, Math.min(300, f.x)) }} dir="auto">{f.text}</span>)}
      </div>

      {bridge && (
        <div className="race-sentence ar-ui" dir="rtl" lang="ar">
          <p className="small">ابنِ الجسر: قل الجملة بالترتيب <span className="muted">({bridge.ar})</span></p>
          <div className="race-chips" dir="ltr" lang="en">
            {usedChips(bridge).map((c, i) => <span key={i} className={`race-chip${c.used ? ' used' : ''}`}>{c.w}</span>)}
          </div>
        </div>
      )}

      {weapon && (
        <button className={`race-weapon${weapon.charge >= weapon.max ? ' ready' : ''}`} onClick={weapon.onFire} disabled={weapon.charge < weapon.max}
          dir="rtl" lang="ar" aria-label={weapon.charge >= weapon.max ? 'أطلق القفص على منافسك' : `القفص يمتلئ: ${weapon.charge} من ${weapon.max}`}>
          <span className="race-weapon-cage" aria-hidden="true"><i /><i /><i /></span>
          <span className="race-weapon-text">{weapon.charge >= weapon.max ? 'أطلق القفص!' : 'القفص'}</span>
          <span className="race-pips" aria-hidden="true">{Array.from({ length: weapon.max }, (_, i) => <i key={i} className={i < weapon.charge ? 'on' : ''} />)}</span>
        </button>
      )}
      <footer className="race-foot ar-ui" dir="rtl" lang="ar">
        <div className={`rush-mic ${mic}`}><span className="rush-dot" aria-hidden="true" />
          <span className="race-caption" dir="ltr" lang="en">{caption?.text || (mic === 'hearing' ? '…' : 'تكلّم')}</span>
        </div>
      </footer>

      {children}
    </div>
  );
}

/** The opponent on the lane behind yours; off screen, a marker at the edge shows how far ahead or behind they are. */
function Opponent({ opp, myX }) {
  const d = opp.x - myX;
  const sx = RUNNER_X + d;
  const flag = flagOf(opp.country);
  const mode = opp.finished ? 'cheer' : opp.frozen || opp.caged > 0 ? 'frozen' : opp.waiting ? 'idle' : 'run';
  if (sx < -40 || sx > 440) {
    const ahead = d > 0;
    return (
      <span className={`race-opp-ind ${ahead ? 'ahead' : 'behind'}`} dir="rtl" lang="ar">
        {flag && <span aria-hidden="true">{flag}</span>}<b dir="auto">{opp.name}</b> {ahead ? '+' : '−'}{Math.round(Math.abs(d) / 20)} م
      </span>
    );
  }
  return (
    <div className={`race-opp${opp.frozen ? ' ice' : ''}`} style={{ left: sx - 100 }}>
      {opp.caged > 0 && <span className="race-cage" aria-hidden="true"><i /><i /><i /><i /></span>}
      <span className="race-opp-name" dir="auto">{flag ? `${flag} ` : ''}{opp.name}</span>
      <Avatar look={opp.look} mode={mode} size={opp.look?.kind === 'human' ? 100 : 112} />
    </div>
  );
}

/** The shuffled words of a bridge, with the ones already laid marked used (each word once). */
function usedChips(o) {
  const left = o.words.slice(0, o.built).map((w) => w.toLowerCase());
  return o.shown.map((w) => {
    const i = left.indexOf(w.toLowerCase());
    if (i >= 0) { left.splice(i, 1); return { w, used: true }; }
    return { w, used: false };
  });
}

/* ---------- wardrobe: fennec or person, and how the person looks (saved on this phone) ---------- */
function Choice({ title, k, look, onChange, swatch }) {
  return (
    <div className="wd-row">
      <p className="wd-title">{title}</p>
      <div className="wd-opts" role="radiogroup" aria-label={title}>
        {OPTIONS[k].map((v) => (
          <button key={v} role="radio" aria-checked={look[k] === v} className={`${swatch ? 'wd-swatch' : 'wd-chip'}${look[k] === v ? ' on' : ''}`}
            style={swatch ? { background: v } : undefined} aria-label={swatch ? `${title} ${OPTIONS[k].indexOf(v) + 1}` : undefined}
            onClick={() => onChange({ ...look, [k]: v })}>
            {swatch ? null : LABELS[k]?.[v] || v}
          </button>
        ))}
      </div>
    </div>
  );
}

function Wardrobe({ look, onChange, onDone }) {
  const human = look.kind === 'human';
  return (
    <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
      <button className="race-x" onClick={onDone} aria-label="رجوع"><Icon name="close" /></button>
      <div className="race-panel wd-panel">
        <p className="race-title">شخصيتك</p>
        <div className="wd-preview" aria-hidden="true"><Avatar look={look} mode="idle" size={human ? 150 : 150} /></div>
        <div className="wd-list">
          <Choice title="الشخصية" k="kind" look={look} onChange={onChange} />
          {human && (
            <>
              <Choice title="لون البشرة" k="skin" look={look} onChange={onChange} swatch />
              <Choice title="غطاء الرأس" k="head" look={look} onChange={onChange} />
              {look.head !== 'none' && <Choice title="لون غطاء الرأس" k="headColor" look={look} onChange={onChange} swatch />}
              {look.head !== 'hijab' && <Choice title="الشعر" k="hair" look={look} onChange={onChange} />}
              {look.head !== 'hijab' && look.hair !== 'bald' && <Choice title="لون الشعر" k="hairColor" look={look} onChange={onChange} swatch />}
              <Choice title="القميص" k="shirt" look={look} onChange={onChange} />
              <Choice title="لون القميص" k="shirtColor" look={look} onChange={onChange} swatch />
              <Choice title="البنطال" k="pants" look={look} onChange={onChange} />
              <Choice title="لون البنطال" k="pantsColor" look={look} onChange={onChange} swatch />
              <Choice title="الحذاء" k="shoes" look={look} onChange={onChange} swatch />
            </>
          )}
        </div>
        <button className="btn big wide race-go" onClick={onDone}>تم</button>
      </div>
    </div>
  );
}
