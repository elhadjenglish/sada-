// Judge v3 (11 Dec 2026): accent variants scored from the audio, phrases scored whole, homophones accepted.
// The audio numbers are real: offline Parakeet scores of development recordings (Speech check runs of 8-9 Dec 2026,
// see docs/SPEECH_RECOGNITION.md "Judge v3"), never of the held-out evaluation runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { accentVariants, listenCandidates, evaluate, GROUP_MAX } from '../src/lib/pronounce.js';
import { judgeAttempt, CHECK_ITEMS } from '../src/lib/speechCheck.js';
import { replayDuel, cleanLog, duelSchedule } from '../src/lib/battle.js';

const item = (n) => CHECK_ITEMS.find((it) => it.n === n);

test('accent variants: the typical Arabic-speaker swaps, only where the letters really spell the sound', () => {
  assert.deepEqual(accentVariants('five'), ['fife']);
  assert.deepEqual(accentVariants('ship'), ['shib']);
  assert.deepEqual(accentVariants('map'), ['mab']);
  assert.deepEqual(accentVariants('think'), ['tink', 'sink']);
  assert.deepEqual(accentVariants('month'), ['mont', 'mons']);
  assert.deepEqual(accentVariants('mother'), ['moder', 'mozer']); // voiced "th": d / z
  assert.deepEqual(accentVariants('vegetable'), ['fegetable']);
  assert.deepEqual(accentVariants('happy'), ['haby']);              // "pp" is one sound
  assert.deepEqual(accentVariants('psychology'), []);               // silent p: no letter spells /p/
  assert.deepEqual(accentVariants('go'), []);
  assert.deepEqual(accentVariants("I'm proud of you"), ["i'm broud of you"]); // a phrase: one content word swapped
  assert.deepEqual(accentVariants('a piece of cake'), ['a biece of cake']);
  assert.deepEqual(accentVariants("don't worry"), []);
});

test('the engine scores phrases whole and every target with its variants, at most 6 groups of 8', () => {
  assert.deepEqual(listenCandidates([{ id: 1, word: "I'm proud of you" }]), [["i'm proud of you", "i'm broud of you"]]);
  assert.deepEqual(listenCandidates([{ id: 1, word: 'think' }]), [['think', 'sink', 'tink']]);
  assert.deepEqual(listenCandidates([{ id: 1, word: 'pull' }], [{ word: 'bull', of: 1 }]), [['pull', 'bull']]);
  const many = listenCandidates(['people', 'pepper', 'development', 'opportunity', 'think', 'mother', 'brother', 'five'].map((w, i) => ({ id: i, word: w })));
  assert.equal(many.length, 6);
  assert.ok(many.every((g) => g.length <= GROUP_MAX));
});

test('homophones and letter names: the right sound in another spelling is Perfect', () => {
  for (const [target, heard] of [['tea', 'T.'], ['sea', 'See.'], ['two', 'Too.'], ['two', 'to'], ['buy', 'By.'], ['right', 'Write.'], ['piece', 'Peace.'], ['eight', 'Ate.']]) {
    const r = evaluate([{ id: 1, word: target }], [heard], []);
    assert.equal(r.outcome, 'hit', `${target} / ${heard}`);
    assert.equal(r.hits[0].grade, 'perfect', `${target} / ${heard}`);
  }
  // a real minimal pair is still not the same sound
  assert.notEqual(evaluate([{ id: 1, word: 'three' }], ['Tree.'], []).hits?.[0]?.grade, 'perfect');
});

test('a deliberate "shib" is Wrong from the audio; a real "ship" stays Perfect', () => {
  // R4 #29 (deliberate "Shib"): the engine wrote "Shib." and the audio prefers shib by 5.75
  const shib = judgeAttempt(item(29), { alts: ['Shib.'], ac: [{ w: 'ship', p: 0.003, ll: -6.11 }, { w: 'shib', p: 0.997, ll: -0.36 }] });
  assert.equal(shib.now, 'wrong');
  // R2 #29 (genuine): "Ship." and ship beats shib by 5.46
  const ship = judgeAttempt(item(29), { alts: ['Ship.'], ac: [{ w: 'ship', p: 0.996, ll: -0.93 }, { w: 'shib', p: 0.004, ll: -6.39 }] });
  assert.equal(ship.now, 'perfect');
});

test('a phrase is judged by its whole-phrase audio score, both ways', () => {
  // R2 #31 (genuine): proud beats broud by 10.25 -> Perfect
  const ok = judgeAttempt(item(31), { alts: ["I'm proud of you."], ac: [{ w: "i'm proud of you", p: 1, ll: -0.07 }, { w: "i'm broud of you", p: 0, ll: -10.32 }] });
  assert.equal(ok.now, 'perfect');
  // the text says the phrase, but the audio clearly prefers the accent variant: never Perfect (the sounds disagree)
  const doubt = judgeAttempt(item(31), { alts: ["I'm proud of you."], ac: [{ w: "i'm proud of you", p: 0.01, ll: -7 }, { w: "i'm broud of you", p: 0.99, ll: -0.5 }] });
  assert.notEqual(doubt.now, 'perfect');
  assert.notEqual(doubt.now, 'wrong');
});

test('an older phone (no variant scores) is judged exactly as before', () => {
  // only the target and its twin scored: the variants are simply not compared
  const r = judgeAttempt(item(14), { alts: ['Five.'], ac: [] });
  assert.equal(r.now, 'perfect');
});

test('Duel: logs with every candidate replay the same on the phone and the server', () => {
  const s = duelSchedule(7);
  const ac = [{ w: s[0].word, p: 0.2, ll: -4 }, ...Array.from({ length: 30 }, (_, i) => ({ w: `w${i}`, p: 0.01, ll: -9 - i }))];
  const log = [{ t: s[0].at + 400, alts: [s[0].word], conf: [], ac }];
  const a = replayDuel(s, cleanLog(log));
  const b = replayDuel(s, cleanLog(JSON.parse(JSON.stringify(log))));
  assert.deepEqual(a.score, b.score);
  assert.equal(cleanLog(log)[0].ac.length, 31); // nothing cut
});

test('Judge v3.1: correct lesson words the recogniser keeps mishearing are not sure, never Wrong (11 Dec 2026)', () => {
  // real phone evidence of correct attempts: pull "Tall." (r1797008688627), van "Then" (r1797009121054),
  // vegetable "Visible." (r1797009357986)
  const tall = judgeAttempt(item(1), { alts: ['Tall.'], ac: [{ w: 'pull', p: 0, ll: -9.03 }, { w: 'bull', p: 0, ll: -11.15 }, { w: 'tall', p: 1, ll: -0.33 }] });
  const then = judgeAttempt(item(9), { alts: ['Then'], ac: [{ w: 'van', p: 0, ll: -10.66 }, { w: 'fan', p: 0, ll: -14.72 }, { w: 'then', p: 1, ll: -0.26 }] });
  const visible = judgeAttempt(item(34), { alts: ['Visible.'], ac: [{ w: 'vegetable', p: 0, ll: -20.22 }, { w: 'fegetable', p: 0, ll: -28.43 }, { w: 'visible', p: 1, ll: -0.25 }] });
  for (const r of [tall, then, visible]) assert.equal(r.now, 'unclear');
  // the rival words said on the same day are still told apart from the lesson word: back (r1797008215864),
  // sick (r1797009225772), bin written "Ben." (r1797008740697: bin, chosen before listening, beats pin by 8.6)
  assert.equal(judgeAttempt(item(4), { alts: ['Back.'], ac: [{ w: 'pack', p: 0, ll: -8.77 }, { w: 'back', p: 1, ll: -0.18 }] }).now, 'wrong');
  assert.equal(judgeAttempt(item(20), { alts: ['Sick.'], ac: [{ w: 'thick', p: 0, ll: -9.48 }, { w: 'sick', p: 1, ll: -0.04 }, { w: 'tick', p: 0, ll: -9.96 }] }).now, 'wrong');
  assert.equal(judgeAttempt(item(6), { alts: ['Ben.'], ac: [{ w: 'pin', p: 0, ll: -12.01 }, { w: 'bin', p: 0.035, ll: -3.44 }, { w: 'ben', p: 0.965, ll: -0.11 }] }).now, 'wrong');
});
