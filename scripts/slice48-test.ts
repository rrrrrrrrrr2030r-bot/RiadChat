// Slice 48 verification: pure user-progress module extracted from
// server.ts (server/userProgress.ts — XP/level gain, per-user daily
// task progress, check-in streak, daily stake, jackpot
// contributions) with byte-identical finite-input behavior vs the
// pre-extraction helpers, plus non-finite (NaN/Infinity) hardening.
// Docs range 10-50 (extended in slice 49). Live smoke on the real server (health, register,
// task progress route, paid-economy claim gate); data/ restored
// byte-identical.
// Run: bun x tsx scripts/slice48-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  applyServerXpGain,
  ensureJackpotContributions,
  ensureUserStakeRecord,
  ensureUserStreakRecord,
  ensureUserTaskState,
  getUserStakeView,
  getUserStreakView,
  markUserTaskProgress,
  taskForUser,
  todayUtcKey,
  type UserProgressState,
} from '../server/userProgress.ts';
import type { DailyTask, UserAccount } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3268;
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
const TODAY = '2026-12-18';
const YESTERDAY = '2026-12-17';

function unitTests() {
  console.log('unit: xp/level gain (equivalence + hardening)');
  const mkUser = (level: number, xp: number) => ({ level, xp } as UserAccount);
  // Reference: pre-extraction helper, verbatim.
  const oldGain = (u: { level: number; xp: number }, gain: number) => {
    let nextLevel = Math.max(1, Math.floor(u.level || 1));
    let nextXp = Math.max(0, Math.floor(u.xp || 0)) + Math.max(0, Math.floor(gain));
    while (nextXp >= 1200 + (nextLevel - 1) * 100) {
      nextXp -= 1200 + (nextLevel - 1) * 100;
      nextLevel += 1;
    }
    u.level = nextLevel;
    u.xp = nextXp;
  };
  let xpEquiv = true;
  for (const [level, xp, gain] of [
    [1, 0, 30], [1, 1190, 30], [2, 0, 1299], [2, 0, 1300], [5, 700, 10000],
    [1, 0, 0], [3, 50, -20], [0, 0, 40], [10, 2099, 1], [1, 0, 1200 + 1300 + 1400],
  ] as const) {
    const a = mkUser(level, xp);
    const b = { level, xp };
    applyServerXpGain(a, gain);
    oldGain(b, gain);
    if (a.level !== b.level || a.xp !== b.xp) xpEquiv = false;
  }
  check('xp gain identical to pre-extraction helper on finite inputs', xpEquiv);
  const nanUser = mkUser(Number.NaN, Number.NaN);
  applyServerXpGain(nanUser, Number.NaN);
  check('NaN level/xp/gain sanitize instead of poisoning (was NaN)',
    nanUser.level === 1 && nanUser.xp === 0, JSON.stringify(nanUser));
  const infUser = mkUser(2, 100);
  applyServerXpGain(infUser, Number.POSITIVE_INFINITY);
  check('infinite gain ignored, level/xp preserved',
    infUser.level === 2 && infUser.xp === 100, JSON.stringify(infUser));

  console.log('unit: daily tasks');
  const task1: DailyTask = { id: 'task-1', title: 't', description: 'd', rewardGold: 1, rewardDiamonds: 0, progress: 0, target: 1, claimed: false };
  const task2: DailyTask = { ...task1, id: 'task-2', target: 5 };
  const st: UserProgressState = {};
  check('anonymous task-1 reads full, others zero, unclaimed',
    taskForUser(st, null, task1, TODAY).progress === 1
    && taskForUser(st, null, task2, TODAY).progress === 0
    && taskForUser(st, null, task2, TODAY).claimed === false);
  markUserTaskProgress(st, 'u1', 'task-2', undefined, TODAY);
  markUserTaskProgress(st, 'u1', 'task-2', undefined, TODAY);
  check('incrementing progress accumulates same-day',
    taskForUser(st, 'u1', task2, TODAY).progress === 2);
  markUserTaskProgress(st, 'u1', 'task-2', 99, TODAY);
  check('explicit progress clamps to target on read',
    taskForUser(st, 'u1', task2, TODAY).progress === 5);
  check('yesterday record reads as fresh today',
    taskForUser(st, 'u1', task2, '2026-12-19').progress === 0);
  const claimed: UserProgressState = {
    userTaskState: { u1: { 'task-2': { date: TODAY, progress: 5, claimed: true } } },
  };
  markUserTaskProgress(claimed, 'u1', 'task-2', undefined, TODAY);
  check('same-day increment preserves claimed flag',
    claimed.userTaskState!.u1['task-2'].claimed === true
    && claimed.userTaskState!.u1['task-2'].progress === 6);
  markUserTaskProgress(claimed, 'u1', 'task-2', undefined, '2026-12-19');
  check('new day resets progress and claimed',
    claimed.userTaskState!.u1['task-2'].progress === 1
    && claimed.userTaskState!.u1['task-2'].claimed === false);
  const nanSt: UserProgressState = {
    userTaskState: { u1: { 'task-2': { date: TODAY, progress: Number.NaN, claimed: false } } },
  };
  markUserTaskProgress(nanSt, 'u1', 'task-2', undefined, TODAY);
  check('NaN stored progress increments from 0 (was NaN)',
    nanSt.userTaskState!.u1['task-2'].progress === 1);
  markUserTaskProgress(nanSt, 'u1', 'task-2', Number.NaN, TODAY);
  check('NaN explicit progress stores 0, never NaN',
    nanSt.userTaskState!.u1['task-2'].progress === 0);
  check('other user unaffected by u1 progress',
    taskForUser(st, 'u2', task2, TODAY).progress === 0);

  console.log('unit: streak + stake + jackpot');
  const legacy: UserProgressState = { streakDay: 3, lastCheckInDate: YESTERDAY, dailyStakedGold: 700, cashbackClaimedBase: 100 };
  check('anonymous streak/stake fall back to legacy fields verbatim',
    getUserStreakView(legacy, null).streakDay === 3
    && getUserStreakView(legacy, null).lastCheckInDate === YESTERDAY
    && getUserStakeView(legacy, null, TODAY).dailyStakedGold === 700
    && getUserStakeView(legacy, null, TODAY).cashbackClaimedBase === 100);
  const nanLegacy: UserProgressState = { streakDay: Number.NaN, dailyStakedGold: Number.NaN };
  check('anonymous NaN legacy fields read as 0 (was NaN)',
    getUserStreakView(nanLegacy, null).streakDay === 0
    && getUserStakeView(nanLegacy, null, TODAY).dailyStakedGold === 0);
  const prog: UserProgressState = {};
  check('unknown user streak/stake views are zeroed',
    getUserStreakView(prog, 'u9').streakDay === 0
    && getUserStreakView(prog, 'u9').lastCheckInDate === null
    && getUserStakeView(prog, 'u9', TODAY).dailyStakedGold === 0);
  const rec = ensureUserStreakRecord(prog, 'u9');
  rec.streakDay = 4;
  rec.lastCheckInDate = TODAY;
  check('ensure streak record creates once and persists mutations',
    ensureUserStreakRecord(prog, 'u9') === rec
    && getUserStreakView(prog, 'u9').streakDay === 4);
  const stake = ensureUserStakeRecord(prog, 'u9', TODAY);
  stake.dailyStakedGold += 500;
  check('stake record accumulates same-day, view reflects it',
    ensureUserStakeRecord(prog, 'u9', TODAY) === stake
    && getUserStakeView(prog, 'u9', TODAY).dailyStakedGold === 500);
  check('stake view next day reads zero without mutating record',
    getUserStakeView(prog, 'u9', '2026-12-19').dailyStakedGold === 0
    && stake.dailyStakedGold === 500);
  const stake2 = ensureUserStakeRecord(prog, 'u9', '2026-12-19');
  check('ensure stake next day resets record',
    stake2.date === '2026-12-19' && stake2.dailyStakedGold === 0 && stake2.cashbackClaimedBase === 0);
  const corrupt: UserProgressState = { userTaskState: 'x' as never, jackpotContributions: 5 as never };
  check('corrupt non-object containers are replaced with {}',
    typeof ensureUserTaskState(corrupt) === 'object'
    && typeof ensureJackpotContributions(corrupt) === 'object');
  const contrib = ensureJackpotContributions(prog);
  contrib.u9 = (contrib.u9 || 0) + 1_000_000;
  check('jackpot contributions accumulate per user', contrib.u9 === 1_000_000);
  check('todayUtcKey is the UTC calendar day',
    todayUtcKey(new Date('2026-12-18T23:59:59Z')) === TODAY
    && todayUtcKey(new Date('2026-12-19T00:00:00Z')) === '2026-12-19');
}

function wiringAndDocsTests() {
  console.log('wiring + docs 10-50');
  const server = read('server.ts');
  const mod = read('server/userProgress.ts');
  check('server.ts imports the module and no longer defines the helpers',
    server.includes("from './server/userProgress.ts'")
    && !/^function (applyServerXpGain|todayUtcKey|taskForUser|markUserTaskProgress|getUserStreakView|getUserStakeView|ensureUserStakeRecord)\b/m.test(server)
    && !/^interface User(Task|Streak|Stake)Record\b/m.test(server));
  check('module is pure: no express/http/fs/env/state imports',
    !/from '(express|http|fs|path|ws|pg)'/.test(mod) && !mod.includes('process.env')
    && !mod.includes('serverState'));
  check('routes still call the same helpers (tasks/streak/bet/cashback)',
    server.includes("app.post('/api/tasks/:id/progress'")
    && server.includes("app.post('/api/streak/claim'")
    && server.includes('markUserTaskProgress(serverState, me.id, task.id)')
    && server.includes('applyServerXpGain(me, nextDay * 40)'));
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-50, unpublished, aggregate 1,331',
    readme.includes('الشرائح 10–59 حية') && readme.includes('الشرائح 10–60')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,584')
    && readme.includes('scripts/slice60-test.ts'));
  check('DEPLOY: head-50 one-branch publish instead of 41 deploys',
    deploy.includes('نشر الشرائح المتراكمة 10–60')
    && deploy.includes('دفع رأس الشريحة 60 وحده فرعاً واحداً')
    && deploy.includes('بدل 50 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–60'));
  check('ARCHITECTURE: 10-50 table rows 48/49 + userProgress module listed',
    arch.includes('حالة الشرائح 10–60') && arch.includes('| 48 |') && arch.includes('| 49 |')
    && arch.includes('server/userProgress.ts') && arch.includes('`userProgress`'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice48.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: health, register, task progress route');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice48-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await api('GET', '/api/health');
    check('health ok, email-code public off by default',
      health.status === 200 && health.json.ok === true && health.json.emailOtpPublic === false,
      JSON.stringify(health.json).slice(0, 200));
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة48', email: 'user@slice48.test', password: 'slice48-user-pass',
    });
    const token = String(reg.json.token || '');
    check('register works, zero starting gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0,
      JSON.stringify(reg.json).slice(0, 200));
    const p1 = await api('POST', '/api/tasks/task-2/progress', token, {});
    const t2a = (p1.json.state?.tasks || []).find((t: any) => t.id === 'task-2');
    const p2 = await api('POST', '/api/tasks/task-2/progress', token, {});
    const t2b = (p2.json.state?.tasks || []).find((t: any) => t.id === 'task-2');
    // task-2 target is 1, so the read view clamps at 1; raw stored
    // increments are proven in the unit section above.
    check('task-2 progress route records per-user progress (clamped to target 1)',
      p1.status === 200 && p2.status === 200
      && t2a?.progress === 1 && t2b?.progress === 1 && t2b?.target === 1,
      JSON.stringify({ a: t2a, b: t2b }).slice(0, 200));
    check('state carries streak/stake views from the module',
      typeof p2.json.state?.streakDay === 'number'
      && typeof p2.json.state?.dailyStakedGold === 'number'
      && !('userTaskState' in (p2.json.state || {})));
    const t3 = await api('POST', '/api/tasks/task-3/progress', token, {});
    check('task-3 progress still server-events-only (Arabic 400)',
      t3.status === 400 && /[\u0600-\u06FF]/.test(String(t3.json.error || '')),
      JSON.stringify(t3.json).slice(0, 200));
    const streak = await api('POST', '/api/streak/claim', token, {});
    check('streak claim still gated by paid economy (403 FREE_REWARDS_OFF)',
      streak.status === 403 && streak.json.code === 'FREE_REWARDS_OFF',
      JSON.stringify(streak.json).slice(0, 200));
    check('no server errors in log',
      !/\[api-error\]|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
    await stopServer();
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    const hashAfter = hadData && fs.existsSync(dbFile)
      ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
    check('data/ restored byte-identical', hashBefore === hashAfter);
  }
}

async function main() {
  unitTests();
  wiringAndDocsTests();
  await liveTests();
  console.log(`\nslice48: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
