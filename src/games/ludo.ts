// ─── Ludo engine (pure logic, no React) ────────────────────────────────────
// Simplified rules (documented honestly):
//  • 4 players × 4 pieces. Roll a 6 to leave the base.
//  • Exact roll required to enter the finish (overshoot stays).
//  • Capture sends opponent pieces on the same non-safe cell back to base.
//  • Extra turn on rolling a 6, on capture, and on finishing a piece.
//  • No blockade (stacking) rule — pieces may share cells freely.
//  • Safe cells: the 4 start cells + 4 star cells.

export type LudoColor = 'red' | 'green' | 'yellow' | 'blue';
export type LudoSeatKind = 'human' | 'ai';
export type LudoMode = 'ai' | '2p' | 'online'; // vs computer, hot-seat, or real multiplayer (server-run)

export interface LudoSeat {
  color: LudoColor;
  name: string;
  kind: LudoSeatKind;
}

export interface LudoGameState {
  mode: LudoMode;
  seats: LudoSeat[];
  /** pieces[seatIdx][pieceIdx] = position: -1 base, 0..50 main, 51..55 home stretch, 56 finished */
  pieces: number[][];
  current: number;
  dice: number | null;
  awaitingRoll: boolean;
  consecutiveSixes: number;
  winner: number | null;
  log: string[];
  movesMade: number;
}

// 15×15 board, [col,row], main track clockwise from red start.
export const LUDO_MAIN_PATH: ReadonlyArray<readonly [number, number]> = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7],
  [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14],
  [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7],
  [14, 6], [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0],
  [6, 0],
];

export const LUDO_STARTS: Record<LudoColor, number> = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

export const LUDO_HOME_STRETCH: Record<LudoColor, ReadonlyArray<readonly [number, number]>> = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
};

export const LUDO_BASE_CELLS: Record<LudoColor, ReadonlyArray<readonly [number, number]>> = {
  red: [[1.6, 1.6], [3.9, 1.6], [1.6, 3.9], [3.9, 3.9]],
  green: [[1.6, 11.1], [3.9, 11.1], [1.6, 13.4], [3.9, 13.4]],
  yellow: [[11.1, 11.1], [13.4, 11.1], [11.1, 13.4], [13.4, 13.4]],
  blue: [[11.1, 1.6], [13.4, 1.6], [11.1, 3.9], [13.4, 3.9]],
};

export const LUDO_SAFE_CELLS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export const LUDO_COLOR_HEX: Record<LudoColor, string> = {
  red: '#ef4444',
  green: '#22c55e',
  yellow: '#eab308',
  blue: '#3b82f6',
};

export const LUDO_FINISHED = 56;

export function ludoCellOf(state: LudoGameState, seatIdx: number, pieceIdx: number): readonly [number, number] | null {
  const pos = state.pieces[seatIdx][pieceIdx];
  const seat = state.seats[seatIdx];
  if (pos === -1) return LUDO_BASE_CELLS[seat.color][pieceIdx];
  if (pos >= 51 && pos <= 55) return LUDO_HOME_STRETCH[seat.color][pos - 51];
  if (pos === LUDO_FINISHED) return [7, 7];
  const start = LUDO_STARTS[seat.color];
  return LUDO_MAIN_PATH[(start + pos) % 52];
}

export function ludoGlobalIndex(state: LudoGameState, seatIdx: number, pieceIdx: number): number | null {
  const pos = state.pieces[seatIdx][pieceIdx];
  if (pos < 0 || pos > 50) return null;
  return (LUDO_STARTS[state.seats[seatIdx].color] + pos) % 52;
}

function pushLog(state: LudoGameState, text: string) {
  state.log = [text, ...state.log].slice(0, 8);
}

export function createLudoGame(mode: LudoMode, humanNames: string[] = ['أنت', 'ضيف']): LudoGameState {
  const colors: LudoColor[] = ['red', 'green', 'yellow', 'blue'];
  const defaultNames = ['أحمر', 'أخضر', 'أصفر', 'أزرق'];
  const seats: LudoSeat[] = colors.map((color, i) => {
    const isHuman = mode === 'ai' ? i === 0 : i < 2;
    return {
      color,
      kind: isHuman ? 'human' : 'ai',
      name: isHuman ? humanNames[i] || defaultNames[i] : defaultNames[i] + ' 🤖',
    };
  });
  const state: LudoGameState = {
    mode,
    seats,
    pieces: seats.map(() => [-1, -1, -1, -1]),
    current: 0,
    dice: null,
    awaitingRoll: true,
    consecutiveSixes: 0,
    winner: null,
    log: ['🎲 بدأت جولة لودو جديدة — دور ' + seats[0].name],
    movesMade: 0,
  };
  return state;
}

/** Real-multiplayer match: 2–4 human seats, no AI. Colors spread around the board. */
export function createLudoMatch(playerNames: string[]): LudoGameState {
  const names = playerNames.slice(0, 4);
  const colorSets: Record<number, LudoColor[]> = {
    2: ['red', 'yellow'],
    3: ['red', 'green', 'yellow'],
    4: ['red', 'green', 'yellow', 'blue'],
  };
  const colors = colorSets[Math.max(2, names.length)] || colorSets[4];
  const seats: LudoSeat[] = colors.map((color, i) => ({
    color,
    kind: 'human',
    name: names[i] || `لاعب ${i + 1}`,
  }));
  return {
    mode: 'online',
    seats,
    pieces: seats.map(() => [-1, -1, -1, -1]),
    current: 0,
    dice: null,
    awaitingRoll: true,
    consecutiveSixes: 0,
    winner: null,
    log: ['🎲 بدأت مباراة لودو — دور ' + seats[0].name],
    movesMade: 0,
  };
}

export function ludoLegalMoves(state: LudoGameState, seatIdx: number): number[] {
  if (state.dice == null || state.winner != null) return [];
  const dice = state.dice;
  const moves: number[] = [];
  state.pieces[seatIdx].forEach((pos, pieceIdx) => {
    if (pos === LUDO_FINISHED) return;
    if (pos === -1) {
      if (dice === 6) moves.push(pieceIdx);
      return;
    }
    if (pos + dice <= LUDO_FINISHED) moves.push(pieceIdx);
  });
  return moves;
}

function nextSeat(state: LudoGameState, extraTurn: boolean) {
  if (!extraTurn) {
    state.current = (state.current + 1) % state.seats.length;
    state.consecutiveSixes = 0;
  } else if (state.dice === 6) {
    state.consecutiveSixes += 1;
  }
  state.dice = null;
  state.awaitingRoll = true;
}

export function ludoRoll(state: LudoGameState): LudoGameState {
  if (!state.awaitingRoll || state.winner != null) return state;
  const dice = 1 + Math.floor(Math.random() * 6);
  state.dice = dice;
  state.awaitingRoll = false;
  state.movesMade += 1;
  const seat = state.seats[state.current];
  pushLog(state, `${seat.name} رمى ${dice} 🎲`);
  const moves = ludoLegalMoves(state, state.current);
  if (moves.length === 0) {
    pushLog(state, `لا توجد حركة متاحة لـ ${seat.name}`);
    // Three consecutive sixes forfeit the move (simplified rule).
    if (dice === 6 && state.consecutiveSixes >= 2) {
      pushLog(state, `ثلاثة أرقام 6 متتالية! ضاع الدور على ${seat.name}`);
      state.consecutiveSixes = 0;
      nextSeat(state, false);
    } else {
      nextSeat(state, dice === 6);
    }
  } else if (seat.kind === 'ai') {
    // slight delay feel handled by the UI layer; engine moves immediately
    const pick = ludoAiPick(state, state.current, moves);
    ludoMove(state, pick);
  }
  return state;
}

export function ludoMove(state: LudoGameState, pieceIdx: number): LudoGameState {
  if (state.dice == null || state.winner != null) return state;
  const seatIdx = state.current;
  const seat = state.seats[seatIdx];
  const dice = state.dice;
  const pos = state.pieces[seatIdx][pieceIdx];
  let extraTurn = dice === 6;
  let captured = false;
  let finishedPiece = false;

  if (pos === -1) {
    state.pieces[seatIdx][pieceIdx] = 0;
    pushLog(state, `${seat.name} أخرج حجراً إلى الساحة`);
  } else {
    const next = pos + dice;
    state.pieces[seatIdx][pieceIdx] = next;
    if (next === LUDO_FINISHED) {
      finishedPiece = true;
      extraTurn = true;
      pushLog(state, `🏁 ${seat.name} أنهى حجراً!`);
    }
  }

  // capture check on the main track
  const newPos = state.pieces[seatIdx][pieceIdx];
  if (newPos >= 0 && newPos <= 50) {
    const g = ludoGlobalIndex(state, seatIdx, pieceIdx);
    if (g != null && !LUDO_SAFE_CELLS.has(g)) {
      state.seats.forEach((otherSeat, otherIdx) => {
        if (otherIdx === seatIdx) return;
        state.pieces[otherIdx].forEach((otherPos, otherPiece) => {
          if (otherPos >= 0 && otherPos <= 50 && ludoGlobalIndex(state, otherIdx, otherPiece) === g) {
            state.pieces[otherIdx][otherPiece] = -1;
            captured = true;
            pushLog(state, `💥 ${seat.name} أسر حجر ${otherSeat.name}!`);
          }
        });
      });
    }
  }
  if (captured) extraTurn = true;

  // win check
  if (state.pieces[seatIdx].every((p) => p === LUDO_FINISHED)) {
    state.winner = seatIdx;
    pushLog(state, `🏆 ${seat.name} فاز بجولة اللودو!`);
    state.dice = null;
    return state;
  }

  // three consecutive sixes forfeit
  if (dice === 6 && state.consecutiveSixes >= 2) {
    pushLog(state, `ثلاثة أرقام 6 متتالية! ضاع الدور على ${seat.name}`);
    state.consecutiveSixes = 0;
    nextSeat(state, false);
    return state;
  }

  nextSeat(state, extraTurn);
  return state;
}

function ludoAiPick(state: LudoGameState, seatIdx: number, moves: number[]): number {
  const dice = state.dice ?? 1;
  const start = LUDO_STARTS[state.seats[seatIdx].color];
  let best = moves[0];
  let bestScore = -Infinity;
  for (const pieceIdx of moves) {
    const pos = state.pieces[seatIdx][pieceIdx];
    let score = Math.random() * 2;
    if (pos === -1) score += 30; // leave base
    else {
      const next = pos + dice;
      if (next === LUDO_FINISHED) score += 80; // finish
      const g = (start + next) % 52;
      if (next <= 50) {
        if (LUDO_SAFE_CELLS.has(g)) score += 25;
        // capture?
        state.seats.forEach((s, si) => {
          if (si === seatIdx) return;
          state.pieces[si].forEach((p, pi) => {
            if (p >= 0 && p <= 50 && ludoGlobalIndex(state, si, pi) === g && !LUDO_SAFE_CELLS.has(g)) score += 60;
          });
        });
        score += next * 0.4; // prefer advancing furthest
      } else {
        score += 40; // home stretch
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = pieceIdx;
    }
  }
  return best;
}
