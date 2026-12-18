import React, { useCallback, useEffect, useRef, useState } from 'react';
import CoinIcon from './CoinIcon';
import { Crown, History, Trophy, X } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { formatCompactNumber } from '../utils/format';
import type { CoinGameKind } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface SymbolView {
  id: string;
  icon: string;
  name: string;
  multiplier: number;
  probability: number;
}
interface WinnerView {
  userId: string;
  userName: string;
  payout: number;
  staked: number;
}
interface RoundView {
  game: CoinGameKind;
  roundId: number;
  resultSymbolId: string;
  totalStaked: number;
  totalPaid: number;
  winners: WinnerView[];
  settledAt: number;
}
interface BetView {
  id: string;
  symbolId: string;
  amount: number;
  roundId: number;
  settled: boolean;
  payout: number;
  createdAt: number;
}
interface GameView {
  ok: boolean;
  error?: string;
  game: CoinGameKind;
  settings: {
    enabled: boolean;
    roundSeconds: number;
    bettingSeconds: number;
    minBet: number;
    maxBet: number;
    houseEdgePercent: number;
  };
  symbols: SymbolView[];
  houseSymbol: { id: string; icon: string; name: string; probability: number };
  serverNow: number;
  timing: { roundId: number; bettingClosesAt: number; settlesAt: number; phase: 'betting' | 'drawing' };
  balance: number;
  myRoundBets: BetView[];
  myHistory: BetView[];
  myTodayWin: number;
  recentResults: Array<{ roundId: number; resultSymbolId: string; settledAt: number }>;
  lastRound: RoundView | null;
  dailyRanking: Array<{ userId: string; userName: string; payout: number }>;
  roundsToday: number;
}

const CHIPS = [10_000, 100_000, 1_000_000, 10_000_000, 100_000_000];

async function api(path: string, body?: unknown): Promise<{ ok: boolean; error?: string; view?: GameView }> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

export const CoinGamesPanel: React.FC<{
  open: boolean;
  onClose: () => void;
  initialGame?: CoinGameKind;
}> = ({ open, onClose, initialGame = 'fruit' }) => {
  const { showToast } = useAppSelector(
    ({ showToast }) => ({ showToast }),
    shallowEqual
  );
  const [game, setGame] = useState<CoinGameKind>(initialGame);
  const [view, setView] = useState<GameView | null>(null);
  const [chip, setChip] = useState(100_000);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [showOdds, setShowOdds] = useState(false);
  // Slice 23: focus trap; Escape closes (close button already does).
  const trapRef = useFocusTrap(open, onClose);
  const offsetRef = useRef(0);

  const refresh = useCallback(async () => {
    const data = await api(`/api/coin-games/${game}`);
    if (data.ok && data.view) {
      offsetRef.current = data.view.serverNow - Date.now();
      setView(data.view);
    } else if (data.error) {
      showToast(data.error, 'error');
    }
  }, [game, showToast]);

  useEffect(() => {
    if (!open) return;
    setGame(initialGame);
  }, [open, initialGame]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const poll = window.setInterval(() => void refresh(), 3000);
    const tick = window.setInterval(() => setNow(Date.now() + offsetRef.current), 250);
    const onResult = () => void refresh();
    window.addEventListener('riad:coin-result', onResult);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      window.removeEventListener('riad:coin-result', onResult);
    };
  }, [open, refresh]);

  if (!open) return null;

  const secondsLeft = view ? Math.max(0, Math.ceil((view.timing.settlesAt - now) / 1000)) : 0;
  const bettingLeft = view ? Math.max(0, Math.ceil((view.timing.bettingClosesAt - now) / 1000)) : 0;
  const bettingOpen = Boolean(view && view.timing.phase === 'betting' && bettingLeft > 0 && view.settings.enabled);
  const myBetOn = (symbolId: string) =>
    (view?.myRoundBets || []).filter((b) => b.symbolId === symbolId).reduce((s, b) => s + b.amount, 0);

  const placeBet = async (symbolId: string) => {
    if (!view || busy) return;
    if (!bettingOpen) {
      showToast('انتهى وقت الاختيار، انتظر الجولة التالية', 'warning');
      return;
    }
    if (view.balance < chip) {
      showToast('رصيد العملات غير كافٍ', 'warning');
      return;
    }
    setBusy(true);
    try {
      const data = await api(`/api/coin-games/${game}/bet`, { symbolId, amount: chip });
      if (data.ok && data.view) {
        offsetRef.current = data.view.serverNow - Date.now();
        setView(data.view);
        showToast(`تم الرهان ${formatCompactNumber(chip)} عملة`, 'success');
      } else {
        showToast(data.error || 'تعذر الرهان', 'error');
        void refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const symbolButton = (symbol: SymbolView, extraClass = '') => {
    const stake = myBetOn(symbol.id);
    const isResult = view?.lastRound?.resultSymbolId === symbol.id && !bettingOpen;
    return (
      <button
        key={symbol.id}
        type="button"
        aria-label={`راهن على ${symbol.name} بمضاعف ${symbol.multiplier}`}
        disabled={busy || !bettingOpen}
        onClick={() => void placeBet(symbol.id)}
        className={`relative flex flex-col items-center justify-center gap-0.5 rounded-2xl border px-1 py-2 transition active:scale-95 disabled:opacity-60 ${
          isResult
            ? 'border-amber-300 bg-amber-400/30 shadow-[0_0_18px_rgba(251,191,36,0.7)]'
            : stake > 0
              ? 'border-emerald-300 bg-emerald-500/25'
              : 'border-white/15 bg-white/10 hover:bg-white/20'
        } ${extraClass}`}
      >
        <span className="text-3xl leading-none">{symbol.icon}</span>
        <span className="text-[11px] font-bold text-amber-200">×{symbol.multiplier}</span>
        {stake > 0 && (
          <span className="absolute -top-1.5 end-1 rounded-full bg-emerald-500 px-1.5 text-[10px] font-black text-white">
            {formatCompactNumber(stake)}
          </span>
        )}
      </button>
    );
  };

  const fruitGrid = () => {
    if (!view) return null;
    const cells: Array<SymbolView | 'center'> = [
      view.symbols[0], view.symbols[1], view.symbols[2],
      view.symbols[7], 'center', view.symbols[3],
      view.symbols[6], view.symbols[5], view.symbols[4],
    ];
    return (
      <div className="mx-auto grid w-full max-w-[340px] grid-cols-3 gap-2">
        {cells.map((cell) =>
          cell === 'center' ? (
            <div
              key="center"
              className="flex flex-col items-center justify-center rounded-2xl border border-amber-300/50 bg-slate-950/70 px-1 py-2 text-center"
            >
              <span className="text-[10px] text-slate-300">الجولة {view.timing.roundId}</span>
              <span className={`text-3xl font-black ${bettingOpen ? 'text-emerald-300' : 'text-rose-300'}`}>
                {bettingOpen ? bettingLeft : secondsLeft}
              </span>
              <span className="text-[10px] text-slate-300">
                {bettingOpen ? 'اختر الآن' : view.lastRound ? `النتيجة ${view.symbols.find((x) => x.id === view.lastRound!.resultSymbolId)?.icon || '⭐'}` : 'جارٍ الحسم'}
              </span>
            </div>
          ) : (
            <React.Fragment key={cell.id}>{symbolButton(cell, 'min-h-[84px]')}</React.Fragment>
          )
        )}
      </div>
    );
  };

  const wheel = () => {
    if (!view) return null;
    return (
      <div className="relative mx-auto h-[320px] w-full max-w-[340px]">
        <div className="absolute left-1/2 top-1/2 flex h-28 w-28 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border border-amber-300/60 bg-slate-950/80 text-center">
          <span className="text-[10px] text-slate-300">الجولة {view.timing.roundId}</span>
          <span className={`text-3xl font-black ${bettingOpen ? 'text-emerald-300' : 'text-rose-300'}`}>
            {bettingOpen ? bettingLeft : secondsLeft}
          </span>
          <span className="text-[10px] text-slate-300">
            {bettingOpen ? 'اختر الآن' : view.lastRound ? `النتيجة ${view.symbols.find((x) => x.id === view.lastRound!.resultSymbolId)?.icon || '⭐'}` : 'جارٍ الحسم'}
          </span>
        </div>
        {view.symbols.map((symbol, idx) => {
          const angle = (idx / view.symbols.length) * Math.PI * 2 - Math.PI / 2;
          const x = 50 + Math.cos(angle) * 38;
          const y = 50 + Math.sin(angle) * 38;
          return (
            <div
              key={symbol.id}
              className="absolute w-[84px] -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              {symbolButton(symbol, 'w-full min-h-[76px]')}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div ref={trapRef} className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/70 p-2 sm:items-center" role="dialog" aria-modal="true" aria-label="ألعاب العملات">
      <div className="max-h-[94vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-amber-300/30 bg-gradient-to-b from-indigo-950 via-slate-900 to-slate-950 p-4 text-white shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-black">
            <CoinIcon size={24} /> ألعاب العملات
          </h2>
          <button type="button" onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10" aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setGame('fruit')}
            className={`min-h-[44px] rounded-2xl px-3 py-2 font-black ${game === 'fruit' ? 'bg-amber-400 text-slate-950' : 'bg-white/10'}`}
          >
            🍊 فواكه الحظ
          </button>
          <button
            type="button"
            onClick={() => setGame('wheel')}
            className={`min-h-[44px] rounded-2xl px-3 py-2 font-black ${game === 'wheel' ? 'bg-amber-400 text-slate-950' : 'bg-white/10'}`}
          >
            🍗 عجلة المائدة
          </button>
        </div>

        {!view ? (
          <p className="py-10 text-center text-slate-300">جارٍ تحميل الجولة…</p>
        ) : !view.settings.enabled ? (
          <p className="py-10 text-center text-amber-200">ألعاب العملات متوقفة حالياً من الإدارة</p>
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between rounded-2xl bg-white/10 px-3 py-2 text-sm">
              <span><CoinIcon size={15} /> رصيدي: <b className="text-amber-200">{formatCompactNumber(view.balance)}</b></span>
              <span>مكسب اليوم: <b className="text-emerald-300">{formatCompactNumber(view.myTodayWin)}</b></span>
              <span>جولات اليوم: {view.roundsToday}</span>
            </div>

            {game === 'fruit' ? fruitGrid() : wheel()}

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {CHIPS.filter((c) => c >= view.settings.minBet && c <= view.settings.maxBet).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setChip(c)}
                  className={`min-h-[44px] rounded-full px-4 py-1.5 text-sm font-black ${chip === c ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-amber-100'}`}
                >
                  {formatCompactNumber(c)}
                </button>
              ))}
            </div>
            <p className="mt-2 text-center text-xs text-slate-300">
              اختر قيمة الرقاقة ثم اضغط الرمز للرهان. الجولات متزامنة لكل المستخدمين وتُحسم خادمياً.
            </p>

            {view.lastRound && view.lastRound.winners.length > 0 && (
              <div className="mt-3 rounded-2xl bg-amber-400/15 p-3">
                <h3 className="mb-2 flex items-center gap-1 font-black text-amber-200">
                  <Crown size={16} /> أكبر الفائزين في الجولة السابقة {view.symbols.find((x) => x.id === view.lastRound!.resultSymbolId)?.icon || '⭐'}
                </h3>
                <ol className="space-y-1 text-sm">
                  {view.lastRound.winners.slice(0, 3).map((w, i) => (
                    <li key={`${w.userId}-${i}`} className="flex justify-between">
                      <span>{['🥇', '🥈', '🥉'][i]} {w.userName}</span>
                      <b className="text-emerald-300">+{formatCompactNumber(w.payout)}</b>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {view.recentResults.length > 0 && (
              <div className="mt-3">
                <h3 className="mb-1 flex items-center gap-1 text-sm font-black text-slate-200">
                  <History size={15} /> النتائج السابقة
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {view.recentResults.map((r) => (
                    <span key={r.roundId} className="rounded-xl bg-white/10 px-2 py-1 text-lg" title={`الجولة ${r.roundId}`}>
                      {view.symbols.find((x) => x.id === r.resultSymbolId)?.icon || '⭐'}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {view.dailyRanking.length > 0 && (
              <div className="mt-3 rounded-2xl bg-white/5 p-3">
                <h3 className="mb-2 flex items-center gap-1 font-black text-amber-200">
                  <Trophy size={16} /> الترتيب اليومي
                </h3>
                <ol className="space-y-1 text-sm">
                  {view.dailyRanking.map((row, i) => (
                    <li key={row.userId} className="flex justify-between">
                      <span>{i + 1}. {row.userName}</span>
                      <b className="text-emerald-300">{formatCompactNumber(row.payout)}</b>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {view.myHistory.length > 0 && (
              <div className="mt-3 rounded-2xl bg-white/5 p-3">
                <h3 className="mb-2 text-sm font-black text-slate-200">سجل رهاناتي</h3>
                <ul className="space-y-1 text-xs text-slate-300">
                  {view.myHistory.slice(0, 8).map((b) => (
                    <li key={b.id} className="flex justify-between">
                      <span>
                        {view.symbols.find((s) => s.id === b.symbolId)?.icon || '⭐'} جولة {b.roundId} — {formatCompactNumber(b.amount)}
                      </span>
                      <b className={b.payout > 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {b.settled ? (b.payout > 0 ? `+${formatCompactNumber(b.payout)}` : 'خسارة') : 'قيد اللعب'}
                      </b>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowOdds((v) => !v)}
              className="mt-3 w-full rounded-2xl bg-white/10 px-3 py-2 text-sm font-bold"
            >
              {showOdds ? 'إخفاء الاحتمالات المعلنة' : 'عرض الاحتمالات المعلنة'}
            </button>
            {showOdds && (
              <div className="mt-2 rounded-2xl bg-slate-950/60 p-3 text-xs leading-6 text-slate-200">
                {view.symbols.map((s) => (
                  <div key={s.id} className="flex justify-between">
                    <span>{s.icon} {s.name} ×{s.multiplier}</span>
                    <span>{(s.probability * 100).toFixed(2)}%</span>
                  </div>
                ))}
                <div className="flex justify-between text-amber-200">
                  <span>{view.houseSymbol.icon} {view.houseSymbol.name} (لا فائز)</span>
                  <span>{(view.houseSymbol.probability * 100).toFixed(2)}%</span>
                </div>
              </div>
            )}
            <p className="mt-3 text-center text-[11px] text-slate-400">
              العملات افتراضية للترفيه فقط ولا تُسحب نقدياً. احتمالات كل رمز معلنة أعلاه، وهناك حد لعب مسؤول يومي لكل مستخدم يوقفه الخادم تلقائياً.
            </p>
          </>
        )}
      </div>
    </div>
  );
};
