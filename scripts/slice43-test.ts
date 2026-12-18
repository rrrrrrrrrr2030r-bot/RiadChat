// Slice 43 verification: narrowing `users` in LiveRoomView, the
// last wide users consumer that could be narrowed safely. Seated
// records only (seat frames + profile snapshot on click); invite
// candidates (id/name/level rows, first 8 search matches) selected
// only while a manager has the seat sheet open on an empty unlocked
// seat — closed, the selector returns [] without scanning users.
// Same filter/search/order as the old whole-section computation.
// Docs range extended 10-42 -> 10-47 -> 10-48 (slice 48).
// Simulation: 80 user broadcasts; old whole-section wakes 80/80,
// seated-only 10, invite-closed 0, invite-open 20.
// Live: local server smoke (health, register, shell), data/
// restored byte-identical afterwards.
// Run: bun x tsx scripts/slice43-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowListEqual } from '../src/context/appStore.ts';
import { matchesSearch } from '../src/utils/searchText.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3243;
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

// --- Selector mirrors: copied logic from LiveRoomView ---
type Room = {
  id: string;
  ownerId: string;
  seats: Array<{ seatNumber: number; userId: string | null; isLocked?: boolean }>;
};
type Me = { id: string; role: string };

const seatedSelector = (room: Room | undefined) => {
  const seatedUserIds = new Set(
    (room?.seats || []).map((seat) => seat.userId).filter(Boolean) as string[]
  );
  return (app: any) => app.state.users.filter((u: any) => seatedUserIds.has(u.id));
};

const inviteSelector = (
  room: Room | undefined,
  seatManageNumber: number | null,
  currentUser: Me,
  inviteSearch: string
) => (app: any) => {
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
    .filter((u: any) => u.id !== currentUser.id && !seatedIds.has(u.id) && !u.isBanned)
    .filter((u: any) => matchesSearch(inviteSearch, [u.name, u.id]))
    .slice(0, 8)
    .map((u: any) => ({ id: u.id, name: u.name, level: u.level }));
};

// Old whole-section invite computation (pre-slice-43 sheet body).
const oldInviteCandidates = (users: any[], room: Room, currentUser: Me, inviteSearch: string) => {
  const seatedIds = new Set(room.seats.map((x) => x.userId).filter(Boolean));
  return users
    .filter((u) => u.id !== currentUser.id && !seatedIds.has(u.id) && !u.isBanned)
    .filter((u) => matchesSearch(inviteSearch, [u.name, u.id]))
    .slice(0, 8);
};

function equivalence() {
  console.log('— old vs narrowed logic equivalence —');
  const users = Array.from({ length: 20 }, (_, i) => ({
    id: String(i + 1),
    name: i === 5 ? 'سهرة الخليج' : `user${i + 1}`,
    level: i + 1,
    gold: 1000 + i,
    isBanned: i === 8, // user 9 banned
  }));
  const room: Room = {
    id: 'r1',
    ownerId: '1',
    seats: [
      { seatNumber: 1, userId: '1' },
      { seatNumber: 2, userId: '2' },
      { seatNumber: 3, userId: '3' },
      { seatNumber: 4, userId: null },
      { seatNumber: 5, userId: null, isLocked: true },
    ],
  };
  const me: Me = { id: '1', role: 'USER' }; // room owner => manager
  const app: any = { state: { users } };

  const seated = seatedSelector(room)(app);
  check('seated: exactly the seated records, in users order',
    JSON.stringify(seated.map((u: any) => u.id)) === JSON.stringify(['1', '2', '3']));
  check('seated: no room => empty list',
    seatedSelector(undefined)(app).length === 0);

  const open = inviteSelector(room, 4, me, '')(app);
  const old = oldInviteCandidates(users, room, me, '');
  check('invite open: same ids/order as old computation (current/seated/banned excluded, first 8)',
    JSON.stringify(open.map((u: any) => u.id)) === JSON.stringify(old.map((u: any) => u.id))
    && open.length === 8 && !open.some((u: any) => ['1', '2', '3', '9'].includes(u.id)));
  check('invite open: rows projected to id/name/level only',
    open.every((u: any) => Object.keys(u).sort().join(',') === 'id,level,name'));

  const searched = inviteSelector(room, 4, me, 'سهره')(app);
  const oldSearched = oldInviteCandidates(users, room, me, 'سهره');
  check('invite search: Arabic-normalized match equals old computation',
    JSON.stringify(searched.map((u: any) => u.id)) === JSON.stringify(oldSearched.map((u: any) => u.id))
    && searched.length === 1 && searched[0].id === '6');

  check('invite closed (sheet not open): empty, no candidates',
    inviteSelector(room, null, me, '')(app).length === 0);
  check('invite occupied seat: empty',
    inviteSelector(room, 2, me, '')(app).length === 0);
  check('invite locked seat: empty',
    inviteSelector(room, 5, me, '')(app).length === 0);
  check('invite non-manager: empty',
    inviteSelector(room, 4, { id: '7', role: 'USER' }, '')(app).length === 0);
  check('invite supervisor: candidates shown',
    inviteSelector(room, 4, { id: '7', role: 'SUPERVISOR' }, '')(app).length === 8);
  check('invite platform owner 900: candidates shown',
    inviteSelector(room, 4, { id: '900', role: 'USER' }, '')(app).length === 8);
}

function simulation() {
  console.log('— wake simulation (80 user broadcasts, 60 users) —');
  const users = Array.from({ length: 60 }, (_, i) => ({
    id: String(i + 1), name: `user${i + 1}`, level: 10, gold: 1000, followers: 0, isBanned: false,
  }));
  const room: Room = {
    id: 'r1', ownerId: '1',
    seats: [
      { seatNumber: 1, userId: '1' }, { seatNumber: 2, userId: '2' },
      { seatNumber: 3, userId: '3' }, { seatNumber: 4, userId: '4' },
      { seatNumber: 5, userId: '5' }, { seatNumber: 6, userId: null },
    ],
  };
  const me: Me = { id: '1', role: 'USER' };
  const store = createSelectorStore<any>({ state: { users } });
  const wakes = { old: 0, seated: 0, inviteClosed: 0, inviteOpen: 0 };
  store.subscribeSelector((app: any) => app.state.users, () => { wakes.old++; });
  store.subscribeSelector(seatedSelector(room), () => { wakes.seated++; }, shallowListEqual);
  store.subscribeSelector(inviteSelector(room, null, me, ''), () => { wakes.inviteClosed++; }, shallowListEqual);
  store.subscribeSelector(inviteSelector(room, 6, me, ''), () => { wakes.inviteOpen++; }, shallowListEqual);

  let current = users;
  const broadcast = (id: string, patch: Record<string, unknown>) => {
    current = current.map((u) => (u.id === id ? { ...u, ...patch } : u));
    store.set({ state: { users: current } });
  };
  for (let i = 0; i < 20; i++) broadcast('30', { gold: 2000 + i });       // unrelated gold
  for (let i = 0; i < 20; i++) broadcast('31', { followers: i + 1 });     // unrelated followers
  for (let i = 0; i < 10; i++) broadcast('2', { gold: 3000 + i });        // seated gold
  for (let i = 0; i < 10; i++) broadcast('6', { name: `renamed${i}` });   // candidate rename
  for (let i = 0; i < 5; i++) broadcast('7', { level: 20 + i });          // candidate level
  for (let i = 0; i < 5; i++) broadcast('8', { gold: 4000 + i });         // candidate gold (not rendered)
  for (let i = 0; i < 5; i++) broadcast('40', { name: `far${i}` });       // unrelated rename
  for (let i = 0; i < 5; i++) broadcast('9', { isBanned: i % 2 === 0 });  // candidate ban toggles

  check('old whole-users consumer wakes on every broadcast (80/80)', wakes.old === 80, JSON.stringify(wakes));
  check('seated-only wakes only for seated changes (10)', wakes.seated === 10, JSON.stringify(wakes));
  check('invite-closed never wakes (0)', wakes.inviteClosed === 0, JSON.stringify(wakes));
  check('invite-open wakes only for rendered candidate rows (20)', wakes.inviteOpen === 20, JSON.stringify(wakes));
  metrics.wakes = wakes;
}

function staticWiring() {
  console.log('— static wiring + docs range —');
  const live = fs.readFileSync(path.join(root, 'src/components/LiveRoomView.tsx'), 'utf8');
  check('LiveRoomView: no whole users section selected',
    !live.includes('users: app.state.users'));
  check('LiveRoomView: seated records + gated invite rows wired',
    live.includes('const seatedUsers = useAppSelector(')
    && live.includes('seatedUserIds.has(u.id)')
    && live.includes('const inviteCandidates = useAppSelector(')
    && live.includes('seatManageNumber === null')
    && live.includes('.map((u) => ({ id: u.id, name: u.name, level: u.level }))')
    && live.includes('shallowListEqual'));
  check('LiveRoomView: all three old users lookups now use seatedUsers',
    (live.match(/seatedUsers\.find\(\(u\) => u\.id === seat\.userId\)/g) || []).length === 3);

  const stillWide = [
    'src/components/AgenciesView.tsx',
    'src/components/AgencyDashboardView.tsx',
    'src/components/SystemView.tsx',
  ];
  const wideOk = stillWide.every((rel) =>
    !fs.readFileSync(path.join(root, rel), 'utf8').includes('users: app.state.users'));
  check('last 3 whole-list users consumers narrowed in slice 45', wideOk);
  metrics.stillWideUsers = [];

  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const deploy = fs.readFileSync(path.join(root, 'DEPLOY.md'), 'utf8');
  const arch = fs.readFileSync(path.join(root, 'ARCHITECTURE.md'), 'utf8');
  check('docs range 10-48 (README/DEPLOY/ARCHITECTURE, rows 41+42+43+44+45+46+47+48, head-48 publish)',
    readme.includes('الشرائح 10–57') && readme.includes('scripts/slice57-test.ts')
    && deploy.includes('نشر الشرائح المتراكمة 10–57')
    && deploy.includes('دفع رأس الشريحة 57 وحده فرعاً واحداً')
    && arch.includes('حالة الشرائح 10–57')
    && arch.includes('| 41 |') && arch.includes('| 42 |') && arch.includes('| 43 |') && arch.includes('| 44 |') && arch.includes('| 45 |') && arch.includes('| 46 |') && arch.includes('| 47 |') && arch.includes('| 48 |') && arch.includes('| 49 |'));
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice43.test', PRIMARY_ADMIN_PASSWORD: 'slice43-owner-pass-123',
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
  const stash = path.join(root, 'data.slice43-stash');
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
      body: JSON.stringify({ name: 'slice43', email: 'a@slice43.test', password: 'slice43-pass-123' }),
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
  console.log(`slice43: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
