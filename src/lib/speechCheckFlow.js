// The Speech check run, as a plain state machine (no React), so the whole flow is tested with a fake microphone and
// fake timers (tests/speechCheckFlow.test.mjs). SpeechCheck.jsx only draws its state and forwards taps.
//
// One card:
//   1. main take   the offline engine (Parakeet) listens; the big word on screen is the word to say. Its audio is kept
//                  as ONE recording, holding only audio from after the take started (no pre-roll), and a beep, click
//                  or tap does not end the take (the phone drops non-speech sounds and keeps listening). "Say it now"
//                  shows only once the microphone really listens (the engine's "ready").
//                  "Nothing heard" -> the same card is taken again, up to 3 times; each take is its own recording.
//   2. review      the result of THAT recording: "Card 3 · Parakeet heard 'Pack.' -> Close" and the question "what did
//                  you actually say?". An answer is stored with that recording's id and moves on at once; with no
//                  answer the card moves on by itself after REVIEW_MS (answer later on the results screen). The
//                  question is never shown while another take is being recorded.
//   3. phone take  only if "Also test the phone's recogniser" was chosen: ONE live take for the phone's recogniser
//                  (Sada's microphone is closed first so the recogniser really gets the audio). No recording, no
//                  answer to give, never repeated.
// Without the offline engine, the main take is the phone's recogniser and there is no recording or review.
import { CHECK_ITEMS, judgeAttempt, attemptLabel, judgementRecord, truthLabelable, truthRecord } from './speechCheck.js';
import { listenCandidates } from './pronounce.js';

export const REVIEW_MS = 5000;
export const NOTHING_HEARD_TRIES = 3;

/** Judge v4: the lesson word and its rival, for the accuracy pack (the rival is scored in every mode, as in the bake-off). */
export const judgeTargetsOf = (it) => ({ targets: [{ id: 1, word: it.target }], rivals: it.rival ? [{ word: it.rival, of: 1 }] : [] });
export const candidatesOf = (it) => listenCandidates([{ id: 1, word: it.target }], it.rival ? [{ word: it.rival, of: 1 }] : []);

/** The line under a card whose word to say is not the lesson word. The big word on screen is always the word to say. */
export function cardHint(it) {
  if (!it || it.say === it.target) return null;
  if (it.rival && it.say === it.rival) return `Say the word on screen. This card checks that Sada notices “${it.say}” when the lesson word is “${it.target}”.`;
  return `Say the word on screen. This card checks that Sada notices a different word when the lesson word is “${it.target}”.`;
}

/** Stores what the learner actually said with that attempt's recording. -> the record (with stored: bool), or null. */
export function storeTruth(native, attempt, status, text) {
  const rec = truthRecord(attempt, status, text);
  if (!rec) return null;
  let stored = false;
  try { stored = !!native?.rushTruthRecording?.(String(attempt.recId), JSON.stringify(rec)); } catch {}
  return { ...rec, stored };
}

/**
 * voice: () => { start(opts) -> session id, stop() }   native: window.SadaNative (or a fake)
 * useSada: the offline engine is installed   phoneTest: also one live take for the phone's recogniser
 * onChange(state) after every change; onFinish(run) once, when the run ends.
 */
export function createCheckFlow({ items = CHECK_ITEMS, voice, native = null, useSada = false, phoneTest = false, mic = 'phone',
  setT = setTimeout, clearT = clearTimeout, now = () => Date.now(), onChange = () => {}, onFinish = () => {} }) {
  const st = { phase: 'idle', i: 0, step: 'main', status: 'wait', prompt: '', last: null, review: null, ignored: 0 };
  let rows = [];
  let runId = null, seq = 0, cur = null, cause = null, tries = 0, live = false;
  let timer = null, reviewTimer = null;

  const state = () => ({ ...st, item: items[st.i], rows, runId });
  const emit = () => onChange(state());
  const v = () => (typeof voice === 'function' ? voice() : voice);
  const item = () => items[st.i];
  const later = (fn, ms) => { clearT(timer); timer = setT(() => { timer = null; fn(); }, ms); };
  const clearTimers = () => { clearT(timer); timer = null; clearT(reviewTimer); reviewTimer = null; };

  const row = () => {
    const it = item();
    let r = rows.find((x) => x.n === it.n);
    if (!r) { r = { n: it.n, target: it.target, say: it.say, rival: it.rival || null, said: it.said, mode: it.mode, cat: it.cat }; rows = [...rows, r]; }
    return r;
  };
  // an attempt goes into the results and, when it has a recording, into that recording's own metadata
  const keep = (r, rec) => {
    rec.at = now();
    r.attempts = [...(r.attempts || []), rec];
    if (rec.recId) { try { native?.rushLabelRecording?.(String(rec.recId), JSON.stringify(rec)); } catch {} }
    return rec;
  };
  const newLabel = (it, take) => {
    seq += 1;
    const earlier = (row().attempts || []).filter((a) => a.engine !== 'phone-replay' && a.kind !== 'recheck' && a.take !== 'second').length;
    const t = take || (earlier === 0 ? 'first' : 'retry');
    return attemptLabel(it, { runId, attemptId: `${runId}-a${seq}`, take: t, tryIndex: t === 'second' ? 0 : earlier,
      retryCause: t === 'retry' ? (cause || 'unknown') : null, condition: mic });
  };
  // the take being heard ended without an answer (Again, Skip, Stop): kept as cancelled, never re-used
  const cancelPending = (why) => {
    const c = cur;
    if (!c || c.done) return;
    c.done = true;
    const it = items.find((x) => x.n === c.label?.item);
    const r = it && rows.find((x) => x.n === it.n);
    if (r) keep(r, { ...judgementRecord(it, c.label, {}, { engine: c.engine, sessionId: c.sessionId }), reason: `cancelled-${why}`, ignoredSounds: c.ignored || 0 });
  };

  const listen = () => {
    if (!live) return;
    const it = item();
    st.review = null; st.ignored = 0;
    if (st.step === 'phone') {
      cur = { label: newLabel(it, 'second'), engine: 'android', sessionId: null, done: false, ignored: 0 };
      st.status = 'wait'; st.prompt = `Phone recogniser test: say “${it.say}” once more`; emit();
      cur.sessionId = v()?.start({ engine: 'android' }) ?? null;
      return;
    }
    const label = newLabel(it);
    cause = null;
    cur = { label, engine: useSada ? 'sada' : 'android', sessionId: null, done: false, ignored: 0 };
    st.status = 'wait'; st.prompt = ''; emit();
    cur.sessionId = v()?.start(useSada
      ? { engine: 'sada', keep: true, candidates: candidatesOf(it), label, preRoll: false, speechGate: true, judgeTargets: () => judgeTargetsOf(it) }
      : { engine: 'android' }) ?? null;
  };

  const next = () => {
    clearTimers();
    tries = 0; st.step = 'main'; st.review = null;
    if (st.i + 1 >= items.length) { finish(); return; }
    st.i += 1; emit();
    later(listen, 700);
  };
  // after the main take of a card: the phone's recogniser (if chosen and the main take was the offline engine), or the next card
  const afterMain = () => {
    if (phoneTest && useSada) { clearTimers(); st.step = 'phone'; st.review = null; tries = 0; emit(); later(listen, 600); }
    else next();
  };
  const startReview = (rec) => {
    const it = item();
    st.step = 'review'; st.status = 'done';
    st.review = { attempt: rec, n: it.n, index: st.i, say: it.say, heard: rec.transcript, verdict: rec.verdict, why4: rec.why4 ?? null, tip4: rec.tip4 ?? null, holding: false };
    emit();
    clearT(reviewTimer); reviewTimer = setT(endReview, REVIEW_MS);
  };
  const endReview = () => {
    if (st.step !== 'review') return;
    clearT(reviewTimer); reviewTimer = null;
    st.review = null;
    afterMain();
  };

  const onResult = (e, c) => {
    const it = item(); const r = row();
    if (e.engine === 'sada' && st.step === 'main') {
      const a = { alts: e.alts || [], ac: e.ac, snr: e.snr, mic: e.mic, asrMs: e.asrMs, refereeMs: e.refereeMs, latencyMs: e.latencyMs ?? null,
        recId: e.recId || null, engineMode: e.engineMode ?? null, ...(e.pk ? { pk: e.pk } : {}) };
      r.sadaRaw = a; r.sada = judgeAttempt(it, a).now;
      const rec = keep(r, { ...judgementRecord(it, c.label, a, { engine: 'sada', sessionId: e.session ?? c.sessionId }), ignoredSounds: c.ignored || 0 });
      st.last = { engine: 'Sada', heard: a.alts[0] || '', verdict: r.sada };
      if (truthLabelable(rec)) startReview(rec); else afterMain();
      return;
    }
    // the phone's recogniser: the live take of step 3, or the main take when the offline engine isn't installed
    const a = { alts: e.alts || [], conf: e.conf || [], latencyMs: e.latencyMs ?? null, same: false };
    const j = judgeAttempt(it, a);
    r.androidRaw = a; r.android = j.now; r.before = j.before;
    keep(r, { ...judgementRecord(it, c.label, a, { engine: 'android', sessionId: c.sessionId }), sadaMic: c.sadaMic ?? null });
    st.last = { engine: 'Phone', heard: a.alts[0] || '', verdict: r.android, before: r.before };
    next();
  };

  const onError = (e, c) => {
    tries += 1;
    const it = item(); const r = row();
    keep(r, { ...judgementRecord(it, c.label, { recId: e.recId || null }, { engine: c.engine, sessionId: c.sessionId }),
      reason: `error-${e.kind}${e.code != null ? `-${e.code}` : ''}`, ignoredSounds: c.ignored || 0, ...(c.sadaMic ? { sadaMic: c.sadaMic } : {}) });
    cause = e.kind === 'neutral' ? 'nothing-heard' : e.kind === 'busy' ? 'busy' : `error-${e.kind}`;
    const why = `${e.kind}${e.code != null ? ` (${e.code})` : ''}`;
    if (st.step === 'phone') { // one take only, whatever happened
      r.failures = { ...(r.failures || {}), android: why };
      st.last = { note: `Phone recogniser: no answer (${e.kind}).` };
      next(); return;
    }
    if (e.kind === 'neutral' && tries < NOTHING_HEARD_TRIES) { st.last = { note: 'Nothing heard. Say it again.' }; st.status = 'wait'; emit(); later(listen, 400); return; }
    if (e.kind === 'busy' && tries < 4) { later(listen, 500); return; }
    const which = useSada ? 'sada' : 'android';
    r.failures = { ...(r.failures || {}), [which]: why };
    st.last = { note: e.kind === 'permission' ? 'Microphone not allowed.' : `No answer from the ${which === 'sada' ? 'offline engine' : 'phone’s recogniser'} (${e.kind}).` };
    if (e.kind === 'permission' || e.kind === 'unavailable') { finish(); return; }
    afterMain();
  };

  const onVoice = (e) => {
    if (!live || !e || !e.type) return;
    if (e.type === 'permission') { if (e.granted) listen(); return; }
    const c = cur;
    // only the open take's own events count (the session gate already drops stale ones)
    if (!c || c.done || (c.sessionId != null && e.session != null && e.session !== c.sessionId)) return;
    if (e.type === 'ready') { st.status = 'listening'; emit(); }
    else if (e.type === 'speech') { st.status = 'hearing'; emit(); }
    else if (e.type === 'endspeech') { st.status = 'thinking'; emit(); }
    else if (e.type === 'ignored') {
      c.ignored = (c.ignored || 0) + 1; st.ignored = c.ignored; st.status = 'listening';
      st.last = { note: 'That sounded like a beep or a tap, not a word. Say the word.' }; emit();
    } else if (e.type === 'mic') c.sadaMic = e.sadaMic;
    else if (e.type === 'result') { c.done = true; onResult(e, c); }
    else if (e.type === 'error') { c.done = true; onError(e, c); }
  };

  const finish = () => {
    if (st.phase === 'done') return;
    live = false; clearTimers();
    try { v()?.stop(); } catch {}
    cancelPending('stopped');
    st.phase = 'done'; st.review = null; st.status = 'wait';
    onFinish({ v: 3, flow: 'review', runId, at: new Date(now()).toISOString(), mic, phoneTest: !!(phoneTest && useSada), rows });
    emit();
  };

  return {
    start() {
      runId = `run${now()}`; seq = 0; cur = null; cause = null; tries = 0; rows = [];
      Object.assign(st, { phase: 'run', i: 0, step: 'main', status: 'wait', prompt: '', last: null, review: null, ignored: 0 });
      live = true; emit(); later(listen, 500);
    },
    onVoice,
    /** Again: a new take of this card (a new recording); the take being heard, if any, is kept as cancelled. */
    redo() {
      if (!live) return;
      try { v()?.stop(); } catch {}
      cancelPending('again'); clearTimers();
      st.review = null; cause = 'user-again'; tries = 0; st.step = 'main'; st.last = null; emit();
      later(listen, 300);
    },
    /** Skip: on to the next card. A card with no result yet is marked skipped (left out of the summary). */
    skip() {
      if (!live) return;
      try { v()?.stop(); } catch {}
      cancelPending('skipped');
      const r = row();
      if (r.sada == null && r.android == null) r.skipped = true;
      next();
    },
    stop: finish,
    /** The answer for the recording under review; moves on shortly after. False if not usable (e.g. empty text). */
    answer(status, text) {
      if (st.step !== 'review' || !st.review) return false;
      const rec = storeTruth(native, st.review.attempt, status, text);
      if (!rec) return false;
      st.review.attempt.truth = rec; // the same attempt object as in this run's rows
      st.review = { ...st.review, answered: rec };
      emit();
      clearT(reviewTimer); reviewTimer = setT(endReview, 400);
      return true;
    },
    /** The learner is typing an answer: the review waits for it. */
    holdReview() { if (st.step === 'review' && st.review) { clearT(reviewTimer); reviewTimer = null; st.review = { ...st.review, holding: true }; emit(); } },
    nextNow: () => endReview(),
    get state() { return state(); },
  };
}
