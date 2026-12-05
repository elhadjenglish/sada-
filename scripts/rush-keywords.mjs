// Writes android-poc/keywords/rush-input.txt: every single word the acoustic referee may need to score
// (game words, their twins and their practised-contrast words: pull / bull, three / tree ...).
// The Android build converts it to keyword-model tokens (scripts/prepare-model.sh).
//   node scripts/rush-keywords.mjs          write the file
//   node scripts/rush-keywords.mjs --check  fail if it is out of date (used by the tests)
import { readFileSync, writeFileSync } from 'node:fs';
import { CONTENT } from '../src/lib/worldsContent.js';
import { STARTER } from '../src/lib/rush.js';
import { words, contrastWords } from '../src/lib/pronounce.js';
import { CHECK_ITEMS } from '../src/lib/speechCheck.js';

export function rushWords() {
  const set = new Set();
  const add = (w) => { const ws = words(w); if (ws.length === 1 && /^[a-z]+$/.test(ws[0])) set.add(ws[0]); };
  const base = new Set();
  Object.values(STARTER).flat().forEach((w) => base.add(w));
  const json = JSON.stringify(CONTENT);
  for (const m of json.matchAll(/"(?:en|decoy)":"([^"]+)"/g)) base.add(m[1]);
  for (const it of CHECK_ITEMS) { base.add(it.target); base.add(it.say); if (it.rival) base.add(it.rival); }
  for (const w of base) { add(w); if (words(w).length === 1) contrastWords(w).forEach(add); }
  return [...set].sort();
}

const out = new URL('../android-poc/keywords/rush-input.txt', import.meta.url);
const text = `${rushWords().map((w) => `${w.toUpperCase()} @${w}`).join('\n')}\n`;
if (process.argv[1] && process.argv[1].endsWith('rush-keywords.mjs')) {
  if (process.argv.includes('--check')) {
    if (readFileSync(out, 'utf8') !== text) { console.error('android-poc/keywords/rush-input.txt is out of date: run node scripts/rush-keywords.mjs'); process.exit(1); }
    console.log('rush-input.txt is up to date');
  } else { writeFileSync(out, text); console.log(`${text.trim().split('\n').length} words written`); }
}
