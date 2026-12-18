// Slice 38 verification: broad consumers migrated to section selectors.
// Simulation: subscribers mirror the exact section picks of RoomsView,
// LiveRoomView, WalletView, AdminPanel, SystemView and TopBar. Before
// (legacy useApp) every broadcast woke every screen; after, a broadcast
// wakes only screens whose sections changed (structural sharing from
// slice 36 keeps untouched sections referentially identical).
// Static: the six screens use useAppSelector with shallowEqual, no
// whole-context useApp(), no whole-state destructure.
// Live: local server smoke (health, register), data/ restored
// byte-identical afterwards.
// Run: bun x tsx scripts/slice38-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowEqual } from '../src/context/appStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3238;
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

function simulation() {
  console.log('— broadcast simulation (before: legacy wakes all; after: section picks) —');
  const showToast = () => {};
  const currentUser = { id: 'u1', gold: 100 };
  let value: any = {
    activeTab: 'rooms',
    activeRoomId: 'r0',
    activeGiftAnimation: null,
    showToast,
    currentUser,
    state: {
      rooms: Array.from({ length: 65 }, (_, i) => ({ id: `r${i}`, heat: i })),
      users: [{ id: 'u1', gold: 100 }],
      hosts: [],
      maintenanceMode: false,
      giftCatalog: [{ id: 'g1' }],
      giftLog: [],
      globalAnnouncement: '',
      transfers: [],
      economySettings: { freeRewardsEnabled: false },
      reports: [],
      agencyRequests: [],
      moderators: [],
      ultraNightMode: false,
      gameLuckMode: 'normal',
      diceMultiplier: 1,
      families: [{ id: 'f1', points: 0 }],
    },
  };
  const store = createSelectorStore(value);
  const fires: Record<string, number> = {
    roomsView: 0, liveRoom: 0, wallet: 0, adminPanel: 0,
    systemView: 0, topBar: 0, legacy: 0,
  };
  const sub = (name: string, selector: (v: any) => any) =>
    store.subscribeSelector(selector, () => { fires[name]++; }, shallowEqual);
  sub('roomsView', (v) => ({
    rooms: v.state.rooms, users: v.state.users, hosts: v.state.hosts,
    maintenanceMode: v.state.maintenanceMode, currentUser: v.currentUser,
  }));
  sub('liveRoom', (v) => ({
    rooms: v.state.rooms, users: v.state.users,
    giftCatalog: v.state.giftCatalog, giftLog: v.state.giftLog,
    currentUser: v.currentUser, activeRoomId: v.activeRoomId,
    activeGiftAnimation: v.activeGiftAnimation,
  }));
  sub('wallet', (v) => ({
    globalAnnouncement: v.state.globalAnnouncement,
    transfers: v.state.transfers, currentUser: v.currentUser,
  }));
  sub('adminPanel', (v) => ({ economySettings: v.state.economySettings }));
  sub('systemView', (v) => ({
    rooms: v.state.rooms, users: v.state.users, reports: v.state.reports,
    agencyRequests: v.state.agencyRequests, moderators: v.state.moderators,
    maintenanceMode: v.state.maintenanceMode,
    ultraNightMode: v.state.ultraNightMode,
    gameLuckMode: v.state.gameLuckMode, diceMultiplier: v.state.diceMultiplier,
  }));
  sub('topBar', (v) => ({
    users: v.state.users, currentUser: v.currentUser, activeTab: v.activeTab,
  }));
  // Before: a legacy useApp() consumer wakes on every value change.
  store.subscribeSelector((v: any) => v, () => { fires.legacy++; });

  const broadcast = (patch: (s: any) => any) => {
    value = { ...value, state: { ...value.state, ...patch(value.state) } };
    store.set(value);
  };

  // Phase 1: 20 broadcasts touching only families (none of the six
  // screens reads families). Before: 20 wakes each. After: zero.
  for (let i = 0; i < 20; i++) {
    broadcast(() => ({ families: [{ id: 'f1', points: i + 1 }] }));
  }
  metrics.after20FamilyBroadcasts = { ...fires };
  console.log(`  after 20 family-only broadcasts: ${JSON.stringify(fires)}`);
  check('family-only broadcasts wake no migrated screen',
    fires.roomsView === 0 && fires.liveRoom === 0 && fires.wallet === 0 &&
    fires.adminPanel === 0 && fires.systemView === 0 && fires.topBar === 0);
  check('legacy consumer woke on all 20 (before behavior)', fires.legacy === 20);

  // Phase 2: 20 gift-log broadcasts — only the live room reads giftLog.
  for (let i = 0; i < 20; i++) {
    broadcast((s) => ({ giftLog: [...s.giftLog, { id: `gl${i}` }] }));
  }
  check('gift broadcasts wake only live room (+legacy)',
    fires.liveRoom === 20 && fires.roomsView === 0 && fires.wallet === 0 &&
    fires.adminPanel === 0 && fires.systemView === 0 && fires.topBar === 0 &&
    fires.legacy === 40, JSON.stringify(fires));

  // Phase 3: 20 room-heat broadcasts — rooms feed, live room and the
  // owner system view read rooms; wallet/admin/top bar do not.
  for (let i = 0; i < 20; i++) {
    broadcast((s) => ({
      rooms: s.rooms.map((r: any, j: number) =>
        j === i % 65 ? { ...r, heat: r.heat + 1 } : r),
    }));
  }
  check('room broadcasts wake rooms/live/system only',
    fires.roomsView === 20 && fires.liveRoom === 40 && fires.systemView === 20 &&
    fires.wallet === 0 && fires.adminPanel === 0 && fires.topBar === 0 &&
    fires.legacy === 60, JSON.stringify(fires));

  // Phase 4: transfers (wallet) and economy settings (admin) toggles.
  for (let i = 0; i < 5; i++) {
    broadcast((s) => ({ transfers: [...s.transfers, { id: `t${i}` }] }));
  }
  for (let i = 0; i < 5; i++) {
    broadcast(() => ({ economySettings: { freeRewardsEnabled: i % 2 === 0 } }));
  }
  check('transfer broadcasts wake only wallet',
    fires.wallet === 5 && fires.roomsView === 20 && fires.topBar === 0);
  check('economy broadcasts wake only admin panel',
    fires.adminPanel === 5 && fires.systemView === 20);
  check('legacy woke on every one of the 70 broadcasts', fires.legacy === 70);
  metrics.finalFires = { ...fires };
  console.log(`  final fires: ${JSON.stringify(fires)}`);
}

const MIGRATED: Record<string, string[]> = {
  // Slice 44: RoomsView narrowed to card/owner/gifter rows; the
  // unused whole hosts section pick was dropped.
  RoomsView: ['rooms', 'users', 'maintenanceMode'],
  LiveRoomView: ['rooms', 'users', 'giftCatalog', 'giftLog'],
  WalletView: ['globalAnnouncement', 'transfers'],
  AdminPanel: ['economySettings'],
  SystemView: [
    'rooms', 'users', 'reports', 'agencyRequests', 'moderators',
    'maintenanceMode', 'ultraNightMode', 'gameLuckMode', 'diceMultiplier',
  ],
  TopBar: ['users'],
};

function staticWiring() {
  console.log('— static wiring —');
  let ok = 0;
  for (const [name, sections] of Object.entries(MIGRATED)) {
    const src = fs.readFileSync(path.join(root, `src/components/${name}.tsx`), 'utf8');
    const checks = [
      src.includes('useAppSelector('),
      src.includes('shallowEqual'),
      !src.includes('useApp()'),
      !/^\s+state,\s*$/m.test(src),
      sections.every((s) => src.includes(`app.state.${s}`)),
      // No leftover whole-state reads outside the selector itself.
      !/(?<![\w.])state\.[A-Za-z]/.test(src.replace(/app\.state\.[A-Za-z]+/g, '')),
    ];
    if (checks.every(Boolean)) ok++;
    else console.log(`    ${name} wiring incomplete: ${checks.join(',')}`);
  }
  check('all 6 broad screens migrated to section selectors',
    ok === Object.keys(MIGRATED).length, `${ok}/6`);
  metrics.migratedScreens = ok;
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice38.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  simulation();
  staticWiring();

  console.log('— live smoke —');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice38-stash');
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
      body: JSON.stringify({ name: 'slice38', email: 'a@slice38.test', password: 'slice38-pass-123' }),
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
  console.log(`slice38: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
