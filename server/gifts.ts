// Slice 20: gift domain extracted from server.ts without behavior
// change. The owner-editable catalog lives in server state (seeded by
// server/overhaul.ts); this module holds the legacy fallback catalog
// and the pure resolution/economics helpers the legacy gift route
// uses. Money movement itself (ledger debit, balances, broadcast)
// stays in server.ts where it was.

export interface ResolvedGift {
  name: string;
  costGold: number;
  heatGain: number;
  icon: string;
}

export interface GiftCatalogEntryLike {
  id: string;
  name: string;
  costGold: number;
  heatGain: number;
  icon: string;
  active?: boolean;
}

/** Legacy fallback gifts, used only when the state catalog has no
 *  active entry with the requested id (verbatim from server.ts). */
export const LEGACY_GIFT_CATALOG: Record<string, ResolvedGift> = {
  'gift-star': { name: 'Star', costGold: 400, heatGain: 800, icon: '🌟' },
  'gift-perfume': { name: 'Perfume', costGold: 300, heatGain: 600, icon: '🏺' },
  'gift-dombra': { name: 'Dombra', costGold: 20_000, heatGain: 35_000, icon: '🪕' },
  'gift-ourlove': { name: 'Our Love', costGold: 499_999, heatGain: 850_000, icon: '💞' },
  'gift-rocket': { name: 'Palestine Rocket', costGold: 5_000, heatGain: 9_000, icon: '🚀' },
  'gift-bouquet': { name: 'Bouquet', costGold: 600, heatGain: 1_100, icon: '💐' },
  'gift-hi': { name: 'Hi', costGold: 300, heatGain: 500, icon: '💬' },
  'gift-dollar': { name: 'Dollar Rain', costGold: 9_999, heatGain: 18_000, icon: '🚁' },
  'gift-crown': { name: 'تاج الملوك', costGold: 250_000, heatGain: 350_000, icon: '👑' },
  'gift-diamond': { name: 'ماسة ملكية', costGold: 1_000_000, heatGain: 1_500_000, icon: '💎' },
  'gift-love-ring': { name: 'خاتم العشاق', costGold: 150_000, heatGain: 240_000, icon: '💍' },
  'gift-event-trophy': { name: 'كأس النشاط', costGold: 75_000, heatGain: 120_000, icon: '🏆' },
  'gift-car': { name: 'سيارة فيراري', costGold: 5_000_000, heatGain: 7_500_000, icon: '🏎️' },
  'gift-dragon': { name: 'التنين الملكي', costGold: 100_000_000, heatGain: 180_000_000, icon: '🐉' },
};

/** State catalog (active entries) wins; legacy catalog is the fallback. */
export function resolveGift(
  catalog: GiftCatalogEntryLike[] | undefined,
  giftId: string
): ResolvedGift | undefined {
  const catalogGift = (catalog || []).find((g) => g.id === giftId && g.active !== false);
  if (catalogGift) {
    return {
      name: catalogGift.name,
      costGold: catalogGift.costGold,
      heatGain: catalogGift.heatGain,
      icon: catalogGift.icon,
    };
  }
  return LEGACY_GIFT_CATALOG[giftId];
}

/** Gift quantity clamp shared by the gift routes: 1..100, default 1. */
export function clampGiftQuantity(raw: unknown): number {
  return Math.min(100, Math.max(1, Math.floor(Number(raw) || 1)));
}

/**
 * Recipient rewards for a gift spend. No minimum-1 diamond: floor()
 * means a 300-gold gift yields 0 diamonds, so the gift→diamond→gold
 * loop (300 → 15,000) does not exist.
 */
export function giftRecipientRewards(totalCost: number): { diamondBonus: number; charismaGain: number } {
  return {
    diamondBonus: Math.floor(totalCost / 20_000),
    charismaGain: Math.max(1, Math.round(totalCost / 10_000)),
  };
}
