// ─── Phase 3: server-authoritative multiplayer game tables ────────────────
// Generic table lifecycle (waiting → playing → finished) shared by Ludo,
// Carrom, Star Crush, Domino, «ورق الألوان» and Baloot. The server owns the
// engine state; clients only send intents and every intent is validated
// against the rules, so a tampered client cannot move out of turn or cheat.
// Hidden-information games (domino / colors / baloot) are serialised
// per viewer: a player receives only their own hand plus everyone else's
// hand counts, and spectators receive no hands at all — broadcasts and HTTP
// responses are built individually for each recipient.
// Slice 4: tables/invites/weekly scores persist inside the existing
// encrypted app-state payload (file + Postgres app_state), so a restart
// restores open tables instead of ending them. The relational migration
// can later lift this snapshot into real tables without API changes.
import crypto from 'crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import {
  createLudoMatch,
  ludoLegalMoves,
  ludoMove,
  ludoRoll,
  type LudoGameState,
} from '../src/games/ludo.ts';
import {
  carromPlaceStriker,
  carromShoot,
  carromStep,
  createCarromGame,
  CARROM_BASELINE_TOP_Y,
  CARROM_BASELINE_Y,
  type CarromState,
} from '../src/games/carrom.ts';
import { createCrushGame, crushPass, crushSwap, type CrushState } from '../src/games/crush.ts';
import {
  createDominoGame,
  dominoAutoAct,
  dominoDraw,
  dominoPass,
  dominoPlay,
  dominoView,
  type DominoEnd,
  type DominoState,
  type DominoTile,
} from '../src/games/domino.ts';
import {
  colorsAutoAct,
  colorsDraw,
  colorsPass,
  colorsPlay,
  colorsView,
  createColorsGame,
  type ColorsState,
} from '../src/games/colors.ts';
import {
  balootAutoAct,
  balootBid,
  balootPlay,
  balootTeamOf,
  balootView,
  createBalootGame,
  type BalootBid,
  type BalootState,
} from '../src/games/baloot.ts';
import {
  createJackarooGame, jackarooAutoAct, jackarooDiscard, jackarooPlay, jackarooTeamOf,
  jackarooView, type JackarooState,
} from '../src/games/jackaroo.ts';
import {
  createOkeyGame, okeyAutoAct, okeyDiscard, okeyDraw, okeyLayMelds, okeyView,
  type OkeyState,
} from '../src/games/okey.ts';

export type TableGame = 'ludo' | 'carrom' | 'crush' | 'domino' | 'colors' | 'baloot' | 'jackaroo' | 'okey';
const TABLE_GAMES: TableGame[] = ['ludo', 'carrom', 'crush', 'domino', 'colors', 'baloot', 'jackaroo', 'okey'];
type TableStatus = 'waiting' | 'playing' | 'finished';

interface TablePlayer {
  userId: string;
  name: string;
  seat: number;
  timeouts: number;
}

interface GameTable {
  id: string;
  game: TableGame;
  hostId: string;
  status: TableStatus;
  players: TablePlayer[];
  spectators: Set<string>;
  maxPlayers: number;
  createdAt: number;
  updatedAt: number;
  turnDeadline: number | null;
  state: LudoGameState | CarromState | CrushState | DominoState | ColorsState | BalootState | JackarooState | OkeyState | null;
  winnerUserId: string | null;
  /** Baloot only: winning team (seats 0+2 = team 0, seats 1+3 = team 1). */
  winnerTeam: number | null;
  finishReason: string | null;
  /** Slice 12: optional entry fee (virtual gold), charged at start. */
  entryFee: number;
  entryFeeCharged: boolean;
  prizeSettled: boolean;
  /** Slice 14: set when this table is a tournament match. */
  tournamentId?: string | null;
}

/** Slice 14: 4-player single-elimination tournament over real tables. */
export interface TournamentMatch {
  round: 'quarter' | 'semi' | 'final';
  tableId: string | null;
  players: [string, string];
  winnerUserId: string | null;
  /** Slice 15: drawn replays so far (declared cap below). */
  drawReplays?: number;
}
export interface Tournament {
  id: string;
  game: TableGame;
  hostId: string;
  status: 'registration' | 'running' | 'finished' | 'cancelled';
  entryFee: number;
  /** Slice 15: bracket size, 4 (default, slice 14) or 8. */
  size: 4 | 8;
  entrants: Array<{ userId: string; name: string }>;
  matches: TournamentMatch[];
  championUserId: string | null;
  feesCharged: boolean;
  prizeSettled: boolean;
  refunded: boolean;
  createdAt: number;
  updatedAt: number;
}
const TOURNAMENT_GAMES: TableGame[] = ['ludo', 'carrom', 'crush', 'domino', 'colors', 'okey'];
const TOURNAMENT_SIZE = 4;
/** Slice 15: a drawn match replays at most this many times; a further
 * draw advances the higher seed (earlier registrant), declared in UI. */
export const TOURNAMENT_DRAW_REPLAY_CAP = 3;
const tournaments = new Map<string, Tournament>();

export interface MultiplayerDeps {
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  getUser: (userId: string) => { id: string; name: string; gold?: number } | undefined;
  /** Atomic ledger adjustment; null when balance is insufficient. */
  adjustGold?: (userId: string, delta: number, reason: string, ref?: string) => number | null;
  isOnline: (userId: string) => boolean;
  /** Send a JSON frame to every open socket of the given users. */
  sendToUsers: (userIds: string[], payload: Record<string, unknown>) => void;
  /** Snapshot restored at boot (from the persisted app-state payload). */
  loadPersisted?: () => unknown;
  /** Called after every mutation so the host can schedule a durable write. */
  onChanged?: () => void;
}

/** Durable snapshot of everything this module owns (JSON-safe). */
export interface PersistedGamesState {
  version: 1;
  tables: Array<Omit<GameTable, 'spectators'> & { spectators: string[] }>;
  invites: TableInvite[];
  weeklyKey: string;
  tournaments?: Tournament[];
  weeklyScores: Array<{ userId: string; name: string; points: number; wins: number; games: number }>;
}

const MAX_PLAYERS: Record<TableGame, number> = {
  ludo: 4, carrom: 2, crush: 2, domino: 4, colors: 4, baloot: 4, jackaroo: 4, okey: 4,
};
const MIN_PLAYERS: Record<TableGame, number> = {
  ludo: 2, carrom: 2, crush: 2, domino: 2, colors: 2, baloot: 4, jackaroo: 4, okey: 2,
};
const TURN_TIMEOUT_MS = Math.max(1000, Number(process.env.GAME_TURN_TIMEOUT_MS) || 45_000);
const MAX_TIMEOUTS = 3;
const TABLE_TTL_MS = 2 * 60 * 60 * 1000;

const tables = new Map<string, GameTable>();
/** tableId → userIds subscribed over WebSocket (players + spectators). */
const watchers = new Map<string, Set<string>>();
interface TableInvite { id: string; tableId: string; game: TableGame; fromId: string; fromName: string; toId: string; createdAt: number; entryFee?: number }
const invites = new Map<string, TableInvite>();

let deps: MultiplayerDeps;
let restoredFromSnapshot = false;
const weeklyScores = new Map<string, { userId: string; name: string; points: number; wins: number; games: number }>();
let weeklyKey = '';

function notifyChanged() {
  try { deps?.onChanged?.(); } catch (e) { console.error('[Games] persistence scheduling failed:', e); }
}

/** Current durable snapshot, or null before boot restore has run. */
export function exportGamesState(): PersistedGamesState | null {
  if (!restoredFromSnapshot) return null;
  return {
    version: 1,
    tables: [...tables.values()].slice(0, 200).map((t) => ({ ...t, spectators: [...t.spectators] })),
    invites: [...invites.values()],
    tournaments: [...tournaments.values()].slice(0, 100),
    weeklyKey,
    weeklyScores: [...weeklyScores.values()],
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * Restore tables/invites/weekly scores from a persisted snapshot.
 * Defensive: malformed entries are dropped, expired invites pruned,
 * stale-week scores cleared, and playing tables get a fresh full turn
 * deadline so a restart never instantly times out the player to act.
 */
export function restoreGamesState(snapshot: unknown): { tables: number; invites: number; weekly: number } {
  tables.clear(); invites.clear(); weeklyScores.clear(); watchers.clear(); tournaments.clear();
  restoredFromSnapshot = true;
  const empty = { tables: 0, invites: 0, weekly: 0 };
  if (!isRecord(snapshot) || snapshot.version !== 1) return empty;
  const now = Date.now();
  const rawTables = Array.isArray(snapshot.tables) ? snapshot.tables.slice(0, 200) : [];
  for (const raw of rawTables) {
    if (!isRecord(raw)) continue;
    const game = raw.game as TableGame;
    const status = raw.status as TableStatus;
    if (!TABLE_GAMES.includes(game)) continue;
    if (status !== 'waiting' && status !== 'playing' && status !== 'finished') continue;
    if (typeof raw.id !== 'string' || !raw.id || tables.has(raw.id)) continue;
    const players = (Array.isArray(raw.players) ? raw.players : [])
      .filter(isRecord)
      .filter((pl) => typeof pl.userId === 'string' && pl.userId)
      .slice(0, MAX_PLAYERS[game])
      .map((pl, i) => ({
        userId: String(pl.userId),
        name: typeof pl.name === 'string' ? pl.name : 'لاعب',
        seat: i,
        timeouts: Math.max(0, Math.floor(Number(pl.timeouts) || 0)),
      }));
    if (players.length === 0) continue;
    if (status === 'playing' && (!isRecord(raw.state) || players.length < MIN_PLAYERS[game])) continue;
    const table: GameTable = {
      id: raw.id,
      game,
      hostId: typeof raw.hostId === 'string' && players.some((pl) => pl.userId === raw.hostId)
        ? raw.hostId : players[0].userId,
      status,
      players,
      spectators: new Set(
        (Array.isArray(raw.spectators) ? raw.spectators : [])
          .filter((x): x is string => typeof x === 'string')
          .slice(0, 500)
      ),
      maxPlayers: MAX_PLAYERS[game],
      createdAt: Number(raw.createdAt) || now,
      updatedAt: now,
      turnDeadline: status === 'playing' ? now + TURN_TIMEOUT_MS : null,
      state: (status === 'waiting' ? null : raw.state) as GameTable['state'],
      winnerUserId: typeof raw.winnerUserId === 'string' ? raw.winnerUserId : null,
      winnerTeam: typeof raw.winnerTeam === 'number' ? raw.winnerTeam : null,
      finishReason: typeof raw.finishReason === 'string' ? raw.finishReason : null,
      entryFee: Math.min(10_000_000, Math.max(0, Math.floor(Number(raw.entryFee) || 0))),
      entryFeeCharged: raw.entryFeeCharged === true || (status !== 'waiting' && Number(raw.entryFee) > 0),
      prizeSettled: raw.prizeSettled === true,
      tournamentId: typeof raw.tournamentId === 'string' ? raw.tournamentId : null,
    };
    tables.set(table.id, table);
  }
  const rawInvites = Array.isArray(snapshot.invites) ? snapshot.invites.slice(0, 500) : [];
  for (const raw of rawInvites) {
    if (!isRecord(raw)) continue;
    const createdAt = Number(raw.createdAt) || 0;
    if (now - createdAt > 10 * 60 * 1000) continue;
    const table = typeof raw.tableId === 'string' ? tables.get(raw.tableId) : undefined;
    if (!table || table.status !== 'waiting') continue;
    if (typeof raw.id !== 'string' || typeof raw.fromId !== 'string' || typeof raw.toId !== 'string') continue;
    invites.set(raw.id, {
      id: raw.id, tableId: table.id, game: table.game,
      fromId: raw.fromId,
      fromName: typeof raw.fromName === 'string' ? raw.fromName : 'لاعب',
      toId: raw.toId, createdAt,
    });
  }
  const rawTournaments = Array.isArray(snapshot.tournaments) ? snapshot.tournaments.slice(0, 100) : [];
  for (const raw of rawTournaments) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id || tournaments.has(raw.id)) continue;
    const game = raw.game as TableGame;
    const status = raw.status as Tournament['status'];
    if (!TOURNAMENT_GAMES.includes(game)) continue;
    if (!['registration', 'running', 'finished', 'cancelled'].includes(status)) continue;
    const entrants = (Array.isArray(raw.entrants) ? raw.entrants : []).filter(isRecord)
      .filter((e) => typeof e.userId === 'string' && e.userId).slice(0, 8)
      .map((e) => ({ userId: String(e.userId), name: typeof e.name === 'string' ? e.name : 'لاعب' }));
    if (entrants.length === 0) continue;
    const matches = (Array.isArray(raw.matches) ? raw.matches : []).filter(isRecord)
      .filter((m) => (m.round === 'quarter' || m.round === 'semi' || m.round === 'final') && Array.isArray(m.players) && m.players.length === 2)
      .slice(0, 7)
      .map((m) => ({
        round: m.round as 'quarter' | 'semi' | 'final',
        tableId: typeof m.tableId === 'string' ? m.tableId : null,
        players: [String((m.players as unknown[])[0]), String((m.players as unknown[])[1])] as [string, string],
        winnerUserId: typeof m.winnerUserId === 'string' ? m.winnerUserId : null,
        drawReplays: Math.min(TOURNAMENT_DRAW_REPLAY_CAP, Math.max(0, Math.floor(Number(m.drawReplays) || 0))),
      }));
    tournaments.set(raw.id, {
      id: raw.id, game,
      hostId: typeof raw.hostId === 'string' ? raw.hostId : entrants[0].userId,
      status,
      entryFee: Math.min(MAX_ENTRY_FEE, Math.max(0, Math.floor(Number(raw.entryFee) || 0))),
      size: raw.size === 8 ? 8 : 4,
      entrants, matches,
      championUserId: typeof raw.championUserId === 'string' ? raw.championUserId : null,
      feesCharged: raw.feesCharged === true,
      prizeSettled: raw.prizeSettled === true,
      refunded: raw.refunded === true,
      createdAt: Number(raw.createdAt) || now,
      updatedAt: now,
    });
  }
  weeklyKey = weekKey();
  if (snapshot.weeklyKey === weeklyKey && Array.isArray(snapshot.weeklyScores)) {
    for (const raw of snapshot.weeklyScores.slice(0, 1000)) {
      if (!isRecord(raw) || typeof raw.userId !== 'string' || !raw.userId) continue;
      weeklyScores.set(raw.userId, {
        userId: raw.userId,
        name: typeof raw.name === 'string' ? raw.name : 'لاعب',
        points: Math.max(0, Math.floor(Number(raw.points) || 0)),
        wins: Math.max(0, Math.floor(Number(raw.wins) || 0)),
        games: Math.max(0, Math.floor(Number(raw.games) || 0)),
      });
    }
  }
  return { tables: tables.size, invites: invites.size, weekly: weeklyScores.size };
}

/** Owner system-reset: drop all tables/invites/scores durably. */
export function resetGamesState() {
  tables.clear(); invites.clear(); weeklyScores.clear(); watchers.clear(); tournaments.clear();
  weeklyKey = weekKey();
  restoredFromSnapshot = true;
  notifyChanged();
}

function currentSeat(table: GameTable): number | null {
  if (table.status !== 'playing' || !table.state) return null;
  if (table.game === 'ludo') return (table.state as LudoGameState).current;
  if (table.game === 'carrom') return (table.state as CarromState).turn === 'player' ? 0 : 1;
  // crush / domino / colors / baloot all track the seat to act as `current`.
  return (table.state as CrushState | DominoState | ColorsState | BalootState | JackarooState | OkeyState).current;
}

/**
 * Serialise a table for one viewer. Hidden-information games expose only
 * the viewer's own hand (spectators and non-players get none); the full
 * engine state never leaves the server for those games.
 */
function publicTable(table: GameTable, viewerId?: string | null) {
  const seat = viewerId ? table.players.find((p) => p.userId === viewerId)?.seat ?? null : null;
  let state: unknown = table.state;
  if (table.state && table.game === 'domino') state = dominoView(table.state as DominoState, seat);
  else if (table.state && table.game === 'colors') state = colorsView(table.state as ColorsState, seat);
  else if (table.state && table.game === 'baloot') state = balootView(table.state as BalootState, seat);
  else if (table.state && table.game === 'jackaroo') state = jackarooView(table.state as JackarooState, seat);
  else if (table.state && table.game === 'okey') state = okeyView(table.state as OkeyState, seat);
  return {
    id: table.id,
    game: table.game,
    hostId: table.hostId,
    status: table.status,
    maxPlayers: table.maxPlayers,
    minPlayers: MIN_PLAYERS[table.game],
    players: table.players.map((p) => ({ ...p, connected: deps.isOnline(p.userId) })),
    spectatorCount: table.spectators.size,
    currentSeat: currentSeat(table),
    turnDeadline: table.turnDeadline,
    state,
    winnerUserId: table.winnerUserId,
    winnerTeam: table.winnerTeam,
    finishReason: table.finishReason,
    entryFee: table.entryFee,
    prizePool: table.entryFee * table.players.length,
    prizeSettled: table.prizeSettled,
    tournamentId: table.tournamentId ?? null,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };
}

function broadcast(table: GameTable) {
  table.updatedAt = Date.now();
  notifyChanged();
  const recipients = new Set<string>([
    ...table.players.map((p) => p.userId),
    ...table.spectators,
    ...(watchers.get(table.id) || []),
  ]);
  // Per-recipient frames so each player sees only their own hand.
  for (const userId of recipients) {
    deps.sendToUsers([userId], { type: 'game:table', table: publicTable(table, userId) });
  }
}

function armTurnTimer(table: GameTable) {
  table.turnDeadline = table.status === 'playing' ? Date.now() + TURN_TIMEOUT_MS : null;
}

function weekKey(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function recordWeekly(table: GameTable, winnerUserId: string | null, winnerTeam: number | null) {
  const key = weekKey();
  if (key !== weeklyKey) { weeklyKey = key; weeklyScores.clear(); }
  for (const p of table.players) {
    const row = weeklyScores.get(p.userId) || { userId: p.userId, name: p.name, points: 0, wins: 0, games: 0 };
    row.name = p.name; row.games += 1;
    const won = winnerTeam != null ? p.seat % 2 === winnerTeam : winnerUserId === p.userId;
    if (won) { row.points += 3; row.wins += 1; }
    else if (winnerUserId == null && winnerTeam == null) row.points += 1;
    weeklyScores.set(p.userId, row);
  }
}

const MAX_ENTRY_FEE = 10_000_000;
function parseEntryFee(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === 0) return 0;
  const fee = Math.floor(Number(raw));
  if (!Number.isFinite(fee) || fee < 0 || fee > MAX_ENTRY_FEE) return null;
  return fee;
}

/** Charge every player once at start; all-or-nothing balance pre-check. */
function chargeEntryFees(table: GameTable): { ok: boolean; error?: string } {
  if (table.entryFee <= 0 || table.entryFeeCharged) return { ok: true };
  if (!deps.adjustGold) return { ok: false, error: 'رسوم الطاولات غير مفعلة حالياً' };
  for (const p of table.players) {
    const gold = deps.getUser(p.userId)?.gold ?? 0;
    if (gold < table.entryFee) return { ok: false, error: `رصيد ${p.name} لا يكفي لرسوم الدخول (${table.entryFee.toLocaleString('en-US')} ذهبية)` };
  }
  const charged: string[] = [];
  for (const p of table.players) {
    if (deps.adjustGold(p.userId, -table.entryFee, 'table-entry', table.id) === null) {
      for (const id of charged) deps.adjustGold(id, table.entryFee, 'table-refund', table.id);
      return { ok: false, error: 'تعذر خصم رسوم الدخول — أُعيد ما خُصم' };
    }
    charged.push(p.userId);
  }
  table.entryFeeCharged = true;
  return { ok: true };
}

/** Pay the pool once: winner, winning team split, or refund on draw. */
function settlePrize(table: GameTable, winnerUserId: string | null, winnerTeam: number | null) {
  if (table.prizeSettled || !table.entryFeeCharged || table.entryFee <= 0 || !deps.adjustGold) return;
  table.prizeSettled = true;
  const pool = table.entryFee * table.players.length;
  const winners = winnerTeam != null
    ? table.players.filter((p) => p.seat % 2 === winnerTeam)
    : winnerUserId
      ? table.players.filter((p) => p.userId === winnerUserId)
      : [];
  if (winners.length === 0) {
    for (const p of table.players) deps.adjustGold(p.userId, table.entryFee, 'table-refund', table.id);
    return;
  }
  const share = Math.floor(pool / winners.length);
  winners.forEach((p, i) => {
    const amount = share + (i === 0 ? pool - share * winners.length : 0);
    if (amount > 0) deps!.adjustGold!(p.userId, amount, 'table-prize', table.id);
  });
}


function publicTournament(t: Tournament) {
  return {
    id: t.id, game: t.game, hostId: t.hostId, status: t.status,
    entryFee: t.entryFee, prizePool: t.entryFee * t.entrants.length,
    size: t.size, drawReplayCap: TOURNAMENT_DRAW_REPLAY_CAP, entrants: t.entrants, matches: t.matches,
    championUserId: t.championUserId, prizeSettled: t.prizeSettled,
    createdAt: t.createdAt, updatedAt: t.updatedAt,
  };
}
function broadcastTournament(t: Tournament) {
  t.updatedAt = Date.now();
  notifyChanged();
  deps.sendToUsers(t.entrants.map((e) => e.userId), { type: 'game:tournament', tournament: publicTournament(t) });
}
function createTournamentMatch(t: Tournament, match: TournamentMatch) {
  const names = new Map(t.entrants.map((e) => [e.userId, e.name]));
  const table: GameTable = {
    id: crypto.randomUUID(), game: t.game, hostId: match.players[0], status: 'waiting',
    players: match.players.map((userId, seat) => ({ userId, name: names.get(userId) || 'لاعب', seat, timeouts: 0 })),
    spectators: new Set(), maxPlayers: 2,
    createdAt: Date.now(), updatedAt: Date.now(), turnDeadline: null,
    state: null, winnerUserId: null, winnerTeam: null, finishReason: null,
    entryFee: 0, entryFeeCharged: false, prizeSettled: false, tournamentId: t.id,
  };
  tables.set(table.id, table);
  match.tableId = table.id;
  startTable(table);
}
/** Advance the bracket when a tournament match table finishes.
 * Draws replay up to TOURNAMENT_DRAW_REPLAY_CAP times; a further draw
 * advances the higher seed (earlier registrant) — declared in the UI. */
function advanceTournament(table: GameTable, winnerUserId: string | null) {
  if (!table.tournamentId) return;
  const t = tournaments.get(table.tournamentId);
  if (!t || t.status !== 'running') return;
  const match = t.matches.find((m) => m.tableId === table.id && !m.winnerUserId);
  if (!match) return;
  let winner = winnerUserId && match.players.includes(winnerUserId) ? winnerUserId : null;
  if (!winner) {
    const replays = match.drawReplays ?? 0;
    if (replays < TOURNAMENT_DRAW_REPLAY_CAP) {
      match.drawReplays = replays + 1;
      createTournamentMatch(t, match); // draw: replay the same pairing
      broadcastTournament(t);
      return;
    }
    const seedOf = (userId: string) => {
      const idx = t.entrants.findIndex((e) => e.userId === userId);
      return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
    };
    winner = seedOf(match.players[0]) <= seedOf(match.players[1]) ? match.players[0] : match.players[1];
  }
  match.winnerUserId = winner;
  if (match.round === 'final') {
    t.championUserId = winner;
    t.status = 'finished';
    if (!t.prizeSettled && t.feesCharged && t.entryFee > 0 && deps.adjustGold) {
      t.prizeSettled = true;
      deps.adjustGold(winner, t.entryFee * t.entrants.length, 'tournament-prize', t.id);
    }
  } else {
    const nextRound = match.round === 'quarter' ? 'semi' : 'final';
    const roundMatches = t.matches.filter((m) => m.round === match.round);
    if (roundMatches.every((m) => m.winnerUserId) && !t.matches.some((m) => m.round === nextRound)) {
      for (let k = 0; k + 1 < roundMatches.length; k += 2) {
        const next: TournamentMatch = {
          round: nextRound, tableId: null,
          players: [roundMatches[k].winnerUserId!, roundMatches[k + 1].winnerUserId!],
          winnerUserId: null, drawReplays: 0,
        };
        t.matches.push(next);
        createTournamentMatch(t, next);
      }
    }
  }
  broadcastTournament(t);
}

function finish(table: GameTable, winnerUserId: string | null, reason: string, winnerTeam: number | null = null) {
  if (table.status !== 'finished') {
    recordWeekly(table, winnerUserId, winnerTeam);
    settlePrize(table, winnerUserId, winnerTeam);
  }
  table.status = 'finished';
  table.winnerUserId = winnerUserId;
  table.winnerTeam = winnerTeam;
  table.finishReason = reason;
  table.turnDeadline = null;
  broadcast(table);
  advanceTournament(table, winnerUserId);
}

function checkFinished(table: GameTable): boolean {
  if (!table.state) return false;
  if (table.game === 'ludo') {
    const s = table.state as LudoGameState;
    if (s.winner != null) {
      finish(table, table.players[s.winner]?.userId ?? null, 'win');
      return true;
    }
  } else if (table.game === 'carrom') {
    const s = table.state as CarromState;
    const cleared = s.coins.every((c) => c.pocketed);
    if (s.winner || cleared) {
      const winnerSeat = s.winner === 'player' ? 0 : s.winner === 'ai' ? 1 : null;
      finish(table, winnerSeat == null ? null : table.players[winnerSeat]?.userId ?? null, winnerSeat == null ? 'draw' : 'win');
      return true;
    }
  } else if (table.game === 'crush') {
    const s = table.state as CrushState;
    if (s.winner != null) {
      finish(table, s.winner === 'draw' ? null : table.players[s.winner]?.userId ?? null, s.winner === 'draw' ? 'draw' : 'win');
      return true;
    }
  } else if (table.game === 'domino') {
    const s = table.state as DominoState;
    if (s.winner != null) {
      finish(table, s.winner === 'draw' ? null : table.players[s.winner]?.userId ?? null, s.winner === 'draw' ? 'draw' : 'win');
      return true;
    }
  } else if (table.game === 'colors') {
    const s = table.state as ColorsState;
    if (s.winner != null) {
      finish(table, table.players[s.winner]?.userId ?? null, 'win');
      return true;
    }
  } else if (table.game === 'baloot') {
    const s = table.state as BalootState;
    if (s.phase === 'finished' && s.winnerTeam != null) {
      finish(table, null, 'win', s.winnerTeam);
      return true;
    }
  } else if (table.game === 'jackaroo') {
    const s = table.state as JackarooState;
    if (s.winnerTeam != null) {
      finish(table, null, 'win', s.winnerTeam);
      return true;
    }
  } else if (table.game === 'okey') {
    const s = table.state as OkeyState;
    if (s.winner != null) {
      finish(table, table.players[s.winner]?.userId ?? null, 'win');
      return true;
    }
  }
  return false;
}

/** Safe automatic action when a player's turn timer expires. */
function autoAct(table: GameTable) {
  const seat = currentSeat(table);
  if (seat == null || !table.state) return;
  const player = table.players[seat];
  if (player) player.timeouts += 1;

  if (player && player.timeouts >= MAX_TIMEOUTS && table.players.length === 2) {
    const other = table.players.find((p) => p.userId !== player.userId);
    finish(table, other?.userId ?? null, 'forfeit-timeouts');
    return;
  }
  if (player && player.timeouts >= MAX_TIMEOUTS && (table.game === 'baloot' || table.game === 'jackaroo')) {
    finish(table, null, 'forfeit-timeouts', 1 - (table.game === 'baloot' ? balootTeamOf(player.seat) : jackarooTeamOf(player.seat)));
    return;
  }

  if (table.game === 'ludo') {
    const s = table.state as LudoGameState;
    if (s.awaitingRoll) ludoRoll(s);
    if (!s.awaitingRoll && s.dice != null && s.winner == null) {
      const legal = ludoLegalMoves(s, s.current);
      if (legal.length) ludoMove(s, legal[0]);
    }
  } else if (table.game === 'carrom') {
    const s = table.state as CarromState;
    s.turn = s.turn === 'player' ? 'ai' : 'player';
    s.strikerY = s.turn === 'player' ? CARROM_BASELINE_Y : CARROM_BASELINE_TOP_Y;
    s.striker = { x: 200, y: s.strikerY, vx: 0, vy: 0, active: true };
    s.message = '⏰ انتهى وقت الدور، انتقل اللعب';
  } else if (table.game === 'crush') {
    crushPass(table.state as CrushState);
  } else if (table.game === 'jackaroo') {
    jackarooAutoAct(table.state as JackarooState);
  } else if (table.game === 'okey') {
    okeyAutoAct(table.state as OkeyState);
  } else if (table.game === 'domino') {
    dominoAutoAct(table.state as DominoState);
  } else if (table.game === 'colors') {
    colorsAutoAct(table.state as ColorsState);
  } else {
    balootAutoAct(table.state as BalootState);
  }
  if (!checkFinished(table)) {
    armTurnTimer(table);
    broadcast(table);
  }
}

setInterval(() => {
  const now = Date.now();
  for (const table of [...tables.values()]) {
    if (now - table.updatedAt > TABLE_TTL_MS && table.status !== 'playing') {
      tables.delete(table.id);
      watchers.delete(table.id);
      notifyChanged();
      continue;
    }
    if (table.status === 'playing' && table.turnDeadline && now >= table.turnDeadline) {
      autoAct(table);
    }
  }
}, 1000).unref();

function startTable(table: GameTable): boolean {
  if (table.status !== 'waiting' || table.players.length < MIN_PLAYERS[table.game]) return false;
  if (!chargeEntryFees(table).ok) { broadcast(table); return false; }
  table.state =
    table.game === 'ludo' ? createLudoMatch(table.players.map((p) => p.name))
    : table.game === 'carrom' ? createCarromGame()
    : table.game === 'crush' ? createCrushGame()
    : table.game === 'domino' ? createDominoGame(table.players.length)
    : table.game === 'colors' ? createColorsGame(table.players.length)
    : table.game === 'baloot' ? createBalootGame()
    : table.game === 'jackaroo' ? createJackarooGame()
    : createOkeyGame(table.players.length);
  table.status = 'playing';
  armTurnTimer(table);
  broadcast(table);
  return true;
}

function fail(res: Response, status: number, error: string, code: string) {
  res.status(status).json({ ok: false, error, code });
}

export function registerMultiplayerGames(app: Express, d: MultiplayerDeps) {
  deps = d;
  const restored = restoreGamesState(d.loadPersisted?.());
  if (restored.tables || restored.invites || restored.weekly) {
    console.log(`[Games] Restored ${restored.tables} tables, ${restored.invites} invites, ${restored.weekly} weekly rows after restart`);
  }
  const auth = d.requireAuth as never;

  app.get('/api/games/tables', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const game = String(req.query.game || '');
    const list = [...tables.values()]
      .filter((t) => !game || t.game === game)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 50)
      .map((t) => publicTable(t, me.id));
    res.json({ ok: true, tables: list });
  });

  app.post('/api/games/tables', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const game = String(req.body?.game || '') as TableGame;
    if (!TABLE_GAMES.includes(game)) {
      return fail(res, 400, 'لعبة غير معروفة', 'BAD_GAME');
    }
    const already = [...tables.values()].some(
      (t) => t.status !== 'finished' && t.players.some((p) => p.userId === me.id)
    );
    if (already) return fail(res, 409, 'أنت بالفعل في طاولة نشطة', 'ALREADY_IN_TABLE');
    const entryFee = parseEntryFee(req.body?.entryFee);
    if (entryFee === null) return fail(res, 400, 'رسوم دخول غير صالحة (0 إلى 10 ملايين ذهبية)', 'BAD_ENTRY_FEE');
    const table: GameTable = {
      id: crypto.randomUUID(),
      game,
      hostId: me.id,
      status: 'waiting',
      players: [{ userId: me.id, name: me.name, seat: 0, timeouts: 0 }],
      spectators: new Set(),
      maxPlayers: MAX_PLAYERS[game],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      turnDeadline: null,
      state: null,
      winnerUserId: null,
      winnerTeam: null,
      finishReason: null,
      entryFee,
      entryFeeCharged: false,
      prizeSettled: false,
    };
    tables.set(table.id, table);
    broadcast(table);
    res.status(201).json({ ok: true, table: publicTable(table, me.id) });
  });

  app.get('/api/games/tables/:id', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    res.json({ ok: true, table: publicTable(table, me.id) });
  });

  app.post('/api/games/tables/:id/join', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    if (table.players.some((p) => p.userId === me.id)) {
      return res.json({ ok: true, table: publicTable(table, me.id), role: 'player' });
    }
    const wantsSpectate = Boolean(req.body?.spectate);
    if (!wantsSpectate && table.status === 'waiting' && table.players.length < table.maxPlayers) {
      const elsewhere = [...tables.values()].some(
        (t) => t.id !== table.id && t.status !== 'finished' && t.players.some((p) => p.userId === me.id)
      );
      if (elsewhere) return fail(res, 409, 'أنت بالفعل في طاولة نشطة أخرى', 'ALREADY_IN_TABLE');
      table.players.push({ userId: me.id, name: me.name, seat: table.players.length, timeouts: 0 });
      table.spectators.delete(me.id);
      broadcast(table);
      return res.json({ ok: true, table: publicTable(table, me.id), role: 'player' });
    }
    table.spectators.add(me.id);
    broadcast(table);
    res.json({ ok: true, table: publicTable(table, me.id), role: 'spectator' });
  });

  app.post('/api/games/tables/:id/leave', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    table.spectators.delete(me.id);
    watchers.get(table.id)?.delete(me.id);
    const wasPlayer = table.players.some((p) => p.userId === me.id);
    if (wasPlayer && table.status === 'waiting') {
      table.players = table.players.filter((p) => p.userId !== me.id);
      table.players.forEach((p, i) => { p.seat = i; });
      if (table.players.length === 0) {
        tables.delete(table.id);
        notifyChanged();
        return res.json({ ok: true, deleted: true });
      }
      if (table.hostId === me.id) table.hostId = table.players[0].userId;
    } else if (wasPlayer && table.status === 'playing' && table.players.length === 2) {
      const other = table.players.find((p) => p.userId !== me.id);
      return finish(table, other?.userId ?? null, 'forfeit-leave'), res.json({ ok: true, table: publicTable(table, me.id) });
    } else if (wasPlayer && table.status === 'playing' && (table.game === 'baloot' || table.game === 'jackaroo')) {
      // A team game cannot continue 3-handed: the other team wins.
      const leaver = table.players.find((p) => p.userId === me.id)!;
      return finish(table, null, 'forfeit-leave', 1 - (table.game === 'baloot' ? balootTeamOf(leaver.seat) : jackarooTeamOf(leaver.seat))),
        res.json({ ok: true, table: publicTable(table, me.id) });
    } else if (wasPlayer && table.status === 'playing' && (table.game === 'domino' || table.game === 'colors' || table.game === 'okey')) {
      // Hidden hands cannot be redistributed fairly mid-game; end the table.
      return finish(table, null, 'forfeit-leave'), res.json({ ok: true, table: publicTable(table, me.id) });
    }
    broadcast(table);
    res.json({ ok: true, table: publicTable(table, me.id) });
  });

  app.post('/api/games/tables/:id/start', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    if (table.hostId !== me.id) return fail(res, 403, 'المضيف فقط يبدأ المباراة', 'HOST_ONLY');
    if (table.status !== 'waiting') return fail(res, 409, 'المباراة بدأت بالفعل', 'ALREADY_STARTED');
    if (table.players.length < MIN_PLAYERS[table.game]) {
      return fail(
        res, 409,
        table.game === 'baloot' ? 'البلوت يحتاج 4 لاعبين (فريقان)' : table.game === 'jackaroo' ? 'الجاكارو يحتاج 4 لاعبين (فريقان)' : 'يلزم لاعبان على الأقل',
        'NOT_ENOUGH_PLAYERS'
      );
    }
    const charge = chargeEntryFees(table);
    if (!charge.ok) return fail(res, 402, charge.error || 'تعذر خصم رسوم الدخول', 'ENTRY_FEE_FAILED');
    startTable(table);
    res.json({ ok: true, table: publicTable(table, me.id) });
  });

  // ─── Quick matchmaking: join the fullest waiting table or create one;
  // auto-starts when the table fills.
  app.post('/api/games/matchmaking', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const game = String(req.body?.game || '') as TableGame;
    if (!TABLE_GAMES.includes(game)) return fail(res, 400, 'لعبة غير معروفة', 'BAD_GAME');
    const mine = [...tables.values()].find(
      (t) => t.status !== 'finished' && t.players.some((p) => p.userId === me.id)
    );
    if (mine) return res.json({ ok: true, table: publicTable(mine, me.id), matched: 'existing' });
    const open = [...tables.values()]
      .filter((t) => t.game === game && t.status === 'waiting' && t.players.length < t.maxPlayers && t.entryFee === 0)
      .sort((a, b) => b.players.length - a.players.length)[0];
    if (open) {
      open.players.push({ userId: me.id, name: me.name, seat: open.players.length, timeouts: 0 });
      open.spectators.delete(me.id);
      if (open.players.length >= open.maxPlayers) startTable(open);
      else broadcast(open);
      return res.json({ ok: true, table: publicTable(open, me.id), matched: 'joined' });
    }
    const table: GameTable = {
      id: crypto.randomUUID(), game, hostId: me.id, status: 'waiting',
      players: [{ userId: me.id, name: me.name, seat: 0, timeouts: 0 }],
      spectators: new Set(), maxPlayers: MAX_PLAYERS[game],
      createdAt: Date.now(), updatedAt: Date.now(), turnDeadline: null,
      state: null, winnerUserId: null, winnerTeam: null, finishReason: null,
      entryFee: 0, entryFeeCharged: false, prizeSettled: false,
    };
    tables.set(table.id, table);
    broadcast(table);
    res.status(201).json({ ok: true, table: publicTable(table, me.id), matched: 'created' });
  });

  // ─── Table invites
  app.post('/api/games/tables/:id/invite', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    if (!table.players.some((p) => p.userId === me.id)) return fail(res, 403, 'اللاعبون فقط يدعون', 'NOT_A_PLAYER');
    if (table.status !== 'waiting') return fail(res, 409, 'المباراة بدأت', 'ALREADY_STARTED');
    const toId = String(req.body?.userId || '');
    const target = deps.getUser(toId);
    if (!target || toId === me.id) return fail(res, 400, 'مستخدم غير صالح للدعوة', 'BAD_INVITEE');
    if (table.players.some((p) => p.userId === toId)) return fail(res, 409, 'اللاعب في الطاولة أصلاً', 'ALREADY_IN_TABLE');
    const invite: TableInvite = {
      id: crypto.randomUUID(), tableId: table.id, game: table.game,
      fromId: me.id, fromName: me.name, toId, createdAt: Date.now(), entryFee: table.entryFee,
    };
    invites.set(invite.id, invite);
    notifyChanged();
    deps.sendToUsers([toId], { type: 'game:invite', invite });
    res.status(201).json({ ok: true, invite });
  });

  app.get('/api/games/invites', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const now = Date.now();
    for (const [id, inv] of invites) if (now - inv.createdAt > 10 * 60 * 1000) invites.delete(id);
    res.json({ ok: true, invites: [...invites.values()].filter((i) => i.toId === me.id) });
  });

  app.post('/api/games/invites/:id/respond', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const invite = invites.get(req.params.id);
    if (!invite || invite.toId !== me.id) return fail(res, 404, 'الدعوة غير موجودة', 'INVITE_NOT_FOUND');
    invites.delete(invite.id);
    notifyChanged();
    if (!req.body?.accept) return res.json({ ok: true, declined: true });
    const table = tables.get(invite.tableId);
    if (!table || table.status !== 'waiting') return fail(res, 409, 'الطاولة لم تعد متاحة', 'TABLE_UNAVAILABLE');
    if (table.players.length >= table.maxPlayers) return fail(res, 409, 'الطاولة ممتلئة', 'TABLE_FULL');
    const elsewhere = [...tables.values()].some(
      (t) => t.id !== table.id && t.status !== 'finished' && t.players.some((p) => p.userId === me.id)
    );
    if (elsewhere) return fail(res, 409, 'أنت بالفعل في طاولة نشطة أخرى', 'ALREADY_IN_TABLE');
    table.players.push({ userId: me.id, name: me.name, seat: table.players.length, timeouts: 0 });
    table.spectators.delete(me.id);
    if (table.players.length >= table.maxPlayers) startTable(table);
    else broadcast(table);
    res.json({ ok: true, table: publicTable(table, me.id) });
  });

  // ─── Slice 14: 4-player single-elimination tournaments ────────────────
  const inActiveTournament = (userId: string) =>
    [...tournaments.values()].some((t) => (t.status === 'registration' || t.status === 'running')
      && t.entrants.some((e) => e.userId === userId));
  const inActiveTable = (userId: string) =>
    [...tables.values()].some((t) => t.status !== 'finished' && t.players.some((pl) => pl.userId === userId));

  app.get('/api/games/tournaments', auth, (_req: Request, res: Response) => {
    const list = [...tournaments.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30).map(publicTournament);
    res.json({ ok: true, tournaments: list });
  });

  app.post('/api/games/tournaments', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const game = String(req.body?.game || '') as TableGame;
    if (!TOURNAMENT_GAMES.includes(game)) {
      return fail(res, 400, 'البطولات للألعاب الفردية فقط (لودو، كيرم، سحق النجوم، دومينو، ورق الألوان، أوكي)', 'BAD_TOURNAMENT_GAME');
    }
    const entryFee = parseEntryFee(req.body?.entryFee);
    if (entryFee === null) return fail(res, 400, 'رسوم دخول غير صالحة (0 إلى 10 ملايين ذهبية)', 'BAD_ENTRY_FEE');
    const size = req.body?.size === undefined ? TOURNAMENT_SIZE : Number(req.body.size);
    if (size !== 4 && size !== 8) return fail(res, 400, 'حجم البطولة 4 أو 8 لاعبين فقط', 'BAD_TOURNAMENT_SIZE');
    if (inActiveTournament(me.id)) return fail(res, 409, 'أنت بالفعل في بطولة نشطة', 'ALREADY_IN_TOURNAMENT');
    if (inActiveTable(me.id)) return fail(res, 409, 'أنت بالفعل في طاولة نشطة', 'ALREADY_IN_TABLE');
    const t: Tournament = {
      id: crypto.randomUUID(), game, hostId: me.id, status: 'registration',
      entryFee, size: size as 4 | 8, entrants: [{ userId: me.id, name: me.name }], matches: [],
      championUserId: null, feesCharged: false, prizeSettled: false, refunded: false,
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    tournaments.set(t.id, t);
    broadcastTournament(t);
    res.status(201).json({ ok: true, tournament: publicTournament(t) });
  });

  app.post('/api/games/tournaments/:id/join', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const t = tournaments.get(req.params.id);
    if (!t) return fail(res, 404, 'البطولة غير موجودة', 'TOURNAMENT_NOT_FOUND');
    if (t.entrants.some((e) => e.userId === me.id)) return res.json({ ok: true, tournament: publicTournament(t) });
    if (t.status !== 'registration') return fail(res, 409, 'التسجيل مغلق في هذه البطولة', 'REGISTRATION_CLOSED');
    if (t.entrants.length >= t.size) return fail(res, 409, 'البطولة ممتلئة', 'TOURNAMENT_FULL');
    if (inActiveTournament(me.id)) return fail(res, 409, 'أنت بالفعل في بطولة نشطة', 'ALREADY_IN_TOURNAMENT');
    if (inActiveTable(me.id)) return fail(res, 409, 'أنت بالفعل في طاولة نشطة', 'ALREADY_IN_TABLE');
    t.entrants.push({ userId: me.id, name: me.name });
    broadcastTournament(t);
    res.json({ ok: true, tournament: publicTournament(t) });
  });

  app.post('/api/games/tournaments/:id/leave', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const t = tournaments.get(req.params.id);
    if (!t) return fail(res, 404, 'البطولة غير موجودة', 'TOURNAMENT_NOT_FOUND');
    if (t.status !== 'registration') return fail(res, 409, 'لا انسحاب بعد بدء البطولة — غادر مباراتك فتُحسب خسارة', 'ALREADY_STARTED');
    t.entrants = t.entrants.filter((e) => e.userId !== me.id);
    if (t.entrants.length === 0) {
      tournaments.delete(t.id);
      notifyChanged();
      return res.json({ ok: true, deleted: true });
    }
    if (t.hostId === me.id) t.hostId = t.entrants[0].userId;
    broadcastTournament(t);
    res.json({ ok: true, tournament: publicTournament(t) });
  });

  app.post('/api/games/tournaments/:id/start', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const t = tournaments.get(req.params.id);
    if (!t) return fail(res, 404, 'البطولة غير موجودة', 'TOURNAMENT_NOT_FOUND');
    if (t.hostId !== me.id) return fail(res, 403, 'منظم البطولة فقط يبدأها', 'HOST_ONLY');
    if (t.status !== 'registration') return fail(res, 409, 'البطولة بدأت بالفعل', 'ALREADY_STARTED');
    if (t.entrants.length < t.size) {
      return fail(res, 409, `البطولة تحتاج ${t.size} لاعبين (المسجلون ${t.entrants.length})`, 'NOT_ENOUGH_PLAYERS');
    }
    if (t.entrants.some((e) => inActiveTable(e.userId))) {
      return fail(res, 409, 'أحد اللاعبين في طاولة نشطة الآن', 'PLAYER_BUSY');
    }
    // Charge every entrant once, all-or-nothing, like table entry fees.
    if (t.entryFee > 0 && !t.feesCharged) {
      if (!deps.adjustGold) return fail(res, 402, 'رسوم البطولات غير مفعلة حالياً', 'ENTRY_FEE_FAILED');
      for (const e of t.entrants) {
        if ((deps.getUser(e.userId)?.gold ?? 0) < t.entryFee) {
          return fail(res, 402, `رصيد ${e.name} لا يكفي لرسوم البطولة`, 'ENTRY_FEE_FAILED');
        }
      }
      const charged: string[] = [];
      for (const e of t.entrants) {
        if (deps.adjustGold(e.userId, -t.entryFee, 'tournament-entry', t.id) === null) {
          for (const id of charged) deps.adjustGold(id, t.entryFee, 'tournament-refund', t.id);
          return fail(res, 402, 'تعذر خصم رسوم البطولة — أُعيد ما خُصم', 'ENTRY_FEE_FAILED');
        }
        charged.push(e.userId);
      }
      t.feesCharged = true;
    }
    t.status = 'running';
    // Standard seeding by registration order: 4 → 1×4, 2×3;
    // 8 → 1×8, 4×5, 2×7, 3×6 (quarter-finals).
    const seedPairs: Array<[number, number]> = t.size === 8
      ? [[0, 7], [3, 4], [1, 6], [2, 5]]
      : [[0, 3], [1, 2]];
    t.matches = seedPairs.map(([x, y]) => ({
      round: t.size === 8 ? 'quarter' as const : 'semi' as const,
      tableId: null,
      players: [t.entrants[x].userId, t.entrants[y].userId] as [string, string],
      winnerUserId: null, drawReplays: 0,
    }));
    for (const match of t.matches) createTournamentMatch(t, match);
    broadcastTournament(t);
    res.json({ ok: true, tournament: publicTournament(t) });
  });

  app.post('/api/games/tournaments/:id/cancel', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const t = tournaments.get(req.params.id);
    if (!t) return fail(res, 404, 'البطولة غير موجودة', 'TOURNAMENT_NOT_FOUND');
    if (t.hostId !== me.id) return fail(res, 403, 'منظم البطولة فقط يلغيها', 'HOST_ONLY');
    if (t.status === 'finished' || t.status === 'cancelled') {
      return fail(res, 409, 'البطولة منتهية أصلاً', 'ALREADY_FINISHED');
    }
    // Mark cancelled first so finishing match tables cannot advance it,
    // then refund every entrant exactly once if fees were charged.
    t.status = 'cancelled';
    if (t.feesCharged && !t.refunded && t.entryFee > 0 && deps.adjustGold) {
      t.refunded = true;
      for (const e of t.entrants) deps.adjustGold(e.userId, t.entryFee, 'tournament-refund', t.id);
    }
    for (const match of t.matches) {
      const table = match.tableId ? tables.get(match.tableId) : undefined;
      if (table && table.status === 'playing') finish(table, null, 'tournament-cancelled');
    }
    broadcastTournament(t);
    res.json({ ok: true, tournament: publicTournament(t) });
  });

  // ─── Weekly player ranking (persisted; resets each ISO week)
  app.get('/api/games/ranking/weekly', auth, (_req: Request, res: Response) => {
    const key = weekKey();
    const rows = key === weeklyKey ? [...weeklyScores.values()] : [];
    rows.sort((a, b) => b.points - a.points || b.wins - a.wins);
    res.json({ ok: true, week: key, ranking: rows.slice(0, 50) });
  });

  app.post('/api/games/tables/:id/action', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    if (table.status !== 'playing' || !table.state) {
      return fail(res, 409, 'المباراة ليست جارية', 'NOT_PLAYING');
    }
    const player = table.players.find((p) => p.userId === me.id);
    if (!player) return fail(res, 403, 'أنت لست لاعباً في هذه الطاولة', 'NOT_A_PLAYER');
    if (currentSeat(table) !== player.seat) {
      return fail(res, 403, 'ليس دورك الآن', 'NOT_YOUR_TURN');
    }
    const action = String(req.body?.action || '');

    if (table.game === 'ludo') {
      const s = table.state as LudoGameState;
      if (action === 'roll') {
        if (!s.awaitingRoll) return fail(res, 400, 'رميت النرد بالفعل، اختر حجراً', 'ILLEGAL_MOVE');
        ludoRoll(s);
      } else if (action === 'move') {
        const piece = Number(req.body?.piece);
        if (s.awaitingRoll || !ludoLegalMoves(s, player.seat).includes(piece)) {
          return fail(res, 400, 'حركة غير قانونية', 'ILLEGAL_MOVE');
        }
        ludoMove(s, piece);
      } else {
        return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      }
    } else if (table.game === 'carrom') {
      const s = table.state as CarromState;
      if (action !== 'shoot') return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      const strikerX = Number(req.body?.strikerX);
      const dx = Number(req.body?.dx);
      const dy = Number(req.body?.dy);
      const power = Number(req.body?.power);
      if (![strikerX, dx, dy, power].every(Number.isFinite) || power <= 0 || power > 1 || Math.hypot(dx, dy) < 4) {
        return fail(res, 400, 'تسديدة غير قانونية', 'ILLEGAL_MOVE');
      }
      // Seat 0 shoots up the board, seat 1 shoots down; reject backwards shots.
      if ((player.seat === 0 && dy >= 0) || (player.seat === 1 && dy <= 0)) {
        return fail(res, 400, 'اتجاه التسديدة غير قانوني', 'ILLEGAL_MOVE');
      }
      carromPlaceStriker(s, strikerX);
      carromShoot(s, dx, dy, power);
      // Authoritative simulation: run the whole shot on the server.
      for (let i = 0; i < 60 * 30 && carromStep(s, 1 / 60); i++) { /* settle */ }
      s.shooting = false;
    } else if (table.game === 'crush') {
      const s = table.state as CrushState;
      if (action !== 'swap') return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      const gain = crushSwap(s, Number(req.body?.a), Number(req.body?.b));
      if (gain < 0) return fail(res, 400, 'تبديل غير قانوني: لا مطابقة', 'ILLEGAL_MOVE');
    } else if (table.game === 'domino') {
      const s = table.state as DominoState;
      if (action === 'play') {
        const tile = req.body?.tile as DominoTile;
        const end = String(req.body?.end || 'left') as DominoEnd;
        if (end !== 'left' && end !== 'right') return fail(res, 400, 'طرف غير صالح', 'ILLEGAL_MOVE');
        if (!dominoPlay(s, player.seat, tile, end)) {
          return fail(res, 400, 'قطعة لا تناسب الطرف أو ليست في يدك', 'ILLEGAL_MOVE');
        }
      } else if (action === 'draw') {
        if (!dominoDraw(s, player.seat)) {
          return fail(res, 400, 'السحب متاح فقط عند عدم وجود قطعة مناسبة', 'ILLEGAL_MOVE');
        }
      } else if (action === 'pass') {
        if (!dominoPass(s, player.seat)) {
          return fail(res, 400, 'التمرير متاح فقط عند نفاد المخزون وعدم وجود قطعة مناسبة', 'ILLEGAL_MOVE');
        }
      } else {
        return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      }
    } else if (table.game === 'colors') {
      const s = table.state as ColorsState;
      if (action === 'play') {
        const chosen = req.body?.color === undefined ? undefined : Number(req.body.color);
        if (!colorsPlay(s, player.seat, Number(req.body?.cardId), chosen)) {
          return fail(res, 400, 'ورقة غير قانونية الآن', 'ILLEGAL_MOVE');
        }
      } else if (action === 'draw') {
        if (!colorsDraw(s, player.seat)) return fail(res, 400, 'لا يمكنك السحب الآن', 'ILLEGAL_MOVE');
      } else if (action === 'pass') {
        if (!colorsPass(s, player.seat)) return fail(res, 400, 'التمرير بعد السحب فقط', 'ILLEGAL_MOVE');
      } else {
        return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      }
    } else if (table.game === 'jackaroo') {
      const s = table.state as JackarooState;
      if (action === 'play') {
        if (!jackarooPlay(s, player.seat, Number(req.body?.cardId), Number(req.body?.marble), Boolean(req.body?.exit))) {
          return fail(res, 400, 'حركة غير قانونية: الخروج بآس/ملك فقط، ولا هبوط على حجر فريقك', 'ILLEGAL_MOVE');
        }
      } else if (action === 'discard') {
        if (!jackarooDiscard(s, player.seat, Number(req.body?.cardId))) {
          return fail(res, 400, 'الرمي متاح فقط عند عدم وجود حركة ممكنة', 'ILLEGAL_MOVE');
        }
      } else {
        return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      }
    } else if (table.game === 'okey') {
      const s = table.state as OkeyState;
      if (action === 'draw') {
        const from = req.body?.from === 'discard' ? 'discard' : 'pile';
        if (!okeyDraw(s, player.seat, from)) return fail(res, 400, 'لا يمكنك السحب الآن', 'ILLEGAL_MOVE');
      } else if (action === 'lay') {
        const groups = Array.isArray(req.body?.groups)
          ? (req.body.groups as unknown[]).map((g) => (Array.isArray(g) ? g.map(Number) : []))
          : [];
        if (okeyLayMelds(s, player.seat, groups) < 0) {
          return fail(res, 400, 'مجموعات غير صالحة أو الفتح أقل من 101 نقطة', 'ILLEGAL_MOVE');
        }
      } else if (action === 'discard') {
        if (!okeyDiscard(s, player.seat, Number(req.body?.tileId))) {
          return fail(res, 400, 'رمي غير قانوني الآن', 'ILLEGAL_MOVE');
        }
      } else {
        return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      }
    } else {
      const s = table.state as BalootState;
      if (action === 'bid') {
        if (!balootBid(s, player.seat, String(req.body?.bid || '') as BalootBid)) {
          return fail(res, 400, 'مزايدة غير قانونية الآن', 'ILLEGAL_MOVE');
        }
      } else if (action === 'play') {
        if (!balootPlay(s, player.seat, Number(req.body?.cardId))) {
          return fail(res, 400, 'ورقة غير قانونية: اتبع النوع أو اقطع بالحكم', 'ILLEGAL_MOVE');
        }
      } else {
        return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      }
    }

    player.timeouts = 0;
    if (!checkFinished(table)) {
      armTurnTimer(table);
      broadcast(table);
    }
    res.json({ ok: true, table: publicTable(table, me.id) });
  });
}

/** WebSocket hooks: subscribe to a table and restore seats on reconnect. */
export function handleGameWatch(userId: string | null, tableId: string): Record<string, unknown> | null {
  if (!userId) return null;
  const table = tables.get(tableId);
  if (!table) return null;
  const set = watchers.get(tableId) || new Set<string>();
  set.add(userId);
  watchers.set(tableId, set);
  return { type: 'game:table', table: publicTable(table, userId) };
}

export function tablesForUser(userId: string) {
  return [...tables.values()]
    .filter((t) => t.status !== 'finished' && t.players.some((p) => p.userId === userId))
    .map((t) => publicTable(t, userId));
}
