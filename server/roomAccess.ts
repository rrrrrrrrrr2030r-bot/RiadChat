// ─── Slice 16/17: voice-room access control, extracted from server.ts ──
// Behaviour is identical to the inline original (Phase 2): password
// grants (12h) and kick cooldowns (10m). Slice 17 moves both records
// into the persisted (encrypted) server state through optional store
// callbacks, so a restart no longer asks locked-room visitors for the
// password again nor ends a kick cooldown early. Without store
// callbacks (unit tests) the records live in memory as before.
// Expired/invalid entries are pruned at boot (pruneRoomAccess /
// sanitizeRoomAccessRecord on state load) and on use. Room managers
// (primary admin, OWNER, SUPERVISOR, room owner) always pass; everyone
// else is checked against account / room bans, kick cooldown,
// members-only entry, then the password grant. Dependencies arrive as
// callbacks because the password hashes, the user list and the state
// object itself live in server.ts and change after boot (restore/reset
// replace the whole state object, so stores are read per call).
import type { UserAccount, VoiceRoom } from '../src/types.ts';

/** `${roomId}:${userId}` -> expiry timestamp (ms). Persisted in state. */
export type RoomAccessRecord = Record<string, number>;

export interface RoomAccessDeps {
  /** Primary admin (owner) user id. */
  primaryAdminId: () => string;
  /** Whether the room currently has a password hash stored server-side. */
  hasRoomPassword: (roomId: string) => boolean;
  /** Look up a user account by id (for sanitizeRoomForClient viewers). */
  findUser: (userId: string) => UserAccount | undefined;
  /** Persisted grant record (slice 17); in-memory when omitted. */
  grantsStore?: () => RoomAccessRecord;
  /** Persisted kick-cooldown record (slice 17); in-memory when omitted. */
  kickStore?: () => RoomAccessRecord;
  /** Called after any record mutation so the caller can persist state. */
  onChanged?: () => void;
}

export type RoomAccessResult =
  | { ok: true }
  | { ok: false; status: number; code: string; error: string };

export const ROOM_ACCESS_GRANT_MS = 12 * 60 * 60 * 1000;
export const ROOM_KICK_COOLDOWN_MS = 10 * 60 * 1000;
// Small slack for clock skew when validating a persisted expiry: an
// entry expiring further out than its maximum lifetime (+ slack) was
// not issued by this server and is dropped, never honoured.
const EXPIRY_SLACK_MS = 5 * 60 * 1000;

function isValidEntry(key: string, expiry: unknown, maxMs: number, now: number): boolean {
  const sep = key.indexOf(':');
  if (sep <= 0 || sep === key.length - 1) return false;
  return (
    typeof expiry === 'number' &&
    Number.isFinite(expiry) &&
    expiry > now &&
    expiry <= now + maxMs + EXPIRY_SLACK_MS
  );
}

/**
 * Normalise a persisted record loaded from state (possibly written by
 * an older build without the field, or hand-edited/corrupt): keep only
 * well-shaped, unexpired entries within their maximum lifetime.
 */
export function sanitizeRoomAccessRecord(
  raw: unknown,
  maxMs: number,
  now: number = Date.now()
): RoomAccessRecord {
  const out: RoomAccessRecord = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, expiry] of Object.entries(raw as Record<string, unknown>)) {
    if (isValidEntry(key, expiry, maxMs, now)) out[key] = expiry as number;
  }
  return out;
}

export function createRoomAccess(deps: RoomAccessDeps) {
  const fallbackGrants: RoomAccessRecord = {};
  const fallbackKicks: RoomAccessRecord = {};
  const grants = (): RoomAccessRecord => (deps.grantsStore ? deps.grantsStore() : fallbackGrants);
  const kicks = (): RoomAccessRecord => (deps.kickStore ? deps.kickStore() : fallbackKicks);
  const changed = (): void => deps.onChanged?.();

  function pruneRecord(record: RoomAccessRecord, maxMs: number, now: number): number {
    let removed = 0;
    for (const key of Object.keys(record)) {
      if (!isValidEntry(key, record[key], maxMs, now)) {
        delete record[key];
        removed++;
      }
    }
    return removed;
  }

  /** Drop every expired/invalid grant and kick cooldown. Returns count. */
  function pruneRoomAccess(now: number = Date.now()): number {
    const removed =
      pruneRecord(grants(), ROOM_ACCESS_GRANT_MS, now) +
      pruneRecord(kicks(), ROOM_KICK_COOLDOWN_MS, now);
    if (removed > 0) changed();
    return removed;
  }

  function isRoomManagerUser(room: VoiceRoom, user: UserAccount | null | undefined): boolean {
    return Boolean(
      user && (user.id === deps.primaryAdminId() || user.role === 'OWNER' || user.role === 'SUPERVISOR' || room.ownerId === user.id)
    );
  }

  function grantRoomAccess(roomId: string, userId: string): void {
    const now = Date.now();
    pruneRecord(grants(), ROOM_ACCESS_GRANT_MS, now);
    grants()[`${roomId}:${userId}`] = now + ROOM_ACCESS_GRANT_MS;
    changed();
  }

  function revokeRoomAccess(roomId: string, userId?: string): void {
    const record = grants();
    let removed = 0;
    if (userId) {
      if (`${roomId}:${userId}` in record) {
        delete record[`${roomId}:${userId}`];
        removed++;
      }
    } else {
      for (const key of Object.keys(record)) {
        if (key.startsWith(`${roomId}:`)) {
          delete record[key];
          removed++;
        }
      }
    }
    if (removed > 0) changed();
  }

  /** Start the kick cooldown for a user in a room (slice 16 extraction). */
  function markRoomKick(roomId: string, userId: string): void {
    const now = Date.now();
    pruneRecord(kicks(), ROOM_KICK_COOLDOWN_MS, now);
    kicks()[`${roomId}:${userId}`] = now + ROOM_KICK_COOLDOWN_MS;
    changed();
  }

  /** Drop every grant and kick cooldown held by a user (account deletion). */
  function clearUserRoomAccess(userId: string): void {
    let removed = 0;
    for (const record of [grants(), kicks()]) {
      for (const key of Object.keys(record)) {
        if (key.endsWith(`:${userId}`)) {
          delete record[key];
          removed++;
        }
      }
    }
    if (removed > 0) changed();
  }

  function checkRoomAccess(room: VoiceRoom, user: UserAccount | null | undefined): RoomAccessResult {
    if (!user) {
      return { ok: false, status: 401, code: 'AUTH_REQUIRED', error: 'يلزم تسجيل الدخول لدخول الغرفة' };
    }
    if (isRoomManagerUser(room, user)) return { ok: true };
    if (user.isBanned || (room.bannedUserIds || []).includes(user.id)) {
      return { ok: false, status: 403, code: 'ROOM_BANNED', error: 'تم حظرك من دخول هذه الغرفة' };
    }
    const now = Date.now();
    const kickKey = `${room.id}:${user.id}`;
    const kickUntil = kicks()[kickKey] || 0;
    if (kickUntil > now && kickUntil <= now + ROOM_KICK_COOLDOWN_MS + EXPIRY_SLACK_MS) {
      return { ok: false, status: 403, code: 'ROOM_KICKED', error: 'تم طردك من هذه الغرفة مؤقتاً، حاول لاحقاً' };
    }
    if (kickUntil !== 0) {
      // Expired cooldown: clean it up on use so the record stays small.
      delete kicks()[kickKey];
      changed();
    }
    if (room.membersOnlyEntry && user.role === 'USER') {
      return { ok: false, status: 403, code: 'ROOM_MEMBERS_ONLY', error: 'هذه الغرفة للأعضاء والمشرفين فقط' };
    }
    if (deps.hasRoomPassword(room.id)) {
      const grantUntil = grants()[kickKey] || 0;
      if (grantUntil <= now || grantUntil > now + ROOM_ACCESS_GRANT_MS + EXPIRY_SLACK_MS) {
        if (grantUntil !== 0) {
          delete grants()[kickKey];
          changed();
        }
        return { ok: false, status: 403, code: 'ROOM_PASSWORD_REQUIRED', error: 'هذه الغرفة مقفلة بكلمة مرور' };
      }
    }
    return { ok: true };
  }

  function sanitizeRoomForClient(room: VoiceRoom, viewerUserId?: string | null): VoiceRoom {
    const { password: _discarded, ...rest } = room;
    const hasPassword = deps.hasRoomPassword(room.id);
    const isLocked = Boolean(room.isLocked || hasPassword);
    const viewer = viewerUserId ? deps.findUser(viewerUserId) : undefined;
    const canSeeInside = !isLocked || checkRoomAccess(room, viewer ?? null).ok;
    return {
      ...rest,
      hasPassword,
      isLocked,
      // Slice 31 load test: empty seats were ~55% of every state:sync
      // frame (65 rooms x 20 seats of null/false fields). Send empty
      // seats compactly ({seatNumber} plus isLocked when locked); the
      // client treats missing fields as empty/unmuted. Occupied seats
      // are sent in full, unchanged.
      seats: (rest.seats || []).map((seat) =>
        seat.userId
          ? seat
          : ({
              seatNumber: seat.seatNumber,
              ...(seat.isLocked ? { isLocked: true } : {}),
            } as VoiceRoom['seats'][number])
      ),
      // Locked-room chat is not broadcast to people who have not entered.
      messages: canSeeInside ? rest.messages : [],
    };
  }

  return {
    isRoomManagerUser,
    grantRoomAccess,
    revokeRoomAccess,
    markRoomKick,
    clearUserRoomAccess,
    checkRoomAccess,
    sanitizeRoomForClient,
    pruneRoomAccess,
  };
}
