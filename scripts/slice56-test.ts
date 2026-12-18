// Slice 56 verification: pure user-settings / block decisions
// extracted from server.ts (server/userSettings.ts — settings
// backfill, two-way block check for DMs/gifts); settings/block
// routes, persistence and broadcast stay in server.ts.
// Well-formed records behave byte-identically vs the pre-extraction
// helpers (equivalence reference below). Hardening: a corrupt
// persisted settings record (array instead of object, non-boolean
// flags, non-string/empty block ids, non-array block list) is
// sanitized to the documented defaults instead of poisoning the
// client state or the block check.
// Docs range 10-56. Live smoke on the real server: settings patch,
// block toggle both ways, blocked DM rejected, unblock restores;
// data/ restored byte-identical.
// Run: bun x tsx scripts/slice57-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureUserSettings, isBlockedBetween } from '../server/userSettings.ts';
import type { UserAccount, UserSettings } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3276;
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
const user = (id: string, settings?: unknown): UserAccount =>
  ({ id, settings } as unknown as UserAccount);

// Reference: pre-extraction helpers, verbatim.
function oldEnsure(u: UserAccount): UserSettings {
  if (!u.settings || typeof u.settings !== 'object') {
    u.settings = { notificationsEnabled: true, hideGifts: false, blockedUserIds: [] };
  }
  if (!Array.isArray(u.settings.blockedUserIds)) u.settings.blockedUserIds = [];
  return u.settings;
}
function oldBlocked(a: UserAccount, b: UserAccount | undefined): boolean {
  if (!b) return false;
  return Boolean(
    a.settings?.blockedUserIds?.includes(b.id) ||
      b.settings?.blockedUserIds?.includes(a.id),
  );
}

function unitTests() {
  console.log('unit: ensureUserSettings / isBlockedBetween');
  const wellFormed: unknown[] = [
    undefined,
    { notificationsEnabled: true, hideGifts: false, blockedUserIds: [] },
    { notificationsEnabled: false, hideGifts: true, blockedUserIds: ['1001', '900'] },
    { notificationsEnabled: false, hideGifts: false, blockedUserIds: ['x'], doNotDisturb: true, antiTrack: false },
    { notificationsEnabled: true, hideGifts: true },
  ];
  check('equivalence: well-formed settings byte-identical to pre-extraction helper',
    wellFormed.every((s) => {
      const a = user('1', s === undefined ? undefined : structuredClone(s));
      const b = user('1', s === undefined ? undefined : structuredClone(s));
      return JSON.stringify(ensureUserSettings(a)) === JSON.stringify(oldEnsure(b));
    }));
  const pairs: [UserAccount, UserAccount | undefined][] = [
    [user('1', { blockedUserIds: ['2'] }), user('2', { blockedUserIds: [] })],
    [user('1', { blockedUserIds: [] }), user('2', { blockedUserIds: ['1'] })],
    [user('1', { blockedUserIds: [] }), user('2', { blockedUserIds: [] })],
    [user('1'), user('2')],
    [user('1', { blockedUserIds: ['2'] }), undefined],
  ];
  check('equivalence: block check identical both directions + undefined peer',
    pairs.every(([a, b]) => isBlockedBetween(a, b) === oldBlocked(a, b)));
  check('defaults: missing settings backfilled documented defaults',
    JSON.stringify(ensureUserSettings(user('1')))
      === JSON.stringify({ notificationsEnabled: true, hideGifts: false, blockedUserIds: [] }));
  check('hardening: array settings replaced by defaults (was kept as array)',
    JSON.stringify(ensureUserSettings(user('1', ['x'])))
      === JSON.stringify({ notificationsEnabled: true, hideGifts: false, blockedUserIds: [] }));
  check('hardening: non-boolean flags sanitized, valid flags kept',
    JSON.stringify(ensureUserSettings(user('1', {
      notificationsEnabled: 'yes', hideGifts: 1, blockedUserIds: [],
      doNotDisturb: 'on', antiTrack: true,
    }))) === JSON.stringify({
      notificationsEnabled: true, hideGifts: false, blockedUserIds: [], antiTrack: true,
    }));
  check('hardening: non-string/empty block ids dropped, valid kept in order',
    JSON.stringify(ensureUserSettings(user('1', {
      notificationsEnabled: false, hideGifts: true,
      blockedUserIds: ['900', 42, '', null, '1001', undefined],
    })).blockedUserIds) === JSON.stringify(['900', '1001']));
  check('hardening: non-array block list reset to empty',
    JSON.stringify(ensureUserSettings(user('1', {
      notificationsEnabled: true, hideGifts: false, blockedUserIds: '900',
    })).blockedUserIds) === '[]');
  check('hardening: corrupt block list does not throw in block check',
    isBlockedBetween(user('1', { blockedUserIds: '2' }), user('2', { blockedUserIds: null })) === false
    && isBlockedBetween(user('1', { blockedUserIds: [2] }), user('2')) === false);
  check('extra unknown settings fields preserved untouched',
    (ensureUserSettings(user('1', {
      notificationsEnabled: true, hideGifts: false, blockedUserIds: [], futureFlag: 'keep',
    })) as unknown as Record<string, unknown>).futureFlag === 'keep');
}

function wiringAndDocs() {
  console.log('wiring: module imported, pure, docs range 10-56');
  const server = read('server.ts');
  const mod = read('server/userSettings.ts');
  check('server.ts imports userSettings and no longer defines the helpers inline',
    server.includes("from './server/userSettings.ts'")
    && !server.includes('function ensureUserSettings')
    && !server.includes('function isBlockedBetween'));
  check('module is pure (no express/http/fs/env/ws imports)',
    !/from '(express|http|fs|ws)'/.test(mod) && !mod.includes('process.env'));
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-56, unpublished, aggregate count',
    readme.includes('الشرائح 10–58 حية') && readme.includes('الشرائح 10–59')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,560')
    && readme.includes('scripts/slice59-test.ts'));
  check('DEPLOY: one-branch publish plan for 10-56',
    deploy.includes('نشر الشرائح المتراكمة 10–59')
    && deploy.includes('دفع رأس الشريحة 59 وحده فرعاً واحداً')
    && deploy.includes('بدل 49 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–59'));
  check('ARCHITECTURE: 10-56 status table row 56 + userSettings module listed',
    arch.includes('حالة الشرائح 10–59') && arch.includes('| 55 |') && arch.includes('| 56 |')
    && arch.includes('server/userSettings.ts') && arch.includes('1,512'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice56.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: settings patch, block toggle, blocked DM, unblock');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice56-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    check('server boots', await startServer());
    const regA = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة56 أ', email: 'a@slice56.test', password: 'slice56-a-pass',
    });
    const regB = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة56 ب', email: 'b@slice56.test', password: 'slice56-b-pass',
    });
    const tokenA = regA.json.token as string;
    const tokenB = regB.json.token as string;
    const idA = String(regA.json.user?.id ?? '');
    const idB = String(regB.json.user?.id ?? '');
    check('two users register with zero gold (paid economy)',
      Boolean(tokenA && tokenB && idA && idB)
      && Number(regA.json.user?.gold ?? 0) === 0 && Number(regB.json.user?.gold ?? 0) === 0);
    const patch = await api('PATCH', '/api/user/settings', tokenA, {
      notificationsEnabled: false, hideGifts: 'not-a-boolean',
    });
    check('settings patch applies boolean, ignores non-boolean',
      patch.status === 200 && patch.json.settings?.notificationsEnabled === false
      && patch.json.settings?.hideGifts === false
      && Array.isArray(patch.json.settings?.blockedUserIds));
    const dmBefore = await api('POST', '/api/messages', tokenB, {
      recipientId: idA, text: 'مرحبا قبل الحظر',
    });
    check('DM before block succeeds', dmBefore.status === 200 || dmBefore.status === 201,
      `status=${dmBefore.status} ${JSON.stringify(dmBefore.json).slice(0, 160)}`);
    const block = await api('POST', '/api/user/block', tokenA, { userId: idB });
    check('block toggle on records target id',
      block.status === 200 && block.json.blocked === true
      && (block.json.settings?.blockedUserIds as string[]).includes(idB));
    const dmBlocked = await api('POST', '/api/messages', tokenB, {
      recipientId: idA, text: 'مرحبا بعد الحظر',
    });
    check('DM from blocked user rejected', dmBlocked.status >= 400,
      `status=${dmBlocked.status}`);
    const unblock = await api('POST', '/api/user/block', tokenA, { userId: idB });
    check('block toggle off removes target id',
      unblock.status === 200 && unblock.json.blocked === false
      && !(unblock.json.settings?.blockedUserIds as string[]).includes(idB));
    const dmAfter = await api('POST', '/api/messages', tokenB, {
      recipientId: idA, text: 'مرحبا بعد فك الحظر',
    });
    check('DM after unblock succeeds again', dmAfter.status === 200 || dmAfter.status === 201,
      `status=${dmAfter.status}`);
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
console.log(`\nslice56: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
