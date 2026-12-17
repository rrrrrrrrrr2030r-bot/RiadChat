// ─── Phase 3 slice 1: server-authoritative multiplayer game tables ────────
// Generic table lifecycle (waiting → playing → finished) shared by Ludo,
// Carrom and Star Crush. The server owns the engine state; clients only send
// intents (roll / move / shoot / swap) and every intent is validated against
// the rules, so a tampered client cannot move out of turn or cheat physics.
// Tables live in memory (like Phase 2 room grants); persistence arrives with
// the relational migration. A server restart ends open tables.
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

export type TableGame = 'ludo' | 'carrom' | 'crush';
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
  state: LudoGameState | CarromState | CrushState | null;
  winnerUserId: string | null;
  finishReason: string | null;
}

export interface MultiplayerDeps {
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  getUser: (userId: string) => { id: string; name: string } | undefined;
  isOnline: (userId: string) => boolean;
  /** Send a JSON frame to every open socket of the given users. */
  sendToUsers: (userIds: string[], payload: Record<string, unknown>) => void;
}

const MAX_PLAYERS: Record<TableGame, number> = { ludo: 4, carrom: 2, crush: 2 };
const TURN_TIMEOUT_MS = Math.max(1000, Number(process.env.GAME_TURN_TIMEOUT_MS) || 45_000);
const MAX_TIMEOUTS = 3;
const TABLE_TTL_MS = 2 * 60 * 60 * 1000;

const tables = new Map<string, GameTable>();
/** tableId → userIds subscribed over WebSocket (players + spectators). */
const watchers = new Map<string, Set<string>>();

let deps: MultiplayerDeps;

function currentSeat(table: GameTable): number | null {
  if (table.status !== 'playing' || !table.state) return null;
  if (table.game === 'ludo') return (table.state as LudoGameState).current;
  if (table.game === 'carrom') return (table.state as CarromState).turn === 'player' ? 0 : 1;
  return (table.state as CrushState).current;
}

function publicTable(table: GameTable) {
  return {
    id: table.id,
    game: table.game,
    hostId: table.hostId,
    status: table.status,
    maxPlayers: table.maxPlayers,
    players: table.players.map((p) => ({ ...p, connected: deps.isOnline(p.userId) })),
    spectatorCount: table.spectators.size,
    currentSeat: currentSeat(table),
    turnDeadline: table.turnDeadline,
    state: table.state,
    winnerUserId: table.winnerUserId,
    finishReason: table.finishReason,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };
}

function broadcast(table: GameTable) {
  table.updatedAt = Date.now();
  const recipients = new Set<string>([
    ...table.players.map((p) => p.userId),
    ...table.spectators,
    ...(watchers.get(table.id) || []),
  ]);
  deps.sendToUsers([...recipients], { type: 'game:table', table: publicTable(table) });
}

function armTurnTimer(table: GameTable) {
  table.turnDeadline = table.status === 'playing' ? Date.now() + TURN_TIMEOUT_MS : null;
}

function finish(table: GameTable, winnerUserId: string | null, reason: string) {
  table.status = 'finished';
  table.winnerUserId = winnerUserId;
  table.finishReason = reason;
  table.turnDeadline = null;
  broadcast(table);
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
  } else {
    const s = table.state as CrushState;
    if (s.winner != null) {
      finish(table, s.winner === 'draw' ? null : table.players[s.winner]?.userId ?? null, s.winner === 'draw' ? 'draw' : 'win');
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
  } else {
    crushPass(table.state as CrushState);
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
      continue;
    }
    if (table.status === 'playing' && table.turnDeadline && now >= table.turnDeadline) {
      autoAct(table);
    }
  }
}, 1000).unref();

function fail(res: Response, status: number, error: string, code: string) {
  res.status(status).json({ ok: false, error, code });
}

export function registerMultiplayerGames(app: Express, d: MultiplayerDeps) {
  deps = d;
  const auth = d.requireAuth as never;

  app.get('/api/games/tables', auth, (req: Request, res: Response) => {
    const game = String(req.query.game || '');
    const list = [...tables.values()]
      .filter((t) => !game || t.game === game)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 50)
      .map(publicTable);
    res.json({ ok: true, tables: list });
  });

  app.post('/api/games/tables', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const game = String(req.body?.game || '') as TableGame;
    if (!['ludo', 'carrom', 'crush'].includes(game)) {
      return fail(res, 400, 'لعبة غير معروفة', 'BAD_GAME');
    }
    const already = [...tables.values()].some(
      (t) => t.status !== 'finished' && t.players.some((p) => p.userId === me.id)
    );
    if (already) return fail(res, 409, 'أنت بالفعل في طاولة نشطة', 'ALREADY_IN_TABLE');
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
      finishReason: null,
    };
    tables.set(table.id, table);
    broadcast(table);
    res.status(201).json({ ok: true, table: publicTable(table) });
  });

  app.get('/api/games/tables/:id', auth, (req: Request, res: Response) => {
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    res.json({ ok: true, table: publicTable(table) });
  });

  app.post('/api/games/tables/:id/join', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    if (table.players.some((p) => p.userId === me.id)) {
      return res.json({ ok: true, table: publicTable(table), role: 'player' });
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
      return res.json({ ok: true, table: publicTable(table), role: 'player' });
    }
    table.spectators.add(me.id);
    broadcast(table);
    res.json({ ok: true, table: publicTable(table), role: 'spectator' });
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
        return res.json({ ok: true, deleted: true });
      }
      if (table.hostId === me.id) table.hostId = table.players[0].userId;
    } else if (wasPlayer && table.status === 'playing' && table.players.length === 2) {
      const other = table.players.find((p) => p.userId !== me.id);
      return finish(table, other?.userId ?? null, 'forfeit-leave'), res.json({ ok: true, table: publicTable(table) });
    }
    broadcast(table);
    res.json({ ok: true, table: publicTable(table) });
  });

  app.post('/api/games/tables/:id/start', auth, (req: Request, res: Response) => {
    const me = (req as Request & { authUser: { id: string; name: string } }).authUser;
    const table = tables.get(req.params.id);
    if (!table) return fail(res, 404, 'الطاولة غير موجودة', 'TABLE_NOT_FOUND');
    if (table.hostId !== me.id) return fail(res, 403, 'المضيف فقط يبدأ المباراة', 'HOST_ONLY');
    if (table.status !== 'waiting') return fail(res, 409, 'المباراة بدأت بالفعل', 'ALREADY_STARTED');
    if (table.players.length < 2) return fail(res, 409, 'يلزم لاعبان على الأقل', 'NOT_ENOUGH_PLAYERS');
    table.state =
      table.game === 'ludo'
        ? createLudoMatch(table.players.map((p) => p.name))
        : table.game === 'carrom'
          ? createCarromGame()
          : createCrushGame();
    table.status = 'playing';
    armTurnTimer(table);
    broadcast(table);
    res.json({ ok: true, table: publicTable(table) });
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
    } else {
      const s = table.state as CrushState;
      if (action !== 'swap') return fail(res, 400, 'إجراء غير معروف', 'BAD_ACTION');
      const gain = crushSwap(s, Number(req.body?.a), Number(req.body?.b));
      if (gain < 0) return fail(res, 400, 'تبديل غير قانوني: لا مطابقة', 'ILLEGAL_MOVE');
    }

    player.timeouts = 0;
    if (!checkFinished(table)) {
      armTurnTimer(table);
      broadcast(table);
    }
    res.json({ ok: true, table: publicTable(table) });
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
  return { type: 'game:table', table: publicTable(table) };
}

export function tablesForUser(userId: string) {
  return [...tables.values()]
    .filter((t) => t.status !== 'finished' && t.players.some((p) => p.userId === userId))
    .map(publicTable);
}
