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

export function pickCoinResult(game: CoinGameKind, settings: CoinGameSettings): string {
  const symbols = symbolsFor(game, settings);
  const roll = crypto.randomInt(0, 1_000_000) / 1_000_000;
  let acc = 0;
  for (const s of symbols) {
    acc += s.probability;
    if (roll < acc) return s.id;
  }
  return HOUSE_SYMBOL.id;
}
