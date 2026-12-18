// ─── بلوت جماعي مبسّط (pure logic, server-authoritative) ───────────────────
// 4 players, teams of two (seats 0+2 vs 1+3), 32-card deck (7–A).
// Simplified but complete round flow:
//  • Deal 5 each and flip one card. One bidding pass starting left of the
//    dealer: pass, حكم (trump = flipped suit) or صن (no trump, points ×2).
//    صن outranks حكم; the highest bidder is the buyer (المشتري). If everyone
//    passes the hand is redealt with the next dealer.
//  • The flipped card returns to the deck and everyone draws 3 more (8 each).
//  • 8 tricks: follow suit if able; in حكم a void player must trump if able.
//    Highest trump wins the trick, else highest card of the led suit.
//  • Card points — حكم trump: J20 9:14 A11 10:10 K4 Q3; other suits and صن:
//    A11 10:10 K4 Q3 J2. Last trick +10. Round totals: حكم 162, صن 130 (×2).
//  • The buyer's team must take more than half the round points; on failure
//    (خسارة المشتري) the opponents take the whole round. First team to
//    BALOOT_TARGET match points (and ahead) wins.
// No projects (مشاريع) in this slice. Hands and the undealt deck are
// private: balootView() exposes only the viewer's own cards plus counts.

export const BALOOT_TARGET = 500;
export const BALOOT_SUITS = ['♠️', '♥️', '♦️', '♣️'] as const;
export const BALOOT_SUIT_NAMES = ['سبيت', 'هاص', 'ديمن', 'شيريا'] as const;

export type BalootRank = '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A';

export interface BalootCard {
  id: number;
  suit: number; // 0–3
  rank: BalootRank;
}

export type BalootBid = 'pass' | 'hokm' | 'sun';

export interface BalootState {
  phase: 'bidding' | 'playing' | 'finished';
  dealer: number;
  current: number;
  round: number;
  flipped: BalootCard;
  contract: { type: 'hokm' | 'sun'; trump: number | null; buyer: number } | null;
  bids: (BalootBid | null)[];
  bidsActed: number;
  hands: BalootCard[][];
  deck: BalootCard[];
  trick: { seat: number; card: BalootCard }[];
  tricksWon: [number, number];
  roundPoints: [number, number];
  matchScores: [number, number];
  winnerTeam: number | null;
  lastRound: string;
  log: string[];
}

export interface BalootView {
  phase: BalootState['phase'];
  dealer: number;
  current: number;
  round: number;
  flipped: BalootCard;
  contract: BalootState['contract'];
  bids: (BalootBid | null)[];
  myHand: BalootCard[];
  handCounts: number[];
  trick: { seat: number; card: BalootCard }[];
  tricksWon: [number, number];
  roundPoints: [number, number];
  matchScores: [number, number];
  target: number;
  winnerTeam: number | null;
  lastRound: string;
  /** Card ids the viewer may legally play right now. */
  legalIds: number[];
  log: string[];
}

const RANKS: BalootRank[] = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
// Trick-taking strength, strongest first.
const TRUMP_ORDER: BalootRank[] = ['J', '9', 'A', '10', 'K', 'Q', '8', '7'];
const PLAIN_ORDER: BalootRank[] = ['A', '10', 'K', 'Q', 'J', '9', '8', '7'];
const TRUMP_POINTS: Partial<Record<BalootRank, number>> = { J: 20, '9': 14, A: 11, '10': 10, K: 4, Q: 3 };
const PLAIN_POINTS: Partial<Record<BalootRank, number>> = { A: 11, '10': 10, K: 4, Q: 3, J: 2 };

export const balootTeamOf = (seat: number) => seat % 2;

function shuffledDeck(): BalootCard[] {
  const deck: BalootCard[] = [];
  let id = 0;
  for (let suit = 0; suit < 4; suit++) for (const rank of RANKS) deck.push({ id: id++, suit, rank });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function dealRound(state: BalootState) {
  const deck = shuffledDeck();
  state.hands = [[], [], [], []];
  for (let i = 0; i < 20; i++) state.hands[i % 4].push(deck.pop()!);
  state.flipped = deck.pop()!;
  state.deck = deck;
  state.phase = 'bidding';
  state.contract = null;
  state.bids = [null, null, null, null];
  state.bidsActed = 0;
  state.trick = [];
  state.tricksWon = [0, 0];
  state.roundPoints = [0, 0];
  state.current = (state.dealer + 1) % 4;
}

export function createBalootGame(): BalootState {
  const state: BalootState = {
    phase: 'bidding',
    dealer: 3,
    current: 0,
    round: 1,
    flipped: { id: -1, suit: 0, rank: '7' },
    contract: null,
    bids: [null, null, null, null],
    bidsActed: 0,
    hands: [[], [], [], []],
    deck: [],
    trick: [],
    tricksWon: [0, 0],
    roundPoints: [0, 0],
    matchScores: [0, 0],
    winnerTeam: null,
    lastRound: '',
    log: ['♠️ بدأت مباراة البلوت — الهدف 500 نقطة'],
  };
  dealRound(state);
  return state;
}

const bidRank = (bid: BalootBid) => (bid === 'sun' ? 2 : bid === 'hokm' ? 1 : 0);

/** Place a bid during the single bidding pass. False when illegal. */
export function balootBid(state: BalootState, seat: number, bid: BalootBid): boolean {
  if (state.phase !== 'bidding' || seat !== state.current) return false;
  if (bid !== 'pass' && bid !== 'hokm' && bid !== 'sun') return false;
  // A new contract must outrank the standing one (صن فوق حكم).
  if (bid !== 'pass' && state.contract && bidRank(bid) <= bidRank(state.contract.type)) return false;

  state.bids[seat] = bid;
  state.bidsActed += 1;
  if (bid !== 'pass') {
    state.contract = {
      type: bid,
      trump: bid === 'hokm' ? state.flipped.suit : null,
      buyer: seat,
    };
    state.log = [
      bid === 'sun' ? '☀️ اشترى صن' : `🃏 اشترى حكم ${BALOOT_SUIT_NAMES[state.flipped.suit]}`,
      ...state.log,
    ].slice(0, 8);
  } else {
    state.log = ['⏭️ مرّر في المزايدة', ...state.log].slice(0, 8);
  }

  if (state.bidsActed < 4) {
    state.current = (state.current + 1) % 4;
    return true;
  }
  if (!state.contract) {
    // Everyone passed: redeal with the next dealer.
    state.dealer = (state.dealer + 1) % 4;
    state.log = ['🔄 الكل مرّر — إعادة توزيع', ...state.log].slice(0, 8);
    dealRound(state);
    return true;
  }
  // Contract settled: flipped card returns, everyone draws up to 8.
  state.deck.push(state.flipped);
  for (let i = 0; i < 12; i++) state.hands[i % 4].push(state.deck.pop()!);
  state.phase = 'playing';
  state.current = (state.dealer + 1) % 4;
  return true;
}

export function balootLegalCards(state: BalootState, seat: number): BalootCard[] {
  if (state.phase !== 'playing' || seat !== state.current) return [];
  const hand = state.hands[seat];
  if (state.trick.length === 0) return [...hand];
  const ledSuit = state.trick[0].card.suit;
  const follow = hand.filter((c) => c.suit === ledSuit);
  if (follow.length) return follow;
  const trump = state.contract?.trump;
  if (trump != null) {
    const trumps = hand.filter((c) => c.suit === trump);
    if (trumps.length) return trumps;
  }
  return [...hand];
}

function cardPoints(state: BalootState, card: BalootCard): number {
  const isTrump = state.contract?.trump != null && card.suit === state.contract.trump;
  return (isTrump ? TRUMP_POINTS[card.rank] : PLAIN_POINTS[card.rank]) || 0;
}

function trickWinner(state: BalootState): number {
  const trump = state.contract?.trump;
  const ledSuit = state.trick[0].card.suit;
  const strength = (card: BalootCard) => {
    if (trump != null && card.suit === trump) return 100 - TRUMP_ORDER.indexOf(card.rank);
    if (card.suit === ledSuit) return 50 - PLAIN_ORDER.indexOf(card.rank);
    return 0;
  };
  return state.trick.reduce((best, play) =>
    strength(play.card) > strength(state.trick.find((p) => p.seat === best)!.card) ? play.seat : best,
    state.trick[0].seat
  );
}

function endRound(state: BalootState) {
  const contract = state.contract!;
  const total = contract.type === 'sun' ? 130 : 162;
  const buyerTeam = balootTeamOf(contract.buyer);
  const buyerPoints = state.roundPoints[buyerTeam];
  const success = buyerPoints * 2 > total;
  const gained: [number, number] = [0, 0];
  if (contract.type === 'sun') {
    if (success) {
      gained[buyerTeam] = state.roundPoints[buyerTeam] * 2;
      gained[1 - buyerTeam] = state.roundPoints[1 - buyerTeam] * 2;
    } else {
      gained[1 - buyerTeam] = total * 2;
    }
  } else if (success) {
    gained[0] = state.roundPoints[0];
    gained[1] = state.roundPoints[1];
  } else {
    gained[1 - buyerTeam] = total;
  }
  state.matchScores = [state.matchScores[0] + gained[0], state.matchScores[1] + gained[1]];
  state.lastRound =
    `الجولة ${state.round}: ${contract.type === 'sun' ? 'صن' : `حكم ${BALOOT_SUIT_NAMES[contract.trump!]}`} — ` +
    `نقاط الورق ${state.roundPoints[0]} مقابل ${state.roundPoints[1]}، ` +
    (success ? `كسب المشتري (+${gained[0]} / +${gained[1]})` : `خسر المشتري! الخصم يأخذ الكل (+${gained[0]} / +${gained[1]})`);
  state.log = [`🏁 ${state.lastRound}`, ...state.log].slice(0, 8);

  const [a, b] = state.matchScores;
  if ((a >= BALOOT_TARGET || b >= BALOOT_TARGET) && a !== b) {
    state.winnerTeam = a > b ? 0 : 1;
    state.phase = 'finished';
    return;
  }
  state.round += 1;
  state.dealer = (state.dealer + 1) % 4;
  dealRound(state);
}

/** Play a card by id into the current trick. False when illegal. */
export function balootPlay(state: BalootState, seat: number, cardId: number): boolean {
  const legal = balootLegalCards(state, seat);
  const card = legal.find((c) => c.id === cardId);
  if (!card) return false;
  const hand = state.hands[seat];
  hand.splice(hand.findIndex((c) => c.id === cardId), 1);
  state.trick.push({ seat, card });

  if (state.trick.length < 4) {
    state.current = (state.current + 1) % 4;
    return true;
  }
  const winner = trickWinner(state);
  const team = balootTeamOf(winner);
  let points = state.trick.reduce((sum, p) => sum + cardPoints(state, p.card), 0);
  const isLastTrick = state.hands.every((h) => h.length === 0);
  if (isLastTrick) points += 10; // آخر أكلة
  state.roundPoints[team] += points;
  state.tricksWon[team] += 1;
  state.log = [`♠️ أكلة +${points} نقطة`, ...state.log].slice(0, 8);
  state.trick = [];
  state.current = winner;
  if (isLastTrick) endRound(state);
  return true;
}

/** Safe automatic action for turn timeouts: pass the bid / shed low card. */
export function balootAutoAct(state: BalootState) {
  if (state.phase === 'finished') return;
  if (state.phase === 'bidding') {
    balootBid(state, state.current, 'pass');
    return;
  }
  const legal = balootLegalCards(state, state.current);
  if (!legal.length) return;
  const lowest = [...legal].sort((x, y) => cardPoints(state, x) - cardPoints(state, y))[0];
  balootPlay(state, state.current, lowest.id);
}

/** Per-viewer state: own hand only; spectators (seat null) see no hands. */
export function balootView(state: BalootState, seat: number | null): BalootView {
  return {
    phase: state.phase,
    dealer: state.dealer,
    current: state.current,
    round: state.round,
    flipped: { ...state.flipped },
    contract: state.contract ? { ...state.contract } : null,
    bids: [...state.bids],
    myHand: seat != null ? state.hands[seat].map((c) => ({ ...c })) : [],
    handCounts: state.hands.map((h) => h.length),
    trick: state.trick.map((p) => ({ seat: p.seat, card: { ...p.card } })),
    tricksWon: [...state.tricksWon] as [number, number],
    roundPoints: [...state.roundPoints] as [number, number],
    matchScores: [...state.matchScores] as [number, number],
    target: BALOOT_TARGET,
    winnerTeam: state.winnerTeam,
    lastRound: state.lastRound,
    legalIds: seat != null ? balootLegalCards(state, seat).map((c) => c.id) : [],
    log: state.log,
  };
}
