import React, { useCallback, useEffect, useRef, useState, Suspense } from 'react';
import CoinIcon from './CoinIcon';
import { AnimatePresence, motion } from 'motion/react';
import {
  Award,
  Backpack,
  Bell,
  BellRing,
  Calculator,
  ChevronLeft,
  ChevronUp,
  Crown,
  Dices,
  Disc3,
  Flag,
  Gamepad2,
  Gift,
  LayoutGrid,
  Lock,
  Megaphone,
  MessageCircle,
  Mic,
  MicOff,
  Moon,
  Palette,
  Radio,
  Send,
  Settings,
  Share2,
  Shield,
  Smile,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Unlock,
  UserPlus,
  Users,
  Wallet,
  Wand2,
  X,
} from 'lucide-react';
import { shallowEqual, shallowListEqual, useAppSelector } from '../context/AppContext';
import { ROOM_GIFTS } from '../data/seedData';
import { ActivityRewardProgress, ActivityRewardSettings, GiftCategory, UserAccount } from '../types';
import { resolveApiUrl } from '../utils/apiBase';
import { formatCompactNumber, formatFullGold } from '../utils/format';
import { getLevelProgress } from '../utils/leveling';
import { matchesSearch } from '../utils/searchText';
import { UserProfileCard } from './UserProfileCard';
import {
  CoinGamesPanelLazy,
  GameModalLoading,
  useEverOpened,
} from './lazyGameModals';
import type { CoinGameKind } from '../types';
import { RoomControlSheet, RoomSettingsModal } from './RoomSettingsModal';
import { ActiveHostsPanel } from './ActiveHostsPanel';
import { InviteFriendsModal } from './InviteFriendsModal';
import { RoomAudioPicker } from './RoomAudioPicker';
import { RoomMembersSheet } from './RoomMembersSheet';
import { useVoiceMesh } from '../hooks/useVoiceMesh';
import { useFocusTrap } from '../hooks/useFocusTrap';

const GIFT_CATEGORIES: GiftCategory[] = ['هدية', 'النشاط', 'العشاق', 'مكافأة', 'SVIP', 'بلد'];
const GIFT_QUANTITIES = [1, 5, 10, 99];
const WEALTH_CRESTS: Array<{ label: string; minHeat: number }> = [
  { label: '50M', minHeat: 50_000_000 },
  { label: '100M', minHeat: 100_000_000 },
  { label: '200M', minHeat: 200_000_000 },
  { label: '300M', minHeat: 300_000_000 },
  { label: '500M', minHeat: 500_000_000 },
  { label: '1000M', minHeat: 1_000_000_000 },
  { label: '2000M', minHeat: 2_000_000_000 },
  { label: '5000M', minHeat: 5_000_000_000 },
];

// NOTE: fake built-in track list removed (titles with no audio files).
// Real audio playback is RoomAudioPicker (user's own file, local device).

const CoinToolIcon = ({ className }: { className?: string }) => <CoinIcon size={26} className={className} />;

const QUICK_EMOJIS = ['👑', '🔥', '❤️', '👏', '🎉', '💎', '🌹', '😂'];
const AUTO_SLEEP_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes without voice activity
const AUTO_SLEEP_WARNING_MS = 10 * 1000; // Show pre-sleep hint in final 10s

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const LiveRoomView: React.FC = () => {
  // Slice 38: section selector — the live room re-renders only when
  // users/gift sections or its own UI fields change, not on every
  // unrelated broadcast (families, transfers, settings...).
  // Slice 42: rooms narrowed to the active room record below, so
  // heat/messages in other rooms no longer wake the live room.
  // Slice 46: giftCatalog/giftLog narrowed below to drawer-gated
  // catalog rows and this room's last-10 gift ticker rows.
  const {
    activeRoomId,
    setActiveRoomId,
    minimizeRoom,
    setActiveTab,
    openWallet,
    currentUser,
    isApprovedAgent,
    activeGiftAnimation,
    dismissGiftAnimation,
    toggleSeatInRoom,
    toggleMuteSeat,
    sendSpeakingState,
    sendRoomMessage,
    clearRoomMessages,
    sendRoomGift,
    triggerRoyalDragon,
    updateRoomSettings,
    followedRoomIds,
    toggleFollowRoom,
    startRoomLiveBroadcast,
    stopRoomLiveBroadcast,
    showToast,
    followedUserIds,
    toggleFollowUser,
  } = useAppSelector(
    (app) => ({
      activeRoomId: app.activeRoomId,
      setActiveRoomId: app.setActiveRoomId,
      minimizeRoom: app.minimizeRoom,
      setActiveTab: app.setActiveTab,
      openWallet: app.openWallet,
      currentUser: app.currentUser,
      isApprovedAgent: app.isApprovedAgent,
      activeGiftAnimation: app.activeGiftAnimation,
      dismissGiftAnimation: app.dismissGiftAnimation,
      toggleSeatInRoom: app.toggleSeatInRoom,
      toggleMuteSeat: app.toggleMuteSeat,
      sendSpeakingState: app.sendSpeakingState,
      sendRoomMessage: app.sendRoomMessage,
      clearRoomMessages: app.clearRoomMessages,
      sendRoomGift: app.sendRoomGift,
      triggerRoyalDragon: app.triggerRoyalDragon,
      updateRoomSettings: app.updateRoomSettings,
      followedRoomIds: app.followedRoomIds,
      toggleFollowRoom: app.toggleFollowRoom,
      startRoomLiveBroadcast: app.startRoomLiveBroadcast,
      stopRoomLiveBroadcast: app.stopRoomLiveBroadcast,
      showToast: app.showToast,
      followedUserIds: app.followedUserIds,
      toggleFollowUser: app.toggleFollowUser,
    }),
    shallowEqual
  );
  // Slice 42: the active room record only; structural sharing keeps
  // its reference stable across broadcasts that touch other rooms.
  const room = useAppSelector((app) =>
    app.state.rooms.find((r) => r.id === activeRoomId)
  );
  // Slice 43: users narrowed to the seated records of this room
  // (seat frames + profile snapshot on click). An unrelated user
  // changing elsewhere no longer re-renders the live room; invite
  // candidates are selected separately below, only while the seat
  // management sheet is open on an empty unlocked seat.
  const seatedUserIds = new Set(
    (room?.seats || []).map((seat) => seat.userId).filter(Boolean) as string[]
  );
  const seatedUsers = useAppSelector(
    (app) => app.state.users.filter((u) => seatedUserIds.has(u.id)),
    shallowListEqual
  );

  const [chatFilter, setChatFilter] = useState<'all' | 'chat'>('all');
  const [liveTopicOpen, setLiveTopicOpen] = useState(false);
  const [liveTopicInput, setLiveTopicInput] = useState('');
  const [liveActionBusy, setLiveActionBusy] = useState(false);
  const [chatComposerOpen, setChatComposerOpen] = useState(false);
  const [emojiBarOpen, setEmojiBarOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');

  // Sheets & Overlays
  const [giftDrawerOpen, setGiftDrawerOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [activeGiftCategory, setActiveGiftCategory] = useState<GiftCategory>('هدية');
  const [selectedGiftId, setSelectedGiftId] = useState<string>(ROOM_GIFTS[3]?.id || ROOM_GIFTS[0].id);
  const [selectedRecipientId, setSelectedRecipientId] = useState<string>('');
  const [giftQuantity, setGiftQuantity] = useState<number>(1);
  // Slice 46: active gift-catalog rows only while the gift drawer
  // is open (same source/fallback/active filter as before, rendered
  // fields only); closed, [] without scanning the catalog.
  const giftCatalogRows = useAppSelector(
    (app) =>
      giftDrawerOpen
        ? (app.state.giftCatalog?.length ? app.state.giftCatalog : ROOM_GIFTS)
            .filter((g) => g.active !== false)
            .map((g) => ({
              id: g.id,
              name: g.name,
              costGold: g.costGold,
              icon: g.icon,
              badge: g.badge,
              category: g.category,
            }))
        : [],
    shallowListEqual
  );
  // Slice 46: this room's gift ticker rows (last 10, rendered fields
  // only); gifts in other rooms and older entries no longer wake
  // the live room, and hideGifts selects none.
  const roomGiftTicker = useAppSelector(
    (app) =>
      app.currentUser.settings?.hideGifts
        ? []
        : (app.state.giftLog || [])
            .filter((g) => g.roomId === activeRoomId)
            .slice(-10)
            .map((g) => ({
              senderName: g.senderName,
              quantity: g.quantity,
              giftName: g.giftName,
              totalCost: g.totalCost,
            })),
    shallowListEqual
  );

  const [toolsOpen, setToolsOpen] = useState(false);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [calcExpr, setCalcExpr] = useState('1000');



  // User Profile Card Popup (Screenshot 9)
  const [inspectedUser, setInspectedUser] = useState<UserAccount | null>(null);
  // Slice 42: the profile card only needs how many rooms the
  // inspected user owns, not the rooms section.
  const inspectedOwnedRooms = useAppSelector((app) =>
    inspectedUser
      ? app.state.rooms.filter((r) => r.ownerId === inspectedUser.id).length
      : 0
  );

  // In-Room Lucky Games Drawer, Room Control Sheets & Floating Emoji
  const [membersOpen, setMembersOpen] = useState(false);
  const [entryDenied, setEntryDenied] = useState<null | 'banned' | 'kicked'>(null);
  const [coinGame, setCoinGame] = useState<CoinGameKind>('fruit');
  const [coinGamesOpen, setCoinGamesOpen] = useState(false);
  // The coin-games panel loads on first open, then stays mounted.
  const coinEverOpened = useEverOpened(coinGamesOpen);
  const [controlSheet, setControlSheet] = useState<RoomControlSheet>('none');
  const [roomInsightDrawer, setRoomInsightDrawer] = useState<'none' | 'hosts'>('none');
  const [floatingEmoji, setFloatingEmoji] = useState<string | null>(null);
  const [joiningRoom, setJoiningRoom] = useState(true);
  const [entryBannerVisible, setEntryBannerVisible] = useState(false);
  const [entranceEffect, setEntranceEffect] = useState<{ id: string; name: string; avatar: string; text: string } | null>(null);
  const seenEntranceIdsRef = useRef<Set<string> | null>(null);
  const [musicPanelOpen, setMusicPanelOpen] = useState(false);
  const [songTitle, setSongTitle] = useState('');
  const [nightTitle, setNightTitle] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [nightWhen, setNightWhen] = useState('');

  // Auto-Sleep Battery-Saving Mode (after 5 minutes of no voice activity)
  const [isSleepMode, setIsSleepMode] = useState(false);
  const [sleepCountdownSec, setSleepCountdownSec] = useState<number | null>(null);
  const [silenceSeconds, setSilenceSeconds] = useState(0);
  const lastVoiceActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    setJoiningRoom(true);
    setEntryBannerVisible(false);
    lastVoiceActivityRef.current = Date.now();
    setIsSleepMode(false);
    setSleepCountdownSec(null);
    setSilenceSeconds(0);
    const id = window.setTimeout(() => {
      setJoiningRoom(false);
      setEntryBannerVisible(true);
    }, 550);
    const hideEntryId = window.setTimeout(() => {
      setEntryBannerVisible(false);
    }, 3800);
    return () => {
      window.clearTimeout(id);
      window.clearTimeout(hideEntryId);
    };
  }, [activeRoomId]);

  // Visual entrance effect: a new seat-up system message becomes a
  // violet/gold ribbon with the entrant's avatar (Marah identity).
  useEffect(() => {
    const enters = (room?.messages || []).filter((m) => m.type === 'system' && m.id.startsWith('enter-'));
    if (seenEntranceIdsRef.current === null) {
      seenEntranceIdsRef.current = new Set(enters.map((m) => m.id));
      return;
    }
    const fresh = enters.filter((m) => !seenEntranceIdsRef.current!.has(m.id));
    fresh.forEach((m) => seenEntranceIdsRef.current!.add(m.id));
    const last = fresh[fresh.length - 1];
    if (!last) return;
    const seat = room?.seats.find((x) => x.userId === last.senderId);
    setEntranceEffect({
      id: last.id,
      name: last.senderName,
      avatar: seat?.avatar || currentUser.avatar,
      text: last.text.replace(/^✨\s*/, ''),
    });
    const hide = window.setTimeout(() => setEntranceEffect(null), 3600);
    return () => window.clearTimeout(hide);
  }, [room?.messages, room?.seats, currentUser.avatar]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatFeedRef = useRef<HTMLDivElement | null>(null);
  const mySeat = room?.seats.find((s) => s.userId === currentUser.id);
  const deniedKind = room && currentUser.role !== 'OWNER'
    ? (room.bannedUserIds || []).includes(currentUser.id)
      ? 'banned' as const
      : (room.kickedUserIds || []).includes(currentUser.id)
        ? 'kicked' as const
        : null
    : null;
  useEffect(() => {
    if (!deniedKind || !room) return;
    setEntryDenied(deniedKind);
    const t = window.setTimeout(() => setActiveRoomId(null), 3200);
    return () => window.clearTimeout(t);
  }, [deniedKind, room?.id, setActiveRoomId]);
  const mySeatNumber = mySeat?.seatNumber ?? null;
  const mySeatActiveUnmuted = Boolean(mySeat && !mySeat.isMuted);

  const [micLevel, setMicLevel] = useState(0);
  const [micStatus, setMicStatus] = useState<'idle' | 'active' | 'denied'>('idle');
  const voicePeers = (room?.seats || [])
    .filter((seat) => Boolean(seat.userId) && seat.userId !== currentUser.id)
    .map((seat) => ({ userId: seat.userId as string, seatNumber: seat.seatNumber }));
  const voice = useVoiceMesh({
    roomId: room?.id ?? null,
    myUserId: currentUser.id,
    isOnMic: mySeatActiveUnmuted,
    peers: voicePeers,
  });
  useEffect(() => {
    if (voice.voiceError) {
      showToast(voice.voiceError, 'warning');
    }
  }, [voice.voiceError, showToast]);
  const lastSpeakingSentRef = useRef<{ ts: number; speaking: boolean }>({
    ts: 0,
    speaking: false,
  });

  const wakeFromSleep = useCallback(
    (showFeedback = false) => {
      lastVoiceActivityRef.current = Date.now();
      setSleepCountdownSec(null);
      setSilenceSeconds(0);
      setIsSleepMode((prev) => {
        if (prev && showFeedback) {
          showToast('تم إيقاظ شاشة الغرفة واستعادة الإضاءة الكاملة', 'info');
        }
        return false;
      });
    },
    [showToast]
  );

  const triggerManualSleep = useCallback(() => {
    lastVoiceActivityRef.current = Date.now() - AUTO_SLEEP_TIMEOUT_MS;
    setSilenceSeconds(Math.floor(AUTO_SLEEP_TIMEOUT_MS / 1000));
    setSleepCountdownSec(null);
    setIsSleepMode(true);
  }, []);

  // Speech-level meter from the shared relay microphone stream.
  // The actual audio transport is the server-relayed WebSocket stream
  // (useVoiceMesh); this effect only measures the local stream level and
  // syncs speaking state.
  useEffect(() => {
    const stream = voice.localStream;
    if (!room || mySeatNumber === null || !mySeatActiveUnmuted || !stream) {
      setMicLevel(0);
      setMicStatus(stream ? 'active' : 'idle');
      return;
    }

    let cancelled = false;
    let audioCtx: AudioContext | null = null;
    let rafId = 0;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const startMeter = () => {
      try {
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(dataArray);
          let sumSq = 0;
          for (let k = 0; k < dataArray.length; k += 1) {
            const norm = (dataArray[k] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / dataArray.length);
          const scaled = Math.min(1, rms * 6);
          setMicLevel(scaled);
          const isSpeech = rms > 0.025;
          const now = Date.now();
          if (
            lastSpeakingSentRef.current.speaking !== isSpeech ||
            now - lastSpeakingSentRef.current.ts >= 250
          ) {
            if (lastSpeakingSentRef.current.speaking !== isSpeech || isSpeech) {
              lastSpeakingSentRef.current = { ts: now, speaking: isSpeech };
              sendSpeakingState(room.id, mySeatNumber, isSpeech);
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        setMicStatus('active');
        rafId = requestAnimationFrame(tick);
      } catch {
        if (!cancelled) setMicStatus('denied');
      }
    };
    void startMeter();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
      setMicLevel(0);
      sendSpeakingState(room.id, mySeatNumber, false);
    };
  }, [voice.localStream, room?.id, mySeatNumber, mySeatActiveUnmuted, sendSpeakingState]);

  useEffect(() => {
    // Scroll only the chat feed itself (scrollIntoView with nested
    // scrollers clipped the last message / scrolled the stage).
    const feed = chatFeedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  }, [room?.messages.length, chatFilter]);

  const hasOtherSpeakingSeat = Boolean(
    room?.seats.some((s) => Boolean(s.userId) && !s.isMuted && s.isSpeaking)
  );
  const isLocalVoiceActive = mySeatActiveUnmuted && micLevel > 0.08;
  const hasLiveVoiceActivity = Boolean(isLocalVoiceActive || hasOtherSpeakingSeat);

  useEffect(() => {
    if (!room) return;
    if (hasLiveVoiceActivity) {
      lastVoiceActivityRef.current = Date.now();
      setSleepCountdownSec(null);
      setSilenceSeconds(0);
      if (isSleepMode) {
        setIsSleepMode(false);
      }
    }
  }, [room?.id, hasLiveVoiceActivity, isSleepMode]);

  useEffect(() => {
    if (!room || room.autoSleepEnabled === false) {
      setSleepCountdownSec(null);
      if (isSleepMode) setIsSleepMode(false);
      return;
    }

    const intervalId = window.setInterval(() => {
      if (hasLiveVoiceActivity) {
        lastVoiceActivityRef.current = Date.now();
        setSleepCountdownSec(null);
        setSilenceSeconds(0);
        return;
      }

      const elapsedMs = Date.now() - lastVoiceActivityRef.current;
      setSilenceSeconds(Math.floor(elapsedMs / 1000));

      if (isSleepMode) {
        setSleepCountdownSec(null);
        return;
      }

      const remainingMs = AUTO_SLEEP_TIMEOUT_MS - elapsedMs;
      if (remainingMs <= 0) {
        setSleepCountdownSec(null);
        setIsSleepMode(true);
      } else if (remainingMs <= AUTO_SLEEP_WARNING_MS) {
        setSleepCountdownSec(Math.max(1, Math.ceil(remainingMs / 1000)));
      } else {
        setSleepCountdownSec(null);
      }
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [room?.id, room?.autoSleepEnabled, hasLiveVoiceActivity, isSleepMode]);

  // ── Seat management (Phase 2 API) + activity rewards (slice 2) ──
  const [seatManageNumber, setSeatManageNumber] = useState<number | null>(null);
  const calculatorTrapRef = useFocusTrap(calculatorOpen, () => setCalculatorOpen(false));
  // Entry-denied alert: Escape does the same as its خروج button.
  const entryDeniedTrapRef = useFocusTrap(Boolean(entryDenied), () => setActiveRoomId(null));
  const seatManageTrapRef = useFocusTrap(seatManageNumber !== null, () =>
    setSeatManageNumber(null)
  );
  // Slice 23: music sheet trap; Escape closes like its backdrop/X do.
  const musicTrapRef = useFocusTrap(musicPanelOpen, () => setMusicPanelOpen(false));
  const [seatInvite, setSeatInvite] = useState<{ seatNumber: number; from?: string } | null>(null);
  const [inviteSearch, setInviteSearch] = useState('');
  // Slice 43: invite candidates (id/name/level rows, first 8 search
  // matches) exist only while a manager has the seat sheet open on
  // an empty unlocked seat — exactly when the sheet renders them.
  // Closed, the selector returns an empty list without scanning
  // users, so user broadcasts elsewhere never wake the room for a
  // list nobody sees. Same filter/search/order as before.
  const inviteCandidates = useAppSelector(
    (app) => {
      if (!room || seatManageNumber === null) return [];
      const seat = room.seats.find((x) => x.seatNumber === seatManageNumber);
      const canManage =
        currentUser.id === '900' ||
        currentUser.role === 'OWNER' ||
        currentUser.role === 'SUPERVISOR' ||
        room.ownerId === currentUser.id;
      if (!canManage || !seat || seat.userId || seat.isLocked) return [];
      const seatedIds = new Set(room.seats.map((x) => x.userId).filter(Boolean));
      return app.state.users
        .filter((u) => u.id !== currentUser.id && !seatedIds.has(u.id) && !u.isBanned)
        .filter((u) => matchesSearch(inviteSearch, [u.name, u.id]))
        .slice(0, 8)
        .map((u) => ({ id: u.id, name: u.name, level: u.level }));
    },
    shallowListEqual
  );
  const [seatBusy, setSeatBusy] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityInfo, setActivityInfo] = useState<{
    settings: ActivityRewardSettings;
    progress: ActivityRewardProgress | null;
    grantedToday: number;
  } | null>(null);

  const seatApi = useCallback(
    async (path: string, body: Record<string, unknown>, success: string): Promise<boolean> => {
      setSeatBusy(true);
      try {
        const res = await fetch(resolveApiUrl(path), {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify(body),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          showToast(data.error || 'تعذر تنفيذ إجراء المقعد', 'error');
          return false;
        }
        showToast(success, 'success');
        return true;
      } catch {
        showToast('خطأ في الشبكة', 'error');
        return false;
      } finally {
        setSeatBusy(false);
      }
    },
    [showToast]
  );

  const refreshActivity = useCallback(async () => {
    if (!room?.id) return;
    try {
      const res = await fetch(resolveApiUrl(`/api/activity-rewards/rules?roomId=${encodeURIComponent(room.id)}`), {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        settings?: ActivityRewardSettings;
        progress?: ActivityRewardProgress | null;
        grantedToday?: number;
      };
      if (data.ok && data.settings) {
        setActivityInfo({
          settings: data.settings,
          progress: data.progress || null,
          grantedToday: data.grantedToday || 0,
        });
      }
    } catch {
      /* offline: card stays hidden */
    }
  }, [room?.id]);

  useEffect(() => {
    void refreshActivity();
    const id = window.setInterval(() => void refreshActivity(), 60_000);
    return () => window.clearInterval(id);
  }, [refreshActivity]);

  // Presence heartbeat: server credits ≤1 minute per ≥50s in this room.
  useEffect(() => {
    if (!room?.id) return;
    const roomId = room.id;
    const ping = () => {
      void fetch(resolveApiUrl(`/api/rooms/${encodeURIComponent(roomId)}/activity/heartbeat`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: '{}',
      })
        .then((res) => res.json().catch(() => ({})))
        .then((data: { activityGrants?: Array<{ amountGold: number }> }) => {
          if (data.activityGrants?.length) void refreshActivity();
        })
        .catch(() => undefined);
    };
    ping();
    const id = window.setInterval(ping, 60_000);
    return () => window.clearInterval(id);
  }, [room?.id, refreshActivity]);

  useEffect(() => {
    const onInvite = (event: Event) => {
      const detail = (event as CustomEvent<{ roomId?: string; seatNumber?: number; from?: string }>).detail;
      if (detail?.roomId === room?.id && typeof detail.seatNumber === 'number') {
        setSeatInvite({ seatNumber: detail.seatNumber, from: detail.from });
        showToast('دُعيت للصعود على المايك 🎤', 'info');
      }
    };
    const onReward = (event: Event) => {
      const grant = (event as CustomEvent<{ amountGold?: number; rule?: string }>).detail;
      if (grant?.amountGold) {
        showToast(`🎉 مكافأة نشاط الغرفة: +${formatCompactNumber(grant.amountGold)} ذهبية`, 'success');
        void refreshActivity();
      }
    };
    window.addEventListener('riad:seat-invite', onInvite);
    window.addEventListener('riad:activity-reward', onReward);
    return () => {
      window.removeEventListener('riad:seat-invite', onInvite);
      window.removeEventListener('riad:activity-reward', onReward);
    };
  }, [room?.id, refreshActivity, showToast]);

  if (!room) {
    return (
      <div className="rounded-3xl bg-[#0B041D] border border-violet-500/35 p-8 text-center space-y-3 text-white">
        <p className="text-sm font-semibold">الغرفة غير متوفرة حالياً</p>
        <button
          type="button"
          onClick={() => setActiveRoomId(null)}
          className="px-5 py-2.5 rounded-full bg-gradient-to-l from-violet-600 to-blue-500 text-white text-xs font-bold cursor-pointer"
        >
          العودة إلى قائمة الغرف
        </button>
      </div>
    );
  }

  const occupiedSpeakers = room.seats.filter((s) => Boolean(s.userId));
  const recipientCandidates = Array.from(
    new Map(
      [
        { id: room.ownerId, name: room.ownerName, avatar: room.ownerAvatar },
        ...occupiedSpeakers
          .filter((s) => s.userId && s.userName && s.avatar)
          .map((s) => ({
            id: s.userId as string,
            name: s.userName as string,
            avatar: s.avatar as string,
          })),
      ].map((u) => [u.id, u])
    ).values()
  );

  const effectiveRecipientId =
    selectedRecipientId === 'all-mic'
      ? 'all-mic'
      : recipientCandidates.find((c) => c.id === selectedRecipientId)?.id ||
        recipientCandidates[0]?.id ||
        room.ownerId;
  const giftCatalog = giftCatalogRows;

  const levelProgress = getLevelProgress(currentUser.level, currentUser.xp);
  const roomGiftAnim =
    !currentUser.settings?.hideGifts &&
    activeGiftAnimation &&
    activeGiftAnimation.roomId === room.id
      ? activeGiftAnimation
      : null;

  const filteredMessages =
    chatFilter === 'chat'
      ? room.messages.filter((m) => m.type === 'chat' || m.type === 'achievement')
      : room.messages;

  const activeCategoryGifts = giftCatalog.filter(
    (g) => (g.category || 'هدية') === activeGiftCategory
  );
  const chosenGift =
    giftCatalog.find((g) => g.id === selectedGiftId) ||
    activeCategoryGifts[0] ||
    giftCatalog[0] ||
    ROOM_GIFTS[0];

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    sendRoomMessage(room.id, chatInput);
    setChatInput('');
  };

  const canManageSeats =
    currentUser.id === '900' ||
    currentUser.role === 'OWNER' ||
    currentUser.role === 'SUPERVISOR' ||
    room.ownerId === currentUser.id;

  const handleSeatClick = (seat: typeof room.seats[number]) => {
    if (canManageSeats) {
      setSeatManageNumber(seat.seatNumber);
      return;
    }
    if (seat.userId) {
      const foundUser =
        seatedUsers.find((u) => u.id === seat.userId) || {
          id: seat.userId,
          name: seat.userName || 'عضو الغرفة',
          avatar: seat.avatar || room.ownerAvatar,
          role: 'USER',
          flag: room.flag,
          country: room.country,
          level: 1,
          xp: 0,
          svip: 0,
          aristocratTier: null,
          gold: 0,
          diamonds: 0,
          charisma: 0,
          giftedGold: 0,
          followers: 0,
          following: 0,
          visitors: 0,
          title: 'عضو جديد',
          ownedEntries: [],
        };
      setInspectedUser(foundUser);
      return;
    }
    toggleSeatInRoom(room.id, seat.seatNumber);
  };

  const handleToolAction = (toolId: string) => {
    setToolsOpen(false);
    switch (toolId) {
      case 'music':
        setMusicPanelOpen(true);
        break;
      case 'clean':
        clearRoomMessages(room.id);
        break;
      case 'calc':
        setCalculatorOpen(true);
        break;
      case 'coin-wheel':
        setCoinGame('wheel');
        setCoinGamesOpen(true);
        break;
      case 'coin-fruit':
        setCoinGame('fruit');
        setCoinGamesOpen(true);
        break;
      case 'agency':
        if (!isApprovedAgent) {
          showToast('🚫 بوابة الوكالة متاحة فقط بعد اعتماد طلبك من المالك (ID: 900)', 'error');
          break;
        }
        minimizeRoom();
        setActiveTab('agencies');
        break;
      case 'pk':
      case 'pk-room':
        sendRoomMessage(room.id, '⚔️ انطلقت جولة تحدي PK في الغرفة — ادعموا فريقكم بالهدايا لرفع حرارة الغرفة!');
        break;
      case 'broadcast':
        void startRoomLiveBroadcast(room.id, `بث مباشر مع ${currentUser.name}`);
        break;
      case 'treasure':
        // كنز: إعلان فقط — الذهبية تُصرف عبر السيرفر بعد الفوز (لا طباعة مجانية)
        sendRoomMessage(room.id, '🎁 صندوق كنز الغرفة: شاركوا بالهدايا والنشاط لتفعيل مكافآت نشاط الغرفة المعلنة!');
        showToast('مكافآت الكنز تُصرف تلقائياً عبر قواعد نشاط الغرفة المعلنة', 'info');
        break;
      case 'gather':
        sendRoomMessage(room.id, '📣 تم إرسال نداء تجمع للأصدقاء للانضمام إلى الغرفة الآن!');
        showToast('تم إرسال دعوة تجمع للأصدقاء والمتابعين للانضمام للغرفة', 'info');
        break;
      case 'dice': {
        const count = Math.min(3, Math.max(1, room.diceCount ?? 1));
        const rolls = Array.from({ length: count }, () => Math.floor(Math.random() * 6) + 1);
        const total = rolls.reduce((a, b) => a + b, 0);
        const diceFaces = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
        const visual = rolls.map((r) => diceFaces[r - 1]).join(' ');
        sendRoomMessage(room.id, `🎲 رمى ${count} نرد: ${visual} (المجموع: ${total})`);
        break;
      }
      case 'room-settings':
        setControlSheet('quick-menu');
        break;
      case 'themes':
        setControlSheet('themes');
        break;
      case 'mics':
        setControlSheet('mics');
        break;
      case 'wallet':
        openWallet('gold');
        break;
      case 'sleep':
        triggerManualSleep();
        break;
      default:
        break;
    }
  };

  const activeTheme = room.themeId || 'ocean-stars';

  return (
    <div
      onPointerDown={() => {
        if (!isSleepMode) {
          lastVoiceActivityRef.current = Date.now();
          setSleepCountdownSec(null);
          setSilenceSeconds(0);
        }
      }}
      className={`relative h-[100dvh] sm:h-auto sm:min-h-[820px] rounded-none sm:rounded-3xl text-white overflow-hidden flex flex-col min-h-0 shadow-2xl border ${
        isSleepMode ? 'room-sleep-mode' : ''
      } ${
        activeTheme === 'ocean-stars'
          ? 'bg-[#040B2E] border-sky-400/25'
          : activeTheme === 'sea-beach'
          ? 'bg-[#7EC8E6] border-amber-300/40'
          : activeTheme === 'ramadan-green'
          ? 'bg-[#032612] border-emerald-400/30'
          : activeTheme === 'royal-gold'
          ? 'bg-[#170C02] border-amber-400/30'
          : 'bg-[#05010E] border-violet-500/25'
      }`}
    >
      {/* Owner-uploaded full-screen room background (slice 6) */}
      {room.backgroundImage && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <img decoding="async" src={room.backgroundImage} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/10 to-black/55" />
        </div>
      )}

      {/* Dynamic Room Theme Background */}
      {activeTheme === 'sea-beach' && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {/* Daytime sea & beach — pure CSS/SVG, Marah's own branding */}
          <div className="absolute inset-0 bg-[linear-gradient(180deg,_#5EB8E8_0%,_#8ED2F2_22%,_#D9F1FB_42%,_#4FA8DC_58%,_#1E6FB8_78%,_#0B4F7A_100%)]" />
          <div className="absolute -top-6 right-6 h-28 w-28 rounded-full bg-[radial-gradient(circle,_rgba(253,224,71,0.9)_0%,_rgba(253,224,71,0.15)_70%)]" />
          <div className="absolute top-8 left-0 h-10 w-40 rounded-full bg-white/40 blur-[1px]" />
          <div className="absolute top-20 right-16 h-8 w-28 rounded-full bg-white/30 blur-[1px]" />
          <svg viewBox="0 0 400 220" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 w-full h-[46%] opacity-90">
            <defs><linearGradient id="seaWaveGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#7DD3FC" stopOpacity="0.75"/><stop offset="100%" stopColor="#0B4F7A" stopOpacity="0.95"/></linearGradient></defs>
            <path d="M0,70 C70,40 150,88 235,58 C305,32 360,48 400,36 L400,220 L0,220 Z" fill="url(#seaWaveGrad)"/>
            <path d="M0,108 C85,80 165,126 265,96 C330,76 370,90 400,82 L400,220 L0,220 Z" fill="#FFFFFF" fillOpacity="0.28"/>
            <path d="M0,150 C90,126 180,164 270,138 C330,120 375,132 400,126 L400,220 L0,220 Z" fill="#0B4F7A" fillOpacity="0.55"/>
          </svg>
          <div className="absolute inset-x-0 top-0 h-[46%] opacity-25 bg-[radial-gradient(#FFFFFF_1px,transparent_1px)] [background-size:30px_30px]" />
        </div>
      )}
      {activeTheme === 'ocean-stars' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <div className="absolute inset-0 bg-[linear-gradient(180deg,_#020617_0%,_#0A1B4D_38%,_#12307A_68%,_#050B2E_100%)]" />
          <div className="absolute -right-24 top-16 h-[58%] w-[78%] rotate-[22deg] rounded-[999px] bg-[radial-gradient(ellipse_at_center,_rgba(56,130,246,0.32)_0%,_rgba(29,78,216,0.12)_52%,_transparent_74%)] blur-[2px]" />
          <div className="absolute -left-28 bottom-10 h-[52%] w-[82%] rotate-[-18deg] rounded-[999px] bg-[radial-gradient(ellipse_at_center,_rgba(14,165,233,0.22)_0%,_rgba(30,58,138,0.10)_54%,_transparent_76%)]" />
          <div className="absolute inset-x-0 top-0 h-[55%] opacity-60 bg-[radial-gradient(white_1px,transparent_1px)] [background-size:28px_28px]" />
          <div className="absolute inset-x-0 top-3 h-[48%] opacity-35 bg-[radial-gradient(#bae6fd_1.5px,transparent_1.5px)] [background-size:44px_44px]" />
          <svg
            viewBox="0 0 400 220"
            preserveAspectRatio="none"
            className="absolute inset-x-0 bottom-14 w-full h-[46%] opacity-85"
          >
            <defs>
              <linearGradient id="oceanWaveGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7DD3FC" stopOpacity="0.65" />
                <stop offset="35%" stopColor="#0284C7" stopOpacity="0.5" />
                <stop offset="100%" stopColor="#021D6E" stopOpacity="0.92" />
              </linearGradient>
            </defs>
            <path
              d="M0,78 C70,42 150,95 235,62 C305,34 360,55 400,40 L400,220 L0,220 Z"
              fill="url(#oceanWaveGrad)"
            />
            <path
              d="M0,122 C85,90 165,140 265,108 C330,88 370,104 400,96 L400,220 L0,220 Z"
              fill="#00B4FF"
              fillOpacity="0.22"
            />
          </svg>
        </div>
      )}
      {activeTheme === 'cosmic-purple' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_32%,_rgba(124,58,237,0.52)_0%,_rgba(88,28,135,0.28)_44%,_#05010E_74%)]"
        />
      )}
      {activeTheme === 'ramadan-green' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,_#032812_0%,_#086D2B_55%,_#023E19_100%)]"
        >
          <div className="absolute inset-0 opacity-25 bg-[radial-gradient(#fde68a_1.2px,transparent_1.2px)] [background-size:26px_26px]" />
        </div>
      )}
      {activeTheme === 'royal-gold' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_28%,_rgba(245,158,11,0.36)_0%,_rgba(120,53,15,0.28)_45%,_#120802_82%)]"
        />
      )}

      {/* TOP HEADER */}
      <header className="room-sleep-stage relative z-20 px-3 pt-2 sm:pt-3 pb-1 sm:pb-1.5 space-y-1 sm:space-y-1.5 bg-gradient-to-b from-[#050B2E]/85 to-transparent shrink-0">
        <div className="flex items-start justify-between gap-2">
          {/* Right side (RTL): Owner/Cover photo + Title + ID & Wealth Badges */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-11 h-11 rounded-xl p-[2px] overflow-hidden shrink-0 shadow-[0_0_14px_rgba(168,85,247,0.48)]">
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
              <img decoding="async"
                src={room.coverImage || room.ownerAvatar}
                alt={room.ownerName}
                referrerPolicy="no-referrer"
                className="relative z-10 w-full h-full rounded-[10px] object-cover"
              />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1
                  title={room.title}
                  className="min-w-0 flex-1 text-sm sm:text-base font-display font-extrabold text-amber-200 truncate"
                >
                  {room.title.replace(/^\s*(وكالة|وكاله)\s+/, 'غرفة ')}
                </h1>
                <span className="px-1.5 py-0.5 rounded-md bg-gradient-to-l from-rose-700 to-red-600 border border-amber-300/60 text-amber-200 text-[9px] font-bold flex items-center gap-1 shrink-0">
                  <Crown className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
                  <span>VII رياض</span>
                </span>
              </div>

              {/* Wealth Badge + ID */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-[11px] font-mono-num font-extrabold text-amber-200 shrink-0">
                  ID:{room.ownerId}
                </span>
                {WEALTH_CRESTS.filter((crest) => room.heat >= crest.minHeat).map((crest, idx) => (
                  <span
                    key={crest.label}
                    className={`px-1.5 py-0.5 rounded-full bg-gradient-to-b from-amber-300 via-amber-500 to-amber-700 text-[#2E1300] text-[8.5px] font-mono-num font-black border border-yellow-200/80 shadow-xs shrink-0 ${
                      idx === 0 ? 'inline-flex' : 'hidden sm:inline-flex'
                    }`}
                  >
                    {crest.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Left side (RTL): Live Broadcast / Follow Bell, Share Invite Link, Settings, Minimize ^ & Exit X */}
          <div className="flex items-center gap-1.5 shrink-0">
            {(room.ownerId === currentUser.id ||
              currentUser.id === '900' ||
              room.seats.some((s) => s.userId === currentUser.id)) && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setLiveTopicOpen((o) => !o)}
                  aria-label={room.isLive ? 'إدارة البث المباشر' : 'بدء بث مباشر وإشعار المتابعين'}
                  title={
                    room.isLive
                      ? 'البث المباشر نشط — اضغط للإرسال أو الإيقاف'
                      : 'بدء بث مباشر وإشعار المتابعين الآن'
                  }
                  className={`h-8 px-2.5 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                    room.isLive
                      ? 'bg-rose-600/95 hover:bg-rose-500 border-rose-300/70 text-white shadow-[0_0_12px_rgba(244,63,94,0.45)]'
                      : 'bg-emerald-500/95 hover:bg-emerald-400 border-emerald-200/70 text-slate-950'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">
                    {room.isLive ? 'بث مباشر' : 'ابدأ البث'}
                  </span>
                </button>

                {liveTopicOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setLiveTopicOpen(false)}
                    />
                    <div className="absolute left-0 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#120D2E] border border-violet-400/50 p-3.5 shadow-2xl z-50 space-y-2.5 text-white">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-display font-extrabold flex items-center gap-1.5">
                          <Radio className="w-3.5 h-3.5 text-rose-400" />
                          <span>إشعار البث المباشر</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setLiveTopicOpen(false)}
                          className="w-6 h-6 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        أرسل إشعاراً فورياً داخل التطبيق لجميع متابعي الغرفة ومهتمي الغرف الشائعة.
                      </p>
                      <input
                        type="text"
                        value={liveTopicInput}
                        onChange={(e) => setLiveTopicInput(e.target.value)}
                        maxLength={85}
                        placeholder="عنوان البث (اختياري): سهرة طرب ومسابقات..."
                        className="w-full h-9 px-3 rounded-xl bg-white/10 border border-white/15 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-400"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={liveActionBusy}
                          onClick={async () => {
                            setLiveActionBusy(true);
                            try {
                              await startRoomLiveBroadcast(room.id, liveTopicInput.trim());
                              setLiveTopicInput('');
                              setLiveTopicOpen(false);
                            } finally {
                              setLiveActionBusy(false);
                            }
                          }}
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-extrabold cursor-pointer"
                        >
                          {liveActionBusy
                            ? 'جارٍ الإرسال...'
                            : room.isLive
                            ? 'تحديث وإرسال إشعار البث'
                            : 'بدء البث وإشعار المتابعين'}
                        </button>
                        {room.isLive &&
                          (room.ownerId === currentUser.id || currentUser.id === '900') && (
                            <button
                              type="button"
                              disabled={liveActionBusy}
                              onClick={async () => {
                                setLiveActionBusy(true);
                                try {
                                  await stopRoomLiveBroadcast(room.id);
                                  setLiveTopicOpen(false);
                                } finally {
                                  setLiveActionBusy(false);
                                }
                              }}
                              className="min-h-[38px] px-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 text-xs font-bold cursor-pointer"
                            >
                              إيقاف
                            </button>
                          )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {room.ownerId !== currentUser.id && (
              <button
                type="button"
                onClick={() => void toggleFollowRoom(room.id)}
                aria-label={
                  followedRoomIds.includes(room.id)
                    ? 'إلغاء متابعة الغرفة'
                    : 'متابعة الغرفة لتلقي إشعارات البث المباشر'
                }
                title={
                  followedRoomIds.includes(room.id)
                    ? 'تتابع هذه الغرفة · تصلك تنبيهات البث'
                    : 'متابعة الغرفة لتصلك تنبيهات البث المباشر'
                }
                className={`relative w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0 after:absolute after:-inset-1 after:content-[''] ${
                  followedRoomIds.includes(room.id)
                    ? 'bg-emerald-500/90 border-emerald-200/80 text-slate-950'
                    : 'bg-[#1E293B] hover:bg-violet-600/80 border-white/25 text-white'
                }`}
              >
                {followedRoomIds.includes(room.id) ? (
                  <BellRing className="w-3.5 h-3.5" />
                ) : (
                  <Bell className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setInviteModalOpen(true)}
              aria-label="دعوة الأصدقاء للغرفة"
              title="إنشاء ومشاركة رابط دعوة للغرفة"
              className="group relative w-9 h-9 rounded-full p-[1.5px] after:absolute after:-inset-1 after:content-[''] overflow-hidden flex items-center justify-center cursor-pointer shadow-[0_0_12px_rgba(56,189,248,0.4)] transition-transform active:scale-95"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
              <span className="relative z-10 w-full h-full rounded-full bg-[#1E293B] group-hover:bg-sky-600/80 text-amber-200 group-hover:text-white flex items-center justify-center transition-colors">
                <Share2 className="w-3.5 h-3.5" />
              </span>
            </button>
            <button
              type="button"
              onClick={() => setControlSheet('quick-menu')}
              aria-label="قائمة وإعدادات الغرفة"
              title="قائمة الغرفة والإعدادات"
              className="group relative w-9 h-9 rounded-full p-[1.5px] after:absolute after:-inset-1 after:content-[''] overflow-hidden flex items-center justify-center cursor-pointer shadow-[0_0_12px_rgba(168,85,247,0.4)] transition-transform active:scale-95"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
              <span className="relative z-10 w-full h-full rounded-full bg-[#2B2C34] group-hover:bg-[#383A44] text-white flex items-center justify-center transition-colors">
                <Settings className="w-4 h-4" />
              </span>
            </button>
            <button
              type="button"
              onClick={minimizeRoom}
              aria-label="تصغير الغرفة"
              title="تصغير الغرفة ومواصلة التصفح"
              className="group relative w-9 h-9 rounded-full p-[1.5px] after:absolute after:-inset-1 after:content-[''] overflow-hidden flex items-center justify-center cursor-pointer shadow-[0_0_12px_rgba(168,85,247,0.4)] transition-transform active:scale-95"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
              <span className="relative z-10 w-full h-full rounded-full bg-[#2B2C34] group-hover:bg-[#383A44] text-white flex items-center justify-center transition-colors">
                <ChevronUp className="w-4 h-4" />
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveRoomId(null)}
              aria-label="مغادرة الغرفة"
              title="خروج من الغرفة"
              className="group relative w-9 h-9 rounded-full p-[1.5px] after:absolute after:-inset-1 after:content-[''] overflow-hidden flex items-center justify-center cursor-pointer shadow-[0_0_12px_rgba(168,85,247,0.4)] transition-transform active:scale-95"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
              <span className="relative z-10 w-full h-full rounded-full bg-[#2B2C34] group-hover:bg-rose-600/80 text-white flex items-center justify-center transition-colors">
                <X className="w-4 h-4" />
              </span>
            </button>
          </div>
        </div>

        {/* Moving gift ticker (real gift log for this room) */}
        {!currentUser.settings?.hideGifts && roomGiftTicker.length > 0 && (
            <div className="relative overflow-hidden rounded-full bg-gradient-to-l from-fuchsia-900/70 via-violet-900/60 to-amber-900/60 border border-amber-300/30 py-1" aria-label="شريط الهدايا">
              <div className="animate-ticker whitespace-nowrap text-[11px] font-bold text-amber-100">
                {roomGiftTicker
                  .map((g) => `🎁 ${g.senderName} أرسل ${g.quantity > 1 ? `${g.quantity}× ` : ''}${g.giftName} (${formatCompactNumber(g.totalCost)})`)
                  .join('   •   ')}
              </div>
            </div>
          )}

        {/* Sub-bar: Clean Heat + Seat Distribution (hidden when game drawer is open to avoid top clutter) */}
        {!coinGamesOpen && (
          <div className="flex items-center justify-between gap-1.5 flex-wrap">
            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-violet-900/55 border border-violet-400/35 text-[11px] font-mono-num font-extrabold text-amber-300 shadow-sm">
                <Trophy className="w-3 h-3 text-amber-400 fill-amber-400" />
                <span>{formatCompactNumber(room.heat)}</span>
              </div>

              {/* Room cost / heat progress toward next wealth milestone */}
              {(() => {
                const milestones = [50_000_000, 100_000_000, 200_000_000, 300_000_000, 500_000_000, 1_000_000_000, 10_000_000_000, 100_000_000_000];
                const target = milestones.find((m) => room.heat < m) || milestones[milestones.length - 1];
                const pct = Math.min(100, Math.round((room.heat / target) * 100));
                return (
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/60 border border-emerald-400/35" title={`تكلفة الغرفة ${formatCompactNumber(room.heat)} من ${formatCompactNumber(target)}`}>
                    <span className="text-[10px] font-bold text-emerald-200">تكلفة الغرفة</span>
                    <div className="w-16 h-2 rounded-full bg-slate-900 overflow-hidden">
                      <div className="h-full rounded-full bg-gradient-to-l from-emerald-400 to-lime-300" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-[10px] font-mono-num font-extrabold text-emerald-200">
                      {formatCompactNumber(room.heat)}/{formatCompactNumber(target)}
                    </span>
                  </div>
                );
              })()}

              {/* Live User XP Level Pill */}
              <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/45 border border-violet-400/30">
                <span className="text-[10px] font-mono-num font-extrabold text-amber-200">
                  Lv.{levelProgress.level}
                </span>
                <div className="w-12 h-1.5 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-violet-500 to-blue-400"
                    style={{ width: `${Math.max(8, levelProgress.percent)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Quick Seat Distribution Switcher: 5 | 10 | 15 | 20 */}
            <div
              className="flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-black/45 border border-amber-300/30 backdrop-blur-xs"
              aria-label="توزيع المقاعد الصوتية"
            >
              <span className="text-[9px] text-amber-200/80 font-bold px-1.5 hidden sm:inline">
                المقاعد:
              </span>
              {[5, 10, 15, 20].map((count) => {
                const active = room.totalMics === count;
                const canManageRoom =
                  currentUser.role === 'OWNER' ||
                  currentUser.role === 'SUPERVISOR' ||
                  room.ownerId === currentUser.id;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() => {
                      if (!canManageRoom) {
                        showToast('تغيير توزيع المقاعد مخصص لمالك الغرفة والمشرفين فقط', 'warning');
                        return;
                      }
                      updateRoomSettings(room.id, { totalMics: count });
                      showToast(`تم تعديل توزيع المقاعد إلى ${count} مقعداً`, 'success');
                    }}
                    className={`px-2 py-0.5 rounded-full font-mono-num text-[10px] font-extrabold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-gradient-to-l from-amber-400 to-yellow-300 text-amber-950 shadow-[0_0_10px_rgba(251,191,36,0.55)]'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {count}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  const canManageRoom =
                    currentUser.role === 'OWNER' ||
                    currentUser.role === 'SUPERVISOR' ||
                    room.ownerId === currentUser.id;
                  if (!canManageRoom) {
                    showToast('تخصيص عدد المقاعد مخصص لمالك الغرفة والمشرفين فقط', 'warning');
                    return;
                  }
                  setControlSheet('mics');
                }}
                title="تخصيص عدد المقاعد والزخرفة (1-20)"
                aria-label="تخصيص عدد المقاعد"
                className="w-5 h-5 rounded-full bg-white/10 hover:bg-emerald-500/35 text-amber-200 flex items-center justify-center cursor-pointer transition-colors shrink-0"
              >
                <Mic className="w-2.5 h-2.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {(currentUser.role === 'OWNER' || currentUser.role === 'SUPERVISOR' || room.ownerId === currentUser.id) && (
                <button
                  type="button"
                  onClick={() => setMembersOpen(true)}
                  title="إدارة المشاركين: طرد وحظر"
                  aria-label="إدارة المشاركين"
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-l from-amber-400/90 to-orange-500/90 text-amber-950 text-[11px] font-extrabold cursor-pointer shadow-[0_0_10px_rgba(251,191,36,0.35)]"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>المشاركون</span>
                </button>
              )}

              <div className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-black/45 border border-white/15">
                <img loading="lazy" decoding="async"
                  src={room.ownerAvatar}
                  alt={room.ownerName}
                  referrerPolicy="no-referrer"
                  className="w-4 h-4 sm:w-5 sm:h-5 rounded-full object-cover border border-amber-400"
                />
                <span className="text-[11px] font-mono-num font-bold text-amber-200">
                  {room.listeners}
                </span>
                <span className="inline-flex items-end gap-[1.5px] h-2.5">
                  <span className="w-[2px] h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  <span className="w-[2px] h-2.5 bg-emerald-400 rounded-full" />
                  <span className="w-[2px] h-1 bg-emerald-400 rounded-full animate-pulse" />
                </span>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* CENTRAL COSMIC CIRCULAR STAGE */}
      <main className="room-sleep-stage relative z-10 flex-1 min-h-0 flex flex-col px-3 pt-1 pb-1 sm:pb-2 overflow-hidden">
        {/* VIP Entrance Ribbon displaying configured room welcomeMessage */}
        <AnimatePresence>
          {entryBannerVisible && (
            <motion.div
              initial={{ opacity: 0, x: 90, scale: 0.94 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -90, scale: 0.94 }}
              transition={{ duration: 0.35 }}
              className={`pointer-events-none mx-auto w-full max-w-md mb-1 rounded-full bg-gradient-to-l from-amber-400 via-fuchsia-500 to-violet-700 p-[1.5px] shadow-[0_0_24px_rgba(251,191,36,0.5)] ${
                coinGamesOpen ? 'relative z-[55]' : 'z-30'
              }`}
            >
              <div className="rounded-full bg-[#1B0F2E]/95 px-3.5 py-1 flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-base shrink-0">🏎️</span>
                  <span className="font-display font-extrabold text-amber-200 truncate">
                    {room.welcomeMessage || 'ارحبووو'} · {currentUser.name}
                  </span>
                </div>
                <span className="text-[10px] font-bold text-amber-200 truncate shrink-0">
                  دخل الغرفة
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {entranceEffect && (
            <motion.div
              key={entranceEffect.id}
              initial={{ opacity: 0, y: -24, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -16, scale: 0.94 }}
              transition={{ duration: 0.35 }}
              className={`pointer-events-none mx-auto w-full max-w-md mb-1 rounded-3xl bg-gradient-to-l from-amber-300 via-fuchsia-500 to-violet-700 p-[1.5px] shadow-[0_0_32px_rgba(217,70,239,0.55)] ${coinGamesOpen ? 'relative z-[55]' : 'z-30'}`}
              role="status"
              aria-label={entranceEffect.text}
            >
              <div className="flex items-center gap-3 rounded-3xl bg-[#1B0F2E]/95 px-3.5 py-2.5">
                <motion.img
                  initial={{ scale: 0.5, rotate: -8 }}
                  animate={{ scale: [0.5, 1.18, 1], rotate: 0 }}
                  transition={{ duration: 0.5 }}
                  src={entranceEffect.avatar}
                  alt={entranceEffect.name}
                  referrerPolicy="no-referrer"
                  className="h-12 w-12 shrink-0 rounded-full object-cover ring-[3px] ring-amber-300 shadow-[0_0_18px_rgba(251,191,36,0.8)]"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[10px] font-extrabold text-amber-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>دخولية مرح</span>
                  </div>
                  <div className="truncate text-sm font-display font-extrabold text-white">{entranceEffect.name}</div>
                  <div className="truncate text-[11px] text-violet-200">{entranceEffect.text}</div>
                </div>
                <span className="shrink-0 text-2xl" aria-hidden="true">✨</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Reaction Emoji Pop */}
        <AnimatePresence>
          {floatingEmoji && (
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.6 }}
              animate={{ opacity: 1, y: -12, scale: 1.35 }}
              exit={{ opacity: 0, y: -36, scale: 0.9 }}
              className="pointer-events-none absolute left-1/2 top-1/3 -translate-x-1/2 z-40 text-5xl drop-shadow-2xl"
            >
              {floatingEmoji}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Remote voice streams (server-relayed) — hidden audio elements */}
        {Object.entries(voice.remoteStreams).map(([uid, stream]) => (
          <audio
            key={uid}
            autoPlay
            playsInline
            ref={(el) => {
              if (el && el.srcObject !== stream) el.srcObject = stream;
            }}
            className="hidden"
          />
        ))}

        {/* Gift Animation Overlay Banner */}
        <AnimatePresence>
          {roomGiftAnim && (
            <motion.div
              key={roomGiftAnim.id}
              initial={{ opacity: 0, y: -18, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -14, scale: 0.94 }}
              transition={{ duration: 0.25 }}
              className={`pointer-events-none mx-auto w-full max-w-md rounded-2xl bg-gradient-to-l from-violet-700 via-fuchsia-600 to-amber-500 border border-amber-300/60 p-3 shadow-2xl backdrop-blur-md overflow-hidden mb-2 ${
                coinGamesOpen ? 'relative z-[55]' : 'z-30'
              }`}
            >
              <div className="relative flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <motion.div
                    initial={{ scale: 0.6 }}
                    animate={{ scale: [0.6, 1.15, 1] }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                    className="w-11 h-11 rounded-2xl bg-[#0F0B28] border border-amber-300/60 flex items-center justify-center text-2xl shrink-0"
                  >
                    {roomGiftAnim.giftIcon}
                  </motion.div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold text-amber-200 flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      <span>هدية مستلمة في الغرفة!</span>
                    </div>
                    <div className="text-xs font-display font-bold text-white truncate">
                      {roomGiftAnim.senderName} ← {roomGiftAnim.recipientName}
                    </div>
                    <div className="text-[11px] text-violet-200 truncate">
                      {roomGiftAnim.giftName}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-2 py-0.5 rounded-lg bg-gradient-to-l from-violet-600 to-fuchsia-600 text-white font-mono-num font-extrabold text-xs">
                    ×{roomGiftAnim.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={dismissGiftAnimation}
                    className="pointer-events-auto w-7 h-7 rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
                    aria-label="إغلاق"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col gap-0.5">
        {/* 5-Column Adaptive Golden Throne Seats (compact vertical height on mobile so bottom bar is 100% visible) */}
        <div className="relative mx-auto w-full max-w-[390px] sm:max-w-[500px] py-0.5 shrink-0">
          <div
            className={`grid grid-cols-5 place-items-center ${
              room.seats.length <= 5
                ? 'gap-x-3 gap-y-4 sm:gap-x-5 py-6 sm:py-8'
                : room.seats.length <= 10
                ? 'gap-x-3 gap-y-3 sm:gap-x-4 sm:gap-y-5 py-3 sm:py-4'
                : 'gap-x-2.5 gap-y-2.5 sm:gap-x-4 sm:gap-y-3.5 py-1.5 sm:py-2'
            }`}
          >
            {room.seats.map((seat) => {
              const isOccupied = Boolean(seat.userId);
              const isMeOnSeat = seat.userId === currentUser.id;
              const isSpeakingActive =
                isOccupied &&
                !seat.isMuted &&
                (seat.isSpeaking || (isMeOnSeat && micLevel > 0.08));
              const isOwnerSeat = seat.userId === room.ownerId;
              const seatUser = seat.userId
                ? seatedUsers.find((u) => u.id === seat.userId)
                : null;
              const userLevel = seatUser?.level || 1;
              const seatSvip = seatUser?.svip || 0;
              const vipFrameClass =
                seatSvip >= 3
                  ? 'ring-[3px] ring-fuchsia-400 shadow-[0_0_18px_rgba(232,121,249,0.85)]'
                  : seatSvip >= 1
                    ? 'ring-[3px] ring-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.85)]'
                    : userLevel >= 50
                      ? 'ring-[2.5px] ring-violet-400 shadow-[0_0_12px_rgba(167,139,250,0.7)]'
                      : userLevel >= 20
                        ? 'ring-[2px] ring-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.6)]'
                        : 'ring-[2px] ring-[#E8B54D]/85 shadow-[0_4px_12px_rgba(0,0,0,0.45)]';

              const seatBoxSize =
                room.seats.length <= 5
                  ? 'w-[66px] h-[66px] sm:w-[80px] sm:h-[80px]'
                  : room.seats.length <= 10
                  ? 'w-[60px] h-[60px] sm:w-[72px] sm:h-[72px]'
                  : 'w-[54px] h-[54px] sm:w-[66px] sm:h-[66px]';
              return (
                <button
                  key={seat.seatNumber}
                  type="button"
                  onClick={() => handleSeatClick(seat)}
                  className={`group relative flex flex-col items-center gap-0.5 sm:gap-1 cursor-pointer focus:outline-none ${isOwnerSeat ? 'scale-110 z-10' : ''}`}
                >
                  <div className={`relative ${seatBoxSize} flex items-center justify-center`}>
                    {/* Speaking Aura Pulse Rings */}
                    {isSpeakingActive && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -inset-0.5 rounded-full border-2 border-sky-300/80"
                      />
                    )}

                    {/* Avatar OR Royal Golden Throne Seat */}
                    {isOccupied ? (
                      <div
                        className={`relative z-10 ${seatBoxSize} rounded-full overflow-hidden transition-all flex items-center justify-center bg-gradient-to-br from-violet-600 to-blue-700 ${
                          isSpeakingActive
                            ? 'p-[2.5px] bg-gradient-to-tr from-amber-300 via-sky-300 to-cyan-300 shadow-[0_0_16px_rgba(56,189,248,0.85)]'
                            : vipFrameClass
                        }`}
                      >
                        <span className="absolute inset-0 flex items-center justify-center font-display font-extrabold text-lg text-white">
                          {(seat.userName || '?').trim().charAt(0)}
                        </span>
                        {seat.avatar ? (
                          <img loading="lazy" decoding="async"
                            src={seat.avatar}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="relative w-full h-full object-cover rounded-full"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : null}
                      </div>
                    ) : (
                      <div
                        className={`relative z-10 ${seatBoxSize} rounded-full bg-[radial-gradient(circle_at_32%_26%,_#5B21B6_0%,_#2E1065_55%,_#12082E_100%)] border border-[#E8B54D]/90 ring-1 ring-inset ring-sky-300/20 group-hover:border-[#F5C542] flex items-center justify-center shadow-[0_4px_14px_rgba(0,0,0,0.45)] transition-transform group-hover:scale-105`}
                      >
                        {seat.seatNumber === 1 && !seat.isLocked && (
                          <Crown className="absolute -top-2.5 w-3.5 h-3.5 text-amber-300 fill-amber-300 drop-shadow" />
                        )}
                        {seat.isLocked ? (
                          <Lock className="w-5 h-5 sm:w-6 sm:h-6 text-amber-200" />
                        ) : (
                          <span className="flex items-center justify-center"><Crown className="w-6 h-6 sm:w-7 sm:h-7 text-amber-300 fill-amber-400/90 drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]" /></span>
                        )}
                      </div>
                    )}

                    {/* Mute / Equalizer / Owner Crown Badges */}
                    {isOccupied && seat.isMuted && (
                      <span className="z-20 absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-rose-600 border border-[#03145C] text-white flex items-center justify-center">
                        <MicOff className="w-2.5 h-2.5" />
                      </span>
                    )}

                    {isOccupied && !seat.isMuted && isSpeakingActive && (
                      <span className="z-20 absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-emerald-500 border border-[#03145C] text-white flex items-center justify-center" aria-hidden="true">
                        <Mic className="w-2.5 h-2.5" />
                      </span>
                    )}

                    {isOwnerSeat && (
                      <span className="z-20 absolute -top-1 -left-1 w-4 h-4 rounded-full bg-gradient-to-br from-rose-500 to-pink-500 border border-white/80 text-white flex items-center justify-center shadow">
                        <Crown className="w-2.5 h-2.5 fill-white" />
                      </span>
                    )}
                    {isOccupied && seatSvip > 0 && (
                      <span className="z-20 absolute -top-1.5 -right-1 rounded-full bg-gradient-to-l from-amber-400 to-fuchsia-500 px-1 text-[8px] font-black text-white shadow">
                        SVIP{seatSvip}
                      </span>
                    )}
                    {isOccupied && seatSvip === 0 && userLevel >= 20 && (
                      <span className="z-20 absolute -top-1.5 -right-1 rounded-full bg-violet-600 px-1 text-[8px] font-black text-white shadow">
                        Lv.{userLevel}
                      </span>
                    )}
                  </div>

                  {/* Occupied: name + level only. Empty: golden throne inside + seat number below only — single number, no duplication */}
                  {isOccupied ? (
                    <span
                      className={`text-[10px] sm:text-[11px] font-bold truncate max-w-[66px] leading-tight ${
                        isSpeakingActive ? 'text-amber-200' : 'text-amber-200'
                      }`}
                    >
                      {seat.userName} · {userLevel}
                    </span>
                  ) : (
                    <span className="text-[11px] font-mono-num font-extrabold text-white leading-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]">{seat.seatNumber}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Pre-Sleep 10-Second Calm Warning Banner */}
        <AnimatePresence>
          {sleepCountdownSec !== null && !isSleepMode && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="mx-auto w-full max-w-sm rounded-full bg-[#0A081E]/90 border border-indigo-400/45 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] shadow-lg shrink-0"
            >
              <span className="flex items-center gap-1.5 text-amber-200 font-semibold truncate">
                <Moon className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate">
                  سكون تلقائي لتوفير البطارية خلال{' '}
                  <strong className="font-mono-num text-white">{sleepCountdownSec}</strong> ث
                </span>
              </span>
              <button
                type="button"
                onClick={() => wakeFromSleep(false)}
                className="px-2.5 py-0.5 rounded-full bg-violet-600/70 hover:bg-violet-500 text-white text-[10px] font-bold shrink-0 cursor-pointer"
              >
                إلغاء
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Seat invite banner (invited user accepts via Phase 2 API) */}
        {seatInvite && (
          <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2 rounded-2xl border border-emerald-400/50 bg-emerald-950/85 px-3 py-2 text-[11px] text-emerald-100 shadow-lg shrink-0">
            <span className="flex items-center gap-1.5 font-bold">
              <Mic className="h-4 w-4 text-emerald-300" />
              دُعيت للصعود على المايك (مقعد {seatInvite.seatNumber})
            </span>
            <span className="flex gap-1.5">
              <button
                type="button"
                disabled={seatBusy}
                onClick={async () => {
                  const ok = await seatApi(`/api/rooms/${room.id}/seat/invite/accept`, {}, 'صعدت على المايك 🎤');
                  if (ok) setSeatInvite(null);
                }}
                className="rounded-full bg-emerald-500 px-3 py-1 font-black text-white disabled:opacity-50 cursor-pointer"
              >
                قبول
              </button>
              <button
                type="button"
                onClick={() => setSeatInvite(null)}
                className="rounded-full bg-white/10 px-3 py-1 font-bold text-white cursor-pointer"
              >
                رفض
              </button>
            </span>
          </div>
        )}

        {/* Declared room activity-reward rules + my progress today */}
        {activityInfo?.settings.enabled && (
          <div className="mx-auto w-full max-w-md shrink-0 rounded-2xl border border-amber-300/30 bg-black/45 px-3 py-1.5 text-[11px] text-amber-100">
            <button
              type="button"
              onClick={() => setActivityOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 cursor-pointer"
            >
              <span className="flex items-center gap-1.5 font-black">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                مكافآت نشاط الغرفة اليوم
                {activityInfo.grantedToday > 0 && (
                  <span className="rounded-full bg-amber-400/25 px-2 py-0.5 text-[10px]">
                    استلمت {formatCompactNumber(activityInfo.grantedToday)} <CoinIcon size={12} />
                  </span>
                )}
              </span>
              <ChevronUp className={`h-3.5 w-3.5 transition-transform ${activityOpen ? '' : 'rotate-180'}`} />
            </button>
            {activityOpen && (
              <div className="mt-1.5 space-y-1 leading-relaxed text-amber-50/90">
                {activityInfo.settings.messageThreshold > 0 && (
                  <div className="flex justify-between gap-2">
                    <span>💬 أرسل {activityInfo.settings.messageThreshold} رسالة في هذه الغرفة</span>
                    <span className="font-mono-num">
                      {Math.min(activityInfo.progress?.messages || 0, activityInfo.settings.messageThreshold)}/{activityInfo.settings.messageThreshold}
                      {' '}· +{formatCompactNumber(activityInfo.settings.messageRewardGold)} <CoinIcon size={11} />
                      {activityInfo.progress?.grantedRules.includes('messages') ? ' ✓' : ''}
                    </span>
                  </div>
                )}
                {activityInfo.settings.giftGoldThreshold > 0 && (
                  <div className="flex justify-between gap-2">
                    <span>🎁 أهدِ بقيمة {formatCompactNumber(activityInfo.settings.giftGoldThreshold)} ذهبية في هذه الغرفة</span>
                    <span className="font-mono-num">
                      {formatCompactNumber(Math.min(activityInfo.progress?.giftGold || 0, activityInfo.settings.giftGoldThreshold))}/{formatCompactNumber(activityInfo.settings.giftGoldThreshold)}
                      {' '}· +{formatCompactNumber(activityInfo.settings.giftRewardGold)} <CoinIcon size={11} />
                      {activityInfo.progress?.grantedRules.includes('gifts') ? ' ✓' : ''}
                    </span>
                  </div>
                )}
                {activityInfo.settings.presenceMinutesThreshold > 0 && (
                  <div className="flex justify-between gap-2">
                    <span>⏱️ ابقَ حاضراً {activityInfo.settings.presenceMinutesThreshold} دقيقة موثقة في هذه الغرفة</span>
                    <span className="font-mono-num">
                      {Math.min(activityInfo.progress?.presenceMinutes || 0, activityInfo.settings.presenceMinutesThreshold)}/{activityInfo.settings.presenceMinutesThreshold}
                      {' '}· +{formatCompactNumber(activityInfo.settings.presenceRewardGold)} <CoinIcon size={11} />
                      {activityInfo.progress?.grantedRules.includes('presence') ? ' ✓' : ''}
                    </span>
                  </div>
                )}
                <p className="text-[10px] text-amber-100/60">
                  كل قاعدة مرة واحدة يوميًا لكل غرفة (بتوقيت الرياض)
                  {activityInfo.settings.dailyCapPerUser > 0
                    ? ` · الحد اليومي ${formatCompactNumber(activityInfo.settings.dailyCapPerUser)} ذهبية`
                    : ''}
                  {activityInfo.settings.dailyCapPerRoom > 0
                    ? ` · حد الغرفة ${formatCompactNumber(activityInfo.settings.dailyCapPerRoom)}`
                    : ''}
                  . تُمنح تلقائيًا عبر دفتر القيود.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Side event icons (real destinations) + paid recharge entry */}
        <div className="relative z-20 flex items-center justify-between gap-2 px-0.5">
          <div className="flex flex-row gap-1.5">
            {[
              { label: 'فعاليات', emoji: '🎪', action: () => setToolsOpen(true) },
              { label: 'ألعاب', emoji: '🍊', action: () => { setCoinGame('fruit'); setCoinGamesOpen(true); } },
              { label: 'رسائل', emoji: '💬', action: () => setChatComposerOpen(true) },
              { label: 'شحن', emoji: '🌳', action: () => openWallet('gold') },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                aria-label={item.label}
                title={item.label}
                className="flex h-10 w-10 flex-col items-center justify-center rounded-full border border-amber-300/40 bg-black/40 text-base shadow-lg backdrop-blur-sm cursor-pointer active:scale-95"
              >
                <span aria-hidden="true">{item.emoji}</span>
                <span className="text-[8px] font-black leading-none text-amber-100">{item.label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => openWallet('gold')}
            className="rounded-full border border-amber-300/60 bg-gradient-to-l from-amber-500 to-orange-600 px-3.5 py-2 text-[11px] font-black text-white shadow-lg cursor-pointer active:scale-95"
          >
            <CoinIcon size={15} /> شحن عملات بالدفع
          </button>
        </div>

        {/* BOTTOM SECTION: compact chat (fixed panel, no black void) */}
        <div className="relative shrink-0 flex items-end justify-between gap-2 pt-1.5">
          {/* Chat panel */}
          <div className="relative flex-1 min-w-0 rounded-2xl border border-white/10 bg-black/25 backdrop-blur-[2px] p-2">
            {/* Chat header: tabs + count (tidy pills) */}
            <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-1 rounded-full bg-black/40 p-0.5">
                <button
                  type="button"
                  onClick={() => setChatFilter('all')}
                  className={`rounded-full px-3 py-1 text-[11px] font-display cursor-pointer transition-colors ${chatFilter === 'all' ? 'bg-gradient-to-l from-amber-400 to-rose-400 font-extrabold text-[#2B0B16]' : 'text-white/75 hover:text-white'}`}
                >
                  الكل
                </button>
                <button
                  type="button"
                  onClick={() => setChatFilter('chat')}
                  className={`rounded-full px-3 py-1 text-[11px] font-display cursor-pointer transition-colors ${chatFilter === 'chat' ? 'bg-gradient-to-l from-amber-400 to-rose-400 font-extrabold text-[#2B0B16]' : 'text-white/75 hover:text-white'}`}
                >
                  دردشة
                </button>
              </div>
              <span className="text-[10px] font-mono-num text-slate-300">{filteredMessages.length} رسالة</span>
            </div>

            {/* Feed: fixed height, fills the panel */}
            <div ref={chatFeedRef} className="h-[118px] sm:h-44 overflow-y-auto no-scrollbar space-y-1.5 pl-0.5 pr-0.5 pb-1">
              <div className="flex justify-center">
                <span className="inline-block max-w-full rounded-2xl bg-black/55 border border-white/12 px-3 py-1.5 text-center text-[10px] leading-snug text-slate-100">
                  مرحباً بك في مرح 🎉 غرفة ترفيهية — احترم الجميع، وسيُحظر أي محتوى مسيء في الدردشة.
                </span>
              </div>
              {filteredMessages.length === 0 ? (
                <div className="flex h-full items-center justify-center text-center">
                  <p className="text-[11px] leading-relaxed text-slate-400">ابدأ المحادثة — اكتب رسالة بالأسفل.</p>
                </div>
              ) : (
                filteredMessages.map((msg) => {
                  const mine = String(msg.senderId) === String(currentUser.id);
                  if (msg.type === 'system') {
                    return (
                      <div key={msg.id} className="flex justify-center">
                        <span className="inline-block max-w-full rounded-full bg-black/55 border border-white/12 px-3 py-1 text-center text-[10px] leading-snug text-slate-200">{msg.text}</span>
                      </div>
                    );
                  }
                  return (
                    <div key={msg.id} className={`flex ${mine ? 'justify-start' : 'justify-end'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-2.5 py-1.5 text-[11px] leading-snug ${mine ? 'rounded-es-md bg-gradient-to-l from-violet-600/80 to-blue-600/80 text-white' : 'rounded-ee-md bg-black/55 border border-white/12 text-white'}`}>
                        <span className="flex items-center gap-1.5">
                          <span className="font-bold text-amber-200">{msg.senderName}</span>
                          <span className="rounded bg-white/15 px-1 py-[1px] font-mono-num text-[8.5px] font-bold text-slate-100">Lv.{msg.senderLevel}</span>
                        </span>
                        <span className="mt-0.5 block">{msg.text}</span>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {emojiBarOpen && (
              <div className="absolute inset-x-0 bottom-full z-30 mb-1 flex flex-wrap items-center gap-1 rounded-xl bg-black/85 border border-violet-500/30 p-1.5 shadow-2xl backdrop-blur-sm">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      setFloatingEmoji(em);
                      window.setTimeout(() => setFloatingEmoji(null), 1300);
                      if (room.sendEmojiToChat) sendRoomMessage(room.id, em);
                      setEmojiBarOpen(false);
                    }}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-base hover:bg-white/10 cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

            {/* Composer: always visible and compact */}
            <form onSubmit={handleSendChat} className="mt-1.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEmojiBarOpen((v) => !v)}
                aria-label="الرموز التعبيرية"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full cursor-pointer ${emojiBarOpen ? 'bg-violet-600 text-white' : 'bg-white/10 text-slate-200'}`}
              >
                <Smile className="h-4 w-4" />
              </button>
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                maxLength={500}
                placeholder="اكتب رسالتك في الغرفة..."
                className="h-9 min-w-0 flex-1 rounded-full bg-black/60 border border-white/15 px-3.5 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                aria-label="إرسال"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-l from-amber-400 via-rose-400 to-violet-500 text-white cursor-pointer shadow-[0_0_14px_rgba(244,114,182,0.35)]"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>

        </div>

        </div>
        {/* Music sheet: tidy bottom sheet opened from "أدوات الحفلة" (stays mounted so playback continues when closed) */}
        <div
          className={`fixed inset-0 z-[70] ${musicPanelOpen ? '' : 'pointer-events-none'}`}
          aria-hidden={!musicPanelOpen}
          // Slice 23: stays mounted for playback, but when closed its
          // controls must leave the tab order / accessibility tree.
          inert={!musicPanelOpen}
        >
          <button
            type="button"
            aria-label="إغلاق مشغل الموسيقى"
            tabIndex={musicPanelOpen ? 0 : -1}
            onClick={() => setMusicPanelOpen(false)}
            className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${musicPanelOpen ? 'opacity-100' : 'opacity-0'}`}
          />
          <div
            ref={musicTrapRef}
            role="dialog"
            aria-modal="true"
            aria-label="مشغل الموسيقى"
            className={`absolute inset-x-0 bottom-0 mx-auto w-full max-w-xl rounded-t-3xl border-t border-violet-300/30 bg-gradient-to-b from-[#1B1450] to-[#0A0828] px-4 pt-2 pb-[max(16px,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(124,58,237,0.35)] transition-transform duration-300 ease-out ${musicPanelOpen ? 'translate-y-0' : 'translate-y-full'}`}
          >
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" />
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-extrabold text-white">
                <Disc3 className="h-4 w-4 text-violet-300" />
                مشغل الموسيقى
              </span>
              <button
                type="button"
                onClick={() => setMusicPanelOpen(false)}
                aria-label="إغلاق مشغل الموسيقى"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white cursor-pointer active:scale-95"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <RoomAudioPicker
              onFileSelected={(name) =>
                sendRoomMessage(room.id, `🎵 شغّل ملفًا صوتيًا في الغرفة: ${name}`)
              }
            />
            <div className="mt-3 max-h-[45vh] overflow-y-auto rounded-2xl bg-white/5 p-3 text-right" dir="rtl">
              <div className="mb-2 flex items-center gap-2 text-sm font-extrabold text-white">
                <Moon className="h-4 w-4 text-amber-300" /> سهرة الغرفة وطلبات الأغاني
              </div>
              {room.scheduledNight ? (
                <p className="mb-2 rounded-xl bg-amber-400/15 px-3 py-2 text-xs font-bold text-amber-200">
                  🌙 {room.scheduledNight.title} — {new Date(room.scheduledNight.startsAt).toLocaleString('ar-SA')}
                  <span className="block text-[11px] text-amber-200/70">يصل تذكير داخل التطبيق لصاحب الغرفة ومتابعيها قبلها بـ15 دقيقة وعند بدئها.</span>
                </p>
              ) : (
                <p className="mb-2 text-xs text-white/60">لا سهرة مجدولة بعد.</p>
              )}
              {(room.ownerId === currentUser.id || currentUser.role === 'OWNER') && (
                <div className="mb-3 grid grid-cols-[1fr_auto] gap-2">
                  <input value={nightTitle} onChange={(e) => setNightTitle(e.target.value)} placeholder="عنوان السهرة" className="min-h-[44px] rounded-xl bg-black/30 px-3 text-sm text-white placeholder:text-white/40" />
                  <input type="datetime-local" value={nightWhen} onChange={(e) => setNightWhen(e.target.value)} className="min-h-[44px] rounded-xl bg-black/30 px-2 text-xs text-white" />
                  <button type="button" className="col-span-2 min-h-[44px] rounded-xl bg-amber-400 font-extrabold text-black active:scale-95"
                    onClick={() => void seatApi(`/api/rooms/${encodeURIComponent(room.id)}/scheduled-night`, { title: nightTitle, startsAt: nightWhen ? new Date(nightWhen).getTime() : 0 }, 'تمت جدولة السهرة 🌙')}>
                    جدولة السهرة
                  </button>
                </div>
              )}
              <div className="mb-3 rounded-xl bg-black/25 px-3 py-2">
                <div className="mb-1 flex items-center justify-between text-xs font-extrabold text-white">
                  <span>🎯 هدف هدايا الغرفة</span>
                  {room.giftGoal ? (
                    <span className="font-mono-num text-amber-300">{room.giftGoal.progressGold.toLocaleString('en-US')} / {room.giftGoal.targetGold.toLocaleString('en-US')}</span>
                  ) : (
                    <span className="text-white/50">لا هدف بعد</span>
                  )}
                </div>
                {room.giftGoal && (
                  <div className="h-2.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={Math.min(100, Math.floor((room.giftGoal.progressGold / room.giftGoal.targetGold) * 100))} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full rounded-full bg-gradient-to-l from-amber-300 to-violet-500 transition-all" style={{ width: `${Math.min(100, (room.giftGoal.progressGold / room.giftGoal.targetGold) * 100)}%` }} />
                  </div>
                )}
                {room.giftGoal?.celebratedAt && <p className="mt-1 text-[11px] font-bold text-emerald-300">🎉 اكتمل الهدف — شكراً لكل من أهدى!</p>}
                {(room.ownerId === currentUser.id || currentUser.role === 'OWNER') && (
                  <div className="mt-2 flex gap-2">
                    <input value={goalTarget} onChange={(e) => setGoalTarget(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="هدف بالذهبيات، مثال 1000000" className="min-h-[44px] flex-1 rounded-xl bg-black/30 px-3 text-sm text-white placeholder:text-white/40" />
                    <button type="button" className="min-h-[44px] rounded-xl bg-amber-400 px-4 font-extrabold text-black active:scale-95"
                      onClick={() => void seatApi(`/api/rooms/${encodeURIComponent(room.id)}/gift-goal`, { targetGold: Number(goalTarget || 0) }, 'تم تعيين هدف الهدايا 🎯')}>
                      تعيين
                    </button>
                  </div>
                )}
              </div>
              <div className="mb-2 flex gap-2">
                <input value={songTitle} onChange={(e) => setSongTitle(e.target.value)} placeholder="اطلب أغنية…" className="min-h-[44px] flex-1 rounded-xl bg-black/30 px-3 text-sm text-white placeholder:text-white/40" />
                <button type="button" className="min-h-[44px] rounded-xl bg-violet-500 px-4 font-extrabold text-white active:scale-95"
                  onClick={() => { void seatApi(`/api/rooms/${encodeURIComponent(room.id)}/song-requests`, { title: songTitle }, 'أُضيف طلب الأغنية 🎵'); setSongTitle(''); }}>
                  اطلب
                </button>
              </div>
              <ul className="space-y-1.5">
                {[...(room.songRequests || [])].filter((r) => !r.played).sort((a, b) => b.votes.length - a.votes.length).map((r) => (
                  <li key={r.id} className="flex items-center gap-2 rounded-xl bg-black/25 px-3 py-2 text-xs text-white">
                    <span className="flex-1 font-bold">🎵 {r.title} <span className="text-white/50">— {r.requestedByName}</span></span>
                    <button type="button" aria-label={`صوّت لأغنية ${r.title}`} className={`min-h-[36px] rounded-lg px-2 font-extrabold active:scale-95 ${r.votes.includes(currentUser.id) ? 'bg-amber-400 text-black' : 'bg-white/10 text-white'}`}
                      onClick={() => void seatApi(`/api/rooms/${encodeURIComponent(room.id)}/song-requests/${encodeURIComponent(r.id)}/vote`, {}, 'تم التصويت')}>
                      👍 {r.votes.length}
                    </button>
                    {(room.ownerId === currentUser.id || currentUser.role === 'OWNER') && (
                      <button type="button" className="min-h-[36px] rounded-lg bg-emerald-500/80 px-2 font-extrabold text-white active:scale-95"
                        onClick={() => void seatApi(`/api/rooms/${encodeURIComponent(room.id)}/song-requests/${encodeURIComponent(r.id)}/played`, {}, 'تم تعليمها كمُشغّلة')}>
                        شُغّلت
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {/* BOTTOM ROOM ACTION BAR (Balanced 7-column equal-spacing responsive dock) */}
        <nav
          aria-label="أدوات التحكم بالغرفة"
          className="relative z-40 shrink-0 mt-1 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] border-t border-white/15 bg-[#050B2E]/95 rounded-t-2xl"
        >
          <div className="mx-auto w-full max-w-xl rounded-2xl bg-black/25 backdrop-blur-sm border border-white/10 px-1.5 py-1 sm:px-3 sm:py-1.5 grid grid-cols-7 items-center gap-1 sm:gap-2">
            {/* 1. الميكروفون (Voice / Seat Mic Control) */}
            <button
              type="button"
              onClick={() => {
                if (mySeat) {
                  toggleMuteSeat(room.id, mySeat.seatNumber);
                } else {
                  const firstEmpty = room.seats.find((s) => !s.userId && !s.isLocked);
                  if (firstEmpty) toggleSeatInRoom(room.id, firstEmpty.seatNumber);
                }
              }}
              title={
                micStatus === 'active'
                  ? 'الميكروفون الحقيقي نشط'
                  : micStatus === 'denied'
                  ? 'صلاحية المايك مرفوضة من المتصفح'
                  : mySeat
                  ? mySeat.isMuted
                    ? 'فتح المايك'
                    : 'كتم المايك'
                  : 'صعود على المايك'
              }
              aria-label={mySeat ? (mySeat.isMuted ? 'فتح المايك' : 'كتم المايك') : 'صعود على المايك'}
              className="group w-full min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 transition-transform active:scale-95"
            >
              <span
                className={`relative w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 min-[400px]:w-11 min-[400px]:h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center transition-all ${
                  mySeat?.isMuted
                    ? 'p-[2px] shadow-[0_0_14px_rgba(168,85,247,0.45)]'
                    : 'bg-gradient-to-br from-[#5DA8FF] via-[#6F7BFF] to-[#8E52FF] group-hover:brightness-110 text-white shadow-[0_0_16px_rgba(111,123,255,0.62)]'
                }`}
              >
                {mySeat?.isMuted ? (
                  <>
                    <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full overflow-hidden">
                      <span className="absolute -inset-1/2 animate-white-purple-ring" />
                    </span>
                    <span className="relative z-10 w-full h-full rounded-full bg-[#2B2C34] group-hover:bg-[#353742] text-slate-100 flex items-center justify-center transition-colors">
                      <MicOff className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
                    </span>
                  </>
                ) : (
                  <Mic className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
                )}
                {(micStatus === 'active' || (mySeat && !mySeat.isMuted)) && (
                  <span className="z-20 absolute -top-0.5 -right-0.5 w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-[#00DF76] border-2 border-[#080B1C]" />
                )}
              </span>
            </button>

            {/* 2. كتابة رسالة (Chat Composer) */}
            <button
              type="button"
              onClick={() => {
                setEmojiBarOpen(false);
                setChatComposerOpen((v) => !v);
              }}
              title="كتابة رسالة"
              aria-label="كتابة رسالة"
              className="group w-full min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 transition-transform active:scale-95"
            >
              <span className="relative w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 min-[400px]:w-11 min-[400px]:h-11 sm:w-12 sm:h-12 rounded-full p-[2px] overflow-hidden flex items-center justify-center shadow-[0_0_14px_rgba(168,85,247,0.42)]">
                <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
                <span
                  className={`relative z-10 w-full h-full rounded-full flex items-center justify-center transition-colors ${
                    chatComposerOpen
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#2B2C34] group-hover:bg-[#353742] text-white'
                  }`}
                >
                  <MessageCircle className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
                </span>
              </span>
            </button>

            {/* 3. الرموز التعبيرية (Emoji Strip) */}
            <button
              type="button"
              onClick={() => {
                setChatComposerOpen(false);
                setEmojiBarOpen((v) => !v);
              }}
              title="الرموز التعبيرية"
              aria-label="الرموز التعبيرية"
              className="group w-full min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 transition-transform active:scale-95"
            >
              <span className="relative w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 min-[400px]:w-11 min-[400px]:h-11 sm:w-12 sm:h-12 rounded-full p-[2px] overflow-hidden flex items-center justify-center shadow-[0_0_14px_rgba(168,85,247,0.42)]">
                <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
                <span
                  className={`relative z-10 w-full h-full rounded-full flex items-center justify-center transition-colors ${
                    emojiBarOpen
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#2B2C34] group-hover:bg-[#353742] text-white'
                  }`}
                >
                  <Smile className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
                </span>
              </span>
            </button>

            {/* 4. أدوات الحفلة (Center Hub) */}
            <button
              type="button"
              onClick={() => setToolsOpen(true)}
              title="أدوات الحفلة"
              aria-label="أدوات الحفلة"
              className="group w-full min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 transition-transform active:scale-95"
            >
              <span className="relative w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 min-[400px]:w-11 min-[400px]:h-11 sm:w-12 sm:h-12 rounded-full p-[2px] overflow-hidden flex items-center justify-center shadow-[0_0_14px_rgba(168,85,247,0.45)]">
                <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
                <span className="relative z-10 w-full h-full rounded-full bg-[#2B2C34] group-hover:bg-[#353742] text-white flex items-center justify-center transition-colors">
                  <LayoutGrid className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
                </span>
              </span>
            </button>

            {/* 5. المؤثرات الملكية (Royal Effects) */}
            <button
              type="button"
              onClick={() => triggerRoyalDragon(currentUser.name)}
              title="المؤثرات الملكية"
              aria-label="المؤثرات الملكية"
              className="group w-full min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 transition-transform active:scale-95"
            >
              <span className="w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 min-[400px]:w-11 min-[400px]:h-11 sm:w-12 sm:h-12 rounded-full bg-gradient-to-br from-[#B04BFF] to-[#7D2AE8] group-hover:brightness-110 text-white flex items-center justify-center shadow-[0_0_15px_rgba(168,85,247,0.52)] transition-all">
                <Wand2 className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
              </span>
            </button>

            {/* 6. ألعاب الغرفة — زر يد التحكم الأصفر: فواكه الحظ وعجلة المائدة فقط */}
            <button
              type="button"
              onClick={() => { setCoinGame('fruit'); setCoinGamesOpen(true); }}
              title="فواكه الحظ وعجلة المائدة"
              aria-label="فواكه الحظ وعجلة المائدة"
              className="group w-full min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 transition-transform active:scale-95"
            >
              <span className="w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 min-[400px]:w-11 min-[400px]:h-11 sm:w-12 sm:h-12 rounded-full bg-gradient-to-b from-[#FFD83B] to-[#FF8C00] group-hover:brightness-110 text-[#3B1900] flex items-center justify-center shadow-[0_0_15px_rgba(255,153,0,0.45)] transition-all">
                <Gamepad2 className="w-[19px] h-[19px] sm:w-6 sm:h-6" />
              </span>
            </button>

            {/* 7. صندوق الهدايا (Gift Drawer) */}
            <button
              type="button"
              onClick={() => setGiftDrawerOpen(true)}
              title="فتح صندوق الهدايا"
              aria-label="فتح صندوق الهدايا"
              className="group w-full min-h-[44px] flex items-center justify-center rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 transition-transform active:scale-95"
            >
              <span className="w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 min-[400px]:w-11 min-[400px]:h-11 sm:w-12 sm:h-12 rounded-full bg-gradient-to-b from-[#44F29F] via-[#1FD97F] to-[#00BA63] group-hover:brightness-110 text-white flex items-center justify-center shadow-[0_0_18px_rgba(31,217,127,0.62)] transition-all">
                <Gift className="w-[19px] h-[19px] sm:w-6 sm:h-6" />
              </span>
            </button>
          </div>
        </nav>
      </main>

      {/* PARTY TOOLS BOTTOM SHEET (أدوات الحفلة) */}
      <AnimatePresence>
        {toolsOpen && (
          <div className="absolute inset-0 z-40 flex items-end bg-black/60 backdrop-blur-[2px]">
            <div className="absolute inset-0" onClick={() => setToolsOpen(false)} />
            <motion.div
              initial={{ y: 260 }}
              animate={{ y: 0 }}
              exit={{ y: 260 }}
              className="relative z-10 w-full rounded-t-3xl p-[2.5px] overflow-hidden shadow-[0_-14px_48px_rgba(168,85,247,0.58)]"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-purple-glow-ring" />
              <div className="relative z-10 max-h-[78dvh] overflow-y-auto rounded-t-[21px] bg-gradient-to-b from-[#4C1D95] via-[#3730A3] to-[#0369A1] px-4 pt-3 pb-6 space-y-3.5">
                {/* Drag handle bar */}
                <div className="w-10 h-1 rounded-full bg-violet-300/35 mx-auto" />

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="relative w-7 h-7 rounded-xl p-[1.5px] overflow-hidden flex items-center justify-center shrink-0">
                      <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
                      <span className="relative z-10 w-full h-full rounded-[10px] bg-[#291952] text-violet-200 flex items-center justify-center">
                        <Wand2 className="w-3.5 h-3.5" />
                      </span>
                    </span>
                    <h2 className="text-base font-display font-extrabold text-white">الألعاب والأدوات</h2>
                  </div>

                  <button
                    type="button"
                    onClick={() => setToolsOpen(false)}
                    aria-label="إغلاق أدوات الحفلة"
                    className="group relative w-9 h-9 rounded-full p-[1.5px] overflow-hidden flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                  >
                    <span aria-hidden="true" className="pointer-events-none absolute -inset-1/2 animate-white-purple-ring" />
                    <span className="relative z-10 w-full h-full rounded-full bg-[#241645] group-hover:bg-rose-600/80 text-white flex items-center justify-center transition-colors">
                      <X className="w-4 h-4" />
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-2.5 text-center">
                  {[
                    { id: 'coin-fruit', label: 'فواكه الحظ', bg: 'from-pink-500 to-rose-700', icon: Dices },
                    { id: 'coin-wheel', label: 'عجلة المائدة', bg: 'from-purple-600 to-indigo-800', icon: Sparkles },
                    { id: 'room-settings', label: 'تحكم الغرفة', bg: 'from-emerald-500 to-teal-700', icon: Settings },
                    { id: 'dice', label: `نرد (×${room.diceCount ?? 1})`, bg: 'from-amber-400 to-orange-600', icon: Dices },
                    ...(isApprovedAgent
                      ? [{ id: 'agency', label: 'شحن الوكالة', bg: 'from-emerald-400 to-emerald-700', icon: CoinToolIcon }]
                      : []),
                    { id: 'gather', label: 'جمع', bg: 'from-teal-400 to-cyan-700', icon: Flag },
                    { id: 'broadcast', label: 'البث', bg: 'from-sky-400 to-blue-700', icon: Megaphone },
                    { id: 'pk', label: 'PK', bg: 'from-violet-500 via-fuchsia-500 to-rose-500', icon: Swords },
                    { id: 'pk-room', label: 'PK الغرفة', bg: 'from-indigo-500 via-purple-600 to-pink-600', icon: Shield },
                    { id: 'music', label: 'موسيقى', bg: 'from-[#3B1778] to-[#1D0B42]', isVinyl: true, icon: Disc3 },
                    { id: 'treasure', label: 'كنز', bg: 'from-rose-500 to-pink-700', icon: Gift },
                    { id: 'clean', label: 'ينظف', bg: 'from-cyan-500 to-indigo-700', icon: Trash2 },
                    { id: 'themes', label: 'الخلفيات', bg: 'from-violet-500 to-purple-800', icon: Palette },
                    { id: 'mics', label: 'المايكات', bg: 'from-fuchsia-500 to-purple-800', icon: Mic },
                    { id: 'wallet', label: 'المحفظة', bg: 'from-amber-500 to-purple-800', icon: Wallet },
                    { id: 'calc', label: 'الحاسبة', bg: 'from-orange-500 to-rose-600', icon: Calculator },
                    { id: 'sleep', label: 'سكون الشاشة', bg: 'from-indigo-700 to-slate-950', icon: Moon },
                  ].map((tool) => {
                    const Icon = tool.icon;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => handleToolAction(tool.id)}
                        className="group flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.1] border border-violet-300/12 py-2.5 px-1 cursor-pointer transition-colors duration-150 active:scale-[0.97]"
                      >
                        <span
                          className={`relative w-13 h-13 rounded-2xl p-[2px] overflow-hidden flex items-center justify-center group-hover:scale-105 transition-transform duration-150 ${
                            (tool as { image?: string }).image
                              ? 'animate-soft-white-glow bg-white/15'
                              : 'shadow-[0_6px_18px_rgba(139,92,246,0.38)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none absolute -inset-1/2 ${
                              (tool as { image?: string }).image ? 'animate-soft-white-ring' : 'animate-white-purple-ring'
                            }`}
                          />
                          {(tool as { image?: string }).image ? (
                            <span className={`relative z-10 w-full h-full rounded-[13px] bg-gradient-to-br ${tool.bg} overflow-hidden flex items-center justify-center`}>
                              <img loading="lazy" decoding="async"
                                src={(tool as { image?: string }).image}
                                alt={tool.label}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover scale-[1.12]"
                              />
                            </span>
                          ) : tool.isVinyl ? (
                            <span className={`relative z-10 w-full h-full rounded-[14px] bg-gradient-to-br ${tool.bg} flex items-center justify-center shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]`}>
                              <svg viewBox="0 0 36 36" className="w-8 h-8" aria-hidden="true">
                                <circle cx="17" cy="18" r="12.5" fill="#F8FAFC" stroke="#E9D5FF" strokeWidth="1.5" />
                                <circle cx="17" cy="18" r="9" fill="none" stroke="#CBD5E1" strokeWidth="0.9" />
                                <circle cx="17" cy="18" r="5" fill="#7C3AED" />
                                <circle cx="17" cy="18" r="1.7" fill="#FFFFFF" />
                                <path d="M27.5 8.5 L27.5 18.5 L23 22" fill="none" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                                <circle cx="27.5" cy="8.5" r="2" fill="#C4B5FD" stroke="#FFFFFF" strokeWidth="0.8" />
                              </svg>
                            </span>
                          ) : (
                            <span
                              className={`relative z-10 w-full h-full rounded-[14px] bg-gradient-to-br ${tool.bg} text-white flex items-center justify-center shadow-[inset_0_1px_1px_rgba(255,255,255,0.35)]`}
                            >
                              {Icon && <Icon className="w-6 h-6 drop-shadow-sm" />}
                            </span>
                          )}
                        </span>
                        <span className="text-[11px] font-bold text-violet-100 whitespace-nowrap truncate max-w-full">
                          {tool.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* SCREENSHOT 5: ROOM GIFT DRAWER */}
      <AnimatePresence>
        {giftDrawerOpen && (
          <div className="absolute inset-0 z-40 flex items-end bg-black/55 backdrop-blur-[2px]">
            <div className="absolute inset-0" onClick={() => setGiftDrawerOpen(false)} />
            <motion.div
              initial={{ y: 320 }}
              animate={{ y: 0 }}
              exit={{ y: 320 }}
              className="relative z-10 w-full rounded-t-3xl bg-[#1D1B27] border-t border-white/10 p-4 space-y-3"
            >
              {/* Top row: Gold balance + < الشحن */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openWallet('gold')}
                  className="flex items-center gap-1 text-xs font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>الشحن</span>
                </button>

                <div className="flex items-center gap-1.5 font-mono-num font-extrabold text-sm text-white">
                  <span>{formatFullGold(currentUser.gold)}</span>
<CoinIcon size={20} />
                </div>
              </div>

              {/* Category Tabs + Backpack */}
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2 overflow-x-auto no-scrollbar">
                <div className="flex items-center gap-4">
                  {GIFT_CATEGORIES.map((cat) => {
                    const active = activeGiftCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveGiftCategory(cat)}
                        className={`text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer pb-1 ${
                          active
                            ? 'text-white font-extrabold border-b-2 border-white'
                            : 'text-slate-400 font-medium'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => showToast(`لديك ${currentUser.ownedEntries.length} مقتنيات في الحقيبة`, 'info')}
                  aria-label="الحقيبة"
                  className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                >
                  <Backpack className="w-4 h-4" />
                </button>
              </div>

              {/* 4-Col Gift Grid */}
              <div className="grid grid-cols-4 gap-2 max-h-60 overflow-y-auto py-1">
                {activeCategoryGifts.map((gift) => {
                  const selected = chosenGift.id === gift.id;
                  return (
                    <button
                      key={gift.id}
                      type="button"
                      onClick={() => setSelectedGiftId(gift.id)}
                      className={`relative rounded-2xl p-2 text-center transition-all cursor-pointer ${
                        selected
                          ? 'bg-[#262335] border-2 border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.3)]'
                          : 'bg-[#252233]/75 border border-transparent hover:border-white/20'
                      }`}
                    >
                      {gift.badge === '3D' && (
                        <span className="absolute top-1.5 right-1.5 px-1 py-[1px] rounded bg-amber-300 text-[#3F2000] text-[9px] font-black">
                          3D
                        </span>
                      )}
                      {gift.badge === 'magic' && (
                        <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded bg-emerald-500 text-white text-[9px] flex items-center justify-center">
                          🪄
                        </span>
                      )}

                      <div className="text-3xl my-1.5">{gift.icon}</div>
                      <div className="text-[11px] font-bold text-white truncate">{gift.name}</div>
                      <div className="text-[10px] font-mono-num text-amber-300 mt-0.5 flex items-center justify-center gap-0.5">
                        <span>{gift.costGold.toLocaleString('en-US')}</span>
                        <CoinIcon size={11} />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Bottom Recipient + Quantity + Green الإهداء Button */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      sendRoomGift(room.id, chosenGift.id, effectiveRecipientId, giftQuantity)
                    }
                    className="h-10 px-5 rounded-full bg-gradient-to-l from-emerald-500 to-green-500 hover:from-emerald-400 hover:to-green-400 text-white font-extrabold text-xs sm:text-sm cursor-pointer shrink-0 shadow-md"
                  >
                    الإهداء
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const idx = GIFT_QUANTITIES.indexOf(giftQuantity);
                      setGiftQuantity(GIFT_QUANTITIES[(idx + 1) % GIFT_QUANTITIES.length]);
                    }}
                    className="h-10 px-3 rounded-full bg-[#2A2738] border border-emerald-400/50 text-white text-xs font-mono-num font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <span>^</span>
                    <span>{giftQuantity}</span>
                  </button>
                </div>

                <select
                  value={effectiveRecipientId}
                  onChange={(e) => setSelectedRecipientId(e.target.value)}
                  className="h-10 px-3 rounded-full bg-[#2A2738] border border-white/15 text-xs text-white focus:outline-none max-w-[165px]"
                >
                  <option value="all-mic" className="bg-[#1D1B27]">
                    الإهداء إلى: كل الجالسين على المايك
                  </option>
                  {recipientCandidates.map((cand) => (
                    <option key={cand.id} value={cand.id} className="bg-[#1D1B27]">
                      الإهداء إلى: {cand.name}
                    </option>
                  ))}
                </select>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* SCREENSHOT 9: IN-ROOM USER PROFILE CARD POPUP */}
      <AnimatePresence>
        {inspectedUser && (
          <UserProfileCard
            user={inspectedUser}
            ownedRooms={inspectedOwnedRooms}
            isSelf={inspectedUser.id === currentUser.id}
            isFollowing={(followedUserIds ?? []).includes(inspectedUser.id)}
            onClose={() => setInspectedUser(null)}
            onFollow={() => toggleFollowUser(inspectedUser.id)}
            onChat={() => {
              setInspectedUser(null);
              minimizeRoom();
              setActiveTab('messages');
            }}
            onGift={() => {
              setSelectedRecipientId(inspectedUser.id);
              setInspectedUser(null);
              setGiftDrawerOpen(true);
            }}
            onMention={() => {
              const name = inspectedUser.name;
              setChatInput((prev) => (prev ? `${prev} ` : '') + `@${name} `);
              setChatComposerOpen(true);
              setInspectedUser(null);
              showToast(`أضيفت الإشارة @${name} إلى رسالة الغرفة`, 'info');
            }}
            onLike={() => showToast(`أرسلت إعجابًا إلى ${inspectedUser.name} ❤️`, 'success')}
            onMicToggle={() => {
              const seat = room.seats.find((x) => x.userId === inspectedUser.id);
              if (seat && seat.userId === currentUser.id) {
                toggleSeatInRoom(room.id, seat.seatNumber);
              } else {
                showToast(`تمت دعوة ${inspectedUser.name} للبقاء على المنصة`, 'info');
              }
              setInspectedUser(null);
            }}
            onMuteToggle={() => {
              const seat = room.seats.find((x) => x.userId === inspectedUser.id);
              if (seat) {
                toggleMuteSeat(room.id, seat.seatNumber);
                showToast(`تم تبديل كتم المايك لـ ${inspectedUser.name}`, 'info');
              }
              setInspectedUser(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* Calculator Mini Modal */}
      {calculatorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div ref={calculatorTrapRef} role="dialog" aria-modal="true" aria-label="حاسبة حرارة الغرفة والذهب" className="w-full max-w-xs rounded-3xl bg-[#1D1B27] border border-violet-500/40 p-5 space-y-3 text-white">
            <div className="flex items-center justify-between">
              <span className="text-sm font-display font-bold flex items-center gap-1.5">
                <Award className="w-4 h-4 text-amber-400" />
                <span>حاسبة حرارة الغرفة والذهب</span>
              </span>
              <button
                type="button"
                onClick={() => setCalculatorOpen(false)}
                aria-label="إغلاق الحاسبة"
                className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block text-xs text-slate-300">أدخل مبلغ الذهب:</label>
            <input
              type="number"
              value={calcExpr}
              onChange={(e) => setCalcExpr(e.target.value)}
              className="w-full h-11 px-3 rounded-xl bg-black/50 border border-violet-400/40 font-mono-num text-white focus:outline-none"
            />
            <div className="rounded-xl bg-violet-500/20 border border-violet-400/30 p-3 text-xs space-y-1 font-mono-num">
              <div>الحرارة المكتسبة: +{((Number(calcExpr) || 0) * 10).toLocaleString('en-US')}</div>
              <div>نقاط الخبرة (XP): +{Math.max(10, Math.floor((Number(calcExpr) || 0) / 100)).toLocaleString('en-US')}</div>
            </div>
          </div>
        </div>
      )}

      {/* Brief Room Joining Loader (Videos 1 & 2) */}
      <AnimatePresence>
        {joiningRoom && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px]"
          >
            <div className="rounded-2xl bg-white text-slate-800 px-6 py-5 shadow-2xl flex flex-col items-center gap-3">
              <span className="w-8 h-8 rounded-full border-3 border-violet-600 border-t-transparent animate-spin" />
              <span className="text-xs font-display font-extrabold">الانضمام إلى الغرفة ...</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {coinEverOpened && (
        <Suspense fallback={<GameModalLoading />}>
          <CoinGamesPanelLazy open={coinGamesOpen} initialGame={coinGame} onClose={() => setCoinGamesOpen(false)} />
        </Suspense>
      )}
      {/* Room Quick Menu, Mic Count & Decoration, Themes & 16-Control Settings Panel */}
      {entryDenied && room && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-6" dir="rtl">
          <div ref={entryDeniedTrapRef} role="alertdialog" aria-modal="true" aria-label="تعذر دخول الغرفة" className="w-full max-w-sm rounded-3xl border border-rose-400/40 bg-gradient-to-b from-[#1B0F2E] to-[#0A0618] p-6 text-center shadow-2xl">
            <Shield className="mx-auto mb-3 h-10 w-10 text-rose-300" />
            <h2 className="text-base font-display font-extrabold text-white">
              {entryDenied === 'banned' ? 'تم حظرك من هذه الغرفة' : 'تم إخراجك من هذه الغرفة'}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {entryDenied === 'banned'
                ? 'قرر مالك الغرفة حظرك. لن تستطيع الدخول حتى يرفع الحظر عنك من قائمة الحظر.'
                : 'أخرجك مالك الغرفة الآن. يمكنك العودة لاحقًا.'}
            </p>
            <button
              type="button"
              onClick={() => setActiveRoomId(null)}
              className="mt-4 min-h-[44px] rounded-full bg-white/10 px-5 text-xs font-bold text-white cursor-pointer"
            >
              خروج
            </button>
          </div>
        </div>
      )}
      {membersOpen && room && <RoomMembersSheet room={room} onClose={() => setMembersOpen(false)} />}
      <RoomSettingsModal
        room={room}
        sheet={controlSheet}
        onChangeSheet={setControlSheet}
        onOpenInsight={(drawer) => setRoomInsightDrawer(drawer)}
        onPreviewSleep={triggerManualSleep}
        onClose={() => setControlSheet('none')}
      />

      {/* Spacious Slide-Up Sheet for Real-Time Recharts Engagement & Active Hosts */}
      <AnimatePresence>
        {roomInsightDrawer !== 'none' && (
          <div className="absolute inset-0 z-40 flex items-end bg-black/60 backdrop-blur-[2px]">
            <div
              className="absolute inset-0"
              onClick={() => setRoomInsightDrawer('none')}
              aria-hidden="true"
            />
            <motion.div
              initial={{ y: 260, opacity: 0.5 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 260, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 28 }}
              className="relative z-10 w-full rounded-t-3xl p-[2px] overflow-hidden shadow-[0_-14px_48px_rgba(99,102,241,0.52)]"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1/2 animate-purple-blue-ring"
              />
              <div className="relative z-10 max-h-[78dvh] overflow-y-auto no-scrollbar rounded-t-[22px] bg-gradient-to-b from-[#170F3C] via-[#0F0C2E] to-[#080922] px-4 pt-3 pb-6 space-y-3">
                <div className="w-10 h-1 rounded-full bg-indigo-300/35 mx-auto" />
                <ActiveHostsPanel
                  room={room}
                  onInspectHost={(u) => setInspectedUser(u)}
                  onClose={() => setRoomInsightDrawer('none')}
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Auto-Sleep Battery-Saving OLED Dimming Overlay */}
      <AnimatePresence>
        {isSleepMode && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
            onClick={() => wakeFromSleep(true)}
            role="button"
            tabIndex={0}
            aria-label="إيقاظ الغرفة من وضع السكون التلقائي"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                wakeFromSleep(true);
              }
            }}
            className="absolute inset-0 z-50 bg-[#020108]/88 backdrop-blur-[2px] flex flex-col items-center justify-center p-6 text-center cursor-pointer select-none"
          >
            <div className="max-w-xs w-full space-y-5 flex flex-col items-center">
              <div className="w-16 h-16 rounded-full bg-indigo-950/60 border border-indigo-400/25 flex items-center justify-center text-indigo-200/80">
                <Moon className="w-8 h-8" />
              </div>

              <div className="space-y-1.5">
                <div className="text-base font-display font-extrabold text-slate-200">
                  وضع السكون التلقائي لتوفير البطارية
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  تم تعتيم الشاشة وتخفيف إضاءة الأيقونات بعد هدوء الصوت، والغرفة لا تزال متصلة في الخلفية.
                </p>
              </div>

              <div className="px-4 py-2 rounded-2xl bg-white/[0.04] border border-white/10 text-xs text-slate-300 space-y-1">
                <div className="font-bold text-slate-200 truncate max-w-[230px]">{room.title}</div>
                <div className="font-mono-num text-[11px] text-amber-200/80">
                  مدة السكون: {formatTimer(silenceSeconds)}
                </div>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  wakeFromSleep(true);
                }}
                className="min-h-[48px] px-7 rounded-full bg-violet-600/35 hover:bg-violet-600/55 border border-violet-300/35 text-slate-100 font-display font-bold text-sm transition-colors cursor-pointer"
              >
                إيقاظ الغرفة واستعادة السطوع
              </button>

              <p className="text-[11px] text-slate-500">
                المس الشاشة في أي مكان أو تحدث عبر المايك للاستيقاظ التلقائي
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Seat management sheet (room managers only; Phase 2 API) */}
      {canManageSeats && seatManageNumber !== null && (() => {
        const seat = room.seats.find((x) => x.seatNumber === seatManageNumber);
        if (!seat) return null;
        const isProtectedSeat = seat.userId === room.ownerId || seat.userId === '900';
        return (
          <div className="fixed inset-0 z-[70] flex items-end bg-black/60 backdrop-blur-sm" dir="rtl">
            <button type="button" aria-label="إغلاق" className="absolute inset-0" onClick={() => setSeatManageNumber(null)} />
            <div ref={seatManageTrapRef} role="dialog" aria-modal="true" aria-label="إدارة المقعد" className="relative z-10 w-full rounded-t-3xl border-t border-white/10 bg-[#1D1B27] p-4 text-white space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-black">
                  <Mic className="h-4 w-4 text-amber-300" />
                  إدارة المقعد {seat.seatNumber}
                  {seat.userId ? ` · ${seat.userName || ''}` : seat.isLocked ? ' · مقفل' : ' · فارغ'}
                  {seat.forceMuted ? ' · مكتوم إجباريًا' : seat.isMuted && seat.userId ? ' · مكتوم' : ''}
                </h3>
                <button type="button" onClick={() => setSeatManageNumber(null)} className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 cursor-pointer" aria-label="إغلاق">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {seat.userId && !isProtectedSeat && (
                  <button
                    type="button"
                    disabled={seatBusy}
                    onClick={async () => {
                      const muted = !seat.forceMuted;
                      const ok = await seatApi(
                        `/api/rooms/${room.id}/mute`,
                        { seatNumber: seat.seatNumber, muted },
                        muted ? 'تم الكتم الإجباري 🔇' : 'رُفع الكتم الإجباري 🎤'
                      );
                      if (ok) setSeatManageNumber(null);
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-2xl bg-rose-600/80 px-3 py-2.5 text-xs font-black disabled:opacity-50 cursor-pointer"
                  >
                    {seat.forceMuted ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                    {seat.forceMuted ? 'إلغاء الكتم الإجباري' : 'كتم إجباري'}
                  </button>
                )}
                {seat.userId && !isProtectedSeat && (
                  <button
                    type="button"
                    disabled={seatBusy}
                    onClick={async () => {
                      const ok = await seatApi(
                        `/api/rooms/${room.id}/seat/remove`,
                        { userId: seat.userId },
                        'أُنزل من المايك'
                      );
                      if (ok) setSeatManageNumber(null);
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-2xl bg-slate-600/80 px-3 py-2.5 text-xs font-black disabled:opacity-50 cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4 rotate-180" /> إزالة من المايك
                  </button>
                )}
                <button
                  type="button"
                  disabled={seatBusy}
                  onClick={async () => {
                    const locked = !seat.isLocked;
                    const ok = await seatApi(
                      `/api/rooms/${room.id}/seat/lock`,
                      { seatNumber: seat.seatNumber, locked },
                      locked ? 'قُفل المقعد 🔒' : 'فُتح قفل المقعد 🔓'
                    );
                    if (ok) setSeatManageNumber(null);
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-2xl bg-violet-600/80 px-3 py-2.5 text-xs font-black disabled:opacity-50 cursor-pointer"
                >
                  {seat.isLocked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                  {seat.isLocked ? 'فتح المقعد' : 'قفل المقعد'}
                </button>
                {!seat.userId && !seat.isLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      toggleSeatInRoom(room.id, seat.seatNumber);
                      setSeatManageNumber(null);
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-600/80 px-3 py-2.5 text-xs font-black cursor-pointer"
                  >
                    <Mic className="h-4 w-4" /> الجلوس هنا
                  </button>
                )}
                {seat.userId && (
                  <button
                    type="button"
                    onClick={() => {
                      const found = seatedUsers.find((u) => u.id === seat.userId);
                      if (found) setInspectedUser(found);
                      setSeatManageNumber(null);
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-2xl bg-white/10 px-3 py-2.5 text-xs font-black cursor-pointer"
                  >
                    <Users className="h-4 w-4" /> عرض الملف
                  </button>
                )}
              </div>
              {isProtectedSeat && seat.userId && (
                <p className="text-[11px] text-slate-400">مقعد مالك الغرفة/المنصة محمي من الكتم والإزالة.</p>
              )}

              {!seat.userId && !seat.isLocked && (
                <div className="space-y-2">
                  <div className="text-xs font-black text-slate-200">دعوة مستخدم للصعود على هذا المقعد</div>
                  <input
                    value={inviteSearch}
                    onChange={(e) => setInviteSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو المعرف..."
                    aria-label="بحث عن مستخدم لدعوته إلى المقعد"
                    inputMode="search"
                    className="h-11 w-full rounded-xl bg-black/50 px-3 text-xs text-white placeholder:text-slate-300 focus:outline-none focus:ring-1 focus:ring-amber-400"
                  />
                  <div className="max-h-44 space-y-1 overflow-y-auto">
                    {inviteCandidates.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        disabled={seatBusy}
                        onClick={async () => {
                          const ok = await seatApi(
                            `/api/rooms/${room.id}/seat/invite`,
                            { userId: u.id, seatNumber: seat.seatNumber },
                            `أُرسلت دعوة المايك إلى ${u.name} 🎤`
                          );
                          if (ok) setSeatManageNumber(null);
                        }}
                        className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-white/5 px-3 text-xs font-bold hover:bg-white/10 disabled:opacity-50 cursor-pointer"
                      >
                        <span>{u.name} <span className="text-slate-400">ID:{u.id} · Lv.{u.level}</span></span>
                        <span className="flex items-center gap-1 text-emerald-300"><UserPlus className="h-3.5 w-3.5" /> دعوة</span>
                      </button>
                    ))}
                    {inviteCandidates.length === 0 && (
                      <p role="status" className="py-2 text-center text-[11px] text-slate-300">{inviteSearch.trim() ? `لا نتائج لبحث «${inviteSearch.trim()}»` : 'لا مستخدمون متاحون للدعوة'}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      <InviteFriendsModal
        open={inviteModalOpen}
        roomId={room.id}
        roomTitle={room.title}
        onClose={() => setInviteModalOpen(false)}
      />
    </div>
  );
};
