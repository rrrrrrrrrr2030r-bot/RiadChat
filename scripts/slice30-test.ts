// Slice 30 verification: (1) comprehensive docs — README.md (new),
// DEPLOY.md accumulated-publish runbook for slices 10-30 (order,
// live checks, rollback), ARCHITECTURE.md slice 10-30 status table,
// and every env var read in code documented in both .env examples;
// (2) pure notification decisions extracted to
// server/notifications.ts unchanged (preference-patch sanitization,
// family-event recipients, mark-read id decision); (3) final
// endpoint/permission audit: every /api/admin|ops|system route is
// requireOwner-guarded in source. Live phase proves notification
// preferences/read wiring and non-owner rejection on the real
// server. data/ restored byte-identical.
// Run: bun x tsx scripts/slice30-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  familyNotificationRecipients,
  markNotificationReadDecision,
  sanitizeNotificationPreferencePatch,
} from '../server/notifications.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3250;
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

function unitTests() {
  console.log('unit: notification decisions');
  const patch = sanitizeNotificationPreferencePatch({
    followedRoomsLive: false, popularRoomsLive: 'yes', soundEnabled: 0, extra: true,
  });
  check('patch: only real booleans pass',
    patch.followedRoomsLive === false
    && patch.popularRoomsLive === undefined
    && patch.soundEnabled === undefined);
  check('patch: null/garbage body ignored',
    sanitizeNotificationPreferencePatch(null).followedRoomsLive === undefined
    && sanitizeNotificationPreferencePatch('x').soundEnabled === undefined);
  check('recipients: deduped, actor and empties excluded',
    JSON.stringify(familyNotificationRecipients(['a', 'b', 'a', '', 'me', 'c'], 'me'))
      === JSON.stringify(['a', 'b', 'c']));
  const empty = markNotificationReadDecision('  ');
  check('mark-read: empty id rejected with same Arabic message',
    !empty.ok && empty.status === 400 && empty.error === 'معرّف الإشعار مطلوب');
  const okId = markNotificationReadDecision(' notif-1 ');
  check('mark-read: id trimmed', okId.ok && okId.notificationId === 'notif-1');
}

function docsAndAuditTests() {
  console.log('docs + endpoint/permission audit');
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-48 stated honestly (updated slice 48)',
    readme.includes('الشرائح 10–58 حية') && readme.includes('10–59')
    && readme.includes('لم تُنشر بعد'));
  check('DEPLOY: accumulated publish runbook (order/checks/rollback)',
    deploy.includes('نشر الشرائح المتراكمة 10–59')
    && deploy.includes('فحوص حية بعد النشر')
    && deploy.includes('التراجع')
    && deploy.includes('DB_ENCRYPTION_KEY'));
  check('ARCHITECTURE: slice 10-48 status table + notifications module',
    arch.includes('حالة الشرائح 10–59') && arch.includes('server/notifications.ts')
    && arch.includes('| 30 |'));
  // Every env var read in code is documented in both examples.
  const code = ['server.ts', ...fs.readdirSync(path.join(root, 'server'))
    .filter((f) => f.endsWith('.ts')).map((f) => `server/${f}`)]
    .map(read).join('\n');
  const vars = new Set<string>();
  for (const m of code.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) vars.add(m[1]);
  for (const m of code.matchAll(/(?<![A-Za-z])env\.([A-Z][A-Z0-9_]*)/g)) vars.add(m[1]);
  for (const v of ['VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT','LIVEKIT_URL','LIVEKIT_API_KEY','LIVEKIT_API_SECRET','VOICE_SFU_ENABLED','LEDGER_RELATIONAL_MIRROR','OPS_ALERT_SERVER_ERRORS_5M','OPS_ALERT_AVG_LATENCY_MS_5M','OPS_ALERT_WS_DISCONNECTS_5M','BACKUP_WEBHOOK_URL','BACKUP_WEBHOOK_SECRET']) if (code.includes(v)) vars.add(v);
  const examples = `${read('.env.example')}\n${read('.env.production.example')}`;
  const undocumented = [...vars].filter((v) => !examples.includes(v));
  check(`env: all ${vars.size} code env vars documented in examples`,
    undocumented.length === 0, undocumented.join(','));
  // Endpoint audit: admin/ops/system routes all requireOwner.
  const routeSources = `${read('server.ts')}\n${read('server/overhaul.ts')}\n${read('server/moderation.ts')}\n${read('server/webPush.ts')}\n${read('server/multiplayerGames.ts')}`;
  const adminRoutes = [...routeSources.matchAll(
    /app\.(?:get|post|patch|put|delete)\('(\/api\/(?:admin|ops|system)[^']*)'([^)]*)/g,
  )];
  const unguarded = adminRoutes.filter((m) => !m[2].includes('requireOwner'));
  check(`audit: ${adminRoutes.length} admin/ops/system routes all requireOwner`,
    adminRoutes.length >= 50 && unguarded.length === 0,
    unguarded.map((m) => m[1]).join(','));
  const allRoutes = [...routeSources.matchAll(/app\.(?:get|post|patch|put|delete)\('\/api\//g)];
  check(`audit: ${allRoutes.length} API routes inventoried`, allRoutes.length >= 180);
  const serverTs = read('server.ts');
  check('wiring: server.ts uses notifications module, message not duplicated',
    serverTs.includes("from './server/notifications.ts'")
    && serverTs.includes('sanitizeNotificationPreferencePatch(req.body)')
    && serverTs.includes('familyNotificationRecipients(userIds, actor.id)')
    && !serverTs.includes('معرّف الإشعار مطلوب'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL',
    'BACKUP_WEBHOOK_SECRET', 'ALERT_WEBHOOK_URL', 'LEDGER_RELATIONAL_MIRROR',
    'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice30.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch { /* not up */ }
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
async function api(method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

async function liveTests() {
  console.log('live server: notification wiring + permissions');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice30-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة30', email: 'user@slice30.test', password: 'slice30-user-pass',
    });
    const token = String(reg.json.token || '');
    check('register works', (reg.status === 200 || reg.status === 201) && Boolean(token), JSON.stringify(reg.json).slice(0, 200));
    const prefs = await api('PATCH', '/api/notifications/preferences', token, {
      followedRoomsLive: false, popularRoomsLive: 'yes', soundEnabled: 0,
    });
    check('live prefs: boolean applied, garbage ignored (defaults kept)',
      prefs.status === 200
      && prefs.json.preferences?.followedRoomsLive === false
      && prefs.json.preferences?.popularRoomsLive === true
      && prefs.json.preferences?.soundEnabled === true,
      JSON.stringify(prefs.json));
    const list = await api('GET', '/api/notifications', token);
    check('live notifications list for owner of account',
      list.status === 200 && Array.isArray(list.json.notifications));
    const blank = await api('POST', '/api/notifications/%20/read', token, {});
    check('live mark-read blank id 400 Arabic',
      blank.status === 400 && blank.json.error === 'معرّف الإشعار مطلوب',
      JSON.stringify(blank.json));
    const readAll = await api('POST', '/api/notifications/read-all', token, {});
    check('live read-all ok', readAll.status === 200 && readAll.json.unreadCount === 0);
    const admin = await api('GET', '/api/ops/metrics', token);
    check('live non-owner ops metrics 403', admin.status === 403);
    const anon = await api('GET', '/api/notifications');
    check('live anonymous notifications 401', anon.status === 401);
    check('no server errors in log',
      !/\[api-error\]|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
    await stopServer();
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    const hashAfter = hadData && fs.existsSync(dbFile)
      ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
      : null;
    check('data/ restored byte-identical', hashBefore === hashAfter);
  }
}

async function main() {
  unitTests();
  docsAndAuditTests();
  await liveTests();
  console.log(`\nslice30: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
