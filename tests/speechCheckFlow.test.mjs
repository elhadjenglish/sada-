// The whole Speech check flow with a fake phone: sessions, recordings and their metadata lines as RushHub writes
// them, and fake timers. Checks that every answer lands on the exact recording it describes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCheckFlow, cardHint, REVIEW_MS, NOTHING_HEARD_TRIES } from '../src/lib/speechCheckFlow.js';
import { CHECK_ITEMS } from '../src/lib/speechCheck.js';
import { createSessionGate, WATCHDOG_MS } from '../src/lib/rushVoice.js';

function clock() {
  let t = 0; let q = []; let id = 0;
  return {
    now: () => 1796800000000 + t,
    setT: (fn, ms) => { const k = ++id; q.push({ k, at: t + ms, fn }); return k; },
    clearT: (k) => { q = q.filter((x) => x.k !== k); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at || a.k - b.k);
        const x = q[0];
        if (!x || x.at > end) break;
        q.shift(); t = x.at; x.fn();
      }
      t = end;
    },
  };
}

/** The phone: sessions, kept recordings and their metadata lines (capture / judgement / truth), as RushHub does. */
function fakePhone() {
  let sid = 0; let rec = 0;
  const p = {
    sessions: [], recordings: {}, stops: 0,
    open: null,
    start(opts) { sid += 1; p.sessions.push({ sid, opts }); p.open = { sid, opts }; return sid; },
    stop() { p.stops += 1; p.open = null; },
    native: {
      rushLabelRecording(id, json) { return p.append(id, { ...JSON.parse(json), type: 'judgement' }); },
      rushTruthRecording(id, json) { return p.append(id, { ...JSON.parse(json), type: 'truth' }); },
    },
    append(id, line) { if (!p.recordings[id]) return false; p.recordings[id].push(line); return true; },
  };
  p.voice = { start: (o) => p.start(o), stop: () => p.stop() };
  return p;
}

function setup({ useSada = true, phoneTest = false, items = CHECK_ITEMS } = {}) {
  const c = clock(); const phone = fakePhone();
  const states = []; let run = null; let finished = 0;
  const f = createCheckFlow({ items, voice: () => phone.voice, native: phone.native, useSada, phoneTest, mic: 'phone',
    setT: c.setT, clearT: c.clearT, now: c.now, onChange: (s) => states.push(s), onFinish: (r) => { run = r; finished += 1; } });
  // what the phone does for the open session
  const ev = (e) => f.onVoice({ ...e, session: phone.open?.sid });
  const ready = () => ev({ type: 'ready' });
  const sayAndHear = (transcript) => {
    const o = phone.open; assert.ok(o, 'a session must be open');
    ready(); ev({ type: 'speech' }); ev({ type: 'endspeech' });
    if (o.opts.engine === 'sada') {
      rec += 1; const recId = `r${1000 + rec}`;
      phone.recordings[recId] = [{ type: 'capture', recId, sid: o.sid, preRoll: o.opts.preRoll, speechGate: o.opts.speechGate, label: o.opts.label }];
      const s = o.sid; phone.open = null;
      f.onVoice({ type: 'result', engine: 'sada', alts: transcript ? [transcript] : [], ac: [], recId, session: s });
      return recId;
    }
    const s = o.sid; phone.open = null;
    f.onVoice({ type: 'result', engine: 'android', alts: transcript ? [transcript] : [], conf: [0.9], session: s });
    return null;
  };
  let rec = 0;
  const nothing = ({ stored = true } = {}) => { // speech detected, no text (code 7: a recording) or no speech (code 6)
    const o = phone.open; ready();
    let recId = null;
    if (stored) { rec += 1; recId = `r${1000 + rec}`; phone.recordings[recId] = [{ type: 'capture', recId, sid: o.sid, label: o.opts.label }]; }
    phone.open = null;
    f.onVoice({ type: 'error', kind: 'neutral', code: stored ? 7 : 6, ...(recId ? { recId } : {}), session: o.sid });
    return recId;
  };
  const errorNow = (kind, code) => { const o = phone.open; phone.open = null; f.onVoice({ type: 'error', kind, code, session: o.sid }); };
  return { c, phone, f, states, ev, ready, sayAndHear, nothing, errorNow, get run() { return run; }, get finished() { return finished; } };
}

/** Every line of every recording names that recording's own attempt (never another take's). */
function assertIntegrity(phone) {
  for (const [recId, lines] of Object.entries(phone.recordings)) {
    const cap = lines.filter((l) => l.type === 'capture');
    assert.equal(cap.length, 1, recId);
    const att = cap[0].label.attemptId;
    for (const l of lines.filter((x) => x.type !== 'capture')) {
      assert.equal(l.attemptId, att, `${recId}: ${l.type} for ${l.attemptId}, recording is ${att}`);
      if (l.recId) assert.equal(l.recId, recId);
    }
  }
}

test('a full run, every card answered: one recording per card, every answer on its own recording', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  for (let k = 0; k < CHECK_ITEMS.length; k += 1) {
    const it = CHECK_ITEMS[k];
    assert.equal(s.f.state.i, k);
    const recId = s.sayAndHear(it.say);
    assert.equal(s.f.state.step, 'review');
    assert.equal(s.f.state.review.attempt.recId, recId);
    assert.equal(s.f.answer('as-asked'), true);
    s.c.advance(400 + 700);
  }
  assert.equal(s.finished, 1);
  assert.equal(s.run.v, 3); assert.equal(s.run.rows.length, CHECK_ITEMS.length); assert.equal(s.run.phoneTest, false);
  assert.equal(s.phone.sessions.length, CHECK_ITEMS.length);
  for (const x of s.phone.sessions) {
    assert.equal(x.opts.engine, 'sada'); assert.equal(x.opts.keep, true);
    assert.equal(x.opts.preRoll, false, 'no audio from before the take'); assert.equal(x.opts.speechGate, true);
  }
  assert.equal(Object.keys(s.phone.recordings).length, CHECK_ITEMS.length);
  for (const [recId, lines] of Object.entries(s.phone.recordings)) {
    const t = lines.filter((l) => l.type === 'truth');
    assert.equal(t.length, 1, recId);
    assert.equal(t[0].said, lines[0].label.say);
  }
  assertIntegrity(s.phone);
});

test('"Say it now" only once the microphone really listens', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  assert.equal(s.f.state.status, 'wait');
  s.ready();
  assert.equal(s.f.state.status, 'listening');
  s.ev({ type: 'speech' }); assert.equal(s.f.state.status, 'hearing');
  s.ev({ type: 'endspeech' }); assert.equal(s.f.state.status, 'thinking');
});

test('"Nothing heard": each retry is its own recording, and only the take with words is reviewed', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  const junk = s.nothing({ stored: true });       // speech detected, no words: kept, never asked about
  assert.equal(s.f.state.step, 'main'); assert.equal(s.f.state.review, null);
  assert.equal(s.f.state.last.note, 'Nothing heard. Say it again.');
  s.c.advance(400);
  s.nothing({ stored: false });                   // no speech at all: no recording
  s.c.advance(400);
  const good = s.sayAndHear('pull');
  assert.notEqual(good, junk);
  assert.equal(s.f.state.review.attempt.recId, good);
  const labels = s.phone.sessions.map((x) => x.opts.label);
  assert.deepEqual(labels.map((l) => l.take), ['first', 'retry', 'retry']);
  assert.deepEqual(labels.map((l) => l.retryCause), [null, 'nothing-heard', 'nothing-heard']);
  assert.equal(new Set(labels.map((l) => l.attemptId)).size, 3);
  s.f.answer('other', 'pool');
  assert.equal(s.phone.recordings[junk].filter((l) => l.type === 'truth').length, 0);
  assert.equal(s.phone.recordings[good].find((l) => l.type === 'truth').said, 'pool');
  assertIntegrity(s.phone);
});

test('after 3 "nothing heard" the card moves on without a review', () => {
  const s = setup({ items: CHECK_ITEMS.slice(0, 2) });
  s.f.start(); s.c.advance(500);
  for (let k = 0; k < NOTHING_HEARD_TRIES; k += 1) { s.nothing({ stored: false }); s.c.advance(400); }
  s.c.advance(700);
  assert.equal(s.f.state.i, 1); assert.equal(s.f.state.review, null);
  assert.match(s.run?.rows?.[0]?.failures?.sada ?? s.f.state.rows[0].failures.sada, /neutral/);
});

test('a beep or tap is ignored: the take keeps listening and the recording notes it', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  s.ready(); s.ev({ type: 'speech' });
  s.ev({ type: 'ignored', voicedMs: 0, tonalMs: 130, loudestDb: -120 });
  assert.equal(s.f.state.status, 'listening'); assert.equal(s.f.state.ignored, 1);
  assert.match(s.f.state.last.note, /beep or a tap/);
  const recId = s.sayAndHear('pull');
  const j = s.phone.recordings[recId].find((l) => l.type === 'judgement');
  assert.equal(j.ignoredSounds, 1);
});

test('with no answer the review moves on by itself, and is gone before the next take opens', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  const recId = s.sayAndHear('pull');
  assert.equal(s.f.state.step, 'review');
  s.c.advance(REVIEW_MS - 1); assert.equal(s.f.state.step, 'review');
  s.c.advance(1); assert.equal(s.f.state.step, 'main'); assert.equal(s.f.state.review, null);
  assert.equal(s.f.answer('as-asked'), false, 'no answer once the review has ended');
  s.c.advance(700);
  assert.equal(s.f.state.i, 1); assert.ok(s.phone.open);
  // in every state where a take was open, no question was on screen
  assert.equal(s.phone.recordings[recId].filter((l) => l.type === 'truth').length, 0);
});

test('no question is ever on screen while a take is being recorded (whole run, mixed answers)', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  const seen = [];
  s.states.length = 0;
  for (let k = 0; k < CHECK_ITEMS.length; k += 1) {
    if (k % 5 === 1) { s.nothing({ stored: true }); s.c.advance(400); }
    s.sayAndHear(CHECK_ITEMS[k].say);
    if (k % 3 === 0) s.f.answer('as-asked'); else if (k % 3 === 1) s.f.answer('unknown');
    s.c.advance(REVIEW_MS + 700);
  }
  for (const st of s.states) if (st.status === 'listening' || st.status === 'hearing' || st.status === 'thinking') seen.push(st.review);
  assert.ok(seen.length > 0);
  assert.ok(seen.every((r) => r === null));
  assertIntegrity(s.phone);
  const truths = Object.values(s.phone.recordings).flat().filter((l) => l.type === 'truth');
  assert.ok(truths.some((t) => t.status === 'unknown' && t.said === null));
});

test('"Something else" holds the review until saved; the typed word goes on that recording', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  s.c.advance(0);
  // card #9 is "van"
  const items = CHECK_ITEMS;
  for (let k = 0; k < 8; k += 1) { s.sayAndHear(items[k].say); s.c.advance(REVIEW_MS + 700); }
  const recId = s.sayAndHear('Vain.');
  s.f.holdReview();
  s.c.advance(60000);
  assert.equal(s.f.state.step, 'review');
  assert.equal(s.f.answer('other', '   '), false);
  assert.equal(s.f.answer('other', 'vain'), true);
  s.c.advance(400);
  assert.equal(s.f.state.step, 'main');
  const t = s.phone.recordings[recId].find((l) => l.type === 'truth');
  assert.equal(t.said, 'vain'); assert.equal(t.status, 'other'); assert.equal(t.asked, 'van');
});

test('Again during the review: a new take and recording; the earlier one keeps no answer', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  const first = s.sayAndHear('Tour.');
  s.f.redo(); s.c.advance(300);
  const second = s.sayAndHear('Pull.');
  assert.equal(s.f.state.review.attempt.recId, second);
  s.f.answer('as-asked');
  assert.equal(s.phone.recordings[first].filter((l) => l.type === 'truth').length, 0);
  assert.equal(s.phone.sessions[1].opts.label.take, 'retry');
  assert.equal(s.phone.sessions[1].opts.label.retryCause, 'user-again');
  assertIntegrity(s.phone);
});

test('Skip: before a result the card is skipped; during the review it is only moved on', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  s.ready(); s.f.skip();
  assert.equal(s.f.state.rows[0].skipped, true);
  assert.equal(s.f.state.rows[0].attempts.at(-1).reason, 'cancelled-skipped');
  s.c.advance(700);
  s.sayAndHear(CHECK_ITEMS[1].say);
  s.f.skip();
  assert.equal(s.f.state.rows[1].skipped, undefined);
  assert.equal(s.f.state.i, 2);
});

test('phone recogniser test off: it is never started', () => {
  const s = setup({ phoneTest: false, items: CHECK_ITEMS.slice(0, 5) });
  s.f.start(); s.c.advance(500);
  for (let k = 0; k < 5; k += 1) { s.sayAndHear(CHECK_ITEMS[k].say); s.c.advance(REVIEW_MS + 700); }
  assert.equal(s.phone.sessions.filter((x) => x.opts.engine === 'android').length, 0);
  assert.equal(s.finished, 1);
});

test('phone recogniser test on: ONE take per card after the review, never repeated, not recorded', () => {
  const items = CHECK_ITEMS.slice(0, 4);
  const s = setup({ phoneTest: true, items });
  s.f.start(); s.c.advance(500);
  for (let k = 0; k < items.length; k += 1) {
    const recId = s.sayAndHear(items[k].say);
    s.f.answer('as-asked');
    s.c.advance(400);
    assert.equal(s.f.state.step, 'phone');
    s.c.advance(600);
    assert.equal(s.phone.open.opts.engine, 'android');
    assert.match(s.f.state.prompt, /Phone recogniser test/);
    s.ev({ type: 'mic', sadaMic: 'closed' });
    if (k % 2 === 0) s.errorNow('neutral', 7); else s.sayAndHear(items[k].say);
    s.c.advance(700);
    assert.equal(s.phone.recordings[recId].filter((l) => l.type === 'truth').length, 1);
  }
  assert.equal(s.finished, 1);
  const android = s.phone.sessions.filter((x) => x.opts.engine === 'android');
  assert.equal(android.length, items.length, 'one phone take per card, no retries');
  const phoneAttempts = s.run.rows.flatMap((r) => r.attempts).filter((a) => a.engine === 'android');
  assert.equal(phoneAttempts.length, items.length);
  assert.ok(phoneAttempts.every((a) => a.take === 'second' && a.recId === null && a.sadaMic === 'closed'));
  assert.equal(s.run.phoneTest, true);
  assertIntegrity(s.phone);
});

test('without the offline engine the phone recogniser is the main take: no recording, no review', () => {
  const s = setup({ useSada: false, phoneTest: true, items: CHECK_ITEMS.slice(0, 3) });
  s.f.start(); s.c.advance(500);
  for (let k = 0; k < 3; k += 1) { s.sayAndHear(CHECK_ITEMS[k].say); assert.equal(s.f.state.review, null); s.c.advance(700); }
  assert.equal(s.finished, 1);
  assert.equal(s.phone.sessions.length, 3, 'no extra phone take when the main take already was the phone');
  assert.equal(Object.keys(s.phone.recordings).length, 0);
  assert.equal(s.run.phoneTest, false);
});

test('an event from an earlier session never lands on the current take', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  const old = s.phone.open.sid;
  s.f.redo(); s.c.advance(300);
  s.f.onVoice({ type: 'result', engine: 'sada', alts: ['bull'], recId: 'r999', session: old });
  assert.equal(s.f.state.step, 'main');
  assert.equal(s.f.state.rows[0].attempts.filter((a) => a.recId === 'r999').length, 0);
});

test('Stop: the run ends once, the take being heard is kept as cancelled', () => {
  const s = setup();
  s.f.start(); s.c.advance(500);
  s.ready(); s.f.stop(); s.f.stop();
  assert.equal(s.finished, 1);
  assert.equal(s.run.rows[0].attempts.at(-1).reason, 'cancelled-stopped');
  s.f.onVoice({ type: 'result', engine: 'sada', alts: ['pull'], recId: 'r1', session: 1 });
  assert.equal(s.run.rows[0].attempts.length, 1);
});

test('the card hint never calls the lesson word "the word on screen"', () => {
  const bull = CHECK_ITEMS.find((x) => x.target === 'pull' && x.say === 'bull');
  assert.equal(cardHint(CHECK_ITEMS.find((x) => x.say === x.target)), null);
  assert.match(cardHint(bull), /^Say the word on screen\. .*“bull”.*lesson word is “pull”/);
  for (const it of CHECK_ITEMS) {
    const h = cardHint(it);
    if (h) { assert.ok(!h.includes(`word on screen is “${it.target}”`)); assert.ok(h.includes(`“${it.target}”`)); }
  }
});

test('session watchdog: a dropped beep gives the take its full time again', () => {
  const c = clock(); const got = []; let timeouts = 0;
  const g = createSessionGate((e) => got.push(e), { now: c.now, setT: c.setT, clearT: c.clearT, onTimeout: () => { timeouts += 1; } });
  const s = g.begin();
  c.advance(WATCHDOG_MS - 1000);
  g.deliver(s, { type: 'ignored' });
  c.advance(WATCHDOG_MS - 1000);
  assert.equal(timeouts, 0);
  assert.equal(got.at(-1).type, 'ignored');
  c.advance(2000);
  assert.equal(timeouts, 1);
});
