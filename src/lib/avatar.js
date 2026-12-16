// The learner's runner for سباق الكلام: the fennec, or a person whose look they choose. Saved on this phone only.
export const AVATAR_KEY = 'sada-avatar';

export const OPTIONS = {
  kind: ['fennec', 'human'],
  skin: ['#F6D3B3', '#E8B58E', '#C98E62', '#A06A43', '#6E4630'],
  hair: ['short', 'curly', 'ponytail', 'buzz', 'bald'],
  hairColor: ['#1F1A17', '#5A3A22', '#8A3B1E', '#D9A84E'],
  head: ['none', 'cap', 'hijab', 'band'],
  headColor: ['#5B3FC4', '#FFD166', '#1F9E7A', '#D64545', '#2F6FD6', '#F4F1EA', '#2A2838'],
  shirt: ['tee', 'hoodie', 'jersey'],
  shirtColor: ['#5B3FC4', '#FFD166', '#1F9E7A', '#D64545', '#2F6FD6', '#F4F1EA', '#2A2838'],
  pants: ['long', 'shorts'],
  pantsColor: ['#2B3150', '#2A2838', '#CBB28B', '#3E5C8A', '#D64545'],
  shoes: ['#F4F1EA', '#2A2838', '#D64545', '#FFD166'],
};

export const LABELS = {
  kind: { fennec: 'فنك', human: 'إنسان' },
  hair: { short: 'قصير', curly: 'مجعّد', ponytail: 'ذيل حصان', buzz: 'محلوق', bald: 'بلا شعر' },
  head: { none: 'بلا', cap: 'قبعة', hijab: 'حجاب', band: 'عصابة' },
  shirt: { tee: 'قميص', hoodie: 'هودي', jersey: 'رياضي' },
  pants: { long: 'طويل', shorts: 'قصير' },
};

export const DEFAULT_AVATAR = {
  kind: 'fennec', skin: OPTIONS.skin[1], hair: 'short', hairColor: OPTIONS.hairColor[0], head: 'none', headColor: OPTIONS.headColor[0],
  shirt: 'tee', shirtColor: OPTIONS.shirtColor[0], pants: 'long', pantsColor: OPTIONS.pantsColor[0], shoes: OPTIONS.shoes[0],
};

/** Keeps only known values; anything else falls back to the default. */
export function cleanAvatar(a) {
  const out = { ...DEFAULT_AVATAR };
  if (!a || typeof a !== 'object') return out;
  for (const k of Object.keys(OPTIONS)) if (OPTIONS[k].includes(a[k])) out[k] = a[k];
  return out;
}

const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);
export function loadAvatar(storage = store()) {
  try { return cleanAvatar(JSON.parse(storage?.getItem(AVATAR_KEY) || 'null')); } catch { return { ...DEFAULT_AVATAR }; }
}
export function saveAvatar(a, storage = store()) {
  const c = cleanAvatar(a);
  try { storage?.setItem(AVATAR_KEY, JSON.stringify(c)); } catch {}
  return c;
}
