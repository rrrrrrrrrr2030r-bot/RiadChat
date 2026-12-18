import type {
  ActivityRewardGrant,
  ActivityRewardSettings,
  EconomySettings,
  FamilyRecord,
  FamilyTaskMetric,
} from '../src/types.ts';
import {
  DEFAULT_ACTIVITY_REWARD_SETTINGS,
  clampActivityRewardSettings,
  riyadhDayKey,
  type ActivityDailyRecord,
  type FamilyTaskDailyRecord,
} from './activityRewards.ts';
import { ensureEconomySettings } from './economy.ts';
import { FAMILY_TASKS, normalizeFamilyRecord } from './families.ts';

/**
 * Slice-2 state backfill + daily family-task counters/views (slice 53,
 * extracted from server.ts). Pure with the state slice injected: no
 * express/http/fs/env/ws and no module-global state. Routes, claims,
 * ledger grants, persistence and broadcast stay in server.ts.
 *
 * Well-formed finite behaviour is byte-identical to the pre-extraction
 * helpers. Hardening only for corrupt persisted records: non-finite or
 * negative counters sanitize to 0 instead of poisoning progress, a
 * missing/non-object counters record or non-array claimed list is
 * rebuilt instead of crashing the claim/view paths, corrupt family
 * entries are skipped before normalisation, and a non-finite bump
 * amount is a no-op instead of poisoning the counter.
 */

export interface FamilyTasksState {
  families?: FamilyRecord[];
  activityRewardSettings?: ActivityRewardSettings;
  activityRewardGrants?: ActivityRewardGrant[];
  activityDaily?: Record<string, ActivityDailyRecord>;
  familyTaskDaily?: Record<string, FamilyTaskDailyRecord>;
  economySettings?: EconomySettings;
}

const FAMILY_TASK_METRICS: FamilyTaskMetric[] = [
  'checkin', 'familyMessages', 'roomMessages', 'giftsSent',
  'giftGold', 'presenceMinutes', 'seatJoins',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteCounter(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sanitizeFamilyTaskRecord(rec: FamilyTaskDailyRecord): FamilyTaskDailyRecord {
  const counters = isRecord(rec.counters) ? rec.counters : ({} as Record<string, unknown>);
  for (const metric of FAMILY_TASK_METRICS) {
    counters[metric] = finiteCounter(counters[metric]);
  }
  rec.counters = counters as Record<FamilyTaskMetric, number>;
  rec.claimed = Array.isArray(rec.claimed)
    ? rec.claimed.filter((key): key is string => typeof key === 'string')
    : [];
  return rec;
}

// All state is optional/additive so persisted production payloads from
// slice 1 load unchanged; ensureSlice2State() backfills defaults in place.
export function ensureSlice2State(state: FamilyTasksState, now = Date.now()): void {
  ensureEconomySettings(state);
  state.families = (Array.isArray(state.families) ? state.families : [])
    .filter((fam): fam is FamilyRecord => isRecord(fam))
    .map(normalizeFamilyRecord);
  state.activityRewardSettings = clampActivityRewardSettings(
    state.activityRewardSettings,
    DEFAULT_ACTIVITY_REWARD_SETTINGS
  );
  if (!Array.isArray(state.activityRewardGrants)) state.activityRewardGrants = [];
  if (!isRecord(state.activityDaily)) state.activityDaily = {};
  if (!isRecord(state.familyTaskDaily)) state.familyTaskDaily = {};
  // Prune counters older than today/yesterday so the JSON state stays bounded.
  const today = riyadhDayKey(now);
  const yesterday = riyadhDayKey(now - 24 * 60 * 60 * 1000);
  for (const key of Object.keys(state.activityDaily)) {
    const day = key.slice(0, 10);
    if (day !== today && day !== yesterday) delete state.activityDaily[key];
  }
  for (const [userId, rec] of Object.entries(state.familyTaskDaily)) {
    if (!isRecord(rec) || (rec.dayKey !== today && rec.dayKey !== yesterday)) {
      delete state.familyTaskDaily[userId];
    }
  }
}

export function familyTaskDailyFor(
  state: FamilyTasksState,
  userId: string,
  now = Date.now(),
): FamilyTaskDailyRecord {
  ensureSlice2State(state, now);
  const today = riyadhDayKey(now);
  let rec = state.familyTaskDaily![userId];
  if (!rec || rec.dayKey !== today) {
    rec = {
      dayKey: today,
      counters: { checkin: 0, familyMessages: 0, roomMessages: 0, giftsSent: 0, giftGold: 0, presenceMinutes: 0, seatJoins: 0 },
      claimed: [],
    };
    state.familyTaskDaily![userId] = rec;
  }
  return sanitizeFamilyTaskRecord(rec);
}

export function bumpFamilyTaskCounter(
  state: FamilyTasksState,
  userId: string,
  metric: FamilyTaskMetric,
  by = 1,
  now = Date.now(),
): void {
  if (!userId || !Number.isFinite(by) || by <= 0) return;
  if (!FAMILY_TASK_METRICS.includes(metric)) return;
  const rec = familyTaskDailyFor(state, userId, now);
  rec.counters[metric] = finiteCounter(rec.counters[metric]) + by;
}

export function familyTasksView(
  state: FamilyTasksState,
  fam: FamilyRecord,
  userId: string,
  now = Date.now(),
) {
  const rec = familyTaskDailyFor(state, userId, now);
  return FAMILY_TASKS.map((task) => {
    const progress = Math.min(task.target, finiteCounter(rec.counters[task.metric]));
    const claimedToday = rec.claimed.includes(`${fam.id}:${task.id}`);
    return {
      ...task,
      progress,
      claimedToday,
      // Check-in is claimable directly (server records it once per day).
      claimable: !claimedToday && (task.metric === 'checkin' || progress >= task.target),
    };
  });
}
