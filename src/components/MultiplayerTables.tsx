import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Dices, Eye, Play, Plus, Trophy, Users, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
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

type TableGame = 'ludo' | 'carrom' | 'crush';

interface TablePlayer { userId: string; name: string; seat: number; connected: boolean }
interface GameTable {
  id: string;
  game: TableGame;
  hostId: string;
  status: 'waiting' | 'playing' | 'finished';
  maxPlayers: number;
  players: TablePlayer[];
  spectatorCount: number;
  currentSeat: number | null;
  turnDeadline: number | null;
  state: LudoGameState | CarromState | CrushState | null;
  winnerUserId: string | null;
  finishReason: string | null;
}

const GAME_LABEL: Record<TableGame, string> = {
  ludo: '🎲 لودو جماعي',
  carrom: '🫱 كيرم جماعي',
  crush: '⭐ سحق النجوم',
};
const CRUSH_TILES = ['⭐', '🌙', '💎', '🍓', '🍇'];

async function api(path: string, body?: unknown): Promise<{ ok: boolean; table?: GameTable; tables?: GameTable[]; error?: string }> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

export const MultiplayerTables: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { currentUser } = useApp();
  const [tables, setTables] = useState<GameTable[]>([]);
  const [active, setActive] = useState<GameTable | null>(null);
  const [error, setError] = useState('');
  const [selectedTile, setSelectedTile] = useState<number | null>(null);
  const [aim, setAim] = useState({ strikerX: 200, angle: 0, power: 0.7 });
  const wsRef = useRef<WebSocket | null>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = active?.id ?? null;

  const refresh = useCallback(async () => {
    const data = await api('/api/games/tables');
    if (data.ok && data.tables) setTables(data.tables);
    if (activeIdRef.current) {
      const one = await api(`/api/games/tables/${activeIdRef.current}`);
      if (one.ok && one.table) setActive(one.table);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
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

  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="طاولات اللعب الجماعي">
          <div className="absolute inset-0" onClick={onClose} aria-label="إغلاق" />
          <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} className="relative z-10 w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-violet-400/30 bg-gradient-to-b from-[#1E1148] to-[#0d0722] text-white shadow-2xl">
            <div className="sticky top-0 z-20 flex items-center justify-between px-4 py-3 bg-[#1E1148]/95 border-b border-violet-400/25">
              <h2 className="font-black text-sm flex items-center gap-1.5"><Users className="w-4 h-4 text-violet-300" /> طاولات لعب جماعي حقيقي</h2>
              <button type="button" onClick={onClose} aria-label="إغلاق" className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 sm:p-4 space-y-3">
              {error && <div className="rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-100 text-xs font-bold px-3 py-2">{error}</div>}

              {!active && (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(GAME_LABEL) as TableGame[]).map((game) => (
                      <button key={game} type="button" onClick={() => act('/api/games/tables', { game })} className="rounded-2xl bg-white/10 hover:bg-white/15 px-2 py-3 text-xs font-black flex flex-col items-center gap-1">
                        <Plus className="w-4 h-4" /> {GAME_LABEL[game]}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-2">
                    {tables.length === 0 && <p className="text-center text-xs text-slate-400 py-4">لا طاولات مفتوحة الآن — أنشئ واحدة وادعُ أصدقاءك.</p>}
                    {tables.map((t) => (
                      <div key={t.id} className="rounded-2xl bg-white/5 border border-white/10 px-3 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-black">{GAME_LABEL[t.game]}</div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {t.players.map((p) => p.name).join('، ')} · {t.players.length}/{t.maxPlayers}
                            {t.status === 'playing' ? ' · جارية' : t.status === 'finished' ? ' · انتهت' : ' · بانتظار لاعبين'}
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          {t.status === 'waiting' && (
                            <button type="button" onClick={() => act(`/api/games/tables/${t.id}/join`, {})} className="px-3 py-1.5 rounded-full bg-violet-600 text-white text-[11px] font-black">انضم</button>
                          )}
                          <button type="button" onClick={() => act(`/api/games/tables/${t.id}/join`, { spectate: true })} className="px-3 py-1.5 rounded-full bg-white/10 text-[11px] font-black inline-flex items-center gap-1"><Eye className="w-3 h-3" /> شاهد</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {active && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-black">{GAME_LABEL[active.game]}</div>
                    <button type="button" onClick={() => { act(`/api/games/tables/${active.id}/leave`, {}); setActive(null); }} className="px-3 py-1.5 rounded-full bg-white/10 text-[11px] font-black">مغادرة الطاولة</button>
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
                      <p className="text-xs text-slate-300">بانتظار اللاعبين ({active.players.length}/{active.maxPlayers})… شارك صديقاً ليفتح صالة الألعاب وينضم لطاولتك.</p>
                      {active.hostId === currentUser.id && (
                        <button type="button" disabled={active.players.length < 2} onClick={() => act(`/api/games/tables/${active.id}/start`, {})} className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-gradient-to-l from-violet-600 to-fuchsia-600 font-black text-sm disabled:opacity-40">
                          <Play className="w-4 h-4" /> ابدأ المباراة
                        </button>
                      )}
                    </div>
                  )}
                  {active.status === 'finished' && (
                    <div className="text-center py-2">
                      <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 font-black">
                        <Trophy className="w-4 h-4" /> {winnerName ? `فاز ${winnerName}!` : 'انتهت بالتعادل'}
                      </span>
                    </div>
                  )}
                  {active.state && active.game === 'ludo' && renderLudo(active.state as LudoGameState)}
                  {active.state && active.game === 'carrom' && renderCarrom(active.state as CarromState)}
                  {active.state && active.game === 'crush' && renderCrush(active.state as CrushState)}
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
