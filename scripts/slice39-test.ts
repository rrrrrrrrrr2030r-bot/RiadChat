// Slice 39 verification: remaining useApp() consumers migrated to
// section selectors (root shell included; nobody is left on the legacy
// whole-context hook outside AppContext itself).
// Simulation: subscribers mirror the exact section picks of the 17
// migrated consumers. Before (legacy useApp) every broadcast woke every
// screen; after, a broadcast wakes only consumers whose sections (or
// currentUser / narrow fields) changed — structural sharing from
// slice 36 keeps untouched sections and an unchanged currentUser
// referentially identical.
// Static: the 17 files use useAppSelector with shallowEqual, no
// whole-context useApp(), no whole-state destructure, no state reads
// outside the selector; and no other src file uses useApp() at all.
// Live: local server smoke (health, register), data/ restored
// byte-identical afterwards.
// Run: bun x tsx scripts/slice39-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowEqual } from '../src/context/appStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3239;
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
  const stableAction = () => {};
  let value: any = {
    activeTab: 'rooms',
    activeRoomId: null,
    toasts: [],
    pendingReferralCode: null,
    levelUpModal: null,
    liveNotificationBanners: [],
    notifications: [],
    unreadNotificationsCount: 0,
    followedRoomIds: [],
    notificationPrefs: { soundEnabled: true },
    currentUser: { id: 'u1', gold: 100 },
    showToast: stableAction,
    sendVoiceAudio: stableAction,
    state: {
      rooms: Array.from({ length: 65 }, (_, i) => ({ id: `r${i}`, heat: i })),
      users: [{ id: 'u1', gold: 100 }],
      hosts: [],
      ultraNightMode: false,
      transfers: [],
      agencyRequests: [],
      agentInviteCount: 0,
      hostBonusPoolGold: 0,
      agencyCommissionSplit: 50,
      autoDistributeEnabled: false,
      distributions: [],
      jackpotProgress: 0,
      dailyStakedGold: 0,
      cashbackClaimedBase: 0,
      invites: [],
      globalAnnouncement: '',
      lastCheckInDate: '',
      streakDay: 0,
      tasks: [],
      families: [{ id: 'f1', points: 0 }],
      giftLog: [],
    },
  };
  const store = createSelectorStore(value);
  const fires: Record<string, number> = {
    appShell: 0, activeHosts: 0, agencies: 0, agency2faGate: 0,
    agencyDashboard: 0, authScreen: 0, games: 0, inviteFriends: 0,
    levelUp: 0, liveNotifBanner: 0, messages: 0, notifCenter: 0,
    profile: 0, roomMembers: 0, roomSettings: 0, multiplayer: 0,
    voiceMesh: 0, legacy: 0,
  };
  const sub = (name: string, selector: (v: any) => any) =>
    store.subscribeSelector(selector, () => { fires[name]++; }, shallowEqual);
  // Picks mirror the migrated components (sections + currentUser /
  // narrow fields they read; stable actions omitted, they never fire).
  sub('appShell', (v) => ({
    rooms: v.state.rooms, ultraNightMode: v.state.ultraNightMode,
    activeTab: v.activeTab, activeRoomId: v.activeRoomId, toasts: v.toasts,
  }));
  sub('activeHosts', (v) => ({
    hosts: v.state.hosts, users: v.state.users, rooms: v.state.rooms,
    currentUser: v.currentUser,
  }));
  sub('agencies', (v) => ({
    users: v.state.users, transfers: v.state.transfers,
    agencyRequests: v.state.agencyRequests,
    agentInviteCount: v.state.agentInviteCount, rooms: v.state.rooms,
    currentUser: v.currentUser,
  }));
  sub('agency2faGate', (v) => ({ currentUser: v.currentUser }));
  sub('agencyDashboard', (v) => ({
    hosts: v.state.hosts, users: v.state.users, rooms: v.state.rooms,
    hostBonusPoolGold: v.state.hostBonusPoolGold,
    agencyCommissionSplit: v.state.agencyCommissionSplit,
    autoDistributeEnabled: v.state.autoDistributeEnabled,
    agencyRequests: v.state.agencyRequests,
    distributions: v.state.distributions, currentUser: v.currentUser,
  }));
  sub('authScreen', (v) => ({ pendingReferralCode: v.pendingReferralCode }));
  sub('games', (v) => ({
    jackpotProgress: v.state.jackpotProgress,
    dailyStakedGold: v.state.dailyStakedGold,
    cashbackClaimedBase: v.state.cashbackClaimedBase,
    users: v.state.users, currentUser: v.currentUser,
    activeRoomId: v.activeRoomId,
  }));
  sub('inviteFriends', (v) => ({
    invites: v.state.invites, currentUser: v.currentUser,
  }));
  sub('levelUp', (v) => ({
    levelUpModal: v.levelUpModal, currentUser: v.currentUser,
    activeRoomId: v.activeRoomId,
  }));
  sub('liveNotifBanner', (v) => ({
    liveNotificationBanners: v.liveNotificationBanners, rooms: v.state.rooms,
  }));
  sub('messages', (v) => ({
    globalAnnouncement: v.state.globalAnnouncement, currentUser: v.currentUser,
  }));
  sub('notifCenter', (v) => ({
    notifications: v.notifications,
    unreadNotificationsCount: v.unreadNotificationsCount,
    followedRoomIds: v.followedRoomIds,
    notificationPrefs: v.notificationPrefs, rooms: v.state.rooms,
  }));
  sub('profile', (v) => ({
    agencyRequests: v.state.agencyRequests, hosts: v.state.hosts,
    users: v.state.users, lastCheckInDate: v.state.lastCheckInDate,
    streakDay: v.state.streakDay, tasks: v.state.tasks,
    currentUser: v.currentUser, notificationPrefs: v.notificationPrefs,
  }));
  sub('roomMembers', (v) => ({ users: v.state.users, currentUser: v.currentUser }));
  sub('roomSettings', (v) => ({ users: v.state.users, currentUser: v.currentUser }));
  sub('multiplayer', (v) => ({ users: v.state.users, currentUser: v.currentUser }));
  sub('voiceMesh', (v) => ({ sendVoiceAudio: v.sendVoiceAudio }));
  // Before: a legacy useApp() consumer wakes on every value change.
  store.subscribeSelector((v: any) => v, () => { fires.legacy++; });

  const broadcast = (patch: (s: any) => any) => {
    value = { ...value, state: { ...value.state, ...patch(value.state) } };
    store.set(value);
  };
  const migrated = Object.keys(fires).filter((k) => k !== 'legacy');

  // Phase 1: 20 family-only + 20 gift-log broadcasts — none of the 17
  // reads families or giftLog. Before: 40 wakes each. After: zero.
  for (let i = 0; i < 20; i++) {
    broadcast(() => ({ families: [{ id: 'f1', points: i + 1 }] }));
  }
  for (let i = 0; i < 20; i++) {
    broadcast((s) => ({ giftLog: [...s.giftLog, { id: `gl${i}` }] }));
  }
  metrics.after40UnrelatedBroadcasts = { ...fires };
  console.log(`  after 40 family/gift broadcasts: ${JSON.stringify(fires)}`);
  check('family/gift broadcasts wake no migrated consumer',
    migrated.every((k) => fires[k] === 0), JSON.stringify(fires));
  check('legacy consumer woke on all 40 (before behavior)', fires.legacy === 40);

  // Phase 2: 20 room-heat broadcasts — shell, hosts panel, agencies,
  // agency dashboard, live banner and notification center read rooms.
  for (let i = 0; i < 20; i++) {
    broadcast((s) => ({
      rooms: s.rooms.map((r: any, j: number) =>
        j === i % 65 ? { ...r, heat: r.heat + 1 } : r),
    }));
  }
  check('room broadcasts wake only rooms readers',
    fires.appShell === 20 && fires.activeHosts === 20 && fires.agencies === 20 &&
    fires.agencyDashboard === 20 && fires.liveNotifBanner === 20 &&
    fires.notifCenter === 20 &&
    fires.games === 0 && fires.profile === 0 && fires.messages === 0 &&
    fires.authScreen === 0 && fires.voiceMesh === 0 && fires.legacy === 60,
    JSON.stringify(fires));

  // Phase 3: 10 users broadcasts (another user changed; currentUser
  // record untouched so its reference is stable) — users readers only.
  for (let i = 0; i < 10; i++) {
    broadcast(() => ({ users: [{ id: 'u1', gold: 100 }, { id: 'u2', gold: i }] }));
  }
  check('users broadcasts wake only users readers',
    fires.activeHosts === 30 && fires.agencies === 30 &&
    fires.agencyDashboard === 30 && fires.games === 10 && fires.profile === 10 &&
    fires.roomMembers === 10 && fires.roomSettings === 10 &&
    fires.multiplayer === 10 &&
    fires.appShell === 20 && fires.messages === 0 && fires.inviteFriends === 0 &&
    fires.legacy === 70, JSON.stringify(fires));

  // Phase 4: narrow sections, 5 each — transfers (agencies), invites
  // (invite modal), announcement (messages), jackpot (games), tasks
  // (profile), hosts (hosts panel + agency dashboard + profile).
  for (let i = 0; i < 5; i++) {
    broadcast((s) => ({ transfers: [...s.transfers, { id: `t${i}` }] }));
  }
  for (let i = 0; i < 5; i++) {
    broadcast((s) => ({ invites: [...s.invites, { id: `inv${i}` }] }));
  }
  for (let i = 0; i < 5; i++) {
    broadcast(() => ({ globalAnnouncement: `announcement ${i}` }));
  }
  for (let i = 0; i < 5; i++) {
    broadcast(() => ({ jackpotProgress: (i + 1) * 1000 }));
  }
  for (let i = 0; i < 5; i++) {
    broadcast(() => ({ tasks: [{ id: 'task1', progress: i + 1 }] }));
  }
  for (let i = 0; i < 5; i++) {
    broadcast(() => ({ hosts: [{ id: 'h1', giftsReceivedGold: i }] }));
  }
  check('narrow-section broadcasts wake only their readers',
    fires.agencies === 35 && fires.inviteFriends === 5 && fires.messages === 5 &&
    fires.games === 15 && fires.profile === 20 && fires.activeHosts === 35 &&
    fires.agencyDashboard === 35 &&
    fires.appShell === 20 && fires.notifCenter === 20 &&
    fires.roomMembers === 10 && fires.legacy === 100,
    JSON.stringify(fires));

  // Phase 5: currentUser record changes once — its readers wake once;
  // shell/auth/banner/notification-center/voice-mesh do not read it.
  value = { ...value, currentUser: { id: 'u1', gold: 250 } };
  store.set(value);
  check('currentUser change wakes only its readers',
    fires.agency2faGate === 1 && fires.levelUp === 1 && fires.messages === 6 &&
    fires.inviteFriends === 6 && fires.profile === 21 &&
    fires.appShell === 20 && fires.authScreen === 0 &&
    fires.liveNotifBanner === 20 && fires.notifCenter === 20 &&
    fires.voiceMesh === 0 && fires.legacy === 101,
    JSON.stringify(fires));
  metrics.finalFires = { ...fires };
  console.log(`  final fires: ${JSON.stringify(fires)}`);
}

const MIGRATED: Record<string, string[]> = {
  'src/App.tsx': ['rooms', 'ultraNightMode'],
  'src/components/ActiveHostsPanel.tsx': ['hosts', 'users', 'rooms'],
  'src/components/AgenciesView.tsx': [
    'users', 'transfers', 'agencyRequests', 'agentInviteCount', 'rooms',
  ],
  'src/components/Agency2FAGate.tsx': [],
  'src/components/AgencyDashboardView.tsx': [
    'hosts', 'users', 'rooms', 'hostBonusPoolGold', 'agencyCommissionSplit',
    'autoDistributeEnabled', 'agencyRequests', 'distributions',
  ],
  'src/components/AuthScreen.tsx': [],
  'src/components/GamesView.tsx': [
    'jackpotProgress', 'dailyStakedGold', 'cashbackClaimedBase', 'users',
  ],
  'src/components/InviteFriendsModal.tsx': ['invites'],
  'src/components/LevelUpModal.tsx': [],
  'src/components/LiveNotificationBanner.tsx': ['rooms'],
  'src/components/MessagesView.tsx': ['globalAnnouncement'],
  'src/components/NotificationCenter.tsx': ['rooms'],
  'src/components/ProfileView.tsx': [
    'hosts', 'users', 'lastCheckInDate', 'streakDay', 'tasks', 'economySettings',
  ],
  'src/components/RoomMembersSheet.tsx': ['users'],
  'src/components/RoomSettingsModal.tsx': ['users'],
  'src/components/MultiplayerTables.tsx': ['users'],
  'src/hooks/useVoiceMesh.ts': [],
};

function staticWiring() {
  console.log('— static wiring —');
  let ok = 0;
  for (const [rel, sections] of Object.entries(MIGRATED)) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const checks = [
      src.includes('useAppSelector('),
      src.includes('shallowEqual'),
      !src.includes('useApp()'),
      !/^\s+state,\s*$/m.test(src),
      !src.includes('state: appState'),
      sections.every((s) => src.includes(`app.state.${s}`)),
      // No leftover whole-state reads outside the selector itself.
      !/(?<![\w.])state\.[A-Za-z]/.test(src.replace(/app\.state\.[A-Za-z]+/g, '')),
    ];
    if (checks.every(Boolean)) ok++;
    else console.log(`    ${rel} wiring incomplete: ${checks.join(',')}`);
  }
  check('all 17 remaining consumers migrated to section selectors',
    ok === Object.keys(MIGRATED).length, `${ok}/17`);
  metrics.migratedConsumers = ok;

  // Nobody is left on the legacy hook: scan all of src outside the
  // context folder (AppContext defines useApp; appStore mentions it in
  // a comment). The legacy export itself stays for compatibility.
  const leftovers: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full !== path.join(root, 'src/context')) walk(full);
      } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
        if (fs.readFileSync(full, 'utf8').includes('useApp()')) {
          leftovers.push(path.relative(root, full));
        }
      }
    }
  };
  walk(path.join(root, 'src'));
  check('no src consumer left on legacy useApp() (documented: none)',
    leftovers.length === 0, leftovers.join(','));
  metrics.legacyConsumersLeft = leftovers;
  const ctx = fs.readFileSync(path.join(root, 'src/context/AppContext.tsx'), 'utf8');
  check('legacy useApp export kept in AppContext', ctx.includes('export function useApp()'));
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice39.test', PRIMARY_ADMIN_PASSWORD: 'slice39-owner-pass-123',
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
  const stash = path.join(root, 'data.slice39-stash');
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
      body: JSON.stringify({ name: 'slice39', email: 'a@slice39.test', password: 'slice39-pass-123' }),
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
  console.log(`slice39: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
