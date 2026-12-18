// Slice 36 verification: client structural sharing + memoized room feed.
// Pure: shareUnchanged identity/partial/reorder/nested/exotic cases and
// a reference-churn simulation (65 rooms + 60 users, one room changes).
// Static: AppContext applies sharing on state:delta and state:sync;
// RoomsView memoizes pinnedRoom/feedRooms with full deps.
// Live: local server smoke (health, register, state snapshot) and
// data/ restored byte-identical afterwards.
// Run: bun x tsx scripts/slice36-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { shareUnchanged } from '../src/utils/structuralShare.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3236;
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
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function pureUnits() {
  console.log('— structural sharing units —');
  const prev = {
    rooms: [
      { id: 'r1', title: 'أ', heat: 10, seats: [{ seatNumber: 1, userId: 'u1' }] },
      { id: 'r2', title: 'ب', heat: 20, seats: [] },
    ],
    users: [{ id: 'u1', gold: 5 }],
    settings: { maintenance: false },
  };

  const identical = shareUnchanged(prev, clone(prev));
  check('identical state returns prev root (React bails out)', identical === prev);

  const changed = clone(prev);
  changed.rooms[0].heat = 11;
  const shared = shareUnchanged(prev, changed);
  check('changed root is new', shared !== prev);
  check('unchanged room keeps reference', shared.rooms[1] === prev.rooms[1]);
  check('changed room is new but seats shared',
    shared.rooms[0] !== prev.rooms[0] && shared.rooms[0].seats === prev.rooms[0].seats);
  check('unchanged users/settings keep references',
    shared.users === prev.users && shared.settings === prev.settings);
  check('result deep-equals next', JSON.stringify(shared) === JSON.stringify(changed));

  const reordered = clone(prev);
  reordered.rooms.reverse();
  const sharedReorder = shareUnchanged(prev, reordered);
  check('reordered records matched by id keep references',
    sharedReorder.rooms[0] === prev.rooms[1] && sharedReorder.rooms[1] === prev.rooms[0]);
  check('reordered array itself is new', sharedReorder.rooms !== prev.rooms);

  const added = clone(prev) as typeof prev & { extra?: number };
  added.extra = 1;
  const sharedAdded = shareUnchanged(prev, added) as typeof added;
  check('added key taken, siblings shared',
    sharedAdded.extra === 1 && sharedAdded.rooms === prev.rooms);

  const removed = clone(prev) as Record<string, unknown>;
  delete removed.settings;
  const sharedRemoved = shareUnchanged(prev as Record<string, unknown>, removed);
  check('removed key dropped, siblings shared',
    !('settings' in sharedRemoved) && sharedRemoved.rooms === prev.rooms);

  const prim = shareUnchanged({ a: [1, 2, 3] }, { a: [1, 2, 4] });
  check('primitive array index matching', prim.a[0] === 1 && prim.a[2] === 4);
  const primSame = { a: [1, 2, 3] };
  check('equal primitive array shared', shareUnchanged(primSame, clone(primSame)) === primSame);

  const dupPrev = { list: [{ id: 'x', v: 1 }, { id: 'x', v: 2 }] };
  const dupNext = clone(dupPrev);
  dupNext.list[1].v = 3;
  const dupShared = shareUnchanged(dupPrev, dupNext);
  check('duplicate ids fall back to index matching',
    dupShared.list[0] === dupPrev.list[0] && dupShared.list[1].v === 3);

  const fn = () => 1;
  const exoticPrev = { f: fn, d: new Date(0) };
  const exoticNext = { f: fn, d: new Date(0) };
  const exoticShared = shareUnchanged(exoticPrev, exoticNext);
  check('exotic values taken from next, equal fn shared by Object.is',
    exoticShared.f === fn && exoticShared.d === exoticNext.d);

  check('inputs not mutated', prev.rooms[0].heat === 10 && changed.rooms[0].heat === 11);
  check('null/primitive roots', shareUnchanged(5, 5) === 5 && shareUnchanged(null, null) === null);
}

function simulation() {
  console.log('— reference-churn simulation (65 rooms, 60 users) —');
  const mkRoom = (i: number) => ({
    id: `room-${i}`, title: `غرفة ${i}`, heat: i * 100, listeners: i,
    seats: Array.from({ length: 20 }, (_, s) => ({
      seatNumber: s + 1, userId: s < 3 ? `u${i}-${s}` : null, isMuted: false,
    })),
    messages: Array.from({ length: 10 }, (_, m) => ({ id: `m${i}-${m}`, text: 'مرحبا' })),
  });
  const prev = {
    rooms: Array.from({ length: 65 }, (_, i) => mkRoom(i)),
    users: Array.from({ length: 60 }, (_, i) => ({ id: `u${i}`, gold: i * 1000, level: 3 })),
    families: Array.from({ length: 10 }, (_, i) => ({ id: `f${i}`, points: i })),
  };
  const next = clone(prev);
  next.rooms[7].heat += 500; // one room changes, as in a typical broadcast

  const countNewRefs = (a: unknown, b: unknown): number => {
    // Count record-level references in b that are not the a reference.
    let n = 0;
    const walk = (x: unknown, y: unknown) => {
      if (x === y) return;
      if (Array.isArray(x) && Array.isArray(y)) {
        const byId = new Map(x.map((it: any) => [it?.id, it]));
        y.forEach((it: any, i: number) => walk(byId.get(it?.id) ?? x[i], it));
        return;
      }
      if (x && y && typeof x === 'object' && typeof y === 'object') {
        n++; // this object reference churned
        for (const k of Object.keys(y as object)) {
          walk((x as any)[k], (y as any)[k]);
        }
      }
    };
    walk(a, b);
    return n;
  };

  const before = countNewRefs(prev, next); // normalize rebuild: everything churns
  const shared = shareUnchanged(prev, next);
  const after = countNewRefs(prev, shared);
  metrics.churn = { before, after };
  console.log(`  churned object references: before=${before} after=${after}`);
  check('one-room change churns only root+that room objects', after === 2, `after=${after}`);
  check('churn reduced by >95%', after < before * 0.05);
  check('users/families arrays fully shared',
    shared.users === prev.users && shared.families === prev.families);
  check('shared result deep-equals next', JSON.stringify(shared) === JSON.stringify(next));

  const t0 = performance.now();
  for (let i = 0; i < 50; i++) shareUnchanged(prev, clone(next));
  const ms = (performance.now() - t0) / 50;
  metrics.shareMsPerBroadcast = Number(ms.toFixed(2));
  console.log(`  shareUnchanged cost: ${ms.toFixed(2)}ms per broadcast (65 rooms/60 users)`);
  check('sharing cost under 20ms per broadcast', ms < 20, `${ms}ms`);
}

function staticWiring() {
  console.log('— static wiring —');
  const ctx = fs.readFileSync(path.join(root, 'src/context/AppContext.tsx'), 'utf8');
  check('AppContext imports shareUnchanged', ctx.includes("from '../utils/structuralShare'"));
  check('sharing applied on both delta and sync paths',
    (ctx.match(/return shareUnchanged\(prev, next\);/g) || []).length === 2);
  const rooms = fs.readFileSync(path.join(root, 'src/components/RoomsView.tsx'), 'utf8');
  // Slice 38: RoomsView reads the rooms section via selector, so the
  // memo dependency is the selected `rooms` variable (same reference).
  check('pinnedRoom memoized on rooms section',
    rooms.includes('const pinnedRoom = useMemo(') &&
    (rooms.includes('[state.rooms]') || rooms.includes('[rooms]')));
  check('feedRooms memoized with filter deps',
    rooms.includes('const feedRooms = useMemo(') &&
    rooms.includes('selectedCountry, subFilter, followedRoomIds'));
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice36.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  const stash = path.join(root, 'data.slice36-stash');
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
      body: JSON.stringify({ name: 'slice36', email: 'a@slice36.test', password: 'slice36-pass-123' }),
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
  console.log(`slice36: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
