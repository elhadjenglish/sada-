import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, logActivity } from '../lib/store.js';
import { speakOnce } from '../lib/speech.js';
import { nativeAvailable, nativePause } from '../lib/native.js';
import { battleApi } from '../lib/ai.js';
import { Icon } from '../ui.jsx';
import { cleanPhonemes } from '../lib/phonemes.js';
import { duelSchedule, duelLength, replayDuel, clockSample, GRACE_MS, MIN_GAP_MS, DUEL_WORDS, DISCONNECT_GRACE_MS, AC_MAX } from '../lib/battle.js';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import { listenCandidates } from '../lib/pronounce.js';
import { packWarmUp } from '../lib/speechPack.js';
import { unclearText } from '../lib/rush.js';
import { laneX, useFieldHeight, FallWord, FxLayer, sizeCls } from '../components/RushField.jsx';
import { cleanCountry, countryOf, flagOf, initialsOf, hueOf } from '../lib/duelFace.js';
import { loadPlayer } from '../lib/player.js';
const POLL_MS = 700;
const VS_UNTIL = -3000; // the VS screen fills the shared countdown (8 s, from the server) until 3 s before the start

let ac = null;
function sfx(kind) {
  try {
    if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; ac = new C(); }
    if (ac.state === 'suspended') ac.resume();
    const notes = { perfect: [[880, 0.07], [1320, 0.12]], good: [[660, 0.1]], wrong: [[180, 0.18, 'sawtooth']],
      lost: [[220, 0.12, 'square']], go: [[740, 0.12]], clash: [[110, 0.08, 'sawtooth'], [196, 0.1, 'triangle'], [523, 0.12], [784, 0.22]], win: [[523, 0.1], [659, 0.1], [784, 0.1], [1046, 0.25]] }[kind] || [];
    let t = ac.currentTime;
    for (const [f, d, type] of notes) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.02); t += d * 0.8;
    }
  } catch {}
}

const REASON = {
  'opponent-left': 'Your opponent left the match.',
  'you-left': 'You left the match.',
  'opponent-disconnected': 'Your opponent was disconnected for more than 15 seconds.',
  'you-disconnected': 'You were disconnected for more than 15 seconds.',
  finished: '',
};

/* The match in progress is kept on the phone, so closing the app or losing the connection never loses it. */
const SAVE_KEY = 'sada-duel-v1';
export function loadDuel(storage = typeof localStorage !== 'undefined' ? localStorage : null, now = Date.now()) {
  try {
    const d = JSON.parse(storage?.getItem(SAVE_KEY) || 'null');
    if (!d || !d.code || !d.token) return null;
    const until = d.startAt ? d.startAt + duelLength(duelSchedule(d.seed)) + 120000 : (d.savedAt || 0) + 10 * 60000;
    return now < until ? d : null;
  } catch { return null; }
}
export function saveDuel(d, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { if (d) storage?.setItem(SAVE_KEY, JSON.stringify({ ...d, savedAt: Date.now() })); else storage?.removeItem(SAVE_KEY); } catch {}
}

export default function Battle({ onClose }) {
  const s = useStore();
  const player = useMemo(() => loadPlayer(), []); // the name and country chosen for races and duels, if any
  const name = (player?.name || s.profile?.name || 'Player').slice(0, 20);
  const myCountry = useMemo(() => (player ? player.country : cleanCountry(s.profile?.country) || countryOf()), [player, s.profile?.country]);
  const support = useMemo(() => rushVoiceSupport(), []);
  const [phase, setPhase] = useState('lobby'); // lobby | waiting | count | play | ending | over
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [quick, setQuick] = useState(false);
  const [quickSlow, setQuickSlow] = useState(false);
  const [opp, setOpp] = useState(null);
  const [net, setNet] = useState('ok');
  const [mic, setMic] = useState('idle');
  const [caption, setCaption] = useState(null);
  const [micTrouble, setMicTrouble] = useState(false);
  const [fx, setFx] = useState([]);
  const [shake, setShake] = useState(false);
  const [end, setEnd] = useState(null);
  const [, setFrame] = useState(0);

  const sess = useRef(null);       // { code, pid, token, seed, startAt }
  const sched = useRef(null);
  const clock = useRef(null);      // { offset, rtt }
  const log = useRef([]);
  const rep = useRef(null);        // my live replay
  const missedShown = useRef(new Set());
  const phaseRef = useRef('lobby');
  const voice = useRef(null);
  const listening = useRef(false);
  const speaking = useRef(false);
  const speakingSince = useRef(0);
  const tech = useRef(0);
  const restartT = useRef(null);
  const fails = useRef(0);
  const fxId = useRef(1);
  const session = useRef(0);       // listening session counter: at most ONE log entry per session
  const answered = useRef(0);      // the last session that already produced a log entry
  const wiggle = useRef({ i: null, until: 0 });
  const [fieldRef, fieldH] = useFieldHeight();
  const lastOk = useRef(Date.now());   // last successful contact with the server
  const [cut, setCut] = useState(false); // offline longer than the grace period: playing is paused until the server answers
  const cutRef = useRef(false);
  const [saved, setSaved] = useState(() => loadDuel());

  const setP = (p) => { phaseRef.current = p; setPhase(p); };
  const mt = () => Date.now() + (clock.current?.offset || 0) - (sess.current?.startAt || Date.now());

  const addFx = (lane, y, text, cls, word) => {
    const id = fxId.current++;
    const ghost = word ? { x: laneX(word.lane), text: word.word, kind: word.kind } : null;
    setFx((f) => [...f.slice(-6), { id, x: lane == null ? 50 : Math.max(26, Math.min(74, laneX(lane))), y, text, cls, ghost }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 950);
  };
  const flash = (kind, label) => {
    const id = fxId.current++;
    setFx((f) => [...f.slice(-6), { id, flash: kind, label }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 950);
  };

  /* ---------- server ---------- */
  const call = async (body) => {
    const sent = Date.now();
    const r = await battleApi(body);
    if (typeof r.now === 'number') clock.current = clockSample(clock.current, sent, Date.now(), r.now);
    return r;
  };

  const persist = () => {
    const ss = sess.current;
    if (ss) saveDuel({ ...ss, log: log.current, opp: opp?.name || ss.opp || '', oppCountry: opp?.country || ss.oppCountry || '' });
  };
  const setCutState = (v) => { cutRef.current = v; setCut(v); if (v) { voice.current?.stop(); listening.current = false; setMic('idle'); } };

  const startSession = (r) => {
    sess.current = { code: r.code, pid: r.pid, token: r.token, seed: r.seed, startAt: r.startAt || null, opp: r.opponent || '', oppCountry: cleanCountry(r.opponentCountry) };
    lastOk.current = Date.now(); setCutState(false); setNet('ok');
    sched.current = duelSchedule(r.seed);
    log.current = []; rep.current = null; missedShown.current = new Set();
    setCode(r.code);
    if (r.opponent) setOpp({ name: r.opponent, country: cleanCountry(r.opponentCountry), conn: 'ok' });
    saveDuel({ ...sess.current, log: [] });
    setP(r.startAt ? 'count' : 'waiting');
  };

  // Back into a match after the app was closed or reloaded.
  const resume = () => {
    const d = saved;
    if (!d) return;
    sess.current = { code: d.code, pid: d.pid, token: d.token, seed: d.seed, startAt: d.startAt || null, opp: d.opp || '', oppCountry: cleanCountry(d.oppCountry) };
    sched.current = duelSchedule(d.seed);
    log.current = Array.isArray(d.log) ? d.log : [];
    setCode(d.code); if (d.opp) setOpp({ name: d.opp, country: cleanCountry(d.oppCountry), conn: 'ok' });
    lastOk.current = Date.now(); setCutState(false); setNet('ok');
    const t = mt();
    rep.current = replayDuel(sched.current, log.current, t);
    missedShown.current = new Set(sched.current.filter((w) => t > w.at + w.fallMs + GRACE_MS).map((w) => w.i));
    setP(!d.startAt ? 'waiting' : t < 0 ? 'count' : t < duelLength(sched.current) ? 'play' : 'ending');
    if (d.startAt && t >= 0 && t < duelLength(sched.current)) again(100);
  };

  const act = async (kind) => {
    setError(''); setBusy(kind);
    try {
      if (nativeAvailable) { try { nativePause(); } catch {} }
      sfx('go');
      const body = kind === 'join' ? { action: 'join', code: joinCode.trim().toUpperCase(), name, country: myCountry } : { action: kind, name, country: myCountry };
      const r = await call(body);
      setQuick(kind === 'quick' && !!r.waiting);
      setQuickSlow(false);
      startSession(r);
    } catch (e) { setError(e.message || 'Could not reach the duel server.'); }
    setBusy('');
  };

  // polling: opponent status, shared start time, results
  useEffect(() => {
    if (!['waiting', 'count', 'play', 'ending'].includes(phase)) return undefined;
    let stop = false, timer = 0;
    const waitStart = Date.now();
    let lastRequeue = Date.now();
    const poll = async () => {
      if (stop || !sess.current) return;
      const { code: c, pid, token } = sess.current;
      const p = phaseRef.current;
      try {
        const r = await call({ action: 'poll', code: c, pid, token, ...(p === 'play' || p === 'ending' ? { log: log.current } : {}), ...(p === 'ending' ? { final: true } : {}) });
        fails.current = 0; setNet('ok'); lastOk.current = Date.now();
        if (r.opp) { setOpp(r.opp); if (sess.current && r.opp.name) { sess.current.opp = r.opp.name; sess.current.oppCountry = cleanCountry(r.opp.country); } }
        if (r.startAt && !sess.current.startAt) { sess.current.startAt = r.startAt; setQuick(false); persist(); setP('count'); }
        if (r.end) { finish(r.end); return; }
        if (cutRef.current) { setCutState(false); if (phaseRef.current === 'play') again(100); } // back in time: keep playing
        if (phaseRef.current === 'waiting' && quick) {
          if (Date.now() - lastRequeue > 10000) { lastRequeue = Date.now(); call({ action: 'requeue', code: c }).catch(() => {}); }
          if (Date.now() - waitStart > 45000) setQuickSlow(true);
        }
      } catch (e) {
        if (/ended/i.test(e.message || '')) { setError('This match has ended.'); setP('lobby'); return; }
        fails.current += 1;
        setNet('reconnecting');
      }
      if (!stop) timer = setTimeout(poll, phaseRef.current === 'waiting' ? 1000 : POLL_MS);
    };
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [phase === 'lobby' || phase === 'over' ? 'off' : 'on', quick]); // eslint-disable-line

  /* ---------- voice ---------- */
  const listen = () => {
    if (phaseRef.current !== 'play' || cutRef.current || listening.current || !voice.current) return;
    listening.current = true;
    session.current += 1;
    const tNow = mt();
    const act = (sched.current || []).filter((w) => tNow >= w.at - 500 && tNow <= w.at + w.fallMs + GRACE_MS && !rep.current?.cleared?.has(w.i));
    voice.current.start({
      candidates: listenCandidates(act.map((w) => ({ id: w.i, word: w.word }))),
      // Judge v4: the words falling when the answer comes; the phoneme numbers go into the log (the server replays them)
      judgeTargets: () => {
        const t = mt();
        return { targets: (sched.current || []).filter((w) => t >= w.at - 500 && t <= w.at + w.fallMs + GRACE_MS && !rep.current?.cleared?.has(w.i)).map((w) => ({ id: w.i, word: w.word })) };
      },
    });
  };
  const again = (ms) => { listening.current = false; speaking.current = false; clearTimeout(restartT.current); restartT.current = setTimeout(listen, ms); };

  const onResult = (alts, conf, ac, snr, pk) => {
    if (phaseRef.current !== 'play' || cutRef.current || !sched.current) return;
    if (answered.current === session.current) return; // a duplicate callback of the same listening session: ignored
    answered.current = session.current;
    let t = Math.round(mt());
    const prev = log.current[log.current.length - 1];
    if (prev && t - prev.t < MIN_GAP_MS) t = prev.t + MIN_GAP_MS;
    if (t < 0) return;
    const entry = { t, alts: (alts || []).slice(0, 5).map((a) => String(a).slice(0, 80)), conf: (conf || []).slice(0, 5) };
    if (Array.isArray(ac) && ac.length) entry.ac = ac.slice(0, AC_MAX); // the Sada engine's audio scores: the server replays them too
    if (typeof snr === 'number') entry.snr = snr;
    const ph = cleanPhonemes(pk); // Judge v4: the accuracy pack's small numbers (the server replays them too)
    if (ph) entry.pk = ph;
    log.current = [...log.current, entry];
    persist();
    const before = rep.current?.events.length || 0;
    rep.current = replayDuel(sched.current, log.current, t);
    setCaption({ text: alts?.[0] || '', ok: rep.current.events.slice(before).some((e) => e.type === 'hit') });
    for (const e of rep.current.events.slice(before)) {
      if (e.type === 'hit') {
        const w = sched.current[e.i];
        addFx(w.lane, Math.min(1, (t - w.at) / w.fallMs), `+${e.points} ${e.grade === 'perfect' ? 'Perfect' : (e.note === 'puff' || e.tip === 'puff') ? 'Close · add a puff of air' : e.note === 'close' ? `Close (“${e.heardAs}”)` : 'Good'}`, e.grade, w);
        sfx(e.grade === 'perfect' ? 'perfect' : 'good');
        if (w.kind === 'gold') flash('gold', '×2');
      } else if (e.type === 'wrong') {
        addFx(null, 0.4, `Heard “${e.heard}” · −${e.penalty}`, 'wrong'); sfx('wrong');
        wiggle.current = { i: e.i, until: performance.now() + 420 };
        setShake(true); setTimeout(() => setShake(false), 380);
      } else if (e.type === 'unclear') addFx(null, 0.4, unclearText(e), 'unclear');
    }
  };

  const onVoice = (e) => {
    switch (e.type) {
      case 'ready': setMic('listening'); break;
      case 'speech': speaking.current = true; speakingSince.current = Date.now(); setMic('hearing'); break;
      case 'endspeech': setMic('thinking'); break;
      case 'partial': setCaption({ text: e.text, live: true }); break;
      case 'result': tech.current = 0; setMicTrouble(false); onResult(e.alts, e.conf, e.ac, e.snr, e.pk); again(60); break;
      case 'permission': if (e.granted) again(100); else { setMicTrouble(true); again(2000); } break;
      case 'error':
        if (e.kind === 'neutral') again(60);
        else if (e.kind === 'busy') again(400);
        else { tech.current += 1; if (tech.current >= 2) setMicTrouble(true); again(e.kind === 'technical' ? 1200 : 2500); }
        break;
      default: break;
    }
  };

  useEffect(() => {
    voice.current = createRushVoice((e) => onVoice(e));
    packWarmUp(); // the offline speech engine (if installed) loads now, not on the first word
    const vis = () => { if (!document.hidden && phaseRef.current === 'play') again(200); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      clearTimeout(restartT.current); voice.current?.destroy();
      const ss = sess.current;
      if (ss && !['over', 'lobby'].includes(phaseRef.current)) battleApi({ action: 'leave', code: ss.code, pid: ss.pid, token: ss.token }).catch(() => {});
    };
  }, []); // eslint-disable-line

  /* ---------- clock-driven frames ---------- */
  useEffect(() => {
    if (!['count', 'play', 'ending'].includes(phase)) return undefined;
    let raf = 0;
    const loop = () => {
      const t = mt();
      if (phaseRef.current === 'count' && t >= 0) { sfx('go'); setP('play'); again(0); }
      if (phaseRef.current === 'play' && !cutRef.current && Date.now() - lastOk.current > DISCONNECT_GRACE_MS) setCutState(true);
      if (phaseRef.current === 'play' && sched.current) {
        for (const w of sched.current) {
          if (t > w.at + w.fallMs + GRACE_MS && !missedShown.current.has(w.i) && !rep.current?.cleared.has(w.i)) {
            missedShown.current.add(w.i);
            addFx(w.lane, 1, `Missed “${w.word}”`, 'lost', w); sfx('lost');
          }
        }
        if (t > duelLength(sched.current)) {
          voice.current?.stop(); listening.current = false;
          setMic('idle'); setP('ending');
        }
      }
      setFrame((n) => (n + 1) % 1e6);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]); // eslint-disable-line

  function finish(e) {
    clearTimeout(restartT.current); voice.current?.stop(); listening.current = false;
    saveDuel(null); setSaved(null); setCutState(false);
    setEnd(e); setP('over');
    if (e.winner === 'me') sfx('win');
    const said = (e.me?.perfect || 0) + (e.me?.good || 0);
    if (said > 0) logActivity('spoken', said);
  }

  const leave = () => {
    const ss = sess.current;
    if (ss && !['over', 'lobby'].includes(phaseRef.current)) battleApi({ action: 'leave', code: ss.code, pid: ss.pid, token: ss.token }).catch(() => {});
    sess.current = null; saveDuel(null);
    clearTimeout(restartT.current); voice.current?.stop();
    onClose();
  };

  const backToLobby = () => { sess.current = null; saveDuel(null); setSaved(null); setEnd(null); setOpp(null); setCode(''); setFx([]); setCaption(null); setP('lobby'); };

  const share = async () => {
    const text = `Duel me in Sada Speaking Rush! Room code: ${code}`;
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(code);
      setError('Code copied.');
    } catch { setError(`Your code is ${code}`); }
  };

  /* ---------- screens ---------- */
  if (phase === 'lobby') {
    return (
      <div className="rush rush-intro duel" role="dialog" aria-label="Speaking Rush Duel">
        <button className="rush-x" onClick={leave} aria-label="Close"><Icon name="close" /></button>
        <p className="duel-vs" aria-hidden="true"><span className="me">YOU</span><b>VS</b><span className="them">?</span></p>
        <h1 className="rush-title">Duel</h1>
        {saved && (
          <div className="rush-card duel-resume" role="status">
            <p className="h3">Your match is still on</p>
            <p className="muted">{saved.opp ? `Against ${saved.opp}. ` : ''}Your words were saved on this phone.</p>
            <button className="btn primary big rush-go" onClick={resume}>Return to the match</button>
            <button className="btn ghost wide" onClick={() => { const d = saved; battleApi({ action: 'leave', code: d.code, pid: d.pid, token: d.token }).catch(() => {}); saveDuel(null); setSaved(null); }}>Leave it</button>
          </div>
        )}
        <p className="rush-sub">Same words, same time. Best pronunciation wins.</p>
        <ul className="rush-how">
          <li><b>30 words</b> fall for both of you at exactly the same moment.</li>
          <li><b>Quality wins:</b> Perfect 100, Close 60. Speed adds at most 20%, so rushing doesn’t win.</li>
          <li>Wrong word −30, then −15, then −5 on the same word. Noise or a glitch never counts as a mistake. A slow connection never changes your words.</li>
        </ul>
        {!support && <p className="error">Speech recognition isn’t available here. Play in the Sada Android app or in Chrome.</p>}
        <button className="btn primary big rush-go" disabled={!support || !!busy} onClick={() => act('quick')}>{busy === 'quick' ? 'Connecting…' : 'Quick match'}</button>
        <button className="btn big duel-alt" disabled={!support || !!busy} onClick={() => act('create')}>{busy === 'create' ? 'Creating…' : 'Create a room for a friend'}</button>
        <div className="duel-join">
          <input className="input" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
            placeholder="CODE" aria-label="Room code" autoCapitalize="characters" inputMode="text" />
          <button className="btn duel-alt" disabled={!support || joinCode.length !== 4 || !!busy} onClick={() => act('join')}>{busy === 'join' ? 'Joining…' : 'Join'}</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="fine">Uses the Sada server (no AI). Only the words your phone heard are sent, never your voice.</p>
      </div>
    );
  }

  if (phase === 'waiting') {
    return (
      <div className="rush rush-intro duel" role="dialog" aria-label="Waiting for a player">
        <button className="rush-x" onClick={leave} aria-label="Cancel"><Icon name="close" /></button>
        <div className="duel-radar" aria-hidden="true"><i /><i /><i /></div>
        {quick ? (
          <>
            <h2 className="rush-title small">Finding a player…</h2>
            <p className="rush-sub">{quickSlow ? 'Nobody else is looking right now. Invite a friend with this code instead:' : 'The match starts as soon as someone joins.'}</p>
            {quickSlow && <p className="duel-code">{code}</p>}
          </>
        ) : (
          <>
            <h2 className="rush-title small">Your room</h2>
            <p className="duel-code" aria-label={`Room code ${code.split('').join(' ')}`}>{code}</p>
            <p className="rush-sub">Send this code to your friend. The match starts when they join.</p>
          </>
        )}
        {(!quick || quickSlow) && <button className="btn primary big rush-go" onClick={share}>Share the code</button>}
        {error && <p className="fine">{error}</p>}
        {net === 'reconnecting' && <p className="error">Reconnecting…</p>}
        <button className="btn ghost wide" onClick={leave}>Cancel</button>
      </div>
    );
  }

  if (phase === 'over' && end) {
    const me = end.me || {}, them = end.opp || {};
    const title = end.winner === 'me' ? 'You win!' : end.winner === 'opp' ? `${them.name} wins` : 'Draw';
    const rows = [['Score', me.score, them.score], ['Perfect', me.perfect, them.perfect], ['Close', me.good, them.good],
      ['Wrong', me.wrong, them.wrong], ['Missed', me.missed, them.missed], ['Best combo', me.bestCombo, them.bestCombo]];
    return (
      <div className="rush rush-over duel" role="dialog" aria-label="Duel results">
        <button className="rush-x" onClick={leave} aria-label="Close"><Icon name="close" /></button>
        <p className={`duel-result ${end.winner}`}>{title}</p>
        {REASON[end.reason] && <p className="rush-sub">{REASON[end.reason]}</p>}
        <div className="duel-table" role="table">
          <div className="duel-row head" role="row"><span /><b className="me">You</b><b className="them">{them.name}</b></div>
          {rows.map(([k, a, b]) => (
            <div className="duel-row" role="row" key={k}><span>{k}</span><b className={a > b && k !== 'Wrong' && k !== 'Missed' ? 'lead' : ''}>{a ?? 0}</b><b>{b ?? 0}</b></div>
          ))}
        </div>
        <section className="rush-practise">
          {me.bestWord && <p className="fine">Your best word: <b>{me.bestWord}</b>{them.bestWord ? ` · ${them.name}’s: ${them.bestWord}` : ''}</p>}
          {me.hardWords?.length > 0 && <p className="label">Your hardest words</p>}
          {(me.hardWords || []).map((w) => (
            <button key={w} className="rush-say" onClick={() => speakOnce(w)} aria-label={`Hear ${w}`}><span>{w}</span><Icon name="speaker" size={20} /></button>
          ))}
        </section>
        <button className="btn primary big rush-go" onClick={backToLobby}>New duel</button>
        <button className="btn ghost wide" onClick={leave}>Done</button>
      </div>
    );
  }

  // count / play / ending
  const t = mt();
  const words = sched.current || [];
  const cleared = rep.current?.cleared || new Map();
  const visible = phase === 'play' ? words.filter((w) => {
    if (cleared.has(w.i) || t < w.at) return false;
    const land = w.at + w.fallMs;
    if (t <= land) return true;
    return speaking.current && t <= land + GRACE_MS && Date.now() - speakingSince.current < GRACE_MS + 1000;
  }) : [];
  const mine = rep.current || { score: 0, combo: 0, done: 0 };
  const done = words.filter((w) => t > w.at + w.fallMs + GRACE_MS || cleared.has(w.i)).length;
  return (
    <div className={`rush rush-play duel${shake ? ' shake' : ''}`} role="application" aria-label="Duel">
      {phase === 'count' && t < VS_UNTIL && opp?.name && <VsIntro me={{ name, country: myCountry }} them={opp} leftMs={VS_UNTIL - t} onClash={() => { sfx('clash'); try { navigator.vibrate?.(40); } catch {} }} />}
      <header className="duel-hud">
        <div className="duel-side me">
          <span className="duel-name">{flagOf(myCountry) && <span className="duel-flag" aria-hidden="true">{flagOf(myCountry)}</span>}You</span>
          <span className="duel-score">{mine.score}</span>
          {mine.combo >= 2 && <span className="rush-combo" key={mine.combo}>combo {mine.combo}</span>}
        </div>
        <div className="duel-mid">
          <div className="duel-bar"><i style={{ width: `${Math.min(100, (done / DUEL_WORDS) * 100)}%` }} /></div>
          <span>{Math.min(done, DUEL_WORDS)}/{DUEL_WORDS}</span>
        </div>
        <div className={`duel-side them ${opp?.conn || 'ok'}`}>
          <span className="duel-name"><i className="duel-conn" aria-hidden="true" />{flagOf(opp?.country) && <span className="duel-flag" aria-hidden="true">{flagOf(opp?.country)}</span>}{opp?.name || 'Opponent'}</span>
          <span className="duel-score">{opp?.score ?? 0}</span>
          <span className="duel-state">{opp?.left ? 'Left' : opp?.conn === 'lost' ? `Disconnected · ${Math.ceil((opp.graceLeftMs ?? DISCONNECT_GRACE_MS) / 1000)}s` : opp?.combo >= 2 ? `combo ${opp.combo}` : ''}</span>
        </div>
      </header>

      <div className="rush-field" ref={fieldRef}>
        {phase === 'count' && !(t < VS_UNTIL && opp?.name) && <div className="rush-count" key={Math.ceil(-t / 1000)}>{t < 0 ? Math.min(3, Math.max(1, Math.ceil(-t / 1000))) : 'Go!'}</div>}
        {phase === 'ending' && <div className="rush-banner">Waiting for the result…</div>}
        {visible.map((w) => {
          const y = Math.min(1, (t - w.at) / w.fallMs);
          return (
            <FallWord key={w.i} x={laneX(w.lane)} y={y} h={fieldH} cls={`${w.kind}${sizeCls(w.word)}`}
              danger={y > 0.82} wiggle={wiggle.current.i === w.i && performance.now() < wiggle.current.until}>{w.word}</FallWord>
          );
        })}
        <FxLayer fx={fx} />
        <div className="rush-ground" />
      </div>

      {net === 'reconnecting' && phase === 'play' && !cut && (
        <p className="duel-alert lost" role="status">
          Disconnected · reconnecting… {Math.max(0, Math.ceil((DISCONNECT_GRACE_MS - (Date.now() - lastOk.current)) / 1000))}s left. Keep playing, your words are saved.
        </p>
      )}
      {micTrouble && !cut && net !== 'reconnecting' && (
        <p className="duel-alert" role="status">The speech service isn’t answering. Words keep falling; this is not counted as wrong pronunciation.</p>
      )}
      {cut && (
        <div className="rush-overlay">
          <div className="rush-card">
            <p className="h3">Disconnected</p>
            <p className="muted">You were offline for more than 15 seconds, so the match counts you as disconnected. Waiting for the connection to get the official result…</p>
            <button className="btn ghost wide" onClick={leave}>Leave</button>
          </div>
        </div>
      )}
      <footer className={`rush-mic ${mic}`}>
        <span className="rush-dot" />
        <span className="rush-cap">
          {caption?.text ? <span className={caption.live ? 'live' : caption.ok ? 'ok' : 'no'}>“{caption.text}”</span>
            : phase === 'count' ? 'Get ready…' : mic === 'listening' ? 'Listening… say a word' : mic === 'thinking' ? 'Checking…' : mic === 'hearing' ? 'Hearing you…' : 'Starting the microphone…'}
        </span>
        <button className="duel-quit" onClick={leave} aria-label="Leave the match"><Icon name="close" size={18} /></button>
      </footer>
    </div>
  );
}

/* ---------- VS screen: both players fly in and clash, during the countdown the server gives ---------- */

const regionAr = (() => { try { return new Intl.DisplayNames(['ar'], { type: 'region' }); } catch { return null; } })();
const countryName = (cc) => { try { return (cc && regionAr?.of(cc)) || ''; } catch { return ''; } };
const SPARKS = Array.from({ length: 14 }, (_, i) => ({ a: (360 / 14) * i + (i % 2 ? 9 : 0), d: 70 + (i % 3) * 28 }));

function Fighter({ p, side, me }) {
  const flag = flagOf(p.country);
  const where = countryName(p.country);
  return (
    <div className={`vs-fighter ${side}`}>
      <div className="vs-avatar-wrap">
        <span className="vs-avatar" style={{ '--h': hueOf(p.name) }} aria-hidden="true">{initialsOf(p.name)}</span>
        {flag && <span className="vs-flag" role="img" aria-label={where || p.country}>{flag}</span>}
      </div>
      <span className="vs-name" dir="auto">{p.name || 'Player'}</span>
      <span className="vs-sub">{me ? 'أنت' : where || 'المنافس'}{me && where ? ` · ${where}` : ''}</span>
    </div>
  );
}

/** leftMs: how long the screen stays (until 3 s before the start), for the bar at the bottom. */
export function VsIntro({ me, them, onClash, leftMs = 4000 }) {
  const [ms] = useState(() => Math.max(1200, leftMs));
  useEffect(() => { const id = setTimeout(() => onClash?.(), 820); return () => clearTimeout(id); }, []); // eslint-disable-line
  return (
    <div className="vs-screen" role="status" aria-label={`${me.name} ضد ${them.name}`} dir="ltr">
      <div className="vs-bg" aria-hidden="true"><i className="vs-half left" /><i className="vs-half right" /><i className="vs-lines" /></div>
      <p className="vs-title" lang="ar">مبارزة</p>
      <div className="vs-stage">
        <Fighter p={me} side="left" me />
        <div className="vs-badge" aria-hidden="true">
          <span>VS</span>
          <i className="vs-ring" /><i className="vs-ring two" />
          {SPARKS.map((k, i) => <i key={i} className="vs-spark" style={{ '--a': `${k.a}deg`, '--d': `${k.d}px` }} />)}
        </div>
        <Fighter p={them} side="right" />
      </div>
      <i className="vs-flash" aria-hidden="true" />
      <div className="vs-foot" lang="ar" dir="rtl">
        <p className="vs-ready">استعدّ، الكلمات ستبدأ بالسقوط</p>
        <span className="vs-timer" aria-hidden="true"><i style={{ animationDuration: `${ms}ms` }} /></span>
      </div>
    </div>
  );
}
