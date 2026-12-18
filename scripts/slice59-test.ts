// Slice 59 verification: focused review of screens not yet visually
// reviewed (square, messages, wallet/recharge, families, owner panel).
// Family tasks must not promise gold while freeRewardsEnabled is off
// (server grants points only, rewardGold=0), store perks must not say
// "free gold", wallet must not duplicate the friend-recharge action or
// claim a false diamond-exchange gate, announcements/posts must not be
// clipped, and the owner panel must not offer banning the owner.
// Docs range 10-59 (10-58 live on production via PR #18; 59 local).
// Run: bun x tsx scripts/slice60-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3279;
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

function sourceTests() {
  console.log('source: square/messages/wallet/families/owner tidy');
  const family = read('src/components/FamilyView.tsx');
  const wallet = read('src/components/WalletView.tsx');
  const messages = read('src/components/MessagesView.tsx');
  const square = read('src/components/SquareView.tsx');
  const admin = read('src/components/AdminPanel.tsx');
  const seed = read('src/data/seedData.ts');
  check('family view selects freeRewardsEnabled gate',
    family.includes('freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true'));
  check('family tasks promise points only while free rewards off',
    family.includes('لا ذهب مجاني من المهام')
    && family.includes('استلام +${task.points} نقطة عائلة')
    && family.includes('العملات بالشحن المدفوع'));
  check('family claim toast reports points when rewardGold=0',
    family.includes('else if (data.points)'));
  check('store perks never word bonus as free gold',
    !seed.includes('ذهب مجاني') && seed.includes('ذهب بونص مع الشحن'));
  check('wallet friend-recharge action appears once (no duplicates)',
    !wallet.includes('إرسال رابط إعادة شحن') && !wallet.includes('دعوة إعادة شحن')
    && wallet.includes('مساعدة الأصدقاء للشحن'));
  check('wallet diamond text has no false update/level gate',
    !wallet.includes('كل عشر دقائق') && !wallet.includes('مستوى الثروة والنشاط')
    && wallet.includes('بالسعر المعلن عند الاستبدال'));
  check('wallet announcement wraps instead of truncating',
    !wallet.includes('<span className="truncate">{globalAnnouncement}</span>')
    && wallet.includes('break-words [overflow-wrap:anywhere]">{globalAnnouncement}'));
  check('wallet history has an honest empty state',
    wallet.includes('لا تحويلات شحن مسجلة بعد'));
  check('messages announcement wraps instead of truncating',
    !messages.includes('truncate text-[11px] text-slate-300')
    && messages.includes('[overflow-wrap:anywhere] text-[11px]'));
  check('square post/comment text wraps long words, comment input shrinks',
    square.includes('break-words [overflow-wrap:anywhere] text-sm text-slate-700')
    && square.includes('min-w-0 flex-1 h-11 px-3 rounded-full'));
  check('owner panel hides ban for owner 900 (server rejects it)',
    admin.includes("{u.id !== '900' && (") && admin.split("{u.id !== '900' && (").length >= 3);
  check('owner panel has no duplicate empty-users line',
    !admin.includes('لا نتائج</p>'));
  check('owner activity section warns free gate overrides grants',
    admin.includes('فلن تُمنح مكافآت نشاط حتى تفعّلها'));
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('docs range 10-60, 10-59 live PR #19, aggregate 1,584',
    readme.includes('الشرائح 10–59 حية') && readme.includes('الشرائح 10–60')
    && readme.includes('scripts/slice60-test.ts') && readme.includes('1,584')
    && deploy.includes('نشر الشرائح المتراكمة 10–60')
    && arch.includes('حالة الشرائح 10–60') && arch.includes('| 59 |'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice59.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: family task points-only + owner ban guard');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice59-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    check('server boots', await startServer());
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة59', email: 'a@slice59.test', password: 'slice59-a-pass',
    });
    const token = String(reg.json.token || '');
    check('fresh user registers with zero gold (paid recharge)',
      Boolean(token) && Number(reg.json.user?.gold ?? -1) === 0);
    const created = await api('POST', '/api/families', token, { name: 'عائلة شريحة59' });
    const famId = String(created.json.family?.id || '');
    check('family created for task claim', created.status === 200 && Boolean(famId));
    const claim = await api('POST', `/api/families/${famId}/tasks/checkin/claim`, token, {});
    check('check-in claim grants points with rewardGold=0 while free off',
      claim.status === 200 && Number(claim.json.rewardGold) === 0 && Number(claim.json.points) > 0,
      `status=${claim.status} rewardGold=${claim.json.rewardGold} points=${claim.json.points}`);
    const state = await api('GET', '/api/state', token);
    const eco = state.json.state?.economySettings ?? state.json.economySettings;
    check('state serves freeRewardsEnabled=false', eco?.freeRewardsEnabled === false);
    const ownerLogin = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice59.test', password: 'owner-pass-123',
    });
    const ownerToken = String(ownerLogin.json.token || '');
    check('owner logs in for admin guard check', Boolean(ownerToken));
    const banOwner = await api('POST', '/api/admin/users/900/ban', ownerToken, { banned: true });
    check('banning owner 900 rejected 400 (dead button removed in UI)',
      banOwner.status === 400 && Boolean(banOwner.json.error),
      `status=${banOwner.status}`);
    const banAsUser = await api('POST', '/api/admin/users/900/ban', token, { banned: true });
    check('admin ban endpoint 403 for non-owner', banAsUser.status === 403);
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

sourceTests();
await liveTests();
console.log(`\nslice59: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
