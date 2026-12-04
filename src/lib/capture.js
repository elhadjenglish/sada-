// Words captured from other apps (Sada Capture) arrive from the Android app as small records; this turns one into a saved word.
const clip = (t, n) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length <= n ? x : x.slice(0, n - 1).trimEnd() + '…'; };

/** Returns the entry for saveWord(), or null when the record has no usable word. */
export function captureToEntry(ev) {
  if (ev?.kind === 'phrase') return phraseToEntry(ev);
  const word = String(ev?.word || '').trim();
  if (!/^[A-Za-z][A-Za-z'’-]{0,39}$/.test(word)) return null;
  const sentence = clip(ev.sentence, 200);
  return {
    word,
    lemma: clip(ev.lemma || word, 40).toLowerCase(),
    pos: clip(ev.pos, 20),
    ipa: clip(ev.ipa, 40),
    meaning_en: clip(ev.meaning_en, 160),
    meaning_ar: clip(ev.meaning_ar, 80),
    example: clip(ev.example || sentence, 200),
    context: sentence ? { sentence, title: 'Captured from your screen', at: Number(ev.at) || Date.now() } : undefined,
    source: { type: 'capture', title: 'Captured from your screen' },
  };
}

// A phrase or sentence: kept in the same Words collection, marked kind "phrase", with the original text and its Arabic translation.
function phraseToEntry(ev) {
  const text = clip(ev.word, 300);
  const words = text.split(' ').filter((t) => /[A-Za-z]/.test(t));
  if (words.length < 2 || !/[A-Za-z]/.test(text)) return null;
  return {
    kind: 'phrase',
    word: text,
    lemma: text.toLowerCase(),
    pos: '',
    ipa: '',
    meaning_en: clip(ev.meaning_en, 300),
    meaning_ar: clip(ev.meaning_ar, 300),
    example: '',
    context: undefined,
    source: { type: 'capture', title: 'Captured from your screen' },
  };
}
