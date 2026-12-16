// The name and country a learner shows to other players (Duel, race duel). Chosen by them, saved on this phone.
import { cleanCountry, countryOf } from './duelFace.js';

export const PLAYER_KEY = 'sada-player';

// Arab countries first (Sada's learners), then others people often pick
export const COUNTRIES = ['DZ', 'MA', 'TN', 'LY', 'EG', 'MR', 'SD', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'YE', 'IQ', 'SY', 'JO', 'LB', 'PS', 'SO', 'DJ', 'KM',
  'FR', 'BE', 'CH', 'CA', 'US', 'GB', 'DE', 'ES', 'IT', 'NL', 'SE', 'TR', 'MY', 'ID', 'PK', 'IN', 'NG', 'SN', 'ML', 'NE', 'TD', 'BR', 'JP', 'CN', 'KR', 'RU', 'AU'];

const regionAr = (() => { try { return new Intl.DisplayNames(['ar'], { type: 'region' }); } catch { return null; } })();
export const countryNameAr = (cc) => { try { return (cc && regionAr?.of(cc)) || cc || ''; } catch { return cc || ''; } };

/** Letters (any language), digits, spaces and . _ - only; 2 to 20 characters. */
export function cleanPlayerName(n) {
  return String(n || '').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}

const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);

/** The saved player, or null if they never chose (then the game asks first). */
export function loadPlayer(storage = store()) {
  try {
    const p = JSON.parse(storage?.getItem(PLAYER_KEY) || 'null');
    const name = cleanPlayerName(p?.name);
    if (name.length < 2) return null;
    return { name, country: cleanCountry(p?.country) };
  } catch { return null; }
}

export function savePlayer(p, storage = store()) {
  const out = { name: cleanPlayerName(p?.name), country: cleanCountry(p?.country) };
  try { storage?.setItem(PLAYER_KEY, JSON.stringify(out)); } catch {}
  return out;
}

/** A first guess for the form: the profile name and the phone's country. */
export function guessPlayer(profileName = '', languages) {
  return { name: cleanPlayerName(profileName), country: countryOf(languages) };
}
