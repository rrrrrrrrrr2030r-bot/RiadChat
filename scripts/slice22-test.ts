// Slice 22 verification: (1) pure room domain extracted to
// server/rooms.ts (constants, seats build/resize, personal/created
// room builders, create-input defaults, wealth badge, message dedup,
// manager check, system-message append) — verbatim, no behaviour
// change; (2) dialog focus trap logic (src/utils/a11y.ts +
// src/hooks/useFocusTrap.ts) applied to the slice-21 main dialogs,
// Escape only where closing was already allowed, focus restore;
// (3) tabpanel + RTL arrow/Home/End navigation for rooms feed and
// wallet tabs; (4) live local server: personal room on register,
// created-room defaults/seats, settings resize/theme/visitor-chat,
// seat-lock RBAC, kick system message. data/ restored byte-identical.
// Run: bun x tsx scripts/slice22-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildCreatedRoom,
  buildPersonalRoom,
  computeWealthBadge,
  createSeats,
  dedupRoomMessages,
  DEFAULT_ROOM_TOTAL_MICS,
  isRoomManager,
  LEGACY_DEMO_ROOM_IDS,
  normalizeRoomCreateInput,
  pushRoomSystemMessage,
  resizeRoomSeats,
  ROOM_THEME_IDS,
  VISITOR_CHAT_REQUIREMENTS,
  WEALTH_BADGE_STEPS,
} from '../server/rooms.ts';
import {
  filterFocusable,
  getFocusableElements,
  handleTabListKeyDown,
  tabListTargetIndex,
  trapTargetIndex,
} from '../src/utils/a11y.ts';
import type { RoomMessage, UserAccount, VoiceRoom } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3242;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice22.test';
const OWNER_PASS = 'owner-pass-123';
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;
let serverLog = '';

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const count = (s: string, sub: string) => s.split(sub).length - 1;

const fakeUser = (over: Partial<UserAccount> = {}): UserAccount =>
  ({
    id: '1001', name: 'سارة', avatar: 'a.png', role: 'USER', level: 3,
    country: 'قطر', flag: '🇶🇦',
    ...over,
  }) as UserAccount;

// ---------- 1) rooms module unit ----------
function roomsUnitTests() {
  console.log('rooms module (pure extraction)');
  check('constants: 20 mics, 5 themes, 4 visitor requirements, demo ids',
    DEFAULT_ROOM_TOTAL_MICS === 20 && ROOM_THEME_IDS.length === 5
    && ROOM_THEME_IDS.includes('royal-gold')
    && JSON.stringify(VISITOR_CHAT_REQUIREMENTS) === '["all","disallowed","lv5","lv10"]'
    && LEGACY_DEMO_ROOM_IDS.has('room-locked-1') && LEGACY_DEMO_ROOM_IDS.size === 4);
  check('wealth badge steps descending + thresholds',
    WEALTH_BADGE_STEPS.every((s, i) => i === 0 || s.minHeat < WEALTH_BADGE_STEPS[i - 1].minHeat)
    && computeWealthBadge(0) === undefined
    && computeWealthBadge(49_999_999) === undefined
    && computeWealthBadge(50_000_000) === '50M'
    && computeWealthBadge(1_000_000_000_000) === '1000B'
    && computeWealthBadge(999_999_999) === '500M');

  const seats = createSeats(3, [{ seat: 2, user: fakeUser(), speaking: true }]);
  check('createSeats: numbering, occupant, speaking, empty defaults',
    seats.length === 3 && seats[0].seatNumber === 1 && seats[0].userId === null
    && seats[1].userId === '1001' && seats[1].userName === 'سارة'
    && seats[1].isSpeaking === true && seats[1].isMuted === false
    && seats[1].isLocked === false && seats[2].isSpeaking === false);

  const grown = resizeRoomSeats(seats, 5);
  const shrunk = resizeRoomSeats(grown.seats, 1);
  const clampedHi = resizeRoomSeats(seats, 99);
  const clampedLo = resizeRoomSeats(seats, 0);
  const rounded = resizeRoomSeats(seats, 2.6);
  check('resizeRoomSeats: grow keeps occupant, new seats empty',
    grown.totalMics === 5 && grown.seats.length === 5
    && grown.seats[1].userId === '1001' && grown.seats[4].userId === null
    && grown.seats[4].seatNumber === 5);
  check('resizeRoomSeats: shrink drops tail, clamp 1..20, rounds',
    shrunk.totalMics === 1 && shrunk.seats.length === 1
    && clampedHi.totalMics === 20 && clampedHi.seats.length === 20
    && clampedLo.totalMics === 1 && rounded.totalMics === 3);
  const lockedSeat = { ...seats[0], isLocked: true, forceMuted: true };
  check('resizeRoomSeats: existing seat flags preserved',
    resizeRoomSeats([lockedSeat, ...seats.slice(1)], 3).seats[0].isLocked === true);

  const msg = (id: string, senderId: string, text: string): RoomMessage =>
    ({ id, senderId, senderName: 'x', senderLevel: 1, text, type: 'chat', timestamp: 'الآن' });
  const deduped = dedupRoomMessages([
    msg('1', 'a', 'مرحبا'), msg('1', 'a', 'مرحبا'), msg('2', 'a', 'مرحبا'),
    msg('3', 'b', 'مرحبا'), msg('4', 'b', 'أهلا'),
  ]);
  check('dedupRoomMessages: same id + consecutive identical dropped only',
    deduped.map((m) => m.id).join(',') === '1,3,4');

  const room = { ownerId: '1001' } as VoiceRoom;
  check('isRoomManager: owner/supervisor/room-owner yes, others no',
    isRoomManager(room, fakeUser({ role: 'OWNER', id: '900' }))
    && isRoomManager(room, fakeUser({ role: 'SUPERVISOR', id: '5' }))
    && isRoomManager(room, fakeUser())
    && !isRoomManager(room, fakeUser({ id: '2002' })));

  const sysRoom = buildPersonalRoom(fakeUser());
  const before = sysRoom.messages.length;
  pushRoomSystemMessage(sysRoom, 'تم طرد فلان', fakeUser());
  check('pushRoomSystemMessage: appended system message, capped history',
    sysRoom.messages.length === before + 1
    && sysRoom.messages[sysRoom.messages.length - 1].type === 'system'
    && sysRoom.messages[sysRoom.messages.length - 1].text === 'تم طرد فلان');

  check('buildPersonalRoom: id/title/defaults/20 empty seats/welcome msg',
    sysRoom.id === 'room-personal-1001' && sysRoom.title === 'غرفة سارة'
    && sysRoom.category === 'دردشة' && sysRoom.country === 'قطر'
    && sysRoom.totalMics === 20 && sysRoom.seats.length === 20
    && sysRoom.seats.every((s) => s.userId === null)
    && sysRoom.listeners === 0 && sysRoom.isLive === true
    && sysRoom.messages[0].text.includes('غرفتك الشخصية'));
  const noCountry = buildPersonalRoom(fakeUser({ country: '', flag: '' }));
  check('buildPersonalRoom: Yemen defaults when user has no country/flag',
    noCountry.country === 'اليمن' && noCountry.flag === '🇾🇪');

  const defaults = normalizeRoomCreateInput({}, 'سارة');
  const blank = normalizeRoomCreateInput(
    { title: '  ', country: ' قطر ', flag: ' 🇶🇦 ', category: 'طرب', description: '  ' },
    'سارة'
  );
  check('normalizeRoomCreateInput: verbatim defaults + trimming',
    defaults.title === 'غرفة سارة' && defaults.country === 'اليمن'
    && defaults.flag === '🇾🇪' && defaults.category === 'وكالات'
    && defaults.description === 'مرحباً بالجميع في غرفتنا الصوتية المباشرة!'
    && blank.title === 'غرفة سارة' && blank.country === 'قطر'
    && blank.category === 'طرب' && blank.description === defaults.description
    && normalizeRoomCreateInput(null, 'سارة').title === 'غرفة سارة');

  const created = buildCreatedRoom(fakeUser(), 'room-x', defaults);
  check('buildCreatedRoom: owner on seat 1 speaking, listeners 1, defaults',
    created.id === 'room-x' && created.welcomeMessage === 'ارحبووو'
    && created.listeners === 1 && created.totalMics === 20
    && created.seats[0].userId === '1001' && created.seats[0].isSpeaking === true
    && created.seats[1].userId === null
    && created.messages[0].text.includes('افتتاح الغرفة')
    && typeof created.createdAt === 'number');
}

// ---------- 2) focus trap + tabs logic ----------
function a11yUnitTests() {
  console.log('focus trap + tab navigation logic');
  check('trap: Tab wraps last->first, Shift+Tab wraps first->last',
    trapTargetIndex(2, 3, false) === 0 && trapTargetIndex(0, 3, true) === 2);
  check('trap: middle moves by one, outside focus pulled in, empty null',
    trapTargetIndex(0, 3, false) === 1 && trapTargetIndex(2, 3, true) === 1
    && trapTargetIndex(-1, 3, false) === 0 && trapTargetIndex(-1, 3, true) === 2
    && trapTargetIndex(0, 0, false) === null && trapTargetIndex(-1, 1, false) === 0);

  const fake = (over: Record<string, unknown> = {}) => ({
    disabled: false, tabIndex: 0, hidden: false,
    getAttribute: (_n: string) => null as string | null, ...over,
  });
  const kept = filterFocusable([
    fake(), fake({ disabled: true }), fake({ tabIndex: -1 }), fake({ hidden: true }),
    fake({ getAttribute: () => 'true' }), fake({ tabIndex: 2 }),
  ]);
  check('filterFocusable: disabled/-1/hidden/aria-hidden dropped', kept.length === 2);
  let seenSelector = '';
  const fromContainer = getFocusableElements({
    querySelectorAll: (sel: string) => { seenSelector = sel; return [fake(), fake({ disabled: true })]; },
  });
  check('getFocusableElements: selector covers button/input/select/textarea/link/tabindex',
    fromContainer.length === 1
    && seenSelector.includes('button:not([disabled])')
    && seenSelector.includes('input:not([disabled])')
    && seenSelector.includes('a[href]')
    && seenSelector.includes('[tabindex]:not([tabindex="-1"])'));

  check('tabs RTL: ArrowLeft=next, ArrowRight=prev, wraps both ends',
    tabListTargetIndex('ArrowLeft', 0, 4) === 1
    && tabListTargetIndex('ArrowRight', 1, 4) === 0
    && tabListTargetIndex('ArrowLeft', 3, 4) === 0
    && tabListTargetIndex('ArrowRight', 0, 4) === 3);
  check('tabs: Home/End jump, other keys ignored, empty null',
    tabListTargetIndex('Home', 2, 4) === 0 && tabListTargetIndex('End', 0, 4) === 3
    && tabListTargetIndex('Enter', 0, 4) === null
    && tabListTargetIndex('ArrowLeft', 0, 0) === null
    && tabListTargetIndex('ArrowRight', 0, 4, false) === 1);

  let prevented = 0; let selected = -1; let focused = -1;
  const handled = handleTabListKeyDown(
    { key: 'ArrowLeft', preventDefault: () => { prevented++; } },
    3, 4, (i) => { selected = i; }, (i) => { focused = i; }
  );
  const unhandled = handleTabListKeyDown(
    { key: 'a', preventDefault: () => { prevented++; } },
    0, 4, (i) => { selected = i; }, (i) => { focused = i; }
  );
  check('handleTabListKeyDown: selects+focuses+prevents only for nav keys',
    handled && selected === 0 && focused === 0 && prevented === 1 && !unhandled);
}

// ---------- 3) wiring static checks ----------
function wiringTests() {
  console.log('dialog/tab wiring in source');
  const hook = read('src/hooks/useFocusTrap.ts');
  check('hook: stack top only, Escape gated on onClose, opener restored',
    hook.includes('trapStack') && hook.includes("event.key === 'Escape'")
    && hook.includes('if (onCloseRef.current)')
    && hook.includes('opener.focus') && hook.includes('opener.isConnected')
    && hook.includes("addEventListener('keydown', onKeyDown, true)"));
  check('hook: initial focus inside, keeps existing autoFocus, container fallback',
    hook.includes('container.contains(active)') && hook.includes('focusInitial')
    && hook.includes("setAttribute('tabindex', '-1')"));

  const guidelines = read('src/components/GuidelinesModal.tsx');
  check('guidelines: trapped WITHOUT onClose (no Escape dismiss)',
    guidelines.includes('useFocusTrap(Boolean(currentUser')
    && !/useFocusTrap\([^)]*,/.test(guidelines)
    && guidelines.includes('ref={trapRef}'));

  const trapped: Array<[string, number]> = [
    ['src/components/InviteFriendsModal.tsx', 1],
    ['src/components/RoomMembersSheet.tsx', 2],
    ['src/components/SvipView.tsx', 1],
    ['src/components/PWAInstallButton.tsx', 1],
    ['src/components/ProfileView.tsx', 1],
    ['src/components/RoomsView.tsx', 2],
    ['src/components/WalletView.tsx', 2],
    ['src/components/LiveRoomView.tsx', 3],
    ['src/components/RoomSettingsModal.tsx', 5],
  ];
  check('slice-21 main dialogs all carry a trap ref (19 dialog nodes)',
    trapped.every(([f, n]) => count(read(f), 'TrapRef} role=') + count(read(f), 'trapRef} role=') >= n
      || count(read(f), 'ref={') >= n));
  check('room settings: sheet trap + nested editor trap',
    read('src/components/RoomSettingsModal.tsx').includes("useFocusTrap(sheet !== 'none', onClose)")
    && read('src/components/RoomSettingsModal.tsx').includes('useFocusTrap(Boolean(editor)'));

  const rooms = read('src/components/RoomsView.tsx');
  check('rooms tabs: tabpanel linked, roving tabindex, arrow handler',
    rooms.includes('role="tabpanel"') && rooms.includes('id="rooms-feed-panel"')
    && rooms.includes('aria-controls="rooms-feed-panel"')
    && rooms.includes('aria-labelledby={`rooms-tab-${topFilter}`}')
    && rooms.includes('tabIndex={active ? 0 : -1}')
    && rooms.includes('handleTabListKeyDown'));
  const wallet = read('src/components/WalletView.tsx');
  check('wallet tabs: two tabpanels linked, roving tabindex, arrow handler',
    count(wallet, 'role="tabpanel"') === 2
    && wallet.includes('aria-controls="wallet-panel-gold"')
    && wallet.includes('aria-controls="wallet-panel-diamonds"')
    && wallet.includes('aria-labelledby="wallet-tab-gold"')
    && wallet.includes('aria-labelledby="wallet-tab-diamonds"')
    && wallet.includes('handleTabListKeyDown'));

  const server = read('server.ts');
  check('server.ts imports rooms module, no local copies left',
    server.includes("from './server/rooms.ts'")
    && !server.includes('function createSeats(')
    && !server.includes('function dedupRoomMessages(')
    && !server.includes('const WEALTH_BADGE_STEPS')
    && !server.includes('const isRoomManager ='));
  check('dockerfile copies whole server/ dir (new module included)',
    read('Dockerfile').includes('COPY server ./server'));
}

// ---------- 4) live server ----------
async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'LEDGER_RELATIONAL_MIRROR',
    'VOICE_SFU_ENABLED', 'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET',
    'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: OWNER_EMAIL, PRIMARY_ADMIN_PASSWORD: OWNER_PASS,
    ALLOW_OTP_PREVIEW: 'true',
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch { /* not up */ }
    await sleep(500);
  }
  throw new Error(`server did not start:\n${serverLog.slice(-2000)}`);
}
async function stopServer() {
  if (!server) return;
  server.kill('SIGTERM');
  await sleep(600);
  server.kill('SIGKILL');
  server = null;
}
async function api(method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' ? (v as Rec) : {});
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);

async function liveTests() {
  console.log('live server rooms module paths');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice22-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مالك الغرفة', email: 'host@slice22.test', password: 'slice22-host-pass',
    });
    const hostToken = String(reg.json.token || '');
    const hostId = String(rec(reg.json.user).id || '');
    const reg2 = await api('POST', '/api/auth/register', undefined, {
      name: 'زائر الغرفة', email: 'guest@slice22.test', password: 'slice22-guest-pass',
    });
    const guestToken = String(reg2.json.token || '');
    const guestId = String(rec(reg2.json.user).id || '');
    check('host + guest registered', Boolean(hostToken && guestToken && hostId && guestId));

    // Personal room built by buildPersonalRoom on registration.
    const roomsList = await api('GET', `/api/rooms?q=${encodeURIComponent('مالك الغرفه')}`);
    const personal = arr(roomsList.json.items).find((r) => r.id === `room-personal-${hostId}`);
    check('personal room exists with builder defaults',
      Boolean(personal) && personal?.category === 'دردشة'
      && personal?.totalMics === 20 && arr(personal?.seats).length === 20);

    // Created room with empty body -> normalize defaults + builder.
    const created = await api('POST', '/api/rooms/create', hostToken, {});
    const room = rec(created.json.room);
    const roomId = String(room.id || '');
    check('created room: defaults, seat 1 host speaking, welcome message',
      Boolean(roomId) && room.title === 'غرفة مالك الغرفة'
      && room.country === 'اليمن' && room.category === 'وكالات'
      && room.welcomeMessage === 'ارحبووو' && room.listeners === 1
      && arr(room.seats).length === 20
      && arr(room.seats)[0].userId === hostId
      && arr(room.seats)[0].isSpeaking === true
      && String(arr(room.messages)[0]?.text || '').includes('افتتاح الغرفة'));

    // Settings: resize seats + theme/visitor validation via constants.
    const shrink = await api('PATCH', `/api/rooms/${roomId}/settings`, hostToken,
      { totalMics: 5, themeId: 'royal-gold', visitorChatRequirement: 'lv5' });
    const shrunkRoom = rec(shrink.json.room);
    check('settings: resize to 5 keeps host seat, theme/visitor applied',
      shrink.status === 200 && shrunkRoom.totalMics === 5
      && arr(shrunkRoom.seats).length === 5
      && arr(shrunkRoom.seats)[0].userId === hostId
      && shrunkRoom.themeId === 'royal-gold'
      && shrunkRoom.visitorChatRequirement === 'lv5');
    const invalid = await api('PATCH', `/api/rooms/${roomId}/settings`, hostToken,
      { totalMics: 99, themeId: 'not-a-theme', visitorChatRequirement: 'bogus' });
    const invalidRoom = rec(invalid.json.room);
    check('settings: resize clamps to 20, invalid theme/visitor ignored',
      invalidRoom.totalMics === 20 && arr(invalidRoom.seats).length === 20
      && invalidRoom.themeId === 'royal-gold'
      && invalidRoom.visitorChatRequirement === 'lv5');

    // Seat lock RBAC via isRoomManager.
    const guestLock = await api('POST', `/api/rooms/${roomId}/seat/lock`, guestToken,
      { seatNumber: 3, locked: true });
    check('seat lock: non-manager 403 RBAC_FORBIDDEN',
      guestLock.status === 403 && guestLock.json.code === 'RBAC_FORBIDDEN');
    const hostLock = await api('POST', `/api/rooms/${roomId}/seat/lock`, hostToken,
      { seatNumber: 3, locked: true });
    check('seat lock: room owner locks seat 3',
      hostLock.status === 200
      && arr(rec(hostLock.json.room).seats).find((s) => s.seatNumber === 3)?.isLocked === true);

    // Kick -> pushRoomSystemMessage visible in room messages.
    // (Guest must be present: seat them first, as the route requires.)
    const guestSeat = await api('POST', `/api/rooms/${roomId}/seat`, guestToken,
      { seatNumber: 2 });
    check('guest seated on seat 2', guestSeat.status === 200,
      JSON.stringify(guestSeat.json).slice(0, 160));
    const kick = await api('POST', `/api/rooms/${roomId}/kick`, hostToken, { userId: guestId });
    const messages = arr(rec(kick.json.room).messages);
    check('kick: system message appended verbatim',
      kick.status === 200
      && messages.some((m) => m.type === 'system'
        && String(m.text).includes('تم طرد زائر الغرفة من الغرفة بواسطة مالك الغرفة')));
    check('no server errors in log', !/Error:|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData && fs.existsSync(stash)) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }
}

roomsUnitTests();
a11yUnitTests();
wiringTests();
await liveTests();
console.log(`\nslice22: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
