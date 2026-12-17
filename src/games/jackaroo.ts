// ─── جاكارو جماعي (pure logic, server-authoritative) ──────────────────────
// 4 players, partners opposite (seats 0+2 vs 1+3), 4 marbles each, standard
// 52-card deck, 4 cards per hand, redealt when all hands empty.
// Documented basic rules implemented here:
//   • A marble leaves base only with Ace or King (to the entry cell).
//   • Number cards move a marble that many cells (J=11, Q=12, K=13 or exit,
//     A=1 or exit); 4 moves backwards 4 (never out of base/home column).
//   • Landing on an opponent marble captures it back to base, except on
//     safe cells (the four entry cells). Own/partner marbles block landing.
//   • After a full lap the marble enters its home column (4 cells) and then
//     finishes; exact roll needed to finish, overshoot is illegal.
//   • No legal move → discard a card and pass. First team to finish all
//     8 marbles wins.
// Simplifications (declared): 7 moves a single marble 7 (no split), 5 does
// not move opponent marbles, no extra turn on capture/finish, no burning
// (حرق) rule for passing through a marble in its entry cell.
// Hands are private: jackarooView() exposes only the viewer's cards.

export interface JackarooCard { id: number; rank: string; suit: number }
export const JACKAROO_SUITS = ['♠️', '♥️', '♦️', '♣️'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const JACKAROO_TRACK = 64; // loop cells
export const JACKAROO_HOME = 4; // home-column cells after the lap
export const JACKAROO_FINISH = JACKAROO_TRACK + JACKAROO_HOME; // progress 68 = done
export const jackarooTeamOf = (seat: number) => seat % 2;
export const jackarooEntry = (seat: number) => seat * 16;
export const JACKAROO_SAFE = new Set([0, 16, 32, 48]);

export interface JackarooState {
  /** marbles[seat][i]: -1 base, 0..63 loop progress, 64..67 home, 68 done */
  marbles: number[][];
  hands: JackarooCard[][];
  deck: JackarooCard[];
  discard: JackarooCard[];
  current: number;
  winnerTeam: number | null;
  log: string[];
}

export interface JackarooMove { cardId: number; marble: number; exit: boolean }

export interface JackarooView {
  marbles: number[][];
  myHand: JackarooCard[];
  handCounts: number[];
  deckCount: number;
  topDiscard: JackarooCard | null;
  current: number;
  winnerTeam: number | null;
  legalMoves: JackarooMove[];
  log: string[];
}

function shuffledDeck(): JackarooCard[] {
  const deck: JackarooCard[] = [];
  let id = 0;
  for (let suit = 0; suit < 4; suit++) for (const rank of RANKS) deck.push({ id: id++, rank, suit });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function deal(state: JackarooState) {
  if (state.deck.length < 16) {
    state.deck = [...state.deck, ...state.discard];
    state.discard = [];
    for (let i = state.deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [state.deck[i], state.deck[j]] = [state.deck[j], state.deck[i]];
    }
  }
  for (let seat = 0; seat < 4; seat++) {
    for (let i = 0; i < 4; i++) state.hands[seat].push(state.deck.pop()!);
  }
  state.log = ['🃏 وُزّع ورق جديد (4 لكل لاعب)', ...state.log].slice(0, 8);
}

export function createJackarooGame(): JackarooState {
  const state: JackarooState = {
    marbles: Array.from({ length: 4 }, () => [-1, -1, -1, -1]),
    hands: [[], [], [], []],
    deck: shuffledDeck(),
    discard: [],
    current: 0,
    winnerTeam: null,
    log: ['🔮 بدأت مباراة الجاكارو — فريقان، الشريك مقابل الشريك'],
  };
  deal(state);
  return state;
}

const cardValue = (rank: string) =>
  rank === 'A' ? 1 : rank === 'J' ? 11 : rank === 'Q' ? 12 : rank === 'K' ? 13 : Number(rank);

/** Absolute loop cell of a marble, or null when in base/home/done. */
export function jackarooCell(seat: number, progress: number): number | null {
  if (progress < 0 || progress >= JACKAROO_TRACK) return null;
  return (jackarooEntry(seat) + progress) % JACKAROO_TRACK;
}

/** Destination progress for a move, or null when illegal. */
function destination(state: JackarooState, seat: number, marble: number, card: JackarooCard, exit: boolean): number | null {
  const pos = state.marbles[seat][marble];
  if (pos >= JACKAROO_FINISH) return null;
  if (exit) {
    if (pos !== -1 || (card.rank !== 'A' && card.rank !== 'K')) return null;
    return 0;
  }
  if (pos === -1) return null;
  const steps = card.rank === '4' ? -4 : cardValue(card.rank);
  const dest = pos + steps;
  if (dest < 0 || dest > JACKAROO_FINISH) return null;
  // Backwards never leaves the loop into base and never exits home column.
  if (steps < 0 && (pos >= JACKAROO_TRACK || dest < 0)) return null;
  return dest;
}

function blocked(state: JackarooState, seat: number, dest: number): boolean {
  const cell = jackarooCell(seat, dest);
  if (cell == null) {
    // Home column / finish: own marbles cannot stack on the same home cell.
    if (dest >= JACKAROO_TRACK && dest < JACKAROO_FINISH) {
      return state.marbles[seat].some((p) => p === dest);
    }
    return false;
  }
  for (let s = 0; s < 4; s++) {
    if (jackarooTeamOf(s) !== jackarooTeamOf(seat)) continue;
    if (state.marbles[s].some((p) => jackarooCell(s, p) === cell)) return true;
  }
  return false;
}

export function jackarooLegalMoves(state: JackarooState, seat: number): JackarooMove[] {
  if (state.winnerTeam != null || seat !== state.current) return [];
  const moves: JackarooMove[] = [];
  for (const card of state.hands[seat]) {
    for (let marble = 0; marble < 4; marble++) {
      for (const exit of [true, false]) {
        const dest = destination(state, seat, marble, card, exit);
        if (dest != null && !blocked(state, seat, dest)) moves.push({ cardId: card.id, marble, exit });
      }
    }
  }
  return moves;
}

function advance(state: JackarooState) {
  state.current = (state.current + 1) % 4;
  if (state.hands.every((h) => h.length === 0)) deal(state);
}

/** Play a card moving a marble. Returns false when illegal (no mutation). */
export function jackarooPlay(state: JackarooState, seat: number, cardId: number, marble: number, exit: boolean): boolean {
  const legal = jackarooLegalMoves(state, seat);
  if (!legal.some((m) => m.cardId === cardId && m.marble === marble && m.exit === exit)) return false;
  const hand = state.hands[seat];
  const card = hand.splice(hand.findIndex((c) => c.id === cardId), 1)[0];
  state.discard.push(card);
  const dest = destination(state, seat, marble, card, exit)!;
  state.marbles[seat][marble] = dest;

  const cell = jackarooCell(seat, dest);
  let note = exit ? 'أخرج حجراً من القاعدة' : `حرّك حجراً بـ${card.rank}`;
  if (cell != null && !JACKAROO_SAFE.has(cell)) {
    for (let s = 0; s < 4; s++) {
      if (jackarooTeamOf(s) === jackarooTeamOf(seat)) continue;
      state.marbles[s] = state.marbles[s].map((p) => {
        if (jackarooCell(s, p) === cell) { note = '⚔️ أسر حجر خصم وأعاده للقاعدة'; return -1; }
        return p;
      });
    }
  }
  if (dest >= JACKAROO_FINISH) note = '🏁 أوصل حجراً للنهاية';
  else if (dest >= JACKAROO_TRACK) note = '🏠 دخل منطقة البيت الآمنة';
  state.log = [`🔮 ${note}`, ...state.log].slice(0, 8);

  const team = jackarooTeamOf(seat);
  const done = [team, team + 2].every((s) => state.marbles[s].every((p) => p >= JACKAROO_FINISH));
  if (done) {
    state.winnerTeam = team;
    state.log = ['🏆 فاز الفريق — كل الأحجار وصلت!', ...state.log].slice(0, 8);
    return true;
  }
  advance(state);
  return true;
}

/** Discard a card and pass. Legal only when no move exists. */
export function jackarooDiscard(state: JackarooState, seat: number, cardId: number): boolean {
  if (state.winnerTeam != null || seat !== state.current) return false;
  if (jackarooLegalMoves(state, seat).length > 0) return false;
  const hand = state.hands[seat];
  const idx = hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return false;
  state.discard.push(hand.splice(idx, 1)[0]);
  state.log = ['⏭️ لا حركة ممكنة — رمى ورقة ومرّر', ...state.log].slice(0, 8);
  advance(state);
  return true;
}

/** Safe automatic action for turn timeouts: best move, else discard. */
export function jackarooAutoAct(state: JackarooState) {
  if (state.winnerTeam != null) return;
  const seat = state.current;
  const moves = jackarooLegalMoves(state, seat);
  if (!moves.length) {
    if (state.hands[seat].length) jackarooDiscard(state, seat, state.hands[seat][0].id);
    return;
  }
  // Prefer exiting, then finishing, then furthest advance.
  const score = (m: JackarooMove) => {
    const card = state.hands[seat].find((c) => c.id === m.cardId)!;
    const dest = destination(state, seat, m.marble, card, m.exit) ?? -1;
    return (m.exit ? 1000 : 0) + dest;
  };
  const best = [...moves].sort((a, b) => score(b) - score(a))[0];
  jackarooPlay(state, seat, best.cardId, best.marble, best.exit);
}

/** Per-viewer state: own cards only; spectators (seat null) see no hands. */
export function jackarooView(state: JackarooState, seat: number | null): JackarooView {
  return {
    marbles: state.marbles.map((row) => [...row]),
    myHand: seat != null ? state.hands[seat].map((c) => ({ ...c })) : [],
    handCounts: state.hands.map((h) => h.length),
    deckCount: state.deck.length,
    topDiscard: state.discard.length ? { ...state.discard[state.discard.length - 1] } : null,
    current: state.current,
    winnerTeam: state.winnerTeam,
    legalMoves: seat != null ? jackarooLegalMoves(state, seat) : [],
    log: state.log,
  };
}
