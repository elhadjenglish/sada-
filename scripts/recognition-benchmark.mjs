// Compares the recognition judge before and after the update on the simulated test set.
//   node scripts/recognition-benchmark.mjs            table
//   node scripts/recognition-benchmark.mjs --cases    every case
// Simulated recogniser output: this checks the judging logic, not real-world accuracy (see docs/SPEECH_RECOGNITION.md).
import { CORPUS } from '../tests/fixtures/recognition-corpus.mjs';
import { judgeAll, metrics } from '../src/lib/speechCheck.js';

const judged = judgeAll(CORPUS);
const before = metrics(judged, 'before'), now = metrics(judged, 'now');
const rows = [
  ['correctRecognition', 'Correct speech that scores', 'higher'], ['falseRejection', 'Correct speech punished (Wrong)', 'lower'],
  ['notJudged', 'Correct speech: "not sure, again"', 'lower'], ['falseAcceptance', 'Wrong speech that scores', 'lower'],
  ['errorDetection', 'Wrong speech caught (Wrong)', 'higher'], ['minimalPairs', 'Twins: right decision', 'higher'],
  ['shortWords', 'Short words: right decision', 'higher'], ['unverifiablePenalty', 'Unverifiable guess punished', 'lower'],
  ['noisePenalty', 'Noise punished', 'lower'],
];
console.log(`Simulated test set: ${now.n} cases\n`);
console.log('Metric'.padEnd(38) + 'Before'.padStart(9) + 'After'.padStart(9) + '   better is');
for (const [k, label, dir] of rows) console.log(label.padEnd(38) + `${before[k]}%`.padStart(9) + `${now[k]}%`.padStart(9) + `   ${dir}`);
if (process.argv.includes('--cases')) {
  console.log('');
  for (const c of judged) {
    const mark = c.now === c.before ? ' ' : '*';
    console.log(`${mark} ${c.id.padEnd(5)} ${c.mode.padEnd(5)} ${c.target.padEnd(17)} said:${c.said.padEnd(12)} ${JSON.stringify(c.alts).slice(0, 44).padEnd(45)} ${c.before.padEnd(8)} -> ${c.now}`);
  }
}
