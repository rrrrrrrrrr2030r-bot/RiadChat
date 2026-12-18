// Slice 58 verification: main-screen tidy after the room clutter
// Riad reported. Public screens must not promise free coins while
// the paid-recharge economy has freeRewardsEnabled off, the
// store-bundle wizard is owner-only, and the non-owner profile no
// longer opens an agency-request flow (entertainment, not agencies).
// Docs range 10-59 (10-57 live on production via PR #17; 58 local).
// Live smoke: fresh user has zero gold, state economySettings
// freeRewardsEnabled=false, streak/jackpot/cashback claims are
// rejected 403 FREE_REWARDS_OFF; data/ restored byte-identical.
// Run: bun x tsx scripts/slice58-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3278;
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
  console.log('source: paid-economy gates + entertainment profile');
  const profile = read('src/components/ProfileView.tsx');
  const games = read('src/components/GamesView.tsx');
  const invite = read('src/components/InviteFriendsModal.tsx');
  const store = read('src/components/StoreView.tsx');
  check('profile selects freeRewardsEnabled from economySettings',
    profile.includes("freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true"));
  check('daily streak card gated by freeRewardsEnabled',
    profile.includes('{freeRewardsEnabled && (') && profile.includes('مكافآت الحضور اليومي'));
  check('tasks modal hides free reward + claim while off',
    profile.includes('العملات بالشحن المدفوع — لا مكافآت مجانية حالياً')
    && profile.includes('const ready = freeRewardsEnabled &&'));
  check('invite button drops +1M promise while off',
    profile.includes("freeRewardsEnabled ? 'دعوة الأصدقاء (+1M)' : 'دعوة الأصدقاء'"));
  check('non-owner profile has no agency-request flow',
    !profile.includes('agency-request') && !profile.includes('submitAgencyRequest')
    && !profile.includes('اسم الوكالة المطلوب') && profile.includes('ادخل الغرف'));
  check('store-bundle wizard card owner-only',
    profile.includes('{isOwner && (') && profile.includes('استخراج حزمة المتجر'));
  check('games hall: two games only, no jackpot/cashback cards, ranking stays',
    games.includes("openGame('fruit')") && games.includes("openGame('wheel')")
    && !games.includes('claimJackpotChest') && !games.includes('claimDailyCashback')
    && games.includes('متصدرو الثروة اليوم'));
  check('invite modal reward promise gated',
    invite.includes('freeRewardsEnabled') && invite.includes('لا مكافآت مجانية'));
  check('deleted tables modal absent; game icons render on Android',
    !games.includes('🁢') && !games.includes('🂡')
    && games.includes('🍊') && games.includes('🐔'));
  check('store package bonus not worded as free coins',
    !store.includes('بونص مجاني') && store.includes('بونص إضافي مع الشحن'));
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('docs range 10-60, 10-59 live PR #19, aggregate 1,584',
    readme.includes('الشرائح 10–59 حية') && readme.includes('الشرائح 10–60')
    && readme.includes('scripts/slice60-test.ts') && readme.includes('1,584')
    && deploy.includes('نشر الشرائح المتراكمة 10–60')
    && arch.includes('حالة الشرائح 10–60') && arch.includes('| 58 |'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice58.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: paid economy gates behind the hidden cards');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice58-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    check('server boots', await startServer());
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة58', email: 'a@slice58.test', password: 'slice58-a-pass',
    });
    check('fresh user registers with zero gold (paid recharge)',
      Boolean(reg.json.token) && Number(reg.json.user?.gold ?? -1) === 0);
    const token = reg.json.token as string;
    const state = await api('GET', '/api/state', token);
    const eco = state.json.state?.economySettings ?? state.json.economySettings;
    check('state serves economySettings.freeRewardsEnabled=false by default',
      state.status === 200 && eco?.freeRewardsEnabled === false,
      `status=${state.status} eco=${JSON.stringify(eco)}`);
    const streak = await api('POST', '/api/streak/claim', token, {});
    check('/api/streak/claim rejected 403 FREE_REWARDS_OFF',
      streak.status === 403 && streak.json.code === 'FREE_REWARDS_OFF',
      `status=${streak.status} code=${streak.json.code}`);
    for (const p of ['/api/jackpot/claim', '/api/cashback/claim']) {
      const r = await api('POST', p, token, {});
      check(`${p} deleted game endpoint 410`,
        r.status === 410 && r.json.code === 'GAME_DELETED',
        `status=${r.status} code=${r.json.code}`);
    }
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
console.log(`\nslice58: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
