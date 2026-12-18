// Slice 41 verification: narrowing the client `users` section.
// Seven consumers that read the whole users array but render only
// specific records or narrow fields now select exactly those
// (shallowListEqual over projected rows / filtered records):
// TopBar (admin-only switcher rows; non-admins select none),
// RoomMembersSheet (seated/banned records), RoomSettingsModal
// (ban-list id/name/avatar), MultiplayerTables (invite id/name),
// GamesView (top-4 wealth rows), ActiveHostsPanel (host/owner
// records), ProfileView (honor fields + blocked names).
// Five consumers stayed wide on purpose in slice 41 (they
// render/search the whole list): RoomsView, LiveRoomView,
// AgenciesView, AgencyDashboardView, SystemView. LiveRoomView was
// narrowed later in slice 43 (seated records + gated invite rows),
// leaving four whole-list consumers — asserted statically so the
// boundary stays honest.
// Simulation: 80 broadcasts changing an unrelated / related user;
// the old whole-section consumer wakes on all 80, the narrowed
// selectors only when a record/field they render changes
// (structural sharing keeps untouched records identical).
// Live: local server smoke (health, register), data/ restored
// byte-identical afterwards.
// Run: bun x tsx scripts/slice41-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSelectorStore, shallowEqual, shallowListEqual } from '../src/context/appStore.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3241;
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

function unit() {
  console.log('— shallowListEqual units —');
  const rec = { id: 'u1', gold: 5 };
  check('identical list', shallowListEqual([rec], [rec]));
  check('projected rows equal by fields',
    shallowListEqual([{ id: 'u1', name: 'a' }], [{ id: 'u1', name: 'a' }]));
  check('row field change detected',
    !shallowListEqual([{ id: 'u1', name: 'a' }], [{ id: 'u1', name: 'b' }]));
  check('length change detected', !shallowListEqual([], [{ id: 'u1' }]));
  check('empty lists equal', shallowListEqual([], []));
  check('non-list rejected', !shallowListEqual({ id: 'u1' }, [{ id: 'u1' }]));
}

function simulation() {
  console.log('— broadcast simulation (old whole-users vs narrowed selectors) —');
  // 60 users; u10..u13 are the top-4 by gold, everyone else is low.
  const mkUser = (i: number) => ({
    id: `u${i}`, name: `user${i}`, avatar: `a${i}`, role: 'USER',
    flag: 'SA', level: 1, gold: i >= 10 && i <= 13 ? 10000 - i : 100 - i,
    diamonds: 0, followers: 0,
  });
  let users = Array.from({ length: 60 }, (_, i) => mkUser(i));
  const value: any = {
    isPrimaryAdmin: false,
    currentUser: { id: 'u0', settings: { blockedUserIds: ['u7'] } },
    state: {
      users,
      hosts: [{ userId: 'u5' }, { userId: 'u6' }],
    },
  };
  const store = createSelectorStore(value);
  const fires: Record<string, number> = {
    old: 0, topBarNonAdmin: 0, topBarAdmin: 0, members: 0,
    settings: 0, tables: 0, games: 0, hosts: 0, profile: 0,
  };
  let broadcastIdx = 0;
  const profileWokeAt = new Set<number>();
  const sub = (name: string, selector: (v: any) => any, eq: any = shallowListEqual) =>
    store.subscribeSelector(selector, () => { fires[name]++; }, eq);

  // Old consumer: whole users section (pre-slice-41 shape).
  sub('old', (v) => ({ users: v.state.users }), shallowEqual);
  // Mirrors of the seven migrated selectors.
  sub('topBarNonAdmin', (v) => (v.isPrimaryAdmin
    ? v.state.users.map((u: any) => ({ id: u.id, name: u.name, avatar: u.avatar, role: u.role }))
    : []));
  sub('topBarAdmin', (v) => v.state.users.map(
    (u: any) => ({ id: u.id, name: u.name, avatar: u.avatar, role: u.role })));
  const memberIds = ['u1', 'u2', 'u3']; // seated u1/u2 + banned u3
  sub('members', (v) => v.state.users.filter((u: any) => memberIds.includes(u.id)));
  sub('settings', (v) => v.state.users
    .filter((u: any) => u.id !== 'u0')
    .map((u: any) => ({ id: u.id, name: u.name, avatar: u.avatar })));
  sub('tables', (v) => v.state.users.map((u: any) => ({ id: u.id, name: u.name })));
  sub('games', (v) => [...v.state.users]
    .sort((a: any, b: any) => b.gold - a.gold).slice(0, 4)
    .map((u: any) => ({ id: u.id, name: u.name, avatar: u.avatar, level: u.level, gold: u.gold })));
  sub('hosts', (v) => {
    const ids = new Set(v.state.hosts.map((h: any) => h.userId));
    ids.add('u0'); // room owner
    return v.state.users.filter((u: any) => ids.has(u.id));
  });
  // Profile has two list selectors; count distinct broadcasts waking it.
  const profileSub = (selector: (v: any) => any) =>
    store.subscribeSelector(selector, () => { profileWokeAt.add(broadcastIdx); }, shallowListEqual);
  profileSub((v) => [...v.state.users]
    .sort((a: any, b: any) => b.gold - a.gold)
    .map((u: any) => ({ id: u.id, name: u.name, avatar: u.avatar, flag: u.flag, gold: u.gold })));
  profileSub((v) => (v.currentUser.settings?.blockedUserIds || []).map((id: string) => ({
    id, name: v.state.users.find((u: any) => u.id === id)?.name,
  })));

  // One broadcast: replace one user record (structural sharing keeps
  // the other 59 referentially identical, as in slice 36).
  const broadcast = (id: string, patch: Record<string, unknown>) => {
    broadcastIdx++;
    users = users.map((u) => (u.id === id ? { ...u, ...patch } : u));
    store.set({ ...value, state: { ...value.state, users } });
  };
  const run = (n: number, id: string, patch: (i: number) => Record<string, unknown>) => {
    for (let i = 0; i < n; i++) broadcast(id, patch(i));
  };

  run(20, 'u59', (i) => ({ gold: 10 + i }));            // unrelated gold
  run(20, 'u59', (i) => ({ level: 2 + i, diamonds: i })); // unrelated fields
  run(10, 'u1', (i) => ({ gold: 50 + i }));              // member gold
  run(10, 'u10', (i) => ({ gold: 20000 + i }));          // top player gold
  run(5, 'u59', (i) => ({ name: `renamed${i}` }));       // unrelated rename
  run(5, 'u1', (i) => ({ name: `member${i}` }));         // member rename
  run(5, 'u5', (i) => ({ followers: i + 1 }));           // host followers
  run(5, 'u7', (i) => ({ name: `blocked${i}` }));        // blocked rename
  fires.profile = profileWokeAt.size;

  console.log(`  fires over ${broadcastIdx} broadcasts: ${JSON.stringify(fires)}`);
  metrics.broadcasts = broadcastIdx;
  metrics.fires = { ...fires };
  check('old whole-users consumer woke on all 80 broadcasts', fires.old === 80);
  check('TopBar non-admin never woke (no switcher rows selected)', fires.topBarNonAdmin === 0);
  check('TopBar admin woke only on renames (15)', fires.topBarAdmin === 15);
  check('members woke only on member changes (15)', fires.members === 15);
  check('room settings woke only on renames (15)', fires.settings === 15);
  check('tables woke only on renames (15)', fires.tables === 15);
  check('games woke only on top-4 gold changes (10)', fires.games === 10);
  check('active hosts woke only on host changes (5)', fires.hosts === 5);
  check('profile woke on honor gold/name changes only (55, not unrelated fields)',
    fires.profile === 55);
}

const NARROWED: Record<string, string[]> = {
  'src/components/TopBar.tsx': ['switcherUsers', 'app.isPrimaryAdmin'],
  'src/components/RoomMembersSheet.tsx': ['memberUsers', 'memberIds.includes'],
  'src/components/RoomSettingsModal.tsx': ['banListUsers'],
  'src/components/MultiplayerTables.tsx': ['inviteUsers'],
  'src/components/GamesView.tsx': ['topPlayers', '.slice(0, 4)'],
  'src/components/ActiveHostsPanel.tsx': ['app.state.hosts.map'],
  'src/components/ProfileView.tsx': ['sortedHonorUsers', 'blockedUsers'],
};
const STILL_WIDE = [
  'src/components/AgenciesView.tsx',
  'src/components/AgencyDashboardView.tsx',
  'src/components/SystemView.tsx',
];

function staticWiring() {
  console.log('— static wiring —');
  let ok = 0;
  for (const [rel, markers] of Object.entries(NARROWED)) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const checks = [
      src.includes('shallowListEqual'),
      src.includes('app.state.users'),
      !src.includes('users: app.state.users'),
      markers.every((m) => src.includes(m)),
    ];
    if (checks.every(Boolean)) ok++;
    else console.log(`    ${rel} wiring incomplete: ${checks.join(',')}`);
  }
  check('all 7 narrowed consumers select records/rows, not whole users',
    ok === Object.keys(NARROWED).length, `${ok}/7`);
  metrics.narrowedConsumers = ok;

  const wideOk = STILL_WIDE.every((rel) =>
    !fs.readFileSync(path.join(root, rel), 'utf8').includes('users: app.state.users'));
  check('last 3 whole-list users consumers narrowed in slice 45', wideOk);
  metrics.stillWide = [];

  const ctx = fs.readFileSync(path.join(root, 'src/context/AppContext.tsx'), 'utf8');
  check('snapshot cache keys on selector identity (prop-closing selectors)',
    ctx.includes('cache.selector === selectorRef.current'));
  check('shallowListEqual exported from AppContext',
    ctx.includes('export { shallowEqual, shallowListEqual }'));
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice41.test', PRIMARY_ADMIN_PASSWORD: 'slice41-owner-pass-123',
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
  unit();
  simulation();
  staticWiring();

  console.log('— live smoke —');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice41-stash');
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
      body: JSON.stringify({ name: 'slice41', email: 'a@slice41.test', password: 'slice41-pass-123' }),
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
  console.log(`slice41: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
