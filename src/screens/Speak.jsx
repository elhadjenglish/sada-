// تكلّم: everything spoken in one tab. Worlds first, then Free play and Duel, the sounds they train, and the
// offline speech packs. The games themselves are unchanged (same judge, same rules in every mode).
import React, { useState } from 'react';
import Rush from './Rush.jsx';
import Battle from './Battle.jsx';
import Worlds from './Worlds.jsx';
import Race from './Race.jsx';
import RaceDuel from './RaceDuel.jsx';
import { Avatar } from '../components/Person.jsx';
import { loadAvatar } from '../lib/avatar.js';
import { Icon } from '../ui.jsx';
import { ProgressBar } from './Today.jsx';
import { WORLDS } from '../lib/worlds.js';
import { worldsPosition } from '../lib/nav.js';
import { loadRushStats } from '../lib/rush.js';
import { packStatus } from '../lib/speechPack.js';
import { accStatus } from '../lib/accuracyPack.js';
import SpeechPackPanel from '../components/SpeechPackPanel.jsx';
import AccuracyPackPanel from '../components/AccuracyPackPanel.jsx';

export const SOUNDS = ['p · b', 'v · f', 'th · s · t', 'i · ee'];

export default function Speak({ initial = null }) {
  const [mode, setMode] = useState(initial);
  if (mode === 'worlds') return <Worlds onClose={() => setMode(null)} onFreePlay={() => setMode('solo')} onDuel={() => setMode('duel')} />;
  if (mode === 'duel') return <Battle onClose={() => setMode(null)} />;
  if (mode === 'solo') return <Rush onClose={() => setMode(null)} />;
  if (mode === 'race') return <Race onClose={() => setMode(null)} onDuel={() => setMode('raceDuel')} />;
  if (mode === 'raceDuel') return <RaceDuel onClose={() => setMode('race')} />;

  const pos = worldsPosition();
  const best = loadRushStats().best;
  const speech = packStatus();
  const acc = accStatus();
  const offline = speech?.state === 'ready' && speech?.engine !== 'android';

  return (
    <div className="screen ar-ui" dir="rtl" lang="ar">
      <header className="top">
        <div>
          <h1 className="h1">تكلّم</h1>
          <p className="muted">قل الكلمات بصوتك، وصدى يسمعك ويحكم على نطقك فوراً{offline ? '، حتى بدون إنترنت' : ''}.</p>
        </div>
      </header>

      <section className="card speak-worlds">
        <div className="row between">
          <span className="small speak-dim">العوالم</span>
          <span className="small speak-dim">العالم {pos.worldNo} · المرحلة {pos.stage} من {pos.of}</span>
        </div>
        <p className="h2">3 عوالم من الإنجليزية اليومية والأصوات الصعبة</p>
        <ProgressBar value={((pos.worldNo - 1) * pos.of + pos.stage - 1) / (WORLDS.length * pos.of)} />
        <button className="btn big wide speak-go" onClick={() => setMode('worlds')}>تابع</button>
      </section>

      <button className="card speak-race" onClick={() => setMode('race')}>
        <span className="speak-race-art" aria-hidden="true"><Avatar look={loadAvatar()} mode="run" size={60} /></span>
        <span className="speak-race-text">
          <span className="h3">سباق الكلام <span className="race-beta">تجريبي</span></span>
          <span className="small">اكسر الصخور بالكلمات وابنِ الجسور بالجمل حتى خط النهاية.</span>
        </span>
      </button>

      <div className="speak-pair">
        <button className="card speak-mode" onClick={() => setMode('solo')}>
          <span className="speak-ico plum" aria-hidden="true"><Icon name="mic" size={22} /></span>
          <span className="h3">لعب حر</span>
          <span className="small muted">الكلمات تسقط، قلها قبل أن تصل.{best ? ` أفضل نتيجة: ${best}` : ''}</span>
        </button>
        <button className="card speak-mode" onClick={() => setMode('duel')}>
          <span className="speak-ico sun" aria-hidden="true"><Icon name="flame" size={22} /></span>
          <span className="h3">مبارزة</span>
          <span className="small muted">نافس لاعباً آخر على نفس الكلمات.</span>
        </button>
      </div>

      <section className="block">
        <h2 className="h3">الأصوات التي تتدرّب عليها</h2>
        <div className="chips">
          {SOUNDS.map((x) => <span key={x} className="chip" dir="ltr">{x}</span>)}
        </div>
      </section>

      {acc?.state === 'ready' && (
        <p className="small speak-ok"><Icon name="check" size={18} /> حزمة الدقة مفعّلة · يعمل بدون إنترنت</p>
      )}
      <div dir="ltr" lang="en"><SpeechPackPanel compact /><AccuracyPackPanel compact /></div>
    </div>
  );
}
