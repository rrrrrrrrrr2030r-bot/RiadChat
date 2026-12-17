// ─── «سحق النجوم» Star Crush (pure logic, original Riad Chat identity) ─────
// Turn-based match-3 duel on a shared board:
//  • Two players alternate swaps of adjacent tiles.
//  • A swap that creates no match of 3+ is illegal and rejected.
//  • Matches cascade with gravity and refill; deeper cascades score more.
//  • Each player gets a fixed number of turns; highest score wins.

export const CRUSH_SIZE = 8;
export const CRUSH_KINDS = 5;
export const CRUSH_TURNS_EACH = 12;

export interface CrushState {
  board: number[]; // row-major, values 0..CRUSH_KINDS-1
  scores: [number, number];
  turnsLeft: [number, number];
  current: 0 | 1;
  winner: 0 | 1 | 'draw' | null;
  lastGain: number;
  log: string[];
}

const idx = (r: number, c: number) => r * CRUSH_SIZE + c;
const randTile = () => Math.floor(Math.random() * CRUSH_KINDS);

function findMatches(board: number[]): Set<number> {
  const matched = new Set<number>();
  for (let r = 0; r < CRUSH_SIZE; r++) {
    for (let c = 0; c < CRUSH_SIZE; c++) {
      const v = board[idx(r, c)];
      if (c + 2 < CRUSH_SIZE && board[idx(r, c + 1)] === v && board[idx(r, c + 2)] === v) {
        matched.add(idx(r, c)); matched.add(idx(r, c + 1)); matched.add(idx(r, c + 2));
      }
      if (r + 2 < CRUSH_SIZE && board[idx(r + 1, c)] === v && board[idx(r + 2, c)] === v) {
        matched.add(idx(r, c)); matched.add(idx(r + 1, c)); matched.add(idx(r + 2, c));
      }
    }
  }
  return matched;
}

function freshBoard(): number[] {
  const board = new Array(CRUSH_SIZE * CRUSH_SIZE).fill(0);
  for (let r = 0; r < CRUSH_SIZE; r++) {
    for (let c = 0; c < CRUSH_SIZE; c++) {
      let v = randTile();
      while (
        (c >= 2 && board[idx(r, c - 1)] === v && board[idx(r, c - 2)] === v) ||
        (r >= 2 && board[idx(r - 1, c)] === v && board[idx(r - 2, c)] === v)
      ) v = randTile();
      board[idx(r, c)] = v;
    }
  }
  return board;
}

export function createCrushGame(): CrushState {
  return {
    board: freshBoard(),
    scores: [0, 0],
    turnsLeft: [CRUSH_TURNS_EACH, CRUSH_TURNS_EACH],
    current: 0,
    winner: null,
    lastGain: 0,
    log: ['⭐ بدأت مباراة سحق النجوم'],
  };
}

/** Returns points gained, or -1 when the swap is illegal. Mutates on success. */
export function crushSwap(state: CrushState, a: number, b: number): number {
  if (state.winner != null) return -1;
  const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < CRUSH_SIZE * CRUSH_SIZE;
  if (!inRange(a) || !inRange(b) || a === b) return -1;
  const ra = Math.floor(a / CRUSH_SIZE), ca = a % CRUSH_SIZE;
  const rb = Math.floor(b / CRUSH_SIZE), cb = b % CRUSH_SIZE;
  if (Math.abs(ra - rb) + Math.abs(ca - cb) !== 1) return -1;

  const board = [...state.board];
  [board[a], board[b]] = [board[b], board[a]];
  if (findMatches(board).size === 0) return -1;

  let gain = 0;
  let cascade = 1;
  for (;;) {
    const matched = findMatches(board);
    if (matched.size === 0) break;
    gain += matched.size * 10 * cascade;
    matched.forEach((i) => { board[i] = -1; });
    for (let c = 0; c < CRUSH_SIZE; c++) {
      const column: number[] = [];
      for (let r = CRUSH_SIZE - 1; r >= 0; r--) {
        if (board[idx(r, c)] !== -1) column.push(board[idx(r, c)]);
      }
      for (let r = CRUSH_SIZE - 1; r >= 0; r--) {
        board[idx(r, c)] = column.length ? column.shift()! : randTile();
      }
    }
    cascade += 1;
    if (cascade > 20) break;
  }

  state.board = board;
  state.scores[state.current] += gain;
  state.lastGain = gain;
  state.turnsLeft[state.current] -= 1;
  state.log = [`⭐ +${gain} نقطة`, ...state.log].slice(0, 8);
  if (state.turnsLeft[0] <= 0 && state.turnsLeft[1] <= 0) {
    state.winner = state.scores[0] === state.scores[1] ? 'draw' : state.scores[0] > state.scores[1] ? 0 : 1;
  } else {
    state.current = state.current === 0 ? 1 : 0;
    if (state.turnsLeft[state.current] <= 0) state.current = state.current === 0 ? 1 : 0;
  }
  return gain;
}

/** Pass the current player's turn (timeout / forfeit handling). */
export function crushPass(state: CrushState) {
  if (state.winner != null) return;
  state.turnsLeft[state.current] -= 1;
  state.lastGain = 0;
  if (state.turnsLeft[0] <= 0 && state.turnsLeft[1] <= 0) {
    state.winner = state.scores[0] === state.scores[1] ? 'draw' : state.scores[0] > state.scores[1] ? 0 : 1;
  } else {
    state.current = state.current === 0 ? 1 : 0;
  }
}
