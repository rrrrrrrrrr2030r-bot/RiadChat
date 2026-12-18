// Slice 45 verification: narrowing the last whole users/rooms
// consumers (AgenciesView, AgencyDashboardView, SystemView) to
// rendered rows and tab/dialog/section-gated selections.
// Agencies: verified-agent rows, selected recipient row, picker rows
// only while open, URL-agent existence. Dashboard: telemetry
// aggregate, host seat rows, room cards gated by section, add-host
// defaults + picker rows gated by dialog. System: analytics options
// + one full record only while insight open, workspace/member/
// approved-agency/monitored rows gated by tab.
// Docs range extended 10-44 -> 10-47 -> 10-48 (slice 48).
// Simulation: 80 broadcasts; old users+rooms wakes 80/80, narrowed
// selectors wake only for rendered changes (see checks below).
// Live: local server smoke (health, register, shell), data/
// restored byte-identical afterwards.
// Run: bun x tsx scripts/slice45-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowEqual, shallowListEqual } from '../src/context/appStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3245;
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

// --- Selector mirrors: copied logic from the three components ---
const verifiedAgentsSelector = (app: any) =>
  app.state.users
    .filter((u: any) => u.isVerifiedAgent)
    .map((u: any) => ({ id: u.id, name: u.name, avatar: u.avatar, gold: u.gold }));
const recipientSelector = (recipientId: string) => (app: any) => {
  const recipient = app.state.users.find((u: any) => u.id === recipientId.trim());
  return recipient
    ? { id: recipient.id, name: recipient.name, avatar: recipient.avatar, gold: recipient.gold }
    : null;
};
const pickerUsersSelector = (pickerOpen: boolean) => (app: any) =>
  pickerOpen
    ? app.state.users.map((u: any) => ({
        id: u.id, name: u.name, avatar: u.avatar, flag: u.flag, gold: u.gold,
      }))
    : [];
const urlAgentExistsSelector = (urlAgentId: string) => (app: any) =>
  urlAgentId ? app.state.users.some((u: any) => u.id === urlAgentId) : false;

const roomTelemetrySelector = (app: any) => {
  const rooms = app.state.rooms;
  const totalListeners = rooms.reduce((sum: number, r: any) => sum + r.listeners, 0);
  const totalOccupiedMics = rooms.reduce(
    (sum: number, r: any) => sum + r.seats.filter((seat: any) => Boolean(seat.userId)).length,
    0
  );
  const totalMics = rooms.reduce((sum: number, r: any) => sum + r.totalMics, 0);
  return {
    roomCount: rooms.length,
    totalListeners,
    totalOccupiedMics,
    totalMics,
    occupancyPercent: totalMics > 0 ? Math.round((totalOccupiedMics / totalMics) * 100) : 0,
    maxHeat: Math.max(1, ...rooms.map((r: any) => r.heat)),
  };
};
const hostSeatRowsSelector = (app: any) => {
  const hostIds = new Set(app.state.hosts.map((h: any) => h.userId));
  const seatedByHost = new Map<string, any>();
  for (const room of app.state.rooms) {
    for (const seat of room.seats) {
      if (seat.userId && hostIds.has(seat.userId) && !seatedByHost.has(seat.userId)) {
        seatedByHost.set(seat.userId, {
          roomId: room.id,
          roomTitle: room.title,
          isSpeakingNow: Boolean(seat.isSpeaking && !seat.isMuted),
        });
      }
    }
  }
  return app.state.hosts.map((host: any) => ({
    userId: host.userId,
    seated: seatedByHost.get(host.userId) || null,
  }));
};
const hostSeatRowsEqual = (a: any[], b: any[]) =>
  a.length === b.length &&
  a.every((row, i) => row.userId === b[i].userId && shallowEqual(row.seated, b[i].seated));
const roomCardsSelector = (section: string) => (app: any) => {
  if (section !== 'all' && section !== 'rooms') return [];
  return app.state.rooms.map((room: any) => {
    const occupied = room.seats.filter((seat: any) => Boolean(seat.userId));
    return {
      id: room.id, title: room.title, ownerAvatar: room.ownerAvatar,
      isLocked: room.isLocked, flag: room.flag, ownerName: room.ownerName,
      category: room.category, listeners: room.listeners, heat: room.heat,
      totalMics: room.totalMics,
      occupiedSeats: occupied.slice(0, 5).map((seat: any) => ({
        seatNumber: seat.seatNumber, avatar: seat.avatar,
        userName: seat.userName, isSpeaking: seat.isSpeaking,
      })),
      occupiedCount: occupied.length,
    };
  });
};
function dashboardRoomCardsEqual(a: any[], b: any[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    for (const key of Object.keys(a[i])) {
      if (key === 'occupiedSeats') {
        if (!shallowListEqual(a[i][key], b[i][key])) return false;
      } else if (!Object.is(a[i][key], b[i][key])) return false;
    }
  }
  return true;
}
const addHostDefaultsSelector = (app: any) => {
  const hostIds = new Set(app.state.hosts.map((h: any) => h.userId));
  const firstNonHost = app.state.users.find((u: any) => !hostIds.has(u.id));
  return {
    userId: firstNonHost?.id || app.state.users[0]?.id || '',
    roomId: app.state.rooms[0]?.id || '',
  };
};
const nonHostUsersSelector = (addHostOpen: boolean) => (app: any) => {
  if (!addHostOpen) return [];
  const hostIds = new Set(app.state.hosts.map((h: any) => h.userId));
  return app.state.users
    .filter((u: any) => !hostIds.has(u.id))
    .map((u: any) => ({ id: u.id, name: u.name }));
};
const roomOptionsSelector = (addHostOpen: boolean) => (app: any) =>
  addHostOpen ? app.state.rooms.map((r: any) => ({ id: r.id, title: r.title })) : [];

const analyticsOptionsSelector = (topTab: string) => (app: any) =>
  topTab === 'quick'
    ? app.state.rooms.map((r: any) => ({ id: r.id, title: r.title, ownerId: r.ownerId }))
    : [];
const analyticsRoomSelector = (topTab: string, insight: string, selectedId: string) =>
  (app: any) =>
    topTab === 'quick' && insight !== 'none'
      ? app.state.rooms.find((r: any) => r.id === selectedId) || app.state.rooms[0] || null
      : null;
const workspaceRoomsSelector = (topTab: string, modSubTab: string) => (app: any) =>
  topTab === 'moderators' && modSubTab === 'workspace'
    ? app.state.rooms.map((r: any) => ({
        id: r.id, title: r.title, ownerId: r.ownerId, heat: r.heat,
      }))
    : [];
const memberRowsSelector = (topTab: string, superSubTab: string) => (app: any) =>
  topTab === 'superadmin' && superSubTab === 'users'
    ? app.state.users.map((u: any) => ({
        id: u.id, avatar: u.avatar, name: u.name, flag: u.flag, gold: u.gold,
        level: u.level, isVerifiedAgent: u.isVerifiedAgent, isBanned: u.isBanned,
      }))
    : [];
const approvedAgencyRowsSelector = (topTab: string, superSubTab: string) => (app: any) =>
  topTab === 'superadmin' && superSubTab === 'agencies'
    ? app.state.users
        .filter((u: any) => u.isVerifiedAgent)
        .map((u: any) => ({ id: u.id, avatar: u.avatar, name: u.name, gold: u.gold }))
    : [];
const monitoredRoomsSelector = (topTab: string, superSubTab: string) => (app: any) =>
  topTab === 'superadmin' && superSubTab === 'rooms'
    ? app.state.rooms.map((r: any) => ({
        id: r.id, title: r.title, ownerId: r.ownerId,
        listeners: r.listeners, heat: r.heat,
      }))
    : [];

function makeUsers() {
  return Array.from({ length: 60 }, (_, i) => ({
    id: String(i + 1), name: `user${i + 1}`, avatar: `u${i + 1}.png`,
    flag: '🇾🇪', level: 10 + (i % 5), role: i === 0 ? 'OWNER' : 'USER',
    gold: 1000 + i, followers: 0, isVerifiedAgent: i === 1 || i === 2,
    isBanned: i === 4,
  }));
}
function makeHosts() {
  return [1, 3, 5].map((n) => ({
    id: `h${n}`, userId: String(n), name: `user${n}`, avatar: `u${n}.png`,
    status: 'online', roomId: 'r2', roomTitle: 'room2',
    giftsReceivedGold: 100, targetGold: 1000, pendingCommissionGold: 10,
  }));
}
function makeRooms() {
  return Array.from({ length: 65 }, (_, i) => ({
    id: `r${i + 1}`,
    title: `room${i + 1}`,
    ownerId: String((i % 60) + 1),
    ownerName: `owner${(i % 60) + 1}`,
    ownerAvatar: `a${i}.png`,
    backgroundImage: `bg${i}.png`,
    flag: '🇸🇦',
    category: 'ترفيه',
    heat: i === 0 ? 100000 : 100 - i,
    listeners: i,
    totalMics: 20,
    isLocked: i === 1,
    seats: Array.from({ length: 20 }, (_, s) => ({
      seatNumber: s + 1,
      userId: i === 0 && s === 0 ? '1' : s < 3 ? String(s + 10) : null,
      userName: s < 3 ? `seated${s}` : null,
      avatar: s < 3 ? `s${s}.png` : null,
      isMuted: false,
      isSpeaking: false,
    })),
    messages: [{ id: 'm1', text: 'hello' }],
  }));
}

function equivalence() {
  console.log('— old vs narrowed logic equivalence —');
  const users = makeUsers();
  const rooms = makeRooms();
  const hosts = makeHosts();
  const app: any = { state: { users, rooms, hosts } };

  const verified = verifiedAgentsSelector(app);
  check('agencies: verified rows = old filter, rendered fields only',
    JSON.stringify(verified.map((u: any) => u.id)) ===
      JSON.stringify(users.filter((u) => u.isVerifiedAgent).map((u) => u.id)) &&
    verified.every((u: any) => Object.keys(u).sort().join(',') === 'avatar,gold,id,name'));
  check('agencies: recipient row = old find (trim, missing -> null)',
    recipientSelector(' 30 ')(app)?.id === '30' &&
    recipientSelector('nope')(app) === null &&
    recipientSelector('')(app) === null);
  check('agencies: picker rows gated (closed [] , open = all users rows)',
    pickerUsersSelector(false)(app).length === 0 &&
    pickerUsersSelector(true)(app).length === 60 &&
    pickerUsersSelector(true)(app)[0].flag === '🇾🇪');
  check('agencies: URL agent existence = old some()',
    urlAgentExistsSelector('2')(app) === true &&
    urlAgentExistsSelector('nope')(app) === false &&
    urlAgentExistsSelector('')(app) === false);

  const telemetry = roomTelemetrySelector(app);
  const oldTelemetry = {
    roomCount: rooms.length,
    totalListeners: rooms.reduce((sum, r) => sum + r.listeners, 0),
    totalOccupiedMics: rooms.reduce(
      (sum, r) => sum + r.seats.filter((s) => Boolean(s.userId)).length, 0),
    totalMics: rooms.reduce((sum, r) => sum + r.totalMics, 0),
    maxHeat: Math.max(1, ...rooms.map((r) => r.heat)),
  };
  check('dashboard: telemetry aggregate = old roomTelemetry + count',
    telemetry.roomCount === oldTelemetry.roomCount &&
    telemetry.totalListeners === oldTelemetry.totalListeners &&
    telemetry.totalOccupiedMics === oldTelemetry.totalOccupiedMics &&
    telemetry.totalMics === oldTelemetry.totalMics &&
    telemetry.maxHeat === oldTelemetry.maxHeat &&
    telemetry.occupancyPercent ===
      Math.round((oldTelemetry.totalOccupiedMics / oldTelemetry.totalMics) * 100));
  const seatRows = hostSeatRowsSelector(app);
  const oldLive = hosts.map((host) => {
    const seatedRoom = rooms.find((r) => r.seats.some((s) => s.userId === host.userId));
    const seatInfo = seatedRoom?.seats.find((s) => s.userId === host.userId);
    return {
      effectiveStatus: seatInfo ? 'on-mic' : host.status,
      isSpeakingNow: Boolean(seatInfo?.isSpeaking && !seatInfo?.isMuted),
      liveRoomId: seatedRoom?.id || host.roomId,
      liveRoomTitle: seatedRoom?.title || host.roomTitle,
    };
  });
  const newLive = hosts.map((host, index) => {
    const seated = seatRows[index]?.seated || null;
    return {
      effectiveStatus: seated ? 'on-mic' : host.status,
      isSpeakingNow: Boolean(seated?.isSpeakingNow),
      liveRoomId: seated?.roomId || host.roomId,
      liveRoomTitle: seated?.roomTitle || host.roomTitle,
    };
  });
  check('dashboard: live-host derivation identical old vs seat rows',
    JSON.stringify(oldLive) === JSON.stringify(newLive));
  const cards = roomCardsSelector('all')(app);
  check('dashboard: room cards gated by section, rendered fields only',
    cards.length === 65 && roomCardsSelector('hosts')(app).length === 0 &&
    roomCardsSelector('payouts')(app).length === 0 &&
    !('messages' in cards[0]) && !('backgroundImage' in cards[0]) &&
    cards[0].occupiedCount === 3 && cards[0].occupiedSeats.length === 3);
  check('dashboard: add-host defaults = old first non-host/first room',
    JSON.stringify(addHostDefaultsSelector(app)) ===
      JSON.stringify({ userId: '2', roomId: 'r1' }));
  check('dashboard: add-host rows gated (closed [] , open = non-hosts/rooms)',
    nonHostUsersSelector(false)(app).length === 0 &&
    roomOptionsSelector(false)(app).length === 0 &&
    nonHostUsersSelector(true)(app).length === 57 &&
    roomOptionsSelector(true)(app).length === 65);

  check('system: analytics options gated to quick tab',
    analyticsOptionsSelector('admin')(app).length === 0 &&
    analyticsOptionsSelector('quick')(app).length === 65 &&
    analyticsOptionsSelector('quick')(app)[0].ownerId === '1');
  check('system: analytics record only while insight open, fallback first',
    analyticsRoomSelector('quick', 'none', 'r3')(app) === null &&
    analyticsRoomSelector('admin', 'engagement', 'r3')(app) === null &&
    analyticsRoomSelector('quick', 'engagement', 'r3')(app)?.id === 'r3' &&
    analyticsRoomSelector('quick', 'hosts', 'gone')(app)?.id === 'r1');
  check('system: workspace/member/agency/monitored rows tab-gated',
    workspaceRoomsSelector('moderators', 'create')(app).length === 0 &&
    workspaceRoomsSelector('moderators', 'workspace')(app).length === 65 &&
    memberRowsSelector('superadmin', 'settings')(app).length === 0 &&
    memberRowsSelector('superadmin', 'users')(app).length === 60 &&
    approvedAgencyRowsSelector('superadmin', 'users')(app).length === 0 &&
    approvedAgencyRowsSelector('superadmin', 'agencies')(app).length === 2 &&
    monitoredRoomsSelector('superadmin', 'users')(app).length === 0 &&
    monitoredRoomsSelector('superadmin', 'rooms')(app).length === 65);
  const member = memberRowsSelector('superadmin', 'users')(app)[4];
  check('system: member row carries ban/agent/gold/level rendered fields',
    member.isBanned === true && member.gold === 1004 && member.level === 14);
}

function simulation() {
  console.log('— wake simulation (80 broadcasts, 65 rooms, 60 users) —');
  let users = makeUsers();
  let rooms = makeRooms();
  const hosts = makeHosts();
  const store = createSelectorStore<any>({ state: { users, rooms, hosts } });
  const wakes: Record<string, number> = {
    old: 0, verified: 0, recipient: 0, pickerClosed: 0, pickerOpen: 0,
    telemetry: 0, hostSeats: 0, cardsAll: 0, cardsHosts: 0,
    nonHostClosed: 0, nonHostOpen: 0, defaults: 0,
    memberClosed: 0, memberOpen: 0, approved: 0,
    monitoredClosed: 0, monitoredOpen: 0, workspace: 0,
    analyticsOptions: 0, analyticsClosed: 0, analyticsOpen: 0,
  };
  const sub = (name: string, selector: any, equal?: any) =>
    store.subscribeSelector(selector, () => { wakes[name]++; }, equal);
  sub('old', (app: any) => ({ users: app.state.users, rooms: app.state.rooms }),
    (a: any, b: any) => a.users === b.users && a.rooms === b.rooms);
  sub('verified', verifiedAgentsSelector, shallowListEqual);
  sub('recipient', recipientSelector('30'), shallowEqual);
  sub('pickerClosed', pickerUsersSelector(false), shallowListEqual);
  sub('pickerOpen', pickerUsersSelector(true), shallowListEqual);
  sub('telemetry', roomTelemetrySelector, shallowEqual);
  sub('hostSeats', hostSeatRowsSelector, hostSeatRowsEqual);
  sub('cardsAll', roomCardsSelector('all'), dashboardRoomCardsEqual);
  sub('cardsHosts', roomCardsSelector('hosts'), dashboardRoomCardsEqual);
  sub('nonHostClosed', nonHostUsersSelector(false), shallowListEqual);
  sub('nonHostOpen', nonHostUsersSelector(true), shallowListEqual);
  sub('defaults', addHostDefaultsSelector, shallowEqual);
  sub('memberClosed', memberRowsSelector('superadmin', 'settings'), shallowListEqual);
  sub('memberOpen', memberRowsSelector('superadmin', 'users'), shallowListEqual);
  sub('approved', approvedAgencyRowsSelector('superadmin', 'agencies'), shallowListEqual);
  sub('monitoredClosed', monitoredRoomsSelector('superadmin', 'users'), shallowListEqual);
  sub('monitoredOpen', monitoredRoomsSelector('superadmin', 'rooms'), shallowListEqual);
  sub('workspace', workspaceRoomsSelector('moderators', 'workspace'), shallowListEqual);
  sub('analyticsOptions', analyticsOptionsSelector('quick'), shallowListEqual);
  sub('analyticsClosed', analyticsRoomSelector('quick', 'none', 'r1'));
  sub('analyticsOpen', analyticsRoomSelector('quick', 'engagement', 'r1'));

  const patchUser = (id: string, patch: any) => {
    users = users.map((u) => (u.id === id ? { ...u, ...patch } : u));
    store.set({ state: { users, rooms, hosts } });
  };
  const patchRoom = (id: string, patch: any) => {
    rooms = rooms.map((r) => (r.id === id ? { ...r, ...patch } : r));
    store.set({ state: { users, rooms, hosts } });
  };
  for (let i = 0; i < 20; i++) patchUser('30', { followers: i + 1 });
  for (let i = 0; i < 20; i++) {
    const r = rooms[10];
    patchRoom('r11', {
      messages: [...r.messages, { id: `m${i}`, text: 'x' }],
      backgroundImage: `bg${i}.png`,
    });
  }
  for (let i = 0; i < 10; i++) patchUser('2', { gold: 5000 + i });
  for (let i = 0; i < 10; i++) patchRoom('r13', { heat: 200 + i });
  for (let i = 0; i < 5; i++) patchRoom('r14', { listeners: 100 + i });
  for (let i = 0; i < 5; i++) {
    const r = rooms[0];
    patchRoom('r1', {
      seats: r.seats.map((s, idx) => (idx === 0 ? { ...s, isSpeaking: i % 2 === 0 } : s)),
    });
  }
  for (let i = 0; i < 5; i++) patchUser('40', { name: `renamed${i}` });
  for (let i = 0; i < 5; i++) patchUser('30', { gold: 9000 + i });

  check('old whole users+rooms consumer wakes on every broadcast (80/80)',
    wakes.old === 80, JSON.stringify(wakes));
  check('agencies: verified 10, recipient 5, picker closed 0 / open 20',
    wakes.verified === 10 && wakes.recipient === 5 &&
    wakes.pickerClosed === 0 && wakes.pickerOpen === 20, JSON.stringify(wakes));
  check('dashboard: telemetry 5, host seats 5, cards all 20 / hosts 0',
    wakes.telemetry === 5 && wakes.hostSeats === 5 &&
    wakes.cardsAll === 20 && wakes.cardsHosts === 0, JSON.stringify(wakes));
  check('dashboard: add-host closed 0, open name-only 5, defaults 0',
    wakes.nonHostClosed === 0 && wakes.nonHostOpen === 5 && wakes.defaults === 0,
    JSON.stringify(wakes));
  check('system: member closed 0 / open 20, approved 10',
    wakes.memberClosed === 0 && wakes.memberOpen === 20 && wakes.approved === 10,
    JSON.stringify(wakes));
  check('system: monitored closed 0 / open 15, workspace 10',
    wakes.monitoredClosed === 0 && wakes.monitoredOpen === 15 && wakes.workspace === 10,
    JSON.stringify(wakes));
  check('system: analytics options 0, record closed 0 / open 5',
    wakes.analyticsOptions === 0 && wakes.analyticsClosed === 0 &&
    wakes.analyticsOpen === 5, JSON.stringify(wakes));
  metrics.wakes = wakes;
}

function staticWiring() {
  console.log('— static wiring + docs range —');
  const agencies = fs.readFileSync(path.join(root, 'src/components/AgenciesView.tsx'), 'utf8');
  const dashboard = fs.readFileSync(path.join(root, 'src/components/AgencyDashboardView.tsx'), 'utf8');
  const system = fs.readFileSync(path.join(root, 'src/components/SystemView.tsx'), 'utf8');
  check('no whole users/rooms section selected in the three screens',
    [agencies, dashboard, system].every((src) =>
      !src.includes('users: app.state.users') && !src.includes('rooms: app.state.rooms')));
  check('agencies: verified/recipient/picker/url rows wired',
    agencies.includes('const verifiedAgents = useAppSelector(') &&
    agencies.includes('const foundRecipient = useAppSelector(') &&
    agencies.includes('const pickerUsers = useAppSelector(') &&
    agencies.includes('pickerOpen') &&
    agencies.includes('const urlAgentExists = useAppSelector('));
  check('dashboard: telemetry/seat rows/cards/defaults/gated pickers wired',
    dashboard.includes('const roomTelemetry = useAppSelector(') &&
    dashboard.includes('const hostSeatRows = useAppSelector(') &&
    dashboard.includes('const roomCards = useAppSelector(') &&
    dashboard.includes("if (section !== 'all' && section !== 'rooms') return [];") &&
    dashboard.includes('const addHostDefaults = useAppSelector(') &&
    dashboard.includes('const nonHostUsers = useAppSelector(') &&
    dashboard.includes('const roomOptions = useAppSelector('));
  check('system: tab-gated rows + one analytics record wired',
    system.includes('const analyticsRoomOptions = useAppSelector(') &&
    system.includes('const analyticsRoom = useAppSelector(') &&
    system.includes("ownerInsightTab !== 'none'") &&
    system.includes('const workspaceRooms = useAppSelector(') &&
    system.includes('const memberRows = useAppSelector(') &&
    system.includes('const approvedAgencyRows = useAppSelector(') &&
    system.includes('const monitoredRooms = useAppSelector('));

  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const deploy = fs.readFileSync(path.join(root, 'DEPLOY.md'), 'utf8');
  const arch = fs.readFileSync(path.join(root, 'ARCHITECTURE.md'), 'utf8');
  check('docs range 10-48 (README/DEPLOY/ARCHITECTURE, rows 41-48, head-48 publish)',
    readme.includes('الشرائح 10–59') && readme.includes('scripts/slice59-test.ts') &&
    deploy.includes('نشر الشرائح المتراكمة 10–59') &&
    deploy.includes('دفع رأس الشريحة 59 وحده فرعاً واحداً') &&
    arch.includes('حالة الشرائح 10–59') &&
    arch.includes('| 41 |') && arch.includes('| 42 |') &&
    arch.includes('| 43 |') && arch.includes('| 44 |') && arch.includes('| 45 |') && arch.includes('| 46 |') && arch.includes('| 47 |') && arch.includes('| 48 |') && arch.includes('| 49 |'));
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice45.test', PRIMARY_ADMIN_PASSWORD: 'slice45-owner-pass-123',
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
  const stash = path.join(root, 'data.slice45-stash');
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
      body: JSON.stringify({ name: 'slice45', email: 'a@slice45.test', password: 'slice45-pass-123' }),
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
  console.log(`slice45: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
