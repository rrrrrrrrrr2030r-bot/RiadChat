import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Dices, RefreshCw, Trophy, X } from 'lucide-react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  createLudoGame,
  ludoCellOf,
  ludoGlobalIndex,
  ludoLegalMoves,
  ludoRoll,
  ludoMove,
  LUDO_BASE_CELLS,
  LUDO_COLOR_HEX,
  LUDO_FINISHED,
  LUDO_HOME_STRETCH,
  LUDO_MAIN_PATH,
  LUDO_SAFE_CELLS,
  LUDO_STARTS,
  LudoGameState,
  LudoMode,
} from '../games/ludo';
import {
  createCarromGame,
  carromAiShoot,
  carromPlaceStriker,
  carromShoot,
  carromStep,
  CARROM_BOARD,
  CARROM_BASELINE_TOP_Y,
  CARROM_BASELINE_Y,
  CARROM_COIN_R,
  CARROM_POCKETS,
  CARROM_POCKET_R,
  CARROM_STRIKER_R,
  CarromState,
} from '../games/carrom';

export type BoardGameKind = 'ludo' | 'carrom';

interface BoardGamesModalProps {
  open: boolean;
  initialGame?: BoardGameKind;
  onClose: () => void;
  onAnnounce?: (text: string) => void;
  /** Server-linked prize payout when the human wins (once per game). */
  onWin?: (gameName: string, icon: string, payout: number) => void;
}

export const LUDO_PRIZE_GOLD = 250_000;
export const CARROM_PRIZE_GOLD = 500_000;

// ─── Ludo board ─────────────────────────────────────────────────────────────

const LudoBoard: React.FC<{ onAnnounce?: (t: string) => void; onWin?: BoardGamesModalProps['onWin'] }> = ({ onAnnounce, onWin }) => {
  const [mode, setMode] = useState<LudoMode>('ai');
  const [game, setGame] = useState<LudoGameState>(() => createLudoGame('ai'));
  const [rollAnim, setRollAnim] = useState(0);
  const winFiredRef = useRef(false);
  useEffect(() => {
    if (game.winner != null && !winFiredRef.current) {
      winFiredRef.current = true;
      const humanWon = game.seats[game.winner]?.kind === 'human';
      if (humanWon) onWin?.('لودو', '🎲', LUDO_PRIZE_GOLD);
    }
  }, [game.winner, game.seats, onWin]);

  const newGame = useCallback(
    (m: LudoMode) => {
      winFiredRef.current = false;
      setMode(m);
      setGame(createLudoGame(m));
      onAnnounce?.(`🎲 بدأت جولة لودو في الغرفة`);
    },
    [onAnnounce]
  );

  const applyAction = useCallback((fn: (g: LudoGameState) => LudoGameState) => {
    setGame((prev) => {
      const next = { ...prev, pieces: prev.pieces.map((p) => [...p]), seats: prev.seats, log: [...prev.log] };
      fn(next);
      return next;
    });
  }, []);

  const handleRoll = () => {
    setRollAnim((a) => a + 1);
    applyAction(ludoRoll);
  };

  const currentSeat = game.seats[game.current];
  const legal = ludoLegalMoves(game, game.current);
  const isHumanTurn = currentSeat.kind === 'human' && game.winner == null;

  const handlePieceClick = (pieceIdx: number) => {
    if (!isHumanTurn || game.awaitingRoll) return;
    if (legal.includes(pieceIdx)) applyAction((g) => ludoMove(g, pieceIdx));
  };

  // cells lookup for rendering: map "col,row" → color/star
  const cellColors = new Map<string, string>();
  LUDO_MAIN_PATH.forEach(([c, r], idx) => {
    (Object.entries(LUDO_STARTS) as Array<[import('../games/ludo').LudoColor, number]>).forEach(([color, start]) => {
      if (idx === start) cellColors.set(`${c},${r}`, LUDO_COLOR_HEX[color]);
    });
  });
  (Object.entries(LUDO_HOME_STRETCH) as Array<[import('../games/ludo').LudoColor, ReadonlyArray<readonly [number, number]>]>).forEach(
    ([color, cells]) => cells.forEach(([c, r]) => cellColors.set(`${c},${r}`, LUDO_COLOR_HEX[color]))
  );

  const piecePosition = (seatIdx: number, pieceIdx: number): { left: string; top: string; small: boolean } => {
    const pos = game.pieces[seatIdx][pieceIdx];
    let cell: readonly [number, number] | null = null;
    if (pos === -1) cell = LUDO_BASE_CELLS[game.seats[seatIdx].color][pieceIdx];
    else if (pos === LUDO_FINISHED) cell = [7, 7];
    else cell = ludoCellOf(game, seatIdx, pieceIdx);
    // nudge stacked pieces
    let nudgeX = 0;
    let nudgeY = 0;
    let small = false;
    if (pos >= 0 && pos <= 50) {
      const g = ludoGlobalIndex(game, seatIdx, pieceIdx);
      if (g != null) {
        const sharing = game.seats.flatMap((s, si) =>
          s ? game.pieces[si].map((p, pi) => ({ si, pi, p })) : []
        ).filter((x) => x.p >= 0 && x.p <= 50 && ludoGlobalIndex(game, x.si, x.pi) === g);
        if (sharing.length > 1) {
          const order = sharing.findIndex((x) => x.si === seatIdx && x.pi === pieceIdx);
          nudgeX = (order - (sharing.length - 1) / 2) * 0.18;
          nudgeY = (order % 2 === 0 ? -0.14 : 0.14);
          small = true;
        }
      }
    }
    const [c, r] = cell || [7, 7];
    return {
      left: `${(((c + 0.5 + nudgeX) / 15) * 100).toFixed(2)}%`,
      top: `${(((r + 0.5 + nudgeY) / 15) * 100).toFixed(2)}%`,
      small,
    };
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => newGame('ai')}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${mode === 'ai' ? 'bg-violet-600 text-white' : 'bg-white/10 text-slate-300'}`}
          >
            ضد الكمبيوتر
          </button>
          <button
            type="button"
            onClick={() => newGame('2p')}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${mode === '2p' ? 'bg-violet-600 text-white' : 'bg-white/10 text-slate-300'}`}
          >
            لاعبان على نفس الجهاز
          </button>
        </div>
        <button
          type="button"
          onClick={() => newGame(mode)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 text-slate-200 text-[11px] font-bold"
        >
          <RefreshCw className="w-3 h-3" /> جولة جديدة
        </button>
      </div>

      {/* turn indicators */}
      <div className="flex gap-1.5 justify-center">
        {game.seats.map((seat, idx) => (
          <span
            key={seat.color}
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
              game.current === idx && game.winner == null ? 'border-white bg-white/20 text-white' : 'border-white/15 text-slate-400'
            }`}
            style={{ borderColor: game.current === idx ? LUDO_COLOR_HEX[seat.color] : undefined }}
          >
            <span className="inline-block w-2 h-2 rounded-full ml-1" style={{ background: LUDO_COLOR_HEX[seat.color] }} />
            {seat.name}
          </span>
        ))}
      </div>

      {/* board */}
      <div className="relative w-full aspect-square max-w-[420px] mx-auto rounded-2xl overflow-hidden border-2 border-white/20 bg-[#1a1033]">
        <div className="absolute inset-0 grid" style={{ gridTemplateColumns: 'repeat(15, 1fr)', gridTemplateRows: 'repeat(15, 1fr)' }}>
          {Array.from({ length: 225 }, (_, i) => {
            const c = i % 15;
            const r = Math.floor(i / 15);
            const col = cellColors.get(`${c},${r}`);
            const gIdx = LUDO_MAIN_PATH.findIndex(([pc, pr]) => pc === c && pr === r);
            const isSafe = gIdx >= 0 && LUDO_SAFE_CELLS.has(gIdx);
            const isCenter = c >= 6 && c <= 8 && r >= 6 && r <= 8;
            return (
              <div
                key={i}
                className="border border-white/5 flex items-center justify-center text-[9px] sm:text-[11px]"
                style={{
                  background: isCenter
                    ? 'conic-gradient(from 45deg, #ef4444 0deg 90deg, #22c55e 90deg 180deg, #eab308 180deg 270deg, #3b82f6 270deg 360deg)'
                    : col
                      ? col
                      : 'rgba(255,255,255,0.04)',
                }}
              >
                {isSafe && <span className="text-white/90">★</span>}
              </div>
            );
          })}
        </div>
        {/* base circles */}
        {game.seats.map((seat) =>
          LUDO_BASE_CELLS[seat.color].map(([c, r], pi) => (
            <div
              key={`${seat.color}-${pi}`}
              className="absolute rounded-full border-2"
              style={{
                left: `${((c + 0.5) / 15) * 100}%`,
                top: `${((r + 0.5) / 15) * 100}%`,
                width: '5.2%',
                height: '5.2%',
                transform: 'translate(-50%,-50%)',
                borderColor: LUDO_COLOR_HEX[seat.color],
                background: 'rgba(255,255,255,0.08)',
              }}
            />
          ))
        )}
        {/* pieces */}
        {game.seats.map((seat, si) =>
          game.pieces[si].map((_, pi) => {
            const p = piecePosition(si, pi);
            const movable = isHumanTurn && !game.awaitingRoll && legal.includes(pi) && game.current === si;
            return (
              <button
                key={`${seat.color}-${pi}`}
                type="button"
                onClick={() => handlePieceClick(pi)}
                aria-label={`حجر ${seat.name} ${pi + 1}`}
                className={`absolute rounded-full flex items-center justify-center font-black text-white shadow-md transition-all duration-150 ${
                  movable ? 'cursor-pointer ring-2 ring-white animate-pulse z-20' : 'cursor-default z-10'
                }`}
                style={{
                  left: p.left,
                  top: p.top,
                  width: p.small ? '3.4%' : '4.6%',
                  height: p.small ? '3.4%' : '4.6%',
                  transform: 'translate(-50%,-50%)',
                  background: `radial-gradient(circle at 35% 30%, rgba(255,255,255,0.55), ${LUDO_COLOR_HEX[seat.color]} 60%)`,
                  fontSize: 'clamp(7px, 1.6vw, 12px)',
                }}
              >
                {pi + 1}
              </button>
            );
          })
        )}
      </div>

      {/* controls */}
      <div className="flex items-center justify-center gap-3">
        {game.winner != null ? (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-sm font-black">
            <Trophy className="w-4 h-4" /> {game.seats[game.winner].name} فاز!
          </div>
        ) : (
          <>
            <button
              type="button"
              disabled={!isHumanTurn || !game.awaitingRoll}
              onClick={handleRoll}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-l from-red-500 to-orange-500 text-white font-black text-sm disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Dices className={`w-4 h-4 ${rollAnim > 0 ? 'animate-spin' : ''}`} key={rollAnim} />
              رمي النرد
            </button>
            <span className="text-slate-200 text-sm font-bold min-w-16 text-center">
              {game.dice != null ? `🎲 ${game.dice}` : game.awaitingRoll ? `دور ${currentSeat.name}` : 'اختر حجراً نابضاً'}
            </span>
          </>
        )}
      </div>

      <div className="text-center text-[11px] text-slate-400 space-y-0.5">
        {game.log.slice(0, 3).map((l, i) => (
          <div key={i} className={i === 0 ? 'text-slate-200 font-bold' : ''}>{l}</div>
        ))}
      </div>
      <p className="text-center text-[10px] text-slate-500">قواعد مبسطة: 6 للخروج من القاعدة، الأكل يعيد الحجر، بدون حاجز، والوصول للنهاية يحتاج رمية دقيقة.</p>
    </div>
  );
};

// ─── Carrom board ───────────────────────────────────────────────────────────

const CarromBoard: React.FC<{ onAnnounce?: (t: string) => void; onWin?: BoardGamesModalProps['onWin'] }> = ({ onAnnounce, onWin }) => {
  const [game, setGame] = useState<CarromState>(() => createCarromGame());
  const [aim, setAim] = useState<{ dx: number; dy: number; power: number } | null>(null);
  const winFiredRef = useRef(false);
  useEffect(() => {
    if (game.winner === 'player' && !winFiredRef.current) {
      winFiredRef.current = true;
      onWin?.('كيرم', '🫱', CARROM_PRIZE_GOLD);
    }
  }, [game.winner, onWin]);
  const boardRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const rafRef = useRef<number | null>(null);
  const stateRef = useRef(game);
  stateRef.current = game;

  const newGame = useCallback(() => {
    setGame(createCarromGame());
    onAnnounce?.('🫱 بدأت جولة كيرم في الغرفة');
  }, [onAnnounce]);

  const tick = useCallback(() => {
    const s = stateRef.current;
    const cont = carromStep(s, 1 / 60);
    if (s.turn === 'ai' && !s.shooting && !s.winner) {
      carromPlaceStriker(s, 120 + Math.random() * 160);
      carromAiShoot(s);
    }
    setGame({ ...s, coins: s.coins.map((c) => ({ ...c })), striker: { ...s.striker } });
    if (cont) {
      rafRef.current = requestAnimationFrame(tick);
    } else if (s.turn === 'ai' && !s.winner) {
      rafRef.current = requestAnimationFrame(tick);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const toBoard = (clientX: number, clientY: number) => {
    const el = boardRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * CARROM_BOARD,
      y: ((clientY - rect.top) / rect.height) * CARROM_BOARD,
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const s = stateRef.current;
    if (s.turn !== 'player' || s.shooting || s.winner) return;
    const p = toBoard(e.clientX, e.clientY);
    // near baseline band → position striker
    if (Math.abs(p.y - CARROM_BASELINE_Y) < 40) {
      setGame((prev) => {
        const next = { ...prev, striker: { ...prev.striker } };
        carromPlaceStriker(next, p.x);
        return next;
      });
    }
    dragStart.current = p;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragStart.current) return;
    const p = toBoard(e.clientX, e.clientY);
    const dx = p.x - dragStart.current.x;
    const dy = p.y - dragStart.current.y;
    const len = Math.hypot(dx, dy);
    setAim({ dx, dy, power: Math.min(1, len / 160) });
  };

  const onPointerUp = () => {
    const s = stateRef.current;
    if (aim && aim.power > 0.08 && s.turn === 'player' && !s.shooting && !s.winner) {
      const next = { ...s, striker: { ...s.striker }, coins: s.coins.map((c) => ({ ...c })) };
      carromShoot(next, aim.dx, aim.dy, aim.power);
      setGame(next);
      rafRef.current = requestAnimationFrame(tick);
    }
    dragStart.current = null;
    setAim(null);
  };

  useEffect(() => {
    // AI begins its turn automatically when it becomes AI's turn
    if (game.turn === 'ai' && !game.shooting && !game.winner && rafRef.current == null) {
      rafRef.current = requestAnimationFrame(tick);
    }
    if (game.turn === 'player') rafRef.current = null;
  }, [game.turn, game.shooting, game.winner, tick]);

  const scale = 100 / CARROM_BOARD;
  const whiteLeft = game.coins.filter((c) => c.color === 'white' && !c.pocketed).length;
  const blackLeft = game.coins.filter((c) => c.color === 'black' && !c.pocketed).length;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-2 text-[11px] font-bold">
          <span className="px-2 py-0.5 rounded-full bg-white/10 text-slate-100">⚪ أنت: {game.whitePocketed}</span>
          <span className="px-2 py-0.5 rounded-full bg-white/10 text-slate-100">⚫ الكمبيوتر: {game.blackPocketed}</span>
          <span className="px-2 py-0.5 rounded-full bg-white/10 text-slate-100">👑 {game.queenPocketedBy ? (game.queenPocketedBy === 'player' ? 'عندك' : 'عند الكمبيوتر') : 'في المنتصف'}</span>
        </div>
        <button
          type="button"
          onClick={newGame}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 text-slate-200 text-[11px] font-bold"
        >
          <RefreshCw className="w-3 h-3" /> جولة جديدة
        </button>
      </div>

      <div
        ref={boardRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="relative w-full aspect-square max-w-[420px] mx-auto rounded-xl overflow-hidden border-2 border-amber-200/30 touch-none select-none cursor-crosshair"
        style={{ background: 'linear-gradient(135deg,#f5e6c8 0%,#ecd9a8 50%,#e3cB8f 100%)' }}
      >
        {/* centre circle deco */}
        <div className="absolute rounded-full border-2 border-red-900/30" style={{ left: '42%', top: '42%', width: '16%', height: '16%' }} />
        <div className="absolute rounded-full bg-red-800/80" style={{ left: '47%', top: '47%', width: '6%', height: '6%' }} />
        {/* baselines */}
        <div className="absolute bg-red-900/40" style={{ left: '12%', top: `${(CARROM_BASELINE_Y / CARROM_BOARD) * 100}%`, width: '76%', height: '1.2%' }} />
        <div className="absolute bg-red-900/40" style={{ left: '12%', top: `${(CARROM_BASELINE_TOP_Y / CARROM_BOARD) * 100}%`, width: '76%', height: '1.2%' }} />
        {/* pockets */}
        {CARROM_POCKETS.map(([px, py], i) => (
          <div
            key={i}
            className="absolute rounded-full bg-black"
            style={{
              left: `${px * scale}%`,
              top: `${py * scale}%`,
              width: `${(CARROM_POCKET_R * 2 * scale).toFixed(1)}%`,
              height: `${(CARROM_POCKET_R * 2 * scale).toFixed(1)}%`,
              transform: 'translate(-50%,-50%)',
            }}
          />
        ))}
        {/* coins */}
        {game.coins
          .filter((c) => !c.pocketed)
          .map((c) => (
            <div
              key={c.id}
              className="absolute rounded-full border border-black/30"
              style={{
                left: `${c.x * scale}%`,
                top: `${c.y * scale}%`,
                width: `${CARROM_COIN_R * 2 * scale}%`,
                height: `${CARROM_COIN_R * 2 * scale}%`,
                transform: 'translate(-50%,-50%)',
                background:
                  c.color === 'white'
                    ? 'radial-gradient(circle at 35% 30%, #ffffff, #d8d3c3 70%)'
                    : c.color === 'black'
                      ? 'radial-gradient(circle at 35% 30%, #6b7280, #111827 70%)'
                      : 'radial-gradient(circle at 35% 30%, #fde68a, #dc2626 70%)',
              }}
            />
          ))}
        {/* striker */}
        {game.striker.active && (
          <div
            className="absolute rounded-full border-2 border-red-900/60"
            style={{
              left: `${game.striker.x * scale}%`,
              top: `${game.striker.y * scale}%`,
              width: `${CARROM_STRIKER_R * 2 * scale}%`,
              height: `${CARROM_STRIKER_R * 2 * scale}%`,
              transform: 'translate(-50%,-50%)',
              background: 'radial-gradient(circle at 35% 30%, #fff7ed, #f59e0b 65%, #b45309)',
              boxShadow: game.turn === 'player' ? '0 0 10px rgba(245,158,11,0.9)' : 'none',
            }}
          />
        )}
        {/* aim arrow */}
        {aim && aim.power > 0.02 && (
          <svg className="absolute inset-0 w-full h-full pointer-events-none">
            <line
              x1={`${game.striker.x * scale}%`}
              y1={`${game.striker.y * scale}%`}
              x2={`${(game.striker.x + aim.dx * 0.6) * scale}%`}
              y2={`${(game.striker.y + aim.dy * 0.6) * scale}%`}
              stroke="#dc2626"
              strokeWidth="3"
              strokeDasharray="6 4"
            />
          </svg>
        )}
      </div>

      <div className="text-center text-sm font-bold text-slate-100">
        {game.winner ? (
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <Trophy className="w-4 h-4" /> {game.message}
          </span>
        ) : (
          game.message
        )}
      </div>
      <p className="text-center text-[10px] text-slate-500">
        اسحب على اللوح للتصويب · المس الشريط الأحمر السفلي لتحريك المهاجم · الأبيض لك والأسود للكمبيوتر · الملكة = نقطتان
      </p>
      <span className="hidden">{`${whiteLeft}-${blackLeft}`}</span>
    </div>
  );
};

// ─── Modal shell ────────────────────────────────────────────────────────────

export const BoardGamesModal: React.FC<BoardGamesModalProps> = ({ open, initialGame = 'ludo', onClose, onAnnounce, onWin }) => {
  const [active, setActive] = useState<BoardGameKind>(initialGame);
  // Slice 23: focus trap; Escape closes (backdrop/close button already do).
  const trapRef = useFocusTrap(open, onClose);
  useEffect(() => {
    if (open) setActive(initialGame);
  }, [open, initialGame]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={trapRef}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="ألعاب الطاولة"
        >
          <div className="absolute inset-0" onClick={onClose} aria-label="إغلاق" />
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            className="relative z-10 w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-violet-400/30 bg-gradient-to-b from-[#1E1148] to-[#0d0722] text-white shadow-[0_20px_60px_rgba(109,40,217,0.5)]"
          >
            <div className="sticky top-0 z-20 flex items-center justify-between gap-2 px-4 py-3 bg-[#1E1148]/95 backdrop-blur border-b border-violet-400/25">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setActive('ludo')}
                  className={`min-h-[44px] px-4 py-1.5 rounded-full text-xs font-black ${active === 'ludo' ? 'bg-gradient-to-l from-red-500 to-orange-500 text-white' : 'bg-white/10 text-slate-300'}`}
                >
                  🎲 لودو
                </button>
                <button
                  type="button"
                  onClick={() => setActive('carrom')}
                  className={`min-h-[44px] px-4 py-1.5 rounded-full text-xs font-black ${active === 'carrom' ? 'bg-gradient-to-l from-amber-500 to-yellow-500 text-white' : 'bg-white/10 text-slate-300'}`}
                >
                  🫱 كيرم
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق"
                className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center hover:bg-white/20"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 sm:p-4">
              {active === 'ludo' ? <LudoBoard onAnnounce={onAnnounce} onWin={onWin} /> : <CarromBoard onAnnounce={onAnnounce} onWin={onWin} />}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
