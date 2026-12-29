// Public display mapping only — never mutates stored owner/room data.
// Marah is entertainment (not hosts/agencies) under its own name, so
// legacy agency wording and the old app name must not reach public UI.
export function publicDisplayName(raw: string | null | undefined): string {
  const text = String(raw || '').trim();
  if (!text) return 'غرفة مرح';
  return text
    .replace(/رياض\s*شات/g, 'مرح')
    .replace(/riad\s*chat/gi, 'مرح')
    .replace(/وكال[ةه]/g, 'غرفة')
    .replace(/\u0640+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const stripTatweel = (t: string) => t.replace(/\u0640+/g, ''); // tatweel

export function publicRoomTitle(raw: string | null | undefined): string {
  return stripTatweel(publicDisplayName(raw));
}

// Test/check rooms created by verification runs must not appear in the
// public home feed or leaderboard. Identifiable by their titles only.
export function isTestRoomTitle(raw: string | null | undefined): boolean {
  const text = String(raw || '');
  return /فحص|اختبار|تجريب|تجريبي|\btest\b|\bcheck\b|\bsmoke\b|\baudit\b|\bqa\b|\bseed\b|\bdemo\b/i.test(text);
}
