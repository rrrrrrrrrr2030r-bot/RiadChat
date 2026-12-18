// Economy settings domain (slice 19): paid-recharge gate and recharge
// configuration defaults/normalization, moved verbatim from server.ts
// with no behaviour change. Money movement itself (ledger, gifts,
// exchange) stays in server.ts / server/overhaul.ts on purpose.
import type { EconomySettings, RechargeSettings } from '../src/types.ts';

export interface EconomyStateLike {
  economySettings?: EconomySettings;
  rechargeSettings?: RechargeSettings;
}

export const DEFAULT_RECHARGE_SETTINGS: RechargeSettings = {
  diamondExchangeRate: 15_000,
  packages: [
    { id: 'wp-1', gold: 1_000_000, usd: 0.99, active: true },
    { id: 'wp-5', gold: 5_000_000, usd: 4.99, active: true },
    { id: 'wp-10', gold: 10_000_000, usd: 9.99, active: true },
    { id: 'wp-25', gold: 25_000_000, usd: 24.99, active: true },
    { id: 'wp-50', gold: 50_000_000, usd: 49.99, active: true },
    { id: 'wp-100', gold: 100_000_000, usd: 99.99, active: true },
  ],
  agents: [],
  rechargeUrl: '',
};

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
  if (!Array.isArray(s.packages) || s.packages.length === 0) {
    s.packages = structuredClone(DEFAULT_RECHARGE_SETTINGS.packages);
  }
  if (!Array.isArray(s.agents)) s.agents = [];
  if (typeof s.rechargeUrl !== 'string') s.rechargeUrl = '';
  return s;
}
