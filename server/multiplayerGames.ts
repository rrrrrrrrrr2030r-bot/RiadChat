// ─── Phase 3: server-authoritative multiplayer game tables ────────────────
// Generic table lifecycle (waiting → playing → finished) shared by Ludo,
// Carrom, Star Crush, Domino, «ورق الألوان» and Baloot. The server owns the
// engine state; clients only send intents and every intent is validated
// against the rules, so a tampered client cannot move out of turn or cheat.
// Hidden-information games (domino / colors / baloot) are serialised
// per viewer: a player receives only their own hand plus everyone else's
// hand counts, and spectators receive no hands at all — broadcasts and HTTP
// responses are built individually for each recipient.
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

export type TableGame = 'ludo' | 'carrom' | 'crush' | 'domino' | 'colors' | 'baloot';
const TABLE_GAMES: TableGame[] = ['ludo', 'carrom', 'crush', 'domino', 'colors', 'baloot'];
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
  state: LudoGameState | CarromState | CrushState | DominoState | ColorsState | BalootState | null;
  winnerUserId: string | null;
  /** Baloot only: winning team (seats 0+2 = team 0, seats 1+3 = team 1). */
  winnerTeam: number | null;
  finishReason: string | null;
}

export interface MultiplayerDeps {
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  getUser: (userId: string) => { id: string; name: string } | undefined;
  isOnline: (userId: string) => boolean;
  /** Send a JSON frame to every open socket of the given users. */
  sendToUsers: (userIds: string[], payload: Record<string, unknown>) => void;
}

const MAX_PLAYERS: Record<TableGame, number> = {
  ludo: 4, carrom: 2, crush: 2, domino: 4, colors: 4, baloot: 4,
};
const MIN_PLAYERS: Record<TableGame, number> = {
  ludo: 2, carrom: 2, crush: 2, domino: 2, colors: 2, baloot: 4,
};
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
  // crush / domino / colors / baloot all track the seat to act as `current`.
  return (table.state as CrushState | DominoState | ColorsState | BalootState).current;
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
  // Per-recipient frames so each player sees only their own hand.
  for (const userId of recipients) {
    deps.sendToUsers([userId], { type: 'game:table', table: publicTable(table, userId) });
  }
}

function armTurnTimer(table: GameTable) {
  table.turnDeadline = table.status === 'playing' ? Date.now() + TURN_TIMEOUT_MS : null;
}

function finish(table: GameTable, winnerUserId: string | null, reason: string, winnerTeam: number | null = null) {
  table.status = 'finished';
  table.winnerUserId = winnerUserId;
  table.winnerTeam = winnerTeam;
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
  if (player && player.timeouts >= MAX_TIMEOUTS && table.game === 'baloot') {
    finish(table, null, 'forfeit-timeouts', 1 - balootTeamOf(player.seat));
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
        return res.json({ ok: true, deleted: true });
      }
      if (table.hostId === me.id) table.hostId = table.players[0].userId;
    } else if (wasPlayer && table.status === 'playing' && table.players.length === 2) {
      const other = table.players.find((p) => p.userId !== me.id);
      return finish(table, other?.userId ?? null, 'forfeit-leave'), res.json({ ok: true, table: publicTable(table, me.id) });
    } else if (wasPlayer && table.status === 'playing' && table.game === 'baloot') {
      // A team game cannot continue 3-handed: the other team wins.
      const leaver = table.players.find((p) => p.userId === me.id)!;
      return finish(table, null, 'forfeit-leave', 1 - balootTeamOf(leaver.seat)),
        res.json({ ok: true, table: publicTable(table, me.id) });
    } else if (wasPlayer && table.status === 'playing' && (table.game === 'domino' || table.game === 'colors')) {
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
        table.game === 'baloot' ? 'البلوت يحتاج 4 لاعبين (فريقان)' : 'يلزم لاعبان على الأقل',
        'NOT_ENOUGH_PLAYERS'
      );
    }
    table.state =
      table.game === 'ludo'
        ? createLudoMatch(table.players.map((p) => p.name))
        : table.game === 'carrom'
          ? createCarromGame()
          : table.game === 'crush'
            ? createCrushGame()
            : table.game === 'domino'
              ? createDominoGame(table.players.length)
              : table.game === 'colors'
                ? createColorsGame(table.players.length)
                : createBalootGame();
    table.status = 'playing';
    armTurnTimer(table);
    broadcast(table);
    res.json({ ok: true, table: publicTable(table, me.id) });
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
