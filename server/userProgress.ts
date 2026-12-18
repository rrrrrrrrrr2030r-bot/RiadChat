// Slice 48: pure user-progress decisions extracted from server.ts —
// XP/level gain, per-user daily task progress, check-in streak and
// daily stake records/views, and jackpot contribution bookkeeping.
// Routes, rewards, persistence and broadcast stay in server.ts; this
// module only reads/mutates the progress slice of state it is given,
// exactly as the inline helpers did. The one deliberate hardening:
// non-finite numbers (NaN/Infinity from a corrupt persisted record or
// a computed gain) sanitize to 0 instead of poisoning level/xp or a
// stored progress value — every finite input behaves byte-identically
// to the pre-extraction helpers.
import type { DailyTask, UserAccount } from '../src/types.ts';

export interface UserTaskRecord { date: string; progress: number; claimed: boolean }
export interface UserStreakRecord { streakDay: number; lastCheckInDate: string | null }
export interface UserStakeRecord { date: string; dailyStakedGold: number; cashbackClaimedBase: number }

/** The slice of server state these helpers touch (structural, so
    server.ts keeps owning the full ServerAppState shape). */
export interface UserProgressState {
  userTaskState?: Record<string, Record<string, UserTaskRecord>>;
  userStreaks?: Record<string, UserStreakRecord>;
  userStakeState?: Record<string, UserStakeRecord>;
  jackpotContributions?: Record<string, number>;
  // Legacy single-user fields, still the anonymous-view fallback.
  streakDay?: number;
  lastCheckInDate?: string | null;
  dailyStakedGold?: number;
  cashbackClaimedBase?: number;
}

const finiteFloor = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : 0;
};

export function todayUtcKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function applyServerXpGain(user: UserAccount, gain: number): void {
  let nextLevel = Math.max(1, finiteFloor(user.level || 1));
  let nextXp = Math.max(0, finiteFloor(user.xp || 0)) + Math.max(0, finiteFloor(gain));
  while (nextXp >= 1200 + (nextLevel - 1) * 100) {
    nextXp -= 1200 + (nextLevel - 1) * 100;
    nextLevel += 1;
  }
  user.level = nextLevel;
  user.xp = nextXp;
}

export function ensureUserTaskState(
  state: UserProgressState,
): NonNullable<UserProgressState['userTaskState']> {
  if (!state.userTaskState || typeof state.userTaskState !== 'object') state.userTaskState = {};
  return state.userTaskState;
}

export function ensureUserStreaks(
  state: UserProgressState,
): NonNullable<UserProgressState['userStreaks']> {
  if (!state.userStreaks || typeof state.userStreaks !== 'object') state.userStreaks = {};
  return state.userStreaks;
}

export function ensureUserStakeState(
  state: UserProgressState,
): NonNullable<UserProgressState['userStakeState']> {
  if (!state.userStakeState || typeof state.userStakeState !== 'object') state.userStakeState = {};
  return state.userStakeState;
}

export function ensureJackpotContributions(
  state: UserProgressState,
): NonNullable<UserProgressState['jackpotContributions']> {
  if (!state.jackpotContributions || typeof state.jackpotContributions !== 'object') {
    state.jackpotContributions = {};
  }
  return state.jackpotContributions;
}

export function taskForUser(
  state: UserProgressState,
  viewerId: string | null,
  task: DailyTask,
  todayKey: string = todayUtcKey(),
): DailyTask {
  const base = { ...task };
  if (!viewerId) return { ...base, progress: task.id === 'task-1' ? task.target : 0, claimed: false };
  const rec = state.userTaskState?.[viewerId]?.[task.id];
  if (!rec || rec.date !== todayKey) {
    return { ...base, progress: task.id === 'task-1' ? task.target : 0, claimed: false };
  }
  return {
    ...base,
    progress: Math.max(0, Math.min(task.target, finiteFloor(rec.progress))),
    claimed: Boolean(rec.claimed),
  };
}

export function markUserTaskProgress(
  state: UserProgressState,
  userId: string,
  taskId: string,
  progress?: number,
  todayKey: string = todayUtcKey(),
): void {
  const all = ensureUserTaskState(state);
  const cur = all[userId]?.[taskId];
  const sameDay = Boolean(cur && cur.date === todayKey);
  const nextProgress = progress === undefined
    ? (sameDay ? finiteFloor(cur!.progress) + 1 : 1)
    : (Number.isFinite(progress) ? progress : 0);
  all[userId] = {
    ...(all[userId] || {}),
    [taskId]: { date: todayKey, progress: nextProgress, claimed: sameDay ? cur!.claimed : false },
  };
}

export function getUserStreakView(
  state: UserProgressState,
  viewerId: string | null,
): UserStreakRecord {
  if (!viewerId) {
    return {
      streakDay: Number.isFinite(state.streakDay) ? (state.streakDay as number) : 0,
      lastCheckInDate: state.lastCheckInDate || null,
    };
  }
  const rec = state.userStreaks?.[viewerId];
  if (!rec) return { streakDay: 0, lastCheckInDate: null };
  return {
    streakDay: Math.max(0, finiteFloor(rec.streakDay)),
    lastCheckInDate: rec.lastCheckInDate || null,
  };
}

export function ensureUserStreakRecord(state: UserProgressState, userId: string): UserStreakRecord {
  const all = ensureUserStreaks(state);
  if (!all[userId]) all[userId] = { streakDay: 0, lastCheckInDate: null };
  return all[userId];
}

export function getUserStakeView(
  state: UserProgressState,
  viewerId: string | null,
  todayKey: string = todayUtcKey(),
): UserStakeRecord {
  if (!viewerId) {
    return {
      date: todayKey,
      dailyStakedGold: Number.isFinite(state.dailyStakedGold) ? (state.dailyStakedGold as number) : 0,
      cashbackClaimedBase: Number.isFinite(state.cashbackClaimedBase)
        ? (state.cashbackClaimedBase as number) : 0,
    };
  }
  const rec = state.userStakeState?.[viewerId];
  if (!rec || rec.date !== todayKey) return { date: todayKey, dailyStakedGold: 0, cashbackClaimedBase: 0 };
  return {
    date: todayKey,
    dailyStakedGold: Math.max(0, finiteFloor(rec.dailyStakedGold)),
    cashbackClaimedBase: Math.max(0, finiteFloor(rec.cashbackClaimedBase)),
  };
}

export function ensureUserStakeRecord(
  state: UserProgressState,
  userId: string,
  todayKey: string = todayUtcKey(),
): UserStakeRecord {
  const all = ensureUserStakeState(state);
  if (!all[userId] || all[userId].date !== todayKey) {
    all[userId] = { date: todayKey, dailyStakedGold: 0, cashbackClaimedBase: 0 };
  }
  return all[userId];
}
