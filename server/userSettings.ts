// Slice 56: pure user-settings / block decisions extracted from
// server.ts — settings backfill and the two-way block check used by
// DMs, gifts and the settings/block routes. Routes, persistence and
// broadcast stay in server.ts; this module only reads/mutates the
// settings record it is given, exactly as the inline helpers did.
// Deliberate hardening: a corrupt persisted settings record (array
// instead of object, non-boolean flags, non-string/empty block ids)
// is sanitized to the documented defaults instead of poisoning the
// client state or the block check — every well-formed record
// behaves byte-identically to the pre-extraction helpers.
import type { UserAccount, UserSettings } from '../src/types.ts';

export function defaultUserSettings(): UserSettings {
  return { notificationsEnabled: true, hideGifts: false, blockedUserIds: [] };
}

export function ensureUserSettings(user: UserAccount): UserSettings {
  const raw = user.settings as unknown;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    user.settings = defaultUserSettings();
    return user.settings;
  }
  const settings = raw as UserSettings;
  if (typeof settings.notificationsEnabled !== 'boolean') {
    settings.notificationsEnabled = true;
  }
  if (typeof settings.hideGifts !== 'boolean') {
    settings.hideGifts = false;
  }
  if (settings.doNotDisturb !== undefined && typeof settings.doNotDisturb !== 'boolean') {
    delete settings.doNotDisturb;
  }
  if (settings.antiTrack !== undefined && typeof settings.antiTrack !== 'boolean') {
    delete settings.antiTrack;
  }
  settings.blockedUserIds = Array.isArray(settings.blockedUserIds)
    ? settings.blockedUserIds.filter(
        (id): id is string => typeof id === 'string' && id.length > 0,
      )
    : [];
  user.settings = settings;
  return settings;
}

export function isBlockedBetween(
  a: UserAccount,
  b: UserAccount | undefined,
): boolean {
  if (!b) return false;
  const blockedBy = (user: UserAccount, otherId: string): boolean =>
    Array.isArray(user.settings?.blockedUserIds) &&
    user.settings.blockedUserIds.includes(otherId);
  return blockedBy(a, b.id) || blockedBy(b, a.id);
}
