// Slice 30: pure notification decisions extracted from server.ts
// routes unchanged — preference-patch sanitization (only real
// booleans pass, everything else is ignored so current values are
// kept by LiveNotificationManager.updatePreferences), family-event
// recipient selection (deduplicated, actor excluded, empty ids
// dropped), and the mark-read id decision (trimmed, empty rejected
// with the same Arabic message). Dispatch, persistence, socket push
// and Web Push stay in server.ts / liveNotifications.ts.
import type { NotificationPreferences } from './liveNotifications.ts';

export function sanitizeNotificationPreferencePatch(
  body: unknown,
): Partial<NotificationPreferences> {
  const source = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  return {
    followedRoomsLive:
      typeof source.followedRoomsLive === 'boolean' ? source.followedRoomsLive : undefined,
    popularRoomsLive:
      typeof source.popularRoomsLive === 'boolean' ? source.popularRoomsLive : undefined,
    soundEnabled:
      typeof source.soundEnabled === 'boolean' ? source.soundEnabled : undefined,
  };
}

export function familyNotificationRecipients(userIds: string[], actorId: string): string[] {
  return [...new Set(userIds)].filter((userId) => Boolean(userId) && userId !== actorId);
}

export type MarkReadDecision =
  | { ok: true; notificationId: string }
  | { ok: false; status: 400; error: string };

export function markNotificationReadDecision(rawId: unknown): MarkReadDecision {
  const notificationId = String(rawId || '').trim();
  if (!notificationId) {
    return { ok: false, status: 400, error: 'معرّف الإشعار مطلوب' };
  }
  return { ok: true, notificationId };
}
