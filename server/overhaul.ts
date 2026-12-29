// ─── Comprehensive overhaul slice 1 ────────────────────────────────────────
// Server-authoritative coin games (synchronized fruit grid + food wheel),
// gift panel sending (individual / all on mic) with a server gift catalog,
// and the owner admin panel API. Coins are in-app virtual currency only:
// no cash-out exists anywhere in this module. Every gold movement goes
// through deps.adjustGold, which writes a ledger entry atomically with the
// balance change (single-threaded state mutation + scheduled persistence).
import crypto from 'crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import type {
  AdminAuditEntry,
  AgencyApplicationRequest,
  AgencyHostRecord,
  AgencyTransfer,
  CoinAutoBetRecord,
  CoinBetRecord,
  CoinGameKind,
  CoinGameSettings,
  CoinLedgerEntry,
  CoinPrizePool,
  CoinProgressClaim,
  CoinRoundRecord,
  GiftItem,
  GiftLogEntry,
  ReportRecord,
  UserAccount,
  VoiceRoom,
} from '../src/types.ts';
import { ensureSvip, hasPrivilege } from './svip.ts';
import { createRateLimiter } from './rateLimit.ts';
import {
  COIN_CHIPS,
  COIN_JACKPOT_TRIGGER_MULTIPLIER,
  COIN_POOL_CONTRIBUTION_PERCENT,
  COIN_PROGRESS_BOXES,
  DEFAULT_COIN_SETTINGS,
  HOUSE_SYMBOL,
  LEGACY_WHEEL_IDS,
  WHEEL_SYMBOL_MIGRATION,
  coinRoundTiming,
  coinRtpPercent,
  dayKeyRiyadh,
  pickCoinResult,
  riyadhDayElapsedMs,
  symbolsFor,
} from './coinGames.ts';
import { freeRewardsEnabled } from './economy.ts';

// Slice 25: pure coin-games logic lives in server/coinGames.ts;
// re-exported here so existing importers keep working unchanged.
export { DEFAULT_COIN_SETTINGS, HOUSE_SYMBOL, symbolsFor };
import { matchesSearch } from '../src/utils/searchText.ts';
import {
  ensureModerationState,
  recordModeratorAction,
  sortReportsForOwner,
} from './moderation.ts';

export interface OverhaulState {
  users: UserAccount[];
  rooms: VoiceRoom[];
  hosts: AgencyHostRecord[];
  reports: ReportRecord[];
  agencyRequests: AgencyApplicationRequest[];
  transfers: AgencyTransfer[];
  hostBonusPoolGold: number;
  coinLedger?: CoinLedgerEntry[];
  coinBets?: CoinBetRecord[];
  coinRounds?: CoinRoundRecord[];
  coinAutoBets?: CoinAutoBetRecord[];
  coinPrizePool?: CoinPrizePool;
  coinProgressClaims?: CoinProgressClaim[];
  economySettings?: import('../src/types.ts').EconomySettings;
  coinGameSettings?: CoinGameSettings;
  giftCatalog?: GiftItem[];
  giftLog?: GiftLogEntry[];
  adminAuditLog?: AdminAuditEntry[];
  moderatorLog?: import('../src/types.ts').ModeratorActionEntry[];
  moderationSettings?: import('../src/types.ts').ModerationSettings;
  appliedMigrations?: string[];
}

export interface OverhaulDeps {
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requireOwner: (req: Request, res: Response, next: NextFunction) => void;
  getState: () => OverhaulState;
  /** Atomically adjust gold + append ledger. Returns new balance or null if insufficient/unknown. */
  adjustGold: (userId: string, delta: number, reason: string, ref?: string) => number | null;
  /** Persist + broadcast sanitized state to all clients. */
  onStateChanged: () => void;
  broadcastAll: (payload: Record<string, unknown>) => void;
  broadcastToRoom: (roomId: string, payload: Record<string, unknown>) => void;
  checkRoomAccess: (room: VoiceRoom, user: UserAccount) => { ok: boolean; status?: number; error?: string; code?: string };
  computeWealthBadge: (heat: number) => string | undefined;
  revokeSessions: (userId: string) => void;
  ownerId: string;
  /** Fired after a real coin bet lands (daily-task progress). */
  onCoinBet?: (userId: string) => void;
}

type AuthedRequest = Request & { authUser?: UserAccount };

export const DEFAULT_GIFT_CATALOG: GiftItem[] = [
  { id: 'gift-star', name: 'نجمة رياض', costGold: 400, heatGain: 800, icon: '🌟', category: 'هدية', active: true },
  { id: 'gift-perfume', name: 'عطر العود', costGold: 300, heatGain: 600, icon: '🏺', category: 'هدية', active: true },
  { id: 'gift-hi', name: 'سلام', costGold: 300, heatGain: 500, icon: '💬', category: 'هدية', active: true },
  { id: 'gift-rose', name: 'وردة حمراء', costGold: 1_000, heatGain: 1_800, icon: '🌹', category: 'هدية', active: true },
  { id: 'gift-dombra', name: 'دومبرا', costGold: 20_000, heatGain: 35_000, icon: '🪕', category: 'النشاط', active: true },
  { id: 'gift-rocket', name: 'صاروخ رياض', costGold: 5_000, heatGain: 9_000, icon: '🚀', category: 'النشاط', badge: 'magic', active: true },
  { id: 'gift-event-trophy', name: 'كأس النشاط', costGold: 75_000, heatGain: 120_000, icon: '🏆', category: 'النشاط', active: true },
  { id: 'gift-ourlove', name: 'حبنا', costGold: 499_999, heatGain: 850_000, icon: '💞', category: 'العشاق', badge: '3D', active: true },
  { id: 'gift-bouquet', name: 'باقة ورد', costGold: 600, heatGain: 1_100, icon: '💐', category: 'العشاق', active: true },
  { id: 'gift-love-ring', name: 'خاتم العشاق', costGold: 150_000, heatGain: 240_000, icon: '💍', category: 'العشاق', badge: '3D', active: true },
  { id: 'gift-dollar', name: 'مطر العملات', costGold: 9_999, heatGain: 18_000, icon: '🪙', category: 'مكافأة', badge: 'magic', active: true },
  { id: 'gift-treasure', name: 'صندوق الكنز', costGold: 250_000, heatGain: 400_000, icon: '🧰', category: 'مكافأة', badge: '3D', active: true },
  { id: 'gift-crown', name: 'تاج الملوك', costGold: 250_000, heatGain: 350_000, icon: '👑', category: 'SVIP', badge: '3D', active: true },
  { id: 'gift-diamond', name: 'ماسة ملكية', costGold: 1_000_000, heatGain: 1_500_000, icon: '💎', category: 'SVIP', badge: '3D', active: true },
  { id: 'gift-car', name: 'سيارة رياضية', costGold: 5_000_000, heatGain: 7_500_000, icon: '🏎️', category: 'SVIP', badge: '3D', active: true },
  { id: 'gift-dragon', name: 'التنين الملكي', costGold: 100_000_000, heatGain: 180_000_000, icon: '🐉', isGrand: true, category: 'SVIP', badge: '3D', active: true },
  { id: 'gift-saudi', name: 'نخلة السعودية', costGold: 50_000, heatGain: 80_000, icon: '🌴', category: 'بلد', active: true },
  { id: 'gift-uae', name: 'برج الإمارات', costGold: 50_000, heatGain: 80_000, icon: '🏙️', category: 'بلد', active: true },
  { id: 'gift-kuwait', name: 'أبراج الكويت', costGold: 50_000, heatGain: 80_000, icon: '🗼', category: 'بلد', active: true },
  { id: 'gift-qatar', name: 'لؤلؤة قطر', costGold: 50_000, heatGain: 80_000, icon: '🦪', category: 'بلد', active: true },
  { id: 'gift-oman', name: 'خنجر عُمان', costGold: 50_000, heatGain: 80_000, icon: '🗡️', category: 'بلد', active: true },
  { id: 'gift-bahrain', name: 'درة البحرين', costGold: 50_000, heatGain: 80_000, icon: '🐚', category: 'بلد', active: true },
  { id: 'gift-yemen', name: 'بن اليمن', costGold: 50_000, heatGain: 80_000, icon: '☕', category: 'بلد', active: true },
];

const LEGACY_WHEEL_SYMBOL_IDS: Record<string, string> = {
  cabbage: 'pepper',
  lobster: 'shrimp',
  meat: 'goat',
};

export function ensureOverhaulState(state: OverhaulState): void {
  if (!Array.isArray(state.coinLedger)) state.coinLedger = [];
  if (!Array.isArray(state.coinBets)) state.coinBets = [];
  if (!Array.isArray(state.coinRounds)) state.coinRounds = [];
  if (!Array.isArray(state.coinAutoBets)) state.coinAutoBets = [];
  if (!Array.isArray(state.coinProgressClaims)) state.coinProgressClaims = [];
  if (!state.coinPrizePool || typeof state.coinPrizePool !== 'object') {
    state.coinPrizePool = { balance: 0, totalContributed: 0, totalPaid: 0 };
  }
  state.coinPrizePool.balance = Math.max(0, Math.floor(Number(state.coinPrizePool.balance) || 0));
  state.coinPrizePool.totalContributed = Math.max(0, Math.floor(Number(state.coinPrizePool.totalContributed) || 0));
  state.coinPrizePool.totalPaid = Math.max(0, Math.floor(Number(state.coinPrizePool.totalPaid) || 0));
  if (!state.coinGameSettings) state.coinGameSettings = { ...DEFAULT_COIN_SETTINGS };
  if (!Array.isArray(state.appliedMigrations)) state.appliedMigrations = [];
  if (!state.appliedMigrations.includes('coin-two-games-v1')) {
    // Wheel symbols were renamed to the owner's layout (pepper/shrimp/
    // goat); remap unsettled bets and history so nothing is lost, and
    // lower the old default minimum so the wheel's 100 chip works.
    for (const bet of state.coinBets) {
      if (bet.game === 'wheel' && LEGACY_WHEEL_SYMBOL_IDS[bet.symbolId]) {
        bet.symbolId = LEGACY_WHEEL_SYMBOL_IDS[bet.symbolId];
      }
    }
    for (const round of state.coinRounds) {
      if (round.game === 'wheel' && LEGACY_WHEEL_SYMBOL_IDS[round.resultSymbolId]) {
        round.resultSymbolId = LEGACY_WHEEL_SYMBOL_IDS[round.resultSymbolId];
      }
    }
    if (state.coinGameSettings.minBet === 10_000) state.coinGameSettings.minBet = 100;
    state.appliedMigrations.push('coin-two-games-v1');
  }
  if (!state.appliedMigrations.includes('coin-wheel-design-v2')) {
    // Exact-design wheel (2026-12-18): cabbage x5 / shrimp x10 /
    // meat x10 replace pepper x5 / shrimp(جمبري) x10 / goat x15.
    // Settled bets and round history remap for display only (their
    // payouts are already recorded; no money moves). UNSETTLED bets
    // keep pepper/goat and settle under the legacy catalog they were
    // placed with (see settleRound) so a live goat x15 stake is
    // never cut to meat x10. Auto-bet patterns remap pepper->cabbage
    // (same x5); a pattern containing goat is remapped to meat but
    // switched OFF with a reason, so nobody auto-bets at x10 while
    // expecting x15.
    for (const bet of state.coinBets) {
      if (bet.game === 'wheel' && bet.settled && WHEEL_SYMBOL_MIGRATION[bet.symbolId]) {
        bet.symbolId = WHEEL_SYMBOL_MIGRATION[bet.symbolId];
      }
    }
    for (const round of state.coinRounds) {
      if (round.game === 'wheel' && WHEEL_SYMBOL_MIGRATION[round.resultSymbolId]) {
        round.resultSymbolId = WHEEL_SYMBOL_MIGRATION[round.resultSymbolId];
      }
    }
    for (const auto of state.coinAutoBets) {
      if (auto.game !== 'wheel') continue;
      const hadGoat = auto.pattern.some((x) => x.symbolId === 'goat');
      auto.pattern = auto.pattern.map((x) => ({
        ...x,
        symbolId: WHEEL_SYMBOL_MIGRATION[x.symbolId] || x.symbolId,
      }));
      if (hadGoat && auto.enabled) {
        auto.enabled = false;
        auto.stoppedReason =
          'تغيّرت رموز العجلة: ماعز ×15 أصبح لحم ×10 — راجع رهانك ثم فعّل الرهان التلقائي من جديد';
        auto.updatedAt = Date.now();
      }
    }
    state.appliedMigrations.push('coin-wheel-design-v2');
  }
  if (!Array.isArray(state.giftCatalog) || state.giftCatalog.length === 0) {
    state.giftCatalog = DEFAULT_GIFT_CATALOG.map((g) => ({ ...g }));
  }
  if (!Array.isArray(state.giftLog)) state.giftLog = [];
  if (!Array.isArray(state.adminAuditLog)) state.adminAuditLog = [];
}

let deps: OverhaulDeps;

function settings(): CoinGameSettings {
  const state = deps.getState();
  ensureOverhaulState(state);
  return state.coinGameSettings!;
}

function roundTiming(game: CoinGameKind, now = Date.now()) {
  return coinRoundTiming(game, settings(), now);
}

function settleRound(game: CoinGameKind, roundId: number): CoinRoundRecord | null {
  const state = deps.getState();
  ensureOverhaulState(state);
  if (state.coinRounds!.some((r) => r.game === game && r.roundId === roundId)) return null;
  const bets = state.coinBets!.filter((b) => b.game === game && b.roundId === roundId && !b.settled);
  // A wheel round bet on before the exact-design catalog shipped
  // still holds pepper/goat stakes: settle it under the legacy
  // probabilities/multipliers those stakes were placed with.
  const legacyWheel =
    game === 'wheel' && bets.some((b) => LEGACY_WHEEL_IDS.includes(b.symbolId));
  const resultSymbolId = pickCoinResult(game, settings(), legacyWheel);
  const symbols = symbolsFor(game, settings(), legacyWheel);
  const mult = symbols.find((s) => s.id === resultSymbolId)?.multiplier || 0;
  const winnersMap = new Map<string, { userId: string; userName: string; avatar: string; payout: number; staked: number }>();
  let totalStaked = 0;
  let totalPaid = 0;
  for (const bet of bets) {
    bet.settled = true;
    totalStaked += bet.amount;
    bet.payout = bet.symbolId === resultSymbolId ? bet.amount * mult : 0;
    if (bet.payout > 0) {
      totalPaid += bet.payout;
      deps.adjustGold(bet.userId, bet.payout, `coin-game-win:${game}`, `${game}:${roundId}`);
      const user = state.users.find((u) => u.id === bet.userId);
      const entry = winnersMap.get(bet.userId) || {
        userId: bet.userId,
        userName: bet.userName,
        avatar: user?.avatar || '',
        payout: 0,
        staked: 0,
      };
      entry.payout += bet.payout;
      entry.staked += bet.amount;
      winnersMap.set(bet.userId, entry);
    }
  }
  if (legacyWheel) {
    for (const bet of bets) {
      if (WHEEL_SYMBOL_MIGRATION[bet.symbolId]) {
        bet.symbolId = WHEEL_SYMBOL_MIGRATION[bet.symbolId];
      }
    }
  }
  // Jackpot: landing the x45 symbol pays the whole real prize pool
  // (funded by 1% of actual stakes) to that symbol's winners,
  // proportionally to their winning stake. No pool, no jackpot.
  let jackpotPaid = 0;
  if (mult === COIN_JACKPOT_TRIGGER_MULTIPLIER && state.coinPrizePool!.balance > 0) {
    const winningBets = bets.filter((b) => b.symbolId === resultSymbolId);
    const winningStake = winningBets.reduce((sum, b) => sum + b.amount, 0);
    if (winningStake > 0) {
      const pool = state.coinPrizePool!.balance;
      const shares = new Map<string, number>();
      let distributed = 0;
      for (const bet of winningBets) {
        const share = Math.floor((pool * bet.amount) / winningStake);
        shares.set(bet.userId, (shares.get(bet.userId) || 0) + share);
        distributed += share;
      }
      // Remainder from flooring goes to the largest winner so the
      // pool empties exactly and accounting stays conserved.
      const remainder = pool - distributed;
      if (remainder > 0 && shares.size > 0) {
        const top = [...shares.entries()].sort((a, b) => b[1] - a[1])[0][0];
        shares.set(top, (shares.get(top) || 0) + remainder);
      }
      for (const [userId, share] of shares) {
        if (share <= 0) continue;
        if (deps.adjustGold(userId, share, `coin-jackpot:${game}`, `${game}:${roundId}`) !== null) {
          jackpotPaid += share;
          const entry = winnersMap.get(userId);
          if (entry) entry.payout += share;
        }
      }
      state.coinPrizePool!.balance -= jackpotPaid;
      state.coinPrizePool!.totalPaid += jackpotPaid;
      totalPaid += jackpotPaid;
    }
  }
  const record: CoinRoundRecord = {
    game,
    roundId,
    dayKey: dayKeyRiyadh(Date.now()),
    // Legacy rounds record the design symbol for display; payouts
    // above already used the legacy multiplier.
    resultSymbolId: legacyWheel
      ? WHEEL_SYMBOL_MIGRATION[resultSymbolId] || resultSymbolId
      : resultSymbolId,
    settledAt: Date.now(),
    totalStaked,
    totalPaid,
    jackpotPaid,
    winners: [...winnersMap.values()].sort((a, b) => b.payout - a.payout).slice(0, 10),
  };
  state.coinRounds = [record, ...state.coinRounds!].slice(0, 400);
  // Prune settled bets older than a day; keep pending ones for restart safety.
  const cutoff = Date.now() - 24 * 3600 * 1000;
  state.coinBets = state.coinBets!.filter((b) => !b.settled || b.createdAt > cutoff).slice(-2000);
  deps.broadcastAll({ type: 'coin:round-result', record });
  deps.onStateChanged();
  return record;
}

function settleDueRounds() {
  const now = Date.now();
  const state = deps.getState();
  ensureOverhaulState(state);
  for (const game of ['fruit', 'wheel'] as CoinGameKind[]) {
    const current = roundTiming(game, now).roundId;
    const due = new Set<number>();
    for (const bet of state.coinBets!) {
      if (bet.game === game && !bet.settled && bet.roundId < current) due.add(bet.roundId);
    }
    // Also record empty rounds for the just-finished round so history/results
    // strips stay continuous for everyone.
    due.add(current - 1);
    for (const roundId of [...due].sort((a, b) => a - b)) settleRound(game, roundId);
  }
}

function aggregatePattern(bets: CoinBetRecord[]): Array<{ symbolId: string; amount: number }> {
  const map = new Map<string, number>();
  for (const b of bets) map.set(b.symbolId, (map.get(b.symbolId) || 0) + b.amount);
  return [...map.entries()].map(([symbolId, amount]) => ({ symbolId, amount }));
}

/** My most recent round's bets in this game (for يكرر / auto-bet). */
function lastPatternFor(game: CoinGameKind, userId: string, beforeRoundId?: number) {
  const state = deps.getState();
  ensureOverhaulState(state);
  const mine = state.coinBets!.filter(
    (b) => b.game === game && b.userId === userId &&
      (beforeRoundId === undefined || b.roundId < beforeRoundId)
  );
  if (mine.length === 0) return { roundId: null as number | null, pattern: [] as Array<{ symbolId: string; amount: number }>, total: 0 };
  const roundId = Math.max(...mine.map((b) => b.roundId));
  const pattern = aggregatePattern(mine.filter((b) => b.roundId === roundId));
  return { roundId, pattern, total: pattern.reduce((s, x) => s + x.amount, 0) };
}

function stakedTodayFor(userId: string): number {
  const state = deps.getState();
  ensureOverhaulState(state);
  const today = dayKeyRiyadh(Date.now());
  return state.coinBets!
    .filter((b) => b.userId === userId && dayKeyRiyadh(b.createdAt) === today)
    .reduce((sum, b) => sum + b.amount, 0);
}

type PlaceResult =
  | { ok: true; balance: number; bets: CoinBetRecord[]; total: number }
  | { ok: false; status: number; error: string; code?: string };

/**
 * Atomic multi-symbol bet placement shared by single bets, يكرر
 * (repeat) and auto-bet: every validation runs before any gold moves,
 * then one ledger debit covers the whole pattern.
 */
function placeCoinBets(
  game: CoinGameKind,
  me: UserAccount,
  pattern: Array<{ symbolId: string; amount: number }>,
  reasonSuffix: string,
  perSymbolCap?: number
): PlaceResult {
  const s = settings();
  if (!s.enabled) return { ok: false, status: 403, error: 'ألعاب العملات متوقفة مؤقتاً من الإدارة', code: 'COIN_GAMES_DISABLED' };
  if (me.isBanned) return { ok: false, status: 403, error: 'حسابك موقوف' };
  const symbols = symbolsFor(game, s);
  const clean = pattern
    .map((x) => ({ symbolId: String(x.symbolId || ''), amount: Math.floor(Number(x.amount) || 0) }))
    .filter((x) => x.amount > 0);
  if (clean.length === 0 || clean.some((x) => !symbols.some((y) => y.id === x.symbolId))) {
    return { ok: false, status: 400, error: 'رمز غير صالح' };
  }
  if (clean.some((x) => x.amount < s.minBet || x.amount > (perSymbolCap ?? s.maxBet * 8))) {
    return { ok: false, status: 400, error: `مبلغ الرهان بين ${s.minBet.toLocaleString('en-US')} و ${s.maxBet.toLocaleString('en-US')} عملة` };
  }
  const timing = roundTiming(game);
  if (timing.phase !== 'betting') {
    return { ok: false, status: 409, error: 'أُغلق الرهان لهذه الجولة، انتظر الجولة التالية', code: 'BETTING_CLOSED' };
  }
  const state = deps.getState();
  ensureOverhaulState(state);
  const total = clean.reduce((sum, x) => sum + x.amount, 0);
  const myRoundTotal = state.coinBets!
    .filter((b) => b.game === game && b.roundId === timing.roundId && b.userId === me.id)
    .reduce((sum, b) => sum + b.amount, 0);
  if (myRoundTotal + total > s.maxBet * 8) {
    return { ok: false, status: 400, error: 'تجاوزت حد الرهان لهذه الجولة' };
  }
  const dailyCap = s.dailyStakeCap && s.dailyStakeCap > 0 ? s.dailyStakeCap : DEFAULT_COIN_SETTINGS.dailyStakeCap!;
  if (stakedTodayFor(me.id) + total > dailyCap) {
    return { ok: false, status: 400, error: 'وصلت حد اللعب المسؤول اليومي لألعاب العملات — عد غداً', code: 'DAILY_STAKE_CAP' };
  }
  const balance = deps.adjustGold(me.id, -total, `coin-game-bet:${game}${reasonSuffix}`, `${game}:${timing.roundId}`);
  if (balance === null) {
    return { ok: false, status: 400, error: 'رصيد العملات غير كافٍ', code: 'INSUFFICIENT_GOLD' };
  }
  const now = Date.now();
  const bets: CoinBetRecord[] = clean.map((x) => ({
    id: `bet-${now}-${crypto.randomInt(1e6)}-${x.symbolId}`,
    game,
    roundId: timing.roundId,
    userId: me.id,
    userName: me.name,
    symbolId: x.symbolId,
    amount: x.amount,
    createdAt: now,
  }));
  state.coinBets!.push(...bets);
  // 1% of every real stake funds the jackpot/progress prize pool.
  const contribution = Math.floor((total * COIN_POOL_CONTRIBUTION_PERCENT) / 100);
  if (contribution > 0) {
    state.coinPrizePool!.balance += contribution;
    state.coinPrizePool!.totalContributed += contribution;
  }
  deps.onCoinBet?.(me.id);
  deps.onStateChanged();
  return { ok: true, balance, bets, total };
}

/** Run due auto-bets for the current betting window; stop on any
 *  insufficiency / cap / disabled games, with the reason recorded. */
function processAutoBets() {
  const state = deps.getState();
  ensureOverhaulState(state);
  let changed = false;
  for (const auto of state.coinAutoBets!) {
    if (!auto.enabled) continue;
    const timing = roundTiming(auto.game);
    if (timing.phase !== 'betting' || timing.roundId <= auto.lastRoundId) continue;
    const me = state.users.find((u) => u.id === auto.userId);
    if (!me) {
      auto.enabled = false;
      auto.stoppedReason = 'الحساب غير موجود';
      changed = true;
      continue;
    }
    const result = placeCoinBets(auto.game, me, auto.pattern, ':auto');
    auto.lastRoundId = timing.roundId;
    auto.updatedAt = Date.now();
    changed = true;
    if (!result.ok) {
      auto.enabled = false;
      auto.stoppedReason = result.error;
    }
  }
  if (changed) deps.onStateChanged();
}

function publicGameView(game: CoinGameKind, userId: string) {
  const state = deps.getState();
  ensureOverhaulState(state);
  const s = settings();
  const timing = roundTiming(game);
  const today = dayKeyRiyadh(Date.now());
  const myBets = state.coinBets!.filter((b) => b.game === game && b.userId === userId);
  const history = state.coinRounds!.filter((r) => r.game === game).slice(0, 30);
  const todayRounds = state.coinRounds!.filter((r) => r.game === game && r.dayKey === today);
  const rankingMap = new Map<string, { userId: string; userName: string; avatar: string; payout: number }>();
  for (const round of todayRounds) {
    for (const w of round.winners) {
      const entry = rankingMap.get(w.userId) || { userId: w.userId, userName: w.userName, avatar: w.avatar, payout: 0 };
      entry.payout += w.payout;
      rankingMap.set(w.userId, entry);
    }
  }
  const myTodayWin = todayRounds.reduce(
    (sum, r) => sum + r.winners.filter((w) => w.userId === userId).reduce((a, w) => a + w.payout, 0),
    0
  );
  const me = state.users.find((u) => u.id === userId);
  const roundStakes: Record<string, number> = {};
  for (const b of state.coinBets!) {
    if (b.game === game && b.roundId === timing.roundId) {
      // Unsettled legacy wheel stakes display on their design circle
      // (pepper->cabbage, goat->meat) for the one grandfathered round.
      const displayId =
        game === 'wheel' ? WHEEL_SYMBOL_MIGRATION[b.symbolId] || b.symbolId : b.symbolId;
      roundStakes[displayId] = (roundStakes[displayId] || 0) + b.amount;
    }
  }
  const previous = lastPatternFor(game, userId, timing.roundId);
  const auto = state.coinAutoBets!.find((a) => a.userId === userId && a.game === game);
  const rewardsEnabled = freeRewardsEnabled(state);
  const stakedToday = stakedTodayFor(userId);
  const pool = state.coinPrizePool!.balance;
  const roundMs = Math.max(10, s.roundSeconds) * 1000;
  return {
    game,
    settings: s,
    chips: COIN_CHIPS[game],
    symbols: symbolsFor(game, s),
    houseSymbol: { ...HOUSE_SYMBOL, probability: Number((s.houseEdgePercent / 100).toFixed(6)) },
    rtpPercent: coinRtpPercent(game, s),
    timing,
    serverNow: Date.now(),
    balance: me?.gold ?? 0,
    myRoundBets: myBets
      .filter((b) => b.roundId === timing.roundId)
      .map((b) =>
        game === 'wheel' && WHEEL_SYMBOL_MIGRATION[b.symbolId]
          ? { ...b, symbolId: WHEEL_SYMBOL_MIGRATION[b.symbolId] }
          : b
      ),
    myHistory: myBets.filter((b) => b.settled).slice(-30).reverse(),
    myTodayWin,
    myTodayStaked: stakedToday,
    roundStakes,
    previousBets: previous.pattern,
    previousTotal: previous.total,
    autoBet: auto
      ? {
          enabled: auto.enabled,
          total: auto.pattern.reduce((sum, x) => sum + x.amount, 0),
          stoppedReason: auto.stoppedReason || null,
        }
      : { enabled: false, total: 0, stoppedReason: null },
    // Jackpot is the real pool balance; the client hides it at zero.
    jackpot: {
      pool,
      contributionPercent: COIN_POOL_CONTRIBUTION_PERCENT,
      triggerMultiplier: COIN_JACKPOT_TRIGGER_MULTIPLIER,
    },
    progress: {
      stakedToday,
      rewardsEnabled,
      pool,
      boxes: COIN_PROGRESS_BOXES.map((box) => {
        const claimed = state.coinProgressClaims!.some(
          (c) => c.userId === userId && c.dayKey === today && c.threshold === box.threshold
        );
        const unlocked = stakedToday >= box.threshold;
        return {
          threshold: box.threshold,
          reward: box.reward,
          unlocked,
          claimed,
          claimable: rewardsEnabled && unlocked && !claimed && pool >= box.reward,
        };
      }),
    },
    recentResults: history.map((r) => ({ roundId: r.roundId, resultSymbolId: r.resultSymbolId, settledAt: r.settledAt })),
    lastRound: history[0] || null,
    dailyRanking: [...rankingMap.values()].sort((a, b) => b.payout - a.payout).slice(0, 10),
    roundsToday: todayRounds.length,
    roundOfDay: Math.floor(riyadhDayElapsedMs(Date.now()) / roundMs) + 1,
  };
}

function audit(actorId: string, action: string, detail: string) {
  const state = deps.getState();
  ensureOverhaulState(state);
  state.adminAuditLog = [
    { id: `audit-${Date.now()}-${crypto.randomInt(1e6)}`, actorId, action, detail, createdAt: Date.now() },
    ...state.adminAuditLog!,
  ].slice(0, 500);
}

export function registerOverhaul(app: Express, injected: OverhaulDeps): void {
  deps = injected;
  ensureOverhaulState(deps.getState());
  const timer = setInterval(() => {
    settleDueRounds();
    processAutoBets();
  }, 1000);
  timer.unref?.();

  // ── Coin games: fruit + wheel only ─────────────────────────────────────
  const parseGame = (req: AuthedRequest, res: Response): CoinGameKind | null => {
    const game = req.params.game as CoinGameKind;
    if (game !== 'fruit' && game !== 'wheel') {
      res.status(404).json({ error: 'لعبة غير معروفة' });
      return null;
    }
    return game;
  };

  app.get('/api/coin-games/:game', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const game = parseGame(req, res);
    if (!game) return;
    settleDueRounds();
    processAutoBets();
    res.json({ ok: true, view: publicGameView(game, req.authUser!.id) });
  });

  app.post('/api/coin-games/:game/bet', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const game = parseGame(req, res);
    if (!game) return;
    // Batched taps: client aggregates rapid taps per symbol into one
    // request (weak-network / hang fix). Same reachable limits as
    // repeated single taps: round total cap inside placeCoinBets.
    const rawBets = Array.isArray(req.body?.bets) ? req.body.bets.slice(0, 64) : null;
    const pattern = rawBets
      ? rawBets.map((b: any) => ({ symbolId: String(b?.symbolId || ''), amount: Math.floor(Number(b?.amount) || 0) }))
      : [{ symbolId: String(req.body?.symbolId || ''), amount: Math.floor(Number(req.body?.amount) || 0) }];
    const result = placeCoinBets(game, req.authUser!, pattern, '', rawBets ? settings().maxBet * 8 : settings().maxBet);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ ok: true, bet: result.bets[0], bets: result.bets, total: result.total, balance: result.balance, view: publicGameView(game, req.authUser!.id) });
  });

  // يكرر: repeat the previous round's bets atomically in this round.
  app.post('/api/coin-games/:game/repeat', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const game = parseGame(req, res);
    if (!game) return;
    const timing = roundTiming(game);
    const previous = lastPatternFor(game, req.authUser!.id, timing.roundId);
    if (previous.pattern.length === 0) {
      res.status(400).json({ error: 'لا توجد رهانات سابقة لتكرارها', code: 'NO_PREVIOUS_BETS' });
      return;
    }
    if (game === 'wheel' && previous.pattern.some((x) => x.symbolId === 'goat')) {
      res.status(400).json({
        error: 'تغيّرت رموز العجلة: ماعز ×15 أصبح لحم ×10 — راهن يدوياً على الرمز الجديد ثم كرر',
        code: 'WHEEL_SYMBOLS_CHANGED',
      });
      return;
    }
    const repeatPattern =
      game === 'wheel'
        ? previous.pattern.map((x) => ({
            ...x,
            symbolId: WHEEL_SYMBOL_MIGRATION[x.symbolId] || x.symbolId,
          }))
        : previous.pattern;
    const result = placeCoinBets(game, req.authUser!, repeatPattern, ':repeat');
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ ok: true, bets: result.bets, total: result.total, balance: result.balance, view: publicGameView(game, req.authUser!.id) });
  });

  // الرهان التلقائي: server-side switch repeating the captured pattern
  // every round; stops by itself on insufficient balance / daily cap.
  app.post('/api/coin-games/:game/auto', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const game = parseGame(req, res);
    if (!game) return;
    const state = deps.getState();
    ensureOverhaulState(state);
    const me = req.authUser!;
    const enabled = req.body?.enabled === true;
    let auto = state.coinAutoBets!.find((a) => a.userId === me.id && a.game === game);
    if (!enabled) {
      if (auto) {
        auto.enabled = false;
        auto.stoppedReason = undefined;
        auto.updatedAt = Date.now();
      }
      deps.onStateChanged();
      res.json({ ok: true, view: publicGameView(game, me.id) });
      return;
    }
    if (!settings().enabled) {
      res.status(403).json({ error: 'ألعاب العملات متوقفة مؤقتاً من الإدارة', code: 'COIN_GAMES_DISABLED' });
      return;
    }
    const latest = lastPatternFor(game, me.id);
    if (game === 'wheel' && latest.pattern.some((x) => x.symbolId === 'goat')) {
      res.status(400).json({
        error: 'تغيّرت رموز العجلة: ماعز ×15 أصبح لحم ×10 — راهن يدوياً على الرمز الجديد ثم فعّل التلقائي',
        code: 'WHEEL_SYMBOLS_CHANGED',
      });
      return;
    }
    if (game === 'wheel') {
      latest.pattern = latest.pattern.map((x) => ({
        ...x,
        symbolId: WHEEL_SYMBOL_MIGRATION[x.symbolId] || x.symbolId,
      }));
    }
    if (latest.pattern.length === 0) {
      res.status(400).json({ error: 'راهن أولاً ثم فعّل الرهان التلقائي لتكرار رهانك', code: 'NO_PREVIOUS_BETS' });
      return;
    }
    const timing = roundTiming(game);
    if (!auto) {
      auto = {
        userId: me.id, game, pattern: latest.pattern, enabled: true,
        lastRoundId: timing.roundId, updatedAt: Date.now(),
      };
      state.coinAutoBets!.push(auto);
    } else {
      auto.pattern = latest.pattern;
      auto.enabled = true;
      auto.stoppedReason = undefined;
      auto.lastRoundId = timing.roundId;
      auto.updatedAt = Date.now();
    }
    deps.onStateChanged();
    res.json({ ok: true, view: publicGameView(game, me.id) });
  });

  // Progress-box claim: real stakes today + declared reward + real
  // pool + owner free-rewards gate. Any missing piece is an honest 4xx.
  app.post('/api/coin-games/:game/progress/claim', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const game = parseGame(req, res);
    if (!game) return;
    const state = deps.getState();
    ensureOverhaulState(state);
    const me = req.authUser!;
    const threshold = Math.floor(Number(req.body?.threshold) || 0);
    const box = COIN_PROGRESS_BOXES.find((b) => b.threshold === threshold);
    if (!box) {
      res.status(400).json({ error: 'صندوق تقدم غير صالح' });
      return;
    }
    if (!freeRewardsEnabled(state)) {
      res.status(403).json({
        error: 'مكافآت صناديق التقدم متوقفة حالياً — الاقتصاد بشحن مدفوع ولا وعد بمكافأة مجانية',
        code: 'FREE_REWARDS_OFF',
      });
      return;
    }
    const today = dayKeyRiyadh(Date.now());
    if (stakedTodayFor(me.id) < box.threshold) {
      res.status(400).json({ error: 'لم تصل رهاناتك الحقيقية اليوم إلى هذا الصندوق بعد', code: 'PROGRESS_LOCKED' });
      return;
    }
    if (state.coinProgressClaims!.some((c) => c.userId === me.id && c.dayKey === today && c.threshold === box.threshold)) {
      res.status(409).json({ error: 'استلمت مكافأة هذا الصندوق اليوم بالفعل', code: 'PROGRESS_CLAIMED' });
      return;
    }
    if (state.coinPrizePool!.balance < box.reward) {
      res.status(409).json({ error: 'مجمع الجوائز الحقيقي لا يكفي بعد — تُموَّل المكافأة من رهانات فعلية', code: 'POOL_INSUFFICIENT' });
      return;
    }
    const balance = deps.adjustGold(me.id, box.reward, 'coin-progress-box', `${today}:${box.threshold}`);
    if (balance === null) {
      res.status(400).json({ error: 'تعذر صرف المكافأة' });
      return;
    }
    state.coinPrizePool!.balance -= box.reward;
    state.coinPrizePool!.totalPaid += box.reward;
    state.coinProgressClaims = [
      { userId: me.id, dayKey: today, threshold: box.threshold, reward: box.reward, createdAt: Date.now() },
      ...state.coinProgressClaims!,
    ].slice(0, 2000);
    deps.onStateChanged();
    res.json({ ok: true, reward: box.reward, balance, view: publicGameView(game, me.id) });
  });

  // ── Gift panel ──────────────────────────────────────────────────────────
  app.get('/api/gifts/catalog', deps.requireAuth, (_req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureOverhaulState(state);
    res.json({ ok: true, catalog: state.giftCatalog!.filter((g) => g.active !== false) });
  });

  // Same per-sender cap as the legacy gift path in server.ts.
  const giftRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 30,
    keyFn: (req) => String((req as AuthedRequest).authUser?.id || 'anon'),
    message: 'أرسلت هدايا كثيرة بسرعة، انتظر قليلاً ثم تابع الإهداء',
  });
  app.post('/api/rooms/:id/gift-send', deps.requireAuth, giftRateLimiter, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureOverhaulState(state);
    const room = state.rooms.find((r) => r.id === req.params.id);
    const me = req.authUser!;
    const giftId = String(req.body?.giftId || '');
    const gift = state.giftCatalog!.find((g) => g.id === giftId && g.active !== false);
    const quantity = Math.min(100, Math.max(1, Math.floor(Number(req.body?.quantity) || 1)));
    const clientMessageId = String(req.body?.clientMessageId || '').trim().slice(0, 80);
    if (!room || !gift) {
      res.status(400).json({ error: 'غرفة أو هدية غير صالحة' });
      return;
    }
    if (clientMessageId && state.giftLog!.some((g) => g.id === clientMessageId)) {
      res.json({ ok: true, duplicate: true });
      return;
    }
    ensureSvip(me);
    if ((gift.category || '') === 'SVIP' && !hasPrivilege(me, 'gift')) {
      res.status(403).json({ error: 'الهدايا الحصرية تتطلب SVIP2 فأعلى' });
      return;
    }
    const access = deps.checkRoomAccess(room, me);
    if (!access.ok) {
      res.status(access.status || 403).json({ error: access.error, code: access.code });
      return;
    }
    const mode = req.body?.recipientId === 'all-mic' ? 'all-mic' : 'single';
    let recipients: UserAccount[] = [];
    if (mode === 'all-mic') {
      // Self-gifting is allowed in Marah, including all-on-mic: the
      // sender is a recipient too when seated (slice 5 promise; slice 9
      // load test found the sender was silently excluded).
      const seatedIds = [...new Set(room.seats.map((s) => s.userId).filter(Boolean) as string[])];
      recipients = seatedIds
        .map((id) => state.users.find((u) => u.id === id))
        .filter(Boolean) as UserAccount[];
      if (recipients.length === 0) {
        res.status(400).json({ error: 'لا يوجد أحد على المايك' });
        return;
      }
    } else {
      const recipientId = String(req.body?.recipientId || room.ownerId);
      const target = state.users.find((u) => u.id === recipientId);
      if (!target) {
        res.status(404).json({ error: 'المستلم غير موجود' });
        return;
      }
      // Recipient must be present in this room: seated, the room
      // owner, or the sender themself (self-gifting is allowed).
      if (
        target.id !== me.id &&
        target.id !== room.ownerId &&
        !room.seats.some((s) => s.userId === target.id)
      ) {
        res.status(403).json({ error: 'المستلم غير حاضر في هذه الغرفة', code: 'RECIPIENT_NOT_IN_ROOM' });
        return;
      }
      // Self-gifting is allowed in Marah.
      recipients = [target];
    }
    // User-to-user block list is enforced server-side (slice 5).
    recipients = recipients.filter(
      (t) =>
        t.id === me.id ||
        (!me.settings?.blockedUserIds?.includes(t.id) &&
          !t.settings?.blockedUserIds?.includes(me.id))
    );
    if (recipients.length === 0) {
      res.status(403).json({ error: 'لا يمكن إهداء هذا المستخدم بسبب الحظر' });
      return;
    }
    const totalCost = gift.costGold * quantity * recipients.length;
    const balance = deps.adjustGold(me.id, -totalCost, `gift:${gift.id}`, room.id);
    if (balance === null) {
      res.status(400).json({ error: 'رصيد الذهب غير كافٍ', code: 'INSUFFICIENT_GOLD' });
      return;
    }
    me.giftedGold = (me.giftedGold || 0) + totalCost;
    const perRecipientCost = gift.costGold * quantity;
    const diamondBonus = Math.floor(perRecipientCost / 20_000);
    const charismaGain = Math.max(1, Math.round(perRecipientCost / 10_000));
    for (const target of recipients) {
      target.diamonds = Number((target.diamonds + diamondBonus).toFixed(2));
      target.charisma = (target.charisma || 0) + charismaGain;
      state.hosts.forEach((h) => {
        if (h.userId === target.id || h.roomId === room.id) {
          h.giftsReceivedGold += perRecipientCost;
          h.diamondsEarned += diamondBonus;
          h.pendingCommissionGold += Math.floor((perRecipientCost * h.commissionRate) / 100);
        }
      });
    }
    const totalHeat = gift.heatGain * quantity * recipients.length;
    room.heat += totalHeat;
    room.wealthBadge = deps.computeWealthBadge(room.heat) || room.wealthBadge;
    state.hostBonusPoolGold += Math.floor(totalCost * 0.12);
    const recipientLabel =
      mode === 'all-mic' ? `كل الجالسين على المايك (${recipients.length})` : recipients[0].name;
    room.messages = [
      ...room.messages.slice(-30),
      {
        id: clientMessageId || `g-${Date.now()}`,
        senderId: me.id,
        senderName: me.name,
        senderLevel: me.level,
        text: `أرسل ${quantity > 1 ? `${quantity}× ` : ''}${gift.icon} ${gift.name} إلى ${recipientLabel} (+${totalHeat.toLocaleString('en-US')} حرارة)`,
        type: 'gift' as const,
        timestamp: 'الآن',
      },
    ];
    const logEntry: GiftLogEntry = {
      id: clientMessageId || `gift-${Date.now()}-${crypto.randomInt(1e6)}`,
      roomId: room.id,
      giftId: gift.id,
      giftName: gift.name,
      senderId: me.id,
      senderName: me.name,
      recipientIds: recipients.map((r) => r.id),
      quantity,
      totalCost,
      createdAt: Date.now(),
    };
    state.giftLog = [logEntry, ...state.giftLog!].slice(0, 1000);
    deps.broadcastToRoom(room.id, {
      type: 'gift:animation',
      roomId: room.id,
      giftId: gift.id,
      giftName: gift.name,
      giftIcon: gift.icon,
      senderName: me.name,
      recipientName: recipientLabel,
      quantity,
      totalCost,
      isGrand: Boolean(gift.isGrand),
    });
    deps.onStateChanged();
    res.json({ ok: true, balance, totalCost, recipients: recipients.map((r) => r.id) });
  });

  // ── Owner admin panel ───────────────────────────────────────────────────
  app.get('/api/admin/overview', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureOverhaulState(state);
    ensureModerationState(state);
    settleDueRounds();
    const q = String(req.query.q || '');
    const today = dayKeyRiyadh(Date.now());
    const users = state.users
      .filter((u) => matchesSearch(q, [u.name, u.id, u.email || '']))
      .slice(0, 200)
      .map((u) => ({
        id: u.id, name: u.name, avatar: u.avatar, role: u.role, level: u.level, svip: u.svip,
        gold: u.gold, diamonds: u.diamonds, isBanned: Boolean(u.isBanned),
        isVerifiedAgent: Boolean(u.isVerifiedAgent), country: u.country, createdAt: u.createdAt || null,
      }));
    res.json({
      ok: true,
      stats: {
        users: state.users.length,
        bannedUsers: state.users.filter((u) => u.isBanned).length,
        rooms: state.rooms.length,
        liveRooms: state.rooms.filter((r) => r.isLive).length,
        hosts: state.hosts.length,
        pendingReports: (state.reports as Array<{ status?: string }>).filter((r) => r.status === 'pending').length,
        pendingAgencyRequests: (state.agencyRequests as Array<{ status?: string }>).filter((r) => r.status === 'pending').length,
        totalGold: state.users.reduce((s, u) => s + u.gold, 0),
        giftsToday: state.giftLog!.filter((g) => dayKeyRiyadh(g.createdAt) === today).length,
        giftGoldToday: state.giftLog!.filter((g) => dayKeyRiyadh(g.createdAt) === today).reduce((s, g) => s + g.totalCost, 0),
        coinRoundsToday: state.coinRounds!.filter((r) => r.dayKey === today).length,
        coinStakedToday: state.coinRounds!.filter((r) => r.dayKey === today).reduce((s, r) => s + r.totalStaked, 0),
        coinPaidToday: state.coinRounds!.filter((r) => r.dayKey === today).reduce((s, r) => s + r.totalPaid, 0),
        coinPrizePool: state.coinPrizePool!.balance,
        coinAutoBetsActive: state.coinAutoBets!.filter((a) => a.enabled).length,
      },
      users,
      rooms: state.rooms.slice(0, 200).map((r) => ({
        id: r.id, title: r.title, ownerId: r.ownerId, ownerName: r.ownerName,
        heat: r.heat, listeners: r.listeners, totalMics: r.totalMics,
        seated: r.seats.filter((s) => s.userId).length, isLive: Boolean(r.isLive),
        hasPassword: Boolean(r.hasPassword || r.password),
      })),
      hosts: state.hosts.slice(0, 200),
      agencyRequests: state.agencyRequests.slice(0, 100),
      reports: sortReportsForOwner(state.reports).slice(0, 100),
      moderatorLog: (state.moderatorLog || []).slice(0, 100),
      moderationSettings: state.moderationSettings,
      giftCatalog: state.giftCatalog,
      giftLog: state.giftLog!.slice(0, 50),
      coinGameSettings: state.coinGameSettings,
      coinRounds: state.coinRounds!.slice(0, 30),
      ledger: state.coinLedger!.slice(-100).reverse(),
      auditLog: state.adminAuditLog!.slice(0, 50),
    });
  });

  app.post('/api/admin/users/:id/grant', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    const target = state.users.find((u) => u.id === req.params.id);
    const delta = Math.floor(Number(req.body?.deltaGold) || 0);
    if (!target || delta === 0 || Math.abs(delta) > 10_000_000_000) {
      res.status(400).json({ error: 'مستخدم أو مبلغ غير صالح' });
      return;
    }
    const balance = deps.adjustGold(target.id, delta, 'admin-grant', req.authUser!.id);
    if (balance === null) {
      res.status(400).json({ error: 'الخصم يتجاوز رصيد المستخدم' });
      return;
    }
    audit(req.authUser!.id, 'user-grant', `${target.id} ${delta > 0 ? '+' : ''}${delta}`);
    deps.onStateChanged();
    res.json({ ok: true, balance });
  });

  app.post('/api/admin/users/:id/ban', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    const target = state.users.find((u) => u.id === req.params.id);
    if (!target || target.id === deps.ownerId) {
      res.status(400).json({ error: 'لا يمكن حظر المالك أو مستخدم غير موجود' });
      return;
    }
    target.isBanned = req.body?.banned !== undefined ? Boolean(req.body.banned) : !target.isBanned;
    if (target.isBanned) deps.revokeSessions(target.id);
    audit(req.authUser!.id, target.isBanned ? 'user-ban' : 'user-unban', target.id);
    recordModeratorAction(state, {
      actorId: req.authUser!.id, actorName: req.authUser!.name,
      action: target.isBanned ? 'user-ban' : 'user-unban',
      targetId: target.id, targetName: target.name,
    });
    deps.onStateChanged();
    res.json({ ok: true, isBanned: target.isBanned });
  });

  app.delete('/api/admin/rooms/:id', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    const before = state.rooms.length;
    state.rooms = state.rooms.filter((r) => r.id !== req.params.id);
    if (state.rooms.length === before) {
      res.status(404).json({ error: 'الغرفة غير موجودة' });
      return;
    }
    audit(req.authUser!.id, 'room-delete', req.params.id);
    deps.onStateChanged();
    res.json({ ok: true });
  });

  app.post('/api/admin/gifts', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureOverhaulState(state);
    const body = req.body || {};
    const id = String(body.id || `gift-${Date.now()}`).trim().slice(0, 60);
    const name = String(body.name || '').trim().slice(0, 60);
    const costGold = Math.floor(Number(body.costGold) || 0);
    if (!id || !name || costGold <= 0) {
      res.status(400).json({ error: 'اسم وسعر موجب مطلوبان' });
      return;
    }
    const categories = ['هدية', 'النشاط', 'العشاق', 'مكافأة', 'SVIP', 'بلد'];
    const gift: GiftItem = {
      id,
      name,
      costGold,
      heatGain: Math.max(0, Math.floor(Number(body.heatGain) || Math.round(costGold * 1.8))),
      icon: String(body.icon || '🎁').slice(0, 8),
      category: categories.includes(body.category) ? body.category : 'هدية',
      badge: body.badge === '3D' || body.badge === 'magic' ? body.badge : undefined,
      isGrand: Boolean(body.isGrand),
      active: body.active !== false,
    };
    const idx = state.giftCatalog!.findIndex((g) => g.id === id);
    if (idx >= 0) state.giftCatalog![idx] = gift;
    else state.giftCatalog!.push(gift);
    audit(req.authUser!.id, 'gift-upsert', `${id} ${costGold}`);
    deps.onStateChanged();
    res.json({ ok: true, gift });
  });

  app.delete('/api/admin/gifts/:id', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureOverhaulState(state);
    const gift = state.giftCatalog!.find((g) => g.id === req.params.id);
    if (!gift) {
      res.status(404).json({ error: 'الهدية غير موجودة' });
      return;
    }
    gift.active = false;
    audit(req.authUser!.id, 'gift-deactivate', gift.id);
    deps.onStateChanged();
    res.json({ ok: true });
  });

  app.post('/api/admin/coin-games/settings', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureOverhaulState(state);
    const body = req.body || {};
    const next: CoinGameSettings = {
      enabled: body.enabled !== false,
      roundSeconds: Math.min(300, Math.max(15, Math.floor(Number(body.roundSeconds) || DEFAULT_COIN_SETTINGS.roundSeconds))),
      bettingSeconds: Math.min(290, Math.max(10, Math.floor(Number(body.bettingSeconds) || DEFAULT_COIN_SETTINGS.bettingSeconds))),
      minBet: Math.max(1, Math.floor(Number(body.minBet) || DEFAULT_COIN_SETTINGS.minBet)),
      maxBet: Math.max(1, Math.floor(Number(body.maxBet) || DEFAULT_COIN_SETTINGS.maxBet)),
      dailyStakeCap: Math.max(0, Math.floor(Number(body.dailyStakeCap ?? state.coinGameSettings?.dailyStakeCap ?? DEFAULT_COIN_SETTINGS.dailyStakeCap) || 0)),
      houseEdgePercent: Math.min(50, Math.max(0, Number(body.houseEdgePercent ?? DEFAULT_COIN_SETTINGS.houseEdgePercent))),
    };
    if (next.bettingSeconds >= next.roundSeconds) next.bettingSeconds = next.roundSeconds - 5;
    if (next.maxBet < next.minBet) next.maxBet = next.minBet;
    state.coinGameSettings = next;
    audit(req.authUser!.id, 'coin-settings', JSON.stringify(next));
    deps.onStateChanged();
    res.json({ ok: true, settings: next });
  });

  app.post('/api/admin/reports/:id', deps.requireAuth, deps.requireOwner, (req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    const report = (state.reports as Array<{ id: string; status: string }>).find((r) => r.id === req.params.id);
    if (!report) {
      res.status(404).json({ error: 'البلاغ غير موجود' });
      return;
    }
    report.status = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
    audit(req.authUser!.id, 'report-' + report.status, report.id);
    recordModeratorAction(state, {
      actorId: req.authUser!.id, actorName: req.authUser!.name,
      action: 'report-' + report.status,
      detail: report.id,
    });
    deps.onStateChanged();
    res.json({ ok: true });
  });
}
