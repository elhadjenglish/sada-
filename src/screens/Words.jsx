import React, { useMemo, useState } from 'react';
import { useStore, editWord, deleteWord, restoreWord } from '../lib/store.js';
import { statusOf, isStruggling, STATUS_LABEL } from '../lib/srs.js';
import { norm } from '../lib/text.js';
import { speakOnce } from '../lib/speech.js';
import { Icon, Sheet, Ar, toast } from '../ui.jsx';
import { highlight } from './Today.jsx';
import Wallpaper from './Wallpaper.jsx';
import { ProgressBar } from './Today.jsx';
import { PRACTICE_MIN_WORDS } from '../lib/nav.js';

const FILTERS = ['all', 'new', 'learning', 'review', 'mastered', 'struggling'];
const FILTER_LABEL = { all: 'الكل', new: 'جديدة', learning: 'أتعلّمها', review: 'للمراجعة', mastered: 'أتقنتها', struggling: 'أتعثّر فيها' };
const STATUS_AR = { new: 'جديدة', learning: 'أتعلّمها', review: 'للمراجعة', mastered: 'أتقنتها' };

/** The two cards under the collection: vocabulary practice (opens at PRACTICE_MIN_WORDS words) and the wallpaper. */
function WordCards({ count, go, onWallpaper }) {
  const open = count >= PRACTICE_MIN_WORDS;
  return (
    <>
      <button className="card words-card" onClick={() => (open ? go('practice') : go('listen'))}>
        <span className="row gap">
          <span className={`speak-ico ${open ? 'plum' : 'grey'}`} aria-hidden="true"><Icon name={open ? 'practice' : 'words'} size={20} /></span>
          <span className="words-card-text">
            <span className="h3">تدرّب على كلماتك</span>
            <span className="small muted">{open ? 'تمارين مبنية على كلماتك أنت' : `تمارين مبنية على كلماتك · تُفتح بعد ${PRACTICE_MIN_WORDS} كلمات`}</span>
          </span>
        </span>
        {!open && <ProgressBar value={count / PRACTICE_MIN_WORDS} />}
      </button>
      <button className="card words-card" onClick={onWallpaper}>
        <span className="row gap">
          <span className="speak-ico sun" aria-hidden="true"><Icon name="today" size={20} /></span>
          <span className="words-card-text">
            <span className="h3">خلفية من كلماتك</span>
            <span className="small muted">اجعل كلماتك خلفية لهاتفك لتراها كل يوم</span>
          </span>
        </span>
      </button>
    </>
  );
}

export default function Words({ go }) {
  const s = useStore();
  const [f, setF] = useState('all');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState(null);
  const lang = s.profile.explainLang;

  const list = useMemo(() => {
    const query = norm(q);
    return s.words.filter((w) => {
      if (f === 'struggling' ? !isStruggling(w) : f !== 'all' && statusOf(w) !== f) return false;
      return !query || norm(`${w.word} ${w.meaning_en}`).includes(query) || (w.meaning_ar || '').includes(q.trim());
    });
  }, [s.words, f, q]);

  const open = s.words.find((w) => w.id === openId);
  const [wp, setWp] = useState(false);
  if (wp) return <Wallpaper onClose={() => setWp(false)} />;

  if (s.words.length === 0) {
    return (
      <div className="screen ar-ui" dir="rtl" lang="ar">
        <header className="top row"><h1 className="h1 grow">كلماتي</h1><span className="small muted">0 كلمة</span></header>
        <section className="card words-empty">
          <span className="speak-ico plum big" aria-hidden="true"><Icon name="listen" size={32} /></span>
          <p className="h3">مجموعتك تبدأ من أذنيك</p>
          <p className="muted">افتح حلقة واضغط على كلمة لا تعرفها. معناها، والجملة التي سمعتها فيها، ستُحفظ هنا.</p>
          <button className="btn primary" onClick={() => go('listen')}>افتح حلقة</button>
        </section>
        <WordCards count={0} go={go} onWallpaper={() => setWp(true)} />
      </div>
    );
  }

  return (
    <div className="screen ar-ui" dir="rtl" lang="ar">
      <header className="top row"><h1 className="h1 grow">كلماتي <span className="count">{s.words.length}</span></h1></header>
      <WordCards count={s.words.length} go={go} onWallpaper={() => setWp(true)} />
      <label className="search">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث في كلماتك" aria-label="ابحث في كلماتك" />
      </label>
      <div className="chips scroll" role="group" aria-label="تصفية الكلمات">
        {FILTERS.map((k) => (
          <button key={k} className={`chip ${f === k ? 'on' : ''}`} onClick={() => setF(k)} aria-pressed={f === k}>{FILTER_LABEL[k]}</button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="muted empty">لا توجد كلمات هنا بعد.</p>
      ) : (
        <ul className="word-list">
          {list.map((w) => {
            const st = statusOf(w);
            return (
              <li key={w.id}>
                <button className="word-row" dir="ltr" onClick={() => setOpenId(w.id)}>
                  <span className={`dot st-${st}`} aria-hidden="true" />
                  <span className="wr-main">
                    <span className="wr-word">{w.word}{w.kind === 'phrase' && <span className="flag">phrase</span>}{isStruggling(w) && <span className="flag">asked {w.asks}×</span>}</span>
                    <span className="wr-mean">
                      {lang !== 'en' && w.meaning_ar ? <Ar>{w.meaning_ar}</Ar> : w.meaning_en}
                    </span>
                  </span>
                  <span className="small muted ar">{STATUS_AR[st]}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <WordDetail word={open} onClose={() => setOpenId(null)} />
    </div>
  );
}

function WordDetail({ word, onClose }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  if (!word) return <Sheet open={false} />;

  const startEdit = () => { setDraft({ word: word.word, meaning_ar: word.meaning_ar, meaning_en: word.meaning_en, example: word.example }); setEditing(true); };
  const saveEdit = () => {
    if (!draft.word.trim()) return toast('The word can’t be empty.');
    editWord(word.id, { ...draft, word: draft.word.trim() });
    setEditing(false);
  };
  const remove = () => {
    const copy = word;
    deleteWord(word.id);
    onClose();
    toast(`Deleted “${copy.word}”.`, { label: 'Undo', run: () => restoreWord(copy) });
  };
  const st = statusOf(word);
  const nextDue = new Date(word.srs.due);

  return (
    <Sheet open onClose={() => { setEditing(false); onClose(); }} label={`Word: ${word.word}`} tall>
      {editing ? (
        <div className="edit">
          <label className="label" htmlFor="ew">Word</label>
          <input id="ew" className="input" value={draft.word} onChange={(e) => setDraft({ ...draft, word: e.target.value })} />
          <label className="label" htmlFor="ea">Arabic meaning</label>
          <input id="ea" className="input" dir="rtl" lang="ar" value={draft.meaning_ar} onChange={(e) => setDraft({ ...draft, meaning_ar: e.target.value })} />
          <label className="label" htmlFor="ee">English meaning</label>
          <input id="ee" className="input" value={draft.meaning_en} onChange={(e) => setDraft({ ...draft, meaning_en: e.target.value })} />
          <label className="label" htmlFor="ex">Example</label>
          <textarea id="ex" className="input area sm" value={draft.example} onChange={(e) => setDraft({ ...draft, example: e.target.value })} />
          <div className="row gap"><button className="btn ghost grow" onClick={() => setEditing(false)}>Cancel</button><button className="btn primary grow" onClick={saveEdit}>Save changes</button></div>
        </div>
      ) : (
        <div className="detail">
          <div className="ask-head">
            <button className="ask-word" onClick={() => speakOnce(word.lemma || word.word)} aria-label={`Hear ${word.word}`}>{word.word} <Icon name="speaker" size={20} /></button>
            <span className="muted small">{[word.pos, word.ipa && `/${word.ipa.replace(/^\/|\/$/g, '')}/`].filter(Boolean).join('  ')}</span>
          </div>
          {word.meaning_ar && <Ar className="big-ar">{word.meaning_ar}</Ar>}
          {word.meaning_en && <p className="def">{word.meaning_en}</p>}
          {word.example && <p className="example">“{word.example}”</p>}

          {word.contexts?.length > 0 && (
            <div className="where">
              <p className="small muted">Where you heard it</p>
              {word.contexts.map((c, i) => (
                <blockquote key={i}>“{highlight(c.sentence, word.word)}”<cite>{c.title}</cite></blockquote>
              ))}
            </div>
          )}

          <dl className="facts">
            <div><dt>Status</dt><dd className={`st-txt st-${st}`}>{STATUS_LABEL[st]}</dd></div>
            <div><dt>Caught</dt><dd>{new Date(word.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</dd></div>
            <div><dt>Asked</dt><dd>{word.asks}×</dd></div>
            <div><dt>Next review</dt><dd>{nextDue <= new Date() ? 'Now' : nextDue.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</dd></div>
          </dl>

          <div className="row gap">
            <button className="btn ghost" onClick={remove}><Icon name="trash" size={18} /> Delete</button>
            <button className="btn secondary grow" onClick={startEdit}>Edit</button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
