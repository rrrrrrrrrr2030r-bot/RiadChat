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
  CoinBetRecord,
  CoinGameKind,
  CoinGameSettings,
  CoinLedgerEntry,
  CoinRoundRecord,
  CoinSymbol,
  GiftItem,
  GiftLogEntry,
  ReportRecord,
  UserAccount,
  VoiceRoom,
} from '../src/types.ts';
import { ensureSvip, hasPrivilege } from './svip.ts';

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
  coinGameSettings?: CoinGameSettings;
  giftCatalog?: GiftItem[];
  giftLog?: GiftLogEntry[];
  adminAuditLog?: AdminAuditEntry[];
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
}

type AuthedRequest = Request & { authUser?: UserAccount };

export const DEFAULT_COIN_SETTINGS: CoinGameSettings = {
  enabled: true,
  roundSeconds: 45,
  bettingSeconds: 35,
  minBet: 10_000,
  maxBet: 100_000_000,
  dailyStakeCap: 2_000_000_000,
  houseEdgePercent: 5,
};

const FRUIT_SYMBOLS: Array<Omit<CoinSymbol, 'probability'>> = [
  { id: 'orange', label: 'برتقال', icon: '🍊', multiplier: 5 },
  { id: 'kiwi', label: 'كيوي', icon: '🥝', multiplier: 5 },
  { id: 'tomato', label: 'طماطم', icon: '🍅', multiplier: 5 },
  { id: 'watermelon', label: 'بطيخ', icon: '🍉', multiplier: 5 },
  { id: 'pomegranate', label: 'رمان', icon: '🍎', multiplier: 10 },
  { id: 'dates', label: 'تمر', icon: '🌴', multiplier: 15 },
  { id: 'lemon', label: 'ليمون', icon: '🍋', multiplier: 25 },
  { id: 'avocado', label: 'أفوكادو', icon: '🥑', multiplier: 45 },
];

const WHEEL_SYMBOLS: Array<Omit<CoinSymbol, 'probability'>> = [
  { id: 'tomato', label: 'طماطم', icon: '🍅', multiplier: 5 },
  { id: 'carrot', label: 'جزر', icon: '🥕', multiplier: 5 },
  { id: 'corn', label: 'ذرة', icon: '🌽', multiplier: 5 },
  { id: 'cabbage', label: 'ملفوف', icon: '🥬', multiplier: 5 },
  { id: 'lobster', label: 'لوبستر', icon: '🦞', multiplier: 10 },
  { id: 'meat', label: 'لحم', icon: '🥩', multiplier: 15 },
  { id: 'fish', label: 'سمك', icon: '🐟', multiplier: 25 },
  { id: 'chicken', label: 'دجاج', icon: '🍗', multiplier: 45 },
];

export const HOUSE_SYMBOL = { id: 'house-star', label: 'نجمة الحظ', icon: '⭐', multiplier: 0 };

export function symbolsFor(game: CoinGameKind, settings: CoinGameSettings): CoinSymbol[] {
  const base = game === 'fruit' ? FRUIT_SYMBOLS : WHEEL_SYMBOLS;
  const weights = base.map((s) => 1 / s.multiplier);
  const total = weights.reduce((a, b) => a + b, 0);
  const edge = Math.min(50, Math.max(0, settings.houseEdgePercent)) / 100;
  return base.map((s, i) => ({
    ...s,
    probability: Number((((weights[i] / total) * (1 - edge))).toFixed(6)),
  }));
}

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

export function ensureOverhaulState(state: OverhaulState): void {
  if (!Array.isArray(state.coinLedger)) state.coinLedger = [];
  if (!Array.isArray(state.coinBets)) state.coinBets = [];
  if (!Array.isArray(state.coinRounds)) state.coinRounds = [];
  if (!state.coinGameSettings) state.coinGameSettings = { ...DEFAULT_COIN_SETTINGS };
  if (!Array.isArray(state.giftCatalog) || state.giftCatalog.length === 0) {
    state.giftCatalog = DEFAULT_GIFT_CATALOG.map((g) => ({ ...g }));
  }
  if (!Array.isArray(state.giftLog)) state.giftLog = [];
  if (!Array.isArray(state.adminAuditLog)) state.adminAuditLog = [];
  if (!Array.isArray(state.appliedMigrations)) state.appliedMigrations = [];
}

function dayKeyRiyadh(ts: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(ts));
}

let deps: OverhaulDeps;

function settings(): CoinGameSettings {
  const state = deps.getState();
  ensureOverhaulState(state);
  return state.coinGameSettings!;
}

function roundTiming(game: CoinGameKind, now = Date.now()) {
  const s = settings();
  const roundMs = Math.max(10, s.roundSeconds) * 1000;
  const betMs = Math.min(roundMs - 1000, Math.max(5, s.bettingSeconds) * 1000);
  const roundId = Math.floor(now / roundMs);
  const startsAt = roundId * roundMs;
  return {
    game,
    roundId,
    startsAt,
    bettingClosesAt: startsAt + betMs,
    settlesAt: startsAt + roundMs,
    phase: now < startsAt + betMs ? 'betting' : 'drawing',
  };
}

function pickResult(game: CoinGameKind): string {
  const symbols = symbolsFor(game, settings());
  const roll = crypto.randomInt(0, 1_000_000) / 1_000_000;
  let acc = 0;
  for (const s of symbols) {
    acc += s.probability;
    if (roll < acc) return s.id;
  }
  return HOUSE_SYMBOL.id;
}

function settleRound(game: CoinGameKind, roundId: number): CoinRoundRecord | null {
  const state = deps.getState();
  ensureOverhaulState(state);
  if (state.coinRounds!.some((r) => r.game === game && r.roundId === roundId)) return null;
  const bets = state.coinBets!.filter((b) => b.game === game && b.roundId === roundId && !b.settled);
  const resultSymbolId = pickResult(game);
  const symbols = symbolsFor(game, settings());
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
  const record: CoinRoundRecord = {
    game,
    roundId,
    dayKey: dayKeyRiyadh(Date.now()),
    resultSymbolId,
    settledAt: Date.now(),
    totalStaked,
    totalPaid,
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
  return {
    game,
    settings: s,
    symbols: symbolsFor(game, s),
    houseSymbol: { ...HOUSE_SYMBOL, probability: Number((s.houseEdgePercent / 100).toFixed(6)) },
    timing,
    serverNow: Date.now(),
    balance: me?.gold ?? 0,
    myRoundBets: myBets.filter((b) => b.roundId === timing.roundId),
    myHistory: myBets.filter((b) => b.settled).slice(-30).reverse(),
    myTodayWin,
    recentResults: history.map((r) => ({ roundId: r.roundId, resultSymbolId: r.resultSymbolId, settledAt: r.settledAt })),
    lastRound: history[0] || null,
    dailyRanking: [...rankingMap.values()].sort((a, b) => b.payout - a.payout).slice(0, 10),
    roundsToday: todayRounds.length,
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
  const timer = setInterval(settleDueRounds, 1000);
  timer.unref?.();

  // ── Coin games ──────────────────────────────────────────────────────────
  app.get('/api/coin-games/:game', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const game = req.params.game as CoinGameKind;
    if (game !== 'fruit' && game !== 'wheel') {
      res.status(404).json({ error: 'لعبة غير معروفة' });
      return;
    }
    settleDueRounds();
    res.json({ ok: true, view: publicGameView(game, req.authUser!.id) });
  });

  app.post('/api/coin-games/:game/bet', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    const game = req.params.game as CoinGameKind;
    if (game !== 'fruit' && game !== 'wheel') {
      res.status(404).json({ error: 'لعبة غير معروفة' });
      return;
    }
    const s = settings();
    if (!s.enabled) {
      res.status(403).json({ error: 'ألعاب العملات متوقفة مؤقتاً من الإدارة', code: 'COIN_GAMES_DISABLED' });
      return;
    }
    const me = req.authUser!;
    if (me.isBanned) {
      res.status(403).json({ error: 'حسابك موقوف' });
      return;
    }
    const symbolId = String(req.body?.symbolId || '');
    const amount = Math.floor(Number(req.body?.amount) || 0);
    const symbols = symbolsFor(game, s);
    if (!symbols.some((x) => x.id === symbolId)) {
      res.status(400).json({ error: 'رمز غير صالح' });
      return;
    }
    if (!Number.isFinite(amount) || amount < s.minBet || amount > s.maxBet) {
      res.status(400).json({ error: `مبلغ الرهان بين ${s.minBet.toLocaleString('en-US')} و ${s.maxBet.toLocaleString('en-US')} عملة` });
      return;
    }
    const timing = roundTiming(game);
    if (timing.phase !== 'betting') {
      res.status(409).json({ error: 'أُغلق الرهان لهذه الجولة، انتظر الجولة التالية', code: 'BETTING_CLOSED' });
      return;
    }
    const state = deps.getState();
    ensureOverhaulState(state);
    const myRoundTotal = state.coinBets!
      .filter((b) => b.game === game && b.roundId === timing.roundId && b.userId === me.id)
      .reduce((sum, b) => sum + b.amount, 0);
    if (myRoundTotal + amount > s.maxBet * 8) {
      res.status(400).json({ error: 'تجاوزت حد الرهان لهذه الجولة' });
      return;
    }
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const dailyCap = s.dailyStakeCap && s.dailyStakeCap > 0 ? s.dailyStakeCap : DEFAULT_COIN_SETTINGS.dailyStakeCap!;
    const stakedToday = state.coinBets!
      .filter((b) => b.userId === me.id && b.createdAt >= dayStart.getTime())
      .reduce((sum, b) => sum + b.amount, 0);
    if (stakedToday + amount > dailyCap) {
      res.status(400).json({ error: 'وصلت حد اللعب المسؤول اليومي لألعاب العملات — عد غداً', code: 'DAILY_STAKE_CAP' });
      return;
    }
    const balance = deps.adjustGold(me.id, -amount, `coin-game-bet:${game}`, `${game}:${timing.roundId}:${symbolId}`);
    if (balance === null) {
      res.status(400).json({ error: 'رصيد العملات غير كافٍ', code: 'INSUFFICIENT_GOLD' });
      return;
    }
    const bet: CoinBetRecord = {
      id: `bet-${Date.now()}-${crypto.randomInt(1e6)}`,
      game,
      roundId: timing.roundId,
      userId: me.id,
      userName: me.name,
      symbolId,
      amount,
      createdAt: Date.now(),
    };
    state.coinBets!.push(bet);
    deps.onStateChanged();
    res.json({ ok: true, bet, balance, view: publicGameView(game, me.id) });
  });

  // ── Gift panel ──────────────────────────────────────────────────────────
  app.get('/api/gifts/catalog', deps.requireAuth, (_req: AuthedRequest, res: Response) => {
    const state = deps.getState();
    ensureOverhaulState(state);
    res.json({ ok: true, catalog: state.giftCatalog!.filter((g) => g.active !== false) });
  });

  app.post('/api/rooms/:id/gift-send', deps.requireAuth, (req: AuthedRequest, res: Response) => {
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
      // Self-gifting is allowed in Riad Chat, including all-on-mic: the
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
      // Self-gifting is allowed in Riad Chat.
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
    settleDueRounds();
    const q = String(req.query.q || '').trim().toLowerCase();
    const today = dayKeyRiyadh(Date.now());
    const users = state.users
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.id.includes(q) || (u.email || '').includes(q))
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
      reports: state.reports.slice(0, 100),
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
    deps.onStateChanged();
    res.json({ ok: true });
  });
}
