// سباق الكلام against another player: same rooms and clock as the Duel, one track with two lanes.
// The phone moves its own runner from its answers; the server replays both answer logs (src/lib/race.js) and
// decides who crossed the line first, so nobody can move a runner without saying the words.
import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store.js';
import { battleApi } from '../lib/ai.js';
import { clockSample, cleanLog, MIN_GAP_MS } from '../lib/battle.js';
import { nativeAvailable, nativePause } from '../lib/native.js';
import { Icon, Spinner } from '../ui.jsx';
import { createRushVoice, rushVoiceSupport } from '../lib/rushVoice.js';
import { listenCandidates } from '../lib/pronounce.js';
import { packWarmUp } from '../lib/speechPack.js';
import { newRace, advance, applyAnswer, targetsFor, oppNow, cleanAttacks, CHARGE_MAX, FIRE } from '../lib/race.js';
import { loadPlayer, savePlayer, guessPlayer, COUNTRIES, countryNameAr, cleanPlayerName } from '../lib/player.js';
import { cleanCountry, countryOf, flagOf } from '../lib/duelFace.js';
import { loadAvatar } from '../lib/avatar.js';
import { Avatar } from '../components/Person.jsx';
import { VsIntro } from './Battle.jsx';
import { Track, sfx, buzz, mmss, RUNNER_X } from './Race.jsx';

const POLL_MS = 700;
const VS_UNTIL = -3000;

export default function RaceDuel({ onClose }) {
  const s = useStore();
  const support = useRef(rushVoiceSupport()).current;
  const [player, setPlayer] = useState(loadPlayer);
  const name = player?.name || 'Player';
  const country = player?.country || '';
  const look = useRef(loadAvatar()).current;
  const [phase, setPhase] = useState(() => (loadPlayer() ? 'lobby' : 'profile')); // profile | lobby | busy | waiting | count | play | over
  const phaseRef = useRef(phase);
  const setP = (p) => { phaseRef.current = p; setPhase(p); };
  const [err, setErr] = useState('');
  const [code, setCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [opp, setOpp] = useState(null);      // { name, country, look, conn, ...race view }
  const [end, setEnd] = useState(null);
  const [mic, setMic] = useState('idle');
  const [caption, setCaption] = useState(null);
  const [fx, setFx] = useState([]);
  const [, setFrame] = useState(0);
  const sess = useRef(null);
  const clock = useRef(null);
  const race = useRef(null);
  const log = useRef([]);
  const voice = useRef(null);
  const listening = useRef(false);
  const speaking = useRef(false);
  const restartT = useRef(0);
  const activeKey = useRef('');
  const session = useRef(0);
  const seen = useRef(new Set());
  const oppView = useRef(null);
  const quick = useRef(false);
  const pendingFire = useRef(false);
  const [shots, setShots] = useState([]);

  const serverNow = () => Date.now() + (clock.current?.offset || 0);
  const raceT = () => (sess.current?.startAt ? serverNow() - sess.current.startAt : -Infinity);
  const call = async (body) => {
    const sent = Date.now();
    const r = await battleApi({ game: 'race', ...body });
    if (typeof r.now === 'number') clock.current = clockSample(clock.current, sent, Date.now(), r.now);
    return r;
  };
  const addFx = (text, kind, x = RUNNER_X + 40) => {
    const id = Math.random().toString(36).slice(2);
    setFx((f) => [...f.slice(-5), { id, text, kind, x }]);
    setTimeout(() => setFx((f) => f.filter((e) => e.id !== id)), 1300);
  };

  /* ---------- joining ---------- */
  const begin = (r) => {
    sess.current = { code: r.code, pid: r.pid, token: r.token, seed: r.seed, startAt: r.startAt || null };
    setCode(r.code);
    if (r.opponent) setOpp({ name: r.opponent, country: cleanCountry(r.opponentCountry), look: r.opponentLook || null, conn: 'ok' });
    log.current = []; seen.current = new Set(); race.current = newRace(r.seed); oppView.current = null; setEnd(null);
    setP(r.startAt ? 'count' : 'waiting');
  };
  const enter = async (kind) => {
    setErr(''); setP('busy'); quick.current = kind === 'quick';
    try {
      const body = kind === 'join' ? { action: 'join', code: joinCode.trim().toUpperCase(), name, country, look } : { action: kind, name, country, look };
      const r = await call(body);
      if (r.error) { setErr(r.error); setP('lobby'); return; }
      begin(r);
    } catch (e) { setErr(e?.message || 'تعذّر الاتصال بالخادم.'); setP('lobby'); }
  };

  /* ---------- polling: the opponent, the start time, the official result ---------- */
  useEffect(() => {
    if (!['waiting', 'count', 'play'].includes(phase)) return undefined;
    let stop = false, busy = false, lastRequeue = Date.now();
    const id = setInterval(async () => {
      if (busy || stop || !sess.current) return;
      busy = true;
      try {
        const ss = sess.current;
        const r = await call({ action: 'poll', code: ss.code, pid: ss.pid, token: ss.token, ...(ss.startAt ? { log: log.current } : {}) });
        if (stop) return;
        if (r.gone) { setErr('انتهت هذه الغرفة.'); setP('lobby'); return; }
        if (r.startAt && !ss.startAt) { ss.startAt = r.startAt; if (phaseRef.current === 'waiting') setP('count'); }
        if (r.opp) {
          oppView.current = r.opp.x != null ? r.opp : oppView.current;
          setOpp((o) => ({ ...(o || {}), ...r.opp, look: r.opp.look || o?.look || null }));
        }
        if (Array.isArray(r.attacks) && race.current) {
          // cages thrown at me: the server fixed when they land (always after this reply reaches me)
          const have = race.current.attacks;
          for (const a of cleanAttacks(r.attacks)) if (!have.some((h) => h.i === a.i && h.from === a.from)) have.push(a);
          have.sort((x, y) => x.landAt - y.landAt);
        }
        if (r.end) finish(r.end);
        if (phaseRef.current === 'waiting' && quick.current && Date.now() - lastRequeue > 10000) {
          lastRequeue = Date.now(); call({ action: 'requeue', code: ss.code }).catch(() => {});
        }
      } catch { /* a missed poll: the next one catches up */ } finally { busy = false; }
    }, POLL_MS);
    return () => { stop = true; clearInterval(id); };
  }, [phase]); // eslint-disable-line

  /* ---------- voice ---------- */
  const listen = () => {
    if (phaseRef.current !== 'play' || listening.current || !voice.current || !race.current || race.current.over) return;
    listening.current = true;
    session.current += 1;
    const targets = targetsFor(race.current);
    activeKey.current = targets.map((t) => `${t.id}:${t.word}`).join('|');
    voice.current.start({
      candidates: listenCandidates(targets.map((t) => ({ id: t.id, word: t.word }))),
      judgeTargets: () => ({ targets: targetsFor(race.current || { obstacles: [] }).filter((t) => t.id[0] === 'r'), rivals: [] }),
    });
  };
  const again = (ms) => { listening.current = false; speaking.current = false; clearTimeout(restartT.current); restartT.current = setTimeout(listen, ms); };

  const onEvents = (evs) => {
    for (const e of evs) {
      const x = e.o ? RUNNER_X + (e.o.at - race.current.x) : RUNNER_X + 40;
      if (e.type === 'break') { sfx('break'); buzz(25); addFx(e.grade === 'perfect' ? 'ممتاز!' : 'قريب', e.grade, x); if (e.tip) addFx(e.tip, 'tip', x); }
      else if (e.type === 'plank') { sfx('plank'); addFx(`+${e.n}`, 'perfect', x); }
      else if (e.type === 'bridge') { sfx('bridge'); addFx('الجسر جاهز!', 'perfect', x); }
      else if (e.type === 'order') addFx('ليس هذه الكلمة بعد', 'wrong', x);
      else if (e.type === 'wrong') { sfx('wrong'); addFx(`سمعتُ «${e.heard}»`, 'wrong'); }
      else if (e.type === 'unclear') addFx('لم أسمع جيداً، أعد', 'unclear');
      else if (e.type === 'smash') { sfx('smash'); buzz(120); addFx('تجمّدت!', 'smash', RUNNER_X + 20); }
      else if (e.type === 'finish') { sfx('win'); addFx('وصلت!', 'perfect', RUNNER_X); voice.current?.stop(); listening.current = false; }
      else if (e.type === 'fire') {
        sfx('bridge'); buzz(30); addFx('أرسلت قفصاً!', 'perfect', RUNNER_X + 40);
        const id = Math.random().toString(36).slice(2);
        const dx = (oppNow(oppView.current, raceT(), race.current.finish)?.x ?? race.current.x) - race.current.x;
        setShots((v) => [...v, { id, dx }]); setTimeout(() => setShots((v) => v.filter((x) => x.id !== id)), 900);
      }
      else if (e.type === 'caged') { sfx('smash'); buzz(150); addFx('قفص!', 'smash', RUNNER_X + 20); voice.current?.stop(); listening.current = false; speaking.current = false; again(80); }
      else if (e.type === 'free') { if (e.how === 'word') { sfx('break'); addFx('تحرّرت!', 'perfect', RUNNER_X + 20); } else addFx('انفتح القفص', 'unclear', RUNNER_X + 20); }
    }
  };

  const onVoice = (e) => {
    switch (e.type) {
      case 'ready': setMic('listening'); break;
      case 'speech': speaking.current = true; setMic('hearing'); break;
      case 'endspeech': setMic('thinking'); break;
      case 'partial': setCaption({ text: e.text, live: true }); break;
      case 'result': {
        const r = race.current;
        if (r && !r.over && phaseRef.current === 'play' && !seen.current.has(session.current)) {
          seen.current.add(session.current);
          setCaption({ text: (e.alts || [])[0] || '', live: false });
          const last = log.current[log.current.length - 1];
          if (!last || r.t - last.t >= MIN_GAP_MS + 10) {
            // the logged answer (cleaned exactly as the server keeps it) is what moves the runner, so both agree
            const [u] = cleanLog([{ t: r.t, alts: e.alts || [], conf: e.conf || [], ac: e.ac, snr: e.snr, pk: e.pk }]);
            log.current = [...log.current, u];
            onEvents(applyAnswer(r, u));
          }
        }
        again(60);
        break;
      }
      case 'error': again(e.kind === 'busy' ? 400 : e.kind === 'technical' ? 700 : 80); break;
      case 'permission': if (e.granted) again(100); else setErr('نحتاج إذن الميكروفون.'); break;
      default: break;
    }
  };

  useEffect(() => {
    voice.current = createRushVoice((e) => onVoice(e));
    packWarmUp();
    return () => { clearTimeout(restartT.current); voice.current?.destroy(); };
  }, []); // eslint-disable-line

  /* ---------- the countdown and the race (the clock is the server's, so both phones run the same race) ---------- */
  useEffect(() => {
    if (phase !== 'count' && phase !== 'play') return undefined;
    let raf = 0;
    const loop = () => {
      const t = raceT();
      if (phaseRef.current === 'count' && t >= 0) {
        if (nativeAvailable) { try { nativePause(); } catch {} }
        sfx('go'); setP('play'); return;
      }
      const r = race.current;
      if (phaseRef.current === 'play' && r) {
        onEvents(advance(r, t));
        if (pendingFire.current && !r.over) {
          const last = log.current[log.current.length - 1];
          if (r.charge < CHARGE_MAX) pendingFire.current = false;
          else if (!last || r.t - last.t >= MIN_GAP_MS + 10) {
            pendingFire.current = false;
            const [u] = cleanLog([{ t: r.t, alts: [FIRE], conf: [] }]);
            log.current = [...log.current, u];
            onEvents(applyAnswer(r, u));
          }
        }
        const key = targetsFor(r).map((x) => `${x.id}:${x.word}`).join('|');
        if (!r.over && key !== activeKey.current && listening.current && !speaking.current) { voice.current?.stop(); listening.current = false; listen(); }
      }
      setFrame((n) => (n + 1) % 1e6);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    if (phase === 'play') listen();
    return () => cancelAnimationFrame(raf);
  }, [phase]); // eslint-disable-line

  function finish(e) {
    if (phaseRef.current === 'over') return;
    clearTimeout(restartT.current); voice.current?.stop(); listening.current = false;
    setEnd(e); setP('over');
    if (e.winner === 'me') sfx('win');
  }

  const leave = () => {
    const ss = sess.current;
    if (ss && phaseRef.current !== 'over') call({ action: 'leave', code: ss.code, pid: ss.pid, token: ss.token }).catch(() => {});
    clearTimeout(restartT.current); voice.current?.stop();
    sess.current = null;
  };
  const close = () => { leave(); onClose(); };
  useEffect(() => () => leave(), []); // eslint-disable-line

  /* ---------- screens ---------- */
  const me = { name, country, look };
  if (!support) {
    return (
      <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        <div className="race-panel"><p className="h2">سباق ضد لاعب</p><p>هذا الهاتف لا يدعم الاستماع. ثبّت حزمة الكلام من «تكلّم» ثم عد.</p></div>
      </div>
    );
  }

  if (phase === 'profile') {
    return <PlayerForm initial={player || guessPlayer(s.profile?.name)} onSave={(p) => { setPlayer(savePlayer(p)); setP('lobby'); }}
      onCancel={player ? () => setP('lobby') : close} />;
  }

  if (phase === 'lobby' || phase === 'busy') {
    return (
      <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        <div className="race-panel">
          <div className="race-hero" aria-hidden="true"><Avatar look={look} mode="idle" size={120} /></div>
          <p className="race-title">سباق ضد لاعب</p>
          <button className="rd-player" onClick={() => setP('profile')} aria-label="غيّر اسمك ودولتك">
            <span className="rd-player-flag" aria-hidden="true">{flagOf(country) || '🏳'}</span>
            <span className="rd-player-text"><b dir="auto">{name}</b><small>{countryNameAr(country)}</small></span>
            <span className="rd-player-edit">تعديل</span>
          </button>
          <button className="btn big wide race-go" disabled={phase === 'busy'} onClick={() => enter('quick')}>{phase === 'busy' ? <Spinner /> : 'ابحث عن منافس'}</button>
          <button className="btn ghost wide race-dress" disabled={phase === 'busy'} onClick={() => enter('create')}>أنشئ غرفة لصديق</button>
          <div className="rd-join">
            <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase().slice(0, 4))} placeholder="رمز الغرفة" aria-label="رمز الغرفة" dir="ltr" maxLength={4} />
            <button className="btn ghost race-dress" disabled={phase === 'busy' || joinCode.trim().length !== 4} onClick={() => enter('join')}>ادخل</button>
          </div>
          {err && <p className="error" role="alert" dir="auto">{err}</p>}
        </div>
      </div>
    );
  }

  if (phase === 'waiting') {
    return (
      <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={() => { leave(); setP('lobby'); }} aria-label="إلغاء"><Icon name="close" /></button>
        <div className="race-panel">
          <div className="race-hero" aria-hidden="true"><Avatar look={look} mode="idle" size={120} /></div>
          {quick.current
            ? <p className="race-title">نبحث عن منافس…</p>
            : (<><p className="race-title">أعطِ صديقك هذا الرمز</p><p className="rd-code" dir="ltr">{code}</p><p className="small race-best">يفتح «سباق ضد لاعب» ويكتبه في «رمز الغرفة».</p></>)}
          <Spinner />
        </div>
      </div>
    );
  }

  if (phase === 'over' && end) {
    const won = end.winner === 'me', draw = end.winner === 'draw';
    const why = /left/.test(end.reason) ? (won ? 'غادر منافسك السباق.' : 'غادرت السباق.') : /disconnected/.test(end.reason) ? (won ? 'انقطع اتصال منافسك.' : 'انقطع اتصالك.') : '';
    const t = (v) => (v?.finishedAt != null ? mmss(v.finishedAt) : '—');
    return (
      <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
        <button className="race-x" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        <div className="race-panel">
          <div className="race-hero" aria-hidden="true"><Avatar look={won ? look : opp?.look || null} mode="cheer" size={120} /></div>
          <p className="race-title">{won ? 'فزت بالسباق!' : draw ? 'تعادل!' : 'فاز منافسك'}</p>
          {why && <p className="small race-best">{why}</p>}
          <div className="rd-results">
            <div className={won ? 'win' : ''}><b>{flagOf(country)} أنت</b><span>{t(end.me)}</span><small>تجمّد {end.me?.hits ?? 0} · كسر {end.me?.broke ?? 0}</small></div>
            <div className={!won && !draw ? 'win' : ''}><b dir="auto">{flagOf(opp?.country)} {opp?.name || 'المنافس'}</b><span>{t(end.opp)}</span><small>تجمّد {end.opp?.hits ?? 0} · كسر {end.opp?.broke ?? 0}</small></div>
          </div>
          <button className="btn big wide race-go" onClick={() => { sess.current = null; setOpp(null); setP('lobby'); }}>سباق جديد</button>
          <button className="btn ghost wide race-dress" onClick={close}>رجوع</button>
        </div>
      </div>
    );
  }

  // count (VS, then 3-2-1) and play
  const t = raceT();
  const r = race.current;
  if (!r) return null;
  const o = phase === 'play' ? oppNow(oppView.current || { x: 0, t: 0 }, t, r.finish) : { x: 0 };
  const oppOnTrack = opp ? { ...o, name: opp.name, country: opp.country, look: opp.look } : null;
  return (
    <Track r={r} look={look} fx={fx} caption={caption} mic={mic} onMenu={close} opp={oppOnTrack} shots={shots}
      incoming={phase === 'play' && r.attacks.some((a) => !a.done && a.landAt > r.t && a.landAt - r.t < 2200) ? 1 : 0}
      weapon={phase === 'play' && !r.over ? { charge: r.charge, max: CHARGE_MAX, onFire: () => { pendingFire.current = true; } } : null}>
      {phase === 'count' && t < VS_UNTIL && opp?.name && <VsIntro me={me} them={opp} leftMs={VS_UNTIL - t} onClash={() => { sfx('smash'); buzz(40); }} />}
      {phase === 'count' && !(t < VS_UNTIL && opp?.name) && <div className="race-count" key={Math.ceil(-t / 1000)}>{t < 0 ? Math.min(3, Math.max(1, Math.ceil(-t / 1000))) : 'انطلق!'}</div>}
      {phase === 'play' && r.over && <div className="rd-wait" dir="rtl" lang="ar">وصلت! ننتظر النتيجة…</div>}
      {opp?.conn === 'lost' && phase === 'play' && <div className="rd-wait lost" dir="rtl" lang="ar">انقطع اتصال منافسك…</div>}
    </Track>
  );
}

/** The learner's name and country for races and duels (first time: before the lobby). */
function PlayerForm({ initial, onSave, onCancel }) {
  const [name, setName] = useState(initial?.name || '');
  const [cc, setCc] = useState(initial?.country || '');
  const ok = cleanPlayerName(name).length >= 2;
  const list = COUNTRIES.includes(cc) || !cc ? COUNTRIES : [cc, ...COUNTRIES];
  return (
    <div className="race race-card-screen ar-ui" dir="rtl" lang="ar">
      <button className="race-x" onClick={onCancel} aria-label="رجوع"><Icon name="close" /></button>
      <form className="race-panel" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ name, country: cc }); }}>
        <p className="race-title">من أنت في السباق؟</p>
        <p className="small race-best">يرى منافسوك اسمك وعلم دولتك.</p>
        <label className="rd-field"><span>اسمك</span>
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 20))} placeholder="مثلاً: Hadj" dir="auto" autoComplete="nickname" maxLength={20} />
        </label>
        <label className="rd-field"><span>دولتك</span>
          <select value={cc} onChange={(e) => setCc(e.target.value)}>
            <option value="">بدون علم</option>
            {list.map((c) => <option key={c} value={c}>{flagOf(c)} {countryNameAr(c)}</option>)}
          </select>
        </label>
        <div className="rd-preview" aria-hidden="true"><span>{flagOf(cc)}</span><b dir="auto">{cleanPlayerName(name) || '…'}</b></div>
        <button type="submit" className="btn big wide race-go" disabled={!ok}>حفظ</button>
      </form>
    </div>
  );
}
