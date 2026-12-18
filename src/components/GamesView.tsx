import React, { Suspense, useState } from 'react';
import CoinIcon from './CoinIcon';
import { motion } from 'motion/react';
import { ArrowRight, Crown, Gamepad2, Trophy, X } from 'lucide-react';
import { shallowEqual, shallowListEqual, useAppSelector } from '../context/AppContext';
import { formatCompactNumber } from '../utils/format';
import { CoinGamesPanelLazy, GameModalLoading, useEverOpened } from './lazyGameModals';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { CoinGameKind } from '../types';

interface GamesViewProps {
  onClose?: () => void;
}

/**
 * صالة الألعاب — لعبتان فقط بأمر المالك (2026-12-18):
 * فواكه الحظ وعجلة المائدة، بجولات متزامنة تُحسم على الخادم.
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
  const topPlayers = useAppSelector(
    (app) =>
      [...app.state.users]
        .sort((a, b) => b.gold - a.gold)
        .slice(0, 4)
        .map((u) => ({ id: u.id, name: u.name, avatar: u.avatar, level: u.level, gold: u.gold })),
    shallowListEqual
  );

  const [coinGame, setCoinGame] = useState<CoinGameKind>('fruit');
  const [coinOpen, setCoinOpen] = useState(false);
  const coinEverOpened = useEverOpened(coinOpen);

  const handleClose = () => {
    if (onClose) onClose();
    else setActiveTab('rooms');
  };
  const hallTrapRef = useFocusTrap(true, handleClose);

  const openGame = (game: CoinGameKind) => {
    setCoinGame(game);
    setCoinOpen(true);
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
          <div className="relative z-10 flex flex-col min-w-0 w-full max-h-full rounded-[21px] bg-gradient-to-b from-[#FFFFFF] via-[#F8FAFF] to-[#EEF2FF] text-slate-900 overflow-hidden">
            <div className="px-3.5 sm:px-4 py-2.5 bg-gradient-to-l from-[#1E1148] via-[#2D186B] to-[#1A1042] text-white border-b border-violet-400/35 flex items-center justify-between gap-2 shrink-0">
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
                    <Gamepad2 className="w-4 h-4 text-violet-300 shrink-0" />
                    <span className="truncate">صالة الألعاب</span>
                  </h1>
                  <div className="text-[10px] text-violet-200 truncate">لعبتان فقط: فواكه الحظ وعجلة المائدة — جولات متزامنة خادمية</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openWallet('gold')}
                  className="min-h-[44px] px-3 rounded-full bg-amber-400/15 hover:bg-amber-400/25 border border-amber-300/50 flex items-center gap-1.5 text-xs cursor-pointer transition-colors"
                >
                  <CoinIcon size={14} />
                  <span className="font-mono-num font-black text-amber-200 whitespace-nowrap">
                    {formatCompactNumber(currentUser.gold)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label="إغلاق نافذة الألعاب"
                  className="w-11 h-11 rounded-full bg-[#24124F] hover:bg-rose-600/80 text-white flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition-all"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-3 sm:p-4 space-y-3 overflow-y-auto overflow-x-hidden overscroll-contain flex-1 min-w-0">
              <h2 className="text-sm font-display font-extrabold text-slate-900">
                <CoinIcon size={18} /> ألعاب العملات — جولات متزامنة
              </h2>
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => openGame('fruit')}
                  className="group relative rounded-2xl overflow-hidden shadow-[0_10px_28px_rgba(219,39,119,0.35)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer text-right"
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
                    </div>
                    <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-fuchsia-200/90">رقائق 10K حتى 100M</span>
                      <span className="px-3.5 py-1.5 rounded-full bg-gradient-to-l from-fuchsia-500 to-pink-500 text-white text-[11px] font-black whitespace-nowrap shrink-0">العب الآن ←</span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => openGame('wheel')}
                  className="group relative rounded-2xl overflow-hidden shadow-[0_10px_28px_rgba(14,116,233,0.35)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer text-right"
                >
                  <div className="h-full bg-gradient-to-br from-[#0284C7] via-[#0369A1] to-[#082F49] p-3.5 text-white flex flex-col justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-200">
                        <span aria-hidden="true">🐔🌽🍤</span>
                        <span className="whitespace-nowrap tabular-nums">عجلة ذهبية مضيئة · 8 رموز · حتى ×45</span>
                      </div>
                      <h2 className="text-base sm:text-lg font-display font-extrabold leading-tight">عجلة المائدة</h2>
                      <p className="text-[11px] text-sky-100/90 leading-snug">
                        عجلة ذهبية على خلفية زرقاء معينية، رهانك داخل كل دائرة، جاك بوت حقيقي ورهان تلقائي اختياري.
                      </p>
                    </div>
                    <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-sky-200/90">رقائق 100 حتى 10M</span>
                      <span className="px-3.5 py-1.5 rounded-full bg-gradient-to-l from-amber-500 to-orange-500 text-slate-950 text-[11px] font-black whitespace-nowrap shrink-0">العب الآن ←</span>
                    </div>
                  </div>
                </button>
              </section>

              <section className="rounded-2xl bg-white border border-slate-200/90 p-3 shadow-xs space-y-2">
                <h2 className="text-xs sm:text-sm font-display font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>متصدرو الثروة اليوم</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {topPlayers.map((u, idx) => (
                    <div key={u.id} className="rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-6 h-6 rounded-full font-mono-num font-black text-[11px] flex items-center justify-center shrink-0 ${idx === 0 ? 'bg-amber-400 text-amber-950' : idx === 1 ? 'bg-slate-300 text-slate-800' : 'bg-orange-200 text-orange-900'}`}>
                          {idx + 1}
                        </span>
                        <img loading="lazy" decoding="async" src={u.avatar} alt={u.name} referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover border border-amber-300 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-slate-900 truncate flex items-center gap-1">
                            <span className="truncate">{u.name}</span>
                            {idx === 0 && <Crown className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono-num truncate">ID:{u.id} · Lv.{u.level}</div>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono-num font-black text-amber-600 whitespace-nowrap shrink-0">
                        {formatCompactNumber(u.gold)} <CoinIcon size={13} />
                      </span>
                    </div>
                  ))}
                </div>
              </section>
              <p className="text-center text-[11px] text-slate-500">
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
