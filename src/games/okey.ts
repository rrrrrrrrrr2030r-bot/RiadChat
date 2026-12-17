// ─── أوكي 101 جماعي (pure logic, server-authoritative) ─────────────────────
// 2–4 players. 106 tiles: 1–13 in 4 colors ×2 sets + 2 false jokers.
// An indicator tile is flipped; the okey (wild) is the next number in the
// indicator's color (13 → 1). False jokers act as the okey tile's face.
// Deal 21 tiles each (starter 22 and discards first). A turn is draw (pile
// or top discard) then discard. Opening («فتح») requires melds — sets of
// 3–4 same number in distinct colors, or same-color runs of 3+ (13→1 wrap
// allowed at the end) — totalling at least 101 points; okey/false-joker
// tiles are wild in melds. After opening, further melds may be laid.
// Finishing: discard your last tile after opening (or lay everything and
// discard the final tile) → opponents score penalty points equal to their
// remaining hand value (okey tile in hand = 25). If the pile runs out, the
// lowest hand value wins and others score their hand value as penalty.
// Rounds repeat with cumulative penalties; match ends at 500+ penalty for
// anyone, lowest penalty wins. Declared simplifications: no pair-opening
// (فتح أزواج), no adding tiles to other players' melds, taking the discard
// does not force immediate use, single-round penalty doubling rules omitted.
// Racks are private: okeyView() exposes only the viewer's tiles.

export interface OkeyTile {
  id: number;
  /** 0..3 colors, -1 false joker */
  color: number;
  /** 1..13, 0 false joker */
  value: number;
}
export const OKEY_COLOR_NAMES = ['أحمر', 'أسود', 'أزرق', 'أصفر'];
export const OKEY_OPEN_POINTS = 101;
export const OKEY_MATCH_PENALTY = 500;

export interface OkeyMeld { seat: number; tiles: OkeyTile[]; points: number }

export interface OkeyState {
  players: number;
  racks: OkeyTile[][];
  pile: OkeyTile[];
  discardPile: OkeyTile[];
  indicator: OkeyTile;
  /** Wild face: color + value. */
  okeyColor: number;
  okeyValue: number;
  current: number;
  phase: 'discard' | 'draw';
  opened: boolean[];
  melds: OkeyMeld[];
  penalties: number[];
  round: number;
  winner: number | null;
  lastRound: string | null;
  log: string[];
}

export interface OkeyView {
  players: number;
  myRack: OkeyTile[];
  rackCounts: number[];
  pileCount: number;
  topDiscard: OkeyTile | null;
  indicator: OkeyTile;
  okeyColor: number;
  okeyValue: number;
  current: number;
  phase: 'discard' | 'draw';
  opened: boolean[];
  melds: OkeyMeld[];
  penalties: number[];
  round: number;
  winner: number | null;
  lastRound: string | null;
  log: string[];
}

const isWild = (s: OkeyState, t: OkeyTile) =>
  t.color === -1 || (t.color === s.okeyColor && t.value === s.okeyValue);

function shuffledTiles(): OkeyTile[] {
  const tiles: OkeyTile[] = [];
  let id = 0;
  for (let set = 0; set < 2; set++) {
    for (let color = 0; color < 4; color++) {
      for (let value = 1; value <= 13; value++) tiles.push({ id: id++, color, value });
    }
  }
  tiles.push({ id: id++, color: -1, value: 0 }, { id: id++, color: -1, value: 0 });
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  }
  return tiles;
}

function startRound(state: OkeyState, starter: number) {
  const tiles = shuffledTiles();
  state.indicator = tiles.pop()!;
  // Indicator cannot be a false joker; swap it back if drawn.
  if (state.indicator.color === -1) {
    const idx = tiles.findIndex((t) => t.color !== -1);
    [state.indicator, tiles[idx]] = [tiles[idx], state.indicator];
  }
  state.okeyColor = state.indicator.color;
  state.okeyValue = state.indicator.value === 13 ? 1 : state.indicator.value + 1;
  state.racks = Array.from({ length: state.players }, () => []);
  for (let i = 0; i < 21 * state.players; i++) state.racks[i % state.players].push(tiles.pop()!);
  state.racks[starter].push(tiles.pop()!);
  state.pile = tiles;
  state.discardPile = [];
  state.opened = Array(state.players).fill(false);
  state.melds = [];
  state.current = starter;
  state.phase = 'discard';
}

export function createOkeyGame(players: number): OkeyState {
  const state: OkeyState = {
    players: Math.min(4, Math.max(2, players)),
    racks: [], pile: [], discardPile: [],
    indicator: { id: -1, color: 0, value: 1 },
    okeyColor: 0, okeyValue: 2,
    current: 0, phase: 'discard',
    opened: [], melds: [],
    penalties: Array(Math.min(4, Math.max(2, players))).fill(0),
    round: 1, winner: null, lastRound: null,
    log: ['🀄 بدأت مباراة أوكي 101 — الفتح بـ101 نقطة'],
  };
  startRound(state, 0);
  return state;
}

/** Validate one meld; returns its points or null when invalid. */
export function okeyMeldPoints(state: OkeyState, tiles: OkeyTile[]): number | null {
  if (tiles.length < 3 || tiles.length > 13) return null;
  const wilds = tiles.filter((t) => isWild(state, t));
  const naturals = tiles.filter((t) => !isWild(state, t));
  if (naturals.length === 0) return null;

  // Set: same value, distinct colors, max 4.
  if (tiles.length <= 4 && naturals.every((t) => t.value === naturals[0].value)) {
    const colors = new Set(naturals.map((t) => t.color));
    if (colors.size === naturals.length) return naturals[0].value * tiles.length;
  }
  // Run: same color, consecutive values (wilds fill gaps), 13→1 wrap at end.
  if (naturals.every((t) => t.color === naturals[0].color)) {
    const values = naturals.map((t) => t.value).sort((a, b) => a - b);
    if (new Set(values).size === values.length) {
      // Try every start position the run could occupy.
      for (let start = 1; start <= 13; start++) {
        const slots: number[] = [];
        for (let i = 0; i < tiles.length; i++) slots.push(((start - 1 + i) % 13) + 1);
        if (new Set(slots).size !== slots.length) continue;
        // Wrap only allowed as ...12,13,1 (1 last), never 13,1,2.
        const wrapAt = slots.indexOf(1);
        if (wrapAt > 0 && wrapAt !== slots.length - 1) continue;
        if (values.every((v) => slots.includes(v))) {
          return slots.reduce((a, b) => a + b, 0);
        }
      }
    }
  }
  void wilds;
  return null;
}

const handValue = (state: OkeyState, rack: OkeyTile[]) =>
  rack.reduce((sum, t) => sum + (isWild(state, t) ? 25 : t.value), 0);

function endRound(state: OkeyState, roundWinner: number, note: string) {
  const gains = state.racks.map((rack, seat) => (seat === roundWinner ? 0 : handValue(state, rack)));
  gains.forEach((g, seat) => { state.penalties[seat] += g; });
  state.lastRound = `${note} — جزاءات الجولة: ${gains.join(' / ')}`;
  state.log = [`🀄 ${state.lastRound}`, ...state.log].slice(0, 8);
  if (state.penalties.some((p) => p >= OKEY_MATCH_PENALTY)) {
    const min = Math.min(...state.penalties);
    state.winner = state.penalties.indexOf(min);
    state.log = ['🏆 انتهت المباراة — الأقل جزاءً فاز', ...state.log].slice(0, 8);
    return;
  }
  state.round += 1;
  startRound(state, roundWinner);
}

/** Draw from pile ('pile') or take the top discard ('discard'). */
export function okeyDraw(state: OkeyState, seat: number, from: 'pile' | 'discard'): boolean {
  if (state.winner != null || seat !== state.current || state.phase !== 'draw') return false;
  if (from === 'discard') {
    const tile = state.discardPile.pop();
    if (!tile) return false;
    state.racks[seat].push(tile);
    state.log = ['🀄 أخذ البلاطة المرميّة', ...state.log].slice(0, 8);
  } else {
    const tile = state.pile.pop();
    if (!tile) {
      // Pile exhausted: lowest hand value wins the round.
      const values = state.racks.map((r) => handValue(state, r));
      endRound(state, values.indexOf(Math.min(...values)), 'نفدت الكومة');
      return true;
    }
    state.racks[seat].push(tile);
  }
  state.phase = 'discard';
  return true;
}

/**
 * Lay melds (groups of tile ids from the rack). First lay must total
 * >= 101 points (opening). Returns total points laid, or -1 when illegal
 * (no mutation).
 */
export function okeyLayMelds(state: OkeyState, seat: number, groups: number[][]): number {
  if (state.winner != null || seat !== state.current || state.phase !== 'discard') return -1;
  if (!Array.isArray(groups) || groups.length === 0) return -1;
  const rack = state.racks[seat];
  const used = new Set<number>();
  const melds: OkeyMeld[] = [];
  let total = 0;
  for (const group of groups) {
    if (!Array.isArray(group)) return -1;
    const tiles: OkeyTile[] = [];
    for (const id of group) {
      if (used.has(id)) return -1;
      const tile = rack.find((t) => t.id === id);
      if (!tile) return -1;
      used.add(id);
      tiles.push(tile);
    }
    const points = okeyMeldPoints(state, tiles);
    if (points == null) return -1;
    total += points;
    melds.push({ seat, tiles, points });
  }
  if (!state.opened[seat] && total < OKEY_OPEN_POINTS) return -1;
  // Must keep at least one tile to discard afterwards.
  if (rack.length - used.size < 1) return -1;
  state.racks[seat] = rack.filter((t) => !used.has(t.id));
  state.melds.push(...melds);
  if (!state.opened[seat]) {
    state.opened[seat] = true;
    state.log = [`🎉 فتح بـ${total} نقطة!`, ...state.log].slice(0, 8);
  } else {
    state.log = [`🀄 أنزل مجموعات بـ${total} نقطة`, ...state.log].slice(0, 8);
  }
  return total;
}

/** Discard one tile, ending the turn (or the round when finishing). */
export function okeyDiscard(state: OkeyState, seat: number, tileId: number): boolean {
  if (state.winner != null || seat !== state.current || state.phase !== 'discard') return false;
  const rack = state.racks[seat];
  const idx = rack.findIndex((t) => t.id === tileId);
  if (idx < 0) return false;
  const [tile] = rack.splice(idx, 1);
  state.discardPile.push(tile);
  if (rack.length === 0 && state.opened[seat]) {
    endRound(state, seat, 'أنهى يده بعد الفتح');
    return true;
  }
  if (rack.length === 0) {
    // Cannot finish without opening: put the tile back (illegal).
    rack.push(state.discardPile.pop()!);
    return false;
  }
  state.current = (state.current + 1) % state.players;
  state.phase = 'draw';
  return true;
}

/** Safe automatic action for turn timeouts. */
export function okeyAutoAct(state: OkeyState) {
  if (state.winner != null) return;
  const seat = state.current;
  if (state.phase === 'draw') {
    okeyDraw(state, seat, 'pile');
    if (state.winner != null || state.current !== seat) return;
  }
  const rack = [...state.racks[seat]].sort((a, b) => {
    const va = isWild(state, a) ? 99 : a.value;
    const vb = isWild(state, b) ? 99 : b.value;
    return vb - va;
  });
  for (const tile of rack) {
    if (okeyDiscard(state, seat, tile.id)) return;
  }
}

/** Per-viewer state: own rack only; spectators (seat null) see no racks. */
export function okeyView(state: OkeyState, seat: number | null): OkeyView {
  return {
    players: state.players,
    myRack: seat != null ? state.racks[seat].map((t) => ({ ...t })) : [],
    rackCounts: state.racks.map((r) => r.length),
    pileCount: state.pile.length,
    topDiscard: state.discardPile.length ? { ...state.discardPile[state.discardPile.length - 1] } : null,
    indicator: { ...state.indicator },
    okeyColor: state.okeyColor,
    okeyValue: state.okeyValue,
    current: state.current,
    phase: state.phase,
    opened: [...state.opened],
    melds: state.melds.map((m) => ({ seat: m.seat, points: m.points, tiles: m.tiles.map((t) => ({ ...t })) })),
    penalties: [...state.penalties],
    round: state.round,
    winner: state.winner,
    lastRound: state.lastRound,
    log: state.log,
  };
}
