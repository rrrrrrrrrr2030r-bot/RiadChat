// Slice 21: shared Arabic-aware search normalization for rooms/users.
// One pure module used by the client (RoomsView, LiveRoom seat invites,
// AgencyDashboard host search) and the server (/api/rooms, /api/users,
// owner admin overview) so a query behaves identically everywhere.
// The server imports this file, so the Dockerfile runtime stage copies
// it explicitly (same lesson as src/games in slice 6).
//
// Normalization is deliberately forgiving for Gulf/Arabic typing:
// - Arabic-Indic (٠١٢٣) and Extended Arabic-Indic (۰۱۲۳) digits -> 0-9,
//   so "١٠٠١" finds ID 1001 and vice versa.
// - Diacritics (تشكيل), tatweel (ـ) and Quranic marks are dropped.
// - إ/أ/آ/ٱ -> ا, ة -> ه, ى -> ي, ؤ -> و, ئ -> ي, ء dropped,
//   Persian ی/ک -> ي/ك: "سهره" finds "سهرة", "امارات" finds "الإمارات".
// - Latin accents folded via NFKD + combining-mark strip, lowercased.
// - Whitespace collapsed; a leading "#" or an "ID:"/"ID" token is ignored
//   so pasting "ID: 1001" still finds the account/room.

const ARABIC_INDIC = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_INDIC = /[\u06f0-\u06f9]/g;
const DIACRITICS = /[\u064b-\u065f\u0670\u06d6-\u06ed]/g;
const COMBINING_MARKS = /[\u0300-\u036f]/g;

export function normalizeSearchText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/ـ/g, '')
    .replace(DIACRITICS, '')
    .replace(COMBINING_MARKS, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Query tokens after normalization; "ID:"/"#" decorations dropped. */
export function searchTokens(query: unknown): string[] {
  return normalizeSearchText(query)
    .split(' ')
    .map((token) => token.replace(/^#+/, '').replace(/^id[:：]?$/, ''))
    .filter(Boolean);
}

/**
 * True when every query token appears in the normalized fields
 * (AND across tokens, fields joined so "رياض 1001" can match a room
 * whose title has the word and whose owner ID has the number).
 * An empty/blank query matches everything.
 */
export function matchesSearch(query: unknown, fields: Array<unknown>): boolean {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return true;
  const haystack = normalizeSearchText(fields.filter((f) => f !== null && f !== undefined).join(' '));
  return tokens.every((token) => haystack.includes(token));
}
