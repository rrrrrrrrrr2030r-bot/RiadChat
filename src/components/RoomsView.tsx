import React, { useEffect, useMemo, useState } from 'react';
import CoinIcon from './CoinIcon';
import { ArrowDownAZ, Bell, BellRing, ChevronDown, ChevronUp, Crown, Flame, Gift, Lock, Plus, Radio, Search, Share2, Sparkles, Trophy, Wrench, X } from 'lucide-react';
import { shallowEqual, shallowListEqual, useAppSelector } from '../context/AppContext';
import { UserRole, VoiceRoom } from '../types';
import { formatCompactNumber } from '../utils/format';
import { prefetchRoomCovers } from '../utils/roomCoverCache';
import { matchesSearch } from '../utils/searchText';
import { CachedRoomCover } from './CachedRoomCover';
import { InviteFriendsModal } from './InviteFriendsModal';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { handleTabListKeyDown } from '../utils/a11y';
import { isTestRoomTitle, publicDisplayName, publicRoomTitle } from '../utils/publicDisplay';

type TopFeedFilter = 'recommended' | 'activity' | 'new' | 'country';

const TOP_FEED_TABS: Array<{ id: TopFeedFilter; label: string }> = [
  { id: 'recommended', label: 'لك' },
  { id: 'activity', label: 'النشاط' },
  { id: 'new', label: 'جديد' },
  { id: 'country', label: 'البلد' },
];
type SubFeedFilter = 'recent' | 'following' | 'join';

const COUNTRIES = [
  { name: 'الكل', flag: '🌍' },
  { name: 'اليمن', flag: '🇾🇪' },
  { name: 'السعودية', flag: '🇸🇦' },
  { name: 'قطر', flag: '🇶🇦' },
  { name: 'عُمان', flag: '🇴🇲' },
  { name: 'الإمارات', flag: '🇦🇪' },
];

const CATEGORIES: Array<VoiceRoom['category']> = ['ترفيه', 'طرب', 'مسابقات', 'دردشة'];

const EqualizerBars: React.FC = () => (
  <span className="inline-flex items-end gap-[2px] h-3" aria-hidden="true">
    <span className="w-[2.5px] h-2 rounded-full bg-emerald-500 animate-pulse" />
    <span className="w-[2.5px] h-3 rounded-full bg-emerald-500" />
    <span className="w-[2.5px] h-1.5 rounded-full bg-emerald-400 animate-pulse" />
  </span>
);

const WealthCrestBadge: React.FC<{ label: string }> = ({ label }) => (
  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-l from-amber-500 via-yellow-400 to-amber-500 border border-amber-200 text-[#4A2500] text-[10px] font-mono-num font-black shadow-xs shrink-0">
    <Crown className="w-2.5 h-2.5 fill-amber-700 text-amber-800" />
    <span>{label}</span>
  </span>
);

const RoomCupBadge: React.FC<{ heat: number }> = ({ heat }) => (
  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200/90 text-amber-800 text-[10px] font-mono-num font-extrabold shrink-0">
    <Trophy className="w-2.5 h-2.5 text-amber-500 fill-amber-400" />
    <span>{formatCompactNumber(heat)}</span>
  </span>
);

const GoldenEliteBadge: React.FC<{
  label?: string;
  compact?: boolean;
  glowing?: boolean;
}> = ({ label = 'نخبة ذهبية', compact = false, glowing = false }) => (
  <span
    className={`group/elite golden-elite-badge inline-flex items-center gap-1 rounded-full border border-[#FEF08A]/95 text-[#3B1D00] font-display font-black whitespace-nowrap shrink-0 ${
      compact ? 'px-2 py-[1.5px] text-[9.5px]' : 'px-2.5 py-0.5 text-[10.5px]'
    } ${glowing ? 'animate-golden-elite-badge' : ''}`}
  >
    <Crown
      className={`relative z-10 ${compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} fill-[#78350F] text-[#78350F] shrink-0 transition-transform duration-200 group-hover/elite:scale-110 group-hover/elite:drop-shadow-[0_0_6px_rgba(255,255,255,0.95)]`}
    />
    <span className="relative z-10 drop-shadow-[0_1px_0_rgba(255,251,235,0.55)]">{label}</span>
  </span>
);

function getHostEliteLabel(role?: UserRole): string {
  if (role === 'OWNER') return 'تاج النخبة';
  if (role === 'AGENCY_AGENT') return 'نخبة الترفيه';
  if (role === 'HOST') return 'نجم الغرفة';
  if (role === 'SUPERVISOR') return 'وسام الإشراف';
  return 'نخبة ذهبية';
}

// Slice 44: feed card row — only the room fields the feed renders
// or gates entry on, plus the occupied-seat avatar stack (first 5)
// and count. Room messages/background/theme/settings changes no
// longer wake the feed; heat/listeners/seats still do, as rendered.
type RoomCard = Pick<
  VoiceRoom,
  | 'id' | 'title' | 'ownerId' | 'ownerName' | 'ownerAvatar'
  | 'coverImage' | 'country' | 'flag' | 'category' | 'description'
  | 'password' | 'hasPassword' | 'membersOnlyEntry' | 'bannedUserIds'
  | 'heat' | 'listeners' | 'totalMics' | 'wealthBadge' | 'isLocked'
  | 'isPinned' | 'isLive' | 'jetCount' | 'createdAt'
> & {
  occupiedSeats: Array<{ seatNumber: number; avatar: string | null; userName: string | null }>;
  occupiedCount: number;
};

function roomCardsEqual(a: RoomCard[], b: RoomCard[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as unknown as Record<string, unknown>;
    const y = b[i] as unknown as Record<string, unknown>;
    for (const key of Object.keys(x)) {
      if (key === 'occupiedSeats' || key === 'bannedUserIds') {
        if (!shallowListEqual(x[key], y[key])) return false;
      } else if (!Object.is(x[key], y[key])) return false;
    }
  }
  return true;
}

export const RoomsView: React.FC = () => {
  // Slice 44: the feed no longer selects whole rooms/users/hosts
  // sections. It selects card rows (rendered + entry-gate fields),
  // owner roles for the elite badge, and — only while the gifters
  // leaderboard tab is open — gifter rows. A room message, a user
  // balance/followers change, or a hosts change no longer wakes it.
  const [lbCategory, setLbCategory] = useState<'hosts' | 'gifters'>('hosts');
  const [lbSort, setLbSort] = useState<'metric' | 'alpha-desc'>('metric');
  const [lbExpanded, setLbExpanded] = useState(false);
  const rooms = useAppSelector(
    (app): RoomCard[] =>
      app.state.rooms.map((room) => {
        const occupied = room.seats.filter((seat) => Boolean(seat.userId));
        return {
          id: room.id,
          title: room.title,
          ownerId: room.ownerId,
          ownerName: room.ownerName,
          ownerAvatar: room.ownerAvatar,
          coverImage: room.coverImage,
          country: room.country,
          flag: room.flag,
          category: room.category,
          description: room.description,
          password: room.password,
          hasPassword: room.hasPassword,
          membersOnlyEntry: room.membersOnlyEntry,
          bannedUserIds: room.bannedUserIds,
          heat: room.heat,
          listeners: room.listeners,
          totalMics: room.totalMics,
          wealthBadge: room.wealthBadge,
          isLocked: room.isLocked,
          isPinned: room.isPinned,
          isLive: room.isLive,
          jetCount: room.jetCount,
          createdAt: room.createdAt,
          occupiedSeats: occupied.slice(0, 5).map((seat) => ({
            seatNumber: seat.seatNumber,
            avatar: seat.avatar,
            userName: seat.userName,
          })),
          occupiedCount: occupied.length,
        };
      }),
    roomCardsEqual
  );
  const ownerRoles = useAppSelector(
    (app) => {
      const ownerIds = new Set(app.state.rooms.map((room) => room.ownerId));
      return app.state.users
        .filter((u) => ownerIds.has(u.id))
        .map((u) => ({ id: u.id, role: u.role }));
    },
    shallowListEqual
  );
  const gifterRows = useAppSelector(
    (app) => {
      if (lbCategory !== 'gifters') return [];
      const firstOwnedRoomId = new Map<string, string>();
      for (const room of app.state.rooms) {
        if (!firstOwnedRoomId.has(room.ownerId)) {
          firstOwnedRoomId.set(room.ownerId, room.id);
        }
      }
      const firstRoomId = app.state.rooms[0]?.id;
      return app.state.users.map((u) => ({
        id: u.id,
        name: u.name,
        avatar: u.avatar,
        flag: u.flag,
        level: u.level,
        role: u.role,
        giftedGold: u.giftedGold ?? 0,
        roomId: firstOwnedRoomId.get(u.id) || firstRoomId,
      }));
    },
    shallowListEqual
  );
  const {
    maintenanceMode,
    currentUser,
    isApprovedAgent,
    setActiveRoomId,
    setActiveTab,
    openWallet,
    createVoiceRoom,
    verifyRoomPassword,
    followedRoomIds,
    toggleFollowRoom,
    showToast,
  } = useAppSelector(
    (app) => ({
      maintenanceMode: app.state.maintenanceMode,
      currentUser: app.currentUser,
      isApprovedAgent: app.isApprovedAgent,
      setActiveRoomId: app.setActiveRoomId,
      setActiveTab: app.setActiveTab,
      openWallet: app.openWallet,
      createVoiceRoom: app.createVoiceRoom,
      verifyRoomPassword: app.verifyRoomPassword,
      followedRoomIds: app.followedRoomIds,
      toggleFollowRoom: app.toggleFollowRoom,
      showToast: app.showToast,
    }),
    shallowEqual
  );
  const [topFilter, setTopFilter] = useState<TopFeedFilter>('recommended');
  const [subFilter, setSubFilter] = useState<SubFeedFilter>('recent');
  const [selectedCountry, setSelectedCountry] = useState('الكل');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [passwordRoomTarget, setPasswordRoomTarget] = useState<RoomCard | null>(null);
  const [passwordAttempt, setPasswordAttempt] = useState('');
  const createTrapRef = useFocusTrap(createOpen, () => setCreateOpen(false));
  const passwordTrapRef = useFocusTrap(Boolean(passwordRoomTarget), () =>
    setPasswordRoomTarget(null)
  );

  const [newTitle, setNewTitle] = useState('');
  const [newCountry, setNewCountry] = useState(COUNTRIES[1]);
  const [newCat, setNewCat] = useState<VoiceRoom['category']>('دردشة');
  const [newDesc, setNewDesc] = useState('');

  const leaderboardItems = useMemo(() => {
    if (lbCategory === 'hosts') {
      const items = rooms.filter((room) => !isTestRoomTitle(room.title) && room.heat > 0).map((room) => ({
        id: room.id,
        name: publicRoomTitle(room.title),
        avatar: room.ownerAvatar,
        flag: room.flag || '🇸🇦',
        level: 1,
        role: 'USER' as const,
        metric: room.heat,
        subLabel: `${room.listeners} مستمع · حرارة ${formatCompactNumber(room.heat)}`,
        roomId: room.id,
      }));
      return items.sort((a, b) =>
        lbSort === 'alpha-desc'
          ? b.name.localeCompare(a.name, 'ar')
          : b.metric - a.metric
      );
    }

    const gifterItems = gifterRows.filter((u) => !isTestRoomTitle(u.name) && u.giftedGold > 0).map((u) => ({
      id: u.id,
      name: publicDisplayName(u.name),
      avatar: u.avatar,
      flag: u.flag,
      level: u.level,
      role: u.role,
      metric: u.giftedGold,
      subLabel: `ID:${u.id} · Lv.${u.level}`,
      roomId: u.roomId,
    }));
    return gifterItems.sort((a, b) =>
      lbSort === 'alpha-desc'
        ? b.name.localeCompare(a.name, 'ar')
        : b.metric - a.metric
    );
  }, [lbCategory, lbSort, gifterRows, rooms]);

  const handleEnterRoom = (room: RoomCard) => {
    if (currentUser.isBanned && !currentUser.isAdmin) {
      showToast('عذراً، حسابك مقيد حالياً — يمكنك التبديل لحساب آخر أو فك الحظر من الإدارة', 'error');
      return;
    }
    if (room.bannedUserIds?.includes(currentUser.id) && currentUser.role !== 'OWNER') {
      showToast('عذراً، حسابك محظور من دخول هذه الغرفة', 'error');
      return;
    }
    if (maintenanceMode && !currentUser.isAdmin) {
      showToast('عذراً، الغرف الصوتية متوقفة مؤقتاً بسبب وضع الصيانة العامة', 'warning');
      return;
    }
    if (room.membersOnlyEntry && currentUser.role === 'USER' && room.ownerId !== currentUser.id) {
      showToast('هذه الغرفة مخصصة للأعضاء فقط حسب إعدادات الغرفة', 'warning');
      return;
    }
    if ((room.hasPassword || room.password) && currentUser.role !== 'OWNER' && room.ownerId !== currentUser.id) {
      setPasswordAttempt('');
      setPasswordRoomTarget(room);
      return;
    }
    if (room.isLocked && room.ownerId !== currentUser.id) {
      showToast('تم الدخول للغرفة بصلاحية المراقبة والاستماع', 'info');
    }
    setActiveRoomId(room.id);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordRoomTarget) return;
    const result = await verifyRoomPassword(passwordRoomTarget.id, passwordAttempt.trim());
    if (result.ok) {
      const targetId = passwordRoomTarget.id;
      setPasswordRoomTarget(null);
      setPasswordAttempt('');
      setActiveRoomId(targetId);
      showToast('تم فتح قفل الغرفة بنجاح', 'success');
    } else {
      showToast(result.error || 'كلمة مرور الغرفة غير صحيحة', 'error');
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (currentUser.isBanned) {
      showToast('عذراً، حسابك مقيد حالياً من إنشاء غرف جديدة', 'error');
      return;
    }
    if (!newTitle.trim()) {
      showToast('يرجى إدخال اسم الغرفة الصوتية', 'warning');
      return;
    }
    createVoiceRoom(newTitle, newCountry.name, newCountry.flag, newCat, newDesc);
    setNewTitle('');
    setNewDesc('');
    setCreateOpen(false);
  };

  // Slice 36: memoized so unrelated state broadcasts (which now keep
  // unchanged room references via structural sharing) do not refilter
  // and resort the whole feed on every render.
  const pinnedRoom = useMemo(
    () => rooms.find((r) => r.isPinned && !isTestRoomTitle(r.title)) || rooms.find((r) => !isTestRoomTitle(r.title)) || rooms[0],
    [rooms]
  );

  const feedRooms = useMemo(() => rooms
    .filter((room) => {
      if (isTestRoomTitle(room.title) && room.ownerId !== currentUser.id) return false;
      if (pinnedRoom && room.id === pinnedRoom.id && topFilter === 'recommended' && !searchQuery.trim()) {
        return false;
      }
      if (dismissedIds.includes(room.id)) return false;
      if (topFilter === 'country' && selectedCountry !== 'الكل' && room.country !== selectedCountry) {
        return false;
      }
      if (subFilter === 'following') {
        if (followedRoomIds.length > 0) {
          if (!followedRoomIds.includes(room.id) && room.ownerId !== currentUser.id) {
            return false;
          }
        } else if (room.ownerId !== currentUser.id && room.listeners === 0) {
          return false;
        }
      }
      if (subFilter === 'join') {
        const occupied = room.occupiedCount;
        if (occupied >= room.totalMics) return false;
      }
      // Slice 21: Arabic-normalized search (ة/ه, إ/ا, تشكيل, أرقام عربية)
      // over title/owner/room ID/owner ID/description/country/category.
      return matchesSearch(searchQuery, [
        room.title, publicRoomTitle(room.title), room.ownerName, room.id, room.ownerId,
        room.description, room.country, room.category,
      ]);
    })
    .sort((a, b) => {
      if (currentUser.svip >= 5) {
        const aMine = a.ownerId === currentUser.id ? 1 : 0;
        const bMine = b.ownerId === currentUser.id ? 1 : 0;
        if (aMine !== bMine) return bMine - aMine;
      }
      if (topFilter === 'activity') return b.heat - a.heat;
      if (topFilter === 'new') return (b.createdAt || 0) - (a.createdAt || 0);
      return 0;
    }), [
    rooms, pinnedRoom, topFilter, searchQuery, dismissedIds,
    selectedCountry, subFilter, followedRoomIds,
    currentUser.id, currentUser.svip,
  ]);

  const ownerRoleById = useMemo(
    () => new Map(ownerRoles.map((u) => [u.id, u.role])),
    [ownerRoles]
  );

  // Prefetch pinned room + visible room covers into IndexedDB (24h TTL, 60-image LRU)
  const coverPrefetchKey = useMemo(() => {
    const urls: string[] = [];
    if (pinnedRoom) {
      urls.push(pinnedRoom.coverImage || pinnedRoom.ownerAvatar);
    }
    for (const room of feedRooms) {
      urls.push(room.coverImage || room.ownerAvatar);
    }
    return urls.filter(Boolean).join('|');
  }, [pinnedRoom, feedRooms]);

  useEffect(() => {
    if (!coverPrefetchKey) return;
    prefetchRoomCovers(coverPrefetchKey.split('|'));
  }, [coverPrefetchKey]);

  return (
    <div className="space-y-4 pb-6 w-full max-w-full overflow-x-hidden box-border">
      {/* Marah violet/gold discovery header */}
      <div className="mx-0 -mt-5 -mx-3 sm:-mx-6 px-3 sm:px-5 pt-3 sm:pt-4 pb-4 sm:pb-5 bg-gradient-to-b from-[#241257] via-[#17103A] to-transparent text-white rounded-b-[1.75rem] border-b border-amber-300/20 w-full max-w-full box-border">
        <div className="max-w-3xl mx-auto space-y-4">
          {/* Top Navigation Tabs Row */}
          <div className="flex items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="تصنيف الغرف"
              className="flex flex-1 min-w-0 items-center justify-between gap-2 sm:gap-7 overflow-x-auto no-scrollbar"
              onKeyDown={(e) =>
                handleTabListKeyDown(
                  e,
                  TOP_FEED_TABS.findIndex((t) => t.id === topFilter),
                  TOP_FEED_TABS.length,
                  (i) => setTopFilter(TOP_FEED_TABS[i].id),
                  (i) => document.getElementById(`rooms-tab-${TOP_FEED_TABS[i].id}`)?.focus()
                )
              }
            >
              {TOP_FEED_TABS.map((tab) => {
                const active = topFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`rooms-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls="rooms-feed-panel"
                    tabIndex={active ? 0 : -1}
                    onClick={() => setTopFilter(tab.id)}
                    className={`flex min-h-[44px] items-center whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                      active
                        ? 'text-base sm:text-xl font-display font-extrabold text-white'
                        : 'text-[13px] sm:text-base font-display font-semibold text-violet-100 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setInviteModalOpen(true)}
                aria-label="دعوة الأصدقاء"
                title="إنشاء ومشاركة رابط دعوة للأصدقاء"
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full p-[1.5px] bg-gradient-to-tr from-violet-500 via-white to-amber-400 shadow-[0_3px_12px_rgba(124,58,237,0.25)] cursor-pointer transition-transform hover:scale-105"
              >
                <span className="w-full h-full rounded-full bg-white/10 hover:bg-white/20 text-amber-200 border border-amber-300/30 flex items-center justify-center transition-colors">
                  <Share2 className="w-4 h-4" />
                </span>
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                aria-label="إنشاء غرفة جديدة"
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full p-[1.5px] bg-gradient-to-tr from-violet-600 via-white to-purple-500 shadow-[0_3px_12px_rgba(124,58,237,0.25)] cursor-pointer transition-transform hover:scale-105"
              >
                <span className="w-full h-full rounded-full bg-white/10 hover:bg-white/20 text-amber-200 border border-amber-300/30 flex items-center justify-center transition-colors">
                  <Plus className="w-4.5 h-4.5" />
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                aria-label="بحث في الغرف"
                aria-expanded={searchOpen}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full p-[1.5px] bg-gradient-to-tr from-violet-600 via-white to-purple-500 shadow-[0_3px_12px_rgba(124,58,237,0.25)] cursor-pointer transition-transform hover:scale-105"
              >
                <span className="w-full h-full rounded-full bg-white/10 hover:bg-white/20 text-amber-200 border border-amber-300/30 flex items-center justify-center transition-colors">
                  <Search className="w-4.5 h-4.5" />
                </span>
              </button>
            </div>
          </div>

          {/* Expandable Search Input */}
          {searchOpen && (
            <div className="relative">
              <Search className="w-4 h-4 text-violet-200/60 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم الغرفة أو المالك أو رقم ID..."
                aria-label="بحث في الغرف بالاسم أو المالك أو الرقم"
                inputMode="search"
                className="w-full h-11 pr-10 pl-12 rounded-2xl bg-white/10 border border-violet-300/30 text-sm text-white placeholder:text-violet-200/60 focus:outline-none focus:border-violet-500 shadow-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="absolute left-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-violet-200/80 hover:text-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {/* Country Filter Chips when البلد is selected */}
          {topFilter === 'country' && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {COUNTRIES.map((c) => {
                const active = selectedCountry === c.name;
                return (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => setSelectedCountry(c.name)}
                    aria-pressed={active}
                    className={`flex min-h-[44px] items-center px-3.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-violet-700 text-white shadow-xs'
                        : 'bg-white/10 text-violet-100 border border-violet-300/25 hover:border-amber-300/50'
                    }`}
                  >
                    {c.flag} {c.name}
                  </button>
                );
              })}
            </div>
          )}

          {/* Pinned Hero Room Card with balanced spacing and Golden Elite Host Badge */}
          {pinnedRoom && topFilter === 'recommended' && !searchQuery.trim() && (() => {
            const pinnedOwnerRole = ownerRoleById.get(pinnedRoom.ownerId);
            return (
              <article
                onClick={() => handleEnterRoom(pinnedRoom)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleEnterRoom(pinnedRoom);
                  }
                }}
                className="marah-card hover:border-amber-300/50 p-3.5 sm:p-4 flex items-stretch justify-between gap-3.5 shadow-[0_6px_20px_rgba(15,23,42,0.06)] transition-all cursor-pointer"
              >
                {/* Right side (RTL): Square cover image cached in IndexedDB */}
                <div className="relative w-24 h-24 rounded-2xl overflow-hidden shrink-0 bg-slate-900 shadow-xs">
                  <CachedRoomCover
                    src={pinnedRoom.coverImage}
                    fallbackSrc={pinnedRoom.ownerAvatar}
                    alt={publicRoomTitle(pinnedRoom.title)}
                    priority
                    className="w-full h-full object-cover"
                  />
                </div>

                {/* Center info */}
                <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5 gap-1.5">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h2 className="text-sm sm:text-base font-display font-extrabold text-white leading-snug truncate">
                          {publicRoomTitle(pinnedRoom.title)}
                        </h2>
                        {pinnedRoom.isLive && (
                          <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[9.5px] font-extrabold inline-flex items-center gap-0.5 shrink-0">
                            <Radio className="w-2.5 h-2.5" />
                            <span>مباشر</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void toggleFollowRoom(pinnedRoom.id);
                          }}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                            followedRoomIds.includes(pinnedRoom.id)
                              ? 'bg-amber-400/20 border-amber-300/60 text-amber-200 hover:bg-amber-400/30'
                              : 'bg-white/10 border-violet-300/25 text-violet-200/80 hover:bg-white/15 hover:border-amber-300/50 hover:text-amber-200'
                          }`}
                        >
                          {followedRoomIds.includes(pinnedRoom.id) ? (
                            <>
                              <BellRing className="w-3 h-3 shrink-0" />
                              <span>مُتابَع</span>
                            </>
                          ) : (
                            <>
                              <Bell className="w-3 h-3 shrink-0" />
                              <span>متابعة</span>
                            </>
                          )}
                        </button>
                        {(pinnedRoom.jetCount || 0) > 0 && (
                          <span className="text-base shrink-0" title="طائرة ملكية">
                            ✈️
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Host Name + Golden Elite Badge */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-violet-100 truncate max-w-[130px]">
                        {pinnedRoom.ownerName}
                      </span>
                      <GoldenEliteBadge label={getHostEliteLabel(pinnedOwnerRole)} compact />
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm leading-none shrink-0">{pinnedRoom.flag}</span>
                      {pinnedRoom.wealthBadge ? (
                        <WealthCrestBadge label={pinnedRoom.wealthBadge} />
                      ) : (
                        <RoomCupBadge heat={pinnedRoom.heat} />
                      )}
                      <span className="text-xs text-violet-200/80 leading-relaxed line-clamp-2 break-words">
                        {publicDisplayName(pinnedRoom.description)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-mono-num font-bold text-violet-100">
                      <EqualizerBars />
                      <span>{pinnedRoom.listeners}</span>
                    </div>
                    <span className="text-[10.5px] font-bold text-violet-800 bg-violet-50 border border-violet-200 px-2.5 py-0.5 rounded-full">
                      غرفة مثبّتة
                    </span>
                  </div>
                </div>
              </article>
            );
          })()}

          {/* Live Global Leaderboard Card with Glowing Golden Shimmer for Icons & Names */}
          <section className="rounded-3xl bg-gradient-to-br from-[#24104F] via-[#17103A] to-[#120B33] border border-amber-300/45 p-3 sm:p-4 text-white shadow-[0_10px_32px_rgba(67,56,202,0.32)] space-y-3.5 overflow-hidden box-border max-w-full">
            <div className="flex flex-col sm:flex-row flex-wrap items-start sm:items-center justify-between gap-2.5 min-w-0 w-full max-w-full">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-300 via-yellow-400 to-orange-500 text-amber-950 flex items-center justify-center shadow-[0_0_20px_rgba(251,191,36,0.85)] animate-golden-icon-glow shrink-0">
                  <Crown className="w-4.5 h-4.5 fill-amber-800" />
                </span>
                <div>
                  <h2 className="text-sm sm:text-base font-display font-extrabold flex flex-wrap items-center gap-1.5 leading-snug">
                    <span className="text-amber-200">لوحة المتصدرين الحية</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/40 text-emerald-200 text-[9.5px] font-bold">
                      مباشر
                    </span>
                  </h2>
                  <p className="text-[11px] leading-relaxed text-violet-100">
                    أنشط غرف الترفيه وأكرم المهدين في الهدايا والفعاليات
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap max-w-full min-w-0">
                <button
                  type="button"
                  onClick={() =>
                    setLbSort((s) => (s === 'metric' ? 'alpha-desc' : 'metric'))
                  }
                  className={`px-3 py-1.5 rounded-full border text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-all ${
                    lbSort === 'alpha-desc'
                      ? 'bg-amber-400 text-amber-950 border-yellow-200 shadow-[0_0_12px_rgba(251,191,36,0.6)]'
                      : 'bg-white/10 hover:bg-white/15 text-violet-100 border-white/20'
                  }`}
                  title="تبديل الترتيب التنازلي للأسماء (ي - أ / Z-A)"
                >
                  <ArrowDownAZ className="w-3.5 h-3.5" />
                  <span>{lbSort === 'alpha-desc' ? 'تنازلي (ي-أ)' : 'الأعلى نقاطاً'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setLbExpanded((v) => !v)}
                  className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <span>{lbExpanded ? 'تصغير' : 'عرض الكل'}</span>
                  {lbExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Category Tabs */}
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-black/30 p-1.5 border border-white/10 items-stretch">
              <button
                type="button"
                onClick={() => setLbCategory('hosts')}
                className={`py-2 px-2 min-h-[44px] h-full rounded-xl text-[11px] sm:text-xs font-display font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                  lbCategory === 'hosts'
                    ? 'bg-gradient-to-l from-violet-600 to-blue-500 text-white shadow-md'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Flame className="w-3.5 h-3.5 text-amber-300 animate-golden-icon-glow" />
                <span className="leading-tight text-center">أنشط غرف الترفيه</span>
              </button>
              <button
                type="button"
                onClick={() => setLbCategory('gifters')}
                className={`py-2 px-2 min-h-[44px] h-full rounded-xl text-[11px] sm:text-xs font-display font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                  lbCategory === 'gifters'
                    ? 'bg-gradient-to-l from-amber-500 to-orange-500 text-amber-950 font-extrabold shadow-md'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Gift className="w-3.5 h-3.5" />
                <span className="leading-tight text-center">أكثر المستخدمين كرماً في الهدايا</span>
              </button>
            </div>

            {/* Compact Horizontal Top 3 Strip with Glowing Golden Shimmer */}
            <div className="grid grid-cols-3 gap-2 sm:gap-2.5 items-stretch">
              {leaderboardItems.slice(0, 3).map((item, idx) => {
                const crownGlow =
                  idx === 0
                    ? 'text-amber-300 animate-golden-icon-glow'
                    : idx === 1
                    ? 'text-yellow-200 animate-golden-icon-glow'
                    : 'text-amber-200 animate-golden-icon-glow';
                const cardRing =
                  idx === 0
                    ? 'border-amber-300/80 bg-gradient-to-b from-amber-400/25 via-amber-500/10 to-violet-950/65 shadow-[0_0_20px_rgba(251,191,36,0.3)]'
                    : idx === 1
                    ? 'border-amber-200/50 bg-gradient-to-b from-amber-300/12 to-white/5'
                    : 'border-amber-200/40 bg-gradient-to-b from-amber-200/10 to-white/5';

                const targetRoom = item.roomId
                  ? rooms.find((r) => r.id === item.roomId)
                  : undefined;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => targetRoom && handleEnterRoom(targetRoom)}
                    className={`rounded-2xl border p-2 sm:p-2.5 flex flex-col items-center justify-between text-center gap-1.5 transition-all hover:brightness-110 cursor-pointer h-full w-full min-w-0 overflow-hidden ${cardRing}`}
                  >
                    <div className="relative mt-0.5">
                      <Crown
                        className={`w-4.5 h-4.5 mx-auto -mb-1 relative z-10 fill-current ${crownGlow}`}
                      />
                      <img
                        src={item.avatar}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover border-2 ${
                          idx === 0
                            ? 'border-amber-300 animate-gold-aura'
                            : idx === 1
                            ? 'border-amber-200/90 shadow-[0_0_12px_rgba(253,224,71,0.45)]'
                            : 'border-amber-200/75 shadow-[0_0_10px_rgba(251,191,36,0.35)]'
                        }`}
                      />
                      <span className="absolute -bottom-1 -left-1 w-4.5 h-4.5 rounded-full bg-gradient-to-b from-amber-300 to-amber-500 border border-white text-[#3B1D00] text-[9.5px] font-mono-num font-black flex items-center justify-center shadow">
                        {idx + 1}
                      </span>
                    </div>
                    <div className="text-[11px] leading-snug font-display font-black line-clamp-2 break-words w-full min-h-[28px] text-amber-100">
                      {item.name}
                    </div>
                    <GoldenEliteBadge
                      label={idx === 0 ? 'تاج المتصدر' : getHostEliteLabel(item.role)}
                      compact
                      glowing
                    />
                    <div className="text-[10px] font-mono-num font-black text-amber-200">
                      {formatCompactNumber(item.metric)} <CoinIcon size={11} />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Expanded Full Ranking List with Glowing Golden Names, Icons & Badges */}
            {lbExpanded && leaderboardItems.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-amber-300/20 max-h-64 overflow-y-auto">
                {leaderboardItems.map((item, idx) => {
                  const targetRoom = item.roomId
                    ? rooms.find((r) => r.id === item.roomId)
                    : undefined;
                  return (
                    <div
                      key={item.id}
                      onClick={() => targetRoom && handleEnterRoom(targetRoom)}
                      role={targetRoom ? 'button' : undefined}
                      tabIndex={targetRoom ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (targetRoom && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          handleEnterRoom(targetRoom);
                        }
                      }}
                      className="rounded-xl bg-white/10 hover:bg-amber-400/15 border border-amber-300/20 px-3 py-2.5 flex items-center justify-between gap-2.5 text-xs cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6.5 h-6.5 rounded-full bg-amber-400/25 border border-amber-300/50 font-mono-num font-black text-[11px] flex items-center justify-center shrink-0">
                          {idx < 3 ? (
                            <Crown className="w-3.5 h-3.5 text-amber-300 fill-amber-300 animate-golden-icon-glow" />
                          ) : (
                            <span className="text-amber-200">{idx + 1}</span>
                          )}
                        </span>
                        <img
                          src={item.avatar}
                          alt={item.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-8.5 h-8.5 rounded-full object-cover border-2 border-amber-300/80 shadow-[0_0_10px_rgba(251,191,36,0.4)] shrink-0"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-display font-black line-clamp-2 break-words text-amber-100">
                              {item.name}
                            </span>
                            <span className="text-xs shrink-0">{item.flag}</span>
                            <GoldenEliteBadge
                              label={getHostEliteLabel(item.role)}
                              compact
                              glowing
                            />
                          </div>
                          <div className="text-[10px] text-violet-200/85 font-mono-num truncate">
                            {item.subLabel}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 font-mono-num font-black text-amber-300 shrink-0">
                        <Sparkles className="w-3 h-3 text-yellow-200 animate-golden-icon-glow" />
                        <Trophy className="w-3.5 h-3.5 text-amber-300 animate-golden-icon-glow" />
                        <span>{formatCompactNumber(item.metric)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Bright Quick-Access Bar: Wallet Recharge & Real Games (Ludo/Carrom/Card) */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3 items-stretch">
            {isApprovedAgent ? (
              <button
                type="button"
                onClick={() => openWallet('gold')}
                className="rounded-2xl bg-gradient-to-l from-[#6D28D9] to-[#4C1D95] hover:brightness-105 text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2 shadow-sm cursor-pointer transition-all active:scale-[0.98] h-full min-h-[64px] w-full min-w-0"
              >
                <div className="text-right min-w-0 flex-1">
                  <div className="text-xs sm:text-sm font-display font-extrabold leading-tight">
                    باقات شحن العملات
                  </div>
                  <div className="text-[10.5px] text-violet-100 font-bold leading-tight">
                    باقات الشحن المدفوع
                  </div>
                </div>
                <CoinIcon size={28} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openWallet('gold')}
                className="rounded-2xl bg-gradient-to-l from-[#F59E0B] to-[#EA580C] hover:brightness-105 text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2 shadow-sm cursor-pointer transition-all active:scale-[0.98] h-full min-h-[64px] w-full min-w-0"
              >
                <div className="text-right min-w-0">
                  <div className="text-xs sm:text-sm font-display font-extrabold leading-tight">
                    المحفظة والشحن
                  </div>
                  <div className="text-[10.5px] text-amber-50 font-bold leading-tight">
                    باقات ذهب مدفوعة
                  </div>
                </div>
                <CoinIcon size={28} />
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveTab('games')}
              className="rounded-2xl bg-gradient-to-l from-[#7C3AED] to-[#7C3AED] hover:brightness-105 text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2 shadow-sm cursor-pointer transition-all active:scale-[0.98] h-full min-h-[64px] w-full min-w-0"
            >
              <div className="text-right min-w-0">
                <div className="text-xs sm:text-sm font-display font-extrabold leading-tight">
                  الألعاب
                </div>
                <div className="text-[10.5px] text-amber-100 font-bold leading-tight">
                  الفواكه والعجلة فقط
                </div>
              </div>
              <span className="text-2xl shrink-0">🍊</span>
            </button>
          </div>
        </div>
      </div>

      {/* Sub-filter row: مؤخرًا · المتابعة · انضم */}
      <div className="max-w-3xl mx-auto space-y-3.5 px-0.5 w-full max-w-full overflow-x-clip box-border">
        <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5">
          <div className="flex items-center gap-6">
            {(
              [
                { id: 'recent', label: 'مؤخرًا' },
                {
                  id: 'following',
                  label:
                    followedRoomIds.length > 0 ? `المتابعة (${followedRoomIds.length})` : 'المتابعة',
                },
                { id: 'join', label: 'انضم' },
              ] as Array<{ id: SubFeedFilter; label: string }>
            ).map((sub) => {
              const active = subFilter === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setSubFilter(sub.id)}
                  aria-pressed={active}
                  className={`relative flex min-h-[44px] items-center pb-1.5 text-xs sm:text-sm font-display transition-colors cursor-pointer ${
                    active
                      ? 'font-extrabold text-emerald-700'
                      : 'font-semibold text-violet-200/80 hover:text-slate-800'
                  }`}
                >
                  {sub.label}
                  {active && (
                    <span className="absolute bottom-0 inset-x-1.5 h-0.5 rounded-full bg-emerald-500" />
                  )}
                </button>
              );
            })}
          </div>

          {dismissedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setDismissedIds([])}
              className="flex min-h-[44px] items-center text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
            >
              إظهار الكل
            </button>
          )}
        </div>

        {maintenanceMode && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 flex items-center gap-2.5 text-amber-900 text-xs font-medium">
            <Wrench className="w-4 h-4 text-amber-600 shrink-0" />
            <span>وضع الصيانة العامة نشط حالياً. يمكنك إيقافه من مركز النظام.</span>
          </div>
        )}

        {/* Room Cards Feed with Generous Margins & Golden Elite Badges */}
        <div
          role="tabpanel"
          id="rooms-feed-panel"
          aria-labelledby={`rooms-tab-${topFilter}`}
          tabIndex={0}
        >
        {feedRooms.length === 0 ? (
          <div role="status" className="marah-card p-8 text-center shadow-xs">
            <p className="text-violet-200/80 text-sm font-medium">
              {searchQuery.trim()
                ? `لا نتائج لبحث «${searchQuery.trim()}» — جرّب اسماً أو رقماً آخر`
                : 'لا توجد غرف مطابقة لهذه التصفية حالياً'}
            </p>
            <button
              type="button"
              onClick={() => {
                setTopFilter('recommended');
                setSubFilter('recent');
                setSelectedCountry('الكل');
                setSearchQuery('');
              }}
              className="mt-3 min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
            >
              عرض جميع الغرف
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {feedRooms.map((room) => {
              const occupiedSeats = room.occupiedSeats;
              const jetCount = room.jetCount || 0;
              const ownerRole = ownerRoleById.get(room.ownerId);

              return (
                <article
                  key={room.id}
                  onClick={() => handleEnterRoom(room)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleEnterRoom(room);
                    }
                  }}
                  className="group marah-card hover:border-amber-300/50 p-3 sm:p-4 flex items-stretch justify-between gap-3 shadow-[0_3px_14px_rgba(15,23,42,0.05)] transition-all cursor-pointer w-full max-w-full overflow-hidden box-border"
                >
                  {/* Square Cover Image cached in IndexedDB + optional lock badge */}
                  <div className="relative w-24 h-24 sm:w-[104px] sm:h-[104px] rounded-2xl overflow-hidden shrink-0 bg-slate-200">
                    <CachedRoomCover
                      src={room.coverImage}
                      fallbackSrc={room.ownerAvatar}
                      alt={publicRoomTitle(room.title)}
                      className="w-full h-full object-cover"
                    />
                    {room.isLive && (
                      <span
                        title="بث مباشر نشط الآن"
                        className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-rose-600/95 text-white text-[9.5px] font-extrabold inline-flex items-center gap-1 shadow"
                      >
                        <Radio className="w-2.5 h-2.5" />
                        <span>مباشر</span>
                      </span>
                    )}
                    {room.isLocked && (
                      <span
                        title="غرفة مقفلة"
                        className="absolute bottom-1.5 left-1.5 w-6.5 h-6.5 rounded-full bg-amber-400/95 text-white flex items-center justify-center shadow"
                      >
                        <Lock className="w-3.5 h-3.5 stroke-[2.5]" />
                      </span>
                    )}
                  </div>

                  {/* Center Details */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5 gap-1.5">
                    <div className="space-y-1.5">
                      {/* Title & Jet Badges + Follow + Dismiss X */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          <h2 className="text-sm sm:text-base font-display font-extrabold text-white leading-snug truncate">
                            {publicRoomTitle(room.title)}
                          </h2>
                          {jetCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-xs shrink-0">
                              {Array.from({ length: Math.min(3, jetCount) }).map((_, i) => (
                                <span key={i}>🚀</span>
                              ))}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleFollowRoom(room.id);
                            }}
                            aria-label={
                              followedRoomIds.includes(room.id)
                                ? 'إلغاء متابعة الغرفة'
                                : 'متابعة إشعارات البث المباشر للغرفة'
                            }
                            title={
                              followedRoomIds.includes(room.id)
                                ? 'مُتابَع · تصلك إشعارات البث'
                                : 'متابعة الغرفة لتصلك إشعارات البث المباشر'
                            }
                            className={`h-7 px-2 rounded-full text-[11px] font-bold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                              followedRoomIds.includes(room.id)
                                ? 'bg-amber-400/20 border-amber-300/60 text-amber-200 hover:bg-amber-400/30'
                                : 'bg-white/10 border-violet-300/25 text-violet-200/80 hover:bg-white/15 hover:border-amber-300/50 hover:text-amber-200'
                            }`}
                          >
                            {followedRoomIds.includes(room.id) ? (
                              <>
                                <BellRing className="w-3 h-3 shrink-0" />
                                <span className="hidden sm:inline">مُتابَع</span>
                              </>
                            ) : (
                              <>
                                <Bell className="w-3 h-3 shrink-0" />
                                <span className="hidden sm:inline">متابعة</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDismissedIds((prev) => [...prev, room.id]);
                            }}
                            aria-label="إخفاء الغرفة"
                            className="w-7 h-7 rounded-full text-slate-300 hover:text-violet-200/80 hover:bg-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Host Name + Golden Elite Badge */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-violet-100 truncate max-w-[140px]">
                          {room.ownerName}
                        </span>
                        <GoldenEliteBadge label={getHostEliteLabel(ownerRole)} compact />
                        {room.createdAt && Date.now() - room.createdAt < 24 * 60 * 60 * 1000 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[9px] font-extrabold tracking-wide">NEW</span>
                        )}
                      </div>

                      {/* Flag + Dynamic Cup/Wealth Medal + Snippet */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm leading-none shrink-0">{room.flag}</span>
                        {room.wealthBadge ? (
                          <WealthCrestBadge label={room.wealthBadge} />
                        ) : (
                          <RoomCupBadge heat={room.heat} />
                        )}
                        <p className="text-xs text-violet-200/60 truncate max-w-[170px] sm:max-w-[260px]">
                          {room.description}
                        </p>
                      </div>
                    </div>

                    {/* Footer: Speaker Avatar Stack + Listener Equalizer */}
                    <div className="flex items-center justify-between gap-2.5 pt-1">
                      {/* Occupied avatars stack + seat counter */}
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="flex items-center -space-x-1.5 rtl:space-x-reverse">
                          {occupiedSeats.slice(0, 5).map((seat) => (
                            <img
                              key={seat.seatNumber}
                              src={seat.avatar || room.ownerAvatar}
                              alt={seat.userName || ''}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="w-6.5 h-6.5 rounded-full object-cover ring-2 ring-white bg-slate-200"
                            />
                          ))}
                        </div>
                        <span className="w-6.5 h-6.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 text-[10px] font-mono-num font-bold flex items-center justify-center shrink-0">
                          {room.totalMics + room.occupiedCount}
                        </span>
                      </div>

                      {/* Listener Equalizer Count */}
                      <div className="flex items-center gap-1.5 text-xs font-mono-num font-bold text-slate-700 shrink-0">
                        <EqualizerBars />
                        <span>{room.listeners}</span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        </div>
      </div>

      {/* Create Room Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div ref={createTrapRef} role="dialog" aria-modal="true" aria-label="إنشاء غرفة صوتية جديدة" className="w-full max-w-md rounded-3xl bg-white border border-slate-200 p-5 sm:p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-display font-extrabold text-slate-900">
                إنشاء غرفة صوتية جديدة
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="w-11 h-11 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1.5">
                  اسم الغرفة الصوتية
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="مثال: ديوانية رياض — جلسة سمر"
                  className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-violet-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5">الدولة</label>
                  <select
                    value={newCountry.name}
                    onChange={(e) => {
                      const found = COUNTRIES.find((c) => c.name === e.target.value);
                      if (found) setNewCountry(found);
                    }}
                    className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-violet-500"
                  >
                    {COUNTRIES.filter((c) => c.name !== 'الكل').map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5">التصنيف</label>
                  <select
                    value={newCat}
                    onChange={(e) => setNewCat(e.target.value as VoiceRoom['category'])}
                    className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-violet-500"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1.5">
                  وصف الغرفة والترحيب
                </label>
                <textarea
                  rows={3}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="اكتب نبذة ترحيبية للزوار..."
                  className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-violet-500"
                />
              </div>

              <button
                type="submit"
                className="w-full h-12 rounded-full bg-gradient-to-l from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-extrabold text-sm transition-colors cursor-pointer shadow-md"
              >
                افتتاح الغرفة الآن
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Room Password Verification Modal */}
      {passwordRoomTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4">
          <div ref={passwordTrapRef} role="dialog" aria-modal="true" aria-label="غرفة مقفلة بكلمة مرور" className="w-full max-w-xs rounded-3xl bg-white border border-slate-200 p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-extrabold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-500" />
                <span>غرفة مقفلة بكلمة مرور</span>
              </h3>
              <button
                type="button"
                onClick={() => setPasswordRoomTarget(null)}
                className="w-11 h-11 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              أدخل كلمة المرور للدخول إلى غرفة «{publicRoomTitle(passwordRoomTarget.title)}»
            </p>
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              <input
                type="password"
                value={passwordAttempt}
                onChange={(e) => setPasswordAttempt(e.target.value)}
                placeholder="كلمة المرور..."
                aria-label="كلمة مرور الغرفة"
                autoFocus
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 font-mono-num text-sm text-slate-900 focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                className="w-full h-11 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white font-extrabold text-sm cursor-pointer"
              >
                دخول الغرفة
              </button>
            </form>
          </div>
        </div>
      )}

      <InviteFriendsModal
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
      />
    </div>
  );
};
