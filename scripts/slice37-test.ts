// Slice 37 verification: app-context selector store.
// Pure: createSelectorStore notification semantics (only changed
// selections fire, identical set is a no-op, unsubscribe, shallowEqual)
// and a broadcast simulation (rooms-only change must not wake
// announcement/navigation/actions/currentUser subscribers).
// Static: AppContext memoizes the value, mirrors it into the store in a
// layout effect, exposes useAppSelector; migrated narrow components no
// longer subscribe to the whole context via useApp().
// Live: local server smoke (health, register) and data/ restored
// byte-identical afterwards.
// Run: bun x tsx scripts/slice37-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowEqual } from '../src/context/appStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3237;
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

function pureUnits() {
  console.log('— selector store units —');
  const showToast = () => {};
  const v1 = { activeTab: 'rooms', showToast, state: { rooms: [1], globalAnnouncement: 'أ' } };
  const store = createSelectorStore(v1);
  check('get returns initial value', store.get() === v1);
  check('identical set is a no-op', store.set(v1) === false);

  let toastFires = 0;
  let tabFires = 0;
  let announceFires = 0;
  const unsubToast = store.subscribeSelector((v) => v.showToast, () => { toastFires++; });
  store.subscribeSelector((v) => v.activeTab, () => { tabFires++; });
  store.subscribeSelector(
    (v) => ({ announcement: v.state.globalAnnouncement }),
    () => { announceFires++; },
    shallowEqual
  );
  check('three subscribers registered', store.subscriberCount() === 3);

  // Broadcast that only changes rooms: nobody above should wake.
  const v2 = { ...v1, state: { rooms: [1, 2], globalAnnouncement: 'أ' } };
  check('changed set reports change', store.set(v2) === true);
  check('rooms-only broadcast wakes no narrow subscriber',
    toastFires === 0 && tabFires === 0 && announceFires === 0,
    `${toastFires}/${tabFires}/${announceFires}`);

  const v3 = { ...v2, activeTab: 'games' };
  store.set(v3);
  check('tab change wakes only tab subscriber',
    tabFires === 1 && toastFires === 0 && announceFires === 0);

  const v4 = { ...v3, state: { ...v3.state, globalAnnouncement: 'ب' } };
  store.set(v4);
  check('announcement change wakes only announcement subscriber',
    announceFires === 1 && tabFires === 1 && toastFires === 0);

  unsubToast();
  check('unsubscribe drops subscriber', store.subscriberCount() === 2);
  store.set({ ...v4, showToast: () => {} });
  check('unsubscribed listener never fires', toastFires === 0);

  // A listener that unsubscribes itself while notified must not break
  // notification of the remaining subscribers.
  let selfFires = 0;
  let otherFires = 0;
  const unsubSelf = store.subscribeSelector((v) => v.activeTab, () => {
    selfFires++;
    unsubSelf();
  });
  store.subscribeSelector((v) => v.activeTab, () => { otherFires++; });
  store.set({ ...store.get(), activeTab: 'me' });
  store.set({ ...store.get(), activeTab: 'rooms' });
  check('self-unsubscribe during notify is safe',
    selfFires === 1 && otherFires === 2, `${selfFires}/${otherFires}`);

  console.log('— shallowEqual units —');
  check('identical refs equal', shallowEqual(v1, v1));
  check('same fields equal', shallowEqual({ a: 1, b: showToast }, { a: 1, b: showToast }));
  check('different field not equal', !shallowEqual({ a: 1 }, { a: 2 }));
  check('missing key not equal', !shallowEqual({ a: 1 }, { a: 1, b: 2 }));
  check('extra key not equal', !shallowEqual({ a: 1, b: 2 }, { a: 1 }));
  check('primitives via Object.is', shallowEqual(3, 3) && !shallowEqual(3, 4));
  check('null handling', shallowEqual(null, null) && !shallowEqual(null, {}));
  check('nested objects compared by reference only',
    !shallowEqual({ a: { x: 1 } }, { a: { x: 1 } }));
}

function simulation() {
  console.log('— broadcast simulation (20 broadcasts, rooms heat only) —');
  const showToast = () => {};
  const setActiveTab = () => {};
  const currentUser = { id: 'u1', gold: 100 };
  let value: any = {
    activeTab: 'rooms',
    setActiveTab,
    showToast,
    currentUser,
    state: {
      rooms: Array.from({ length: 65 }, (_, i) => ({ id: `r${i}`, heat: i })),
      users: [{ id: 'u1', gold: 100 }],
      globalAnnouncement: '',
      maintenanceMode: false,
    },
  };
  const store = createSelectorStore(value);
  const fires: Record<string, number> = {
    announcement: 0, bottomNav: 0, actionsOnly: 0, currentUser: 0, rooms: 0, legacy: 0,
  };
  store.subscribeSelector(
    (v: any) => ({ maintenanceMode: v.state.maintenanceMode, globalAnnouncement: v.state.globalAnnouncement }),
    () => { fires.announcement++; }, shallowEqual);
  store.subscribeSelector(
    (v: any) => ({ activeTab: v.activeTab, setActiveTab: v.setActiveTab }),
    () => { fires.bottomNav++; }, shallowEqual);
  store.subscribeSelector((v: any) => v.showToast, () => { fires.actionsOnly++; });
  store.subscribeSelector(
    (v: any) => ({ currentUser: v.currentUser, showToast: v.showToast }),
    () => { fires.currentUser++; }, shallowEqual);
  store.subscribeSelector((v: any) => v.state.rooms, () => { fires.rooms++; });
  // Legacy useApp() consumer: wakes on every value identity change.
  store.subscribeSelector((v: any) => v, () => { fires.legacy++; });

  for (let i = 0; i < 20; i++) {
    // Structural sharing (slice 36) keeps untouched sections identical;
    // only the rooms array (one room's heat) is new each broadcast.
    value = {
      ...value,
      state: {
        ...value.state,
        rooms: value.state.rooms.map((r: any, j: number) =>
          j === i % 65 ? { ...r, heat: r.heat + 1 } : r),
      },
    };
    store.set(value);
  }
  metrics.firesAfter20RoomBroadcasts = { ...fires };
  console.log(`  fires: ${JSON.stringify(fires)}`);
  check('announcement subscriber never woke', fires.announcement === 0);
  check('bottom-nav subscriber never woke', fires.bottomNav === 0);
  check('actions-only subscriber never woke', fires.actionsOnly === 0);
  check('currentUser subscriber never woke', fires.currentUser === 0);
  check('rooms subscriber woke every broadcast', fires.rooms === 20);
  check('legacy whole-context subscriber woke every broadcast', fires.legacy === 20);

  // Now the current user changes (e.g. gold): only its subscriber wakes.
  value = { ...value, currentUser: { id: 'u1', gold: 200 } };
  store.set(value);
  check('currentUser change wakes only currentUser (+legacy)',
    fires.currentUser === 1 && fires.announcement === 0 && fires.bottomNav === 0);
}

const MIGRATED = [
  'AnnouncementBanner', 'BottomNav', 'CardGamesModal', 'CoinGamesPanel',
  'OwnerTotpCard', 'OwnerRecoveryAuditCard', 'OwnerRecoveryView',
  'DataOpsPanel', 'GuidelinesModal', 'StoreView', 'UserProfileCard',
  'SvipView', 'SquareView', 'FamilyView', 'RoomEngagementCard',
];

function staticWiring() {
  console.log('— static wiring —');
  const ctx = fs.readFileSync(path.join(root, 'src/context/AppContext.tsx'), 'utf8');
  check('AppContext imports selector store', ctx.includes("from './appStore'"));
  check('context value memoized', ctx.includes('const value = useMemo<AppContextValue>('));
  check('store mirrored in layout effect',
    ctx.includes('useLayoutEffect(() => {') && ctx.includes('appStore.set(value);'));
  check('legacy provider still wraps children',
    ctx.includes('<AppContext.Provider value={value}>{children}</AppContext.Provider>'));
  check('useAppSelector exported via useSyncExternalStore',
    ctx.includes('export function useAppSelector') &&
    ctx.includes('useSyncExternalStore(subscribe, getSnapshot, getSnapshot)'));
  check('useApp legacy hook unchanged',
    ctx.includes("throw new Error('useApp must be used inside AppProvider')"));

  let migratedOk = 0;
  for (const name of MIGRATED) {
    const src = fs.readFileSync(path.join(root, `src/components/${name}.tsx`), 'utf8');
    if (src.includes('useAppSelector(') && !src.includes('useApp()')) migratedOk++;
    else console.log(`    not migrated cleanly: ${name}`);
  }
  check(`all ${MIGRATED.length} narrow components migrated to selectors`,
    migratedOk === MIGRATED.length, `${migratedOk}/${MIGRATED.length}`);
  metrics.migratedComponents = migratedOk;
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice37.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  pureUnits();
  simulation();
  staticWiring();

  console.log('— live smoke —');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice37-stash');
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
      body: JSON.stringify({ name: 'slice37', email: 'a@slice37.test', password: 'slice37-pass-123' }),
    });
    const regJson = await reg.json();
    check('register works', Boolean(regJson.token));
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
  console.log(`slice37: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
