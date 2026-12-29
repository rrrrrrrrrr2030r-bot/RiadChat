import React, { useEffect, useState } from 'react';
import CoinIcon from './CoinIcon';
import { isTestRoomTitle, publicRoomTitle } from '../utils/publicDisplay';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Diamond,
  Download,
  Flame,
  Gift,
  Heart,
  KeyRound,
  LogOut,
  MessageCircle,
  Mic,
  Phone,
  PlusCircle,
  RefreshCw,
  Send,
  Share2,
  Shield,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  Trash2,
  Trophy,
  Wallet,
  X,
} from 'lucide-react';
import { shallowEqual, shallowListEqual, useAppSelector } from '../context/AppContext';
import { APP_ICON_PATH } from '../data/seedData';
import { formatCompactNumber, formatFullGold } from '../utils/format';
import { ROOM_XP_REWARDS, getLevelProgress } from '../utils/leveling';
import { forceRefreshApp } from '../utils/cacheBuster';
import { InviteFriendsModal } from './InviteFriendsModal';
import { SvipView } from './SvipView';
import { PushNotificationsCard } from './PushNotificationsCard';
import { useFocusTrap } from '../hooks/useFocusTrap';

type ProfileModal =
  | null
  | 'tasks'
  | 'level'
  | 'honor'
  | 'svip'
  | 'aristocrat'
  | 'wizard'
  | 'credentials'
  | 'delete-account'
  | 'game-history'
  | 'favorites'
  | 'items'
  | 'medals';

const ARISTOCRAT_TIERS = [
  { name: 'فارس المنصة', cost: 25_000_000, perks: 'شارة الفارس + لون مميز بالمحادثة' },
  { name: 'دوق الشحن', cost: 100_000_000, perks: 'لقب الدوق وشارة مميزة في ملفك والغرف' },
  { name: 'أمير الخليج', cost: 250_000_000, perks: 'لقب الأمير وشارة ذهبية في ملفك والغرف' },
  { name: 'إمبراطور المنصة', cost: 500_000_000, perks: 'أعلى لقب أرستقراطي وشارة الإمبراطور في ملفك والغرف' },
];

export const ProfileView: React.FC = () => {
  // Slice 39: section selector. Slice 41: users narrows to the
  // honor-list fields plus blocked names (below), so unrelated
  // user changes no longer wake the profile screen.
  // Slice 46: agencyRequests/hosts/tasks narrowed below to my
  // request row, my host-target row (owner banner), and task rows
  // only while the tasks modal is open.
  const {
    lastCheckInDate,
    streakDay,
    currentUser,
    isPrimaryAdmin,
    setActiveTab,
    openWallet,
    claimTaskReward,
    claimDailyStreakBonus,
    joinAristocratTier,
    upgradeSvip,
    freeRewardsEnabled,
    updateAccountCredentials,
    logoutAccount,
    deleteAccount,
    updateUserSettings,
    toggleBlockUser,
    notificationPrefs,
    updateNotificationPrefs,
    showToast,
    followedRoomIds,
    toggleFollowRoom,
    setActiveRoomId,
    setActiveEntry,
  } = useAppSelector(
    (app) => ({
      lastCheckInDate: app.state.lastCheckInDate,
      streakDay: app.state.streakDay,
      currentUser: app.currentUser,
      isPrimaryAdmin: app.isPrimaryAdmin,
      setActiveTab: app.setActiveTab,
      openWallet: app.openWallet,
      claimTaskReward: app.claimTaskReward,
      claimDailyStreakBonus: app.claimDailyStreakBonus,
      joinAristocratTier: app.joinAristocratTier,
      upgradeSvip: app.upgradeSvip,
      freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true,
      updateAccountCredentials: app.updateAccountCredentials,
      logoutAccount: app.logoutAccount,
      deleteAccount: app.deleteAccount,
      updateUserSettings: app.updateUserSettings,
      toggleBlockUser: app.toggleBlockUser,
      notificationPrefs: app.notificationPrefs,
      updateNotificationPrefs: app.updateNotificationPrefs,
      showToast: app.showToast,
      followedRoomIds: app.followedRoomIds,
      toggleFollowRoom: app.toggleFollowRoom,
      setActiveRoomId: app.setActiveRoomId,
      setActiveEntry: app.setActiveEntry,
    }),
    shallowEqual
  );
  const sortedHonorUsers = useAppSelector(
    (app) =>
      [...app.state.users]
        .sort((a, b) => b.gold - a.gold)
        .map((u) => ({ id: u.id, name: u.name, avatar: u.avatar, flag: u.flag, gold: u.gold })),
    shallowListEqual
  );
  const blockedUsers = useAppSelector(
    (app) =>
      (app.currentUser.settings?.blockedUserIds || []).map((id) => ({
        id,
        name: app.state.users.find((u) => u.id === id)?.name,
      })),
    shallowListEqual
  );

  const favoriteRooms = useAppSelector(
    (app) =>
      app.state.rooms
        .filter((room) => app.followedRoomIds.includes(room.id) && !isTestRoomTitle(room.title))
        .map((room) => ({
          id: room.id,
          name: publicRoomTitle(room.title),
          cover: room.coverImage || room.ownerAvatar,
          memberCount: room.listeners || 0,
          followersCount: room.followersCount || 0,
        })),
    shallowListEqual
  );
  const [modal, setModal] = useState<ProfileModal>(null);
  const [celebrationBurst, setCelebrationBurst] = useState(false);
  const [refreshingApp, setRefreshingApp] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [svipOpen, setSvipOpen] = useState(false);
  const [credPhoneInput, setCredPhoneInput] = useState(currentUser.phone || '');
  const [credCurrentPassword, setCredCurrentPassword] = useState('');
  const [credNewPassword, setCredNewPassword] = useState('');
  const [credError, setCredError] = useState<string | null>(null);
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deletePasswordInput, setDeletePasswordInput] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const modalTrapRef = useFocusTrap(Boolean(modal), () => setModal(null));
  const [gameHistory, setGameHistory] = useState<Array<{ id: string; game: string; roundId: number; amount: number; payout: number; settled: boolean }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  useEffect(() => {
    if (modal !== 'game-history') return;
    let cancelled = false;
    setHistoryLoading(true);
    Promise.all(
      (['fruit', 'wheel'] as const).map(async (game) => {
        try {
          const res = await fetch(`/api/coin-games/${game}`, {
            credentials: 'include',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          });
          const data = await res.json().catch(() => null);
          const rows = Array.isArray(data?.view?.myHistory) ? data.view.myHistory : [];
          return rows.map((b: { id: string; roundId: number; amount: number; payout: number; settled: boolean }) => ({
            id: `${game}-${b.id}`,
            game: game === 'fruit' ? 'فواكه الحظ' : 'عجلة المائدة',
            roundId: b.roundId,
            amount: b.amount,
            payout: b.payout,
            settled: b.settled,
          }));
        } catch {
          return [];
        }
      })
    ).then((all) => {
      if (!cancelled) {
        setGameHistory(all.flat().slice(0, 30));
        setHistoryLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [modal]);
  // Slice 46: my host record only for the owner target banner
  // (rendered only when isPrimaryAdmin), with its rendered fields;
  // other hosts' gifts/targets no longer wake the profile.
  const myHostRecord = useAppSelector(
    (app) => {
      if (!app.isPrimaryAdmin) return null;
      const host = app.state.hosts.find((h) => h.userId === app.currentUser.id);
      return host
        ? {
            giftsReceivedGold: host.giftsReceivedGold,
            targetGold: host.targetGold,
            pendingCommissionGold: host.pendingCommissionGold,
            commissionRate: host.commissionRate,
          }
        : null;
    },
    shallowEqual
  );
  // Slice 46: daily-task rows only while the tasks modal is open.
  const taskRows = useAppSelector(
    (app) =>
      modal === 'tasks'
        ? app.state.tasks.map((task) => ({
            id: task.id,
            title: task.title,
            description: task.description,
            rewardGold: task.rewardGold,
            rewardDiamonds: task.rewardDiamonds,
            progress: task.progress,
            target: task.target,
            claimed: task.claimed,
          }))
        : [],
    shallowListEqual
  );

  const isOwner = isPrimaryAdmin;
  const hostTargetPercent = myHostRecord
    ? Math.min(100, Math.round((myHostRecord.giftsReceivedGold / Math.max(1, myHostRecord.targetGold)) * 100))
    : 0;
  const hostTargetReached = Boolean(myHostRecord && myHostRecord.giftsReceivedGold >= myHostRecord.targetGold);

  const handleCopyId = () => {
    navigator.clipboard?.writeText(currentUser.id).catch(() => {});
    showToast(`تم نسخ رقم المعرف ID: ${currentUser.id}`, 'info');
  };

  const handleDownloadBundleConfig = () => {
    const manifest = {
      appName: 'مرح | Marah',
      packageId: 'com.riadchat.app',
      version: '2.4.0',
      versionCode: 24,
      platforms: ['android-aab', 'android-apk', 'ios-appstore', 'pwa'],
      orientation: 'portrait',
      themeColor: '#09071A',
      accentColor: '#7C3AED',
      rtl: true,
      lang: 'ar',
    };
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'riad-chat-store-bundle.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('تم استخراج وتحميل حزمة إعدادات المتجر بنجاح!', 'success');
  };

  const levelProgress = getLevelProgress(currentUser.level, currentUser.xp);

  return (
    <div className="space-y-5">
      {currentUser.isBanned && (
        <div className="rounded-2xl bg-rose-950/60 border border-rose-500/50 px-4 py-3 text-xs sm:text-sm text-rose-200 font-semibold">
          {isOwner
            ? 'حسابك مقيد حالياً — يمكنك تعديل حالة الحساب من لوحة النظام.'
            : 'حسابك مقيد حالياً من الإدارة — يرجى التواصل مع فريق الدعم.'}
        </div>
      )}

      {/* Host Daily Target Celebration Banner */}
      {isOwner && myHostRecord && (
        <motion.section
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className={`relative overflow-hidden rounded-3xl border p-4 sm:p-5 text-white shadow-xl ${
            hostTargetReached
              ? 'bg-gradient-to-l from-[#4A2500] via-[#2B125A] to-[#0E2460] border-amber-300/75 shadow-[0_0_28px_rgba(251,191,36,0.3)]'
              : 'bg-gradient-to-l from-[#22124D] to-[#111948] border-violet-400/40'
          }`}
        >
          {hostTargetReached && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-amber-200/35 to-transparent animate-milestone-shine"
            />
          )}
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <motion.span
                animate={
                  hostTargetReached || celebrationBurst
                    ? { scale: [1, 1.15, 1], rotate: [0, -8, 8, 0] }
                    : {}
                }
                transition={{ duration: 1.1, repeat: hostTargetReached ? Infinity : 0, repeatDelay: 2.2 }}
                className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-300 via-yellow-400 to-orange-500 text-amber-950 flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(251,191,36,0.65)]"
              >
                <Trophy className="w-6 h-6" />
              </motion.span>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm sm:text-base font-display font-extrabold">
                    {hostTargetReached
                      ? '🎉 إنجاز اليوم: تم تحقيق هدف الهدايا اليومي 100%!'
                      : `تقدم هدف الهدايا اليومي (${hostTargetPercent}%)`}
                  </h2>
                  {hostTargetReached && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-300 text-amber-950 text-[10px] font-black">
                      هدف مكتمل ✓
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-200 font-mono-num">
                  المحقق: {formatCompactNumber(myHostRecord.giftsReceivedGold)} / {formatCompactNumber(myHostRecord.targetGold)} ذهب · العمولة المعلقة: {formatCompactNumber(myHostRecord.pendingCommissionGold)}
                </p>
              </div>
            </div>

            {hostTargetReached && (
              <button
                type="button"
                onClick={() => {
                  setCelebrationBurst(true);
                  showToast('🎊 مبروك وصولك إلى 100% من هدف الهدايا اليومي!', 'success');
                  window.setTimeout(() => setCelebrationBurst(false), 1600);
                }}
                className="px-4 py-2 rounded-full bg-gradient-to-l from-amber-400 to-yellow-300 hover:brightness-110 text-amber-950 text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0 shadow"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>احتفال الإنجاز</span>
              </button>
            )}
          </div>

          <div className="relative z-10 mt-3 h-2.5 rounded-full bg-black/40 border border-white/15 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                hostTargetReached
                  ? 'bg-gradient-to-l from-amber-300 via-yellow-400 to-fuchsia-400'
                  : 'bg-gradient-to-l from-violet-500 to-amber-400'
              }`}
              style={{ width: `${Math.max(5, hostTargetPercent)}%` }}
            />
          </div>

          <AnimatePresence>
            {celebrationBurst && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="relative z-10 mt-2.5 rounded-xl bg-amber-300/20 border border-amber-300/50 px-3 py-1.5 text-center text-xs font-bold text-amber-200"
              >
                ✨ تهانينا! تم تأكيد مكافأة التميز اليومية بنسبة {myHostRecord.commissionRate}% من هدف الهدايا ✨
              </motion.div>
            )}
          </AnimatePresence>
        </motion.section>
      )}

      {/* Profile Hero Card (Screenshot 8) */}
      <section className="rounded-3xl bg-gradient-to-br from-[#2E1A5B] via-[#1B1344] to-[#0F1B44] border border-violet-500/40 p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative shrink-0">
              <div className="relative w-20 h-20 rounded-2xl p-[2.5px] overflow-hidden shadow-[0_0_20px_rgba(168,85,247,0.5)]">
                <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
                <img loading="lazy" decoding="async"
                  src={currentUser.avatar}
                  alt={currentUser.name}
                  referrerPolicy="no-referrer"
                  className="relative z-10 w-full h-full rounded-[14px] object-cover"
                />
              </div>
              <span className="z-20 absolute -bottom-2 inset-x-2 rounded-lg bg-gradient-to-l from-violet-600 to-purple-500 border border-white/70 text-white text-[11px] font-mono-num font-extrabold text-center py-0.5 shadow-md">
                Lv.{currentUser.level}
              </span>
            </div>

            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-display font-extrabold text-white">
                  {currentUser.name} 👑
                </h1>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white text-xs font-mono-num font-bold cursor-pointer hover:from-violet-500 hover:to-fuchsia-500"
                >
                  <span>ID: {currentUser.id}</span>
                  <Copy className="w-3 h-3" />
                </button>
              </div>

              {/* Badges Row */}
              <div className="flex items-center gap-2 flex-wrap text-xs font-mono-num font-bold">
                <span className="px-2.5 py-1 rounded-lg bg-indigo-500/25 text-indigo-200 flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-indigo-300" />
                  {currentUser.level}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-purple-500/25 text-purple-200 flex items-center gap-1">
                  <Heart className="w-3.5 h-3.5 text-purple-300" />
                  {(currentUser.charisma ?? 0).toLocaleString('en-US')}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-violet-500/25 text-amber-200 flex items-center gap-1">
                  <Diamond className="w-3.5 h-3.5 text-amber-300" />
                  {formatCompactNumber(currentUser.giftedGold ?? 0)}
                </span>
                <span className="px-3 py-1 rounded-lg bg-gradient-to-l from-violet-500 to-fuchsia-600 text-white flex items-center gap-1 font-display">
                  <Crown className="w-3.5 h-3.5" />
                  {currentUser.title}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Purple & Blue Gradient Level Progress Bar */}
        <div
          onClick={() => setModal('level')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setModal('level');
            }
          }}
          className="rounded-2xl bg-[#110C2E]/85 hover:bg-[#151039] border border-violet-500/35 p-3.5 sm:p-4 space-y-2.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-lg bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white text-xs font-mono-num font-extrabold">
                Lv.{levelProgress.level}
              </span>
              <span className="text-xs sm:text-sm font-display font-bold text-white">
                تقدم المستوى (XP)
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs font-mono-num">
              <span className="text-amber-300 font-bold">
                {formatFullGold(levelProgress.xp)} / {formatFullGold(levelProgress.requiredXp)} XP
              </span>
              <span className="px-2 py-0.5 rounded-md bg-violet-500/25 border border-violet-400/35 text-violet-200 font-extrabold">
                {levelProgress.percent}%
              </span>
            </div>
          </div>

          <div
            className="h-3.5 w-full rounded-full bg-[#09071A] border border-violet-500/35 p-0.5 overflow-hidden"
            role="progressbar"
            aria-valuenow={levelProgress.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="شريط تقدم المستوى"
          >
            <div
              className="h-full rounded-full bg-gradient-to-l from-violet-500 via-indigo-500 to-fuchsia-500 shadow-[0_0_12px_rgba(99,102,241,0.55)] transition-all duration-500"
              style={{ width: `${Math.max(4, levelProgress.percent)}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span className="flex items-center gap-1 text-violet-200">
              <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>يزداد بالتفاعل في الغرف (الدردشة، المايك، الهدايا)</span>
            </span>
            <span className="font-mono-num text-amber-300 font-semibold shrink-0">
              متبقي {formatFullGold(levelProgress.remainingXp)} XP ← Lv.{levelProgress.level + 1}
            </span>
          </div>
        </div>

        {/* Followers / Visitors Stats */}
        <div className="grid grid-cols-3 gap-3 pt-4 border-t border-white/10 text-center">
          <div>
            <div className="text-lg sm:text-xl font-mono-num font-extrabold text-white">
              {currentUser.following}
            </div>
            <div className="text-xs text-slate-300">المتابعة</div>
          </div>
          <div>
            <div className="text-lg sm:text-xl font-mono-num font-extrabold text-white">
              {formatCompactNumber(currentUser.followers)}
            </div>
            <div className="text-xs text-slate-300">المتابعين</div>
          </div>
          <div>
            <div className="text-lg sm:text-xl font-mono-num font-extrabold text-amber-300">
              {formatCompactNumber(currentUser.visitors)}
            </div>
            <div className="text-xs text-slate-300">الزوار</div>
          </div>
        </div>

        {/* 4 Quick Action Tiles */}
        <div className="grid grid-cols-4 gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => setModal('tasks')}
            className="rounded-2xl bg-[#1D1548] hover:bg-[#281E61] border border-violet-500/25 p-3 flex flex-col items-center gap-2 transition-colors cursor-pointer"
          >
            <span className="w-10 h-10 rounded-xl p-[1.5px] bg-gradient-to-tr from-violet-500 via-white to-purple-500 shadow-[0_0_12px_rgba(168,85,247,0.35)] flex items-center justify-center">
              <span className="w-full h-full rounded-[10px] bg-[#221854] text-white flex items-center justify-center">
                <Check className="w-5 h-5 stroke-[3]" />
              </span>
            </span>
            <span className="text-xs font-semibold text-white">مهمة</span>
          </button>

          <button
            type="button"
            onClick={() => setModal('level')}
            className="rounded-2xl bg-[#1D1548] hover:bg-[#281E61] border border-violet-500/25 p-3 flex flex-col items-center gap-2 transition-colors cursor-pointer"
          >
            <span className="w-10 h-10 rounded-xl p-[1.5px] bg-gradient-to-tr from-violet-500 via-white to-purple-500 shadow-[0_0_12px_rgba(168,85,247,0.35)] flex items-center justify-center">
              <span className="w-full h-full rounded-[10px] bg-[#221854] text-violet-100 font-mono-num font-extrabold text-xs flex items-center justify-center">
                LV
              </span>
            </span>
            <span className="text-xs font-semibold text-white">مستوى</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('store')}
            className="rounded-2xl bg-[#1D1548] hover:bg-[#281E61] border border-violet-500/25 p-3 flex flex-col items-center gap-2 transition-colors cursor-pointer"
          >
            <span className="w-10 h-10 rounded-xl p-[1.5px] bg-gradient-to-tr from-violet-500 via-white to-purple-500 shadow-[0_0_12px_rgba(168,85,247,0.35)] flex items-center justify-center">
              <span className="w-full h-full rounded-[10px] bg-[#221854] text-white flex items-center justify-center">
                <ShoppingBag className="w-5 h-5" />
              </span>
            </span>
            <span className="text-xs font-semibold text-white">المتجر</span>
          </button>

          <button
            type="button"
            onClick={() => setModal('honor')}
            className="rounded-2xl bg-[#1D1548] hover:bg-[#281E61] border border-violet-500/25 p-3 flex flex-col items-center gap-2 transition-colors cursor-pointer"
          >
            <span className="w-10 h-10 rounded-xl p-[1.5px] bg-gradient-to-tr from-violet-500 via-white to-purple-500 shadow-[0_0_12px_rgba(168,85,247,0.35)] flex items-center justify-center">
              <span className="w-full h-full rounded-[10px] bg-[#221854] text-violet-100 flex items-center justify-center">
                <Star className="w-5 h-5 fill-violet-300" />
              </span>
            </span>
            <span className="text-xs font-semibold text-white">جدار الشرف</span>
          </button>
        </div>
      </section>


      {/* Complete "Me" hub: every tile opens a real function. */}
      <section className="rounded-3xl bg-[#161038] border border-amber-400/30 p-4 space-y-3">
        <h2 className="text-sm font-display font-extrabold text-white">حسابي</h2>
        <div className="grid grid-cols-3 gap-2.5">
          {[
            { icon: '👛', label: 'المحفظة', action: () => openWallet('gold') },
            { icon: '👑', label: 'نادي VIP', action: () => setSvipOpen(true) },
            { icon: '✉️', label: 'الدعوات', action: () => setInviteModalOpen(true) },
            { icon: '🎮', label: 'سجل الألعاب', action: () => setModal('game-history') },
            { icon: '⭐', label: `المفضلة (${followedRoomIds.length})`, action: () => setModal('favorites') },
            { icon: '✅', label: 'المهام', action: () => setModal('tasks') },
            { icon: '🛍️', label: 'المتجر', action: () => setActiveTab('store') },
            { icon: '✨', label: `العناصر (${currentUser.ownedEntries.length})`, action: () => setModal('items') },
            { icon: '🏅', label: 'الميداليات', action: () => setModal('medals') },
          ].map((tile) => (
            <button
              key={tile.label}
              type="button"
              onClick={tile.action}
              className="rounded-2xl bg-[#1D1548] hover:bg-[#281E61] border border-violet-500/25 p-3 flex flex-col items-center gap-1.5 cursor-pointer min-h-[76px]"
            >
              <span className="text-2xl" aria-hidden="true">{tile.icon}</span>
              <span className="text-xs font-bold text-white text-center">{tile.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Slice 58: daily free-reward card only when owner enables free rewards (paid-recharge economy hides it). */}
      {freeRewardsEnabled && (
      <section className="rounded-3xl bg-[#1B1344] border border-violet-400/25 p-4 sm:p-5 shadow-[0_10px_30px_rgba(20,8,60,0.35)] space-y-3 text-white">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-display font-extrabold text-white flex items-center gap-2">
              <Gift className="w-5 h-5 text-amber-500" />
              <span>مكافآت الحضور اليومي الأسطورية (7 أيام)</span>
            </h2>
            <p className="text-xs text-violet-200/80 mt-0.5">
              سجّل حضورك يومياً واحصل على ذهب + ماس + نقاط خبرة لرفع مستواك!
            </p>
          </div>
          <button
            type="button"
            onClick={claimDailyStreakBonus}
            className="px-4 py-2 rounded-full bg-[#A21CAF] hover:bg-[#86198F] text-white text-xs font-extrabold cursor-pointer shadow-sm shrink-0"
          >
            {lastCheckInDate === new Date().toISOString().slice(0, 10)
              ? 'تم الاستلام اليوم ✓'
              : `استلم يوم ${streakDay >= 7 ? 1 : streakDay + 1}`}
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {[
            { day: 1, reward: '500K' },
            { day: 2, reward: '1M' },
            { day: 3, reward: '2M' },
            { day: 4, reward: '4M' },
            { day: 5, reward: '7.5M' },
            { day: 6, reward: '12M' },
            { day: 7, reward: '25M 👑' },
          ].map((item) => {
            const claimed = item.day <= streakDay;
            const isNext = item.day === (streakDay >= 7 ? 1 : streakDay + 1);
            return (
              <div
                key={item.day}
                className={`rounded-2xl p-2 text-center border transition-all ${
                  claimed
                    ? 'bg-amber-400/20 border-amber-300 text-amber-100'
                    : isNext
                    ? 'bg-amber-400/15 border-amber-300 ring-2 ring-amber-300/50 text-amber-100'
                    : 'bg-white/[0.05] border-violet-300/20 text-violet-200/70'
                }`}
              >
                <div className="text-[10px] font-bold">يوم {item.day}</div>
                <div className="font-mono-num font-black text-[11px] sm:text-xs mt-1">
                  {claimed ? '✓' : item.reward}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* SVIP & Aristocrat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-gradient-to-br from-[#2D1659] to-[#161038] border border-violet-400/50 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-lg font-display font-extrabold text-white">SVIP</div>
              <div className="text-xs text-slate-300 mt-1">
                رتبتك الحالية: <span className="text-violet-300 font-bold">{currentUser.svip} SVIP</span>
              </div>
            </div>
            <Shield className="w-8 h-8 text-violet-400 shrink-0" />
          </div>
          <button
            type="button"
            onClick={() => setSvipOpen(true)}
            className="self-start px-4 py-2 rounded-xl bg-gradient-to-l from-violet-600 to-purple-500 hover:from-violet-500 hover:to-purple-400 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <span>تحقق منه الآن</span>
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-[#132559] to-[#131038] border border-violet-400/50 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-lg font-display font-extrabold text-white">الارستقراط</div>
              <div className="text-xs text-slate-300 mt-1">
                {currentUser.aristocratTier
                  ? `رتبتك: ${currentUser.aristocratTier}`
                  : 'نخبة أمراء المنصة VIP'}
              </div>
            </div>
            <Crown className="w-8 h-8 text-amber-400 shrink-0" />
          </div>
          <button
            type="button"
            onClick={() => setModal('aristocrat')}
            className="self-start px-4 py-2 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <span>انضم الآن</span>
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Wallet & Agency & System Quick Access Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <section className="rounded-2xl bg-[#161038] border border-violet-500/30 p-4 sm:p-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl p-[1.5px] bg-gradient-to-tr from-violet-500 via-white to-purple-500 shadow-[0_0_12px_rgba(168,85,247,0.3)] shrink-0">
              <div className="w-full h-full rounded-[10px] bg-[#221854] text-white flex items-center justify-center">
                <Wallet className="w-5 h-5" />
              </div>
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-display font-bold text-white">
                المحفظة (الماسي وذهبيات)
              </h2>
              <p className="text-xs text-amber-300 font-mono-num font-bold mt-0.5">
                {formatFullGold(currentUser.gold)} ذهبية · {currentUser.diamonds} ماسة
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => openWallet('diamonds')}
              className="h-10 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500 text-amber-200 hover:text-white border border-amber-400/45 font-bold text-xs cursor-pointer"
            >
              الماسي
            </button>
            <button
              type="button"
              onClick={() => openWallet('gold')}
              className="h-10 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500 text-amber-200 hover:text-white border border-amber-400/45 font-bold text-xs cursor-pointer"
            >
              ذهبيات
            </button>
          </div>
        </section>

        {isOwner ? (
          <section className="rounded-2xl bg-[#161038] border border-violet-500/30 p-4 sm:p-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl p-[1.5px] bg-gradient-to-tr from-violet-500 via-white to-purple-500 shadow-[0_0_12px_rgba(168,85,247,0.3)] shrink-0">
                <div className="w-full h-full rounded-[10px] bg-[#221854] text-white flex items-center justify-center">
                  <CoinIcon size={20} />
                </div>
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-display font-bold text-white">
                  تحويل الأموال والإدارة
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  منافذ الشحن المعتمدة وإعدادات النظام
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setActiveTab('agency-dashboard')}
                  className="h-10 px-3 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-bold text-xs cursor-pointer shadow-[0_0_12px_rgba(99,102,241,0.4)] whitespace-nowrap"
                >
                  لوحة الوكالة
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('agencies')}
                className="h-10 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500 text-amber-200 hover:text-white border border-amber-400/45 font-bold text-xs cursor-pointer"
              >
                تحويل
              </button>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setActiveTab('system')}
                  aria-label="مركز النظام والإدارة"
                  className="h-10 px-3 rounded-xl bg-violet-500/20 hover:bg-violet-500 text-violet-200 hover:text-white border border-violet-400/45 font-bold text-xs flex items-center gap-1 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>النظام</span>
                </button>
              )}
            </div>
          </section>
        ) : (
          <section className="rounded-2xl bg-[#161038] border border-violet-500/30 p-4 sm:p-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl p-[1.5px] bg-gradient-to-tr from-amber-400 via-white to-violet-500 shadow-[0_0_12px_rgba(245,179,1,0.28)] shrink-0">
                <div className="w-full h-full rounded-[10px] bg-[#221854] text-amber-300 flex items-center justify-center">
                  <Send className="w-5 h-5" />
                </div>
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-display font-bold text-white truncate">
                  غرف الترفيه والفعاليات
                </h2>
                <p className="text-xs text-slate-300 mt-0.5 truncate">
                  ألعاب جماعية وهدايا وفعاليات يومية مع الأصدقاء
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('rooms')}
              className="h-10 px-3.5 rounded-xl font-bold text-xs cursor-pointer whitespace-nowrap shrink-0 border bg-amber-400/15 hover:bg-amber-400 text-amber-200 hover:text-[#3B1470] border-amber-300/45"
            >
              ادخل الغرف
            </button>
          </section>
        )}
      </div>

      {/* Slice 58: store-bundle wizard is owner/developer clutter; ordinary users never see it. */}
      {isOwner && (
      <section className="rounded-3xl bg-[#191242] border-2 border-violet-400/60 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5 shadow-xl shadow-violet-950/50">
        <div className="flex items-start sm:items-center gap-4">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl p-[2px] bg-gradient-to-tr from-violet-500 via-white to-purple-500 shadow-[0_0_18px_rgba(168,85,247,0.4)] shrink-0">
            <img loading="lazy" decoding="async"
              src={APP_ICON_PATH}
              alt="أيقونة مرح"
              referrerPolicy="no-referrer"
              className="w-full h-full rounded-[14px] object-cover"
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-display font-extrabold text-white">
                تثبيت تطبيق «مرح» أو استخراج حزمة المتجر
              </h2>
              <span className="px-2.5 py-0.5 rounded-full bg-gradient-to-l from-violet-500 to-fuchsia-600 text-white text-[11px] font-extrabold">
                جاهز للنشر 100%
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              ثبّت التطبيق مباشرة على هاتفك أو استخرج ملف Google Play (AAB/APK) و App Store!
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setModal('wizard')}
          className="h-12 px-6 rounded-full bg-gradient-to-l from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-lg shadow-violet-600/30"
        >
          <span>فتح المعالج</span>
          <ArrowLeft className="w-4 h-4" />
        </button>
      </section>
      )}

      {/* Entertainment menu (Me page) */}
      <section className="rounded-3xl bg-[#161038] border border-violet-500/30 p-2 divide-y divide-white/5">
        {[
          { icon: '🎁', label: 'دعوة أصدقاء للغرفة', desc: `كودك ${currentUser.referralCode || ''} · دعوت ${currentUser.referralCount || 0}`, action: () => setInviteModalOpen(true) },
          { icon: '🏆', label: 'مهام وفعاليات', desc: 'فعاليات ترفيهية ومهام مستوى', action: () => setModal('tasks') },
          { icon: '👨‍👩‍👧', label: 'قبائل', desc: 'عائلتك ومهامها وترتيبها بالأسفل', action: () => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }) },
          { icon: '🎮', label: 'مستوى لعبة', desc: `مستواك Lv.${currentUser.level} · ترتيب اللاعبين الأسبوعي في صالة الألعاب`, action: () => setActiveTab('games') },
          { icon: '💞', label: 'علاقة', desc: `المتابعة ${currentUser.following} · المتابِعون ${currentUser.followers}`, action: () => setActiveTab('square') },
          { icon: '🏠', label: 'غرفة رسمية', desc: 'غرف الترفيه الرسمية والفعاليات', action: () => setActiveTab('rooms') },
          { icon: '✨', label: 'جوانب', desc: 'إطارات ودخوليات وشارات حسابك', action: () => setActiveTab('store') },
          { icon: '⚙️', label: 'إعدادات', desc: 'الحساب والإشعارات والحظر وكلمة المرور', action: () => window.scrollTo({ top: document.body.scrollHeight * 0.7, behavior: 'smooth' }) },
        ].map((row) => (
          <button
            key={row.label}
            type="button"
            onClick={row.action}
            className="w-full flex items-center gap-3 px-3 py-3 hover:bg-white/5 rounded-2xl text-right cursor-pointer transition-colors"
          >
            <span className="text-xl w-8 text-center shrink-0">{row.icon}</span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-bold text-white">{row.label}</span>
              <span className="block text-[11px] text-slate-400 truncate">{row.desc}</span>
            </span>
            <ArrowLeft className="w-4 h-4 text-slate-500 shrink-0" />
          </button>
        ))}
      </section>

      {/* App Settings: Real Invite Link, Cache-Busting Force Update & Sign Out */}
      <section className="rounded-3xl bg-[#161038] border border-violet-500/30 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-display font-extrabold text-white">
              إعدادات التطبيق والحساب
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5">
              دعوة الأصدقاء · مسح التخزين المؤقت وجلب أحدث نسخة · إدارة الجلسة
            </p>
          </div>
          <span className="text-[11px] font-mono-num text-indigo-200/80">
            كودك: {currentUser.referralCode || `RIAD-${currentUser.id}`}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setCredPhoneInput(currentUser.phone || '');
              setCredCurrentPassword('');
              setCredNewPassword('');
              setCredError(null);
              setModal('credentials');
            }}
            className="min-h-[46px] px-4 rounded-2xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-amber-100 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            <span>الهاتف وكلمة المرور</span>
          </button>

          <button
            type="button"
            onClick={() => setInviteModalOpen(true)}
            className="min-h-[46px] px-4 rounded-2xl bg-gradient-to-l from-violet-600/85 to-blue-600/85 hover:brightness-110 text-white font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            <Share2 className="w-4 h-4 shrink-0" />
            <span>{freeRewardsEnabled ? 'دعوة الأصدقاء (+1M)' : 'دعوة الأصدقاء'}</span>
          </button>

          <button
            type="button"
            disabled={refreshingApp}
            onClick={() => {
              setRefreshingApp(true);
              showToast('جارٍ مسح الكاش القديم وتحديث التطبيق بأحدث نسخة...', 'info');
              void forceRefreshApp();
            }}
            className="min-h-[46px] px-4 rounded-2xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-amber-100 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${refreshingApp ? 'animate-spin' : ''}`} />
            <span>{refreshingApp ? 'جارٍ التحديث...' : 'تحديث التطبيق'}</span>
          </button>

          <button
            type="button"
            onClick={() => void logoutAccount()}
            className="min-h-[46px] px-4 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-200 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>تسجيل الخروج</span>
          </button>

          {isOwner ? (
            <div
              className="min-h-[46px] px-4 rounded-2xl bg-slate-500/10 border border-slate-400/30 text-slate-300 font-display font-bold text-[11px] sm:text-xs flex items-center justify-center gap-2 text-center"
              title="حساب المالك محمي من الحذف الذاتي"
            >
              <Shield className="w-4 h-4 shrink-0" />
              <span>حساب المالك محمي من الحذف</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDeleteConfirmInput('');
                setDeletePasswordInput('');
                setDeleteError(null);
                setModal('delete-account');
              }}
              className="min-h-[46px] px-4 rounded-2xl bg-rose-600/25 hover:bg-rose-600/40 border border-rose-400/60 text-rose-100 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>حذف الحساب</span>
            </button>
          )}
        </div>

        {/* Account settings toggles + block list (server-persisted, slice 5) */}
        <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5 space-y-3">
          {[
            {
              label: 'الإشعارات',
              desc: 'إشعارات البث والغرف المتابَعة',
              value: currentUser.settings?.notificationsEnabled !== false,
              onToggle: (v: boolean) => void updateUserSettings({ notificationsEnabled: v }),
            },
            {
              label: 'إخفاء الهدايا',
              desc: 'إخفاء شريط الهدايا وحركاتها في الغرف',
              value: Boolean(currentUser.settings?.hideGifts),
              onToggle: (v: boolean) => void updateUserSettings({ hideGifts: v }),
            },
            {
              label: 'صوت الإشعارات',
              desc: 'تشغيل صوت عند وصول إشعار',
              value: notificationPrefs.soundEnabled,
              onToggle: (v: boolean) => void updateNotificationPrefs({ soundEnabled: v }),
            },
          ].map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs sm:text-sm font-bold text-white">{row.label}</div>
                <div className="text-[11px] text-slate-400">{row.desc}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={row.value}
                aria-label={row.label}
                onClick={() => row.onToggle(!row.value)}
                className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${row.value ? 'bg-teal-500' : 'bg-slate-600'}`}
              >
                <span className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${row.value ? 'right-1' : 'right-6'}`} />
              </button>
            </div>
          ))}
          <div className="border-t border-white/10 pt-3">
            <PushNotificationsCard />
          </div>
          <div className="border-t border-white/10 pt-3">
            <div className="text-xs sm:text-sm font-bold text-white mb-2">
              قائمة الحظر ({currentUser.settings?.blockedUserIds?.length || 0})
            </div>
            {(currentUser.settings?.blockedUserIds || []).length === 0 ? (
              <p className="text-[11px] text-slate-400">لا يوجد مستخدمون محظورون. يمكنك حظر أي مستخدم من بطاقة ملفه الشخصي.</p>
            ) : (
              <div className="space-y-2">
                {(currentUser.settings?.blockedUserIds || []).map((id) => {
                  const blocked = blockedUsers.find((u) => u.id === id);
                  return (
                    <div key={id} className="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-3 py-2">
                      <span className="text-xs font-bold text-slate-200 truncate">
                        {blocked?.name || 'مستخدم'} <span className="text-slate-400 font-mono-num">ID:{id}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void toggleBlockUser(id)}
                        className="px-3 py-1.5 rounded-full bg-teal-500/20 border border-teal-400/40 text-teal-100 text-[11px] font-bold cursor-pointer shrink-0"
                      >
                        إلغاء الحظر
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      <SvipView open={svipOpen} onClose={() => setSvipOpen(false)} />
      <InviteFriendsModal
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
      />

      {/* Modals */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#060414]/85 backdrop-blur-sm p-4">
          <div ref={modalTrapRef} role="dialog" aria-modal="true" aria-label="نافذة حسابي" className="w-full max-w-lg rounded-3xl bg-[#161038] border border-violet-500/40 p-5 sm:p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-violet-500/25 pb-3">
              <h3 className="text-base sm:text-lg font-display font-bold text-white">
                {modal === 'tasks' && 'المهام اليومية والمكافآت'}
                {modal === 'level' && `تقدم المستوى — Lv.${currentUser.level}`}
                {modal === 'honor' && 'جدار الشرف — قائمة الأغنياء'}
                {modal === 'svip' && 'امتيازات SVIP الملكية'}
                {modal === 'aristocrat' && 'الرتب الارستقراطية VIP'}
                {modal === 'wizard' && 'معالج تثبيت التطبيق واستخراج حزمة المتجر'}
                {modal === 'credentials' && 'تحديث رقم الهاتف وكلمة المرور'}
                {modal === 'delete-account' && 'حذف الحساب والبيانات نهائيًا'}
                {modal === 'game-history' && 'سجل الألعاب — فواكه وعجلة'}
                {modal === 'favorites' && 'المفضلة — غرفي المتابَعة'}
                {modal === 'items' && 'عناصري — دخولياتي المملوكة'}
                {modal === 'medals' && 'ميدالياتي'}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="w-11 h-11 rounded-full bg-[#241A57] hover:bg-[#2F2270] flex items-center justify-center text-slate-200 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>


            {modal === 'game-history' && (
              <div className="space-y-2">
                {historyLoading && <p className="text-xs text-slate-300 text-center py-4">جارٍ جلب سجلك الحقيقي…</p>}
                {!historyLoading && gameHistory.length === 0 && (
                  <div className="text-center space-y-3 py-3">
                    <p className="text-xs text-slate-300">لا رهانات بعد. العب فواكه الحظ أو عجلة المائدة وسيظهر سجلك هنا.</p>
                    <button type="button" onClick={() => { setModal(null); setActiveTab('games'); }} className="px-4 py-2 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white text-xs font-bold cursor-pointer">اذهب للألعاب</button>
                  </div>
                )}
                {gameHistory.map((b) => (
                  <div key={b.id} className="rounded-xl bg-[#0F0B28] border border-violet-500/30 p-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-white">{b.game}</div>
                      <div className="text-[11px] text-slate-400">جولة {b.roundId} · رهان {formatCompactNumber(b.amount)}</div>
                    </div>
                    <b className={b.payout > 0 ? 'text-amber-300 text-sm' : 'text-rose-300 text-sm'}>
                      {b.settled ? (b.payout > 0 ? `+${formatCompactNumber(b.payout)}` : 'خسارة') : 'قيد اللعب'}
                    </b>
                  </div>
                ))}
              </div>
            )}

            {modal === 'favorites' && (
              <div className="space-y-2">
                {favoriteRooms.length === 0 && (
                  <div className="text-center space-y-3 py-3">
                    <p className="text-xs text-slate-300">لا غرف مفضلة بعد. تابع أي غرفة من قائمة الغرف وستظهر هنا للدخول السريع.</p>
                    <button type="button" onClick={() => { setModal(null); setActiveTab('rooms'); }} className="px-4 py-2 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white text-xs font-bold cursor-pointer">تصفح الغرف</button>
                  </div>
                )}
                {favoriteRooms.map((room) => (
                  <div key={room.id} className="rounded-xl bg-[#0F0B28] border border-violet-500/30 p-3 flex items-center gap-3">
                    <img loading="lazy" decoding="async" src={room.cover} alt="" referrerPolicy="no-referrer" className="w-11 h-11 rounded-xl object-cover shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-white break-words">{room.name}</div>
                      <div className="text-[11px] text-slate-400">{room.memberCount} داخل الغرفة · {room.followersCount} متابِع</div>
                    </div>
                    <button type="button" onClick={() => { setModal(null); setActiveRoomId(room.id); }} className="px-3 py-2 rounded-xl bg-amber-500/20 border border-amber-400/45 text-amber-100 text-xs font-bold cursor-pointer shrink-0">ادخل</button>
                    <button type="button" onClick={() => void toggleFollowRoom(room.id)} className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-200 text-xs font-bold cursor-pointer shrink-0">إزالة</button>
                  </div>
                ))}
              </div>
            )}

            {modal === 'items' && (
              <div className="space-y-2">
                <p className="text-[11px] text-slate-400">الدخولية النشطة: <b className="text-amber-300">{currentUser.activeEntry || 'القياسية'}</b></p>
                {currentUser.ownedEntries.length === 0 && (
                  <div className="text-center space-y-3 py-3">
                    <p className="text-xs text-slate-300">لا عناصر بعد. باقات الشحن الفاخرة في المتجر تفتح سيارات ويخوت دخول تظهر هنا لتجهيزها.</p>
                    <button type="button" onClick={() => { setModal(null); setActiveTab('store'); }} className="px-4 py-2 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white text-xs font-bold cursor-pointer">اذهب للمتجر</button>
                  </div>
                )}
                {currentUser.ownedEntries.map((entry) => {
                  const equipped = currentUser.activeEntry === entry;
                  return (
                    <div key={entry} className="rounded-xl bg-[#0F0B28] border border-violet-500/30 p-3 flex items-center justify-between gap-3">
                      <div className="text-sm font-bold text-white">🚗 {entry}</div>
                      <button
                        type="button"
                        disabled={equipped}
                        onClick={() => setActiveEntry(entry)}
                        className={`px-3 py-2 rounded-xl text-xs font-bold shrink-0 ${equipped ? 'bg-amber-500/20 border border-amber-400/50 text-amber-200 cursor-default' : 'bg-amber-500/20 border border-amber-400/45 text-amber-100 cursor-pointer'}`}
                      >
                        {equipped ? 'مجهّزة ✓' : 'جهّزها'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {modal === 'medals' && (
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { icon: '🌱', name: 'بداية المشوار', done: currentUser.level >= 2, progress: `مستواك ${currentUser.level} / 2` },
                  { icon: '🔥', name: 'نجم الغرف', done: currentUser.level >= 10, progress: `مستواك ${currentUser.level} / 10` },
                  { icon: '👑', name: 'عضو VIP', done: currentUser.svip >= 1, progress: `SVIP ${currentUser.svip} / 1` },
                  { icon: '💎', name: 'نخبة VIP', done: currentUser.svip >= 6, progress: `SVIP ${currentUser.svip} / 6` },
                  { icon: '✉️', name: 'سفير مرح', done: (currentUser.referralCount || 0) >= 1, progress: `دعوت ${currentUser.referralCount || 0} / 1` },
                  { icon: '🏆', name: 'قائد الدعوات', done: (currentUser.referralCount || 0) >= 10, progress: `دعوت ${currentUser.referralCount || 0} / 10` },
                  { icon: '⭐', name: 'محبوب', done: currentUser.followers >= 10, progress: `متابِعوك ${currentUser.followers} / 10` },
                  { icon: '🌟', name: 'مشهور', done: currentUser.followers >= 100, progress: `متابِعوك ${currentUser.followers} / 100` },
                ].map((medal) => (
                  <div key={medal.name} className={`rounded-2xl border p-3 text-center space-y-1 ${medal.done ? 'bg-amber-500/15 border-amber-400/50' : 'bg-[#0F0B28] border-violet-500/25 opacity-70'}`}>
                    <div className="text-3xl" aria-hidden="true">{medal.icon}</div>
                    <div className="text-xs font-extrabold text-white">{medal.name}</div>
                    <div className="text-[11px] text-slate-400">{medal.done ? 'محققة ✓' : medal.progress}</div>
                  </div>
                ))}
              </div>
            )}

            {modal === 'tasks' && (
              <div className="space-y-3">
                {taskRows.map((task) => {
                  const ready = freeRewardsEnabled && task.progress >= task.target && !task.claimed;
                  return (
                    <div
                      key={task.id}
                      className="rounded-xl bg-[#0F0B28] border border-violet-500/30 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-bold text-sm text-white">{task.title}</div>
                        <div className="text-xs text-slate-400 mt-0.5">{task.description}</div>
                        {freeRewardsEnabled ? (
                          <div className="text-xs text-amber-300 font-mono-num mt-1">
                            المكافأة: +{formatFullGold(task.rewardGold)} ذهب · +{task.rewardDiamonds} ماسة
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400 mt-1">العملات بالشحن المدفوع — لا مكافآت مجانية حالياً</div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={!ready}
                        onClick={() => claimTaskReward(task.id)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer ${
                          task.claimed
                            ? 'bg-[#1E1647] text-slate-500'
                            : ready
                            ? 'bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white'
                            : 'bg-[#1E1647] text-slate-400'
                        }`}
                      >
                        {task.claimed ? 'تم الاستلام' : !freeRewardsEnabled ? 'شحن مدفوع' : ready ? 'استلام' : 'قيد التنفيذ'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {modal === 'level' && (
              <div className="space-y-4 py-1">
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#0F0B28] border border-violet-500/35 p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-violet-600/30 to-fuchsia-600/30 border border-violet-400/60 flex items-center justify-center text-xl font-mono-num font-extrabold text-amber-300 shrink-0">
                      Lv.{levelProgress.level}
                    </div>
                    <div>
                      <div className="text-sm font-display font-bold text-white">
                        المستوى الحالي: {levelProgress.level}
                      </div>
                      <div className="text-xs text-slate-300 mt-0.5">
                        الهدف القادم:{' '}
                        <span className="text-amber-300 font-mono-num font-bold">
                          Lv.{levelProgress.level + 1}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="text-left font-mono-num">
                    <div className="text-lg font-extrabold text-violet-300">
                      {levelProgress.percent}%
                    </div>
                    <div className="text-[11px] text-slate-400">مكتمل</div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono-num">
                    <span className="text-slate-300">نقاط الخبرة الحالية</span>
                    <span className="text-amber-300 font-bold">
                      {formatFullGold(levelProgress.xp)} / {formatFullGold(levelProgress.requiredXp)} XP
                    </span>
                  </div>
                  <div className="h-4 rounded-full bg-[#0F0B28] border border-violet-500/35 p-0.5 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-l from-violet-500 via-indigo-500 to-fuchsia-500 shadow-[0_0_12px_rgba(99,102,241,0.55)] transition-all duration-500"
                      style={{ width: `${Math.max(4, levelProgress.percent)}%` }}
                    />
                  </div>
                  <div className="text-xs text-slate-400 font-mono-num text-center">
                    متبقي {formatFullGold(levelProgress.remainingXp)} XP للترقية إلى المستوى التالي
                  </div>
                </div>

                <div className="rounded-2xl bg-[#0F0B28] border border-violet-500/30 p-3.5 space-y-2.5">
                  <div className="text-xs font-display font-bold text-white">
                    طرق كسب الخبرة (XP) داخل الغرف الصوتية:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-[#181140] border border-violet-500/25 px-3 py-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-200">
                        <MessageCircle className="w-3.5 h-3.5 text-amber-400" />
                        <span>رسالة في الدردشة</span>
                      </span>
                      <span className="font-mono-num font-bold text-violet-300">
                        +{ROOM_XP_REWARDS.chatMessage} XP
                      </span>
                    </div>
                    <div className="rounded-xl bg-[#181140] border border-violet-500/25 px-3 py-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-200">
                        <Mic className="w-3.5 h-3.5 text-violet-400" />
                        <span>الصعود على المايك</span>
                      </span>
                      <span className="font-mono-num font-bold text-amber-300">
                        +{ROOM_XP_REWARDS.micAscend} XP
                      </span>
                    </div>
                    <div className="rounded-xl bg-[#181140] border border-violet-500/25 px-3 py-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-200">
                        <Gift className="w-3.5 h-3.5 text-blue-400" />
                        <span>إرسال/استلام هدية</span>
                      </span>
                      <span className="font-mono-num font-bold text-violet-300">
                        +{ROOM_XP_REWARDS.sendGiftBase}+ XP
                      </span>
                    </div>
                    <div className="rounded-xl bg-[#181140] border border-violet-500/25 px-3 py-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-200">
                        <PlusCircle className="w-3.5 h-3.5 text-indigo-400" />
                        <span>إنشاء غرفة صوتية</span>
                      </span>
                      <span className="font-mono-num font-bold text-amber-300">
                        +{ROOM_XP_REWARDS.createRoom} XP
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setModal(null);
                    setActiveTab('rooms');
                  }}
                  className="w-full h-11 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-extrabold text-xs sm:text-sm cursor-pointer"
                >
                  اذهب للغرف الصوتية لزيادة مستواك الآن
                </button>
              </div>
            )}

            {modal === 'honor' && (
              <div className="space-y-2.5">
                {sortedHonorUsers.map((u, idx) => (
                  <div
                    key={u.id}
                    className="rounded-xl bg-[#0F0B28] border border-violet-500/30 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-7 h-7 rounded-full bg-violet-500/25 text-amber-300 font-mono-num font-bold text-xs flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <img loading="lazy" decoding="async"
                        src={u.avatar}
                        alt={u.name}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-full object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-xs sm:text-sm text-white truncate">
                          {u.name} {u.flag}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono-num">ID:{u.id}</div>
                      </div>
                    </div>
                    <div className="text-xs font-mono-num font-bold text-amber-300 shrink-0">
                      {formatCompactNumber(u.gold)} ذهب
                    </div>
                  </div>
                ))}
              </div>
            )}

            {modal === 'svip' && (
              <div className="space-y-4">
                <div className="rounded-2xl bg-[#0F0B28] border border-violet-400/40 p-4 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-white">رتبتك الحالية: SVIP {currentUser.svip}</div>
                    <div className="text-xs text-slate-400 mt-1">
                      يُكتسب من الشحن الحقيقي المسجل — نقطة لكل دولار
                    </div>
                  </div>
                  <Award className="w-8 h-8 text-violet-400" />
                </div>
                <button
                  type="button"
                  onClick={upgradeSvip}
                  className="w-full h-12 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-extrabold text-sm cursor-pointer"
                >
                  ترقية إلى SVIP {Math.min(7, currentUser.svip + 1)}
                </button>
              </div>
            )}

            {modal === 'aristocrat' && (
              <div className="space-y-3">
                {ARISTOCRAT_TIERS.map((tier) => {
                  const isCurrent = currentUser.aristocratTier === tier.name;
                  return (
                    <div
                      key={tier.name}
                      className="rounded-xl bg-[#0F0B28] border border-violet-500/30 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-bold text-sm text-white">{tier.name}</div>
                        <div className="text-xs text-slate-400 mt-0.5">{tier.perks}</div>
                      </div>
                      <button
                        type="button"
                        disabled={isCurrent}
                        onClick={() => joinAristocratTier(tier.name, tier.cost)}
                        className={`px-3.5 py-2 rounded-xl font-bold text-xs shrink-0 ${
                          isCurrent
                            ? 'bg-[#1D1548] text-amber-300 border border-violet-400/40 cursor-default'
                            : 'bg-gradient-to-l from-violet-600 to-violet-600 text-white cursor-pointer'
                        }`}
                      >
                        {isCurrent ? 'مفعّلة ✓' : `${formatCompactNumber(tier.cost)} ذهب`}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {modal === 'wizard' && (
              <div className="space-y-4">
                <div className="flex items-center gap-3 rounded-2xl bg-[#0F0B28] border border-violet-400/40 p-4">
                  <img loading="lazy" decoding="async"
                    src={APP_ICON_PATH}
                    alt="مرح"
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-xl object-cover shrink-0"
                  />
                  <div>
                    <div className="font-bold text-sm text-white">حزمة مرح — الإصدار الرسمي</div>
                    <div className="text-xs text-amber-400 flex items-center gap-1 mt-0.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>متوافق مع Google Play (AAB/APK) و App Store</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-[#0F0B28] border border-violet-500/30 p-4 space-y-2 text-xs text-slate-300">
                  <div className="font-bold text-white flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-amber-400" />
                    <span>خطوات التثبيت المباشر على الهاتف:</span>
                  </div>
                  <p>1. افتح قائمة المتصفح واختر «الإضافة إلى الشاشة الرئيسية» للتثبيت الفوري.</p>
                  <p>2. لتصدير حزمة المتجر، قم بتحميل ملف إعدادات البناء أدناه واستخدمه مع Capacitor أو TWA.</p>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadBundleConfig}
                  className="w-full h-12 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>استخراج حزمة المتجر (AAB / APK / iOS Config)</span>
                </button>
              </div>
            )}

            {modal === 'credentials' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (savingCredentials) return;
                  setCredError(null);
                  const cleanPhone = credPhoneInput.trim();
                  const cleanNewPass = credNewPassword;
                  if (!cleanPhone && !cleanNewPass) {
                    setCredError('يرجى إدخال رقم الهاتف الجديد أو كلمة المرور الجديدة');
                    return;
                  }
                  if (cleanNewPass && cleanNewPass.length < 8) {
                    setCredError('كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل');
                    return;
                  }
                  setSavingCredentials(true);
                  try {
                    const result = await updateAccountCredentials({
                      ...(cleanPhone ? { phone: cleanPhone } : {}),
                      ...(cleanNewPass ? { newPassword: cleanNewPass } : {}),
                      ...(credCurrentPassword ? { currentPassword: credCurrentPassword } : {}),
                    });
                    if (!result.ok) {
                      setCredError(result.error || 'تعذر حفظ البيانات');
                      return;
                    }
                    setCredCurrentPassword('');
                    setCredNewPassword('');
                    setModal(null);
                  } finally {
                    setSavingCredentials(false);
                  }
                }}
                className="space-y-3.5"
              >
                <p className="text-xs text-slate-300 leading-relaxed">
                  يمكنك تحديث رقم الهاتف المرتبط بحسابك وتعيين كلمة مرور جديدة تُحفظ مشفّرة بالكامل داخل قاعدة البيانات. إذا سجّلت الدخول للتو عبر رمز التحقق (OTP) فلن تحتاج لإدخال كلمة المرور السابقة.
                </p>

                {credError && (
                  <div className="rounded-xl bg-rose-950/60 border border-rose-500/50 px-3 py-2 text-xs text-rose-200 font-semibold">
                    {credError}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <Phone className="w-3.5 h-3.5 text-amber-300" />
                    <span>رقم الهاتف الجديد مع رمز الدولة:</span>
                  </label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={credPhoneInput}
                    onChange={(e) => setCredPhoneInput(e.target.value)}
                    placeholder="+9677xxxxxxxx"
                    className="w-full h-11 px-3 rounded-xl bg-[#0F0B28] border border-violet-500/35 text-sm text-white font-mono-num focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                    <span>كلمة المرور الجديدة (8 أحرف على الأقل):</span>
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    value={credNewPassword}
                    onChange={(e) => setCredNewPassword(e.target.value)}
                    placeholder="أدخل كلمة المرور الجديدة"
                    className="w-full h-11 px-3 rounded-xl bg-[#0F0B28] border border-violet-500/35 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">
                    كلمة المرور الحالية (اختيارية عند الدخول عبر رمز OTP):
                  </label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={credCurrentPassword}
                    onChange={(e) => setCredCurrentPassword(e.target.value)}
                    placeholder="اتركها فارغة إذا سجّلت الدخول برمز OTP"
                    className="w-full h-11 px-3 rounded-xl bg-[#0F0B28] border border-violet-500/35 text-sm text-white focus:outline-none focus:border-violet-400"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingCredentials}
                  className="w-full h-12 rounded-xl bg-gradient-to-l from-amber-600 to-fuchsia-600 hover:brightness-110 disabled:opacity-60 text-white font-extrabold text-sm cursor-pointer"
                >
                  {savingCredentials ? 'جارٍ الحفظ المشفّر...' : 'حفظ الهاتف وكلمة المرور الجديدة'}
                </button>
              </form>
            )}

            {modal === 'delete-account' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (deletingAccount) return;
                  if (deleteConfirmInput.trim() !== 'حذف') {
                    setDeleteError('اكتب كلمة «حذف» في خانة التأكيد للمتابعة');
                    return;
                  }
                  setDeleteError(null);
                  setDeletingAccount(true);
                  try {
                    const result = await deleteAccount({
                      confirmation: deleteConfirmInput.trim(),
                      ...(deletePasswordInput
                        ? { password: deletePasswordInput }
                        : {}),
                    });
                    if (!result.ok) {
                      setDeleteError(result.error || 'تعذر حذف الحساب حالياً');
                      return;
                    }
                    setDeletePasswordInput('');
                    setModal(null);
                  } finally {
                    setDeletingAccount(false);
                  }
                }}
                className="space-y-3.5"
              >
                <div className="rounded-xl bg-rose-950/60 border border-rose-500/50 px-3 py-2.5 text-xs text-rose-100 leading-relaxed space-y-1.5">
                  <p className="font-extrabold">هذا الإجراء نهائي ولا يمكن التراجع عنه.</p>
                  <p>
                    سيُحذف حسابك وملفك الشخصي وبيانات دخولك وجلساتك في كل
                    الأجهزة، ومنشوراتك ورسائلك وغرفك، وستفقد رصيد الذهب
                    والألماس والهدايا والمستويات نهائيًا دون تعويض.
                  </p>
                  <p>
                    تُحتفظ فقط بسجلات مجهّلة الهوية لعمليات الشراء والعملات
                    لأغراض المحاسبة ومنع الاحتيال، وبنسخ احتياطية مشفرة
                    تُحذف خلال 30 يومًا. التفاصيل في{' '}
                    <a
                      href="/delete-account.html"
                      target="_blank"
                      rel="noreferrer"
                      className="underline font-bold text-rose-200"
                    >
                      صفحة حذف الحساب والبيانات
                    </a>{' '}
                    و{' '}
                    <a
                      href="/privacy.html"
                      target="_blank"
                      rel="noreferrer"
                      className="underline font-bold text-rose-200"
                    >
                      سياسة الخصوصية
                    </a>
                    .
                  </p>
                </div>

                {deleteError && (
                  <div className="rounded-xl bg-rose-950/60 border border-rose-500/50 px-3 py-2 text-xs text-rose-200 font-semibold">
                    {deleteError}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-200">
                    للتأكيد اكتب كلمة «حذف»:
                  </label>
                  <input
                    type="text"
                    autoComplete="off"
                    value={deleteConfirmInput}
                    onChange={(e) => setDeleteConfirmInput(e.target.value)}
                    placeholder="حذف"
                    className="w-full h-11 px-3 rounded-xl bg-[#0F0B28] border border-rose-500/40 text-sm text-white focus:outline-none focus:border-rose-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <KeyRound className="w-3.5 h-3.5 text-rose-300" />
                    <span>كلمة مرور الحساب (إن كان لحسابك كلمة مرور):</span>
                  </label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={deletePasswordInput}
                    onChange={(e) => setDeletePasswordInput(e.target.value)}
                    placeholder="اتركها فارغة إذا دخلت برمز تحقق للتو أو بلا كلمة مرور"
                    className="w-full h-11 px-3 rounded-xl bg-[#0F0B28] border border-rose-500/40 text-sm text-white focus:outline-none focus:border-rose-400"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={deletingAccount}
                    onClick={() => setModal(null)}
                    className="h-12 rounded-xl bg-[#241A57] hover:bg-[#2F2270] disabled:opacity-60 text-slate-100 font-extrabold text-sm cursor-pointer"
                  >
                    إلغاء والاحتفاظ بحسابي
                  </button>
                  <button
                    type="submit"
                    disabled={
                      deletingAccount || deleteConfirmInput.trim() !== 'حذف'
                    }
                    className="h-12 rounded-xl bg-gradient-to-l from-rose-600 to-red-500 hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold text-sm cursor-pointer"
                  >
                    {deletingAccount ? 'جارٍ حذف الحساب...' : 'حذف حسابي نهائيًا'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
