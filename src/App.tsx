/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Clock, ShieldAlert, X } from 'lucide-react';
import { AppProvider, shallowEqual, useAppSelector } from './context/AppContext';
import { queryClient } from './lib/queryClient';
import { TopBar } from './components/TopBar';
import { BottomNav } from './components/BottomNav';
import { AnnouncementBanner } from './components/AnnouncementBanner';
import { RoomsView } from './components/RoomsView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AuthScreen } from './components/AuthScreen';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { LiveNotificationBanner } from './components/LiveNotificationBanner';

// Heavy screens load on demand so the first paint (login/rooms) stays light
// on unstable mobile networks. Each lazy view becomes its own chunk.
function lazyNamed<P extends object>(
  loader: () => Promise<Record<string, React.ComponentType<P>>>,
  name: string
) {
  return React.lazy(async () => ({ default: (await loader())[name] }));
}
const LiveRoomView = lazyNamed(() => import('./components/LiveRoomView'), 'LiveRoomView');
const GamesView = lazyNamed<{ onClose?: () => void }>(
  () => import('./components/GamesView'),
  'GamesView'
);
const SquareView = lazyNamed(() => import('./components/SquareView'), 'SquareView');
const MessagesView = lazyNamed(() => import('./components/MessagesView'), 'MessagesView');
const WalletView = lazyNamed(() => import('./components/WalletView'), 'WalletView');
const AgenciesView = lazyNamed(() => import('./components/AgenciesView'), 'AgenciesView');
const AgencyDashboardView = lazyNamed(
  () => import('./components/AgencyDashboardView'),
  'AgencyDashboardView'
);
const StoreView = lazyNamed(() => import('./components/StoreView'), 'StoreView');
const SystemView = lazyNamed(() => import('./components/SystemView'), 'SystemView');
const ProfileView = lazyNamed(() => import('./components/ProfileView'), 'ProfileView');
const FamilyView = lazyNamed(() => import('./components/FamilyView'), 'FamilyView');
const LevelUpModal = lazyNamed(() => import('./components/LevelUpModal'), 'LevelUpModal');
const GuidelinesModal = lazyNamed(
  () => import('./components/GuidelinesModal'),
  'GuidelinesModal'
);

const ViewLoading: React.FC = () => (
  <div className="flex min-h-40 flex-col items-center justify-center gap-3 py-10 text-slate-500">
    <span className="h-9 w-9 animate-spin rounded-full border-4 border-violet-500 border-t-transparent" />
    <span className="text-sm font-bold">جارٍ التحميل…</span>
  </div>
);
const MainShell: React.FC = () => {
  // Slice 39: section selector — root shell reads only ultraNightMode
  // from state; family/gift/transfer broadcasts no longer re-render
  // the whole shell. Slice 42: rooms narrowed to the minimized
  // room's bubble fields below, so other rooms' heat/messages no
  // longer wake the shell either.
  const {
    activeTab,
    setActiveTab,
    activeRoomId,
    minimizedRoomId,
    restoreMinimizedRoom,
    closeMinimizedRoom,
    isPrimaryAdmin,
    isAuthenticated,
    authLoading,
    ultraNightMode,
    toasts,
    trafficSurgeRetrySec,
    dismissTrafficSurgeNotice,
  } = useAppSelector(
    (app) => ({
      activeTab: app.activeTab,
      setActiveTab: app.setActiveTab,
      activeRoomId: app.activeRoomId,
      minimizedRoomId: app.minimizedRoomId,
      restoreMinimizedRoom: app.restoreMinimizedRoom,
      closeMinimizedRoom: app.closeMinimizedRoom,
      isPrimaryAdmin: app.isPrimaryAdmin,
      isAuthenticated: app.isAuthenticated,
      authLoading: app.authLoading,
      ultraNightMode: app.state.ultraNightMode,
      toasts: app.toasts,
      trafficSurgeRetrySec: app.trafficSurgeRetrySec,
      dismissTrafficSurgeNotice: app.dismissTrafficSurgeNotice,
    }),
    shallowEqual
  );
  // Slice 42: the floating bubble renders only the minimized room's
  // title/avatar; select exactly those (null when none/gone).
  const minimizedRoom = useAppSelector(
    (app) => {
      if (!minimizedRoomId) return null;
      const found = app.state.rooms.find((r) => r.id === minimizedRoomId);
      return found ? { title: found.title, ownerAvatar: found.ownerAvatar } : null;
    },
    shallowEqual
  );

  const renderTrafficSurgeBanner = () => {
    if (trafficSurgeRetrySec <= 0) return null;
    const mins = String(Math.floor(trafficSurgeRetrySec / 60)).padStart(2, '0');
    const secs = String(trafficSurgeRetrySec % 60).padStart(2, '0');
    return (
      <div
        role="status"
        className="w-full bg-amber-500 text-slate-950 border-b border-amber-600/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm font-bold shadow-sm"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Clock className="w-4 h-4 shrink-0" />
          <span className="truncate">
            الموقع يشهد إقبالاً عالياً الآن — جرب بعد دقيقتين (المتبقي{' '}
            <span className="font-mono-num tabular-nums">
              {mins}:{secs}
            </span>
            )
          </span>
        </div>
        <button
          type="button"
          onClick={dismissTrafficSurgeNotice}
          aria-label="إغلاق التنبيه"
          className="w-7 h-7 rounded-lg bg-slate-950/10 hover:bg-slate-950/20 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  };

  const isOwner = isPrimaryAdmin;

  if (authLoading) {
    return (
      <div
        dir="rtl"
        className="min-h-screen flex flex-col items-center justify-center bg-[#09071A] text-white gap-3"
      >
        <span className="w-10 h-10 rounded-full border-3 border-violet-500 border-t-transparent animate-spin" />
        <span className="text-sm font-display font-bold text-indigo-200">
          جارٍ التحقق من جلسة مرح...
        </span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <AppUpdateBanner />
        {renderTrafficSurgeBanner()}
        <AuthScreen />
        <div className="pointer-events-none fixed top-[88px] inset-x-0 z-50 flex flex-col items-center gap-2 px-4">
          <AnimatePresence>
            {toasts.map((t) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: -12, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.95 }}
                className={`max-w-md rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-bold shadow-xl backdrop-blur-md border ${
                  t.tone === 'error'
                    ? 'bg-rose-600/95 border-rose-300/40 text-white'
                    : t.tone === 'warning'
                    ? 'bg-amber-500/95 border-amber-200/50 text-slate-950'
                    : t.tone === 'info'
                    ? 'bg-violet-600/95 border-violet-300/40 text-white'
                    : 'bg-emerald-600/95 border-emerald-300/40 text-white'
                }`}
              >
                {t.text}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </>
    );
  }

  const isImmersiveSubpage =
    Boolean(activeRoomId) || activeTab === 'wallet' || activeTab === 'agencies';

  const renderForbiddenNotice = () => (
    <div className="marah-card max-w-lg mx-auto mt-10 border-rose-500/45 p-6 text-center text-white space-y-4 shadow-2xl">
      <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center text-rose-300">
        <ShieldAlert className="w-7 h-7" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-display font-extrabold">403 — وصول مقيّد للإدارة الأساسية فقط</h2>
        <p className="text-xs sm:text-sm text-slate-300">
          لوحة تحكم الوكالة وإعدادات النظام والأزرار الإدارية متاحة حصرياً لحساب الإدارة الأساسي (ID: 900).
        </p>
      </div>
      <button
        type="button"
        onClick={() => setActiveTab('rooms')}
        className="px-6 py-2.5 rounded-full bg-gradient-to-l from-violet-700 to-violet-500 hover:brightness-110 text-white text-xs sm:text-sm font-extrabold cursor-pointer"
      >
        العودة إلى الغرف الرئيسية
      </button>
    </div>
  );

  const renderContent = () => {
    if (activeRoomId) {
      return <LiveRoomView />;
    }
    switch (activeTab) {
      case 'rooms':
      case 'games':
        return <RoomsView />;
      case 'square':
        return <SquareView />;
      case 'messages':
        return <MessagesView />;
      case 'wallet':
        return <WalletView />;
      case 'agencies':
        return <AgenciesView />;
      case 'agency-dashboard':
        return isOwner ? <AgencyDashboardView /> : renderForbiddenNotice();
      case 'store':
        return <StoreView />;
      case 'system':
        return isOwner ? <SystemView /> : renderForbiddenNotice();
      case 'me':
        return (<div className="space-y-6"><ProfileView /><FamilyView /></div>);
      default:
        return <RoomsView />;
    }
  };

  return (
    <div
      dir="rtl"
      className={`min-h-screen w-full max-w-full overflow-x-clip flex flex-col transition-colors duration-300 ${
        ultraNightMode
          ? 'bg-[#03020B] bg-[radial-gradient(ellipse_at_top,_rgba(124,58,237,0.34),_rgba(37,99,235,0.2)_48%,_#03020B_82%)] text-[#9D98C8]'
          : activeRoomId
          ? 'bg-[#05010E] text-white'
          : activeTab === 'agency-dashboard'
          ? 'bg-[#07041A] bg-[radial-gradient(ellipse_at_top,_rgba(124,58,237,0.24),_rgba(37,99,235,0.16)_46%,_#07041A_82%)] text-white'
          : 'marah-shell'
      }`}
    >
      <AppUpdateBanner />
      {renderTrafficSurgeBanner()}
      {!isImmersiveSubpage && <TopBar />}
      {!isImmersiveSubpage && <AnnouncementBanner />}

      <main
        className={`flex-1 w-full max-w-full min-w-0 overflow-x-clip box-border ${
          activeRoomId
            ? 'max-w-3xl mx-auto sm:px-4 sm:py-3'
            : activeTab === 'wallet' || activeTab === 'agencies'
            ? 'max-w-xl mx-auto'
            : 'max-w-7xl mx-auto px-3 sm:px-6 pt-3 pb-28 lg:pb-12'
        }`}
      >
        <Suspense fallback={<ViewLoading />}><div key={activeRoomId ?? activeTab} className="marah-page-in">{renderContent()}</div></Suspense>
      </main>

      {!isImmersiveSubpage && <BottomNav />}
      <AnimatePresence>
        {activeTab === 'games' && (
          <Suspense fallback={<ViewLoading />}>
            <GamesView onClose={() => setActiveTab('rooms')} />
          </Suspense>
        )}
      </AnimatePresence>
      <Suspense fallback={null}>
        <LevelUpModal />
        <GuidelinesModal />
      </Suspense>
      <OfflineIndicator />
      <LiveNotificationBanner />

      {/* Floating minimized live-room bubble */}
      <AnimatePresence>
        {!activeRoomId && minimizedRoom && (
          <motion.div
            initial={{ opacity: 0, scale: 0.75, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.75, y: 20 }}
            className="fixed bottom-20 left-4 lg:bottom-6 lg:left-6 z-40 flex items-center gap-1"
          >
            <button
              type="button"
              onClick={restoreMinimizedRoom}
              aria-label={`العودة إلى ${minimizedRoom.title}`}
              title={`العودة إلى ${minimizedRoom.title}`}
              className="relative w-14 h-14 rounded-full p-[2.5px] shadow-[0_6px_22px_rgba(168,85,247,0.52)] cursor-pointer hover:scale-105 transition-transform"
            >
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full overflow-hidden">
                <span className="absolute -inset-1/2 animate-white-purple-ring" />
              </span>
              <img loading="lazy" decoding="async"
                src={minimizedRoom.ownerAvatar}
                alt={minimizedRoom.title}
                referrerPolicy="no-referrer"
                className="relative z-10 w-full h-full rounded-full object-cover border-2 border-white/95"
              />
              <span className="z-20 absolute -bottom-0.5 right-0.5 px-1 py-0.5 rounded-full bg-violet-600 border border-white flex items-end gap-[1.5px]">
                <span className="w-[2px] h-1.5 bg-white rounded-full animate-pulse" />
                <span className="w-[2px] h-2.5 bg-white rounded-full" />
                <span className="w-[2px] h-1 bg-white rounded-full animate-pulse" />
              </span>
            </button>

            <button
              type="button"
              onClick={closeMinimizedRoom}
              aria-label="إغلاق الغرفة المصغرة"
              className="w-6 h-6 -mt-9 rounded-full bg-white hover:bg-rose-500 text-violet-700 hover:text-white border-2 border-violet-500 ring-1 ring-white shadow flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Toast Notification Stack */}
      <div className="pointer-events-none fixed top-[88px] inset-x-0 z-50 flex flex-col items-center gap-2 px-4">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: -12, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.95 }}
              className={`max-w-md rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-bold shadow-xl backdrop-blur-md border ${
                t.tone === 'error'
                  ? 'bg-rose-600/95 border-rose-300/40 text-white'
                  : t.tone === 'warning'
                  ? 'bg-amber-500/95 border-amber-200/50 text-slate-950'
                  : t.tone === 'info'
                  ? 'bg-violet-600/95 border-violet-300/40 text-white'
                  : 'bg-emerald-600/95 border-emerald-300/40 text-white'
              }`}
            >
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppProvider>
        <MainShell />
      </AppProvider>
    </QueryClientProvider>
  );
}
