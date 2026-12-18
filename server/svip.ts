import type { SvipLevelInfo, SvipPrivilege, UserAccount } from '../src/types.ts';

/**
 * SVIP (slice 5): levels 1–12 earned from recorded real recharge.
 * 1 point per $1 recharged (Play-verified purchases and owner-recorded
 * recharge credits). Validity is 30 days from the last recharge that
 * raised/kept the level; after expiry the level settles to 0 while points
 * remain for the record (a new recharge reactivates).
 */

export const SVIP_VALIDITY_DAYS = 30;

export const SVIP_LEVELS: SvipLevelInfo[] = [
  { level: 1, pointsRequired: 10, dailyGiftGold: 50_000 },
  { level: 2, pointsRequired: 30, dailyGiftGold: 100_000 },
  { level: 3, pointsRequired: 60, dailyGiftGold: 200_000 },
  { level: 4, pointsRequired: 100, dailyGiftGold: 350_000 },
  { level: 5, pointsRequired: 180, dailyGiftGold: 550_000 },
  { level: 6, pointsRequired: 300, dailyGiftGold: 800_000 },
  { level: 7, pointsRequired: 500, dailyGiftGold: 1_200_000 },
  { level: 8, pointsRequired: 800, dailyGiftGold: 1_800_000 },
  { level: 9, pointsRequired: 1_200, dailyGiftGold: 2_600_000 },
  { level: 10, pointsRequired: 1_800, dailyGiftGold: 3_800_000 },
  { level: 11, pointsRequired: 2_600, dailyGiftGold: 5_500_000 },
  { level: 12, pointsRequired: 4_000, dailyGiftGold: 8_000_000 },
];

export const SVIP_PRIVILEGES: SvipPrivilege[] = [
  { id: 'badge', label: 'شعار SVIP حصري', icon: '👑', minLevel: 1 },
  { id: 'frame', label: 'إطار مقعد حصري', icon: '🖼️', minLevel: 1 },
  { id: 'gift', label: 'هدية حصرية', icon: '🎁', minLevel: 2 },
  { id: 'emoji', label: 'إيموجي حصري', icon: '😎', minLevel: 3 },
  { id: 'pin-room', label: 'تثبيت قائمة الغرف', icon: '📌', minLevel: 5 },
  { id: 'ride', label: 'ركوب حصري (دخولية)', icon: '🏎️', minLevel: 6 },
  { id: 'recharge-discount', label: 'خصم/بونص شحن', icon: '💎', minLevel: 7 },
  { id: 'anti-kick', label: 'ممنوع الطرد من الغرف', icon: '🛡️', minLevel: 8 },
  { id: 'anti-track', label: 'ممنوع التتبع', icon: '🕶️', minLevel: 8 },
  { id: 'dnd', label: 'وضع عدم الإزعاج', icon: '🔕', minLevel: 9 },
  { id: 'ring', label: 'خاتم حصري', icon: '💍', minLevel: 10 },
  { id: 'entry', label: 'دخول مخصص', icon: '🚪', minLevel: 10 },
  { id: 'letter-id', label: 'معرف حروف مميز', icon: '🔤', minLevel: 11 },
  { id: 'account-shield', label: 'حماية حساب معززة', icon: '🔒', minLevel: 12 },
];

export function svipLevelForPoints(points: number): number {
  let level = 0;
  for (const info of SVIP_LEVELS) {
    if (points >= info.pointsRequired) level = info.level;
  }
  return level;
}

/** Migrate legacy gold-bought SVIP (max 7) into points once. */
export function ensureSvip(user: UserAccount): void {
  if (typeof user.svipPoints !== 'number') {
    const legacy = Math.min(7, Math.max(0, Math.floor(user.svip || 0)));
    user.svipPoints =
      legacy > 0 ? SVIP_LEVELS[legacy - 1].pointsRequired : 0;
    if (legacy > 0 && !user.svipExpiresAt) {
      user.svipExpiresAt = Date.now() + SVIP_VALIDITY_DAYS * 86_400_000;
    }
  }
  user.svip = activeSvipLevel(user);
}

export function activeSvipLevel(user: UserAccount, now = Date.now()): number {
  const points = Number(user.svipPoints) || 0;
  if (points <= 0) return 0;
  if (user.svipExpiresAt && user.svipExpiresAt < now) return 0;
  return svipLevelForPoints(points);
}

export function hasPrivilege(user: UserAccount, privilegeId: string): boolean {
  const priv = SVIP_PRIVILEGES.find((p) => p.id === privilegeId);
  if (!priv) return false;
  return activeSvipLevel(user) >= priv.minLevel;
}

/** Award points for a recorded real recharge; extends validity 30 days. */
export function awardSvipPoints(user: UserAccount, usdAmount: number): number {
  ensureSvip(user);
  const points = Math.floor(Number(usdAmount) || 0);
  if (points <= 0) return activeSvipLevel(user);
  user.svipPoints = (user.svipPoints || 0) + points;
  user.svipExpiresAt = Date.now() + SVIP_VALIDITY_DAYS * 86_400_000;
  user.svip = activeSvipLevel(user);
  // Cosmetic unlocks recorded on the account.
  const entry = `دخولية SVIP${user.svip}`;
  if (user.svip >= 6 && !user.ownedEntries.includes(entry)) {
    user.ownedEntries.push(entry);
  }
  return user.svip;
}

export function svipView(user: UserAccount) {
  ensureSvip(user);
  const level = activeSvipLevel(user);
  const points = Number(user.svipPoints) || 0;
  const next = SVIP_LEVELS.find((l) => l.level === level + 1) || null;
  return {
    level,
    points,
    expiresAt: user.svipExpiresAt || null,
    validityDays: SVIP_VALIDITY_DAYS,
    nextLevel: next
      ? { level: next.level, pointsRequired: next.pointsRequired, pointsRemaining: Math.max(0, next.pointsRequired - points) }
      : null,
    dailyGiftGold: level > 0 ? SVIP_LEVELS[level - 1].dailyGiftGold : 0,
    levels: SVIP_LEVELS,
    privileges: SVIP_PRIVILEGES.map((p) => ({ ...p, unlocked: level >= p.minLevel })),
    settings: {
      doNotDisturb: Boolean(user.settings?.doNotDisturb),
      antiTrack: Boolean(user.settings?.antiTrack),
    },
  };
}

/**
 * Slice 27: the pure SVIP decisions that still lived inline in the
 * server.ts routes, extracted verbatim (same statuses, same Arabic
 * messages, same mutation order). Money movement (ledger credit),
 * persistence and broadcast stay in the routes.
 */

export type SvipDailyClaimDecision =
  | { ok: true; level: number; amountGold: number }
  | { ok: false; status: number; error: string };

export function svipDailyClaimDecision(user: UserAccount, today: string): SvipDailyClaimDecision {
  const view = svipView(user);
  if (view.level < 1) {
    return {
      ok: false,
      status: 403,
      error: 'الهدية اليومية متاحة لأعضاء SVIP فقط — اشحن لتفعيل مستواك',
    };
  }
  if (user.svipDailyClaimedDay === today) {
    return {
      ok: false,
      status: 409,
      error: 'استلمت هدية SVIP اليومية اليوم — عد غداً بتوقيت السعودية',
    };
  }
  return { ok: true, level: view.level, amountGold: view.dailyGiftGold };
}

export interface SvipSettingsTarget {
  doNotDisturb?: boolean;
  antiTrack?: boolean;
}

export type SvipSettingsPatchResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * Applies a settings patch in the original order: doNotDisturb first,
 * then antiTrack. A rejected antiTrack therefore leaves an accepted
 * doNotDisturb change applied in memory, exactly as the inline route
 * behaved; enabling either flag requires its privilege, disabling
 * never does.
 */
export function applySvipSettingsPatch(
  user: UserAccount,
  body: { doNotDisturb?: unknown; antiTrack?: unknown } | null | undefined,
  settings: SvipSettingsTarget
): SvipSettingsPatchResult {
  ensureSvip(user);
  if (typeof body?.doNotDisturb === 'boolean') {
    if (body.doNotDisturb && !hasPrivilege(user, 'dnd')) {
      return { ok: false, status: 403, error: 'وضع عدم الإزعاج يتطلب SVIP9 فأعلى' };
    }
    settings.doNotDisturb = body.doNotDisturb;
  }
  if (typeof body?.antiTrack === 'boolean') {
    if (body.antiTrack && !hasPrivilege(user, 'anti-track')) {
      return { ok: false, status: 403, error: 'منع التتبع يتطلب SVIP8 فأعلى' };
    }
    settings.antiTrack = body.antiTrack;
  }
  return { ok: true };
}
