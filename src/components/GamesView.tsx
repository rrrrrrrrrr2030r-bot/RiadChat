import React, { Suspense, useEffect, useState } from 'react';
import CoinIcon from './CoinIcon';
import { motion } from 'motion/react';
import { ArrowRight, Crown, Gamepad2, History, Timer, Trophy, Wallet, X } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { formatCompactNumber } from '../utils/format';
import { CoinGamesPanelLazy, GameModalLoading, useEverOpened } from './lazyGameModals';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { CoinGameKind } from '../types';

interface GamesViewProps {
  onClose?: () => void;
}

interface GameSummary {
  roundOfDay: number;
  phase: 'betting' | 'drawing';
  secondsLeft: number;
  myTodayWin: number;
  dailyRanking: Array<{ userId: string; userName: string; avatar?: string; payout: number }>;
  myHistory: Array<{ id: string; roundId: number; amount: number; payout: number }>;
}

/**
 * صالة الألعاب — لعبتان فقط بأمر المالك (2026-12-18):
 * فواكه الحظ وعجلة المائدة، بجولات متزامنة تُحسم على الخادم.
 * التنظيم (تعلم من مراجع عامة، بهوية مرح): رصيد وشحن مدفوع أعلى،
 * بطاقتا دخول كبيرتان بحالة الجولة الحية، خطوات لعب، ثم سجلّي
 * وترتيب الفائزين اليوم الحقيقيان من الخادم. تصميم اللعبتين نفسهما
 * داخل CoinGamesPanel لم يتغير.
 */
export const GamesView: React.FC<GamesViewProps> = ({ onClose }) => {
  const { currentUser, activeRoomId, setActiveTab, openWallet } = useAppSelector(
    (app) => ({
      currentUser: app.currentUser,
      activeRoomId: app.activeRoomId,
      setActiveTab: app.setActiveTab,
      openWallet: app.openWallet,
    }),
    shallowEqual
  );

  const [coinGame, setCoinGame] = useState<CoinGameKind>('fruit');
  const [coinOpen, setCoinOpen] = useState(false);
  const coinEverOpened = useEverOpened(coinOpen);
  const [summaries, setSummaries] = useState<Partial<Record<CoinGameKind, GameSummary>>>({});

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const entries = await Promise.all(
        (['fruit', 'wheel'] as const).map(async (game) => {
          try {
            const res = await fetch(`/api/coin-games/${game}`, {
              credentials: 'include',
              headers: { 'X-Requested-With': 'XMLHttpRequest' },
            });
            const data = await res.json().catch(() => null);
            const view = data?.view;
            if (!view) return [game, null] as const;
            const closesAt = view.timing?.phase === 'betting' ? view.timing.bettingClosesAt : view.timing?.settlesAt;
            return [
              game,
              {
                roundOfDay: view.roundOfDay ?? 0,
                phase: view.timing?.phase ?? 'betting',
                secondsLeft: Math.max(0, Math.round(((closesAt ?? Date.now()) - (view.serverNow ?? Date.now())) / 1000)),
                myTodayWin: view.myTodayWin ?? 0,
                dailyRanking: Array.isArray(view.dailyRanking) ? view.dailyRanking : [],
                myHistory: Array.isArray(view.myHistory) ? view.myHistory : [],
              } satisfies GameSummary,
            ] as const;
          } catch {
            return [game, null] as const;
          }
        })
      );
      if (!cancelled) {
        const next: Partial<Record<CoinGameKind, GameSummary>> = {};
        for (const [game, summary] of entries) if (summary) next[game] = summary;
        setSummaries(next);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const handleClose = () => {
    if (onClose) onClose();
    else setActiveTab('rooms');
  };
  const hallTrapRef = useFocusTrap(true, handleClose);

  const openGame = (game: CoinGameKind) => {
    setCoinGame(game);
    setCoinOpen(true);
  };

  const todayWin = (summaries.fruit?.myTodayWin ?? 0) + (summaries.wheel?.myTodayWin ?? 0);
  const rankingMap = new Map<string, { userId: string; userName: string; avatar?: string; payout: number }>();
  for (const summary of [summaries.fruit, summaries.wheel]) {
    for (const row of summary?.dailyRanking ?? []) {
      const prev = rankingMap.get(row.userId);
      rankingMap.set(row.userId, { ...row, payout: (prev?.payout ?? 0) + row.payout });
    }
  }
  const dailyRanking = [...rankingMap.values()].sort((a, b) => b.payout - a.payout).slice(0, 4);
  const myHistory = [
    ...(summaries.fruit?.myHistory ?? []).map((b) => ({ ...b, game: 'فواكه الحظ' })),
    ...(summaries.wheel?.myHistory ?? []).map((b) => ({ ...b, game: 'عجلة المائدة' })),
  ].slice(0, 5);

  const roundLabel = (game: CoinGameKind) => {
    const s = summaries[game];
    if (!s) return 'جولة حية على الخادم';
    return s.phase === 'betting'
      ? `الجولة ${s.roundOfDay} · الرهان مفتوح · ${s.secondsLeft} ثانية`
      : `الجولة ${s.roundOfDay} · جارٍ السحب الآن`;
  };

  return (
    <>
      <div
        ref={hallTrapRef}
        className={`fixed inset-x-0 z-[95] flex items-end sm:items-center justify-center p-2 sm:p-4 bg-slate-950/45 backdrop-blur-[1.5px] ${
          activeRoomId ? 'top-24 bottom-16 sm:top-20 sm:bottom-16' : 'top-14 bottom-16 lg:bottom-0'
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="صالة الألعاب"
      >
        <div className="absolute inset-0" onClick={handleClose} aria-label="العودة إلى الغرفة" />
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          transition={{ duration: 0.2 }}
          className="relative z-10 w-full min-w-0 max-w-[calc(100vw-1rem)] sm:max-w-xl max-h-full mx-auto rounded-3xl p-[2.5px] overflow-hidden shadow-[0_20px_60px_rgba(109,40,217,0.52)] flex flex-col"
        >
          <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-purple-glow-ring" />
          <div className="relative z-10 flex flex-col min-w-0 w-full max-h-full rounded-[21px] bg-gradient-to-b from-[#1E1148] via-[#241257] to-[#150B38] text-white overflow-hidden">
            <div className="px-3.5 sm:px-4 py-2.5 bg-gradient-to-l from-[#1E1148] via-[#2D186B] to-[#1A1042] text-white border-b border-amber-300/30 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label="العودة للغرفة"
                  className="min-h-[44px] px-3 rounded-full bg-[#2B155E] hover:bg-[#3A1E7A] text-white font-black text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer active:scale-95 transition-transform"
                >
                  <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>خروج</span>
                </button>
                <div className="min-w-0">
                  <h1 className="text-sm sm:text-base font-display font-extrabold text-white truncate flex items-center gap-1.5">
                    <Gamepad2 className="w-4 h-4 text-amber-300 shrink-0" />
                    <span className="truncate">الألعاب: الفواكه والعجلة فقط</span>
                  </h1>
                  <div className="text-[10px] text-violet-200 truncate">جولات حية متزامنة تُحسم على الخادم</div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                aria-label="إغلاق نافذة الألعاب"
                className="w-11 h-11 rounded-full bg-[#24124F] hover:bg-rose-600/80 text-white flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition-all"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 sm:p-4 space-y-3 overflow-y-auto overflow-x-hidden overscroll-contain flex-1 min-w-0">
              <section className="rounded-2xl border border-amber-300/40 bg-[#2B155E]/80 p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-bold text-violet-200">رصيدك</div>
                  <div className="flex items-center gap-1.5 text-base font-black text-amber-200">
                    <CoinIcon size={18} />
                    <span className="font-mono-num whitespace-nowrap">{formatCompactNumber(currentUser.gold)}</span>
                  </div>
                  <div className="text-[10px] text-violet-200 truncate">
                    فوزك اليوم: <span className="font-mono-num font-black text-amber-200">{formatCompactNumber(todayWin)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openWallet('gold')}
                  className="min-h-[48px] px-4 rounded-2xl bg-gradient-to-l from-amber-400 to-amber-500 text-amber-950 font-black text-xs flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-transform"
                >
                  <Wallet className="w-4 h-4" />
                  <span>المحفظة والشحن بالدفع</span>
                </button>
              </section>

              <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => openGame('fruit')}
                  className="group relative rounded-2xl overflow-hidden border border-amber-300/50 shadow-[0_10px_28px_rgba(219,39,119,0.35)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer text-right"
                >
                  <div className="h-full bg-gradient-to-br from-[#500724] via-[#3B0764] to-[#12021F] p-3.5 text-white flex flex-col justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="inline-flex items-center gap-1 text-[11px] font-bold text-fuchsia-300">
                        <span aria-hidden="true">🍊🥝🍅</span>
                        <span className="whitespace-nowrap tabular-nums">شبكة 3×3 · حتى ×45</span>
                      </div>
                      <h2 className="text-base sm:text-lg font-display font-extrabold leading-tight">فواكه الحظ</h2>
                      <p className="text-[11px] text-fuchsia-100/90 leading-snug">
                        إطار ذهبي مضيء وبلاطات فواكه ملونة: اختر رقاقة وراهن على رمز وانتظر وقت اليانصيب.
                      </p>
                      <p className="text-[11px] font-bold text-amber-200 flex items-center gap-1">
                        <Timer className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{roundLabel('fruit')}</span>
                      </p>
                    </div>
                    <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-fuchsia-200/90">رقائق 10K حتى 100M</span>
                      <span className="px-3.5 py-1.5 rounded-full bg-gradient-to-l from-amber-400 to-amber-500 text-amber-950 text-[11px] font-black whitespace-nowrap shrink-0">العب الآن ←</span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => openGame('wheel')}
                  className="group relative rounded-2xl overflow-hidden border border-amber-300/50 shadow-[0_10px_28px_rgba(109,40,217,0.45)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer text-right"
                >
                  <div className="h-full bg-gradient-to-br from-[#3B0764] via-[#2D186B] to-[#12021F] p-3.5 text-white flex flex-col justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="inline-flex items-center gap-1 text-[11px] font-bold text-violet-300">
                        <span aria-hidden="true">🐔🌽🍤</span>
                        <span className="whitespace-nowrap tabular-nums">عجلة ذهبية مضيئة · 8 رموز · حتى ×45</span>
                      </div>
                      <h2 className="text-base sm:text-lg font-display font-extrabold leading-tight">عجلة المائدة</h2>
                      <p className="text-[11px] text-violet-100/90 leading-snug">
                        عجلة ذهبية مضيئة، رهانك داخل كل دائرة، جاك بوت حقيقي ورهان تلقائي اختياري.
                      </p>
                      <p className="text-[11px] font-bold text-amber-200 flex items-center gap-1">
                        <Timer className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{roundLabel('wheel')}</span>
                      </p>
                    </div>
                    <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-violet-200/90">رقائق 100 حتى 10M</span>
                      <span className="px-3.5 py-1.5 rounded-full bg-gradient-to-l from-amber-400 to-amber-500 text-amber-950 text-[11px] font-black whitespace-nowrap shrink-0">العب الآن ←</span>
                    </div>
                  </div>
                </button>
              </section>

              <section className="rounded-2xl border border-violet-400/30 bg-[#241257]/80 p-3">
                <h2 className="text-xs sm:text-sm font-display font-extrabold text-white">كيف تلعب؟</h2>
                <ol className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px] leading-snug text-violet-100">
                  <li className="rounded-xl bg-[#2B155E] border border-violet-400/25 px-2 py-2"><span className="block text-amber-300 font-black">١</span>اختر رقاقة</li>
                  <li className="rounded-xl bg-[#2B155E] border border-violet-400/25 px-2 py-2"><span className="block text-amber-300 font-black">٢</span>راهن على رمز قبل إغلاق الجولة</li>
                  <li className="rounded-xl bg-[#2B155E] border border-violet-400/25 px-2 py-2"><span className="block text-amber-300 font-black">٣</span>انتظر السحب والنتيجة</li>
                </ol>
              </section>

              <section className="rounded-2xl border border-violet-400/30 bg-[#241257]/80 p-3 space-y-2">
                <h2 className="text-xs sm:text-sm font-display font-extrabold text-white flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>فائزو اليوم في اللعبتين</span>
                </h2>
                {dailyRanking.length === 0 ? (
                  <p className="text-[11px] text-violet-200">لا فائزين بعد اليوم — كن أولهم.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {dailyRanking.map((u, idx) => (
                      <div key={u.userId} className="rounded-xl bg-[#2B155E] border border-violet-400/25 px-2.5 py-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`w-6 h-6 rounded-full font-mono-num font-black text-[11px] flex items-center justify-center shrink-0 ${idx === 0 ? 'bg-amber-400 text-amber-950' : idx === 1 ? 'bg-slate-300 text-slate-800' : 'bg-orange-200 text-orange-900'}`}>
                            {idx + 1}
                          </span>
                          {u.avatar ? (
                            <img loading="lazy" decoding="async" src={u.avatar} alt={u.userName} referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover border border-amber-300 shrink-0" />
                          ) : null}
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-white truncate flex items-center gap-1">
                              <span className="truncate">{u.userName}</span>
                              {idx === 0 && <Crown className="w-3 h-3 text-amber-300 fill-amber-400 shrink-0" />}
                            </div>
                            <div className="text-[10px] text-violet-300 font-mono-num truncate">ID:{u.userId}</div>
                          </div>
                        </div>
                        <span className="text-[11px] font-mono-num font-black text-amber-200 whitespace-nowrap shrink-0">
                          {formatCompactNumber(u.payout)} <CoinIcon size={13} />
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-violet-400/30 bg-[#241257]/80 p-3 space-y-2">
                <h2 className="text-xs sm:text-sm font-display font-extrabold text-white flex items-center gap-1.5">
                  <History className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>سجلّي الأخير</span>
                </h2>
                {myHistory.length === 0 ? (
                  <p className="text-[11px] text-violet-200">لم تلعب بعد — سجلّك الحقيقي يظهر هنا بعد أول جولة.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {myHistory.map((b) => (
                      <li key={`${b.game}-${b.id}`} className="rounded-xl bg-[#2B155E] border border-violet-400/25 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold text-white truncate">{b.game} · جولة {b.roundId}</span>
                        <span className="font-mono-num whitespace-nowrap shrink-0 text-violet-200">
                          رهان {formatCompactNumber(b.amount)} ·{' '}
                          <span className={b.payout > 0 ? 'text-amber-200 font-black' : 'text-violet-300'}>
                            {b.payout > 0 ? `فوز ${formatCompactNumber(b.payout)}` : 'بلا فوز'}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <p className="text-center text-[11px] text-violet-300 pb-1">
                العملات افتراضية للترفيه داخل التطبيق ولا تُسحب نقدياً. الاحتمالات معلنة داخل كل لعبة، وهناك حد لعب مسؤول يومي يوقفه الخادم.
              </p>
            </div>
          </div>
        </motion.div>
      </div>

      {coinEverOpened && (
        <Suspense fallback={<GameModalLoading />}>
          <CoinGamesPanelLazy open={coinOpen} initialGame={coinGame} onClose={() => setCoinOpen(false)} />
        </Suspense>
      )}
    </>
  );
};
