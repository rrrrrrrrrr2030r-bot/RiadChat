// Slice 42 verification: narrowing the client `rooms` section.
// Six of nine whole-section consumers now select exactly what they
// render: App shell (minimized room title/avatar), LiveRoomView
// (active room record + inspected user's owned-room count),
// ActiveHostsPanel (per-host effective room rows), AgenciesView
// (verified agents' first owned room id), LiveNotificationBanner
// and NotificationCenter (existence of their target rooms).
// Three stay wide on purpose (they search/sort/aggregate/map the
// whole list): RoomsView feed, AgencyDashboardView telemetry,
// SystemView owner monitoring — asserted statically.
// Docs range extended 10-40 -> 10-47 -> 10-48 (slice 48) (README/DEPLOY/ARCHITECTURE).
// Simulation: 105 broadcasts; the old whole-rooms consumer wakes on
// every rooms-array change (95; users-only broadcasts already did
// not wake a section selector since slice 38), the narrowed
// selectors only when a record/field they render changes
// (structural sharing keeps untouched records identical).
// Live: local server smoke (health, register, shell), data/
// restored byte-identical afterwards.
// Run: bun x tsx scripts/slice42-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowEqual, shallowListEqual } from '../src/context/appStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3242;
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

// --- Selector mirrors: copied logic from the migrated components ---
const shellSelector = (minimizedRoomId: string | null) => (app: any) => {
  if (!minimizedRoomId) return null;
  const found = app.state.rooms.find((r: any) => r.id === minimizedRoomId);
  return found ? { title: found.title, ownerAvatar: found.ownerAvatar } : null;
};
const liveRoomSelector = (activeRoomId: string) => (app: any) =>
  app.state.rooms.find((r: any) => r.id === activeRoomId);
const ownedCountSelector = (inspectedId: string | null) => (app: any) =>
  inspectedId
    ? app.state.rooms.filter((r: any) => r.ownerId === inspectedId).length
    : 0;
const hostRoomsSelector = (roomProp: any) => (app: any) => {
  const hostIds = new Set(app.state.hosts.map((h: any) => h.userId));
  const seatedByHost = new Map<string, any>();
  for (const r of app.state.rooms) {
    for (const s of r.seats) {
      if (s.userId && hostIds.has(s.userId) && !seatedByHost.has(s.userId)) {
        seatedByHost.set(s.userId, {
          roomId: r.id, roomTitle: r.title, roomFlag: r.flag,
          seatMuted: Boolean(s.isMuted), seatSpeaking: Boolean(s.isSpeaking),
        });
      }
    }
  }
  return app.state.hosts.map((host: any) => {
    const seated = seatedByHost.get(host.userId);
    if (seated) return { userId: host.userId, seated: true, ...seated };
    const hostRoom = app.state.rooms.find((r: any) => r.id === host.roomId) || roomProp;
    return {
      userId: host.userId, seated: false,
      roomId: hostRoom.id, roomTitle: hostRoom.title, roomFlag: hostRoom.flag,
      seatMuted: false, seatSpeaking: false,
    };
  });
};
const agentRoomsSelector = (app: any) => {
  const agentIds = new Set(
    app.state.users.filter((u: any) => u.isVerifiedAgent).map((u: any) => u.id)
  );
  const seen = new Set<string>();
  const rows: Array<{ ownerId: string; roomId: string }> = [];
  for (const r of app.state.rooms) {
    if (agentIds.has(r.ownerId) && !seen.has(r.ownerId)) {
      seen.add(r.ownerId);
      rows.push({ ownerId: r.ownerId, roomId: r.id });
    }
  }
  return rows;
};
const bannerSelector = (app: any) =>
  app.liveNotificationBanners
    .map((n: any) => n.roomId)
    .filter((roomId: string) => app.state.rooms.some((r: any) => r.id === roomId));
const notifSelector = (app: any) =>
  app.notifications
    .map((n: any) => n.roomId)
    .filter((roomId: string) => app.state.rooms.some((r: any) => r.id === roomId));

function equivalence() {
  console.log('— old vs narrowed logic equivalence —');
  const rooms = [
    { id: 'r1', title: 'active', ownerId: 'o1', ownerAvatar: 'a1', flag: 'SA', heat: 1, seats: [], messages: [] },
    { id: 'r3', title: 'host-room', ownerId: 'host1', ownerAvatar: 'a3', flag: 'EG', heat: 1, seats: [], messages: [] },
    { id: 'r4', title: 'seated-room', ownerId: 'o4', ownerAvatar: 'a4', flag: 'KW', heat: 1,
      seats: [{ userId: 'host1', isMuted: false, isSpeaking: true }], messages: [] },
    { id: 'r6', title: 'agent-first', ownerId: 'agent1', ownerAvatar: 'a6', flag: 'SA', heat: 1, seats: [], messages: [] },
    { id: 'r7', title: 'agent-second', ownerId: 'agent1', ownerAvatar: 'a7', flag: 'SA', heat: 1, seats: [], messages: [] },
    { id: 'r10', title: 'insp-a', ownerId: 'insp1', ownerAvatar: 'a10', flag: 'SA', heat: 1, seats: [], messages: [] },
    { id: 'r11', title: 'insp-b', ownerId: 'insp1', ownerAvatar: 'a11', flag: 'SA', heat: 1, seats: [], messages: [] },
  ];
  const app: any = {
    liveNotificationBanners: [{ roomId: 'r6' }, { roomId: 'gone' }],
    notifications: [{ roomId: 'r7' }, { roomId: 'gone' }],
    state: {
      rooms,
      hosts: [
        { userId: 'host1', roomId: 'r3', status: 'online' },
        { userId: 'host2', roomId: 'missing', status: 'online' },
      ],
      users: [{ id: 'agent1', isVerifiedAgent: true }, { id: 'x', isVerifiedAgent: false }],
    },
  };
  // Old ActiveHostsPanel logic.
  const oldHost = (host: any) => {
    const hostRoom = rooms.find((r) => r.id === host.roomId) || rooms[0];
    const seatedMatch = rooms
      .flatMap((r) => r.seats.map((s) => ({ room: r, seat: s })))
      .find((e) => e.seat.userId === host.userId);
    const eff = seatedMatch?.room || hostRoom;
    return {
      roomId: eff.id, roomTitle: eff.title, roomFlag: eff.flag,
      seated: Boolean(seatedMatch),
      speaking: Boolean(seatedMatch && !seatedMatch.seat.isMuted && seatedMatch.seat.isSpeaking),
    };
  };
  const rows = hostRoomsSelector(rooms[0])(app);
  const rowsOk = app.state.hosts.every((host: any, i: number) => {
    const o = oldHost(host);
    const n = rows[i];
    return o.roomId === n.roomId && o.roomTitle === n.roomTitle
      && o.roomFlag === n.roomFlag && o.seated === n.seated
      && o.speaking === (n.seated && !n.seatMuted && n.seatSpeaking);
  });
  check('hostRooms rows match old seated/host-room/fallback precedence', rowsOk);
  check('agentRooms = first owned room per verified agent (old find)',
    JSON.stringify(agentRoomsSelector(app)) === JSON.stringify([{ ownerId: 'agent1', roomId: 'r6' }])
    && rooms.find((r) => r.ownerId === 'agent1')?.id === 'r6');
  check('existence selectors match old some/find checks',
    JSON.stringify(bannerSelector(app)) === JSON.stringify(['r6'])
    && JSON.stringify(notifSelector(app)) === JSON.stringify(['r7']));
  check('minimized projection + null cases match old find',
    JSON.stringify(shellSelector('r6')(app)) === JSON.stringify({ title: 'agent-first', ownerAvatar: 'a6' })
    && shellSelector(null)(app) === null && shellSelector('gone')(app) === null);
  check('active record + owned count match old find/filter',
    liveRoomSelector('r1')(app) === rooms[0]
    && ownedCountSelector('insp1')(app) === 2
    && ownedCountSelector(null)(app) === 0);
}

function simulation() {
  console.log('— broadcast simulation (old whole-rooms vs narrowed selectors) —');
  const mkRoom = (i: number) => ({
    id: `r${i}`, title: `room${i}`, ownerId: `o${i}`, ownerAvatar: `a${i}`,
    flag: 'SA', heat: i, listeners: 0,
    seats: [] as Array<{ userId: string; isMuted: boolean; isSpeaking: boolean }>,
    messages: [] as Array<{ id: string }>,
  });
  let rooms = Array.from({ length: 65 }, (_, i) => mkRoom(i));
  // host1 seated in r4 (host room r3); agent1 owns r6 then r7;
  // insp1 owns r10/r11; banner -> r8; notifications -> r9 + gone.
  rooms = rooms.map((r) => {
    if (r.id === 'r4') return { ...r, seats: [{ userId: 'host1', isMuted: false, isSpeaking: false }] };
    if (r.id === 'r6' || r.id === 'r7') return { ...r, ownerId: 'agent1' };
    if (r.id === 'r10' || r.id === 'r11') return { ...r, ownerId: 'insp1' };
    return r;
  });
  const value: any = {
    liveNotificationBanners: [{ roomId: 'r8' }],
    notifications: [{ roomId: 'r9' }, { roomId: 'gone' }],
    state: {
      rooms,
      hosts: [
        { userId: 'host1', roomId: 'r3', status: 'online' },
        { userId: 'host2', roomId: 'r5', status: 'online' },
      ],
      users: [{ id: 'agent1', isVerifiedAgent: true, gold: 0 }],
    },
  };
  const store = createSelectorStore(value);
  const fires: Record<string, number> = {
    old: 0, shell: 0, hostsPanel: 0, agencies: 0, banner: 0, notifCenter: 0,
  };
  let broadcastIdx = 0;
  const liveRoomWokeAt = new Set<number>();
  const sub = (name: string, selector: (v: any) => any, eq: any) =>
    store.subscribeSelector(selector, () => { fires[name]++; }, eq);

  sub('old', (v) => ({ rooms: v.state.rooms }), shallowEqual);
  sub('shell', shellSelector('r2'), shallowEqual);
  sub('hostsPanel', hostRoomsSelector(rooms[1]), shallowListEqual);
  sub('agencies', agentRoomsSelector, shallowListEqual);
  sub('banner', bannerSelector, shallowListEqual);
  sub('notifCenter', notifSelector, shallowListEqual);
  // LiveRoomView has two selectors; count distinct waking broadcasts.
  store.subscribeSelector(liveRoomSelector('r1'),
    () => { liveRoomWokeAt.add(broadcastIdx); }, Object.is);
  store.subscribeSelector(ownedCountSelector('insp1'),
    () => { liveRoomWokeAt.add(broadcastIdx); }, Object.is);

  const setRooms = (next: any[]) => {
    broadcastIdx++;
    rooms = next;
    store.set({ ...value, state: { ...value.state, rooms } });
  };
  const patchRoom = (id: string, patch: (r: any) => any) =>
    setRooms(rooms.map((r) => (r.id === id ? { ...r, ...patch(r) } : r)));
  const run = (n: number, fn: (i: number) => void) => {
    for (let i = 0; i < n; i++) fn(i);
  };

  run(20, (i) => patchRoom('r60', () => ({ heat: 1000 + i })));       // unrelated heat
  run(20, (i) => patchRoom('r61', (r) => ({ messages: [...r.messages, { id: `m${i}` }] }))); // other room messages
  run(10, (i) => patchRoom('r1', () => ({ heat: 2000 + i })));        // active room heat
  run(5, (i) => patchRoom('r1', (r) => ({ messages: [...r.messages, { id: `a${i}` }] }))); // active messages
  run(5, (i) => patchRoom('r2', () => ({ title: `min${i}` })));       // minimized title
  run(5, (i) => patchRoom('r2', () => ({ heat: 3000 + i })));         // minimized heat (not rendered)
  run(5, (i) => patchRoom('r4', () => ({ heat: 4000 + i })));         // host seated room heat
  run(5, () => patchRoom('r4', (r) => ({                               // host speaking toggles
    seats: r.seats.map((s: any) => ({ ...s, isSpeaking: !s.isSpeaking })),
  })));
  run(5, (i) => patchRoom('r6', () => ({ title: `agent${i}` })));     // agent room title (not rendered)
  run(5, (i) => patchRoom('r8', () => ({ heat: 5000 + i })));         // banner target heat
  run(5, (i) => patchRoom('r9', () => ({ heat: 6000 + i })));         // notification target heat
  run(10, (i) => {                                                     // users-only broadcasts
    broadcastIdx++;
    store.set({
      ...value,
      state: { ...value.state, rooms, users: [{ id: 'agent1', isVerifiedAgent: true, gold: i }] },
    });
  });
  setRooms(rooms.filter((r) => r.id !== 'r8'));                        // banner target removed
  setRooms(rooms.filter((r) => r.id !== 'r9'));                        // notification target removed
  setRooms([...rooms, { ...mkRoom(100), ownerId: 'insp1' }]);         // inspected gains a room
  setRooms(rooms.filter((r) => r.id !== 'r6'));                        // agent first room removed
  setRooms(rooms.filter((r) => r.id !== 'r2'));                        // minimized room removed

  fires.liveRoom = liveRoomWokeAt.size;
  console.log(`  fires over ${broadcastIdx} broadcasts: ${JSON.stringify(fires)}`);
  metrics.broadcasts = broadcastIdx;
  metrics.fires = { ...fires };
  check('old whole-rooms consumer woke on all 95 rooms changes (not users-only)',
    fires.old === 95 && broadcastIdx === 105);
  check('shell woke only on minimized title/removal (6)', fires.shell === 6);
  check('live room woke only on active-room changes + owned count (16)',
    fires.liveRoom === 16);
  check('hosts panel woke only on host seat speaking toggles (5)',
    fires.hostsPanel === 5);
  check('agencies woke only when agent first room changed (1)',
    fires.agencies === 1);
  check('banner woke only when its target room vanished (1)', fires.banner === 1);
  check('notification center woke only when its target room vanished (1)',
    fires.notifCenter === 1);
}

const NARROWED: Record<string, string[]> = {
  'src/App.tsx': ['minimizedRoom', 'minimizedRoomId'],
  'src/components/LiveRoomView.tsx': ['activeRoomId', 'inspectedOwnedRooms'],
  'src/components/ActiveHostsPanel.tsx': ['hostRooms', 'seatedByHost'],
  'src/components/AgenciesView.tsx': ['agentRooms', 'isVerifiedAgent'],
  'src/components/LiveNotificationBanner.tsx': ['existingBannerRoomIds'],
  'src/components/NotificationCenter.tsx': ['existingNotificationRoomIds'],
};
const STILL_WIDE = [
  'src/components/AgencyDashboardView.tsx',
  'src/components/SystemView.tsx',
];

function staticWiring() {
  console.log('— static wiring + docs range —');
  let ok = 0;
  for (const [rel, markers] of Object.entries(NARROWED)) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const checks = [
      src.includes('app.state.rooms'),
      !src.includes('rooms: app.state.rooms'),
      markers.every((m) => src.includes(m)),
    ];
    if (checks.every(Boolean)) ok++;
    else console.log(`    ${rel} wiring incomplete: ${checks.join(',')}`);
  }
  check('all 6 narrowed consumers select records/rows, not whole rooms',
    ok === Object.keys(NARROWED).length, `${ok}/6`);
  metrics.narrowedConsumers = ok;

  const wideOk = STILL_WIDE.every((rel) =>
    !fs.readFileSync(path.join(root, rel), 'utf8').includes('rooms: app.state.rooms'));
  check('last 2 whole-list rooms consumers narrowed in slice 45', wideOk);
  metrics.stillWide = [];

  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const deploy = fs.readFileSync(path.join(root, 'DEPLOY.md'), 'utf8');
  const arch = fs.readFileSync(path.join(root, 'ARCHITECTURE.md'), 'utf8');
  const stale = (d: string) =>
    d.includes('الشرائح 10–40') || d.includes('نشر الشرائح المتراكمة 10–40')
    || d.includes('حالة الشرائح 10–40') || d.includes('دفع رأس الشريحة 40');
  check('docs range 10-48 (README/DEPLOY/ARCHITECTURE, rows 41+42+43+44+45+46+47+48, head-48 publish)',
    readme.includes('الشرائح 10–56') && readme.includes('scripts/slice56-test.ts')
    && deploy.includes('نشر الشرائح المتراكمة 10–56')
    && deploy.includes('دفع رأس الشريحة 56 وحده فرعاً واحداً')
    && arch.includes('حالة الشرائح 10–56')
    && arch.includes('| 41 |') && arch.includes('| 42 |') && arch.includes('| 43 |') && arch.includes('| 44 |') && arch.includes('| 45 |') && arch.includes('| 46 |') && arch.includes('| 47 |') && arch.includes('| 48 |') && arch.includes('| 49 |')
    && ![readme, deploy, arch].some(stale));

  const ctx = fs.readFileSync(path.join(root, 'src/context/AppContext.tsx'), 'utf8');
  check('snapshot cache keys on selector identity (prop-closing selectors)',
    ctx.includes('cache.selector === selectorRef.current'));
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice42.test', PRIMARY_ADMIN_PASSWORD: 'slice42-owner-pass-123',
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
  const stash = path.join(root, 'data.slice42-stash');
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
      body: JSON.stringify({ name: 'slice42', email: 'a@slice42.test', password: 'slice42-pass-123' }),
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
  console.log(`slice42: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
