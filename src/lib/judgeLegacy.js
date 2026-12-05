// FROZEN copy of the pronunciation judge as it was before the recognition update (December 2026).
// Not used by the game. Kept so the old and new judges can be compared on the same recogniser output:
// in tests/recognition-benchmark and in the on-phone Speech check (raw results are judged both ways).
import { norm, levenshtein } from './text.js';

/** A rough "sounds like" key. Keeps P≠B and V≠F (the sounds being practised) but ignores vowel length and spelling. */
export function soundKey(word) {
  let s = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return '';
  s = s.replace(/^(kn|gn|pn|wr)/, (m) => m[1]).replace(/^x/, 's')
    .replace(/ph/g, 'f').replace(/tch/g, 'ch').replace(/ck/g, 'k').replace(/q/g, 'k').replace(/dg/g, 'j')
    .replace(/sh|ch/g, 'X').replace(/th/g, '0').replace(/wh/g, 'w').replace(/gh/g, '')
    .replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/x/g, 'ks').replace(/z/g, 's').replace(/e$/, '');
  const first = /[aeiou]/.test(s[0]) ? 'A' : s[0];
  const rest = s.slice(1).replace(/[aeiouy]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}

const tokens = (t) => norm(t).split(' ').filter(Boolean);
const known = (c) => typeof c === 'number' && Number.isFinite(c) && c > 0;

/**
 * Judges what the speech recogniser heard against the words on screen.
 * The recogniser is NOT biased towards the targets, so an exact match is real evidence the word was said clearly.
 *   perfect: the target is the recogniser's first guess (and it was not unsure)
 *   good:    the target was among its other guesses, or it was unsure, or it heard a word that sounds almost the same
 *            (e.g. "sheep" for "ship": close, but the vowel is off)
 *   wrong:   it clearly heard other words            -> small penalty
 *   unclear: nothing usable / it was too unsure      -> no penalty (could be noise or a technical problem)
 */
export function judgeLegacy(targets, alts, conf = []) {
  const list = (alts || []).map((a) => tokens(a)).filter((t) => t.length);
  const heard = (alts || [])[0] ? String(alts[0]).trim() : '';
  if (!list.length || !tokens(alts[0]).length) return { outcome: 'unclear', hits: [], heard };
  const topConf = known(conf[0]) ? conf[0] : null;
  const hits = [];
  for (const t of targets) {
    const want = norm(t.word);
    if (!want) continue;
    // t.accept (optional): other spellings the recogniser may write for the same spoken word (week / weak)
    const forms = [want, ...(t.accept || []).map(norm).filter(Boolean)];
    const hasForm = (toks, f) => (f.includes(' ') ? norm(toks.join(' ')).includes(f) : toks.includes(f));
    const has = (toks) => forms.some((f) => hasForm(toks, f));
    if (has(list[0])) {
      hits.push({ id: t.id, grade: topConf !== null && topConf < 0.5 ? 'good' : 'perfect', note: topConf !== null && topConf < 0.5 ? 'unsure' : '' });
      continue;
    }
    const other = list.slice(1).findIndex(has);
    if (other >= 0) { hits.push({ id: t.id, grade: 'good', note: 'second', heardAs: list[0].join(' ') }); continue; }
    const key = soundKey(want);
    const close = list[0].find((h) => key && soundKey(h) === key && levenshtein(h, want) <= 2);
    if (close) hits.push({ id: t.id, grade: 'good', note: 'close', heardAs: close });
  }
  if (hits.length) return { outcome: 'hit', hits, heard };
  if (topConf !== null && topConf < 0.4) return { outcome: 'unclear', hits: [], heard };
  return { outcome: 'wrong', hits: [], heard };
}


/** The old Worlds twin rule, applied after judgeLegacy (worlds.js judgeStage before the update). */
export function judgeStageLegacy(targets, decoys, alts, conf = []) {
  const r = judgeLegacy(targets, alts, conf);
  if (r.outcome === 'hit' || r.outcome === 'unclear') return r;
  const top = norm((alts || [])[0] || '').split(' ');
  for (const d of decoys) {
    const forms = [norm(d.word), ...(d.accept || []).map(norm)];
    if (!forms.some((f) => top.includes(f))) continue;
    const t = targets.find((w) => w.id === d.of);
    if (!t) continue;
    if (d.ifOtherHeard === 'close') return { outcome: 'hit', hits: [{ id: t.id, grade: 'good', note: 'twin', heardAs: d.word }], heard: r.heard };
    return { outcome: 'wrong', hits: [], heard: r.heard, twinOf: t.id };
  }
  return r;
}
