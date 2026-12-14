import React, { useMemo, useState } from 'react';
import { useStore, update, todayKey, streakOf, gradeWord, logActivity } from '../lib/store.js';
import { statusOf, isDue, isStruggling } from '../lib/srs.js';
import { EPISODES, levelDistance } from '../lib/episodes.js';
import { Icon, Ar } from '../ui.jsx';
import { speakOnce } from '../lib/speech.js';
import { worldsPosition } from '../lib/nav.js';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'صباح الخير' : 'مساء الخير';
}
const AR_DATE = { weekday: 'long', day: 'numeric', month: 'long', numberingSystem: 'latn' };
export const daysAr = (n) => (n === 0 ? '0 أيام' : n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n >= 3 && n <= 10 ? `${n} أيام` : `${n} يوماً`);

export default function Today({ go, openSettings }) {
  const s = useStore();
  const { profile, words, activity, progress } = s;
  const now = Date.now();
  const due = useMemo(() => words.filter((w) => isDue(w, now)).slice(0, 5), [words]); // eslint-disable-line
  const showReview = due.length > 0 && s.reviewSkippedOn !== todayKey();
  const streak = streakOf(activity);
  const allEps = [...s.customEpisodes, ...EPISODES];

  const lastEp = Object.entries(progress)
    .filter(([id, p]) => !p.done && allEps.some((e) => e.id === id))
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)[0];
  const continueEp = lastEp && allEps.find((e) => e.id === lastEp[0]);
  const suggestion = EPISODES
    .filter((e) => !progress[e.id]?.done && e.id !== continueEp?.id)
    .sort((a, b) => levelDistance(a.level, profile.level) - levelDistance(b.level, profile.level))[0];

  const counts = words.reduce((acc, w) => { acc[statusOf(w, now)]++; return acc; }, { new: 0, learning: 0, review: 0, mastered: 0 });
  const struggling = words.filter(isStruggling).slice(0, 6);

  const pos = worldsPosition();
  const listenEp = continueEp || suggestion;
  const listenedToday = Object.values(progress).some((p) => p.updatedAt && todayKey(new Date(p.updatedAt)) === todayKey());
  const reviewedToday = words.length > 0 && due.length === 0;

  return (
    <div className="screen ar-ui" dir="rtl" lang="ar">
      <header className="top">
        <div>
          <p className="muted small">{new Date().toLocaleDateString('ar-DZ', AR_DATE)}</p>
          <h1 className="h1">{greeting()}{profile.name ? `، ${profile.name}` : ''}</h1>
        </div>
        <button className="icon-btn" onClick={openSettings} aria-label="الإعدادات"><Icon name="settings" /></button>
      </header>

      <WeekStrip activity={activity} streak={streak} />

      <section className="card today-hero">
        <span className="small speak-dim">تحدّي اليوم · دقيقتان</span>
        <span className="today-hero-title">قل الكلمات قبل أن تسقط</span>
        <span className="small speak-dim">العالم {pos.worldNo} · المرحلة {pos.stage}. صدى يسمعك ويقول لك فوراً إن كان نطقك صحيحاً.</span>
        <button className="today-mic" onClick={() => go('speak')} aria-label="ابدأ التدرّب على النطق"><Icon name="mic" size={32} /></button>
        <span className="today-mic-label">اضغط وتكلّم</span>
      </section>

      {showReview && <div dir="ltr" lang="en"><QuickReview words={due} lang={profile.explainLang} /></div>}

      <section className="block">
        <h2 className="h3">خطة اليوم</h2>
        <ul className="plan">
          <li><PlanRow done={listenedToday} title={continueEp ? 'تابع الاستماع' : 'استمع لحلقة'}
            sub={listenEp ? <><span dir="ltr">{listenEp.title}</span>{listenEp.minutes ? ` · ${listenEp.minutes} د` : ''}</> : 'اختر حلقة'}
            onClick={() => go('listen', listenEp ? { episodeId: listenEp.id } : {})} /></li>
          <li><PlanRow done={false} title="تدرّب على النطق" sub={`العالم ${pos.worldNo} · المرحلة ${pos.stage} · 5 د`} onClick={() => go('speak')} /></li>
          <li><PlanRow done={reviewedToday} title="راجع كلماتك"
            sub={words.length === 0 ? 'ستظهر هنا بعد أن تجمع أول كلمة' : due.length ? `${due.length} كلمات حان وقت مراجعتها` : 'لا شيء للمراجعة الآن'}
            onClick={() => go('words')} /></li>
        </ul>
      </section>

      {words.length > 0 && (
        <section className="block">
          <div className="row between">
            <h2 className="h3">كلماتك</h2>
            <button className="link" onClick={() => go('words')}>عرض الكل</button>
          </div>
          <div className="statline">
            <Stat n={counts.new} label="جديدة" tone="plum" />
            <Stat n={counts.learning} label="أتعلّمها" tone="ink" />
            <Stat n={counts.review} label="للمراجعة" tone="sun" />
            <Stat n={counts.mastered} label="أتقنتها" tone="mint" />
          </div>
          {struggling.length > 0 && (
            <div className="struggle">
              <p className="small muted">كلمات تعود إليك كثيراً</p>
              <div className="chips" dir="ltr">
                {struggling.map((w) => <span key={w.id} className="chip caught">{w.word}</span>)}
              </div>
              <button className="btn secondary" onClick={() => go('practice')}>تدرّب عليها</button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function PlanRow({ done, title, sub, onClick }) {
  return (
    <button className="plan-row" onClick={onClick}>
      <span className={`plan-check ${done ? 'on' : ''}`} aria-hidden="true">{done && <Icon name="check" size={16} />}</span>
      <span className="plan-text"><span className="plan-title">{title}{done ? <span className="sr-only"> (تم)</span> : null}</span><span className="small muted">{sub}</span></span>
      <Icon name="back" size={18} />
    </button>
  );
}

function Stat({ n, label, tone }) {
  return <div className={`stat t-${tone}`}><b>{n}</b><span>{label}</span></div>;
}

export function ProgressBar({ value }) {
  return <span className="pbar" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${Math.min(100, value * 100)}%` }} /></span>;
}

function WeekStrip({ activity, streak }) {
  const days = [...Array(7)].map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return { k: todayKey(d), label: d.toLocaleDateString('ar-DZ', { weekday: 'narrow' }), today: i === 6 };
  });
  return (
    <div className="week">
      <div className="week-days">
        {days.map((d) => (
          <span key={d.k} className={`wd ${activity[d.k] ? 'on' : ''} ${d.today ? 'today' : ''}`}>
            <i aria-hidden="true" />{d.label}
          </span>
        ))}
      </div>
      <span className="streak"><Icon name="flame" size={18} fill />{daysAr(streak)}</span>
    </div>
  );
}

function QuickReview({ words, lang }) {
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(0);
  const w = words[i];

  const answer = (q) => {
    gradeWord(w.id, q, 'quick-review');
    logActivity('reviewed');
    setDone(done + 1);
    setShown(false);
    setI(i + 1);
  };
  const skip = () => update((s) => ({ ...s, reviewSkippedOn: todayKey() }));

  if (!w) {
    return (
      <section className="card review done">
        <p className="h3">Review done. {done} word{done === 1 ? '' : 's'} refreshed.</p>
        <p className="muted small">They’ll come back right before you’d forget them.</p>
      </section>
    );
  }
  const ctx = w.contexts?.[0]?.sentence;
  return (
    <section className="card review" aria-label="Quick review">
      <div className="row between">
        <span className="small muted">Quick review · {i + 1} of {words.length}</span>
        <button className="link" onClick={skip}>Skip for today</button>
      </div>
      <button className="review-word" onClick={() => speakOnce(w.word)} aria-label={`Hear ${w.word}`}>
        {w.word} <Icon name="speaker" size={18} />
      </button>
      {ctx && <p className="ctx">“{highlight(ctx, w.word)}”</p>}
      {shown ? (
        <>
          <div className="meaning">
            {lang !== 'en' && w.meaning_ar && <Ar className="big-ar">{w.meaning_ar}</Ar>}
            {lang !== 'ar' && w.meaning_en && <p>{w.meaning_en}</p>}
            {lang === 'ar' && !w.meaning_ar && <p>{w.meaning_en}</p>}
          </div>
          <div className="row gap">
            <button className="btn ghost grow" onClick={() => answer(1)}>I forgot</button>
            <button className="btn primary grow" onClick={() => answer(4)}>I knew it</button>
          </div>
        </>
      ) : (
        <button className="btn secondary wide" onClick={() => setShown(true)}>Show meaning</button>
      )}
    </section>
  );
}

export function highlight(sentence, word) {
  const re = new RegExp(`\\b(${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*)`, 'i');
  const parts = sentence.split(re);
  return parts.map((p, i) => (i % 2 === 1 ? <mark key={i} className="mk">{p}</mark> : p));
}
