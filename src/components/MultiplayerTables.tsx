import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Dices, Eye, Play, Plus, Trophy, Users, X } from 'lucide-react';
import { shallowEqual, shallowListEqual, useAppSelector } from '../context/AppContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  ludoCellOf,
  ludoLegalMoves,
  LUDO_COLOR_HEX,
  LUDO_MAIN_PATH,
  LUDO_SAFE_CELLS,
  type LudoGameState,
} from '../games/ludo';
import {
  CARROM_BOARD,
  CARROM_COIN_R,
  CARROM_POCKETS,
  CARROM_POCKET_R,
  CARROM_STRIKER_R,
  type CarromState,
} from '../games/carrom';
import { CRUSH_SIZE, type CrushState } from '../games/crush';
import type { DominoTile, DominoView } from '../games/domino';
import { COLOR_NAMES, type ColorCard, type ColorsView } from '../games/colors';
import { BALOOT_SUITS, BALOOT_SUIT_NAMES, type BalootCard, type BalootView } from '../games/baloot';
import { JACKAROO_SUITS, JACKAROO_FINISH, JACKAROO_TRACK, jackarooCell, type JackarooCard, type JackarooView } from '../games/jackaroo';
import { OKEY_COLOR_NAMES, type OkeyTile, type OkeyView } from '../games/okey';

type TableGame = 'ludo' | 'carrom' | 'crush' | 'domino' | 'colors' | 'baloot' | 'jackaroo' | 'okey';

interface TablePlayer { userId: string; name: string; seat: number; connected: boolean }
interface GameTable {
  id: string;
  game: TableGame;
  hostId: string;
  status: 'waiting' | 'playing' | 'finished';
  maxPlayers: number;
  minPlayers: number;
  players: TablePlayer[];
  spectatorCount: number;
  currentSeat: number | null;
  turnDeadline: number | null;
  state: LudoGameState | CarromState | CrushState | DominoView | ColorsView | BalootView | JackarooView | OkeyView | null;
  winnerUserId: string | null;
  winnerTeam: number | null;
  finishReason: string | null;
  entryFee?: number;
  prizePool?: number;
  prizeSettled?: boolean;
}

const GAME_LABEL: Record<TableGame, string> = {
  ludo: '🎲 لودو جماعي',
  carrom: '🫱 كيرم جماعي',
  crush: '⭐ سحق النجوم',
  domino: '🧩 دومينو',
  colors: '🎨 ورق الألوان',
  baloot: '♠️ بلوت فرق',
  jackaroo: '🔮 جاكارو فرق',
  okey: '🀄 أوكي 101',
};
const COLOR_HEX = ['#dc2626', '#eab308', '#16a34a', '#7C3AED'];
const CRUSH_TILES = ['⭐', '🌙', '💎', '🍓', '🍇'];

interface TableInvite { id: string; tableId: string; game: TableGame; fromName: string }
interface Tournament {
  id: string; game: TableGame; hostId: string;
  status: 'registration' | 'running' | 'finished' | 'cancelled';
  entryFee: number; prizePool: number; size: number;
  entrants: Array<{ userId: string; name: string }>;
  matches: Array<{ round: 'quarter' | 'semi' | 'final'; tableId: string | null; players: [string, string]; winnerUserId: string | null }>;
  championUserId: string | null;
}
const TOURNAMENT_GAMES: TableGame[] = ['ludo', 'carrom', 'crush', 'domino', 'colors', 'okey'];
interface RankRow { userId: string; name: string; points: number; wins: number; games: number }
async function api(path: string, body?: unknown): Promise<{ ok: boolean; table?: GameTable; tables?: GameTable[]; invites?: TableInvite[]; ranking?: RankRow[]; tournament?: Tournament; tournaments?: Tournament[]; error?: string }> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

export const MultiplayerTables: React.FC<{ open: boolean; onClose: () => void; initialGame?: TableGame | null }> = ({ open, onClose, initialGame = null }) => {
  // Slice 39: section selector. Slice 41: the invite chips render
  // only id/name, so balance/level changes no longer wake the tables.
  const { currentUser } = useAppSelector(
    (app) => ({ currentUser: app.currentUser }),
    shallowEqual
  );
  const inviteUsers = useAppSelector(
    (app) => app.state.users.map((u) => ({ id: u.id, name: u.name })),
    shallowListEqual
  );
  // Slice 23: focus trap; Escape closes (backdrop/close button already do).
  const trapRef = useFocusTrap(open, onClose);
  const [tables, setTables] = useState<GameTable[]>([]);
  const [active, setActive] = useState<GameTable | null>(null);
  const [error, setError] = useState('');
  const [selectedTile, setSelectedTile] = useState<number | null>(null);
  const [selectedDomino, setSelectedDomino] = useState<DominoTile | null>(null);
  const [pendingWild, setPendingWild] = useState<number | null>(null);
  const [aim, setAim] = useState({ strikerX: 200, angle: 0, power: 0.7 });
  const [invites, setInvites] = useState<TableInvite[]>([]);
  const [ranking, setRanking] = useState<RankRow[]>([]);
  const [selectedCard, setSelectedCard] = useState<number | null>(null);
  const [selectedTiles, setSelectedTiles] = useState<number[]>([]);
  const [meldGroups, setMeldGroups] = useState<number[][]>([]);
  const [gameFilter, setGameFilter] = useState<TableGame | null>(null);
  const [entryFee, setEntryFee] = useState(0);
  const [tournamentSize, setTournamentSize] = useState<4 | 8>(4);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = active?.id ?? null;

  const refresh = useCallback(async () => {
    const data = await api('/api/games/tables');
    if (data.ok && data.tables) setTables(data.tables);
    const inv = await api('/api/games/invites');
    if (inv.ok && inv.invites) setInvites(inv.invites);
    const rank = await api('/api/games/ranking/weekly');
    if (rank.ok && rank.ranking) setRanking(rank.ranking);
    const tourn = await api('/api/games/tournaments');
    if (tourn.ok && tourn.tournaments) setTournaments(tourn.tournaments);
    if (activeIdRef.current) {
      const one = await api(`/api/games/tables/${activeIdRef.current}`);
      if (one.ok && one.table) setActive(one.table);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setGameFilter(initialGame);
    refresh();
    const timer = setInterval(refresh, 2500);
    // Live table frames over the app WebSocket endpoint (cookie session).
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        if (activeIdRef.current) ws.send(JSON.stringify({ type: 'game:watch', roomId: activeIdRef.current }));
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'game:table' && msg.table) {
            setTables((prev) => {
              const rest = prev.filter((t) => t.id !== msg.table.id);
              return [msg.table, ...rest];
            });
            if (activeIdRef.current === msg.table.id) setActive(msg.table);
          }
        } catch { /* ignore */ }
      };
    } catch { /* polling fallback */ }
    return () => {
      clearInterval(timer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [open, refresh]);

  const act = async (path: string, body: unknown = {}) => {
    setError('');
    const data = await api(path, body);
    if (!data.ok) {
      setError(data.error || 'حدث خطأ');
      return null;
    }
    if (data.table) {
      setActive(data.table);
      wsRef.current?.send(JSON.stringify({ type: 'game:watch', roomId: data.table.id }));
    }
    refresh();
    return data;
  };

  useEffect(() => {
    setSelectedDomino(null);
    setPendingWild(null);
    setSelectedCard(null);
    setSelectedTiles([]);
    setMeldGroups([]);
  }, [active?.id, active?.currentSeat, active?.status]);

  const mySeat = active?.players.find((p) => p.userId === currentUser.id)?.seat ?? null;
  const myTurn = active?.status === 'playing' && mySeat != null && active.currentSeat === mySeat;
  const winnerName = active?.players.find((p) => p.userId === active.winnerUserId)?.name;

  const renderLudo = (s: LudoGameState) => {
    const legal = myTurn && !s.awaitingRoll && mySeat != null ? ludoLegalMoves(s, mySeat) : [];
    return (
      <div className="flex flex-col gap-2">
        <div className="relative w-full aspect-square max-w-[400px] mx-auto rounded-2xl overflow-hidden border-2 border-white/20 bg-[#1a1033]">
          <div className="absolute inset-0 grid" style={{ gridTemplateColumns: 'repeat(15,1fr)', gridTemplateRows: 'repeat(15,1fr)' }}>
            {Array.from({ length: 225 }, (_, i) => {
              const c = i % 15, r = Math.floor(i / 15);
              const gIdx = LUDO_MAIN_PATH.findIndex(([pc, pr]) => pc === c && pr === r);
              return (
                <div key={i} className="border border-white/5 flex items-center justify-center text-[9px]" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  {gIdx >= 0 && LUDO_SAFE_CELLS.has(gIdx) ? '★' : ''}
                </div>
              );
            })}
          </div>
          {s.seats.map((seat, si) =>
            s.pieces[si].map((_, pi) => {
              const cell = ludoCellOf(s, si, pi) || [7, 7];
              const movable = myTurn && si === mySeat && legal.includes(pi);
              return (
                <button
                  key={`${si}-${pi}`}
                  type="button"
                  aria-label={`حجر ${seat.name} ${pi + 1}`}
                  onClick={() => movable && act(`/api/games/tables/${active!.id}/action`, { action: 'move', piece: pi })}
                  className={`absolute rounded-full text-white font-black flex items-center justify-center ${movable ? 'ring-2 ring-white animate-pulse cursor-pointer z-20' : 'z-10'}`}
                  style={{
                    left: `${(((cell[0] + 0.5) / 15) * 100).toFixed(2)}%`,
                    top: `${(((cell[1] + 0.5) / 15) * 100).toFixed(2)}%`,
                    width: '4.6%', height: '4.6%', transform: 'translate(-50%,-50%)',
                    background: LUDO_COLOR_HEX[seat.color], fontSize: 10,
                  }}
                >
                  {pi + 1}
                </button>
              );
            })
          )}
        </div>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            disabled={!myTurn || !s.awaitingRoll}
            onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'roll' })}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-l from-red-500 to-orange-500 text-white font-black text-sm disabled:opacity-40"
          >
            <Dices className="w-4 h-4" /> رمي النرد
          </button>
          <span className="text-slate-200 text-sm font-bold">
            {s.dice != null ? `🎲 ${s.dice}` : `دور ${s.seats[s.current]?.name ?? ''}`}
          </span>
        </div>
        <div className="text-center text-[11px] text-slate-300">{s.log[0]}</div>
      </div>
    );
  };

  const renderCarrom = (s: CarromState) => {
    const scale = 100 / CARROM_BOARD;
    const shoot = () => {
      const rad = (aim.angle * Math.PI) / 180;
      const dirY = mySeat === 0 ? -Math.cos(rad) : Math.cos(rad);
      act(`/api/games/tables/${active!.id}/action`, {
        action: 'shoot', strikerX: aim.strikerX, dx: Math.sin(rad) * 100, dy: dirY * 100, power: aim.power,
      });
    };
    return (
      <div className="flex flex-col gap-2">
        <div className="flex gap-2 justify-center text-[11px] font-bold">
          <span className="px-2 py-0.5 rounded-full bg-white/10">⚪ {active!.players[0]?.name}: {s.whitePocketed}</span>
          <span className="px-2 py-0.5 rounded-full bg-white/10">⚫ {active!.players[1]?.name}: {s.blackPocketed}</span>
        </div>
        <div className="relative w-full aspect-square max-w-[400px] mx-auto rounded-xl overflow-hidden border-2 border-amber-200/30" style={{ background: 'linear-gradient(135deg,#f5e6c8,#e3cb8f)' }}>
          {CARROM_POCKETS.map(([px, py], i) => (
            <div key={i} className="absolute rounded-full bg-black" style={{ left: `${px * scale}%`, top: `${py * scale}%`, width: `${CARROM_POCKET_R * 2 * scale}%`, height: `${CARROM_POCKET_R * 2 * scale}%`, transform: 'translate(-50%,-50%)' }} />
          ))}
          {s.coins.filter((c) => !c.pocketed).map((c) => (
            <div key={c.id} className="absolute rounded-full border border-black/30" style={{ left: `${c.x * scale}%`, top: `${c.y * scale}%`, width: `${CARROM_COIN_R * 2 * scale}%`, height: `${CARROM_COIN_R * 2 * scale}%`, transform: 'translate(-50%,-50%)', background: c.color === 'white' ? '#f8f5ea' : c.color === 'black' ? '#1f2937' : '#dc2626' }} />
          ))}
          {s.striker.active && (
            <div className="absolute rounded-full border-2 border-red-900/60" style={{ left: `${(myTurn ? aim.strikerX : s.striker.x) * scale}%`, top: `${s.striker.y * scale}%`, width: `${CARROM_STRIKER_R * 2 * scale}%`, height: `${CARROM_STRIKER_R * 2 * scale}%`, transform: 'translate(-50%,-50%)', background: '#f59e0b' }} />
          )}
        </div>
        <div className="text-center text-sm font-bold text-slate-100">{s.message}</div>
        {myTurn && (
          <div className="space-y-1.5 text-[11px] text-slate-300">
            <label className="flex items-center gap-2">الموضع
              <input type="range" min={40} max={360} value={aim.strikerX} onChange={(e) => setAim({ ...aim, strikerX: Number(e.target.value) })} className="flex-1" />
            </label>
            <label className="flex items-center gap-2">الزاوية
              <input type="range" min={-60} max={60} value={aim.angle} onChange={(e) => setAim({ ...aim, angle: Number(e.target.value) })} className="flex-1" />
            </label>
            <label className="flex items-center gap-2">القوة
              <input type="range" min={10} max={100} value={aim.power * 100} onChange={(e) => setAim({ ...aim, power: Number(e.target.value) / 100 })} className="flex-1" />
            </label>
            <button type="button" onClick={shoot} className="w-full py-2 rounded-full bg-gradient-to-l from-amber-500 to-yellow-500 text-white font-black text-sm">🎯 سدد</button>
          </div>
        )}
      </div>
    );
  };

  const renderCrush = (s: CrushState) => (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2 justify-center text-[11px] font-bold">
        {active!.players.map((p, i) => (
          <span key={p.userId} className={`px-2 py-0.5 rounded-full ${s.current === i && active!.status === 'playing' ? 'bg-violet-600 text-white' : 'bg-white/10'}`}>
            {p.name}: {s.scores[i]} ⭐ · {s.turnsLeft[i]} دور
          </span>
        ))}
      </div>
      <div className="grid mx-auto w-full max-w-[400px] aspect-square gap-1" style={{ gridTemplateColumns: `repeat(${CRUSH_SIZE},1fr)` }}>
        {s.board.map((v, i) => (
          <button
            key={i}
            type="button"
            aria-label={`نجمة ${i + 1}`}
            disabled={!myTurn}
            onClick={() => {
              if (selectedTile == null) setSelectedTile(i);
              else {
                act(`/api/games/tables/${active!.id}/action`, { action: 'swap', a: selectedTile, b: i });
                setSelectedTile(null);
              }
            }}
            className={`rounded-lg text-lg flex items-center justify-center bg-white/10 ${selectedTile === i ? 'ring-2 ring-amber-300 bg-amber-400/30' : ''}`}
          >
            {CRUSH_TILES[v]}
          </button>
        ))}
      </div>
      <p className="text-center text-[11px] text-slate-400">اختر نجمتين متجاورتين لتبديلهما؛ التبديل بلا مطابقة يُرفض من الخادم.</p>
    </div>
  );

  const handCountsRow = (counts: number[], unit: string) => (
    <div className="flex flex-wrap gap-1.5 justify-center text-[11px] font-bold">
      {active!.players.map((p, i) => (
        <span key={p.userId} className={`px-2 py-0.5 rounded-full ${active!.currentSeat === i && active!.status === 'playing' ? 'bg-amber-500 text-white' : 'bg-white/10'}`}>
          {p.name}: {counts[i]} {unit}
        </span>
      ))}
    </div>
  );

  const renderDomino = (s: DominoView) => {
    const endsFor = (tile: DominoTile) =>
      s.legalMoves.filter((m) => m.tile[0] === tile[0] && m.tile[1] === tile[1]).map((m) => m.end);
    const play = (tile: DominoTile, end: 'left' | 'right') => {
      setSelectedDomino(null);
      act(`/api/games/tables/${active!.id}/action`, { action: 'play', tile, end });
    };
    const tileBox = (t: DominoTile, key: string) => (
      <span key={key} className="inline-flex items-center gap-0.5 rounded-md bg-[#f8f5ea] text-slate-900 font-black text-xs px-1.5 py-1 shrink-0" dir="ltr">
        {t[0]}<span className="text-slate-400">|</span>{t[1]}
      </span>
    );
    return (
      <div className="flex flex-col gap-2">
        {handCountsRow(s.handCounts, 'قطعة')}
        <div className="rounded-2xl bg-emerald-900/50 border border-emerald-300/20 px-2 py-3">
          {s.board.length === 0 ? (
            <p className="text-center text-xs text-emerald-100">
              الطاولة فارغة{s.mustPlay ? ` — الافتتاح بـ [${s.mustPlay[0]}|${s.mustPlay[1]}]` : ''}
            </p>
          ) : (
            <>
              <div className="flex gap-1 overflow-x-auto pb-1" dir="ltr">
                {s.board.map((t, i) => tileBox(t, `b${i}`))}
              </div>
              <p className="text-center text-[11px] text-emerald-200 mt-1">
                الطرفان المفتوحان: <b>{s.leftEnd}</b> و<b>{s.rightEnd}</b> · المخزون: {s.boneyardCount} قطعة
              </p>
            </>
          )}
        </div>
        {mySeat != null && (
          <>
            <p className="text-[11px] text-slate-300 font-bold">قطعك (لا يراها غيرك):</p>
            <div className="flex flex-wrap gap-1.5" dir="ltr">
              {s.myHand.map((t, i) => {
                const ends = myTurn ? endsFor(t) : [];
                const selected = selectedDomino?.[0] === t[0] && selectedDomino?.[1] === t[1];
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={!myTurn || ends.length === 0}
                    onClick={() => {
                      if (ends.length === 1) play(t, ends[0]);
                      else setSelectedDomino(selected ? null : t);
                    }}
                    className={`inline-flex items-center gap-0.5 rounded-md font-black text-sm px-2 py-1.5 ${ends.length ? 'bg-[#f8f5ea] text-slate-900 cursor-pointer' : 'bg-white/10 text-slate-400'} ${selected ? 'ring-2 ring-amber-300' : ''}`}
                  >
                    {t[0]}<span className="opacity-50">|</span>{t[1]}
                  </button>
                );
              })}
            </div>
            {myTurn && selectedDomino && (
              <div className="flex gap-2">
                <button type="button" onClick={() => play(selectedDomino, 'left')} className="flex-1 py-2 rounded-full bg-violet-600 font-black text-sm">⬅️ ضع على الطرف {s.leftEnd}</button>
                <button type="button" onClick={() => play(selectedDomino, 'right')} className="flex-1 py-2 rounded-full bg-fuchsia-600 font-black text-sm">ضع على الطرف {s.rightEnd} ➡️</button>
              </div>
            )}
            {myTurn && s.canDraw && (
              <button type="button" onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'draw' })} className="w-full py-2 rounded-full bg-gradient-to-l from-amber-500 to-yellow-500 text-white font-black text-sm">
                🧩 لا قطعة مناسبة — اسحب من المخزون ({s.boneyardCount})
              </button>
            )}
            {myTurn && s.canPass && (
              <button type="button" onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'pass' })} className="w-full py-2 rounded-full bg-white/15 font-black text-sm">
                ⏭️ مرّر (المخزون فارغ)
              </button>
            )}
          </>
        )}
        <div className="text-center text-[11px] text-slate-300">{s.log[0]}</div>
      </div>
    );
  };

  const colorCardLabel = (c: ColorCard) =>
    c.kind === 'num' ? String(c.value)
    : c.kind === 'skip' ? '⏭️'
    : c.kind === 'reverse' ? '🔄'
    : c.kind === 'draw2' ? '+2'
    : c.kind === 'wild' ? '🌈'
    : '🌈+4';

  const renderColors = (s: ColorsView) => {
    const playCard = (c: ColorCard) => {
      if (c.kind === 'wild' || c.kind === 'wild4') { setPendingWild(c.id); return; }
      act(`/api/games/tables/${active!.id}/action`, { action: 'play', cardId: c.id });
    };
    return (
      <div className="flex flex-col gap-2">
        {handCountsRow(s.handCounts, 'ورقة')}
        <div className="flex items-center justify-center gap-3">
          <div
            className="w-16 h-24 rounded-xl flex flex-col items-center justify-center font-black text-2xl text-white shadow-lg border-2 border-white/40"
            style={{ background: s.topCard.color >= 0 ? COLOR_HEX[s.topCard.color] : 'linear-gradient(135deg,#dc2626,#eab308,#16a34a,#7C3AED)' }}
          >
            {colorCardLabel(s.topCard)}
            <span className="text-[10px]">{s.topCard.color >= 0 ? COLOR_NAMES[s.topCard.color] : 'برّي'}</span>
          </div>
          <div className="text-xs font-bold space-y-1">
            <div>اللون الحالي: <span className="px-2 py-0.5 rounded-full text-white" style={{ background: COLOR_HEX[s.currentColor] }}>{COLOR_NAMES[s.currentColor]}</span></div>
            <div className="text-slate-300">الاتجاه {s.direction === 1 ? '➡️' : '⬅️'} · كومة السحب: {s.drawCount}</div>
            <div className="text-slate-300">{s.log[0]}</div>
          </div>
        </div>
        {mySeat != null && (
          <>
            <p className="text-[11px] text-slate-300 font-bold">ورقك (لا يراه غيرك) — طابق اللون أو الرقم أو الرمز:</p>
            <div className="flex flex-wrap gap-1.5 justify-center">
              {s.myHand.map((c) => {
                const playable = myTurn && s.playableIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={!playable}
                    onClick={() => playCard(c)}
                    className={`w-11 h-16 rounded-lg flex flex-col items-center justify-center font-black text-white border-2 ${playable ? 'border-white cursor-pointer -translate-y-1' : 'border-white/20 opacity-60'} ${s.drawnId === c.id ? 'ring-2 ring-amber-300' : ''} ${pendingWild === c.id ? 'ring-2 ring-white' : ''}`}
                    style={{ background: c.color >= 0 ? COLOR_HEX[c.color] : 'linear-gradient(135deg,#dc2626,#eab308,#16a34a,#7C3AED)' }}
                  >
                    <span className="text-base leading-none">{colorCardLabel(c)}</span>
                    <span className="text-[8px]">{c.color >= 0 ? COLOR_NAMES[c.color] : 'برّي'}</span>
                  </button>
                );
              })}
            </div>
            {myTurn && pendingWild != null && (
              <div className="flex items-center gap-2 justify-center">
                <span className="text-xs font-bold">اختر اللون:</span>
                {COLOR_NAMES.map((name, i) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => {
                      act(`/api/games/tables/${active!.id}/action`, { action: 'play', cardId: pendingWild, color: i });
                      setPendingWild(null);
                    }}
                    className="min-h-[44px] px-3 py-1.5 rounded-full text-white text-xs font-black"
                    style={{ background: COLOR_HEX[i] }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            {myTurn && s.phase === 'play' && (
              <button type="button" onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'draw' })} className="w-full py-2 rounded-full bg-gradient-to-l from-amber-500 to-yellow-500 text-white font-black text-sm">
                🎴 اسحب ورقة
              </button>
            )}
            {myTurn && s.phase === 'afterDraw' && (
              <button type="button" onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'pass' })} className="w-full py-2 rounded-full bg-white/15 font-black text-sm">
                ⏭️ مرّر بعد السحب (أو العب الورقة المسحوبة المميزة)
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  const balootCardBox = (c: BalootCard, extra = '') => (
    <span className={`inline-flex flex-col items-center justify-center w-11 h-16 rounded-lg bg-[#f8f5ea] font-black shadow ${c.suit === 1 || c.suit === 2 ? 'text-red-600' : 'text-slate-900'} ${extra}`}>
      <span className="text-base leading-none">{c.rank}</span>
      <span className="text-sm leading-none">{BALOOT_SUITS[c.suit]}</span>
    </span>
  );

  const renderBaloot = (s: BalootView) => {
    const teamNames = (team: number) =>
      active!.players.filter((p) => p.seat % 2 === team).map((p) => p.name).join(' + ');
    const sortedHand = [...s.myHand].sort((a, b) => a.suit - b.suit);
    return (
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2 text-center text-[11px] font-bold">
          {[0, 1].map((team) => (
            <div key={team} className={`rounded-xl px-2 py-2 border ${mySeat != null && mySeat % 2 === team ? 'border-amber-300 bg-amber-400/15' : 'border-white/10 bg-white/5'}`}>
              <div className="truncate">{teamNames(team)}</div>
              <div className="text-base font-black">{s.matchScores[team]} <span className="text-[10px] text-slate-400">/ {s.target}</span></div>
              <div className="text-slate-300">أكلات {s.tricksWon[team]} · نقاط الجولة {s.roundPoints[team]}</div>
            </div>
          ))}
        </div>
        <p className="text-center text-xs font-bold text-slate-200">
          الجولة {s.round}
          {s.contract
            ? ` · ${s.contract.type === 'sun' ? '☀️ صن' : `🃏 حكم ${BALOOT_SUIT_NAMES[s.contract.trump!]} ${BALOOT_SUITS[s.contract.trump!]}`} — المشتري: ${active!.players[s.contract.buyer]?.name}`
            : ' · مرحلة المزايدة'}
        </p>
        {s.lastRound && <p className="text-center text-[11px] text-amber-200">{s.lastRound}</p>}

        {s.phase === 'bidding' && (
          <div className="rounded-2xl bg-white/5 border border-white/10 px-3 py-3 space-y-2">
            <div className="flex items-center justify-center gap-3">
              <span className="text-xs font-bold">الورقة المكشوفة:</span>
              {balootCardBox(s.flipped)}
              <span className="text-xs text-slate-300">الحكم على {BALOOT_SUIT_NAMES[s.flipped.suit]}</span>
            </div>
            <div className="flex flex-wrap gap-1.5 justify-center text-[11px] font-bold">
              {active!.players.map((p, i) => (
                <span key={p.userId} className="px-2 py-0.5 rounded-full bg-white/10">
                  {p.name}: {s.bids[i] === 'sun' ? '☀️ صن' : s.bids[i] === 'hokm' ? '🃏 حكم' : s.bids[i] === 'pass' ? 'مرّر' : '…'}
                </span>
              ))}
            </div>
            {myTurn && (
              <div className="flex gap-2">
                <button type="button" disabled={s.contract?.type === 'sun'} onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'bid', bid: 'hokm' })} className="flex-1 py-2 rounded-full bg-emerald-600 font-black text-sm disabled:opacity-40">🃏 حكم {BALOOT_SUIT_NAMES[s.flipped.suit]}</button>
                <button type="button" disabled={s.contract?.type === 'sun'} onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'bid', bid: 'sun' })} className="flex-1 py-2 rounded-full bg-amber-500 font-black text-sm disabled:opacity-40">☀️ صن</button>
                <button type="button" onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'bid', bid: 'pass' })} className="flex-1 py-2 rounded-full bg-white/15 font-black text-sm">مرّر</button>
              </div>
            )}
          </div>
        )}

        {s.phase !== 'bidding' && (
          <div className="rounded-2xl bg-emerald-900/50 border border-emerald-300/20 px-2 py-3 min-h-[96px]">
            {s.trick.length === 0 ? (
              <p className="text-center text-xs text-emerald-100 py-4">الأكلة جديدة — {active!.players[s.current]?.name} يبدأ</p>
            ) : (
              <div className="flex gap-3 justify-center">
                {s.trick.map((play) => (
                  <div key={play.seat} className="flex flex-col items-center gap-1">
                    {balootCardBox(play.card)}
                    <span className="text-[10px] font-bold text-emerald-100 max-w-[52px] truncate">{active!.players[play.seat]?.name}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {mySeat != null && (
          <>
            <p className="text-[11px] text-slate-300 font-bold">
              ورقك (لا يراه غيرك){mySeat % 2 === 0 ? ' — فريقك: أنت وشريكك المقابل' : ' — فريقك: أنت وشريكك المقابل'}:
            </p>
            <div className="flex flex-wrap gap-1.5 justify-center">
              {sortedHand.map((c) => {
                const legal = myTurn && s.legalIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={!legal}
                    onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'play', cardId: c.id })}
                    className={legal ? 'cursor-pointer -translate-y-1 ring-2 ring-amber-300 rounded-lg' : 'opacity-70'}
                  >
                    {balootCardBox(c)}
                  </button>
                );
              })}
            </div>
          </>
        )}
        <div className="text-center text-[11px] text-slate-300">{s.log[0]}</div>
      </div>
    );
  };

  const jackarooCardBox = (c: JackarooCard) => (
    <span className={`inline-flex flex-col items-center justify-center w-11 h-16 rounded-lg bg-[#f8f5ea] font-black shadow ${c.suit === 1 || c.suit === 2 ? 'text-red-600' : 'text-slate-900'}`}>
      <span className="text-base leading-none">{c.rank}</span>
      <span className="text-sm leading-none">{JACKAROO_SUITS[c.suit]}</span>
    </span>
  );

  const renderJackaroo = (s: JackarooView) => {
    const teamNames = (team: number) =>
      active!.players.filter((p) => p.seat % 2 === team).map((p) => p.name).join(' + ');
    const finished = (team: number) =>
      [team, team + 2].reduce((n, seat) => n + s.marbles[seat].filter((m) => m >= JACKAROO_FINISH).length, 0);
    const legalForCard = selectedCard == null ? [] : s.legalMoves.filter((m) => m.cardId === selectedCard);
    // Loop board: 64 cells around a square perimeter (17 per side).
    const cellPos = (cell: number): [number, number] => {
      const side = Math.floor(cell / 16), i = cell % 16;
      return side === 0 ? [i, 16] : side === 1 ? [0, 16 - i] : side === 2 ? [16 - i, 0] : [16, i];
    };
    return (
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2 text-center text-[11px] font-bold">
          {[0, 1].map((team) => (
            <div key={team} className={`rounded-xl px-2 py-2 border ${mySeat != null && mySeat % 2 === team ? 'border-amber-300 bg-amber-400/15' : 'border-white/10 bg-white/5'}`}>
              <div className="truncate">{teamNames(team)}</div>
              <div className="text-slate-300">أحجار منتهية {finished(team)}/8</div>
            </div>
          ))}
        </div>
        <div className="relative w-full aspect-square max-w-[400px] mx-auto rounded-2xl overflow-hidden border-2 border-white/20 bg-[#140b2e]">
          {Array.from({ length: 64 }, (_, cell) => {
            const [cx, cy] = cellPos(cell);
            const safe = cell % 16 === 0;
            return (
              <div key={cell} className="absolute rounded-full flex items-center justify-center text-[8px]"
                style={{ left: `${((cx + 0.5) / 17) * 100}%`, top: `${((cy + 0.5) / 17) * 100}%`, width: '4.4%', height: '4.4%', transform: 'translate(-50%,-50%)', background: safe ? 'rgba(245,158,11,.55)' : 'rgba(255,255,255,.10)' }}>
                {safe ? '★' : ''}
              </div>
            );
          })}
          <div className="absolute inset-[18%] rounded-2xl bg-white/5 border border-white/10 flex flex-col items-center justify-center gap-1 text-[10px] font-bold text-slate-300 px-2 text-center">
            <span>🏠 مناطق البيت والقواعد</span>
            {active!.players.map((p, seat) => (
              <span key={p.userId} className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: COLOR_HEX[seat] }} />
                {p.name}: قاعدة {s.marbles[seat].filter((m) => m === -1).length} · بيت {s.marbles[seat].filter((m) => m >= JACKAROO_TRACK && m < JACKAROO_FINISH).length} · منتهٍ {s.marbles[seat].filter((m) => m >= JACKAROO_FINISH).length}
              </span>
            ))}
          </div>
          {s.marbles.map((row, seat) =>
            row.map((pos, mi) => {
              const cell = jackarooCell(seat, pos);
              if (cell == null) return null;
              const [cx, cy] = cellPos(cell);
              const movable = myTurn && seat === mySeat && legalForCard.some((m) => m.marble === mi);
              return (
                <button key={`${seat}-${mi}`} type="button" aria-label={`حجر ${active!.players[seat]?.name} ${mi + 1}`}
                  onClick={() => movable && act(`/api/games/tables/${active!.id}/action`, { action: 'play', cardId: selectedCard, marble: mi, exit: legalForCard.find((m) => m.marble === mi)?.exit ?? false })}
                  className={`absolute rounded-full text-white font-black flex items-center justify-center ${movable ? 'ring-2 ring-white animate-pulse cursor-pointer z-20' : 'z-10'}`}
                  style={{ left: `${((cx + 0.5) / 17) * 100}%`, top: `${((cy + 0.5) / 17) * 100}%`, width: '5%', height: '5%', transform: 'translate(-50%,-50%)', background: COLOR_HEX[seat], fontSize: 10 }}>
                  {mi + 1}
                </button>
              );
            })
          )}
        </div>
        <p className="text-center text-[11px] text-slate-300">
          الخروج من القاعدة بآس أو ملك · الأسر بإعادة حجر الخصم للقاعدة · ★ خلايا آمنة
          {s.topDiscard ? ` · آخر ورقة: ${s.topDiscard.rank}${JACKAROO_SUITS[s.topDiscard.suit]}` : ''}
        </p>
        {mySeat != null && (
          <>
            <p className="text-[11px] text-slate-300 font-bold">ورقك (لا يراه غيرك) — اختر ورقة ثم حجراً:</p>
            <div className="flex flex-wrap gap-1.5 justify-center">
              {s.myHand.map((c) => {
                const playable = myTurn && s.legalMoves.some((m) => m.cardId === c.id);
                return (
                  <button key={c.id} type="button" disabled={!myTurn}
                    onClick={() => setSelectedCard(selectedCard === c.id ? null : c.id)}
                    className={`${playable ? 'cursor-pointer -translate-y-1' : 'opacity-60'} ${selectedCard === c.id ? 'ring-2 ring-amber-300 rounded-lg' : ''}`}>
                    {jackarooCardBox(c)}
                  </button>
                );
              })}
            </div>
            {myTurn && selectedCard != null && legalForCard.some((m) => m.exit) && (
              <button type="button"
                onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'play', cardId: selectedCard, marble: legalForCard.find((m) => m.exit)!.marble, exit: true })}
                className="w-full py-2 rounded-full bg-gradient-to-l from-emerald-500 to-teal-500 text-white font-black text-sm">
                🚪 أخرج حجراً من القاعدة
              </button>
            )}
            {myTurn && s.legalMoves.length === 0 && selectedCard != null && (
              <button type="button"
                onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'discard', cardId: selectedCard })}
                className="w-full py-2 rounded-full bg-white/15 font-black text-sm">
                ⏭️ لا حركة ممكنة — ارمِ الورقة المختارة ومرّر
              </button>
            )}
          </>
        )}
        <div className="text-center text-[11px] text-slate-300">{s.log[0]}</div>
      </div>
    );
  };

  const OKEY_HEX = ['#dc2626', '#1f2937', '#7C3AED', '#ca8a04'];
  const okeyTileBox = (t: OkeyTile, s: OkeyView) => {
    const wild = t.color === -1 || (t.color === s.okeyColor && t.value === s.okeyValue);
    return (
      <span className={`inline-flex flex-col items-center justify-center w-9 h-12 rounded-md bg-[#f8f5ea] font-black shadow border ${wild ? 'border-amber-400 ring-1 ring-amber-300' : 'border-black/10'}`}
        style={{ color: t.color === -1 ? '#7c3aed' : OKEY_HEX[t.color] }}>
        <span className="text-sm leading-none">{t.color === -1 ? '★' : t.value}</span>
        <span className="text-[8px] leading-none">{t.color === -1 ? 'جوكر' : OKEY_COLOR_NAMES[t.color]}{wild && t.color !== -1 ? ' أوكي' : ''}</span>
      </span>
    );
  };

  const renderOkey = (s: OkeyView) => {
    const sortedRack = [...s.myRack].sort((a, b) => a.color - b.color || a.value - b.value);
    const toggleTile = (id: number) =>
      setSelectedTiles((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    return (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5 justify-center text-[11px] font-bold">
          {active!.players.map((p, i) => (
            <span key={p.userId} className={`px-2 py-0.5 rounded-full ${active!.currentSeat === i && active!.status === 'playing' ? 'bg-amber-500 text-white' : 'bg-white/10'}`}>
              {p.name}: {s.rackCounts[i]} بلاطة · جزاء {s.penalties[i]}{s.opened[i] ? ' · فاتح ✅' : ''}
            </span>
          ))}
        </div>
        <div className="flex items-center justify-center gap-4 text-xs font-bold">
          <span className="flex items-center gap-1.5">المؤشر {okeyTileBox(s.indicator, s)}</span>
          <span>الأوكي: <b style={{ color: OKEY_HEX[s.okeyColor] }}>{s.okeyValue} {OKEY_COLOR_NAMES[s.okeyColor]}</b></span>
          <span className="text-slate-300">الجولة {s.round} · الكومة {s.pileCount}</span>
          {s.topDiscard && <span className="flex items-center gap-1.5">المرميّة {okeyTileBox(s.topDiscard, s)}</span>}
        </div>
        {s.lastRound && <p className="text-center text-[11px] text-amber-200">{s.lastRound}</p>}
        {s.melds.length > 0 && (
          <div className="rounded-2xl bg-emerald-900/50 border border-emerald-300/20 px-2 py-2 space-y-1.5 max-h-36 overflow-y-auto">
            {s.melds.map((m, i) => (
              <div key={i} className="flex items-center gap-1 flex-wrap">
                <span className="text-[10px] font-bold text-emerald-100 w-16 truncate">{active!.players[m.seat]?.name} ({m.points})</span>
                {m.tiles.map((t) => <span key={t.id}>{okeyTileBox(t, s)}</span>)}
              </div>
            ))}
          </div>
        )}
        {mySeat != null && (
          <>
            <p className="text-[11px] text-slate-300 font-bold">
              بلاطاتك (لا يراها غيرك){s.opened[mySeat] ? '' : ' — الفتح يحتاج مجموعات بـ101 نقطة'}:
            </p>
            <div className="flex flex-wrap gap-1 justify-center">
              {sortedRack.map((t) => (
                <button key={t.id} type="button" disabled={!myTurn}
                  onClick={() => toggleTile(t.id)}
                  className={`${selectedTiles.includes(t.id) ? 'ring-2 ring-amber-300 rounded-md -translate-y-1' : ''} ${meldGroups.flat().includes(t.id) ? 'opacity-40' : ''}`}>
                  {okeyTileBox(t, s)}
                </button>
              ))}
            </div>
            {myTurn && s.phase === 'draw' && (
              <div className="flex gap-2">
                <button type="button" onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'draw', from: 'pile' })}
                  className="flex-1 py-2 rounded-full bg-gradient-to-l from-amber-500 to-yellow-500 text-white font-black text-sm">🀄 اسحب من الكومة</button>
                <button type="button" disabled={!s.topDiscard} onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'draw', from: 'discard' })}
                  className="flex-1 py-2 rounded-full bg-white/15 font-black text-sm disabled:opacity-40">خذ المرميّة</button>
              </div>
            )}
            {myTurn && s.phase === 'discard' && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <button type="button" disabled={selectedTiles.length < 3}
                    onClick={() => { setMeldGroups((g) => [...g, selectedTiles]); setSelectedTiles([]); }}
                    className="flex-1 py-2 rounded-full bg-violet-600 font-black text-xs disabled:opacity-40">
                    ➕ أضف المحدد كمجموعة ({meldGroups.length} مجموعة جاهزة)
                  </button>
                  <button type="button" disabled={meldGroups.length === 0}
                    onClick={async () => { const r = await act(`/api/games/tables/${active!.id}/action`, { action: 'lay', groups: meldGroups }); if (r) { setMeldGroups([]); setSelectedTiles([]); } }}
                    className="flex-1 py-2 rounded-full bg-gradient-to-l from-emerald-500 to-teal-500 text-white font-black text-xs disabled:opacity-40">
                    🎉 أنزل المجموعات{s.opened[mySeat] ? '' : ' وافتح (101+)'}
                  </button>
                  {meldGroups.length > 0 && (
                    <button type="button" onClick={() => setMeldGroups([])} className="px-3 py-2 rounded-full bg-white/10 font-black text-xs">إلغاء</button>
                  )}
                </div>
                <button type="button" disabled={selectedTiles.length !== 1}
                  onClick={() => act(`/api/games/tables/${active!.id}/action`, { action: 'discard', tileId: selectedTiles[0] })}
                  className="w-full py-2 rounded-full bg-gradient-to-l from-rose-500 to-orange-500 text-white font-black text-sm disabled:opacity-40">
                  🗑️ ارمِ البلاطة المحددة وأنهِ دورك
                </button>
                <p className="text-center text-[10px] text-slate-400">حدّد بلاطات مجموعة (3+ متسلسلة بنفس اللون أو نفس الرقم بألوان مختلفة) ثم أضفها، أو حدّد بلاطة واحدة للرمي.</p>
              </div>
            )}
          </>
        )}
        <div className="text-center text-[11px] text-slate-300">{s.log[0]}</div>
      </div>
    );
  };


  return (
    <AnimatePresence>
      {open && (
        <motion.div ref={trapRef} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="طاولات اللعب الجماعي">
          <div className="absolute inset-0" onClick={onClose} aria-label="إغلاق" />
          <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} className="relative z-10 w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-violet-400/30 bg-gradient-to-b from-[#1E1148] to-[#0d0722] text-white shadow-2xl">
            <div className="sticky top-0 z-20 flex items-center justify-between px-4 py-3 bg-[#1E1148]/95 border-b border-violet-400/25">
              <h2 className="font-black text-sm flex items-center gap-1.5"><Users className="w-4 h-4 text-violet-300" /> طاولات لعب جماعي حقيقي</h2>
              <button type="button" onClick={onClose} aria-label="إغلاق" className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center shrink-0"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 sm:p-4 space-y-3">
              {error && <div className="rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-100 text-xs font-bold px-3 py-2">{error}</div>}

              {!active && (
                <>
                  {invites.length > 0 && (
                    <div className="space-y-2">
                      {invites.map((inv) => (
                        <div key={inv.id} className="rounded-2xl bg-amber-500/15 border border-amber-400/40 px-3 py-2.5 flex items-center justify-between gap-2">
                          <div className="text-xs font-bold">📩 {inv.fromName} يدعوك إلى {GAME_LABEL[inv.game]}</div>
                          <div className="flex gap-1.5 shrink-0">
                            <button type="button" onClick={() => act(`/api/games/invites/${inv.id}/respond`, { accept: true })} className="min-h-[44px] px-3 py-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-black">قبول</button>
                            <button type="button" onClick={() => act(`/api/games/invites/${inv.id}/respond`, { accept: false })} className="min-h-[44px] px-3 py-1.5 rounded-full bg-white/10 text-[11px] font-black">رفض</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => setGameFilter(null)} className={`min-h-[44px] px-3 py-1.5 rounded-full text-[11px] font-black ${!gameFilter ? 'bg-violet-600 text-white' : 'bg-white/10'}`}>كل الألعاب</button>
                    {(Object.keys(GAME_LABEL) as TableGame[]).map((g) => (
                      <button key={g} type="button" onClick={() => setGameFilter(g)} className={`min-h-[44px] px-3 py-1.5 rounded-full text-[11px] font-black ${gameFilter === g ? 'bg-violet-600 text-white' : 'bg-white/10'}`}>{GAME_LABEL[g]}</button>
                    ))}
                  </div>
                  <p className="text-[11px] font-black text-slate-300">⚡ مطابقة سريعة (انضم لطاولة منتظرة أو أنشئ واحدة):</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(Object.keys(GAME_LABEL) as TableGame[]).filter((g) => !gameFilter || g === gameFilter).map((game) => (
                      <button key={game} type="button" onClick={() => act('/api/games/matchmaking', { game })} className="rounded-2xl bg-gradient-to-b from-violet-600/60 to-fuchsia-600/40 hover:from-violet-600 hover:to-fuchsia-600 px-2 py-3 text-xs font-black flex flex-col items-center gap-1">
                        ⚡ {GAME_LABEL[game]}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] font-black text-slate-300">طاولة خاصة — رسوم دخول اختيارية (عملات افتراضية، الجائزة مجموع الرسوم للفائز):</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[0, 10_000, 50_000, 100_000, 500_000].map((fee) => (
                      <button key={fee} type="button" onClick={() => setEntryFee(fee)} className={`min-h-[44px] px-3 py-1.5 rounded-full text-[11px] font-black ${entryFee === fee ? 'bg-amber-500 text-white' : 'bg-white/10'}`}>
                        {fee === 0 ? 'مجانية' : `${fee.toLocaleString('en-US')} ذهبية`}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(Object.keys(GAME_LABEL) as TableGame[]).filter((g) => !gameFilter || g === gameFilter).map((game) => (
                      <button key={game} type="button" onClick={() => act('/api/games/tables', { game, entryFee })} className="rounded-2xl bg-white/10 hover:bg-white/15 px-2 py-3 text-xs font-black flex flex-col items-center gap-1">
                        <Plus className="w-4 h-4" /> {GAME_LABEL[game]}
                      </button>
                    ))}
                  </div>
                  <div className="rounded-2xl bg-amber-500/10 border border-amber-400/30 px-3 py-2.5 space-y-2">
                    <div className="text-xs font-black flex items-center gap-1.5"><Trophy className="w-4 h-4 text-amber-300" /> بطولات إقصائية — 4 أو 8 لاعبين، الجائزة مجموع الرسوم للبطل. التعادل يُعاد حتى 3 مرات، ثم يتأهل الأسبق تسجيلاً</div>
                    <div className="flex gap-2">
                      {([4, 8] as const).map((size) => (
                        <button key={size} type="button" onClick={() => setTournamentSize(size)} className={`min-h-[44px] px-3 py-1.5 rounded-full text-[11px] font-black ${tournamentSize === size ? 'bg-amber-500 text-white' : 'bg-white/10'}`}>{size} لاعبين</button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {TOURNAMENT_GAMES.filter((g) => !gameFilter || g === gameFilter).map((game) => (
                        <button key={game} type="button" onClick={() => act('/api/games/tournaments', { game, entryFee, size: tournamentSize })} className="rounded-2xl bg-white/10 hover:bg-white/15 px-2 py-2.5 text-xs font-black">
                          🏆 بطولة {GAME_LABEL[game]}{entryFee ? ` · ${entryFee.toLocaleString('en-US')}` : ' · مجانية'}
                        </button>
                      ))}
                    </div>
                    {tournaments.filter((t) => t.status !== 'cancelled').slice(0, 6).map((t) => {
                      const nameOf = (id: string) => t.entrants.find((e) => e.userId === id)?.name || 'لاعب';
                      const mine = t.entrants.some((e) => e.userId === currentUser.id);
                      return (
                        <div key={t.id} className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-[11px] font-black">{GAME_LABEL[t.game]} · {t.entrants.length}/{t.size} · جائزة {t.prizePool.toLocaleString('en-US')} ذهبية
                              {t.status === 'registration' ? ' · التسجيل مفتوح' : t.status === 'running' ? ' · جارية' : ` · البطل ${t.championUserId ? nameOf(t.championUserId) : ''} 🏆`}
                            </div>
                            <div className="flex gap-1.5 shrink-0">
                              {t.status === 'registration' && !mine && (
                                <button type="button" onClick={() => act(`/api/games/tournaments/${t.id}/join`, {})} className="min-h-[44px] px-3 py-1.5 rounded-full bg-amber-500 text-white text-[11px] font-black">سجّل</button>
                              )}
                              {t.status === 'registration' && mine && t.hostId !== currentUser.id && (
                                <button type="button" onClick={() => act(`/api/games/tournaments/${t.id}/leave`, {})} className="min-h-[44px] px-3 py-1.5 rounded-full bg-white/10 text-[11px] font-black">انسحب</button>
                              )}
                              {t.status === 'registration' && t.hostId === currentUser.id && (
                                <button type="button" disabled={t.entrants.length < t.size} onClick={() => act(`/api/games/tournaments/${t.id}/start`, {})} className="min-h-[44px] px-3 py-1.5 rounded-full bg-emerald-600 disabled:opacity-40 text-white text-[11px] font-black">ابدأ البطولة</button>
                              )}
                              {(t.status === 'registration' || t.status === 'running') && t.hostId === currentUser.id && (
                                <button type="button" onClick={() => act(`/api/games/tournaments/${t.id}/cancel`, {})} className="min-h-[44px] px-3 py-1.5 rounded-full bg-rose-600/70 text-white text-[11px] font-black">إلغاء واسترداد</button>
                              )}
                            </div>
                          </div>
                          <div className="text-[11px] text-slate-300">{t.entrants.map((e) => e.name).join('، ')}</div>
                          {t.matches.map((m, i) => (
                            <div key={i} className="text-[11px] text-slate-400">
                              {m.round === 'quarter' ? 'ربع نهائي' : m.round === 'semi' ? 'نصف نهائي' : 'النهائي'}: {nameOf(m.players[0])} × {nameOf(m.players[1])}
                              {m.winnerUserId ? ` ← فاز ${nameOf(m.winnerUserId)}` : ' · جارية'}
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                  {ranking.length > 0 && (
                    <div className="rounded-2xl bg-white/5 border border-white/10 px-3 py-2.5">
                      <div className="text-xs font-black mb-1.5">🏆 ترتيب اللاعبين الأسبوعي</div>
                      <div className="space-y-1">
                        {ranking.slice(0, 10).map((r, i) => (
                          <div key={r.userId} className="flex items-center justify-between text-[11px] font-bold">
                            <span>{i + 1}. {r.name}</span>
                            <span className="text-slate-300">{r.points} نقطة · {r.wins} فوز / {r.games} مباراة</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="space-y-2">
                    {tables.filter((t) => !gameFilter || t.game === gameFilter).length === 0 && <p className="text-center text-xs text-slate-400 py-4">لا طاولات مفتوحة الآن — أنشئ واحدة وادعُ أصدقاءك.</p>}
                    {tables.filter((t) => !gameFilter || t.game === gameFilter).map((t) => (
                      <div key={t.id} className="rounded-2xl bg-white/5 border border-white/10 px-3 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-black">{GAME_LABEL[t.game]}</div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {t.players.map((p) => p.name).join('، ')} · {t.players.length}/{t.maxPlayers}
                            {t.status === 'playing' ? ' · جارية' : t.status === 'finished' ? ' · انتهت' : ' · بانتظار لاعبين'}
                            {t.entryFee ? ` · رسوم ${t.entryFee.toLocaleString('en-US')} ذهبية · جائزة ${(t.prizePool || 0).toLocaleString('en-US')}` : ''}
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          {t.status === 'waiting' && (
                            <button type="button" onClick={() => act(`/api/games/tables/${t.id}/join`, {})} className="min-h-[44px] px-3 py-1.5 rounded-full bg-violet-600 text-white text-[11px] font-black">انضم</button>
                          )}
                          <button type="button" onClick={() => act(`/api/games/tables/${t.id}/join`, { spectate: true })} className="min-h-[44px] px-3 py-1.5 rounded-full bg-white/10 text-[11px] font-black inline-flex items-center gap-1"><Eye className="w-3 h-3" /> شاهد</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {active && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-black">{GAME_LABEL[active.game]}{active.entryFee ? ` · 🏆 جائزة ${(active.prizePool || 0).toLocaleString('en-US')} ذهبية` : ''}</div>
                    <button type="button" onClick={() => { act(`/api/games/tables/${active.id}/leave`, {}); setActive(null); }} className="min-h-[44px] px-3 py-1.5 rounded-full bg-white/10 text-[11px] font-black">مغادرة الطاولة</button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {active.players.map((p) => (
                      <span key={p.userId} className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${active.currentSeat === p.seat && active.status === 'playing' ? 'border-amber-300 bg-amber-400/20' : 'border-white/15 bg-white/5'}`}>
                        {p.connected ? '🟢' : '⚪'} {p.name}{p.userId === active.hostId ? ' 👑' : ''}
                      </span>
                    ))}
                    {active.spectatorCount > 0 && <span className="px-2 py-0.5 rounded-full text-[11px] bg-white/5">👁 {active.spectatorCount}</span>}
                  </div>

                  {active.status === 'waiting' && (
                    <div className="text-center space-y-2 py-3">
                      <p className="text-xs text-slate-300">
                        بانتظار اللاعبين ({active.players.length}/{active.maxPlayers})
                        {active.game === 'baloot' ? ' — البلوت يحتاج 4 لاعبين، فريقان (المقعدان 1+3 ضد 2+4)' : active.game === 'jackaroo' ? ' — الجاكارو يحتاج 4 لاعبين، فريقان (المقعدان 1+3 ضد 2+4)' : ''}
                        … شارك صديقاً ليفتح صالة الألعاب وينضم لطاولتك.
                      </p>
                      {mySeat != null && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-black text-slate-300">📩 ادعُ لاعباً:</p>
                          <div className="flex flex-wrap gap-1.5 justify-center max-h-24 overflow-y-auto">
                            {inviteUsers
                              .filter((u) => u.id !== currentUser.id && !active.players.some((p) => p.userId === u.id))
                              .slice(0, 30)
                              .map((u) => (
                                <button key={u.id} type="button"
                                  onClick={() => act(`/api/games/tables/${active.id}/invite`, { userId: u.id })}
                                  className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-violet-600 text-[11px] font-bold">
                                  {u.name}
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                      {active.hostId === currentUser.id && (
                        <button type="button" disabled={active.players.length < (active.minPlayers || 2)} onClick={() => act(`/api/games/tables/${active.id}/start`, {})} className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-gradient-to-l from-violet-600 to-fuchsia-600 font-black text-sm disabled:opacity-40">
                          <Play className="w-4 h-4" /> ابدأ المباراة
                        </button>
                      )}
                    </div>
                  )}
                  {active.status === 'finished' && (
                    <div className="text-center py-2">
                      <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 font-black">
                        <Trophy className="w-4 h-4" />{' '}
                        {active.winnerTeam != null
                          ? `فاز فريق ${active.players.filter((p) => p.seat % 2 === active.winnerTeam).map((p) => p.name).join(' + ')}!`
                          : winnerName
                            ? `فاز ${winnerName}!`
                            : active.finishReason === 'forfeit-leave' || active.finishReason === 'forfeit-timeouts'
                              ? 'انتهت بانسحاب لاعب'
                              : 'انتهت بالتعادل'}
                      </span>
                    </div>
                  )}
                  {active.state && active.game === 'ludo' && renderLudo(active.state as LudoGameState)}
                  {active.state && active.game === 'carrom' && renderCarrom(active.state as CarromState)}
                  {active.state && active.game === 'crush' && renderCrush(active.state as CrushState)}
                  {active.state && active.game === 'domino' && renderDomino(active.state as DominoView)}
                  {active.state && active.game === 'colors' && renderColors(active.state as ColorsView)}
                  {active.state && active.game === 'baloot' && renderBaloot(active.state as BalootView)}
                  {active.state && active.game === 'jackaroo' && renderJackaroo(active.state as JackarooView)}
                  {active.state && active.game === 'okey' && renderOkey(active.state as OkeyView)}
                  {active.status === 'playing' && (
                    <p className="text-center text-[11px] text-slate-400">{myTurn ? 'دورك الآن' : mySeat == null ? 'أنت تشاهد' : 'بانتظار دورك'} · مهلة الدور 45 ثانية</p>
                  )}
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
