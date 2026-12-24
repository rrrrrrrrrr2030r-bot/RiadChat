// Economy settings domain (slice 19): paid-recharge gate and recharge
// configuration defaults/normalization, moved verbatim from server.ts
// with no behaviour change. Money movement itself (ledger, gifts,
// exchange) stays in server.ts / server/overhaul.ts on purpose.
import type { EconomySettings, RechargeSettings } from '../src/types.ts';

export interface EconomyStateLike {
  economySettings?: EconomySettings;
  rechargeSettings?: RechargeSettings;
}

// Owner-approved 2026-12-25: every Marah coin package gives more
// coins than the competitor package at the same USD price
// (5M/25M/50M/100M/250M/500M/1B). Public UI says «أكثر من
// المنافس» without naming the competitor brand.
export const DEFAULT_RECHARGE_SETTINGS: RechargeSettings = {
  diamondExchangeRate: 15_000,
  packages: [
    { id: 'wp-6m', gold: 6_000_000, usd: 0.99, active: true },
    { id: 'wp-30m', gold: 30_000_000, usd: 4.99, active: true },
    { id: 'wp-65m', gold: 65_000_000, usd: 9.99, active: true },
    { id: 'wp-140m', gold: 140_000_000, usd: 19.99, active: true },
    { id: 'wp-380m', gold: 380_000_000, usd: 49.99, active: true },
    { id: 'wp-800m', gold: 800_000_000, usd: 99.99, active: true },
    { id: 'wp-1700m', gold: 1_700_000_000, usd: 199.99, active: true },
  ],
  agents: [],
  rechargeUrl: '',
};

// The exact pre-2026-12-25 default catalog. Production state saved
// these defaults, so changing DEFAULT_RECHARGE_SETTINGS alone would
// never reach existing installs. Only this untouched legacy set is
// migrated; any owner-customized package list is preserved as-is,
// and no balance is changed retroactively.
const LEGACY_DEFAULT_PACKAGES = [
  { id: 'wp-1', gold: 1_000_000, usd: 0.99 },
  { id: 'wp-5', gold: 5_000_000, usd: 4.99 },
  { id: 'wp-10', gold: 10_000_000, usd: 9.99 },
  { id: 'wp-25', gold: 25_000_000, usd: 24.99 },
  { id: 'wp-50', gold: 50_000_000, usd: 49.99 },
  { id: 'wp-100', gold: 100_000_000, usd: 99.99 },
];

function isLegacyDefaultPackages(packages: unknown): boolean {
  if (!Array.isArray(packages) || packages.length !== LEGACY_DEFAULT_PACKAGES.length) return false;
  return LEGACY_DEFAULT_PACKAGES.every((legacy, i) => {
    const pkg = packages[i] as { id?: unknown; gold?: unknown; usd?: unknown; active?: unknown } | null;
    return !!pkg && pkg.id === legacy.id && Number(pkg.gold) === legacy.gold
      && Number(pkg.usd) === legacy.usd && pkg.active !== false;
  });
}

export function ensureEconomySettings(state: EconomyStateLike): EconomySettings {
  if (!state.economySettings || typeof state.economySettings !== 'object') {
    // Riad: entertainment + paid recharge, not free. Default OFF;
    // existing balances/ledger are untouched, owner may re-enable.
    state.economySettings = { freeRewardsEnabled: false };
  }
  state.economySettings.freeRewardsEnabled = state.economySettings.freeRewardsEnabled === true;
  return state.economySettings;
}

export function freeRewardsEnabled(state: EconomyStateLike): boolean {
  return ensureEconomySettings(state).freeRewardsEnabled;
}

export const FREE_REWARDS_OFF_MSG = 'المكافآت المجانية متوقفة — العملات تُشحن بالدفع من باقات الشحن أو منافذ الشحن المعتمدة';

export function ensureRechargeSettings(state: EconomyStateLike): RechargeSettings {
  if (!state.rechargeSettings || typeof state.rechargeSettings !== 'object') {
    state.rechargeSettings = structuredClone(DEFAULT_RECHARGE_SETTINGS);
  }
  const s = state.rechargeSettings;
  if (!(Number(s.diamondExchangeRate) > 0)) s.diamondExchangeRate = 15_000;
  if (!Array.isArray(s.packages) || s.packages.length === 0 || isLegacyDefaultPackages(s.packages)) {
    s.packages = structuredClone(DEFAULT_RECHARGE_SETTINGS.packages);
  }
  if (!Array.isArray(s.agents)) s.agents = [];
  if (typeof s.rechargeUrl !== 'string') s.rechargeUrl = '';
  return s;
}
