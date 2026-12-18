// ─── Slice 22: room domain module (pure part) ────────────────────────
// Extracted verbatim from server.ts (no behaviour change): room
// constants, seat construction/resizing, room record builders
// (personal + user-created), create-input normalisation, wealth
// badge steps, duplicate room-message removal, the manager check and
// the system-message append. Everything stateful or live stays in
// server.ts: routes, seat join/leave/mute/invite, kick/ban ejection,
// broadcasts, voice relay, password hashes/grants (roomAccess.ts),
// heat/money movement and persistence. This module only builds or
// transforms the record handed to it, which is what makes the
// extraction safe. Docker runtime copies the whole server/ directory,
// so no Dockerfile change is needed for this module.
import type {
  RoomMessage,
  RoomThemeId,
  UserAccount,
  VisitorChatRequirement,
  VoiceRoom,
} from '../src/types.ts';

/** Default mic seats for a new room (personal and user-created). */
export const DEFAULT_ROOM_TOTAL_MICS = 20;

/** Room themes the settings route accepts (verbatim list). */
export const ROOM_THEME_IDS: RoomThemeId[] = [
  'ocean-stars',
  'sea-beach',
  'cosmic-purple',
  'ramadan-green',
  'royal-gold',
];

/** Visitor chat requirements the settings route accepts (verbatim). */
export const VISITOR_CHAT_REQUIREMENTS: VisitorChatRequirement[] = [
  'all',
  'disallowed',
  'lv5',
  'lv10',
];

/** Legacy demo room ids purged by the one-time demo purge migration. */
export const LEGACY_DEMO_ROOM_IDS = new Set([
  'room-locked-1',
  'room-51115',
  'room-774100',
  'room-882001',
]);

export const WEALTH_BADGE_STEPS: Array<{ minHeat: number; label: string }> = [
  { minHeat: 1_000_000_000_000, label: '1000B' },
  { minHeat: 700_000_000_000, label: '700B' },
  { minHeat: 500_000_000_000, label: '500B' },
  { minHeat: 300_000_000_000, label: '300B' },
  { minHeat: 100_000_000_000, label: '100B' },
  { minHeat: 10_000_000_000, label: '10000M' },
  { minHeat: 1_000_000_000, label: '1000M' },
  { minHeat: 500_000_000, label: '500M' },
  { minHeat: 300_000_000, label: '300M' },
  { minHeat: 200_000_000, label: '200M' },
  { minHeat: 100_000_000, label: '100M' },
  { minHeat: 50_000_000, label: '50M' },
];

export function computeWealthBadge(heat: number): string | undefined {
  for (const step of WEALTH_BADGE_STEPS) {
    if (heat >= step.minHeat) return step.label;
  }
  return undefined;
}

export function createSeats(
  total: number,
  occupied: Array<{ seat: number; user: UserAccount; speaking?: boolean }>
): VoiceRoom['seats'] {
  const seats: VoiceRoom['seats'] = [];
  for (let i = 1; i <= total; i++) {
    const match = occupied.find((o) => o.seat === i);
    seats.push({
      seatNumber: i,
      userId: match ? match.user.id : null,
      userName: match ? match.user.name : null,
      avatar: match ? match.user.avatar : null,
      isMuted: false,
      isSpeaking: Boolean(match?.speaking),
      isLocked: false,
    });
  }
  return seats;
}

/** Seat resize from the settings route, verbatim: clamp 1..20, keep
 *  existing seats (with their occupants/locks) by seat number, fill
 *  new seats empty. Returns the clamped count and the next seats. */
export function resizeRoomSeats(
  seats: VoiceRoom['seats'],
  totalMics: number
): { totalMics: number; seats: VoiceRoom['seats'] } {
  const nextCount = Math.min(20, Math.max(1, Math.round(totalMics) || 1));
  const existingBySeat = new Map(
    (Array.isArray(seats) ? seats : [])
      .filter((s) => s && typeof s === 'object' && Number.isFinite(s.seatNumber))
      .map((s) => [s.seatNumber, s])
  );
  const nextSeats: VoiceRoom['seats'] = [];
  for (let i = 1; i <= nextCount; i++) {
    const prevSeat = existingBySeat.get(i);
    nextSeats.push(
      prevSeat
        ? { ...prevSeat, seatNumber: i }
        : {
            seatNumber: i,
            userId: null,
            userName: null,
            avatar: null,
            isMuted: false,
            isSpeaking: false,
            isLocked: false,
          }
    );
  }
  return { totalMics: nextCount, seats: nextSeats };
}

// Remove duplicate room chat entries: same id, or consecutive identical
// messages from the same sender (leftover from optimistic + server double-add).
export function dedupRoomMessages<T extends RoomMessage>(messages: T[]): T[] {
  const seenIds = new Set<string>();
  const out: T[] = [];
  for (const m of messages) {
    if (m && typeof m.id === 'string' && seenIds.has(m.id)) continue;
    if (m && typeof m.id === 'string') seenIds.add(m.id);
    const last = out[out.length - 1];
    if (last && last.senderId === m.senderId && last.text === m.text && last.type === m.type) continue;
    out.push(m);
  }
  return out;
}

/** Manager check used by kick/ban/seat routes, verbatim. (roomAccess
 *  has its own isRoomManagerUser which also admits the primary admin
 *  id; the two are intentionally not merged — no behaviour change.) */
export function isRoomManager(room: VoiceRoom, me: UserAccount): boolean {
  return me.role === 'OWNER' || me.role === 'SUPERVISOR' || room.ownerId === me.id;
}

export function pushRoomSystemMessage(room: VoiceRoom, text: string, me: UserAccount): void {
  room.messages = [
    ...room.messages.slice(-30),
    { id: `sys-${Date.now()}`, senderId: me.id, senderName: me.name, senderLevel: me.level, text, type: 'system' as const, timestamp: 'الآن' },
  ];
}

/** Personal room record for a newly registered user, verbatim object
 *  from ensurePersonalRoom (which keeps the existence check, state
 *  insert and persistence in server.ts). */
export function buildPersonalRoom(user: UserAccount): VoiceRoom {
  const personalId = `room-personal-${user.id}`;
  const room: VoiceRoom = {
    id: personalId,
    title: `غرفة ${user.name}`,
    ownerId: user.id,
    ownerName: user.name,
    ownerAvatar: user.avatar,
    coverImage: user.avatar,
    country: user.country || 'اليمن',
    flag: user.flag || '🇾🇪',
    category: 'دردشة',
    description: `غرفتك الشخصية — ID:${user.id} — مرحباً بك!`,
    welcomeMessage: 'أهلاً بك في غرفتك الشخصية',
    themeId: 'ocean-stars',
    useThemeFilter: true,
    diceCount: 1,
    membershipCount: 0,
    membersOnlyEntry: false,
    allowVisitorsOnMic: true,
    sendEmojiToChat: false,
    visitorChatRequirement: 'all',
    bannedUserIds: [],
    kickedUserIds: [],
    heat: 0,
    listeners: 0,
    totalMics: DEFAULT_ROOM_TOTAL_MICS,
    isLive: true,
    liveStartedAt: Date.now(),
    followersCount: 0,
    seats: createSeats(DEFAULT_ROOM_TOTAL_MICS, []),
    messages: [
      {
        id: `msg-personal-${user.id}-${Date.now()}`,
        senderId: user.id,
        senderName: user.name,
        senderLevel: user.level,
        text: 'تم إنشاء غرفتك الشخصية تلقائياً — تفضل بالصعود على المايك!',
        type: 'system',
        timestamp: 'الآن',
      },
    ],
  };
  return room;
}

export interface RoomCreateInput {
  title: string;
  country: string;
  flag: string;
  category: VoiceRoom['category'];
  description: string;
}

/** Create-room request normalisation, verbatim defaults. */
export function normalizeRoomCreateInput(
  body: Record<string, unknown> | null | undefined,
  ownerName: string
): RoomCreateInput {
  const title = String(body?.title || '').trim() || `غرفة ${ownerName}`;
  const country = String(body?.country || 'اليمن').trim();
  const flag = String(body?.flag || '🇾🇪').trim();
  const category = (body?.category || 'وكالات') as VoiceRoom['category'];
  const description =
    String(body?.description || '').trim() || 'مرحباً بالجميع في غرفتنا الصوتية المباشرة!';
  return { title, country, flag, category, description };
}

/** User-created room record, verbatim object from the create route
 *  (which keeps auth/ban checks, id generation, state insert,
 *  notifications and broadcast in server.ts). */
export function buildCreatedRoom(
  me: UserAccount,
  id: string,
  input: RoomCreateInput
): VoiceRoom {
  const { title, country, flag, category, description } = input;
  const totalMics = DEFAULT_ROOM_TOTAL_MICS;
  const newRoom: VoiceRoom = {
    id,
    title,
    ownerId: me.id,
    ownerName: me.name,
    ownerAvatar: me.avatar,
    coverImage: me.avatar,
    country,
    flag,
    category,
    description,
    welcomeMessage: 'ارحبووو',
    themeId: 'ocean-stars',
    useThemeFilter: true,
    diceCount: 1,
    membershipCount: 0,
    membersOnlyEntry: false,
    allowVisitorsOnMic: true,
    sendEmojiToChat: false,
    visitorChatRequirement: 'all',
    bannedUserIds: [],
    kickedUserIds: [],
    heat: 0,
    listeners: 1,
    totalMics,
    isLive: true,
    liveStartedAt: Date.now(),
    createdAt: Date.now(),
    followersCount: 0,
    seats: createSeats(totalMics, [{ seat: 1, user: me, speaking: true }]),
    messages: [
      {
        id: `msg-${Date.now()}`,
        senderId: me.id,
        senderName: me.name,
        senderLevel: me.level,
        text: 'تم افتتاح الغرفة الصوتية الآن — تفضلوا بالصعود على المايك!',
        type: 'system',
        timestamp: 'الآن',
      },
    ],
  };
  return newRoom;
}

/**
 * Slice 57 (room-screen clutter fix): repair a persisted room whose
 * seats array is missing/short/corrupt while totalMics says e.g. 20
 * (legacy rooms rendered an empty seat stage on production).
 * Rebuilds seats 1..totalMics (clamped 1..20; falls back to the
 * existing seat count, then the default 20), preserving valid
 * occupants/locks by seat number and sanitizing corrupt fields.
 * Returns true when the record changed. Idempotent.
 */
export function normalizeRoomSeats(room: VoiceRoom): boolean {
  if (!room || typeof room !== 'object') return false;
  const rawSeats = Array.isArray(room.seats) ? room.seats : [];
  const declared = Number(room.totalMics);
  const count = Number.isFinite(declared) && declared >= 1
    ? Math.min(20, Math.max(1, Math.round(declared)))
    : Math.min(20, Math.max(1, rawSeats.length || DEFAULT_ROOM_TOTAL_MICS));
  const bySeat = new Map<number, VoiceRoom['seats'][number]>();
  for (const seat of rawSeats) {
    if (!seat || typeof seat !== 'object') continue;
    const num = Math.round(Number(seat.seatNumber));
    if (!Number.isFinite(num) || num < 1 || num > count || bySeat.has(num)) continue;
    bySeat.set(num, {
      seatNumber: num,
      userId: typeof seat.userId === 'string' && seat.userId ? seat.userId : null,
      userName: typeof seat.userName === 'string' ? seat.userName : null,
      avatar: typeof seat.avatar === 'string' ? seat.avatar : null,
      isMuted: Boolean(seat.isMuted),
      isSpeaking: Boolean(seat.isSpeaking),
      isLocked: Boolean(seat.isLocked),
    });
  }
  const seats = Array.from({ length: count }, (_, i) =>
    bySeat.get(i + 1) ?? {
      seatNumber: i + 1, userId: null, userName: null, avatar: null,
      isMuted: false, isSpeaking: false, isLocked: false,
    });
  const changed = room.totalMics !== count
    || JSON.stringify(room.seats ?? null) !== JSON.stringify(seats);
  room.totalMics = count;
  room.seats = seats;
  return changed;
}
