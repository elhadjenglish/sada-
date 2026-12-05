// Reads the Speaking Rush workbook (CSV export) into plain data. Pure: used by the generator script and the tests.

/** RFC 4180 CSV: quotes, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const STAGE_TYPES = ['Learn', 'Learn', 'Sound', 'Learn', 'Twins', 'Recall', 'Phrases', 'Review', 'Speed', 'Boss'];

/** Builds { worlds, stages, rules } from the two sheets. Throws on anything inconsistent, so bad content never ships. */
export function buildContent(wordRows, levelRows) {
  const [wh, ...wr] = wordRows;
  const col = (name) => { const i = wh.indexOf(name); if (i < 0) throw new Error(`Words sheet: no column "${name}"`); return i; };
  const C = {
    world: col('World'), level: col('Level'), type: col('Level type'), en: col('English (say this)'), ar: col('Arabic meaning'),
    sound: col('Sound'), tip: col('Pronunciation tip'), other: col('If the other twin is heard'), accept: col('Also accepted'),
    again: col('Used again in levels'), notes: col('Notes'),
  };
  const worlds = [];
  for (const r of wr) {
    const label = r[C.world].trim();
    const m = /^(\d+)\s+(.+?)\s*\(([^)]+)\)\s*$/.exec(label);
    if (!m) throw new Error(`Bad world label: ${label}`);
    let w = worlds.find((x) => x.label === label);
    if (!w) { w = { id: `w${m[1]}`, no: Number(m[1]), name: m[2], sound: m[3], label, items: [] }; worlds.push(w); }
    const en = r[C.en].trim(), ar = r[C.ar].trim();
    if (!en || !ar) throw new Error(`Missing English or Arabic in ${label}`);
    const notes = r[C.notes].trim();
    const pair = /Pair:\s*([^/]+?)\s*\/\s*([^.]+)\./.exec(notes);
    const other = r[C.other].trim();
    w.items.push({
      key: `${w.id}:${en.toLowerCase()}`,
      level: Number(r[C.level]), type: r[C.type].trim(), en, ar,
      sound: r[C.sound].trim(), tip: r[C.tip].trim(),
      twin: pair ? { with: pair[2].trim(), ifOtherHeard: /^Close/i.test(other) ? 'close' : 'wrong' } : null,
      accept: list(r[C.accept]), again: r[C.again].trim(), notes,
    });
  }
  const [lh, ...lr] = levelRows;
  const L = (name) => lh.indexOf(name);
  const stages = lr.filter((r) => /^\d+$/.test(String(r[0]).trim())).map((r) => ({
    no: Number(r[0]), type: r[L('Type')].trim(), what: r[L('What happens')].trim(),
    newWords: Number(r[L('Words of this level (Words sheet)')]) || 0, falls: Number(r[L('Falls in the level')]),
    source: r[L('Where the falling words come from')].trim(), arabic: r[L('Arabic shown?')].trim(),
  }));
  const rules = Object.fromEntries(lr.filter((r) => r[0] && !/^\d+$/.test(String(r[0]).trim()))
    .map((r) => [String(r[0]).trim(), (r[L('What happens')] || '').trim()]));
  // consistency checks
  if (stages.map((s) => s.type).join() !== STAGE_TYPES.join()) throw new Error('Levels sheet: unexpected stage order');
  for (const w of worlds) {
    for (const s of stages) {
      const n = w.items.filter((i) => i.level === s.no).length;
      if (n !== s.newWords) throw new Error(`${w.label}: level ${s.no} has ${n} items, the Levels sheet says ${s.newWords}`);
    }
    for (const i of w.items.filter((x) => x.twin)) {
      const o = w.items.find((x) => x.en === i.twin.with);
      if (!o || o.twin?.with !== i.en) throw new Error(`${w.label}: twin ${i.en} / ${i.twin.with} is not a pair`);
    }
  }
  return { version: 1, worlds, stages, rules };
}
