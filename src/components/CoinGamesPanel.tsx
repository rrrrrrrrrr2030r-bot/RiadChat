import React, { useCallback, useEffect, useRef, useState } from 'react';
import CoinIcon from './CoinIcon';
import { Crown, History, Info, ListOrdered, Plus, Trophy, X } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { formatCompactNumber, formatFullGold } from '../utils/format';
import type { CoinGameKind } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';

/**
 * فواكه الحظ + عجلة المائدة — the only two games (owner order
 * 2026-12-18). Layout, order, sizes and colours follow the owner's
 * reference screenshots; every symbol is drawn here as original
 * SVG/CSS art (no copied assets). All money movement is server-side:
 * synchronized rounds, declared probabilities, atomic ledger bets,
 * يكرر (repeat), server auto-bet, real jackpot pool and progress
 * boxes funded by actual stakes.
 */

interface SymbolView {
  id: string;
  icon: string;
  name?: string;
  label?: string;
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
  jackpotPaid?: number;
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
interface ProgressBox {
  threshold: number;
  reward: number;
  unlocked: boolean;
  claimed: boolean;
  claimable: boolean;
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
  chips: number[];
  symbols: SymbolView[];
  houseSymbol: { id: string; icon: string; name: string; probability: number };
  serverNow: number;
  timing: { roundId: number; bettingClosesAt: number; settlesAt: number; phase: 'betting' | 'drawing' };
  balance: number;
  myRoundBets: BetView[];
  myHistory: BetView[];
  myTodayWin: number;
  myTodayStaked: number;
  roundStakes: Record<string, number>;
  previousBets: Array<{ symbolId: string; amount: number }>;
  previousTotal: number;
  autoBet: { enabled: boolean; total: number; stoppedReason: string | null };
  jackpot: { pool: number; contributionPercent: number; triggerMultiplier: number };
  progress: { stakedToday: number; rewardsEnabled: boolean; pool: number; boxes: ProgressBox[] };
  recentResults: Array<{ roundId: number; resultSymbolId: string; settledAt: number }>;
  lastRound: RoundView | null;
  dailyRanking: Array<{ userId: string; userName: string; payout: number }>;
  roundsToday: number;
  roundOfDay: number;
}

async function api(
  path: string,
  body?: unknown
): Promise<{ ok: boolean; error?: string; view?: GameView }> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

const symbolName = (s: SymbolView) => s.label || s.name || s.id;

/** Original SVG art for every symbol (drawn, never copied). */
export const SymbolArt: React.FC<{ id: string; size?: number }> = ({ id, size = 56 }) => {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 64 64',
    'aria-hidden': true as const,
    style: { filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.35))' },
  };
  switch (id) {
    case 'orange':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="38" rx="20" ry="19" fill="#F97316" />
          <ellipse cx="25" cy="31" rx="7" ry="5" fill="#FDBA74" opacity="0.8" />
          <path d="M32 20 Q34 12 42 10 Q40 19 32 20Z" fill="#22C55E" />
          <rect x="30.5" y="16" width="3" height="6" rx="1.5" fill="#92400E" />
          <circle cx="26" cy="42" r="1.6" fill="#EA580C" /><circle cx="38" cy="46" r="1.6" fill="#EA580C" /><circle cx="40" cy="34" r="1.6" fill="#EA580C" />
        </svg>
      );
    case 'kiwi':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="34" rx="21" ry="19" fill="#65A30D" />
          <ellipse cx="32" cy="34" rx="17" ry="15" fill="#A3E635" />
          <ellipse cx="32" cy="34" rx="6" ry="5" fill="#ECFCCB" />
          {Array.from({ length: 10 }).map((_, i) => {
            const a = (i / 10) * Math.PI * 2;
            return <circle key={i} cx={32 + Math.cos(a) * 11} cy={34 + Math.sin(a) * 9.5} r="1.4" fill="#365314" />;
          })}
        </svg>
      );
    case 'tomato':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="38" rx="20" ry="18" fill="#EF4444" />
          <ellipse cx="24" cy="31" rx="7" ry="5" fill="#FCA5A5" opacity="0.85" />
          <path d="M32 22 L26 14 L30 20 L32 12 L35 20 L39 14 L37 22 Q32 25 32 22Z" fill="#16A34A" />
        </svg>
      );
    case 'avocado':
      return (
        <svg {...common}>
          <path d="M24 14 Q36 14 38 30 Q40 50 26 52 Q12 50 14 32 Q16 16 24 14Z" fill="#166534" transform="rotate(-14 26 34)" />
          <path d="M38 16 Q50 18 50 34 Q50 52 38 52 Q27 50 28 34 Q29 18 38 16Z" fill="#15803D" />
          <path d="M38 21 Q46 23 46 35 Q46 48 38 48 Q31 47 32 35 Q32 23 38 21Z" fill="#BBF7D0" />
          <circle cx="39" cy="40" r="6.5" fill="#92400E" />
          <circle cx="37" cy="38" r="2" fill="#B45309" />
        </svg>
      );
    case 'watermelon':
      return (
        <svg {...common}>
          <path d="M14 26 Q32 12 50 26 Q48 50 32 52 Q16 50 14 26Z" fill="#16A34A" />
          <path d="M20 20 Q24 34 22 48 M32 16 Q32 34 32 52 M44 20 Q40 34 42 48" stroke="#14532D" strokeWidth="3" fill="none" />
          <path d="M8 44 Q22 34 34 44 Q26 58 12 56 Q6 52 8 44Z" fill="#22C55E" />
          <path d="M12 45 Q22 38 30 45 Q24 54 14 53 Q10 50 12 45Z" fill="#F43F5E" />
          <circle cx="19" cy="47" r="1.3" fill="#1F2937" /><circle cx="25" cy="48" r="1.3" fill="#1F2937" />
        </svg>
      );
    case 'lemon':
      return (
        <svg {...common}>
          <ellipse cx="26" cy="34" rx="17" ry="14" fill="#FACC15" transform="rotate(-24 26 34)" />
          <ellipse cx="21" cy="28" rx="6" ry="4" fill="#FEF08A" transform="rotate(-24 21 28)" />
          <circle cx="42" cy="44" r="13" fill="#FDE047" />
          <circle cx="42" cy="44" r="10" fill="#FEF9C3" />
          <path d="M42 44 L42 34 M42 44 L51 40 M42 44 L50 50 M42 44 L42 54 M42 44 L34 50 M42 44 L33 39" stroke="#FACC15" strokeWidth="2" />
          <path d="M28 20 Q34 12 42 13 Q39 21 28 20Z" fill="#22C55E" />
        </svg>
      );
    case 'dates':
      return (
        <svg {...common}>
          <ellipse cx="26" cy="40" rx="11" ry="17" fill="#B45309" transform="rotate(28 26 40)" />
          <ellipse cx="42" cy="36" rx="11" ry="18" fill="#92400E" transform="rotate(38 42 36)" />
          <ellipse cx="38" cy="30" rx="4" ry="9" fill="#D97706" transform="rotate(38 38 30)" opacity="0.8" />
          <ellipse cx="22" cy="34" rx="3.5" ry="8" fill="#F59E0B" transform="rotate(28 22 34)" opacity="0.7" />
        </svg>
      );
    case 'pomegranate':
      return (
        <svg {...common}>
          <circle cx="32" cy="38" r="19" fill="#BE123C" />
          <path d="M26 20 L28 12 L32 18 L36 12 L38 20 Q32 24 26 20Z" fill="#881337" />
          <path d="M20 34 Q32 26 44 34 Q42 50 32 52 Q22 50 20 34Z" fill="#FFF1F2" />
          {[[26, 38], [32, 36], [38, 38], [29, 44], [35, 44], [32, 49]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="3.4" fill="#E11D48" />
          ))}
        </svg>
      );
    case 'chicken':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="40" rx="17" ry="15" fill="#FFFFFF" />
          <circle cx="32" cy="24" r="11" fill="#FFFFFF" />
          <circle cx="25" cy="14" r="4.5" fill="#EF4444" /><circle cx="32" cy="11" r="5" fill="#EF4444" /><circle cx="39" cy="14" r="4.5" fill="#EF4444" />
          <path d="M28 27 L36 27 L32 33Z" fill="#F59E0B" />
          <circle cx="27" cy="23" r="2" fill="#1F2937" /><circle cx="37" cy="23" r="2" fill="#1F2937" />
          <ellipse cx="32" cy="44" rx="9" ry="7" fill="#FDE68A" opacity="0.7" />
        </svg>
      );
    case 'corn':
      return (
        <svg {...common}>
          <ellipse cx="34" cy="30" rx="12" ry="19" fill="#FACC15" transform="rotate(18 34 30)" />
          {[18, 26, 34, 42].map((y) => (
            <path key={y} d={`M24 ${y} Q34 ${y + 4} 45 ${y - 3}`} stroke="#EAB308" strokeWidth="2.4" fill="none" />
          ))}
          <path d="M24 44 Q12 50 12 58 Q24 58 30 48Z" fill="#22C55E" />
          <path d="M38 46 Q46 54 44 60 Q34 56 34 47Z" fill="#16A34A" />
        </svg>
      );
    case 'shrimp':
      return (
        <svg {...common}>
          <path d="M44 14 Q56 26 48 42 Q40 56 24 54 Q12 52 12 42 Q12 33 21 33 Q29 33 29 41" fill="none" stroke="#FB923C" strokeWidth="10" strokeLinecap="round" />
          <path d="M44 14 Q56 26 48 42" fill="none" stroke="#FDBA74" strokeWidth="4" strokeLinecap="round" />
          <path d="M44 14 L54 6 M46 16 L58 14" stroke="#EA580C" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="46" cy="17" r="2.2" fill="#1F2937" />
        </svg>
      );
    case 'goat':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="38" rx="15" ry="14" fill="#F5F5F4" />
          <path d="M20 26 Q12 16 18 10 Q24 16 25 24Z" fill="#A8A29E" />
          <path d="M44 26 Q52 16 46 10 Q40 16 39 24Z" fill="#A8A29E" />
          <ellipse cx="17" cy="34" rx="6" ry="4" fill="#D6D3D1" transform="rotate(30 17 34)" />
          <ellipse cx="47" cy="34" rx="6" ry="4" fill="#D6D3D1" transform="rotate(-30 47 34)" />
          <circle cx="26" cy="36" r="2.2" fill="#1F2937" /><circle cx="38" cy="36" r="2.2" fill="#1F2937" />
          <ellipse cx="32" cy="46" rx="6" ry="4.5" fill="#FECDD3" />
          <path d="M28 52 L32 60 L36 52Z" fill="#E7E5E4" />
        </svg>
      );
    case 'carrot':
      return (
        <svg {...common}>
          <path d="M24 22 Q38 20 40 30 Q38 46 26 58 Q20 42 20 30 Q20 24 24 22Z" fill="#F97316" />
          <path d="M25 32 L34 30 M27 42 L35 40" stroke="#C2410C" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M30 22 Q26 10 18 8 Q24 18 28 21 M32 21 Q34 8 42 5 Q40 17 34 21 M31 21 Q30 9 34 4" stroke="#22C55E" strokeWidth="4" fill="none" strokeLinecap="round" />
        </svg>
      );
    case 'fish':
      return (
        <svg {...common}>
          <path d="M10 32 Q26 16 42 24 Q52 29 54 32 Q52 36 42 41 Q26 49 10 32Z" fill="#38BDF8" />
          <path d="M12 32 L4 22 Q2 32 4 42Z" fill="#0284C7" />
          <path d="M28 22 Q34 32 28 43" stroke="#0369A1" strokeWidth="3" fill="none" />
          <circle cx="44" cy="29" r="2.6" fill="#0C4A6E" />
          <path d="M30 20 Q36 12 42 16 Q36 20 30 20Z" fill="#F97316" />
        </svg>
      );
    case 'pepper':
      return (
        <svg {...common}>
          <path d="M20 24 Q14 44 24 54 Q32 58 40 54 Q50 44 44 24 Q32 18 20 24Z" fill="#DC2626" />
          <path d="M26 26 Q23 40 28 52" stroke="#FCA5A5" strokeWidth="4" fill="none" strokeLinecap="round" opacity="0.8" />
          <path d="M32 22 Q32 12 40 10" stroke="#16A34A" strokeWidth="5" fill="none" strokeLinecap="round" />
          <ellipse cx="32" cy="23" rx="10" ry="4" fill="#22C55E" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="32" cy="32" r="18" fill="#FACC15" />
          <text x="32" y="40" textAnchor="middle" fontSize="22">⭐</text>
        </svg>
      );
  }
};

const FRUIT_TILES: Array<{ id: string; bg: string }> = [
  { id: 'orange', bg: 'linear-gradient(160deg,#38BDF8,#2563EB)' },
  { id: 'kiwi', bg: 'linear-gradient(160deg,#A3E635,#4D7C0F)' },
  { id: 'tomato', bg: 'linear-gradient(160deg,#C084FC,#7E22CE)' },
  { id: 'avocado', bg: 'linear-gradient(160deg,#8B5CF6,#4C1D95)' },
  { id: 'watermelon', bg: 'linear-gradient(160deg,#4ADE80,#15803D)' },
  { id: 'lemon', bg: 'linear-gradient(160deg,#FDE68A,#D97706)' },
  { id: 'dates', bg: 'linear-gradient(160deg,#FDBA74,#9A3412)' },
  { id: 'pomegranate', bg: 'linear-gradient(160deg,#FDA4AF,#BE123C)' },
];

// Wheel positions (% of the wheel stage), owner's layout:
// chicken top, corn upper-left, tomato upper-right, shrimp left,
// goat right, carrot lower-left, fish bottom, pepper lower-right.
const WHEEL_POS: Record<string, { x: number; y: number }> = {
  chicken: { x: 50, y: 13 },
  corn: { x: 19, y: 27 },
  tomato: { x: 81, y: 27 },
  shrimp: { x: 12, y: 52 },
  goat: { x: 88, y: 52 },
  carrot: { x: 21, y: 76 },
  fish: { x: 50, y: 85 },
  pepper: { x: 79, y: 76 },
};

const chipLabel = (c: number) =>
  c >= 1_000_000 ? `${c / 1_000_000}M` : c >= 1_000 ? `${c / 1_000}K` : String(c);

export const CoinGamesPanel: React.FC<{
  open: boolean;
  onClose: () => void;
  initialGame?: CoinGameKind;
}> = ({ open, onClose, initialGame = 'fruit' }) => {
  const { showToast, openWallet, avatar } = useAppSelector(
    (app) => ({ showToast: app.showToast, openWallet: app.openWallet, avatar: app.currentUser.avatar }),
    shallowEqual
  );
  const [game, setGame] = useState<CoinGameKind>(initialGame);
  const [view, setView] = useState<GameView | null>(null);
  const [chip, setChip] = useState<number>(10_000);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const trapRef = useFocusTrap(open, onClose);
  const offsetRef = useRef(0);

  const applyView = useCallback((v: GameView) => {
    offsetRef.current = v.serverNow - Date.now();
    setView(v);
  }, []);

  const refresh = useCallback(async () => {
    const data = await api(`/api/coin-games/${game}`);
    if (data.ok && data.view) applyView(data.view);
    else if (data.error) showToast(data.error, 'error');
  }, [game, showToast, applyView]);

  useEffect(() => {
    if (open) setGame(initialGame);
  }, [open, initialGame]);

  useEffect(() => {
    if (!open) return;
    setView(null);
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

  // Default chip per game (fruit 10K selected, wheel 100 selected).
  useEffect(() => {
    if (view) setChip((c) => (view.chips.includes(c) ? c : view.chips[0]));
  }, [view?.game]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const secondsLeft = view ? Math.max(0, Math.ceil((view.timing.settlesAt - now) / 1000)) : 0;
  const bettingLeft = view ? Math.max(0, Math.ceil((view.timing.bettingClosesAt - now) / 1000)) : 0;
  const bettingOpen = Boolean(view && view.timing.phase === 'betting' && bettingLeft > 0 && view.settings.enabled);
  const countdown = bettingOpen ? bettingLeft : secondsLeft;
  const myBetOn = (symbolId: string) =>
    (view?.myRoundBets || []).filter((b) => b.symbolId === symbolId).reduce((s, b) => s + b.amount, 0);
  const byId = (id: string) => view?.symbols.find((s) => s.id === id);
  const resultId = !bettingOpen ? view?.lastRound?.resultSymbolId : undefined;

  const act = async (path: string, body: unknown, successMsg?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await api(path, body);
      if (data.ok && data.view) {
        applyView(data.view);
        if (successMsg) showToast(successMsg, 'success');
      } else {
        showToast(data.error || 'تعذر تنفيذ الطلب', 'error');
        void refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const placeBet = (symbol: SymbolView) => {
    if (!view || busy) return;
    if (!bettingOpen) {
      showToast('انتهى وقت الاختيار، انتظر الجولة التالية', 'warning');
      return;
    }
    if (view.balance < chip) {
      showToast('رصيد العملات غير كافٍ — اشحن من المحفظة', 'warning');
      return;
    }
    void act(
      `/api/coin-games/${game}/bet`,
      { symbolId: symbol.id, amount: chip },
      `تم الرهان ${formatCompactNumber(chip)} على ${symbolName(symbol)}`
    );
  };

  const repeat = () => {
    if (!view || view.previousTotal <= 0) {
      showToast('لا توجد رهانات سابقة لتكرارها', 'info');
      return;
    }
    if (!bettingOpen) {
      showToast('انتهى وقت الاختيار، انتظر الجولة التالية', 'warning');
      return;
    }
    void act(`/api/coin-games/${game}/repeat`, {}, `تم تكرار رهان الجولة السابقة (${formatCompactNumber(view.previousTotal)})`);
  };

  const toggleAuto = () => {
    if (!view) return;
    void act(
      `/api/coin-games/${game}/auto`,
      { enabled: !view.autoBet.enabled },
      view.autoBet.enabled ? 'أُوقف الرهان التلقائي' : 'فُعّل الرهان التلقائي — سيتكرر رهانك كل جولة ويقف عند نفاد الرصيد أو الحد اليومي'
    );
  };

  const claimBox = (box: ProgressBox) => {
    void act(
      `/api/coin-games/${game}/progress/claim`,
      { threshold: box.threshold },
      `استلمت مكافأة صندوق التقدم +${formatCompactNumber(box.reward)}`
    );
  };

  const resultsStrip = (dark: boolean) => {
    if (!view || view.recentResults.length === 0) return null;
    return (
      <div
        className={`flex items-center gap-1.5 overflow-x-auto rounded-xl px-2 py-1.5 ${
          dark ? 'bg-[#7C2D12]/80 border border-amber-500/40' : 'bg-[#F43F5E]/25 border border-rose-200/40'
        }`}
        aria-label="آخر النتائج"
      >
        {view.recentResults.slice(0, 9).map((r, i) => (
          <span
            key={r.roundId}
            className={`relative shrink-0 rounded-lg p-0.5 ${dark ? 'bg-amber-950/60' : 'bg-white rounded-full'}`}
            title={`الجولة ${r.roundId}`}
          >
            <SymbolArt id={r.resultSymbolId} size={30} />
            {i === 0 && (
              <span className="absolute -bottom-1.5 start-1/2 -translate-x-1/2 rounded bg-red-600 px-1 text-[8px] font-black text-white">
                جديد
              </span>
            )}
          </span>
        ))}
        <span className={`ms-auto shrink-0 text-[11px] font-black ${dark ? 'text-amber-200' : 'text-white'}`}>نتائج:</span>
      </div>
    );
  };

  const infoPanel = () =>
    showInfo && view ? (
      <div className="rounded-2xl bg-slate-950/85 p-3 text-xs leading-6 text-slate-100 border border-white/15">
        <div className="font-black text-amber-200 mb-1">الاحتمالات المعلنة وقواعد اللعبة</div>
        {view.symbols.map((s) => (
          <div key={s.id} className="flex justify-between">
            <span>{symbolName(s)} ×{s.multiplier}</span>
            <span className="tabular-nums">{(s.probability * 100).toFixed(2)}%</span>
          </div>
        ))}
        <div className="flex justify-between text-amber-200">
          <span>{view.houseSymbol.icon} {view.houseSymbol.name} (لا فائز)</span>
          <span className="tabular-nums">{(view.houseSymbol.probability * 100).toFixed(2)}%</span>
        </div>
        <p className="mt-2 text-slate-300">
          الجولات متزامنة لكل المستخدمين وتُحسم على الخادم. {view.jackpot.contributionPercent}% من كل رهان
          حقيقي يموّل مجمع الجاك بوت، وظهور رمز ×{view.jackpot.triggerMultiplier} يصرفه لفائزيه.
          صناديق التقدم تُفتح برهاناتك الحقيقية اليوم ومكافآتها معلنة وتُصرف من المجمع فقط عند تفعيل
          المالك للمكافآت. العملات افتراضية للترفيه ولا تُسحب نقدياً، وهناك حد لعب مسؤول يومي.
        </p>
      </div>
    ) : null;

  const historyPanel = () =>
    showHistory && view ? (
      <div className="space-y-2">
        {view.lastRound && view.lastRound.winners.length > 0 && (
          <div className="rounded-2xl bg-slate-950/80 p-3 border border-amber-400/30">
            <h3 className="mb-2 flex items-center gap-1 font-black text-amber-200 text-sm">
              <Crown size={16} /> أكبر الفائزين في الجولة السابقة
              {view.lastRound.jackpotPaid ? ` — جاك بوت +${formatCompactNumber(view.lastRound.jackpotPaid)}` : ''}
            </h3>
            <ol className="space-y-1 text-sm text-white">
              {view.lastRound.winners.slice(0, 3).map((w, i) => (
                <li key={`${w.userId}-${i}`} className="flex justify-between">
                  <span>{['🥇', '🥈', '🥉'][i]} {w.userName}</span>
                  <b className="text-emerald-300">+{formatCompactNumber(w.payout)}</b>
                </li>
              ))}
            </ol>
          </div>
        )}
        {view.dailyRanking.length > 0 && (
          <div className="rounded-2xl bg-slate-950/80 p-3 border border-white/15">
            <h3 className="mb-2 flex items-center gap-1 font-black text-amber-200 text-sm">
              <Trophy size={16} /> الترتيب اليومي
            </h3>
            <ol className="space-y-1 text-sm text-white">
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
          <div className="rounded-2xl bg-slate-950/80 p-3 border border-white/15">
            <h3 className="mb-2 text-sm font-black text-slate-100">سجل رهاناتي</h3>
            <ul className="space-y-1 text-xs text-slate-200">
              {view.myHistory.slice(0, 8).map((b) => (
                <li key={b.id} className="flex justify-between items-center">
                  <span className="flex items-center gap-1">
                    <SymbolArt id={b.symbolId} size={18} /> جولة {b.roundId} — {formatCompactNumber(b.amount)}
                  </span>
                  <b className={b.payout > 0 ? 'text-emerald-300' : 'text-rose-300'}>
                    {b.settled ? (b.payout > 0 ? `+${formatCompactNumber(b.payout)}` : 'خسارة') : 'قيد اللعب'}
                  </b>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    ) : null;

  const headerButtons = (dark: boolean) => (
    <>
      <button
        type="button"
        onClick={onClose}
        aria-label="إغلاق"
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${dark ? 'bg-white/15 text-white' : 'bg-white/70 text-slate-800'}`}
      >
        <X size={18} />
      </button>
      <button
        type="button"
        onClick={() => setShowInfo((v) => !v)}
        aria-label="الاحتمالات والقواعد"
        aria-pressed={showInfo}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${dark ? 'bg-white/15 text-white' : 'bg-white/70 text-slate-800'}`}
      >
        <Info size={18} />
      </button>
      <button
        type="button"
        onClick={() => setShowHistory((v) => !v)}
        aria-label="السجل والترتيب اليومي"
        aria-pressed={showHistory}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${dark ? 'bg-white/15 text-white' : 'bg-white/70 text-slate-800'}`}
      >
        <ListOrdered size={18} />
      </button>
      <button
        type="button"
        onClick={() => setGame(game === 'fruit' ? 'wheel' : 'fruit')}
        aria-label={game === 'fruit' ? 'الانتقال إلى عجلة المائدة' : 'الانتقال إلى فواكه الحظ'}
        className={`flex h-10 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-black ${dark ? 'bg-white/15 text-white' : 'bg-white/70 text-slate-800'}`}
      >
        {game === 'fruit' ? '🎡 العجلة' : '🍊 الفواكه'}
      </button>
    </>
  );

  // ── فواكه الحظ ──────────────────────────────────────────────────────────
  const fruitView = () => {
    if (!view) return null;
    const bulbs = Array.from({ length: 14 });
    return (
      <div className="bg-gradient-to-b from-[#5B21B6] via-[#4C1D95] to-[#2E1065] p-3 space-y-2.5">
        <div className="flex items-center gap-2">
          {headerButtons(true)}
          <span className="text-3xl" aria-hidden="true">💰</span>
          <span className="ms-auto text-sm font-black text-white">
            جولة <span className="text-amber-300 tabular-nums">{view.roundOfDay}</span> لليوم
          </span>
        </div>

        <div className="flex items-center gap-2 rounded-2xl border-2 border-amber-300/80 bg-gradient-to-l from-[#450A0A] to-[#7F1D1D] px-2.5 py-2 text-white shadow-[inset_0_0_18px_rgba(0,0,0,0.6)]">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            aria-label="الترتيب اليومي"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700"
          >
            <Trophy size={18} />
          </button>
          <span className="flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-[12px] font-black tabular-nums">
            <CoinIcon size={14} /> {formatFullGold(view.myTodayWin)}
          </span>
          <span className="text-[12px] font-bold text-rose-100">مكسب اليوم</span>
          <span className="ms-auto flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-[12px] font-black tabular-nums">
            <button
              type="button"
              onClick={() => openWallet('gold')}
              aria-label="شحن العملات من المحفظة"
              className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-slate-950"
            >
              <Plus size={13} />
            </button>
            {formatFullGold(view.balance)} <CoinIcon size={14} />
          </span>
          <span className="text-[12px] font-bold text-rose-100">توازن</span>
        </div>

        <div className="relative rounded-[22px] border-4 border-amber-300 bg-gradient-to-b from-[#FDE68A] via-[#F59E0B] to-[#B45309] p-2.5 shadow-[0_0_28px_rgba(245,158,11,0.55)]">
          {/* Marquee bulbs around the golden frame */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            {bulbs.map((_, i) => (
              <span
                key={`t${i}`}
                className={`absolute h-2 w-2 rounded-full ${i % 2 ? 'bg-yellow-100 shadow-[0_0_8px_#FDE047]' : 'bg-amber-200/70'}`}
                style={{ top: 3, left: `${4 + i * 7.1}%` }}
              />
            ))}
            {bulbs.map((_, i) => (
              <span
                key={`b${i}`}
                className={`absolute h-2 w-2 rounded-full ${i % 2 ? 'bg-amber-200/70' : 'bg-yellow-100 shadow-[0_0_8px_#FDE047]'}`}
                style={{ bottom: 3, left: `${4 + i * 7.1}%` }}
              />
            ))}
            {Array.from({ length: 10 }).map((_, i) => (
              <span
                key={`l${i}`}
                className={`absolute h-2 w-2 rounded-full ${i % 2 ? 'bg-yellow-100 shadow-[0_0_8px_#FDE047]' : 'bg-amber-200/70'}`}
                style={{ left: 3, top: `${6 + i * 9.5}%` }}
              />
            ))}
            {Array.from({ length: 10 }).map((_, i) => (
              <span
                key={`r${i}`}
                className={`absolute h-2 w-2 rounded-full ${i % 2 ? 'bg-amber-200/70' : 'bg-yellow-100 shadow-[0_0_8px_#FDE047]'}`}
                style={{ right: 3, top: `${6 + i * 9.5}%` }}
              />
            ))}
          </div>

          <div dir="ltr" className="relative grid grid-cols-3 gap-1.5 p-1.5">
            {FRUIT_TILES.slice(0, 3).map((tile) => fruitTile(tile))}
            {fruitTile(FRUIT_TILES[3])}
            <div className="relative flex min-h-[104px] flex-col items-center justify-center rounded-xl border-2 border-amber-300/70 bg-[#450A0A] px-1 text-center shadow-[inset_0_0_22px_rgba(0,0,0,0.85)]">
              <span className="text-[11px] font-bold text-amber-100">وقت اليانصيب</span>
              <span
                className="font-mono text-5xl font-black tabular-nums text-yellow-300"
                style={{ textShadow: '0 0 14px rgba(253,224,71,0.9)' }}
                aria-label={`الوقت المتبقي ${countdown} ثانية`}
              >
                {String(countdown).padStart(2, '0')}
              </span>
              <span className="text-[10px] text-rose-200">
                {bettingOpen ? 'اختر رمزك الآن' : resultId ? 'النتيجة ظهرت' : 'جارٍ الحسم'}
              </span>
              {resultId && (
                <span className="absolute -top-2 -end-2 rounded-full bg-amber-300 p-0.5 shadow">
                  <SymbolArt id={resultId} size={26} />
                </span>
              )}
            </div>
            {fruitTile(FRUIT_TILES[4])}
            {FRUIT_TILES.slice(5).map((tile) => fruitTile(tile))}
          </div>

          <button
            type="button"
            onClick={repeat}
            disabled={busy || view.previousTotal <= 0}
            className="absolute -start-1 bottom-16 z-10 rounded-e-full bg-gradient-to-b from-amber-300 to-orange-500 px-4 py-2 text-sm font-black text-amber-950 shadow-lg active:scale-95 disabled:opacity-50"
            aria-label={`يكرر رهان الجولة السابقة ${formatCompactNumber(view.previousTotal)}`}
          >
            {view.previousTotal > 0 && (
              <span className="absolute -top-5 start-1 whitespace-nowrap rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                {formatCompactNumber(view.previousTotal)} <CoinIcon size={10} />
              </span>
            )}
            يكرر
          </button>
        </div>

        <div className="rounded-2xl bg-gradient-to-b from-[#FDE68A] to-[#D97706] px-2 py-3 shadow-inner">
          <div className="flex items-end justify-between gap-1.5" role="group" aria-label="قيمة الرقاقة">
            {view.chips.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setChip(c)}
                aria-pressed={chip === c}
                className={`flex h-14 flex-1 flex-col items-center justify-center rounded-[50%] border-b-[6px] text-[13px] font-black tabular-nums shadow-md transition active:translate-y-0.5 ${
                  chip === c
                    ? 'border-orange-800 bg-gradient-to-b from-orange-300 to-orange-500 text-white'
                    : 'border-emerald-900 bg-gradient-to-b from-emerald-400 to-emerald-600 text-white'
                }`}
              >
                <span className="flex items-center gap-0.5">
                  <CoinIcon size={13} /> {chipLabel(c)}
                </span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-center text-[11px] font-bold text-amber-950">
            اختر الرقاقة ثم اضغط الفاكهة للرهان — الجولة متزامنة للجميع
          </p>
        </div>

        {resultsStrip(true)}
        {infoPanel()}
        {historyPanel()}
      </div>
    );
  };

  const fruitTile = (tile: { id: string; bg: string }) => {
    const symbol = byId(tile.id);
    if (!symbol || !view) return <div key={tile.id} className="min-h-[104px] rounded-xl bg-white/10" />;
    const stake = myBetOn(symbol.id);
    const isResult = resultId === symbol.id;
    return (
      <button
        key={tile.id}
        type="button"
        disabled={busy || !bettingOpen}
        onClick={() => placeBet(symbol)}
        aria-label={`راهن على ${symbolName(symbol)} بمضاعف ${symbol.multiplier}`}
        className={`relative flex min-h-[104px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 shadow-[inset_0_2px_6px_rgba(255,255,255,0.45),0_4px_8px_rgba(0,0,0,0.35)] transition active:scale-95 disabled:opacity-80 ${
          isResult ? 'ring-4 ring-yellow-200 animate-pulse' : stake > 0 ? 'ring-4 ring-emerald-300' : ''
        }`}
        style={{ background: tile.bg }}
      >
        <SymbolArt id={symbol.id} size={58} />
        <span className="text-[13px] font-black text-white drop-shadow" dir="rtl">
          {symbol.multiplier} مرة
        </span>
        {stake > 0 && (
          <span className="absolute top-1 end-1 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-black text-white tabular-nums shadow">
            {formatCompactNumber(stake)}
          </span>
        )}
      </button>
    );
  };

  // ── عجلة المائدة ────────────────────────────────────────────────────────
  const wheelView = () => {
    if (!view) return null;
    return (
      <div className="bg-gradient-to-b from-[#38BDF8] via-[#7DD3FC] to-[#BAE6FD] p-3 space-y-2.5">
        <div className="flex items-start gap-2">
          <div className="space-y-1">
            {view.jackpot.pool > 0 && (
              <div className="rounded-xl border-2 border-amber-300 bg-gradient-to-b from-[#7F1D1D] to-[#450A0A] px-2.5 py-1 text-center shadow-lg">
                <div className="text-[11px] font-black tracking-wider text-amber-300">👑 JACKPOT</div>
                <div className="text-base font-black tabular-nums text-yellow-200">
                  {formatFullGold(view.jackpot.pool)}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              aria-label="الترتيب اليومي"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-sky-100 text-amber-600 shadow"
            >
              <Trophy size={22} />
            </button>
          </div>
          <div className="flex gap-1.5">{headerButtons(false)}</div>
          <img
            loading="lazy"
            decoding="async"
            src={avatar}
            alt=""
            referrerPolicy="no-referrer"
            className="ms-auto h-12 w-12 rounded-full border-[3px] border-amber-300 object-cover shadow-lg"
          />
        </div>

        <div className="relative mx-auto h-[380px] w-full max-w-[380px]" dir="ltr">
          {/* Sky clouds */}
          <div aria-hidden="true" className="absolute inset-0">
            <span className="absolute left-2 top-16 h-6 w-20 rounded-full bg-white/80" />
            <span className="absolute right-4 top-24 h-5 w-16 rounded-full bg-white/70" />
            <span className="absolute left-8 top-56 h-5 w-14 rounded-full bg-white/60" />
            <span className="absolute right-2 top-64 h-6 w-20 rounded-full bg-white/70" />
          </div>
          {/* Wooden A-frame + spokes */}
          <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox="0 0 380 380">
            <path d="M190 190 L120 368 L168 368 L190 250 L212 368 L260 368Z" fill="#B45309" />
            <path d="M190 190 L120 368 L168 368 L190 250 L212 368 L260 368Z" fill="none" stroke="#92400E" strokeWidth="4" />
            <g className={bettingOpen ? '' : 'origin-[190px_190px] animate-[spin_2.4s_linear_infinite]'}>
              {Object.values(WHEEL_POS).map((pos, i) => (
                <line
                  key={i}
                  x1="190" y1="190"
                  x2={(pos.x / 100) * 380} y2={(pos.y / 100) * 380}
                  stroke="#92400E" strokeWidth="11" strokeLinecap="round"
                />
              ))}
            </g>
          </svg>

          {view.symbols.map((symbol) => {
            const pos = WHEEL_POS[symbol.id] || { x: 50, y: 50 };
            const stake = myBetOn(symbol.id);
            const total = view.roundStakes[symbol.id] || 0;
            const isResult = resultId === symbol.id;
            return (
              <button
                key={symbol.id}
                type="button"
                disabled={busy || !bettingOpen}
                onClick={() => placeBet(symbol)}
                aria-label={`راهن على ${symbolName(symbol)} بمضاعف ${symbol.multiplier}`}
                className={`absolute flex h-[92px] w-[92px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-start overflow-hidden rounded-full border-[5px] shadow-[0_6px_14px_rgba(0,0,0,0.35)] transition active:scale-95 disabled:opacity-90 ${
                  isResult ? 'border-yellow-200 animate-pulse' : stake > 0 ? 'border-emerald-400' : 'border-[#92400E]'
                }`}
                style={{ left: `${pos.x}%`, top: `${pos.y}%`, background: 'linear-gradient(to bottom,#FFFBEB 52%,#FEF08A 52%)' }}
              >
                <span className="-mt-1">
                  <SymbolArt id={symbol.id} size={40} />
                </span>
                <span className="text-[13px] font-black leading-none text-slate-800">x{symbol.multiplier}</span>
                <span className="mt-1 flex items-center gap-0.5 text-[12px] font-black tabular-nums text-slate-800">
                  <CoinIcon size={13} /> {total > 0 ? formatCompactNumber(total) : '0'}
                </span>
                {symbol.id === 'fish' && (
                  <span className="absolute end-1 top-5 rotate-6 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-black text-white shadow">
                    Hot
                  </span>
                )}
                {stake > 0 && (
                  <span className="absolute start-1 top-5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-black text-white tabular-nums">
                    {formatCompactNumber(stake)}
                  </span>
                )}
              </button>
            );
          })}

          {/* Hub with original cat art + countdown */}
          <div className="absolute left-1/2 top-1/2 flex h-[104px] w-[104px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-[5px] border-[#92400E] bg-gradient-to-b from-[#F59E0B] to-[#B45309] text-center shadow-xl">
            <svg width="52" height="40" viewBox="0 0 64 48" aria-hidden="true">
              <path d="M14 16 L18 4 L26 12 M50 16 L46 4 L38 12" fill="#FFFFFF" stroke="#E2E8F0" />
              <ellipse cx="32" cy="28" rx="19" ry="16" fill="#FFFFFF" />
              <rect x="16" y="20" width="13" height="8" rx="4" fill="#7C3AED" />
              <rect x="35" y="20" width="13" height="8" rx="4" fill="#7C3AED" />
              <circle cx="32" cy="34" r="2.4" fill="#F472B6" />
              <path d="M26 40 Q32 44 38 40" stroke="#334155" strokeWidth="2" fill="none" strokeLinecap="round" />
            </svg>
            <span className="text-[11px] font-black text-amber-950">حدد الوقت</span>
            <span className="text-xl font-black leading-none tabular-nums text-white drop-shadow">
              {countdown}s
            </span>
          </div>

          <div aria-hidden="true" className="absolute bottom-0 start-0 text-center">
            <div className="text-4xl leading-none">🍕</div>
            <div className="mt-0.5 rounded bg-amber-50/90 px-2 py-0.5 text-[11px] font-black text-amber-900">البيزا</div>
          </div>
          <div aria-hidden="true" className="absolute bottom-0 end-0 text-center">
            <div className="text-4xl leading-none">🥗</div>
            <div className="mt-0.5 rounded bg-amber-50/90 px-2 py-0.5 text-[11px] font-black text-amber-900">السلطة</div>
          </div>
        </div>

        <div className="rounded-2xl border-b-8 border-[#92400E] bg-gradient-to-b from-[#F59E0B] to-[#D97706] p-2.5 shadow-lg">
          <div className="mb-2 flex items-center justify-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={view.autoBet.enabled}
              aria-label="الرهان التلقائي"
              disabled={busy}
              onClick={toggleAuto}
              className={`relative h-7 w-14 shrink-0 rounded-full transition ${view.autoBet.enabled ? 'bg-emerald-500' : 'bg-white/70'}`}
            >
              <span
                className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${view.autoBet.enabled ? 'start-7' : 'start-0.5'}`}
              />
            </button>
            <span className="text-[13px] font-black text-amber-950">
              الرهان التلقائي (متابعة الجولة السابقة)
              {view.autoBet.enabled && view.autoBet.total > 0
                ? ` — ${formatCompactNumber(view.autoBet.total)} كل جولة`
                : ''}
            </span>
          </div>
          {view.autoBet.stoppedReason && !view.autoBet.enabled && (
            <p className="mb-2 text-center text-[11px] font-bold text-red-900">
              توقف الرهان التلقائي: {view.autoBet.stoppedReason}
            </p>
          )}
          <div className="flex items-stretch justify-between gap-1.5" role="group" aria-label="قيمة الرقاقة">
            {view.chips.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setChip(c)}
                aria-pressed={chip === c}
                className={`flex flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 shadow ${
                  chip === c
                    ? 'bg-gradient-to-b from-amber-700 to-amber-900 ring-[3px] ring-emerald-400'
                    : 'bg-amber-50'
                }`}
              >
                <CoinIcon size={30} />
                <span className={`w-full rounded-full py-0.5 text-[12px] font-black tabular-nums ${chip === c ? 'bg-amber-50 text-amber-900' : 'bg-white text-slate-800 border border-amber-200'}`}>
                  {chipLabel(c)}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={repeat}
              disabled={busy || view.previousTotal <= 0}
              aria-label={`يكرر رهان الجولة السابقة ${formatCompactNumber(view.previousTotal)}`}
              className="flex flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-amber-50 px-1 py-2 shadow disabled:opacity-50"
            >
              <span className="text-2xl leading-none" aria-hidden="true">🔁</span>
              <span className="w-full rounded-full border border-amber-200 bg-white py-0.5 text-[12px] font-black text-slate-800">
                يكرر{view.previousTotal > 0 ? ` ${formatCompactNumber(view.previousTotal)}` : ''}
              </span>
            </button>
          </div>
        </div>

        <div className="-mx-3 bg-gradient-to-b from-[#DC2626] to-[#991B1B] px-3 py-3 space-y-3">
          <div className="flex items-stretch justify-between gap-2">
            <div className="flex-1 rounded-full bg-amber-50 px-2 py-1.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">توازن</div>
              <div className="flex items-center justify-center gap-1 text-sm font-black tabular-nums text-slate-900">
                {formatFullGold(view.balance)} <CoinIcon size={15} />
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="flex flex-1 items-center justify-center gap-1 rounded-full bg-amber-50 px-2 py-1.5 text-sm font-black text-slate-800"
            >
              <History size={16} /> تاريخي
            </button>
            <div className="flex-1 rounded-full bg-amber-50 px-2 py-1.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">الإيرادات اليومية</div>
              <div className="flex items-center justify-center gap-1 text-sm font-black tabular-nums text-slate-900">
                {formatFullGold(view.myTodayWin)} <CoinIcon size={15} />
              </div>
            </div>
          </div>

          <div>
            <div className="relative flex items-end justify-between px-1" aria-label="صناديق التقدم">
              <span aria-hidden="true" className="absolute inset-x-2 bottom-9 h-2 rounded-full bg-red-950/60" />
              <span
                aria-hidden="true"
                className="absolute bottom-9 start-2 h-2 rounded-full bg-amber-300 transition-all"
                style={{
                  width: `${Math.min(96, (view.progress.stakedToday / 1_000_000_000) * 96)}%`,
                }}
              />
              {view.progress.boxes.map((box) => (
                <div key={box.threshold} className="relative z-10 flex flex-col items-center gap-0.5">
                  <button
                    type="button"
                    disabled={!box.claimable || busy}
                    onClick={() => claimBox(box)}
                    aria-label={
                      box.claimed
                        ? `صندوق ${chipLabel(box.threshold)} استُلم`
                        : box.claimable
                          ? `استلم مكافأة صندوق ${chipLabel(box.threshold)} بقيمة ${formatCompactNumber(box.reward)}`
                          : `صندوق تقدم ${chipLabel(box.threshold)}`
                    }
                    className={`text-4xl leading-none transition ${box.claimable ? 'animate-bounce cursor-pointer' : ''} ${box.unlocked ? '' : 'opacity-60 grayscale-[35%]'}`}
                  >
                    {box.claimed ? '✅' : '🧰'}
                  </button>
                  <span className="text-[13px] font-black tabular-nums text-white drop-shadow">
                    {chipLabel(box.threshold)}
                  </span>
                  {view.progress.rewardsEnabled && (
                    <span className="text-[9px] font-bold tabular-nums text-amber-200">
                      +{formatCompactNumber(box.reward)}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-center text-[11px] font-bold text-rose-100">
              {view.progress.rewardsEnabled
                ? `تقدمك من رهاناتك الحقيقية اليوم: ${formatCompactNumber(view.progress.stakedToday)} — المكافآت تُصرف من مجمع الجوائز الحقيقي`
                : `تقدمك من رهاناتك الحقيقية اليوم: ${formatCompactNumber(view.progress.stakedToday)} — مكافآت الصناديق متوقفة حالياً (شحن مدفوع، لا وعد بمكافأة مجانية)`}
            </p>
          </div>

          {resultsStrip(false)}
          {infoPanel()}
          {historyPanel()}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={trapRef}
      className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/70 p-1.5 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={game === 'fruit' ? 'فواكه الحظ' : 'عجلة المائدة'}
    >
      <div className="max-h-[96dvh] w-full max-w-md overflow-y-auto overflow-x-hidden rounded-3xl shadow-2xl">
        {!view ? (
          <div className="bg-gradient-to-b from-[#5B21B6] to-[#2E1065] p-10 text-center text-white">
            <div className="mb-3 flex justify-start">{headerButtons(true)}</div>
            <p>جارٍ تحميل الجولة…</p>
          </div>
        ) : !view.settings.enabled ? (
          <div className="bg-gradient-to-b from-[#5B21B6] to-[#2E1065] p-6 text-center text-amber-200">
            <div className="mb-3 flex justify-start">{headerButtons(true)}</div>
            <p className="py-8 font-black">ألعاب العملات متوقفة حالياً من الإدارة</p>
          </div>
        ) : game === 'fruit' ? (
          fruitView()
        ) : (
          wheelView()
        )}
      </div>
    </div>
  );
};
