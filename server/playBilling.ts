// Slice 49: pure Google Play billing decisions extracted from
// server.ts — the product catalog, purchase-token hashing, the
// credit decision (idempotent by token hash, entry/title grants,
// SVIP points via an injected callback) and the refund clawback.
// Environment keys, service-account parsing, OAuth token fetch,
// purchase verification/consume HTTP calls, routes, persistence and
// broadcast stay in server.ts; this module only reads/mutates the
// billing slice of state it is given, exactly as the inline helpers
// did. Deliberate hardening, finite inputs unchanged:
//  - a repeat verify of an already-credited token now returns the
//    credited user (the route dereferences credited.user, so the
//    old { ok, already } shape crashed the idempotent retry), and
//    a token credited to a different account is refused instead
//    of reporting success with no user;
//  - non-finite balances/amounts (NaN/Infinity from a corrupt
//    persisted record) sanitize to 0 instead of poisoning gold or
//    diamonds, and a non-array ownedEntries is replaced with [].
import crypto from 'crypto';
import type { UserAccount } from '../src/types.ts';

export const PLAY_PRODUCTS = [
  // Current coin packages (owner-approved 2026-12-25): each gives
  // more coins than the competitor package at the same USD price.
  // New product IDs, because a Play product ID can never be reused
  // for a different amount once created in Play Console.
  { id: 'gold_6m', gold: 6_000_000, bonusGold: 0, diamonds: 0, priceUsd: 0.99, name: '6 ملايين ذهبية', catalog: 'current' },
  { id: 'gold_30m', gold: 30_000_000, bonusGold: 0, diamonds: 0, priceUsd: 4.99, name: '30 مليون ذهبية', catalog: 'current' },
  { id: 'gold_65m', gold: 65_000_000, bonusGold: 0, diamonds: 0, priceUsd: 9.99, name: '65 مليون ذهبية', catalog: 'current' },
  { id: 'gold_140m', gold: 140_000_000, bonusGold: 0, diamonds: 0, priceUsd: 19.99, name: '140 مليون ذهبية', catalog: 'current' },
  { id: 'gold_380m', gold: 380_000_000, bonusGold: 0, diamonds: 0, priceUsd: 49.99, name: '380 مليون ذهبية', catalog: 'current' },
  { id: 'gold_800m', gold: 800_000_000, bonusGold: 0, diamonds: 0, priceUsd: 99.99, name: '800 مليون ذهبية', catalog: 'current' },
  { id: 'gold_1700m', gold: 1_700_000_000, bonusGold: 0, diamonds: 0, priceUsd: 199.99, name: '1.7 مليار ذهبية', catalog: 'current' },
  { id: 'pkg_knight', gold: 25_000_000, bonusGold: 6_250_000, diamonds: 1200, priceUsd: 25, name: 'باقة فارس رياض', entryItem: 'سيارة رياضية نيون 3D', titleGrant: 'فارس الغرف', catalog: 'current' },
  { id: 'pkg_duke', gold: 100_000_000, bonusGold: 30_000_000, diamonds: 5500, priceUsd: 99, name: 'باقة دوق السهرة', entryItem: 'يخت الخليج الملكي 3D', titleGrant: 'دوق الملوك', catalog: 'current' },
  { id: 'pkg_emperor', gold: 500_000_000, bonusGold: 175_000_000, diamonds: 25000, priceUsd: 499, name: 'باقة الإمبراطور الذهبي', entryItem: 'قصر ذهبي 3D', titleGrant: 'إمبراطور مرح', catalog: 'current' },
  // Legacy coin packages: kept only so an already-bought receipt
  // still verifies and credits exactly what was bought (never the
  // new amount retroactively). Not offered for new purchases and
  // not returned by the public products endpoint.
  { id: 'gold_1m', gold: 1_000_000, bonusGold: 0, diamonds: 0, priceUsd: 0.99, name: 'مليون ذهبية', catalog: 'legacy' },
  { id: 'gold_5m', gold: 5_000_000, bonusGold: 0, diamonds: 0, priceUsd: 4.99, name: '5 ملايين ذهبية', catalog: 'legacy' },
  { id: 'gold_10m', gold: 10_000_000, bonusGold: 0, diamonds: 0, priceUsd: 9.99, name: '10 ملايين ذهبية', catalog: 'legacy' },
  { id: 'gold_25m', gold: 25_000_000, bonusGold: 0, diamonds: 0, priceUsd: 24.99, name: '25 مليون ذهبية', catalog: 'legacy' },
  { id: 'gold_50m', gold: 50_000_000, bonusGold: 0, diamonds: 0, priceUsd: 49.99, name: '50 مليون ذهبية', catalog: 'legacy' },
  { id: 'gold_100m', gold: 100_000_000, bonusGold: 0, diamonds: 0, priceUsd: 99.99, name: '100 مليون ذهبية', catalog: 'legacy' },
] as const;

/** Products offered for new purchases (legacy IDs excluded). */
export const CURRENT_PLAY_PRODUCTS = PLAY_PRODUCTS.filter((pp) => pp.catalog === 'current');
export type PlayProduct = (typeof PLAY_PRODUCTS)[number];

export interface PlayOrderRecord {
  id: string;
  userId: string;
  productId: string;
  purchaseTokenHash: string;
  gold: number;
  diamonds: number;
  createdAt: string;
  refunded?: boolean;
}

/** The slice of server state these decisions touch (structural, so
    server.ts keeps owning the full ServerAppState shape). */
export interface PlayBillingState {
  users: UserAccount[];
  playOrders?: PlayOrderRecord[];
}

export interface PlayCreditDeps {
  /** SVIP points award (server/svip.ts), injected so this module
      stays free of cross-module state. */
  awardSvipPoints: (user: UserAccount, usdAmount: number) => unknown;
  /** Clock injection for deterministic order ids in tests. */
  now?: () => number;
}

const finiteOrZero = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export function findPlayProduct(productId: string): PlayProduct | undefined {
  return PLAY_PRODUCTS.find((pp) => pp.id === productId);
}

export function playPurchaseTokenHash(purchaseToken: string): string {
  return crypto.createHash('sha256').update(purchaseToken).digest('hex');
}

export function creditPlayProduct(
  state: PlayBillingState,
  userId: string,
  product: PlayProduct,
  purchaseToken: string,
  deps: PlayCreditDeps,
): { ok: boolean; already?: boolean; user?: UserAccount } {
  const hash = playPurchaseTokenHash(purchaseToken);
  const existing = (state.playOrders || []).find((o) => o.purchaseTokenHash === hash);
  if (existing) {
    // Idempotent retry by the credited account: report the user so
    // the verify route can answer with current balances. A token
    // credited to another (or an anonymized deleted) account is
    // refused — never a success without a user, never a leak.
    if (existing.userId !== userId) return { ok: false, already: true };
    const creditedUser = state.users.find((u) => u.id === userId);
    if (!creditedUser) return { ok: false, already: true };
    return { ok: true, already: true, user: creditedUser };
  }
  const user = state.users.find((u) => u.id === userId);
  if (!user) return { ok: false };
  const goldCredit = finiteOrZero(product.gold) + finiteOrZero(product.bonusGold);
  const diamondCredit = finiteOrZero(product.diamonds);
  user.gold = finiteOrZero(user.gold) + goldCredit;
  user.diamonds = Number((finiteOrZero(user.diamonds) + diamondCredit).toFixed(2));
  const extra = product as { entryItem?: string; titleGrant?: string };
  if (!Array.isArray(user.ownedEntries)) user.ownedEntries = [];
  if (extra.entryItem && !user.ownedEntries.includes(extra.entryItem)) user.ownedEntries.push(extra.entryItem);
  if (extra.entryItem) user.activeEntry = extra.entryItem;
  if (extra.titleGrant) user.title = extra.titleGrant;
  deps.awardSvipPoints(user, finiteOrZero((product as { priceUsd?: number }).priceUsd));
  const nowMs = deps.now ? deps.now() : Date.now();
  state.playOrders = [...(state.playOrders || []), { id: `play-${nowMs}-${hash.slice(0, 8)}`, userId, productId: product.id, purchaseTokenHash: hash, gold: goldCredit, diamonds: diamondCredit, createdAt: new Date(nowMs).toISOString() }];
  return { ok: true, user };
}

/** RTDN refund/cancel clawback: marks the order refunded once and
    deducts its gold/diamonds from the buyer (floored at 0).
    Returns true when an order was newly refunded, so the route
    knows to broadcast/persist exactly as before. */
export function applyPlayRefund(state: PlayBillingState, purchaseToken: string): boolean {
  const hash = playPurchaseTokenHash(purchaseToken);
  const order = (state.playOrders || []).find((o) => o.purchaseTokenHash === hash);
  if (!order || order.refunded) return false;
  order.refunded = true;
  const buyer = state.users.find((u) => u.id === order.userId);
  if (buyer) {
    buyer.gold = Math.max(0, finiteOrZero(buyer.gold) - Math.max(0, Math.floor(finiteOrZero(order.gold))));
    buyer.diamonds = Math.max(0, Number((finiteOrZero(buyer.diamonds) - finiteOrZero(order.diamonds)).toFixed(2)));
  }
  return true;
}
