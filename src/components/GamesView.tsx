import React, { Suspense, useState } from 'react';
import CoinIcon from './CoinIcon';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Crown,
  Gamepad2,
  Gift,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { JACKPOT_TARGET, shallowEqual, shallowListEqual, useAppSelector } from '../context/AppContext';
import { formatCompactNumber, formatFullGold } from '../utils/format';
import type { BoardGameKind } from './BoardGamesModal';
import {
  BoardGamesModalLazy,
  CoinGamesPanelLazy,
  GameModalLoading,
  MultiplayerTablesLazy,
  useEverOpened,
} from './lazyGameModals';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { CoinGameKind } from '../types';

interface GamesViewProps {
  onClose?: () => void;
}

export const GamesView: React.FC<GamesViewProps> = ({ onClose }) => {
  // Slice 39: section selector. Slice 41: only the rendered top-4
  // wealth rows wake the games screen, not every users change.
  const {
    jackpotProgress,
    dailyStakedGold,
    cashbackClaimedBase,
    currentUser,
    activeRoomId,
    setActiveTab,
    claimJackpotChest,
    claimDailyCashback,
    openWallet,
    freeRewardsEnabled,
  } = useAppSelector(
    (app) => ({
      jackpotProgress: app.state.jackpotProgress,
      dailyStakedGold: app.state.dailyStakedGold,
      cashbackClaimedBase: app.state.cashbackClaimedBase,
      currentUser: app.currentUser,
      activeRoomId: app.activeRoomId,
      setActiveTab: app.setActiveTab,
      claimJackpotChest: app.claimJackpotChest,
      claimDailyCashback: app.claimDailyCashback,
      openWallet: app.openWallet,
      freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true,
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

  const [boardModalOpen, setBoardModalOpen] = useState(false);
  const [boardGame, setBoardGame] = useState<BoardGameKind>('ludo');
  const [coinGame, setCoinGame] = useState<CoinGameKind>('fruit');
  const [coinOpen, setCoinOpen] = useState(false);
  const [tablesOpen, setTablesOpen] = useState(false);
  const [tablesGame, setTablesGame] = useState<'ludo' | 'carrom' | 'crush' | 'domino' | 'colors' | 'baloot' | 'jackaroo' | 'okey' | null>(null);
  // Slice 23: heavy game modals load on first open, then stay mounted.
  const boardEverOpened = useEverOpened(boardModalOpen);
  const tablesEverOpened = useEverOpened(tablesOpen);
  const coinEverOpened = useEverOpened(coinOpen);

  const handleClose = () => {
    if (onClose) {
      onClose();
    } else {
      setActiveTab('rooms');
    }
  };

  // Slice 23: the games hall is a modal overlay (aria-modal) — trap
  // focus inside it; Escape closes like the scrim/close buttons do.
  // Nested game modals stack their own trap on top.
  const hallTrapRef = useFocusTrap(true, handleClose);

  const openBoardGame = (kind: BoardGameKind) => {
    setBoardGame(kind);
    setBoardModalOpen(true);
  };

  const jackpotPercent = Math.min(100, Math.round((jackpotProgress / JACKPOT_TARGET) * 100));
  const jackpotReady = jackpotProgress >= JACKPOT_TARGET;
  const pendingCashback = Math.floor(
    Math.max(0, dailyStakedGold - cashbackClaimedBase) * 0.08
  );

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
      {/* Click outside translucent scrim to return to room/rooms */}
      <div
        className="absolute inset-0"
        onClick={handleClose}
        aria-label="العودة إلى الغرفة"
      />

      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.97 }}
        transition={{ duration: 0.2 }}
        className="relative z-10 w-full min-w-0 max-w-[calc(100vw-1rem)] sm:max-w-xl max-h-full mx-auto rounded-3xl p-[2.5px] overflow-hidden shadow-[0_20px_60px_rgba(109,40,217,0.52)] flex flex-col"
      >
        <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-purple-glow-ring" />
        <div className="relative z-10 flex flex-col min-w-0 w-full max-h-full rounded-[21px] bg-gradient-to-b from-[#FFFFFF] via-[#F8FAFF] to-[#EEF2FF] text-slate-900 overflow-hidden">
        {/* Compact Sticky Modal Header (Exit Arrow + Balance + Close) */}
        <div className="px-3.5 sm:px-4 py-2.5 bg-gradient-to-l from-[#1E1148] via-[#2D186B] to-[#1A1042] text-white border-b border-violet-400/35 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={handleClose}
              aria-label="العودة للغرفة"
              className="group relative min-h-[44px] rounded-full p-[1.5px] overflow-hidden shrink-0 cursor-pointer shadow-[0_0_12px_rgba(168,85,247,0.45)] active:scale-95 transition-transform"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
              <span className="relative z-10 h-full px-3 rounded-full bg-[#2B155E] group-hover:bg-[#3A1E7A] text-white font-black text-[11px] flex items-center gap-1 whitespace-nowrap">
                <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>خروج</span>
              </span>
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-display font-extrabold text-white truncate flex items-center gap-1.5">
                <Gamepad2 className="w-4 h-4 text-violet-300 shrink-0" />
                <span className="truncate">صالة الألعاب</span>
              </h1>
              <div className="text-[10px] text-violet-200 truncate">ألعاب حقيقية ضد لاعبين، وألعاب عملات بجولات خادمية</div>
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
              className="group relative w-11 h-11 rounded-full p-[1.5px] overflow-hidden flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition-transform"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
              <span className="relative z-10 w-full h-full rounded-full bg-[#24124F] group-hover:bg-rose-600/80 text-white flex items-center justify-center transition-colors">
                <X className="w-4 h-4" />
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body with Proportional Game Cards */}
        <div className="p-3 sm:p-4 space-y-3 overflow-y-auto overflow-x-hidden overscroll-contain flex-1 min-w-0">
          {/* ١) طاولات جماعية حقيقية — كل الألعاب ضد لاعبين فعليين */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-display font-extrabold text-slate-900">👥 طاولات جماعية — ضد لاعبين حقيقيين</h2>
              <button type="button" onClick={() => { setTablesGame(null); setTablesOpen(true); }} className="flex min-h-[44px] items-center text-[11px] font-black text-violet-700 whitespace-nowrap cursor-pointer">كل الطاولات والدعوات ←</button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {([
                ['ludo', '🎲', 'لودو', '2–4'],
                ['carrom', '🫱', 'كيرم', '2'],
                ['domino', '🧩', 'دومينو', '2–4'],
                ['colors', '🎨', 'ورق الألوان', '2–4'],
                ['baloot', '♠️', 'بلوت', 'فرق 4'],
                ['jackaroo', '🔮', 'جاكارو', 'فرق 4'],
                ['okey', '🀄', 'أوكي 101', '2–4'],
                ['crush', '⭐', 'سحق النجوم', '2'],
              ] as const).map(([game, icon, label, players]) => (
                <button
                  key={game}
                  type="button"
                  onClick={() => { setTablesGame(game); setTablesOpen(true); }}
                  className="rounded-2xl bg-gradient-to-b from-[#2D186B] to-[#150A38] text-white px-1 py-3 flex flex-col items-center gap-1 shadow hover:brightness-125 active:scale-[0.97] transition cursor-pointer"
                >
                  <span className="text-2xl leading-none" aria-hidden="true">{icon}</span>
                  <span className="text-[11px] font-black leading-tight text-center">{label}</span>
                  <span className="text-[9px] text-violet-300 font-bold">{players} لاعبين</span>
                </button>
              ))}
            </div>
            <p className="text-[10px] text-slate-600">مطابقة سريعة أو طاولة خاصة ودعوات — القواعد والأيدي المخفية يفرضها الخادم.</p>
          </section>

          {/* ٢) ألعاب عملات خادمية حقيقية — فواكه وعجلة بجولات متزامنة */}
          <h2 className="text-sm font-display font-extrabold text-slate-900"><CoinIcon size={18} /> ألعاب عملات — جولات متزامنة</h2>
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => { setCoinGame('wheel'); setCoinOpen(true); }}
              className="group relative rounded-2xl p-[2px] overflow-hidden shadow-[0_10px_28px_rgba(124,58,237,0.35)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer"
            >
              <div className="relative z-10 h-full rounded-[14px] bg-gradient-to-br from-[#2D186B] via-[#1E1148] to-[#0B0620] p-3.5 text-right text-white flex flex-col justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                    <span aria-hidden="true">🎡</span>
                    <span className="whitespace-nowrap tabular-nums">8 قطاعات · حتى ×45</span>
                  </div>
                  <h2 className="text-base sm:text-lg font-display font-extrabold text-white leading-tight truncate">عجلة المائدة</h2>
                  <p className="text-[11px] text-violet-100/90 leading-snug line-clamp-3 break-words">
                    عجلة مائدة بثمانية رموز وجولات مؤقتة متزامنة لكل المستخدمين، تُحسم خادمياً.
                  </p>
                </div>
                <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-violet-200/90 truncate">عملات افتراضية داخل التطبيق</span>
                  <span className="px-3.5 py-1.5 rounded-full bg-gradient-to-l from-amber-500 to-orange-500 text-slate-950 text-[11px] font-black whitespace-nowrap shrink-0">العب الآن ←</span>
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => { setCoinGame('fruit'); setCoinOpen(true); }}
              className="group relative rounded-2xl p-[2px] overflow-hidden shadow-[0_10px_28px_rgba(219,39,119,0.35)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer"
            >
              <div className="relative z-10 h-full rounded-[14px] bg-gradient-to-br from-[#500724] via-[#3B0764] to-[#12021F] p-3.5 text-right text-white flex flex-col justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="inline-flex items-center gap-1 text-[11px] font-bold text-fuchsia-300">
                    <span aria-hidden="true">🍓</span>
                    <span className="whitespace-nowrap tabular-nums">3×3 · يانصيب ومضاعفات</span>
                  </div>
                  <h2 className="text-base sm:text-lg font-display font-extrabold text-white leading-tight truncate">فواكه الحظ</h2>
                  <p className="text-[11px] text-fuchsia-100/90 leading-snug line-clamp-3 break-words">
                    شبكة فواكه 3×3: اختر رمزاً وراهن بعملاتك وانتظر نتيجة الجولة المتزامنة.
                  </p>
                </div>
                <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-fuchsia-200/90 truncate">عملات افتراضية داخل التطبيق</span>
                  <span className="px-3.5 py-1.5 rounded-full bg-gradient-to-l from-fuchsia-500 to-pink-500 text-white text-[11px] font-black whitespace-nowrap shrink-0">العب الآن ←</span>
                </div>
              </div>
            </button>
          </section>

          {/* ٣) تدريب ضد الكمبيوتر */}
          <h2 className="text-sm font-display font-extrabold text-slate-900">🤖 تدريب ضد الكمبيوتر</h2>
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Card 3: لعبة لودو الملكية */}
            <button
              type="button"
              onClick={() => openBoardGame('ludo')}
              className="group relative rounded-2xl p-[2px] overflow-hidden shadow-[0_10px_28px_rgba(220,38,38,0.35)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-purple-glow-ring" />
              <div className="relative z-10 h-full rounded-[14px] bg-gradient-to-br from-[#5C1A1A] via-[#3A0F0F] to-[#1F0707] p-3.5 text-right text-white flex flex-col justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="inline-flex items-center gap-1 text-[11px] font-bold text-red-300">
                    <span aria-hidden="true">🎲</span>
                    <span className="whitespace-nowrap tabular-nums">4 لاعبين · ضد الكمبيوتر</span>
                  </div>
                  <h2 className="text-base sm:text-lg font-display font-extrabold text-white leading-tight truncate">
                    لودو
                  </h2>
                  <p className="text-[11px] text-red-100/90 leading-snug line-clamp-3 break-words">
                    لعبة اللودو الملكية على لوح الغرفة: رمية 6 للخروج، والأكل يعيد حجر خصمك للقاعدة.
                  </p>
                </div>
                <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-red-200/90 truncate">
                    أسر · حماية النجوم · دور إضافي
                  </span>
                  <span className="relative inline-flex items-center justify-center rounded-full p-[1.5px] overflow-hidden shrink-0 shadow-[0_4px_12px_rgba(220,38,38,0.45)]">
                    <span className="relative z-10 px-3.5 py-1.5 rounded-full bg-gradient-to-l from-red-600 to-orange-500 text-white text-[11px] font-black whitespace-nowrap">
                      العب الآن ←
                    </span>
                  </span>
                </div>
              </div>
            </button>

            {/* Card 4: لعبة كيرم */}
            <button
              type="button"
              onClick={() => openBoardGame('carrom')}
              className="group relative rounded-2xl p-[2px] overflow-hidden shadow-[0_10px_28px_rgba(217,119,6,0.35)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-purple-glow-ring" />
              <div className="relative z-10 h-full rounded-[14px] bg-gradient-to-br from-[#5C3D0A] via-[#3A2807] to-[#1F1503] p-3.5 text-right text-white flex flex-col justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                    <span aria-hidden="true">🫱</span>
                    <span className="whitespace-nowrap tabular-nums">تصويب حقيقي · الملكة ×2</span>
                  </div>
                  <h2 className="text-base sm:text-lg font-display font-extrabold text-white leading-tight truncate">
                    كيرم
                  </h2>
                  <p className="text-[11px] text-amber-100/90 leading-snug line-clamp-3 break-words">
                    كيرم على لوح الغرفة بتصويب تفاعلي: اسحب على اللوح وأدخل عملاتك في الجيوب.
                  </p>
                </div>
                <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-amber-200/90 truncate">
                    19 عملة · فيزياء حقيقية
                  </span>
                  <span className="relative inline-flex items-center justify-center rounded-full p-[1.5px] overflow-hidden shrink-0 shadow-[0_4px_12px_rgba(217,119,6,0.45)]">
                    <span className="relative z-10 px-3.5 py-1.5 rounded-full bg-gradient-to-l from-amber-600 to-yellow-500 text-white text-[11px] font-black whitespace-nowrap">
                      العب الآن ←
                    </span>
                  </span>
                </div>
              </div>
            </button>
          </section>


          {/* Slice 58: free-reward cards (jackpot/cashback) only when the owner
              enables free rewards; paid-recharge economy shows ranking only. */}
          <h2 className="text-sm font-display font-extrabold text-slate-900">{freeRewardsEnabled ? '🎁 مكافآت وترتيب' : '🏆 ترتيب اللاعبين'}</h2>
          {freeRewardsEnabled && (
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {/* Jackpot 600M Chest */}
            <div className="rounded-2xl bg-gradient-to-l from-[#10B981] to-[#059669] border border-emerald-300/70 p-3 text-white shadow-sm flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-display font-extrabold text-xs sm:text-sm min-w-0">
                  <Gift className="w-4 h-4 text-yellow-300 shrink-0" />
                  <span className="truncate">صندوق الجاك بوت (600M)</span>
                </div>
                <span className="text-xs font-mono-num font-black text-yellow-200 shrink-0">
                  {jackpotPercent}%
                </span>
              </div>

              <div className="h-4.5 rounded-full bg-emerald-950/50 border border-emerald-200/60 p-0.5 overflow-hidden relative flex items-center justify-center">
                <div
                  className="absolute inset-y-0 right-0 bg-gradient-to-l from-yellow-300 to-amber-400 rounded-full transition-all duration-300"
                  style={{ width: `${jackpotPercent}%` }}
                />
                <span className="relative z-10 text-[10px] font-mono-num font-black text-white drop-shadow">
                  {formatCompactNumber(jackpotProgress)} / 600M
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-emerald-50 truncate">
                  الجائزة: +50M ذهبية و +250 ماسة
                </span>
                <button
                  type="button"
                  onClick={claimJackpotChest}
                  className={`px-3 py-1 rounded-full text-[11px] font-black cursor-pointer shadow whitespace-nowrap shrink-0 transition-transform active:scale-95 ${
                    jackpotReady
                      ? 'bg-yellow-300 text-amber-950 animate-bounce'
                      : 'bg-white/20 hover:bg-white/30 text-white'
                  }`}
                >
                  {jackpotReady ? 'استلام +50M!' : 'تحقق الآن'}
                </button>
              </div>
            </div>

            {/* Daily 8% Cashback Widget */}
            <div className="rounded-2xl bg-gradient-to-l from-amber-500 via-orange-500 to-rose-500 border border-amber-300/70 p-3 text-white shadow-sm flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-display font-extrabold text-xs sm:text-sm min-w-0">
                  <Zap className="w-4 h-4 text-yellow-200 shrink-0" />
                  <span className="truncate">استرداد عودة 8%</span>
                </div>
                <span className="text-[10px] font-mono-num font-black text-yellow-100 whitespace-nowrap shrink-0">
                  اليوم: {formatCompactNumber(dailyStakedGold)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="min-w-0">
                  <div className="text-[10px] text-amber-50">المستحق الآن</div>
                  <div className="text-xs sm:text-sm font-mono-num font-black text-yellow-200 truncate">
                    +{formatFullGold(pendingCashback)} <CoinIcon size={13} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={claimDailyCashback}
                  className="px-3.5 py-1.5 rounded-full bg-white text-orange-700 hover:bg-yellow-100 text-[11px] font-black cursor-pointer shadow whitespace-nowrap shrink-0 transition-transform active:scale-95"
                >
                  استلام 8%
                </button>
              </div>
            </div>
          </section>
          )}

          {/* Compact Top Players Leaderboard inside Modal */}
          <section className="rounded-2xl bg-white border border-slate-200/90 p-3 shadow-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs sm:text-sm font-display font-extrabold text-slate-900 flex items-center gap-1.5">
                <Trophy className="w-4 h-4 text-amber-500 shrink-0" />
                <span>متصدرو الألعاب والثروة اليوم</span>
              </h2>
              <span className="text-[10px] text-emerald-600 font-bold whitespace-nowrap">
                تحديث فوري
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {topPlayers.map((u, idx) => (
                <div
                  key={u.id}
                  className="rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-full font-mono-num font-black text-[11px] flex items-center justify-center shrink-0 ${
                        idx === 0
                          ? 'bg-amber-400 text-amber-950'
                          : idx === 1
                          ? 'bg-slate-300 text-slate-800'
                          : 'bg-orange-200 text-orange-900'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <img loading="lazy" decoding="async"
                      src={u.avatar}
                      alt={u.name}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-full object-cover border border-amber-300 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-xs text-slate-900 truncate flex items-center gap-1">
                        <span className="truncate">{u.name}</span>
                        {idx === 0 && (
                          <Crown className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono-num truncate">
                        ID:{u.id} · Lv.{u.level}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-num font-black text-amber-600 whitespace-nowrap shrink-0">
                    {formatCompactNumber(u.gold)} <CoinIcon size={13} />
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
        </div>
      </motion.div>
      </div>

      {/* Board games (Ludo & Carrom) — lazy on first open (slice 23) */}
      {boardEverOpened && (
        <Suspense fallback={<GameModalLoading />}>
          <BoardGamesModalLazy
            open={boardModalOpen}
            initialGame={boardGame}
            onClose={() => setBoardModalOpen(false)}
          />
        </Suspense>
      )}
      {tablesEverOpened && (
        <Suspense fallback={<GameModalLoading />}>
          <MultiplayerTablesLazy open={tablesOpen} onClose={() => setTablesOpen(false)} initialGame={tablesGame} />
        </Suspense>
      )}
      {coinEverOpened && (
        <Suspense fallback={<GameModalLoading />}>
          <CoinGamesPanelLazy open={coinOpen} initialGame={coinGame} onClose={() => setCoinOpen(false)} />
        </Suspense>
      )}
    </>
  );
};
