// ─── Carrom engine (pure logic + simple physics, no React) ─────────────────
// Simplified rules (documented honestly in the UI):
//  • Player shoots white coins, computer shoots black coins. Queen = +2.
//  • Pocket your coin → shoot again. Pocket opponent's coin → it counts for them.
//  • Striker foul (striker pocketed) → one of your pocketed coins returns.
//  • Striker slides along your baseline before each shot.
//  • First to pocket all own coins wins; otherwise most coins when cleared.
//  • Physics: linear motion, friction, wall bounce, simple circle collisions.

export const CARROM_BOARD = 400;
export const CARROM_COIN_R = 11;
export const CARROM_STRIKER_R = 16;
export const CARROM_POCKET_R = 22;
export const CARROM_POCKETS: ReadonlyArray<readonly [number, number]> = [
  [26, 26],
  [CARROM_BOARD - 26, 26],
  [26, CARROM_BOARD - 26],
  [CARROM_BOARD - 26, CARROM_BOARD - 26],
];
export const CARROM_BASELINE_Y = 352;
export const CARROM_BASELINE_TOP_Y = CARROM_BOARD - CARROM_BASELINE_Y;

export type CarromCoinColor = 'white' | 'black' | 'queen';

export interface CarromCoin {
  id: string;
  color: CarromCoinColor;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pocketed: boolean;
}

export interface CarromState {
  coins: CarromCoin[];
  striker: { x: number; y: number; vx: number; vy: number; active: boolean };
  strikerY: number; // baseline y for the side to shoot
  turn: 'player' | 'ai';
  whitePocketed: number;
  blackPocketed: number;
  queenPocketedBy: 'player' | 'ai' | null;
  shooting: boolean;
  winner: 'player' | 'ai' | null;
  message: string;
}

const CENTER = CARROM_BOARD / 2;

function makeCoins(): CarromCoin[] {
  const coins: CarromCoin[] = [];
  const add = (color: CarromCoinColor, x: number, y: number) => {
    coins.push({ id: `${color}-${coins.length}`, color, x, y, vx: 0, vy: 0, pocketed: false });
  };
  add('queen', CENTER, CENTER);
  // inner ring of 6
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    add(i % 2 === 0 ? 'white' : 'black', CENTER + Math.cos(a) * 26, CENTER + Math.sin(a) * 26);
  }
  // outer ring of 12
  for (let i = 0; i < 12; i++) {
    const a = (Math.PI / 6) * i;
    add(i % 2 === 0 ? 'black' : 'white', CENTER + Math.cos(a) * 52, CENTER + Math.sin(a) * 52);
  }
  return coins;
}

export function createCarromGame(): CarromState {
  return {
    coins: makeCoins(),
    striker: { x: CENTER, y: CARROM_BASELINE_Y, vx: 0, vy: 0, active: true },
    strikerY: CARROM_BASELINE_Y,
    turn: 'player',
    whitePocketed: 0,
    blackPocketed: 0,
    queenPocketedBy: null,
    shooting: false,
    winner: null,
    message: 'دورك! اسحب من المهاجم للتصويب 🎯',
  };
}

export function carromPlaceStriker(state: CarromState, x: number) {
  if (state.shooting || state.winner || !state.striker.active) return;
  state.striker.x = Math.max(40, Math.min(CARROM_BOARD - 40, x));
  state.striker.y = state.strikerY;
}

export function carromShoot(state: CarromState, dx: number, dy: number, power: number) {
  if (state.shooting || state.winner || !state.striker.active) return;
  const len = Math.hypot(dx, dy);
  if (len < 4) return;
  const speed = Math.max(140, Math.min(560, power * 560));
  state.striker.vx = (dx / len) * speed;
  state.striker.vy = (dy / len) * speed;
  state.shooting = true;
  state.message = '⚪ انطلقت التسديدة...';
}

function pocketCoin(state: CarromState, coin: CarromCoin, byStrikerFoul: boolean) {
  coin.pocketed = true;
  coin.vx = 0;
  coin.vy = 0;
  if (coin.color === 'white') state.whitePocketed += 1;
  else if (coin.color === 'black') state.blackPocketed += 1;
  else if (!byStrikerFoul) state.queenPocketedBy = state.turn;
  void byStrikerFoul;
}

function checkWin(state: CarromState) {
  const whiteTotal = state.coins.filter((c) => c.color === 'white').length;
  const blackTotal = state.coins.filter((c) => c.color === 'black').length;
  const whiteScore = state.whitePocketed + (state.queenPocketedBy === 'player' ? 2 : 0);
  const blackScore = state.blackPocketed + (state.queenPocketedBy === 'ai' ? 2 : 0);
  const whiteDone = state.whitePocketed >= whiteTotal;
  const blackDone = state.blackPocketed >= blackTotal;
  if (whiteDone && blackDone) {
    state.winner = whiteScore > blackScore ? 'player' : whiteScore < blackScore ? 'ai' : null;
    state.message = whiteScore === blackScore ? '🤝 تعادل!' : whiteScore > blackScore ? '🏆 فزت بجولة الكيرم!' : '🤖 فاز الكمبيوتر بجولة الكيرم';
  } else if (whiteDone) {
    state.winner = 'player';
    state.message = '🏆 فزت بجولة الكيرم!';
  } else if (blackDone) {
    state.winner = 'ai';
    state.message = '🤖 فاز الكمبيوتر بجولة الكيرم';
  }
}

let shotPocket = { white: 0, black: 0, queen: false, foul: false };

function endShot(state: CarromState) {
  state.shooting = false;
  state.striker.vx = 0;
  state.striker.vy = 0;
  state.coins.forEach((c) => {
    c.vx = 0;
    c.vy = 0;
  });

  const myColor = state.turn === 'player' ? 'white' : 'black';
  const myPocketed = state.turn === 'player' ? shotPocket.white : shotPocket.black;
  const oppPocketed = state.turn === 'player' ? shotPocket.black : shotPocket.white;

  if (shotPocket.foul) {
    // return one of my coins to the centre
    const mine = state.coins.find((c) => c.color === myColor && c.pocketed);
    if (mine) {
      mine.pocketed = false;
      mine.x = CENTER;
      mine.y = CENTER;
      if (myColor === 'white') state.whitePocketed -= 1;
      else state.blackPocketed -= 1;
    }
    state.message = '⚠️ خطأ! المهاجم وقع في الجيب — رجعت عملة';
    state.striker.active = true;
    state.striker.x = CENTER;
    state.turn = state.turn === 'player' ? 'ai' : 'player';
  } else if (myPocketed > 0 || (shotPocket.queen && state.queenPocketedBy === state.turn)) {
    state.message = myPocketed > 0 ? '🎯 تستمر! دورك مرة أخرى' : '👑 كشفت الملكة! دورك مرة أخرى';
    state.striker.active = true;
    state.striker.x = CENTER;
  } else {
    if (oppPocketed > 0) state.message = '😅 دخلت عملة للخصم...';
    else state.message = '—';
    state.turn = state.turn === 'player' ? 'ai' : 'player';
    state.striker.active = true;
    state.striker.x = CENTER;
  }
  state.strikerY = state.turn === 'player' ? CARROM_BASELINE_Y : CARROM_BASELINE_TOP_Y;
  state.striker.y = state.strikerY;
  shotPocket = { white: 0, black: 0, queen: false, foul: false };
  checkWin(state);
}

/** Advance physics by dt seconds. Returns true while anything still moves. */
export function carromStep(state: CarromState, dt: number): boolean {
  if (!state.shooting && !state.coins.some((c) => !c.pocketed && (Math.abs(c.vx) > 0.5 || Math.abs(c.vy) > 0.5))) {
    return false;
  }
  const bodies: Array<{ x: number; y: number; vx: number; vy: number; r: number; coin?: CarromCoin; isStriker?: boolean }> =
    state.coins
      .filter((c) => !c.pocketed)
      .map((c) => ({ x: c.x, y: c.y, vx: c.vx, vy: c.vy, r: CARROM_COIN_R, coin: c }));
  if (state.striker.active && (Math.abs(state.striker.vx) > 0.5 || Math.abs(state.striker.vy) > 0.5)) {
    bodies.push({ x: state.striker.x, y: state.striker.y, vx: state.striker.vx, vy: state.striker.vy, r: CARROM_STRIKER_R, isStriker: true });
  }
  if (bodies.length === 0) {
    endShot(state);
    return false;
  }

  const sub = 4;
  const sdt = dt / sub;
  for (let s = 0; s < sub; s++) {
    for (const b of bodies) {
      b.x += b.vx * sdt;
      b.y += b.vy * sdt;
      // walls
      if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.82; }
      if (b.x > CARROM_BOARD - b.r) { b.x = CARROM_BOARD - b.r; b.vx = -Math.abs(b.vx) * 0.82; }
      if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.82; }
      if (b.y > CARROM_BOARD - b.r) { b.y = CARROM_BOARD - b.r; b.vy = -Math.abs(b.vy) * 0.82; }
      // pockets
      for (const [px, py] of CARROM_POCKETS) {
        if (Math.hypot(b.x - px, b.y - py) < CARROM_POCKET_R) {
          if (b.isStriker) {
            shotPocket.foul = true;
            b.vx = 0; b.vy = 0;
            b.x = -100; b.y = -100;
          } else if (b.coin) {
            if (b.coin.color === 'white') shotPocket.white += 1;
            else if (b.coin.color === 'black') shotPocket.black += 1;
            else shotPocket.queen = true;
            pocketCoin(state, b.coin, false);
            b.vx = 0; b.vy = 0;
            b.x = -100; b.y = -100;
          }
        }
      }
      // friction
      b.vx *= 0.985;
      b.vy *= 0.985;
      if (Math.abs(b.vx) < 0.4) b.vx = 0;
      if (Math.abs(b.vy) < 0.4) b.vy = 0;
    }
    // circle collisions (elastic, equal mass approximation)
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        if (a.x < -50 || b.x < -50) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const min = a.r + b.r;
        if (dist > 0.001 && dist < min) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (min - dist) / 2;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
          const av = a.vx * nx + a.vy * ny;
          const bv = b.vx * nx + b.vy * ny;
          if (av - bv > 0) {
            a.vx -= (av - bv) * nx;
            a.vy -= (av - bv) * ny;
            b.vx += (av - bv) * nx;
            b.vy += (av - bv) * ny;
          }
        }
      }
    }
  }

  // write back
  for (const b of bodies) {
    if (b.isStriker) {
      state.striker.x = b.x;
      state.striker.y = b.y;
      state.striker.vx = b.vx;
      state.striker.vy = b.vy;
      if (b.x < -50) state.striker.active = false;
    } else if (b.coin && !b.coin.pocketed) {
      b.coin.x = b.x;
      b.coin.y = b.y;
      b.coin.vx = b.vx;
      b.coin.vy = b.vy;
    }
  }

  const stillMoving = bodies.some((b) => b.x > -50 && (Math.abs(b.vx) > 0.4 || Math.abs(b.vy) > 0.4));
  if (!stillMoving) {
    endShot(state);
    return false;
  }
  return true;
}

export function carromAiShoot(state: CarromState) {
  if (state.turn !== 'ai' || state.shooting || state.winner) return;
  const targets = state.coins.filter((c) => !c.pocketed && (c.color === 'black' || c.color === 'queen'));
  const target = targets[Math.floor(Math.random() * targets.length)] || state.coins.find((c) => !c.pocketed);
  if (!target) return;
  const jitter = 26;
  const dx = target.x - state.striker.x + (Math.random() - 0.5) * jitter;
  const dy = target.y - state.striker.y + (Math.random() - 0.5) * jitter;
  carromShoot(state, dx, dy, 0.55 + Math.random() * 0.35);
}
