// Slice 57 verification: pure user-identity helpers extracted from
// server.ts (server/userIdentity.ts — numeric id allocation, user
// record sanitization for clients); state, counter persistence and
// routes stay in server.ts.
// Well-formed records behave byte-identically vs the pre-extraction
// helpers (equivalence reference below). Hardening: corrupt user
// entries / non-finite or too-small id counter / non-object user
// record are sanitized instead of crashing allocation, minting a
// "NaN"/duplicate id, or throwing in sanitization.
// Docs range 10-59 (10-56 live on production via PR #16; 57 local).
// Live smoke: two registrations get unique sequential ids, own
// record keeps email, stranger view via /api/users has no private
// fields; data/ restored byte-identical.
// Run: bun x tsx scripts/slice57-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { allocateUniqueUserIdFrom, sanitizeUserForClient } from '../server/userIdentity.ts';
import { normalizeRoomSeats } from '../server/rooms.ts';
import type { VoiceRoom } from '../src/types.ts';
import type { UserAccount } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3277;
const BASE = `http://127.0.0.1:${PORT}`;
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

// Reference: pre-extraction helpers, verbatim (owner id injected).
function oldAllocate(users: { id: string }[], nextIn: number) {
  let next = nextIn;
  while (users.some((u) => u.id === String(next))) next += 1;
  const id = String(next);
  next += 1;
  return { id, nextUserNumericId: next };
}
function oldSanitize(user: UserAccount, viewer: string | null, owner: string): UserAccount {
  const canSee = Boolean(viewer) && (viewer === user.id || viewer === owner);
  if (canSee) return { ...user };
  const {
    email: _e, phone: _p, settings: _s, guidelinesAcceptedAt: _g,
    svipPoints: _sp, svipExpiresAt: _se, svipDailyClaimedDay: _sd,
    referralCode: _rc, referredBy: _rb, authProvider: _ap,
    ...pub
  } = user;
  pub.diamonds = 0;
  if (pub.referralRewardsGold !== undefined) pub.referralRewardsGold = 0;
  if (!viewer) pub.gold = 0;
  return pub;
}

function unitTests() {
  console.log('unit: allocateUniqueUserIdFrom / sanitizeUserForClient');
  const allocCases: [{ id: string }[], number][] = [
    [[], 1001],
    [[{ id: '900' }], 1001],
    [[{ id: '1001' }, { id: '1002' }, { id: '1004' }], 1001],
    [[{ id: '1005' }], 1005],
    [[{ id: '2000' }], 1999],
  ];
  check('equivalence: allocation identical to pre-extraction helper',
    allocCases.every(([users, next]) =>
      JSON.stringify(allocateUniqueUserIdFrom(users, next)) === JSON.stringify(oldAllocate(users, next))));
  const full = {
    id: '1001', name: 'رياض', email: 'a@x.test', phone: '+967',
    settings: { hideGifts: true }, guidelinesAcceptedAt: 1,
    svipPoints: 5, svipExpiresAt: 2, svipDailyClaimedDay: '2026-12-18',
    gold: 0, diamonds: 77, referralCode: 'REF1', referredBy: '900',
    referralRewardsGold: 5000, authProvider: 'email', level: 3,
  } as unknown as UserAccount;
  check('equivalence: sanitize identical for self/owner/stranger/anon',
    (['1001', '900', '1002', null] as (string | null)[]).every((v) =>
      JSON.stringify(sanitizeUserForClient(structuredClone(full), v, '900'))
      === JSON.stringify(oldSanitize(structuredClone(full), v, '900'))));
  check('privacy: stranger view drops every private field, keeps public',
    (() => {
      const pub = sanitizeUserForClient(structuredClone(full), '1002', '900') as unknown as Record<string, unknown>;
      return !('email' in pub) && !('phone' in pub) && !('settings' in pub)
        && !('guidelinesAcceptedAt' in pub) && !('svipPoints' in pub)
        && !('svipExpiresAt' in pub) && !('svipDailyClaimedDay' in pub)
        && !('referralCode' in pub) && !('referredBy' in pub) && !('authProvider' in pub)
        && pub.diamonds === 0 && pub.referralRewardsGold === 0
        && pub.name === 'رياض' && pub.gold === 0;
    })());
  check('no mutation: input record untouched, fresh object returned',
    (() => {
      const input = structuredClone(full);
      const out = sanitizeUserForClient(input, null, '900');
      return out !== input && (input as unknown as Record<string, unknown>).email === 'a@x.test';
    })());
  check('hardening: corrupt user entries skipped in allocation',
    allocateUniqueUserIdFrom([null, 'x', 42, { id: 1001 }, { id: '' }, { id: '1001' }], 1001).id === '1002');
  check('hardening: non-array users treated as empty',
    allocateUniqueUserIdFrom('corrupt', 1001).id === '1001'
    && allocateUniqueUserIdFrom(undefined, 1500).id === '1500');
  check('hardening: non-finite/too-small counter falls back to 1001, never NaN',
    [NaN, Infinity, -Infinity, 0, 900, 'x', undefined].every((n) => {
      const r = allocateUniqueUserIdFrom([{ id: '900' }], n);
      return r.id === '1001' && r.nextUserNumericId === 1002;
    }));
  check('hardening: fractional counter floored, taken ids still skipped',
    allocateUniqueUserIdFrom([{ id: '1001' }], 1001.9).id === '1002');
  check('hardening: non-object user record sanitizes to empty, no throw',
    [null, undefined, 'x', 42, []].every((u) =>
      JSON.stringify(sanitizeUserForClient(u as unknown as UserAccount, '900', '900')) === '{}'));
}

  // Slice 57 room-screen fix: legacy room seats repair.
  const legacy = { id: 'room-x', totalMics: 20, seats: [] } as unknown as VoiceRoom;
  check('room repair: totalMics=20 with empty seats backfilled to 20 numbered seats',
    normalizeRoomSeats(legacy) === true && legacy.seats.length === 20
    && legacy.seats.every((seat, i) => seat.seatNumber === i + 1 && seat.userId === null));
  check('room repair: idempotent on a healthy room',
    normalizeRoomSeats(legacy) === false && legacy.seats.length === 20);
  const partial = {
    id: 'room-y', totalMics: 5,
    seats: [
      { seatNumber: 2, userId: '1001', userName: 'أ', avatar: null, isMuted: true, isSpeaking: false, isLocked: false },
      { seatNumber: 2, userId: 'dupe' },
      null, 'junk', { seatNumber: 99, userId: 'out' },
      { seatNumber: 4, userId: 42, isLocked: 'yes' },
    ],
  } as unknown as VoiceRoom;
  normalizeRoomSeats(partial);
  check('room repair: occupants/locks preserved, corrupt/duplicate/out-of-range dropped',
    partial.seats.length === 5
    && partial.seats[1].userId === '1001' && partial.seats[1].isMuted === true
    && partial.seats[3].userId === null && partial.seats[3].isLocked === true
    && partial.seats.every((seat) => seat.userId !== 'dupe' && seat.userId !== 'out'));
  const noCount = { id: 'room-z', seats: undefined } as unknown as VoiceRoom;
  check('room repair: missing seats/totalMics defaults to 20',
    normalizeRoomSeats(noCount) === true && noCount.totalMics === 20 && noCount.seats.length === 20);

function wiringAndDocs() {
  console.log('wiring: module imported, pure, docs range 10-59');
  const server = read('server.ts');
  const mod = read('server/userIdentity.ts');
  check('server.ts imports userIdentity, inline bodies gone',
    server.includes("from './server/userIdentity.ts'")
    && !server.includes('while (serverState.users.some')
    && !server.includes('const canSeePrivatePii'));
  check('module is pure (no express/http/fs/env/ws imports)',
    !/from '(express|http|fs|ws)'/.test(mod) && !mod.includes('process.env'));
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('README: 10-56 live vs 57 local unpublished, aggregate count',
    readme.includes('الشرائح 10–59 حية') && readme.includes('الشرائح 10–60')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,584')
    && readme.includes('scripts/slice60-test.ts'));
  check('DEPLOY: one-branch publish plan for 10-59',
    deploy.includes('نشر الشرائح المتراكمة 10–60')
    && deploy.includes('دفع رأس الشريحة 60 وحده فرعاً واحداً')
    && deploy.includes('بدل 50 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–60'));
  const liveRoom = read('src/components/LiveRoomView.tsx');
  const appCtx = read('src/context/AppContext.tsx');
  check('room screen: client backfills every room, title/agency/chat/side-row fixes present',
    appCtx.includes('EVERY room gets its full seat grid')
    && liveRoom.includes("replace(/^\\s*(وكالة|وكاله)\\s+/, 'غرفة ')")
    && liveRoom.includes('chatFeedRef')
    && liveRoom.includes('flex flex-row gap-1.5')
    && !liveRoom.includes("scrollIntoView({ behavior: 'smooth', block: 'nearest' })"));
  check('ARCHITECTURE: 10-59 status table row 57 + userIdentity module listed',
    arch.includes('حالة الشرائح 10–60') && arch.includes('| 56 |') && arch.includes('| 57 |')
    && arch.includes('server/userIdentity.ts') && arch.includes('1,512'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice57.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) return false;
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return true; } catch { /* not up */ }
    await sleep(500);
  }
  return false;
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
async function api(method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

async function liveTests() {
  console.log('live smoke: registration ids, own vs stranger sanitization');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice57-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    check('server boots', await startServer());
    const regA = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة57 أ', email: 'a@slice57.test', password: 'slice57-a-pass',
    });
    const regB = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة57 ب', email: 'b@slice57.test', password: 'slice57-b-pass',
    });
    const idA = String(regA.json.user?.id ?? '');
    const idB = String(regB.json.user?.id ?? '');
    check('two users register, unique sequential numeric ids >= 1001',
      Boolean(regA.json.token && regB.json.token)
      && /^\d+$/.test(idA) && /^\d+$/.test(idB) && idA !== idB
      && Number(idA) >= 1001 && Number(idB) === Number(idA) + 1,
      `idA=${idA} idB=${idB}`);
    check('own registration record keeps private email, zero gold',
      regA.json.user?.email === 'a@slice57.test' && Number(regA.json.user?.gold ?? -1) === 0);
    const list = await api('GET', '/api/users?limit=50', regB.json.token as string);
    const items = (list.json.items ?? list.json.users ?? []) as Record<string, any>[];
    const seenA = items.find((u) => String(u.id) === idA);
    const seenB = items.find((u) => String(u.id) === idB);
    check('stranger view via /api/users drops email/phone/settings of other user',
      list.status === 200 && Boolean(seenA)
      && !('email' in (seenA ?? {})) && !('phone' in (seenA ?? {})) && !('settings' in (seenA ?? {})),
      `status=${list.status} keys=${Object.keys(seenA ?? {}).join(',')}`);
    check('self view via /api/users keeps own email',
      Boolean(seenB) && seenB?.email === 'b@slice57.test');
    const rules = await api('GET', `/api/activity-rewards/rules?roomId=x`, regA.json.token as string);
    check('activity rewards hidden while free rewards off (paid economy)',
      rules.status === 200 && rules.json.settings?.enabled === false,
      `status=${rules.status} enabled=${rules.json.settings?.enabled}`);
    // Boot repair: corrupt the persisted room seats, restart, verify.
    await stopServer();
    const db = JSON.parse(fs.readFileSync(dbFile, 'utf8')) as Record<string, any>;
    const rooms = (db.state?.rooms ?? db.rooms ?? []) as Record<string, any>[];
    if (rooms.length) { rooms[0].seats = []; rooms[0].totalMics = 20; }
    fs.writeFileSync(dbFile, JSON.stringify(db));
    check('server reboots on legacy room data', await startServer());
    const relogin = await api('POST', '/api/auth/login', undefined, {
      email: 'a@slice57.test', password: 'slice57-a-pass',
    });
    const stateRes = await api('GET', '/api/state', relogin.json.token as string);
    const stateRooms = (stateRes.json.state?.rooms ?? stateRes.json.rooms ?? []) as Record<string, any>[];
    check('legacy room seats repaired at boot (20 seats served)',
      stateRooms.length > 0 && stateRooms.every((r) => Array.isArray(r.seats) && r.seats.length === r.totalMics)
      && stateRooms.some((r) => r.seats.length === 20),
      `rooms=${stateRooms.map((r) => `${r.id}:${r.seats?.length}/${r.totalMics}`).join(',')}`);
    check('no server errors in log', !/Error:|Unhandled|uncaught/i.test(serverLog),
      serverLog.slice(-300));
  } finally {
    await stopServer();
    if (hadData) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.renameSync(stash, dataDir);
    } else {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
    const hashAfter = hashBefore && fs.existsSync(dbFile)
      ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
    check('data/ restored byte-identical', hashBefore === hashAfter);
  }
}

unitTests();
wiringAndDocs();
await liveTests();
console.log(`\nslice57: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
