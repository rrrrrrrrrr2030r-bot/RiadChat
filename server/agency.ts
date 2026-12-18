/**
 * Agency / recharge domain (slice 28) — pure decisions and money math
 * moved verbatim from server.ts routes with no behaviour change:
 * agent transfer quote (25% bonus funded by the agent, 5% host-pool
 * contribution), agency application decision, commission distribution
 * plan, commission/split clamps, host registration defaults and host
 * boost math. Balances, records, broadcast and persistence stay in
 * server.ts; these helpers only compute.
 *
 * Note: agencies are legacy owner-admin data. The public product is
 * entertainment + paid recharge (see MEMORY.md); nothing here changes
 * that positioning.
 */
import type { AgencyApplicationRequest, AgencyHostRecord } from '../src/types.ts';

export const AGENCY_TRANSFER_BONUS_RATE = 0.25;
export const AGENCY_TRANSFER_HOST_POOL_RATE = 0.05;

/** Agent funds base + 25% bonus in full — no minted gold. */
export function agencyTransferQuote(baseGold: number) {
  const bonusGold = Math.floor(baseGold * AGENCY_TRANSFER_BONUS_RATE);
  return {
    bonusGold,
    totalGold: baseGold + bonusGold,
    hostPoolGold: Math.floor(baseGold * AGENCY_TRANSFER_HOST_POOL_RATE),
  };
}

export type AgencyRequestDecision =
  | { ok: true; agencyTitle: string; contactNote: string }
  | { ok: false; status: number; error: string; existingPending?: AgencyApplicationRequest };

/**
 * Application submission decision, in the original route order:
 * already-approved first, then title length, then duplicate pending.
 */
export function agencyRequestDecision(input: {
  isPrimaryAdmin: boolean;
  isVerifiedAgent?: boolean;
  agencyTitle: unknown;
  contactNote: unknown;
  existingPending?: AgencyApplicationRequest;
}): AgencyRequestDecision {
  if (input.isPrimaryAdmin || input.isVerifiedAgent) {
    return { ok: false, status: 400, error: 'حسابك معتمد بالفعل كوكالة شحن' };
  }
  const title = String(input.agencyTitle || '').trim();
  const contactNote = String(input.contactNote || '').trim().slice(0, 180);
  if (title.length < 3) {
    return {
      ok: false,
      status: 400,
      error: 'يرجى إدخال اسم الوكالة المطلوب (3 أحرف على الأقل)',
    };
  }
  if (input.existingPending) {
    return {
      ok: false,
      status: 409,
      error: 'لديك طلب فتح وكالة قيد المراجعة بالفعل من قِبل المالك (ID: 900)',
      existingPending: input.existingPending,
    };
  }
  return { ok: true, agencyTitle: title.slice(0, 60), contactNote };
}

export interface AgencyDistributionPlan {
  pendingTotal: number;
  totalDistributable: number;
  agencyShare: number;
  hostsPoolShare: number;
  totalWeight: number;
  payoutsByUserId: Map<string, number>;
  hostsDistributedTotal: number;
}

/**
 * Commission distribution plan: agency share of the bonus pool by the
 * configured split, hosts share weighted by gifts received (minimum
 * weight 1) plus each host's pending commission. Pure: the route
 * zeroes pendings/pool and credits balances exactly as before.
 */
export function agencyDistributionPlan(input: {
  hosts: Pick<AgencyHostRecord, 'userId' | 'giftsReceivedGold' | 'pendingCommissionGold'>[];
  bonusPool: number;
  agencyCommissionSplit: number;
}): AgencyDistributionPlan {
  const pendingTotal = input.hosts.reduce((s, h) => s + h.pendingCommissionGold, 0);
  const bonusPool = input.bonusPool;
  const totalDistributable = pendingTotal + bonusPool;
  const agencyShare = Math.floor((bonusPool * input.agencyCommissionSplit) / 100);
  const hostsPoolShare = Math.max(0, bonusPool - agencyShare);
  const totalWeight = input.hosts.reduce(
    (sum, h) => sum + Math.max(1, h.giftsReceivedGold),
    0
  );
  const payoutsByUserId = new Map<string, number>();
  let hostsDistributedTotal = 0;
  for (const h of input.hosts) {
    const shareFromPool =
      totalWeight > 0
        ? Math.floor((hostsPoolShare * Math.max(1, h.giftsReceivedGold)) / totalWeight)
        : 0;
    const hostTotal = h.pendingCommissionGold + shareFromPool;
    hostsDistributedTotal += hostTotal;
    payoutsByUserId.set(h.userId, (payoutsByUserId.get(h.userId) || 0) + hostTotal);
  }
  return {
    pendingTotal,
    totalDistributable,
    agencyShare,
    hostsPoolShare,
    totalWeight,
    payoutsByUserId,
    hostsDistributedTotal,
  };
}

/** Commission rate clamp (5..30, default 15) + pending rescale. */
export function agencyCommissionPatch(host: Pick<AgencyHostRecord, 'commissionRate' | 'pendingCommissionGold'>, rawRate: unknown) {
  const rate = Math.min(30, Math.max(5, Math.round(Number(rawRate) || 15)));
  const prevRate = Math.max(1, host.commissionRate);
  return {
    rate,
    pendingCommissionGold:
      host.pendingCommissionGold > 0
        ? Math.round((host.pendingCommissionGold * rate) / prevRate)
        : 0,
  };
}

/** Agency commission split clamp (5..40, default 20). */
export function agencySplitPercent(rawPct: unknown): number {
  return Math.min(40, Math.max(5, Math.round(Number(rawPct) || 20)));
}

/** Host registration defaults exactly as the route built them. */
export function agencyHostDefaults(input: { targetGold: unknown; commissionRate: unknown }) {
  const targetGold = Math.max(10_000_000, Number(input.targetGold) || 100_000_000);
  const commissionRate = Math.min(30, Math.max(5, Number(input.commissionRate) || 15));
  return {
    targetGold,
    commissionRate,
    hoursLive: 1.5,
    giftsReceivedGold: 12_000_000,
    diamondsEarned: 600,
    pendingCommissionGold: Math.floor((12_000_000 * commissionRate) / 100),
  };
}

/** Host boost math: amount floor, diamonds, commission, target bonus. */
export function agencyHostBoost(
  host: Pick<AgencyHostRecord, 'giftsReceivedGold' | 'targetGold' | 'commissionRate'>,
  rawAmountGold: unknown
) {
  const amountGold = Math.max(500_000, Number(rawAmountGold) || 5_000_000);
  const wasBelow = host.giftsReceivedGold < host.targetGold;
  const giftsReceivedGold = host.giftsReceivedGold + amountGold;
  const reachedTarget = wasBelow && giftsReceivedGold >= host.targetGold;
  const commissionGain = Math.floor((amountGold * host.commissionRate) / 100);
  return {
    amountGold,
    giftsReceivedGold,
    diamondsGain: Math.round(amountGold / 20_000),
    reachedTarget,
    pendingGain: commissionGain + (reachedTarget ? 1_000_000 : 0),
    hostPoolGain: Math.floor(amountGold * 0.1),
  };
}
