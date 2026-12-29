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
    .replace(/\s+/g, ' ')
    .trim();
}

export function publicRoomTitle(raw: string | null | undefined): string {
  return publicDisplayName(raw);
}

// Test/check rooms created by verification runs must not appear in the
// public home feed or leaderboard. Identifiable by their titles only.
export function isTestRoomTitle(raw: string | null | undefined): boolean {
  const text = String(raw || '');
  return /فحص|اختبار|تجريب|تجريبي|\btest\b|\bcheck\b|\bsmoke\b|\baudit\b|\bqa\b|\bseed\b|\bdemo\b/i.test(text);
}
