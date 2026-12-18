// Slice 44 verification: narrowing the rooms feed (RoomsView), the
// last wide rooms+users consumer that could be narrowed safely.
// Card rows (rendered + entry-gate fields, occupied-seat stack first
// 5 + count) instead of whole room records; owner-role rows for the
// elite badge; gifter rows selected only while the gifters
// leaderboard tab is open. Same filter/search/sort/leaderboard/entry
// logic as the old whole-section computation.
// Docs range extended 10-43 -> 10-47 -> 10-48 (slice 48).
// Simulation: 100 broadcasts; old rooms+users wakes 100/100, cards
// 20, ownerRoles 5, gifters-hosts-tab 0, gifters-gifters-tab 15.
// Live: local server smoke (health, register, shell), data/
// restored byte-identical afterwards.
// Run: bun x tsx scripts/slice44-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowListEqual } from '../src/context/appStore.ts';
import { matchesSearch } from '../src/utils/searchText.ts';
import { formatCompactNumber } from '../src/utils/format.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3244;
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;
let serverLog = '';
const metrics: Record<string, unknown> = {};

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- Selector mirrors: copied logic from RoomsView ---
const roomCardsSelector = (app: any) =>
  app.state.rooms.map((room: any) => {
    const occupied = room.seats.filter((seat: any) => Boolean(seat.userId));
    return {
      id: room.id, title: room.title, ownerId: room.ownerId,
      ownerName: room.ownerName, ownerAvatar: room.ownerAvatar,
      coverImage: room.coverImage, country: room.country, flag: room.flag,
      category: room.category, description: room.description,
      password: room.password, hasPassword: room.hasPassword,
      membersOnlyEntry: room.membersOnlyEntry,
      bannedUserIds: room.bannedUserIds, heat: room.heat,
      listeners: room.listeners, totalMics: room.totalMics,
      wealthBadge: room.wealthBadge, isLocked: room.isLocked,
      isPinned: room.isPinned, isLive: room.isLive,
      jetCount: room.jetCount, createdAt: room.createdAt,
      occupiedSeats: occupied.slice(0, 5).map((seat: any) => ({
        seatNumber: seat.seatNumber, avatar: seat.avatar, userName: seat.userName,
      })),
      occupiedCount: occupied.length,
    };
  });

function roomCardsEqual(a: any[], b: any[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    for (const key of Object.keys(a[i])) {
      if (key === 'occupiedSeats' || key === 'bannedUserIds') {
        if (!shallowListEqual(a[i][key], b[i][key])) return false;
      } else if (!Object.is(a[i][key], b[i][key])) return false;
    }
  }
  return true;
}

const ownerRolesSelector = (app: any) => {
  const ownerIds = new Set(app.state.rooms.map((room: any) => room.ownerId));
  return app.state.users
    .filter((u: any) => ownerIds.has(u.id))
    .map((u: any) => ({ id: u.id, role: u.role }));
};

const gifterRowsSelector = (lbCategory: string) => (app: any) => {
  if (lbCategory !== 'gifters') return [];
  const firstOwnedRoomId = new Map<string, string>();
  for (const room of app.state.rooms) {
    if (!firstOwnedRoomId.has(room.ownerId)) firstOwnedRoomId.set(room.ownerId, room.id);
  }
  const firstRoomId = app.state.rooms[0]?.id;
  return app.state.users.map((u: any) => ({
    id: u.id, name: u.name, avatar: u.avatar, flag: u.flag,
    level: u.level, role: u.role, giftedGold: u.giftedGold ?? 0,
    roomId: firstOwnedRoomId.get(u.id) || firstRoomId,
  }));
};

function makeRooms() {
  return Array.from({ length: 65 }, (_, i) => ({
    id: `r${i + 1}`,
    title: i === 3 ? 'سهرة الخليج' : `room${i + 1}`,
    ownerId: String((i % 60) + 1),
    ownerName: `owner${(i % 60) + 1}`,
    ownerAvatar: `a${i}.png`,
    coverImage: i % 2 ? `c${i}.png` : undefined,
    backgroundImage: `bg${i}.png`,
    themeId: 'violet',
    welcomeMessage: 'hi',
    country: i % 3 === 0 ? 'السعودية' : 'اليمن',
    flag: '🇸🇦',
    category: i % 2 ? 'ترفيه' : 'دردشة',
    description: `desc${i}`,
    password: i === 1 ? 'secret' : undefined,
    hasPassword: i === 1,
    membersOnlyEntry: i === 2,
    bannedUserIds: i === 0 ? ['59'] : [],
    heat: 1000 - i * 10,
    listeners: i,
    totalMics: 20,
    wealthBadge: i === 0 ? 'ذهبية' : undefined,
    isLocked: i === 1,
    isPinned: i === 0,
    isLive: i % 4 === 0,
    jetCount: i % 3,
    createdAt: 100000 + i * 1000,
    seats: Array.from({ length: 20 }, (_, s) => ({
      seatNumber: s + 1,
      userId: s < 7 ? String(s + 1) : null,
      userName: s < 7 ? `user${s + 1}` : null,
      avatar: s < 7 ? `u${s + 1}.png` : null,
      isMuted: false,
    })),
    messages: [{ id: 'm1', text: 'hello' }],
  }));
}
function makeUsers() {
  return Array.from({ length: 60 }, (_, i) => ({
    id: String(i + 1), name: `user${i + 1}`, avatar: `u${i + 1}.png`,
    flag: '🇾🇪', level: 10 + (i % 5), role: i === 0 ? 'OWNER' : 'USER',
    gold: 1000, followers: 0, giftedGold: 5000 - i * 50,
  }));
}

// Old feed computation (pre-slice-44, whole records).
function oldFeed(rooms: any[], opts: any) {
  const pinned = rooms.find((r) => r.isPinned) || rooms[0];
  return rooms
    .filter((room) => {
      if (pinned && room.id === pinned.id && opts.topFilter === 'recommended' && !opts.searchQuery.trim()) return false;
      if (opts.dismissedIds.includes(room.id)) return false;
      if (opts.topFilter === 'country' && opts.selectedCountry !== 'الكل' && room.country !== opts.selectedCountry) return false;
      if (opts.subFilter === 'following') {
        if (opts.followedRoomIds.length > 0) {
          if (!opts.followedRoomIds.includes(room.id) && room.ownerId !== opts.me.id) return false;
        } else if (room.ownerId !== opts.me.id && room.listeners === 0) return false;
      }
      if (opts.subFilter === 'join') {
        const occupied = room.seats.filter((s: any) => Boolean(s.userId)).length;
        if (occupied >= room.totalMics) return false;
      }
      return matchesSearch(opts.searchQuery, [
        room.title, room.ownerName, room.id, room.ownerId,
        room.description, room.country, room.category,
      ]);
    })
    .sort((a, b) => {
      if (opts.me.svip >= 5) {
        const aMine = a.ownerId === opts.me.id ? 1 : 0;
        const bMine = b.ownerId === opts.me.id ? 1 : 0;
        if (aMine !== bMine) return bMine - aMine;
      }
      if (opts.topFilter === 'activity') return b.heat - a.heat;
      if (opts.topFilter === 'new') return (b.createdAt || 0) - (a.createdAt || 0);
      return 0;
    });
}
// New feed computation (card rows).
function newFeed(cards: any[], opts: any) {
  const pinned = cards.find((r) => r.isPinned) || cards[0];
  return cards
    .filter((room) => {
      if (pinned && room.id === pinned.id && opts.topFilter === 'recommended' && !opts.searchQuery.trim()) return false;
      if (opts.dismissedIds.includes(room.id)) return false;
      if (opts.topFilter === 'country' && opts.selectedCountry !== 'الكل' && room.country !== opts.selectedCountry) return false;
      if (opts.subFilter === 'following') {
        if (opts.followedRoomIds.length > 0) {
          if (!opts.followedRoomIds.includes(room.id) && room.ownerId !== opts.me.id) return false;
        } else if (room.ownerId !== opts.me.id && room.listeners === 0) return false;
      }
      if (opts.subFilter === 'join' && room.occupiedCount >= room.totalMics) return false;
      return matchesSearch(opts.searchQuery, [
        room.title, room.ownerName, room.id, room.ownerId,
        room.description, room.country, room.category,
      ]);
    })
    .sort((a, b) => {
      if (opts.me.svip >= 5) {
        const aMine = a.ownerId === opts.me.id ? 1 : 0;
        const bMine = b.ownerId === opts.me.id ? 1 : 0;
        if (aMine !== bMine) return bMine - aMine;
      }
      if (opts.topFilter === 'activity') return b.heat - a.heat;
      if (opts.topFilter === 'new') return (b.createdAt || 0) - (a.createdAt || 0);
      return 0;
    });
}

function equivalence() {
  console.log('— old vs narrowed logic equivalence —');
  const rooms = makeRooms();
  const users = makeUsers();
  const app: any = { state: { rooms, users } };
  const cards = roomCardsSelector(app);

  check('card row: rendered/entry fields only, no messages/background/theme',
    !('messages' in cards[0]) && !('backgroundImage' in cards[0])
    && !('themeId' in cards[0]) && !('welcomeMessage' in cards[0])
    && cards[0].occupiedCount === 7 && cards[0].occupiedSeats.length === 5);
  check('card row: entry gates preserved (banned/password/membersOnly/locked)',
    cards[0].bannedUserIds.includes('59') && cards[1].hasPassword === true
    && cards[1].password === 'secret' && cards[1].isLocked === true
    && cards[2].membersOnlyEntry === true);

  const base = {
    topFilter: 'recommended', subFilter: 'recent', selectedCountry: 'الكل',
    searchQuery: '', dismissedIds: [] as string[], followedRoomIds: [] as string[],
    me: { id: '1', svip: 0 },
  };
  const cases: Array<[string, any]> = [
    ['recommended+ pinned excluded', {}],
    ['activity sort', { topFilter: 'activity' }],
    ['new sort', { topFilter: 'new' }],
    ['country filter', { topFilter: 'country', selectedCountry: 'السعودية' }],
    ['Arabic search سهره', { searchQuery: 'سهره' }],
    ['join filter', { subFilter: 'join' }],
    ['following empty', { subFilter: 'following' }],
    ['following ids', { subFilter: 'following', followedRoomIds: ['r5', 'r9'] }],
    ['svip own-room pin', { me: { id: '2', svip: 9 } }],
    ['dismissed', { dismissedIds: ['r2', 'r3'] }],
  ];
  let feedOk = 0;
  for (const [, patch] of cases) {
    const opts = { ...base, ...patch };
    const a = oldFeed(rooms, opts).map((r: any) => r.id);
    const b = newFeed(cards, opts).map((r: any) => r.id);
    if (JSON.stringify(a) === JSON.stringify(b)) feedOk++;
  }
  check('feed filter/search/sort identical old vs cards (10 cases)', feedOk === 10, `${feedOk}/10`);

  // Leaderboard equivalence.
  const oldHosts = rooms.map((room) => ({
    id: room.id, name: room.title, avatar: room.ownerAvatar,
    flag: room.flag || '🇸🇦', level: 1, role: 'USER', metric: room.heat,
    subLabel: `${room.listeners} مستمع · حرارة ${formatCompactNumber(room.heat)}`,
    roomId: room.id,
  })).sort((a, b) => b.metric - a.metric);
  const newHosts = cards.map((room: any) => ({
    id: room.id, name: room.title, avatar: room.ownerAvatar,
    flag: room.flag || '🇸🇦', level: 1, role: 'USER', metric: room.heat,
    subLabel: `${room.listeners} مستمع · حرارة ${formatCompactNumber(room.heat)}`,
    roomId: room.id,
  })).sort((a: any, b: any) => b.metric - a.metric);
  check('hosts leaderboard identical old vs cards',
    JSON.stringify(oldHosts) === JSON.stringify(newHosts));

  const oldGifters = users.map((u) => ({
    id: u.id, name: u.name, avatar: u.avatar, flag: u.flag, level: u.level,
    role: u.role, metric: u.giftedGold ?? 0,
    subLabel: `ID:${u.id} · Lv.${u.level}`,
    roomId: rooms.find((r) => r.ownerId === u.id)?.id || rooms[0]?.id,
  })).sort((a, b) => b.metric - a.metric);
  const newGifters = gifterRowsSelector('gifters')(app).map((u: any) => ({
    id: u.id, name: u.name, avatar: u.avatar, flag: u.flag, level: u.level,
    role: u.role, metric: u.giftedGold,
    subLabel: `ID:${u.id} · Lv.${u.level}`, roomId: u.roomId,
  })).sort((a: any, b: any) => b.metric - a.metric);
  check('gifters leaderboard identical old vs rows',
    JSON.stringify(oldGifters) === JSON.stringify(newGifters));
  check('gifter rows gated: hosts tab selects none',
    gifterRowsSelector('hosts')(app).length === 0);

  const roles = ownerRolesSelector(app);
  check('owner roles: only room owners, id/role rows',
    roles.length === 60 && roles.every((r: any) => Object.keys(r).sort().join(',') === 'id,role')
    && roles[0].role === 'OWNER');
}

function simulation() {
  console.log('— wake simulation (100 broadcasts, 65 rooms, 60 users) —');
  let rooms = makeRooms();
  let users = makeUsers();
  const store = createSelectorStore<any>({ state: { rooms, users } });
  const wakes = { old: 0, cards: 0, ownerRoles: 0, giftersHosts: 0, giftersGifters: 0 };
  store.subscribeSelector(
    (app: any) => ({ rooms: app.state.rooms, users: app.state.users }),
    () => { wakes.old++; },
    (a: any, b: any) => a.rooms === b.rooms && a.users === b.users
  );
  store.subscribeSelector(roomCardsSelector, () => { wakes.cards++; }, roomCardsEqual);
  store.subscribeSelector(ownerRolesSelector, () => { wakes.ownerRoles++; }, shallowListEqual);
  store.subscribeSelector(gifterRowsSelector('hosts'), () => { wakes.giftersHosts++; }, shallowListEqual);
  store.subscribeSelector(gifterRowsSelector('gifters'), () => { wakes.giftersGifters++; }, shallowListEqual);

  const patchRoom = (id: string, patch: any) => {
    rooms = rooms.map((r) => (r.id === id ? { ...r, ...patch } : r));
    store.set({ state: { rooms, users } });
  };
  const patchUser = (id: string, patch: any) => {
    users = users.map((u) => (u.id === id ? { ...u, ...patch } : u));
    store.set({ state: { rooms, users } });
  };
  for (let i = 0; i < 20; i++) {
    const r = rooms[10];
    patchRoom('r11', { messages: [...r.messages, { id: `m${i}`, text: 'x' }] });
  }
  for (let i = 0; i < 20; i++) patchRoom('r12', { backgroundImage: `bg${i}.png`, themeId: `t${i}` });
  for (let i = 0; i < 20; i++) patchUser('30', { gold: 2000 + i, followers: i });
  for (let i = 0; i < 10; i++) patchRoom('r13', { heat: 5000 + i });
  for (let i = 0; i < 5; i++) patchRoom('r14', { listeners: 100 + i });
  for (let i = 0; i < 5; i++) {
    const r = rooms[14];
    patchRoom('r15', { seats: r.seats.map((s, idx) => idx === 0 ? { ...s, avatar: `new${i}.png` } : s) });
  }
  for (let i = 0; i < 5; i++) {
    const r = rooms[15];
    patchRoom('r16', { seats: r.seats.map((s, idx) => idx === 6 ? { ...s, avatar: `sixth${i}.png` } : s) });
  }
  for (let i = 0; i < 5; i++) patchUser('2', { role: i % 2 ? 'USER' : 'HOST' });
  for (let i = 0; i < 5; i++) patchUser('3', { giftedGold: 9000 + i });
  for (let i = 0; i < 5; i++) patchUser('40', { name: `renamed${i}` });

  check('old whole rooms+users consumer wakes on every broadcast (100/100)',
    wakes.old === 100, JSON.stringify(wakes));
  check('card rows wake only for rendered card changes (20)',
    wakes.cards === 20, JSON.stringify(wakes));
  check('owner roles wake only for owner role changes (5)',
    wakes.ownerRoles === 5, JSON.stringify(wakes));
  check('gifter rows on hosts tab never wake (0)',
    wakes.giftersHosts === 0, JSON.stringify(wakes));
  check('gifter rows on gifters tab wake for rendered rows (15)',
    wakes.giftersGifters === 15, JSON.stringify(wakes));
  metrics.wakes = wakes;
}

function staticWiring() {
  console.log('— static wiring + docs range —');
  const feed = fs.readFileSync(path.join(root, 'src/components/RoomsView.tsx'), 'utf8');
  check('RoomsView: no whole rooms/users/hosts section selected',
    !feed.includes('rooms: app.state.rooms')
    && !feed.includes('users: app.state.users')
    && !feed.includes('hosts: app.state.hosts'));
  check('RoomsView: card rows + owner roles + gated gifter rows wired',
    feed.includes('type RoomCard')
    && feed.includes('roomCardsEqual')
    && feed.includes('const ownerRoles = useAppSelector(')
    && feed.includes("if (lbCategory !== 'gifters') return [];")
    && feed.includes('occupiedCount: occupied.length'));

  const stillWideUsers = [
    'src/components/AgenciesView.tsx',
    'src/components/AgencyDashboardView.tsx',
    'src/components/SystemView.tsx',
  ];
  check('last 3 whole-list users consumers narrowed in slice 45',
    stillWideUsers.every((rel) =>
      !fs.readFileSync(path.join(root, rel), 'utf8').includes('users: app.state.users')));
  const stillWideRooms = [
    'src/components/AgencyDashboardView.tsx',
    'src/components/SystemView.tsx',
  ];
  check('last 2 whole-list rooms consumers narrowed in slice 45',
    stillWideRooms.every((rel) =>
      !fs.readFileSync(path.join(root, rel), 'utf8').includes('rooms: app.state.rooms')));
  metrics.stillWideUsers = [];
  metrics.stillWideRooms = [];

  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const deploy = fs.readFileSync(path.join(root, 'DEPLOY.md'), 'utf8');
  const arch = fs.readFileSync(path.join(root, 'ARCHITECTURE.md'), 'utf8');
  check('docs range 10-48 (README/DEPLOY/ARCHITECTURE, rows 41+42+43+44+45+46+47+48, head-48 publish)',
    readme.includes('الشرائح 10–60') && readme.includes('scripts/slice60-test.ts')
    && deploy.includes('نشر الشرائح المتراكمة 10–60')
    && deploy.includes('دفع رأس الشريحة 60 وحده فرعاً واحداً')
    && arch.includes('حالة الشرائح 10–60')
    && arch.includes('| 41 |') && arch.includes('| 42 |')
    && arch.includes('| 43 |') && arch.includes('| 44 |') && arch.includes('| 45 |') && arch.includes('| 46 |') && arch.includes('| 47 |') && arch.includes('| 48 |') && arch.includes('| 49 |'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice44.test', PRIMARY_ADMIN_PASSWORD: 'slice44-owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`server did not start:\n${serverLog.slice(-2000)}`);
}

async function stopServer() {
  if (!server) return;
  const proc = server;
  server = null;
  if (proc.exitCode === null) {
    proc.kill('SIGTERM');
    await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(5000)]);
    try { proc.kill('SIGKILL'); } catch { /* gone */ }
  }
  await sleep(400);
}

async function main() {
  equivalence();
  simulation();
  staticWiring();

  console.log('— live smoke —');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice44-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await (await fetch(`${BASE}/api/health`)).json();
    check('health ok', health.ok === true);
    const reg = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'slice44', email: 'a@slice44.test', password: 'slice44-pass-123' }),
    });
    const regJson = await reg.json();
    check('register works', Boolean(regJson.token));
    const rootHtml = await (await fetch(`${BASE}/`)).text();
    check('app shell served', rootHtml.includes('<div id="root">') || rootHtml.length > 100);
    check('no server errors in log', !/Error:|error:/.test(serverLog), serverLog.slice(-500));
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }

  console.log(`\nmetrics: ${JSON.stringify(metrics)}`);
  console.log(`slice44: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
