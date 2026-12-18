import type {
  ActivityRewardRule,
  ActivityRewardSettings,
  FamilyTaskMetric,
} from '../src/types.ts';

/**
 * Room-activity reward settings + daily counters (slice 2, extracted
 * verbatim from server.ts in slice 26). Pure: no state, no I/O. The
 * grant/ledger/broadcast paths stay in server.ts. Free-reward faucets
 * remain gated by the paid-recharge economy (slice 6): defaults are
 * disabled.
 */

export interface ActivityDailyRecord {
  messages: number;
  giftGold: number;
  presenceMinutes: number;
  grantedGold: number;
  grantedRules: ActivityRewardRule[];
}

export interface FamilyTaskDailyRecord {
  dayKey: string;
  counters: Record<FamilyTaskMetric, number>;
  /** `${familyId}:${taskId}` claimed today. */
  claimed: string[];
}

export const DEFAULT_ACTIVITY_REWARD_SETTINGS: ActivityRewardSettings = {
  enabled: false,
  messageThreshold: 10,
  messageRewardGold: 50_000,
  giftGoldThreshold: 100_000,
  giftRewardGold: 50_000,
  presenceMinutesThreshold: 15,
  presenceRewardGold: 100_000,
  dailyCapPerUser: 200_000,
  dailyCapPerRoom: 200_000,
};

export function riyadhDayKey(ts = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(ts));
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function clampActivityRewardSettings(
  input: Partial<ActivityRewardSettings> | null | undefined,
  base: ActivityRewardSettings
): ActivityRewardSettings {
  const src = input || {};
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : base.enabled,
    // A threshold of 0 disables that single rule (declared in the UI).
    messageThreshold: clampInt(src.messageThreshold, 0, 500, base.messageThreshold),
    messageRewardGold: clampInt(src.messageRewardGold, 0, 10_000_000, base.messageRewardGold),
    giftGoldThreshold: clampInt(src.giftGoldThreshold, 0, 1_000_000_000, base.giftGoldThreshold),
    giftRewardGold: clampInt(src.giftRewardGold, 0, 10_000_000, base.giftRewardGold),
    presenceMinutesThreshold: clampInt(src.presenceMinutesThreshold, 0, 600, base.presenceMinutesThreshold),
    presenceRewardGold: clampInt(src.presenceRewardGold, 0, 10_000_000, base.presenceRewardGold),
    dailyCapPerUser: clampInt(src.dailyCapPerUser, 0, 100_000_000, base.dailyCapPerUser),
    dailyCapPerRoom: clampInt(src.dailyCapPerRoom, 0, 100_000_000, base.dailyCapPerRoom),
  };
}
