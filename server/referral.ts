// Slice 52: pure referral/invite decisions extracted from server.ts —
// referral metadata backfill, invite/referral-code lookup, and the
// registration/redeem application (welcome + referrer rewards gated
// by the paid-recharge economy flag, passed in by the caller).
// Routes, persistence and broadcast stay in server.ts; this module
// only reads/mutates the referral slice of state it is given,
// exactly as the inline helpers did. Deliberate hardening: non-finite
// numbers (NaN/Infinity from a corrupt persisted record) sanitize
// instead of poisoning gold/counts, and corrupt invite/user records
// (non-string codes, non-array lists) are skipped instead of
// crashing the lookup — every finite, well-formed input behaves
// byte-identically to the pre-extraction helpers.
import type { InviteLinkRecord, UserAccount } from '../src/types.ts';

/** The slice of server state these helpers touch (structural, so
    server.ts keeps owning the full ServerAppState shape). */
export interface ReferralState {
  users: UserAccount[];
  invites: InviteLinkRecord[];
  agentInviteCount: number;
}

export interface ReferralResult {
  applied: boolean;
  referrerId?: string;
  referrerName?: string;
  welcomeGold: number;
  referrerRewardGold: number;
  targetRoomId?: string;
}

const finiteOr = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

export function ensureUserReferralMetadata(state: ReferralState, primaryAdminId: string): void {
  if (!Array.isArray(state.users)) return;
  state.users.forEach((u) => {
    if (!u || typeof u !== 'object') return;
    if (typeof u.referralCode !== 'string' || !u.referralCode) {
      u.referralCode = u.id === primaryAdminId ? 'RIYADH900' : `RIAD-${u.id}`;
    }
    if (typeof u.referralCount !== 'number' || !Number.isFinite(u.referralCount)) {
      u.referralCount = 0;
    }
    if (typeof u.referralRewardsGold !== 'number' || !Number.isFinite(u.referralRewardsGold)) {
      u.referralRewardsGold = 0;
    }
  });
}

export function findReferrerByCode(
  state: ReferralState,
  rawCode?: string,
): { referrer: UserAccount | null; invite: InviteLinkRecord | null } {
  const clean = String(rawCode || '').trim().toUpperCase();
  if (!clean) return { referrer: null, invite: null };

  const invites = Array.isArray(state.invites) ? state.invites : [];
  const users = Array.isArray(state.users) ? state.users : [];
  const invite =
    invites.find((inv) => typeof inv?.code === 'string' && inv.code.toUpperCase() === clean) || null;
  if (invite) {
    const referrer = users.find((u) => u?.id === invite.inviterId) || null;
    return { referrer, invite };
  }

  const referrerByCode =
    users.find(
      (u) =>
        u &&
        ((typeof u.referralCode === 'string' && u.referralCode.toUpperCase() === clean) ||
          (typeof u.id === 'string' && u.id.toUpperCase() === clean)),
    ) || null;
  return { referrer: referrerByCode, invite: null };
}

export function applyReferralOnRegistration(
  state: ReferralState,
  newUser: UserAccount,
  rawCode: string | undefined,
  freeRewards: boolean,
): ReferralResult {
  const { referrer, invite } = findReferrerByCode(state, rawCode);
  if (!referrer || referrer.id === newUser.id || newUser.referredBy) {
    return { applied: false, welcomeGold: 0, referrerRewardGold: 0 };
  }

  const welcomeGold = freeRewards ? 500_000 : 0;
  const referrerRewardGold = freeRewards ? finiteOr(invite?.rewardGold, 0) || 1_000_000 : 0;

  newUser.referredBy = referrer.id;
  newUser.gold = finiteOr(newUser.gold, 0) + welcomeGold;

  referrer.gold = finiteOr(referrer.gold, 0) + referrerRewardGold;
  referrer.referralCount = finiteOr(referrer.referralCount, 0) + 1;
  referrer.referralRewardsGold = finiteOr(referrer.referralRewardsGold, 0) + referrerRewardGold;

  if (invite) {
    invite.uses = finiteOr(invite.uses, 0) + 1;
  }
  state.agentInviteCount = finiteOr(state.agentInviteCount, 0) + 1;

  return {
    applied: true,
    referrerId: referrer.id,
    referrerName: referrer.name,
    welcomeGold,
    referrerRewardGold,
    targetRoomId: invite?.roomId,
  };
}
