// ─── دومينو جماعي (pure logic, server-authoritative) ───────────────────────
// Double-six set (28 tiles), 2–4 players. Deal: 2p→7, 3p→6, 4p→5, the rest
// is the boneyard. Holder of the highest double opens with it (heaviest tile
// if no double was dealt). Play on either open end; draw from the boneyard
// while you have no playable tile; pass only when the boneyard is empty.
// Win by emptying your hand, or by lowest pip total when the game blocks.
// Hands and the boneyard are private: dominoView() exposes only the
// viewer's own tiles plus everyone else's counts.

export type DominoTile = [number, number];
export type DominoEnd = 'left' | 'right';

export interface DominoState {
  players: number;
  hands: DominoTile[][];
  boneyard: DominoTile[];
  /** Oriented chain: board[i][1] === board[i+1][0]. */
  board: DominoTile[];
  current: number;
  winner: number | 'draw' | null;
  winScore: number;
  passStreak: number;
  /** Opening tile the starter must play first (public information). */
  mustPlay: DominoTile | null;
  log: string[];
}

export interface DominoMove {
  tile: DominoTile;
  end: DominoEnd;
}

export interface DominoView {
  players: number;
  myHand: DominoTile[];
  handCounts: number[];
  boneyardCount: number;
  board: DominoTile[];
  leftEnd: number | null;
  rightEnd: number | null;
  current: number;
  winner: number | 'draw' | null;
  winScore: number;
  mustPlay: DominoTile | null;
  /** Legal moves for the viewer (empty unless it is their turn). */
  legalMoves: DominoMove[];
  canDraw: boolean;
  canPass: boolean;
  log: string[];
}

const HAND_SIZE: Record<number, number> = { 2: 7, 3: 6, 4: 5 };

function shuffledTiles(): DominoTile[] {
  const tiles: DominoTile[] = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) tiles.push([a, b]);
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  }
  return tiles;
}

const pips = (hand: DominoTile[]) => hand.reduce((sum, t) => sum + t[0] + t[1], 0);
const sameTile = (a: DominoTile, b: DominoTile) =>
  (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);

export function createDominoGame(players: number): DominoState {
  const count = Math.min(4, Math.max(2, players));
  const tiles = shuffledTiles();
  const hands: DominoTile[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < HAND_SIZE[count] * count; i++) hands[i % count].push(tiles.pop()!);

  // Starter: highest double, else heaviest tile.
  let starter = 0;
  let opening: DominoTile | null = null;
  for (let d = 6; d >= 0 && !opening; d--) {
    const seat = hands.findIndex((h) => h.some((t) => t[0] === d && t[1] === d));
    if (seat >= 0) { starter = seat; opening = [d, d]; }
  }
  if (!opening) {
    let best = -1;
    hands.forEach((h, seat) => h.forEach((t) => {
      if (t[0] + t[1] > best) { best = t[0] + t[1]; starter = seat; opening = t; }
    }));
  }

  return {
    players: count,
    hands,
    boneyard: tiles,
    board: [],
    current: starter,
    winner: null,
    winScore: 0,
    passStreak: 0,
    mustPlay: opening,
    log: ['🁢 بدأت مباراة الدومينو'],
  };
}

export function dominoLegalMoves(state: DominoState, seat: number): DominoMove[] {
  if (state.winner != null || seat !== state.current) return [];
  const hand = state.hands[seat] || [];
  if (state.board.length === 0) {
    const tiles = state.mustPlay ? hand.filter((t) => sameTile(t, state.mustPlay!)) : hand;
    return tiles.map((tile) => ({ tile, end: 'left' as DominoEnd }));
  }
  const left = state.board[0][0];
  const right = state.board[state.board.length - 1][1];
  const moves: DominoMove[] = [];
  for (const tile of hand) {
    if (tile[0] === left || tile[1] === left) moves.push({ tile, end: 'left' });
    if (right !== left && (tile[0] === right || tile[1] === right)) moves.push({ tile, end: 'right' });
  }
  return moves;
}

function advance(state: DominoState) {
  state.current = (state.current + 1) % state.players;
}

/** Play a tile on an end. Returns false when illegal (no mutation). */
export function dominoPlay(state: DominoState, seat: number, tile: DominoTile, end: DominoEnd): boolean {
  if (!Array.isArray(tile) || tile.length !== 2) return false;
  const legal = dominoLegalMoves(state, seat);
  // When both ends show the same value only 'left' is listed; accept either.
  const endsEqual = state.board.length > 0 &&
    state.board[0][0] === state.board[state.board.length - 1][1];
  const move = legal.find((m) => sameTile(m.tile, tile) && (m.end === end || endsEqual));
  if (!move) return false;

  const hand = state.hands[seat];
  hand.splice(hand.findIndex((t) => sameTile(t, tile)), 1);
  const [a, b] = move.tile;
  if (state.board.length === 0) {
    state.board.push([a, b]);
    state.mustPlay = null;
  } else if (move.end === 'left') {
    const open = state.board[0][0];
    state.board.unshift(a === open ? [b, a] : [a, b]);
  } else {
    const open = state.board[state.board.length - 1][1];
    state.board.push(a === open ? [a, b] : [b, a]);
  }
  state.passStreak = 0;
  state.log = [`🁢 لُعبت [${a}|${b}]`, ...state.log].slice(0, 8);

  if (hand.length === 0) {
    state.winner = seat;
    state.winScore = state.hands.reduce((sum, h, i) => (i === seat ? sum : sum + pips(h)), 0);
    state.log = [`🏆 خرجت كل القطع! +${state.winScore} نقطة`, ...state.log].slice(0, 8);
    return true;
  }
  advance(state);
  return true;
}

/** Draw one tile from the boneyard. Legal only with no playable tile. */
export function dominoDraw(state: DominoState, seat: number): boolean {
  if (state.winner != null || seat !== state.current) return false;
  if (state.boneyard.length === 0 || dominoLegalMoves(state, seat).length > 0) return false;
  state.hands[seat].push(state.boneyard.pop()!);
  state.log = ['🁢 سحب قطعة من المخزون', ...state.log].slice(0, 8);
  return true;
}

/** Pass. Legal only with no playable tile and an empty boneyard. */
export function dominoPass(state: DominoState, seat: number): boolean {
  if (state.winner != null || seat !== state.current) return false;
  if (state.boneyard.length > 0 || dominoLegalMoves(state, seat).length > 0) return false;
  state.passStreak += 1;
  state.log = ['⏭️ تمرير — لا قطعة مناسبة', ...state.log].slice(0, 8);
  if (state.passStreak >= state.players) {
    // Blocked game: lowest pip total wins; a tie for lowest is a draw.
    const sums = state.hands.map(pips);
    const min = Math.min(...sums);
    const leaders = sums.map((s, i) => (s === min ? i : -1)).filter((i) => i >= 0);
    state.winner = leaders.length === 1 ? leaders[0] : 'draw';
    state.winScore = sums.reduce((a, b) => a + b, 0) - min;
    state.log = ['🔒 أُغلقت اللعبة — الحسم بمجموع النقاط', ...state.log].slice(0, 8);
    return true;
  }
  advance(state);
  return true;
}

/** Safe automatic action for turn timeouts: play, else draw, else pass. */
export function dominoAutoAct(state: DominoState) {
  if (state.winner != null) return;
  for (let guard = 0; guard < 40 && state.winner == null; guard++) {
    const moves = dominoLegalMoves(state, state.current);
    if (moves.length) {
      // Prefer shedding the heaviest tile.
      const best = [...moves].sort((x, y) => y.tile[0] + y.tile[1] - (x.tile[0] + x.tile[1]))[0];
      dominoPlay(state, state.current, best.tile, best.end);
      return;
    }
    if (state.boneyard.length) { dominoDraw(state, state.current); continue; }
    dominoPass(state, state.current);
    return;
  }
}

/** Per-viewer state: own hand only; spectators (seat null) see no hands. */
export function dominoView(state: DominoState, seat: number | null): DominoView {
  const mine = seat != null && seat === state.current && state.winner == null;
  const legalMoves = mine ? dominoLegalMoves(state, seat) : [];
  return {
    players: state.players,
    myHand: seat != null ? state.hands[seat].map((t) => [...t] as DominoTile) : [],
    handCounts: state.hands.map((h) => h.length),
    boneyardCount: state.boneyard.length,
    board: state.board.map((t) => [...t] as DominoTile),
    leftEnd: state.board.length ? state.board[0][0] : null,
    rightEnd: state.board.length ? state.board[state.board.length - 1][1] : null,
    current: state.current,
    winner: state.winner,
    winScore: state.winScore,
    mustPlay: state.mustPlay,
    legalMoves,
    canDraw: mine && legalMoves.length === 0 && state.boneyard.length > 0,
    canPass: mine && legalMoves.length === 0 && state.boneyard.length === 0,
    log: state.log,
  };
}
