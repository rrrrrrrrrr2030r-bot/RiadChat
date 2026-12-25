// Slice 57: pure user-identity helpers extracted from server.ts.
// No state, no I/O: callers inject the owner id and the current
// next-numeric-id counter and persist the returned counter.
//
// Behaviour for well-formed records is byte-identical to the inline
// code this replaced. The only declared change is corrupt-record
// sanitization: malformed user entries no longer crash id allocation,
// a non-finite/too-small counter falls back to 1001 instead of
// minting "NaN"/duplicate ids, and a malformed user record sanitizes
// to an empty public record instead of throwing on destructuring.
import type { UserAccount } from '../src/types.ts';

export const FIRST_USER_NUMERIC_ID = 1001;

/**
 * Allocate the next free numeric user id.
 * `users` may contain corrupt entries (null, non-object, non-string
 * id); they are skipped. Returns the allocated id and the counter
 * value to store for the next allocation.
 */
export function allocateUniqueUserIdFrom(
  users: unknown,
  nextUserNumericId: unknown
): { id: string; nextUserNumericId: number } {
  const taken = new Set<string>();
  if (Array.isArray(users)) {
    for (const entry of users) {
      if (entry && typeof entry === 'object') {
        const id = (entry as { id?: unknown }).id;
        if (typeof id === 'string' && id) taken.add(id);
      }
    }
  }
  let next = Number(nextUserNumericId);
  if (!Number.isFinite(next) || next < FIRST_USER_NUMERIC_ID) {
    next = FIRST_USER_NUMERIC_ID;
  }
  next = Math.floor(next);
  while (taken.has(String(next))) next += 1;
  return { id: String(next), nextUserNumericId: next + 1 };
}

/**
 * Strip private PII (email, phone, settings, guidelines consent,
 * SVIP-private fields) unless the viewer is the user themself or
 * the owner. Returns a fresh object; never mutates the record.
 *
 * Privacy slice (2026-12-25): diamonds and referral earnings are
 * spendable balances no public screen shows for other users, so
 * they are zeroed for strangers; referral code/referrer and the
 * auth provider are dropped. Gold stays visible to signed-in
 * viewers only because the honor wall / top-players / agent stock
 * screens rank by it today; an anonymous viewer (null) gets gold
 * zeroed too, so balances cannot be scraped without an account.
 * Zeroing (not deleting) keeps the numeric type the client sorts
 * and formats. Moving gold ranking server-side is the next stage.
 */
export function sanitizeUserForClient(
  user: UserAccount,
  viewerUserId: string | null,
  ownerId: string
): UserAccount {
  if (!user || typeof user !== 'object' || Array.isArray(user)) {
    return {} as UserAccount;
  }
  const canSeePrivatePii =
    Boolean(viewerUserId) && (viewerUserId === user.id || viewerUserId === ownerId);
  if (canSeePrivatePii) {
    return { ...user };
  }
  const {
    email: _email,
    phone: _phone,
    settings: _settings,
    guidelinesAcceptedAt: _guidelines,
    svipPoints: _svipPoints,
    svipExpiresAt: _svipExpiresAt,
    svipDailyClaimedDay: _svipDaily,
    referralCode: _referralCode,
    referredBy: _referredBy,
    authProvider: _authProvider,
    ...publicUser
  } = user;
  publicUser.diamonds = 0;
  if (publicUser.referralRewardsGold !== undefined) publicUser.referralRewardsGold = 0;
  if (!viewerUserId) publicUser.gold = 0;
  return publicUser;
}
