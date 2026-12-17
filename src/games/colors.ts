// ─── «ورق الألوان» (pure logic, server-authoritative, original identity) ──
// 2–4 players, 7 cards each. Match the top card by colour, number or symbol,
// or play a wild and choose the next colour. Action cards: skip (تخطي),
// reverse (عكس الاتجاه), +2 (اسحب ورقتين), wild (برّي) and wild +4.
// Draw one card instead of playing; after drawing you may play that card or
// pass. First to empty their hand wins the points left in everyone else's.
// Hands and the draw pile are private: colorsView() exposes only the
// viewer's own cards plus everyone else's counts.

export const COLOR_NAMES = ['أحمر', 'أصفر', 'أخضر', 'أزرق'] as const;

export type ColorKind = 'num' | 'skip' | 'reverse' | 'draw2' | 'wild' | 'wild4';

export interface ColorCard {
  id: number;
  /** 0–3, or -1 for wilds. */
  color: number;
  kind: ColorKind;
  /** 0–9 for number cards, else -1. */
  value: number;
}

export interface ColorsState {
  players: number;
  hands: ColorCard[][];
  drawPile: ColorCard[];
  discard: ColorCard[];
  currentColor: number;
  direction: 1 | -1;
  current: number;
  phase: 'play' | 'afterDraw';
  drawnId: number | null;
  winner: number | null;
  winScore: number;
  log: string[];
}

export interface ColorsView {
  players: number;
  myHand: ColorCard[];
  handCounts: number[];
  drawCount: number;
  topCard: ColorCard;
  currentColor: number;
  direction: 1 | -1;
  current: number;
  phase: 'play' | 'afterDraw';
  /** Only revealed to the player who just drew. */
  drawnId: number | null;
  /** Card ids the viewer may legally play right now. */
  playableIds: number[];
  winner: number | null;
  winScore: number;
  log: string[];
}

function buildDeck(): ColorCard[] {
  const deck: ColorCard[] = [];
  let id = 0;
  for (let color = 0; color < 4; color++) {
    deck.push({ id: id++, color, kind: 'num', value: 0 });
    for (let v = 1; v <= 9; v++) {
      deck.push({ id: id++, color, kind: 'num', value: v });
      deck.push({ id: id++, color, kind: 'num', value: v });
    }
    for (const kind of ['skip', 'reverse', 'draw2'] as const) {
      deck.push({ id: id++, color, kind, value: -1 });
      deck.push({ id: id++, color, kind, value: -1 });
    }
  }
  for (let i = 0; i < 4; i++) deck.push({ id: id++, color: -1, kind: 'wild', value: -1 });
  for (let i = 0; i < 4; i++) deck.push({ id: id++, color: -1, kind: 'wild4', value: -1 });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function createColorsGame(players: number): ColorsState {
  const count = Math.min(4, Math.max(2, players));
  const deck = buildDeck();
  const hands: ColorCard[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < 7 * count; i++) hands[i % count].push(deck.pop()!);
  // Starter must be a number card; bury anything else back into the pile.
  let starter = deck.pop()!;
  while (starter.kind !== 'num') {
    deck.unshift(starter);
    starter = deck.pop()!;
  }
  return {
    players: count,
    hands,
    drawPile: deck,
    discard: [starter],
    currentColor: starter.color,
    direction: 1,
    current: 0,
    phase: 'play',
    drawnId: null,
    winner: null,
    winScore: 0,
    log: ['🎨 بدأت مباراة ورق الألوان'],
  };
}

const top = (state: ColorsState) => state.discard[state.discard.length - 1];

export function colorsCanPlay(state: ColorsState, card: ColorCard): boolean {
  if (card.kind === 'wild' || card.kind === 'wild4') return true;
  if (card.color === state.currentColor) return true;
  const t = top(state);
  if (card.kind === 'num' && t.kind === 'num' && card.value === t.value) return true;
  if (card.kind !== 'num' && card.kind === t.kind) return true;
  return false;
}

function drawCards(state: ColorsState, seat: number, n: number) {
  for (let i = 0; i < n; i++) {
    if (state.drawPile.length === 0) {
      // Reshuffle the discard pile (keeping the top card) into a new pile.
      const keep = state.discard.pop()!;
      state.drawPile = state.discard;
      state.discard = [keep];
      for (let k = state.drawPile.length - 1; k > 0; k--) {
        const j = Math.floor(Math.random() * (k + 1));
        [state.drawPile[k], state.drawPile[j]] = [state.drawPile[j], state.drawPile[k]];
      }
    }
    const card = state.drawPile.pop();
    if (!card) return;
    state.hands[seat].push(card);
  }
}

const step = (state: ColorsState, from: number, steps: number) =>
  ((from + state.direction * steps) % state.players + state.players) % state.players;

const cardPoints = (card: ColorCard) =>
  card.kind === 'num' ? card.value : card.kind === 'wild' || card.kind === 'wild4' ? 50 : 20;

/** Play a card by id; wilds need chosenColor 0–3. False when illegal. */
export function colorsPlay(
  state: ColorsState,
  seat: number,
  cardId: number,
  chosenColor?: number
): boolean {
  if (state.winner != null || seat !== state.current) return false;
  const hand = state.hands[seat];
  const idx = hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return false;
  const card = hand[idx];
  if (state.phase === 'afterDraw' && cardId !== state.drawnId) return false;
  if (!colorsCanPlay(state, card)) return false;
  const isWild = card.kind === 'wild' || card.kind === 'wild4';
  if (isWild && (!Number.isInteger(chosenColor) || chosenColor! < 0 || chosenColor! > 3)) return false;

  hand.splice(idx, 1);
  state.discard.push(card);
  state.currentColor = isWild ? chosenColor! : card.color;
  state.phase = 'play';
  state.drawnId = null;

  const label =
    card.kind === 'num' ? `${COLOR_NAMES[card.color]} ${card.value}`
    : card.kind === 'skip' ? `${COLOR_NAMES[card.color]} تخطي ⏭️`
    : card.kind === 'reverse' ? `${COLOR_NAMES[card.color]} عكس 🔄`
    : card.kind === 'draw2' ? `${COLOR_NAMES[card.color]} +2`
    : card.kind === 'wild' ? `برّي 🌈 اختار ${COLOR_NAMES[state.currentColor]}`
    : `برّي +4 🌈 اختار ${COLOR_NAMES[state.currentColor]}`;
  state.log = [`🎨 ${label}`, ...state.log].slice(0, 8);

  let steps = 1;
  if (card.kind === 'skip') steps = 2;
  else if (card.kind === 'reverse') {
    if (state.players === 2) steps = 2; // acts as skip head-to-head
    else state.direction = state.direction === 1 ? -1 : 1;
  } else if (card.kind === 'draw2' || card.kind === 'wild4') {
    drawCards(state, step(state, seat, 1), card.kind === 'draw2' ? 2 : 4);
    steps = 2;
  }

  if (hand.length === 0) {
    state.winner = seat;
    state.winScore = state.hands.reduce(
      (sum, h, i) => (i === seat ? sum : sum + h.reduce((s, c) => s + cardPoints(c), 0)),
      0
    );
    state.log = [`🏆 أفرغ يده! +${state.winScore} نقطة`, ...state.log].slice(0, 8);
    return true;
  }
  state.current = step(state, seat, steps);
  return true;
}

/** Draw one card instead of playing. Then play it or pass. */
export function colorsDraw(state: ColorsState, seat: number): boolean {
  if (state.winner != null || seat !== state.current || state.phase !== 'play') return false;
  const before = state.hands[seat].length;
  drawCards(state, seat, 1);
  if (state.hands[seat].length === before) {
    // No cards anywhere to draw: the turn simply passes.
    state.current = step(state, seat, 1);
    state.log = ['🎨 لا ورق للسحب، انتقل الدور', ...state.log].slice(0, 8);
    return true;
  }
  state.phase = 'afterDraw';
  state.drawnId = state.hands[seat][state.hands[seat].length - 1].id;
  state.log = ['🎨 سحب ورقة', ...state.log].slice(0, 8);
  return true;
}

/** Pass after drawing (only legal in the afterDraw phase). */
export function colorsPass(state: ColorsState, seat: number): boolean {
  if (state.winner != null || seat !== state.current || state.phase !== 'afterDraw') return false;
  state.phase = 'play';
  state.drawnId = null;
  state.current = step(state, seat, 1);
  return true;
}

/** Safe automatic action for turn timeouts. */
export function colorsAutoAct(state: ColorsState) {
  if (state.winner != null) return;
  const seat = state.current;
  const hand = state.hands[seat];
  const pickColor = () => {
    const counts = [0, 0, 0, 0];
    hand.forEach((c) => { if (c.color >= 0) counts[c.color] += 1; });
    return counts.indexOf(Math.max(...counts));
  };
  if (state.phase === 'afterDraw') {
    const drawn = hand.find((c) => c.id === state.drawnId);
    if (drawn && colorsCanPlay(state, drawn)) colorsPlay(state, seat, drawn.id, pickColor());
    else colorsPass(state, seat);
    return;
  }
  const playable = hand.filter((c) => colorsCanPlay(state, c));
  if (playable.length) {
    // Prefer plain numbers, keep wilds for later.
    const choice = playable.find((c) => c.kind === 'num') || playable[0];
    colorsPlay(state, seat, choice.id, pickColor());
    return;
  }
  colorsDraw(state, seat);
  if ((state.phase as ColorsState['phase']) === 'afterDraw' && state.current === seat) {
    colorsAutoAct(state);
  }
}

/** Per-viewer state: own hand only; spectators (seat null) see no hands. */
export function colorsView(state: ColorsState, seat: number | null): ColorsView {
  const myTurn = seat != null && seat === state.current && state.winner == null;
  return {
    players: state.players,
    myHand: seat != null ? state.hands[seat].map((c) => ({ ...c })) : [],
    handCounts: state.hands.map((h) => h.length),
    drawCount: state.drawPile.length,
    topCard: { ...top(state) },
    currentColor: state.currentColor,
    direction: state.direction,
    current: state.current,
    phase: state.phase,
    drawnId: myTurn ? state.drawnId : null,
    playableIds: myTurn
      ? state.hands[seat]
          .filter((c) => colorsCanPlay(state, c) && (state.phase === 'play' || c.id === state.drawnId))
          .map((c) => c.id)
      : [],
    winner: state.winner,
    winScore: state.winScore,
    log: state.log,
  };
}
