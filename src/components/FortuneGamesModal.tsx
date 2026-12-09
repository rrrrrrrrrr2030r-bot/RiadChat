import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Coins, RotateCw, Play } from 'lucide-react';

export type FortuneGameKind = 'wheel' | 'slot';

const BALANCE_KEY = 'riadVirtualCoins';
const STARTER_COINS = 10000;
const REFILL_COINS = 10000;
const BETS = [100, 1000, 5000, 10000] as const;

const loadBalance = (): number => {
  try {
    const raw = localStorage.getItem(BALANCE_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : STARTER_COINS;
  } catch {
    return STARTER_COINS;
  }
};

const saveBalance = (v: number) => {
  try {
    localStorage.setItem(BALANCE_KEY, String(Math.max(0, Math.floor(v))));
  } catch {
    /* ignore */
  }
};

const pickWeighted = <T extends { weight: number }>(items: T[]): T => {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
};

const fmt = (n: number) => Math.max(0, Math.floor(n)).toLocaleString('en-US');

interface WheelRound { emoji: string; name: string; mult: number; bet: number; payout: number; round: number; }
const HISTORY_KEY = 'riadWheelHistory';
const loadHistory = (): WheelRound[] => {
  try { const raw = localStorage.getItem(HISTORY_KEY); const arr = raw ? JSON.parse(raw) : []; return Array.isArray(arr) ? arr : []; } catch { return []; }
};
const saveHistory = (h: WheelRound[]) => {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(-30))); } catch { /* ignore */ }
};

/* ---------- Wheel ---------- */

const WHEEL_SECTORS = [
  { emoji: '🍕', name: 'بيتزا', mult: 5, weight: 24, color: '#7C3AED' },
  { emoji: '🥗', name: 'سلطة', mult: 5, weight: 20, color: '#059669' },
  { emoji: '🍅', name: 'طماطم', mult: 10, weight: 16, color: '#DC2626' },
  { emoji: '🌽', name: 'ذرة', mult: 5, weight: 14, color: '#D97706' },
  { emoji: '🍤', name: 'روبيان', mult: 25, weight: 10, color: '#2563EB' },
  { emoji: '🐐', name: 'ماعز', mult: 10, weight: 8, color: '#DB2777' },
  { emoji: '🥕', name: 'جزر', mult: 15, weight: 5, color: '#0891B2' },
  { emoji: '🐟', name: 'سمك', mult: 45, weight: 3, color: '#65A30D' },
];

const wedgePath = (index: number, total: number, cx: number, cy: number, r: number): string => {
  const a0 = ((index * 360) / total - 90) * (Math.PI / 180);
  const a1 = (((index + 1) * 360) / total - 90) * (Math.PI / 180);
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1);
  const y1 = cy + r * Math.sin(a1);
  return `M ${cx} ${cy} L ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
};

/* ---------- Fruit slot ---------- */

const FRUITS = [
  { emoji: '🍊', name: 'برتقال', mult: 5 },
  { emoji: '🍅', name: 'طماطم', mult: 5 },
  { emoji: '🥝', name: 'كيوي', mult: 5 },
  { emoji: '🍉', name: 'بطيخ', mult: 5 },
  { emoji: '🥑', name: 'أفوكادو', mult: 45 },
  { emoji: '🍋', name: 'ليمون', mult: 25 },
  { emoji: '🍍', name: 'أناناس', mult: 15 },
  { emoji: '🍇', name: 'عنب', mult: 10 },
];

const FRUIT_WEIGHTS = FRUITS.map((f) => ({ ...f, weight: 45 / f.mult }));

/* ---------- Modal ---------- */

interface Props {
  kind: FortuneGameKind;
  onClose: () => void;
}

export const FortuneGamesModal: React.FC<Props> = ({ kind, onClose }) => {
  const [balance, setBalance] = useState<number>(loadBalance);
  const [bet, setBet] = useState<number>(100);
  const [message, setMessage] = useState<string>(
    kind === 'wheel' ? 'اختر رهانًا وهميًا ثم أدر العجلة' : 'اختر فاكهة ورهانًا وهميًا ثم ابدأ اليانصيب'
  );
  const timer = useRef<number | null>(null);

  useEffect(() => {
    saveBalance(balance);
  }, [balance]);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  const refill = () => {
    setBalance((b) => b + REFILL_COINS);
    setMessage(`أضيف ${fmt(REFILL_COINS)} عملة وهمية للتجربة 🎁`);
  };

  const betButtons = (disabled: boolean) => (
    <div className="flex flex-wrap gap-1.5 justify-center">
      {BETS.map((b) => (
        <button
          key={b}
          type="button"
          disabled={disabled}
          onClick={() => setBet(b)}
          className={`h-9 px-3 rounded-full text-xs font-black border transition-all disabled:opacity-40 ${
            bet === b
              ? 'bg-amber-400 text-amber-950 border-amber-200 shadow'
              : 'bg-white text-slate-700 border-slate-300 hover:border-amber-400'
          }`}
        >
          {fmt(b)}
        </button>
      ))}
    </div>
  );

  const balanceBar = (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-900 text-white px-3 py-2">
      <span className="flex items-center gap-1.5 text-xs font-bold">
        <Coins className="w-4 h-4 text-amber-300" /> رصيد وهمي: <span className="font-mono-num font-black text-amber-200">{fmt(balance)}</span>
      </span>
      {balance < 100 ? (
        <button type="button" onClick={refill} className="h-7 px-3 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white text-[11px] font-black">
          اشحن {fmt(REFILL_COINS)} وهمية
        </button>
      ) : (
        <span className="text-[10px] text-slate-300">الرهان: {fmt(bet)}</span>
      )}
    </div>
  );

  const disclaimer = (
    <p className="text-[11px] text-slate-400 text-center leading-snug">
      عملات وهمية للتجربة – لا تعني فلوسًا حقيقية. ليست قمارًا بفلوس، ولا تُصرف لذهب اللعبة أو نقد.
    </p>
  );

  if (kind === 'wheel') {
    return <WheelGame balance={balance} setBalance={setBalance} bet={bet} betButtons={betButtons} message={message} setMessage={setMessage} balanceBar={balanceBar} disclaimer={disclaimer} onClose={onClose} timer={timer} />;
  }
  return <SlotGame balance={balance} setBalance={setBalance} bet={bet} betButtons={betButtons} message={message} setMessage={setMessage} balanceBar={balanceBar} disclaimer={disclaimer} onClose={onClose} timer={timer} />;
};

/* ---------- Wheel game ---------- */

interface GameProps {
  balance: number;
  setBalance: React.Dispatch<React.SetStateAction<number>>;
  bet: number;
  betButtons: (disabled: boolean) => React.ReactNode;
  message: string;
  setMessage: React.Dispatch<React.SetStateAction<string>>;
  balanceBar: React.ReactNode;
  disclaimer: React.ReactNode;
  onClose: () => void;
  timer: React.MutableRefObject<number | null>;
}

const WheelGame: React.FC<GameProps> = ({ balance, setBalance, bet, betButtons, message, setMessage, balanceBar, disclaimer, onClose, timer }) => {
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [history, setHistory] = useState<WheelRound[]>(loadHistory);
  const rotationRef = useRef(0);
  const roundNo = history.length + 1;
  const last = history.length ? history[history.length - 1] : null;
  const podium = [...history].sort((a, b) => b.payout - a.payout).slice(0, 3);

  const spin = () => {
    if (spinning) return;
    if (balance < bet) {
      setMessage('رصيدك الوهمي لا يكفي — اشحن مجانًا للمتابعة');
      return;
    }
    const winner = pickWeighted(WHEEL_SECTORS);
    const winnerIdx = WHEEL_SECTORS.indexOf(winner);
    const desired = (360 - 22.5 - winnerIdx * 45) % 360;
    const cur = rotationRef.current;
    const extra = ((desired - (cur % 360)) % 360 + 360) % 360;
    const next = cur + 1440 + extra;
    rotationRef.current = next;
    setBalance((b) => b - bet);
    setSpinning(true);
    setRotation(next);
    setMessage('تدور العجلة… بالتوفيق 🍀');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const payout = bet * winner.mult;
      setBalance((b) => b + payout);
      setSpinning(false);
      setHistory((prev) => { const next = [...prev, { emoji: winner.emoji, name: winner.name, mult: winner.mult, bet, payout, round: prev.length + 1 }]; saveHistory(next); return next; });
      setMessage(`النتيجة: ${winner.emoji} ${winner.name} ×${winner.mult} — ${payout > 0 ? `فزت +${fmt(payout)} وهمية 🎉` : ''}`);
    }, 3400);
  };

  const wedges = useMemo(
    () =>
      WHEEL_SECTORS.map((s, i) => {
        const mid = (i * 45 + 22.5) * (Math.PI / 180);
        const tx = 100 + 66 * Math.cos(mid);
        const ty = 100 + 66 * Math.sin(mid);
        return { s, path: wedgePath(i, WHEEL_SECTORS.length, 100, 100, 98), tx, ty };
      }),
    []
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="عجلة الحظ" dir="rtl">
      <div className="w-full max-w-lg rounded-3xl bg-gradient-to-b from-[#1E1148] to-[#0B0620] border border-violet-400/40 p-5 space-y-4 max-h-[92vh] overflow-y-auto text-white">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-display font-extrabold flex items-center gap-2"><RotateCw className="w-5 h-5 text-amber-300" /> عجلة الحظ</h2>
          <button onClick={onClose} aria-label="إغلاق" className="p-2 rounded-full hover:bg-white/10"><X className="w-5 h-5" /></button>
        </div>
        {balanceBar}
        <div className="relative mx-auto w-64 h-64 sm:w-72 sm:h-72">
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 z-20 text-amber-300 text-2xl drop-shadow">▼</div>
          <svg viewBox="0 0 200 200" className="w-full h-full drop-shadow-2xl">
            <g style={{ transform: `rotate(${rotation}deg)`, transformOrigin: '100px 100px', transition: spinning ? 'transform 3.3s cubic-bezier(.12,.8,.16,1)' : 'none' }}>
              {wedges.map(({ s, path, tx, ty }, i) => (
                <g key={i}>
                  <path d={path} fill={s.color} stroke="#0B0620" strokeWidth="1.5" />
                  <text x={tx} y={ty} textAnchor="middle" dominantBaseline="middle" fontSize="19">{s.emoji}</text>
                  <text x={tx} y={ty + 16} textAnchor="middle" dominantBaseline="middle" fontSize="9" fontWeight="800" fill="#fff">×{s.mult}</text>
                </g>
              ))}
              <circle cx="100" cy="100" r="22" fill="#1E1148" stroke="#FBBF24" strokeWidth="2.5" />
              <text x="100" y="104" textAnchor="middle" dominantBaseline="middle" fontSize="10" fontWeight="800" fill="#FDE68A">رياض شات</text>
            </g>
          </svg>
        </div>
        <p className="text-sm text-violet-100 bg-white/5 border border-violet-400/30 rounded-xl px-3 py-2 text-center min-h-10">{message}</p>
        {betButtons(spinning)}
        <button type="button" onClick={spin} disabled={spinning} className="w-full h-12 rounded-2xl bg-gradient-to-l from-amber-500 to-orange-500 text-slate-950 font-black text-base disabled:opacity-50 flex items-center justify-center gap-2">
          <RotateCw className={`w-5 h-5 ${spinning ? 'animate-spin' : ''}`} /> {spinning ? 'تدور…' : 'أدر العجلة'}
        </button>
        <div className="rounded-2xl bg-white/5 border border-violet-400/30 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-amber-200">نتيجة الجولة {roundNo}</span>
            <span className="text-[10px] text-slate-300">النتائج الفعلية لعملياتك فقط — بدون نتائج وهمية</span>
          </div>
          {last ? (
            <div className="flex items-center gap-3">
              <span className="text-4xl" aria-hidden="true">{last.emoji}</span>
              <div className="text-xs space-y-0.5">
                <p className="font-bold">{last.name} ×{last.mult}</p>
                <p className="text-slate-300">رهان الجولة: {fmt(last.bet)} · الفوز: <span className="text-amber-200 font-black">{fmt(last.payout)}</span> عملة وهمية</p>
              </div>
            </div>
          ) : (<p className="text-xs text-slate-300">لا توجد نتيجة بعد — أدر العجلة لتظهر النتيجة هنا.</p>)}
          <div className="pt-1">
            <p className="text-[11px] font-extrabold text-violet-200 text-center">أكبر فائز في عمليتك</p>
            {podium.length ? (
              <div className="grid grid-cols-3 gap-2 mt-2 items-end">
                {podium.map((w, i) => (
                  <div key={i} className={`rounded-2xl border p-2 text-center ${i === 0 ? 'border-amber-300/70 bg-amber-400/10' : 'border-white/15 bg-white/5'}`}>
                    <p className="text-lg">{i === 0 ? '👑' : i === 1 ? '🥈' : '🥉'}</p>
                    <p className="text-xl">{w.emoji}</p>
                    <p className="text-[11px] font-bold truncate">{w.name}</p>
                    <p className="text-[11px] font-mono-num font-black text-amber-200">{fmt(w.payout)}</p>
                  </div>
                ))}
              </div>
            ) : (<p className="text-[11px] text-slate-400 text-center mt-1">المنصة فارغة — تملأ مع أول تدوير فعلي.</p>)}
          </div>
        </div>
        {disclaimer}
      </div>
    </div>
  );
};

/* ---------- Fruit slot game ---------- */

const SlotGame: React.FC<GameProps> = ({ balance, setBalance, bet, betButtons, message, setMessage, balanceBar, disclaimer, onClose, timer }) => {
  const [picked, setPicked] = useState(0);
  const [count, setCount] = useState<number | null>(null);
  const [hit, setHit] = useState<number | null>(null);

  const start = () => {
    if (count !== null) return;
    if (balance < bet) {
      setMessage('رصيدك الوهمي لا يكفي — اشحن مجانًا للمتابعة');
      return;
    }
    setBalance((b) => b - bet);
    setHit(null);
    setCount(3);
    setMessage('اليانصيب يعمل… ركّز على فاكهتك 👀');
    let c = 3;
    const tick = () => {
      c -= 1;
      if (c <= 0) {
        setCount(null);
        const drawn = pickWeighted(FRUIT_WEIGHTS);
        const idx = FRUITS.indexOf(drawn);
        setHit(idx);
        if (idx === picked) {
          const payout = bet * drawn.mult;
          setBalance((b) => b + payout);
          setMessage(`أصابت! ${drawn.emoji} ${drawn.name} ×${drawn.mult} — فزت +${fmt(payout)} وهمية 🎉`);
        } else {
          setMessage(`النتيجة: ${drawn.emoji} ${drawn.name} — لم تصب. خسارة ${fmt(bet)} وهمية.`);
        }
        return;
      }
      setCount(c);
      timer.current = window.setTimeout(tick, 800);
    };
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(tick, 800);
  };

  const cells: React.ReactNode[] = [];
  FRUITS.forEach((f, i) => {
    cells.push(
      <button
        key={`f-${i}`}
        type="button"
        disabled={count !== null}
        onClick={() => setPicked(i)}
        className={`rounded-2xl border-2 p-3 flex flex-col items-center gap-0.5 transition-all disabled:opacity-60 ${
          picked === i ? 'border-amber-300 bg-amber-400/20 scale-105' : 'border-white/15 bg-white/5 hover:border-white/40'
        } ${hit === i ? 'ring-4 ring-emerald-400' : ''}`}
      >
        <span className="text-2xl">{f.emoji}</span>
        <span className="text-[11px] font-bold">{f.name}</span>
        <span className="text-[10px] font-mono-num text-amber-300 font-black">×{f.mult}</span>
      </button>
    );
    if (i === 3) {
      cells.push(
        <div key="center" className="rounded-2xl border border-amber-300/50 bg-slate-950/60 flex flex-col items-center justify-center p-3 text-center">
          <span className="text-[10px] text-amber-200/80">وقت اليانصيب</span>
          <span className="text-2xl font-mono-num font-black text-amber-300">{count !== null ? count : '؟'}</span>
          <span className="text-[10px] text-slate-300">{count !== null ? 'ينتظر…' : 'اختر ثم ابدأ'}</span>
        </div>
      );
    }
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="سلوت الفواكه" dir="rtl">
      <div className="w-full max-w-lg rounded-3xl bg-gradient-to-b from-[#3B0764] to-[#12021F] border border-fuchsia-400/40 p-5 space-y-4 max-h-[92vh] overflow-y-auto text-white">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-display font-extrabold flex items-center gap-2"><Play className="w-5 h-5 text-fuchsia-300" /> سلوت الفواكه</h2>
          <button onClick={onClose} aria-label="إغلاق" className="p-2 rounded-full hover:bg-white/10"><X className="w-5 h-5" /></button>
        </div>
        {balanceBar}
        <div className="grid grid-cols-3 gap-2">{cells}</div>
        <p className="text-sm text-fuchsia-100 bg-white/5 border border-fuchsia-400/30 rounded-xl px-3 py-2 text-center min-h-10">{message}</p>
        {betButtons(count !== null)}
        <button type="button" onClick={start} disabled={count !== null} className="w-full h-12 rounded-2xl bg-gradient-to-l from-fuchsia-500 to-pink-500 text-white font-black text-base disabled:opacity-50">
          {count !== null ? `اليانصيب ${count}…` : 'ابدأ اليانصيب'}
        </button>
        {disclaimer}
      </div>
    </div>
  );
};
