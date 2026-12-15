// How a duel player looks on the VS screen: initials on a colour of their own, and their country's flag.
// The country comes from the phone's language settings (e.g. ar-DZ → DZ), never from location; nothing else is sent.

/** A two-letter country code, or '' when there is none. */
export function cleanCountry(v) {
  const c = String(v || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : '';
}

/** The country of the phone's first language that names one ("ar-DZ" → "DZ"). */
export function countryOf(languages = (typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : [])) {
  for (const tag of languages || []) {
    const m = /^[a-z]{2,3}(?:-[A-Za-z]{4})?-([A-Za-z]{2})\b/.exec(String(tag || ''));
    if (m) return m[1].toUpperCase();
  }
  return '';
}

/** The flag emoji of a country code ('' when there is none). */
export function flagOf(cc) {
  const c = cleanCountry(cc);
  return c ? String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65)) : '';
}

/** One or two letters for the avatar (Arabic names give their first letter). */
export function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = [...parts[0]][0] || '?';
  const second = parts.length > 1 ? [...parts[parts.length - 1]][0] : '';
  return (first + second).toUpperCase();
}

/** A stable colour for a name, so the same player always looks the same. */
export function hueOf(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}
