// Turns the reviewed workbook (exported as CSV into content/) into src/lib/worldsContent.js.
// Run: node scripts/worlds-content.mjs   (the test suite checks that the two never drift apart)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseCsv, buildContent } from '../src/lib/worldsCsv.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const words = parseCsv(readFileSync(root + 'content/speaking-rush-words.csv', 'utf8'));
const levels = parseCsv(readFileSync(root + 'content/speaking-rush-levels.csv', 'utf8'));
const content = buildContent(words, levels);
writeFileSync(root + 'src/lib/worldsContent.js',
  '// GENERATED from content/speaking-rush-*.csv (the reviewed workbook) by scripts/worlds-content.mjs. Do not edit by hand.\n' +
  `export const CONTENT = ${JSON.stringify(content, null, 1)};\n`);
console.log(`worlds: ${content.worlds.length}, items: ${content.worlds.reduce((n, w) => n + w.items.length, 0)}, stages: ${content.stages.length}`);
