import test from 'node:test';
import assert from 'node:assert/strict';
import { captureToEntry } from '../src/lib/capture.js';

test('a captured word becomes a normal word entry with its context and source', () => {
  const e = captureToEntry({ word: 'helpful', lemma: 'Helpful', meaning_en: 'Giving help.', meaning_ar: 'مفيد', ipa: '/ˈhɛlpfəl/', pos: 'adjective', example: '', sentence: 'That was really helpful, thank you.', at: 5 });
  assert.equal(e.word, 'helpful'); assert.equal(e.lemma, 'helpful'); assert.equal(e.meaning_ar, 'مفيد');
  assert.equal(e.context.sentence, 'That was really helpful, thank you.');
  assert.equal(e.example, 'That was really helpful, thank you.');
  assert.equal(e.source.type, 'capture');
});
test('missing meaning and sentence are fine; bad words are refused', () => {
  const e = captureToEntry({ word: "don't" });
  assert.equal(e.meaning_en, ''); assert.equal(e.context, undefined);
  for (const w of ['', '123', 'two words', 'مرحبا', null, 'x'.repeat(50)]) assert.equal(captureToEntry({ word: w }), null);
});
test('long meanings are clipped to the limits the server and Practice accept', () => {
  const e = captureToEntry({ word: 'word', meaning_ar: 'ا'.repeat(300), meaning_en: 'a '.repeat(300) });
  assert.ok(e.meaning_ar.length <= 80 && e.meaning_en.length <= 160);
});

test('a captured sentence becomes a phrase entry with its translation', () => {
  const e = captureToEntry({ kind: 'phrase', word: "I think I'll give the meeting a miss.", meaning_ar: 'أعتقد أنني سأفوّت الاجتماع.', meaning_en: '' });
  assert.equal(e.kind, 'phrase'); assert.equal(e.word, "I think I'll give the meeting a miss."); assert.equal(e.meaning_ar, 'أعتقد أنني سأفوّت الاجتماع.');
  assert.equal(e.source.type, 'capture');
});
test('phrases need two words; a one-word "phrase", numbers or Arabic are refused; long text is clipped', () => {
  for (const w of ['helpful', '123 456', 'مرحبا بك', '']) assert.equal(captureToEntry({ kind: 'phrase', word: w }), null);
  const e = captureToEntry({ kind: 'phrase', word: 'word '.repeat(200), meaning_ar: 'ا'.repeat(900) });
  assert.ok(e.word.length <= 300 && e.meaning_ar.length <= 300);
});
test('single words are unchanged by the phrase support', () => {
  const e = captureToEntry({ word: 'reliable', meaning_ar: 'موثوق' });
  assert.equal(e.kind, undefined); assert.equal(e.word, 'reliable');
});
