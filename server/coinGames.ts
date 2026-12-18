// ─── Slice 25: pure coin-games module ────────────────────────────────
// Extracted verbatim from server/overhaul.ts: default settings, symbol
// tables (multipliers), declared-probability computation, round
// timing, result picking, and the Asia/Riyadh day key. No state, no
// I/O, no gold movement — settlement, bets, routes, and broadcasting
// stay in server/overhaul.ts, which passes settings in explicitly.
// Probabilities, multipliers, timing bounds, and the random draw are
// byte-for-byte the previous behaviour. Docker runtime copies the
// whole server/ directory, so no Dockerfile change is needed.
import crypto from 'crypto';
import type { CoinGameKind, CoinGameSettings, CoinSymbol } from '../src/types.ts';

export const DEFAULT_COIN_SETTINGS: CoinGameSettings = {
  enabled: true,
  roundSeconds: 45,
  bettingSeconds: 35,
  minBet: 100,
  maxBet: 100_000_000,
  dailyStakeCap: 2_000_000_000,
  houseEdgePercent: 5,
};

// Layout order is the owner's reference layout (drawn with our own
// SVG art in the client): orange/kiwi/tomato, avocado/centre/watermelon,
// lemon/dates/pomegranate with multipliers 5/5/5/45/5/25/15/10.
const FRUIT_SYMBOLS: Array<Omit<CoinSymbol, 'probability'>> = [
  { id: 'orange', label: 'برتقال', icon: '🍊', multiplier: 5 },
  { id: 'kiwi', label: 'كيوي', icon: '🥝', multiplier: 5 },
  { id: 'tomato', label: 'طماطم', icon: '🍅', multiplier: 5 },
  { id: 'avocado', label: 'أفوكادو', icon: '🥑', multiplier: 45 },
  { id: 'watermelon', label: 'بطيخ', icon: '🍉', multiplier: 5 },
  { id: 'lemon', label: 'ليمون', icon: '🍋', multiplier: 25 },
  { id: 'dates', label: 'تمر', icon: '🫘', multiplier: 15 },
  { id: 'pomegranate', label: 'رمان', icon: '🍎', multiplier: 10 },
];

// Wheel order is the owner's reference layout, clockwise from the
// top: tomato x5, carrot x5, corn x5, cabbage x5, shrimp x10,
// meat x10, fish x25, roast chicken x45 (2026-12-18 exact-design
// order; replaces pepper x5 / shrimp-label جمبري / goat x15).
const WHEEL_SYMBOLS: Array<Omit<CoinSymbol, 'probability'>> = [
  { id: 'tomato', label: 'طماطم', icon: '🍅', multiplier: 5 },
  { id: 'carrot', label: 'جزر', icon: '🥕', multiplier: 5 },
  { id: 'corn', label: 'ذرة', icon: '🌽', multiplier: 5 },
  { id: 'cabbage', label: 'ملفوف', icon: '🥬', multiplier: 5 },
  { id: 'shrimp', label: 'روبيان', icon: '🍤', multiplier: 10 },
  { id: 'meat', label: 'لحم', icon: '🥩', multiplier: 10 },
  { id: 'fish', label: 'سمك', icon: '🐟', multiplier: 25 },
  { id: 'chicken', label: 'دجاجة مشوية', icon: '🍗', multiplier: 45 },
];

/**
 * Pre-2026-12-18 wheel catalog, kept ONLY to settle a round that was
 * already bet on under the old symbols (pepper x5 / goat x15) when
 * the exact-design catalog shipped: those bets settle with the old
 * probabilities and multipliers they were placed under, so no
 * unsettled stake loses value in migration (goat x15 -> meat x10
 * would otherwise cut a live payout by a third).
 */
const LEGACY_WHEEL_SYMBOLS: Array<Omit<CoinSymbol, 'probability'>> = [
  { id: 'chicken', label: 'دجاجة', icon: '🐔', multiplier: 45 },
  { id: 'tomato', label: 'طماطم', icon: '🍅', multiplier: 5 },
  { id: 'goat', label: 'ماعز', icon: '🐐', multiplier: 15 },
  { id: 'pepper', label: 'فلفل', icon: '🫑', multiplier: 5 },
  { id: 'fish', label: 'سمك', icon: '🐟', multiplier: 25 },
  { id: 'carrot', label: 'جزر', icon: '🥕', multiplier: 5 },
  { id: 'shrimp', label: 'جمبري', icon: '🍤', multiplier: 10 },
  { id: 'corn', label: 'ذرة', icon: '🌽', multiplier: 5 },
];

export const LEGACY_WHEEL_IDS = ['pepper', 'goat'];

/** Display/history mapping for settled legacy wheel symbols. */
export const WHEEL_SYMBOL_MIGRATION: Record<string, string> = {
  pepper: 'cabbage',
  goat: 'meat',
};

/** Chip denominations shown in each game (owner's reference layout). */
export const COIN_CHIPS: Record<CoinGameKind, number[]> = {
  fruit: [10_000, 100_000, 1_000_000, 10_000_000, 100_000_000],
  wheel: [100, 10_000, 100_000, 1_000_000, 10_000_000],
};

/**
 * Progress boxes: unlocked only by the user's own real coin-game
 * stakes today (Asia/Riyadh). Rewards are declared (1% of the
 * threshold) and paid only from the real prize pool funded by 1% of
 * stakes, and only while the owner enables free rewards — while that
 * gate is closed the boxes show progress with no reward promise.
 */
export const COIN_PROGRESS_BOXES = [
  { threshold: 50_000_000, reward: 500_000 },
  { threshold: 100_000_000, reward: 1_000_000 },
  { threshold: 250_000_000, reward: 2_500_000 },
  { threshold: 500_000_000, reward: 5_000_000 },
  { threshold: 1_000_000_000, reward: 10_000_000 },
];

/** Share of every real stake that funds the jackpot/progress pool. */
export const COIN_POOL_CONTRIBUTION_PERCENT = 1;
/** Landing the x45 symbol pays the whole pool to its winners. */
export const COIN_JACKPOT_TRIGGER_MULTIPLIER = 45;

export const HOUSE_SYMBOL = { id: 'house-star', label: 'نجمة الحظ', icon: '⭐', multiplier: 0 };

export function symbolsFor(
  game: CoinGameKind,
  settings: CoinGameSettings,
  legacyWheel = false
): CoinSymbol[] {
  const base = game === 'fruit' ? FRUIT_SYMBOLS : legacyWheel ? LEGACY_WHEEL_SYMBOLS : WHEEL_SYMBOLS;
  const weights = base.map((s) => 1 / s.multiplier);
  const total = weights.reduce((a, b) => a + b, 0);
  const edge = Math.min(50, Math.max(0, settings.houseEdgePercent)) / 100;
  return base.map((s, i) => ({
    ...s,
    probability: Number((((weights[i] / total) * (1 - edge))).toFixed(6)),
  }));
}

export function dayKeyRiyadh(ts: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(ts));
}

export function coinRoundTiming(game: CoinGameKind, settings: CoinGameSettings, now = Date.now()) {
  const roundMs = Math.max(10, settings.roundSeconds) * 1000;
  const betMs = Math.min(roundMs - 1000, Math.max(5, settings.bettingSeconds) * 1000);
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

export function pickCoinResult(
  game: CoinGameKind,
  settings: CoinGameSettings,
  legacyWheel = false
): string {
  const symbols = symbolsFor(game, settings, legacyWheel);
  const roll = crypto.randomInt(0, 1_000_000) / 1_000_000;
  let acc = 0;
  for (const s of symbols) {
    acc += s.probability;
    if (roll < acc) return s.id;
  }
  return HOUSE_SYMBOL.id;
}

/** Milliseconds elapsed in the current Asia/Riyadh day. */
export function riyadhDayElapsedMs(ts: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh', hour12: false,
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ts));
  const get = (t: string) => Number(parts.find((x) => x.type === t)?.value || 0);
  return ((get('hour') % 24) * 3600 + get('minute') * 60 + get('second')) * 1000 + (ts % 1000);
}

/**
 * Declared return-to-player for a game at the current settings:
 * probability x multiplier for a bet on one symbol (identical for
 * every symbol by construction, since weights are 1/multiplier;
 * the house star pays 0). At the default 5% house-star share: fruit 92.33%,
 * wheel 89.44% (the exact-design wheel multipliers 5/5/5/5/10/10/
 * 25/45 replaced 45/5/15/5/25/5/10/5, so its RTP is lower than the
 * old wheel's 92.33% — declared in the info panel, never silent).
 */
export function coinRtpPercent(
  game: CoinGameKind,
  settings: CoinGameSettings,
  legacyWheel = false
): number {
  const symbols = symbolsFor(game, settings, legacyWheel);
  const rtp =
    symbols.reduce((sum, s) => sum + s.probability * s.multiplier, 0) / symbols.length;
  return Number((rtp * 100).toFixed(2));
}
