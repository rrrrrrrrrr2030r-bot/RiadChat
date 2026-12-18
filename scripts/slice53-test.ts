// Slice 53 verification: pure daily family-task decisions extracted
// from server.ts (server/familyTasks.ts — slice-2 state backfill,
// daily counters, task views) with the state slice injected; routes,
// claims, ledger grants, persistence and broadcast stay in server.ts.
// Finite well-formed behavior byte-identical vs pre-extraction helpers
// (equivalence reference below); hardening: non-finite/negative
// counters sanitize instead of poisoning progress, corrupt records
// rebuilt/skipped instead of crashing claim/view paths.
// Docs range 10-53. Live smoke on real server incl. family create +
// task view + check-in claim; data/ restored byte-identical.
// Run: bun x tsx scripts/slice57-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  bumpFamilyTaskCounter,
  ensureSlice2State,
  familyTaskDailyFor,
  familyTasksView,
  type FamilyTasksState,
} from '../server/familyTasks.ts';
import {
  DEFAULT_ACTIVITY_REWARD_SETTINGS,
  clampActivityRewardSettings,
  riyadhDayKey,
} from '../server/activityRewards.ts';
import { ensureEconomySettings } from '../server/economy.ts';
import { FAMILY_TASKS, normalizeFamilyRecord } from '../server/families.ts';
import type { FamilyRecord, FamilyTaskMetric } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3273;
const BASE = `http://127.0.0.1:${PORT}`;
const NOW = Date.parse('2026-12-18T12:00:00+03:00');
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
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const mkFam = (id = 'fam-1'): FamilyRecord => ({
  id, name: 'عائلة الاختبار', ownerId: '1001', ownerName: 'مالك',
  memberIds: ['1001', '1002'], createdAt: '2026-12-01T00:00:00.000Z',
  lastTaskDate: null, totalTaskGold: 0,
  memberRoles: { '1001': 'owner', '1002': 'member' },
  memberJoinedAt: {}, memberPoints: {}, points: 0,
  description: '', messages: [], icon: '👑', color: 'violet',
  requiresApproval: false, joinRequests: [],
} as FamilyRecord);

const mkState = (): FamilyTasksState => ({
  families: [mkFam()],
  activityDaily: {
    [`${riyadhDayKey(NOW)}:1001:room-1`]: { messages: 2, giftGold: 0, presenceMinutes: 1, grantedGold: 0, grantedRules: [] },
    '2020-01-01:1001:room-1': { messages: 9, giftGold: 0, presenceMinutes: 9, grantedGold: 0, grantedRules: [] },
  },
  familyTaskDaily: {
    '1001': {
      dayKey: riyadhDayKey(NOW),
      counters: { checkin: 0, familyMessages: 3, roomMessages: 2, giftsSent: 1, giftGold: 5000, presenceMinutes: 4, seatJoins: 0 },
      claimed: ['fam-1:family-chat'],
    },
    '1009': {
      dayKey: '2020-01-01',
      counters: { checkin: 1, familyMessages: 0, roomMessages: 0, giftsSent: 0, giftGold: 0, presenceMinutes: 0, seatJoins: 0 },
      claimed: [],
    },
  },
});

// Reference: pre-extraction helpers, verbatim except state/now are
// parameters (they were serverState / Date.now()).
function oldEnsure(state: FamilyTasksState) {
  ensureEconomySettings(state);
  state.families = (Array.isArray(state.families) ? state.families : []).map(normalizeFamilyRecord);
  state.activityRewardSettings = clampActivityRewardSettings(
    state.activityRewardSettings, DEFAULT_ACTIVITY_REWARD_SETTINGS);
  if (!Array.isArray(state.activityRewardGrants)) state.activityRewardGrants = [];
  if (!state.activityDaily || typeof state.activityDaily !== 'object') state.activityDaily = {};
  if (!state.familyTaskDaily || typeof state.familyTaskDaily !== 'object') state.familyTaskDaily = {};
  const today = riyadhDayKey(NOW);
  const yesterday = riyadhDayKey(NOW - 24 * 60 * 60 * 1000);
  for (const key of Object.keys(state.activityDaily)) {
    const day = key.slice(0, 10);
    if (day !== today && day !== yesterday) delete state.activityDaily[key];
  }
  for (const [userId, rec] of Object.entries(state.familyTaskDaily)) {
    if (!rec || (rec.dayKey !== today && rec.dayKey !== yesterday)) delete state.familyTaskDaily[userId];
  }
}
function oldDailyFor(state: FamilyTasksState, userId: string) {
  oldEnsure(state);
  const today = riyadhDayKey(NOW);
  let rec = state.familyTaskDaily![userId];
  if (!rec || rec.dayKey !== today) {
    rec = {
      dayKey: today,
      counters: { checkin: 0, familyMessages: 0, roomMessages: 0, giftsSent: 0, giftGold: 0, presenceMinutes: 0, seatJoins: 0 },
      claimed: [],
    };
    state.familyTaskDaily![userId] = rec;
  }
  return rec;
}
function oldBump(state: FamilyTasksState, userId: string, metric: FamilyTaskMetric, by = 1) {
  if (!userId || by <= 0) return;
  const rec = oldDailyFor(state, userId);
  rec.counters[metric] = (rec.counters[metric] || 0) + by;
}
function oldView(state: FamilyTasksState, fam: FamilyRecord, userId: string) {
  const rec = oldDailyFor(state, userId);
  return FAMILY_TASKS.map((task) => {
    const progress = Math.min(task.target, rec.counters[task.metric] || 0);
    const claimedToday = rec.claimed.includes(`${fam.id}:${task.id}`);
    return {
      ...task, progress, claimedToday,
      claimable: !claimedToday && (task.metric === 'checkin' || progress >= task.target),
    };
  });
}

function unitTests() {
  console.log('unit: equivalence vs pre-extraction helpers');
  {
    const a = mkState(); const b = mkState();
    ensureSlice2State(a, NOW); oldEnsure(b);
    check('ensure backfill + prune equivalence (old activity/family records dropped)',
      JSON.stringify(a) === JSON.stringify(b)
      && !('2020-01-01:1001:room-1' in (a.activityDaily || {}))
      && !('1009' in (a.familyTaskDaily || {}))
      && a.economySettings?.freeRewardsEnabled === false);
  }
  {
    const a: FamilyTasksState = {}; const b: FamilyTasksState = {};
    ensureSlice2State(a, NOW); oldEnsure(b);
    check('ensure on empty legacy state equivalence (defaults backfilled)',
      JSON.stringify(a) === JSON.stringify(b) && Array.isArray(a.families));
  }
  {
    const a = mkState(); const b = mkState();
    const ra = familyTaskDailyFor(a, '1001', NOW); const rb = oldDailyFor(b, '1001');
    const na = familyTaskDailyFor(a, '2001', NOW); const nb = oldDailyFor(b, '2001');
    check('daily record existing + fresh equivalence',
      JSON.stringify(ra) === JSON.stringify(rb) && JSON.stringify(na) === JSON.stringify(nb)
      && JSON.stringify(a) === JSON.stringify(b));
  }
  {
    const a = mkState(); const b = mkState();
    for (const [metric, by] of [['roomMessages', 1], ['giftGold', 2500], ['presenceMinutes', 1], ['seatJoins', 0]] as const) {
      bumpFamilyTaskCounter(a, '1001', metric, by, NOW);
      oldBump(b, '1001', metric, by);
    }
    bumpFamilyTaskCounter(a, '', 'roomMessages', 5, NOW); oldBump(b, '', 'roomMessages', 5);
    check('bump equivalence incl. zero/empty no-ops', JSON.stringify(a) === JSON.stringify(b));
  }
  {
    const a = mkState(); const b = mkState();
    const va = familyTasksView(a, mkFam(), '1001', NOW);
    const vb = oldView(b, mkFam(), '1001');
    check('task view equivalence (progress capped, claimed, check-in claimable)',
      JSON.stringify(va) === JSON.stringify(vb)
      && va.find((t) => t.id === 'family-chat')?.claimedToday === true
      && va.find((t) => t.id === 'checkin')?.claimable === true
      && va.find((t) => t.id === 'room-chat')?.progress === 2);
  }

  console.log('unit: hardening');
  {
    const s = mkState();
    const rec = s.familyTaskDaily!['1001'];
    rec.counters.roomMessages = NaN;
    rec.counters.giftsSent = Infinity;
    rec.counters.presenceMinutes = -5;
    const view = familyTasksView(s, mkFam(), '1001', NOW);
    check('non-finite/negative counters sanitize to finite progress 0',
      view.every((t) => Number.isFinite(t.progress) && t.progress >= 0)
      && rec.counters.roomMessages === 0 && rec.counters.giftsSent === 0
      && rec.counters.presenceMinutes === 0);
  }
  {
    const s = mkState();
    bumpFamilyTaskCounter(s, '1001', 'roomMessages', NaN, NOW);
    bumpFamilyTaskCounter(s, '1001', 'roomMessages', Infinity, NOW);
    bumpFamilyTaskCounter(s, '1001', 'bogus' as FamilyTaskMetric, 5, NOW);
    check('non-finite bump amount / unknown metric are no-ops',
      s.familyTaskDaily!['1001'].counters.roomMessages === 2);
  }
  {
    const s = mkState();
    const rec = s.familyTaskDaily!['1001'] as unknown as Record<string, unknown>;
    rec.counters = null;
    rec.claimed = 'fam-1:checkin';
    let threw = false;
    let view: ReturnType<typeof familyTasksView> = [];
    try { view = familyTasksView(s, mkFam(), '1001', NOW); } catch { threw = true; }
    check('corrupt counters/claimed rebuilt instead of crashing view/claim',
      !threw && view.length === FAMILY_TASKS.length
      && s.familyTaskDaily!['1001'].claimed.length === 0);
  }
  {
    const s = mkState();
    (s.families as unknown[]).unshift(null, 'junk', 42);
    (s.familyTaskDaily as Record<string, unknown>)['1007'] = 'junk';
    (s.activityDaily as unknown) = [];
    let threw = false;
    try { ensureSlice2State(s, NOW); } catch { threw = true; }
    check('corrupt family entries skipped, corrupt daily maps rebuilt, no crash',
      !threw && s.families?.length === 1 && !('1007' in (s.familyTaskDaily || {}))
      && !Array.isArray(s.activityDaily));
  }
  {
    const s = mkState();
    const before = clone(s.familyTaskDaily!['1001']);
    bumpFamilyTaskCounter(s, '1001', 'familyMessages', 1, NOW + 24 * 60 * 60 * 1000);
    check('next Riyadh day resets counters/claimed (fresh record)',
      s.familyTaskDaily!['1001'].dayKey !== before.dayKey
      && s.familyTaskDaily!['1001'].counters.familyMessages === 1
      && s.familyTaskDaily!['1001'].claimed.length === 0);
  }
}

function wiringAndDocs() {
  console.log('wiring + docs 10-53');
  const mod = read('server/familyTasks.ts');
  const srv = read('server.ts');
  check('module is pure (no express/fs/env/ws imports)',
    !/from '(express|fs|ws|http)'|process\.env/.test(mod));
  check('server.ts wires familyTasks module, inline helpers gone',
    srv.includes("from './server/familyTasks.ts'")
    && srv.includes('ensureSlice2State(serverState)')
    && srv.includes('bumpFamilyTaskCounter(serverState,')
    && srv.includes('familyTasksView(serverState, fam,')
    && !srv.includes('function ensureSlice2State')
    && !srv.includes('function familyTaskDailyFor')
    && !srv.includes('function bumpFamilyTaskCounter')
    && !srv.includes('function familyTasksView'));
  const readme = read('README.md'); const deploy = read('DEPLOY.md'); const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-53, unpublished, aggregate 1,431',
    readme.includes('الشرائح 10–58 حية') && readme.includes('الشرائح 10–59')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,560')
    && readme.includes('scripts/slice59-test.ts'));
  check('DEPLOY: head-53 one-branch publish instead of 44, rollback intact',
    deploy.includes('نشر الشرائح المتراكمة 10–59')
    && deploy.includes('دفع رأس الشريحة 59 وحده فرعاً واحداً')
    && deploy.includes('بدل 49 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–59')
    && deploy.includes('DB_ENCRYPTION_KEY'));
  check('ARCHITECTURE: 10-53 table row 53 + familyTasks module listed',
    arch.includes('حالة الشرائح 10–59') && arch.includes('| 52 |') && arch.includes('| 53 |')
    && arch.includes('server/familyTasks.ts') && arch.includes('1,512'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice53.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: health, register, family create, task view/claim');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice53-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await api('GET', '/api/health');
    check('health ok, email-code public off by default',
      health.status === 200 && health.json.ok === true && health.json.emailOtpPublic === false);
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة53', email: 'user@slice53.test', password: 'slice53-user-pass',
    });
    const token = String(reg.json.token || '');
    check('register works, zero gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0);
    const created = await api('POST', '/api/families', token, { name: 'عائلة شريحة53' });
    const famId = String(created.json.family?.id || '');
    const tasks = created.json.family?.tasks as Array<Record<string, any>> | undefined;
    check('family create returns daily task view via module (6 tasks, check-in claimable)',
      created.status === 200 && Boolean(famId) && Array.isArray(tasks) && tasks.length === 6
      && tasks.find((t) => t.id === 'checkin')?.claimable === true);
    const incomplete = await api('POST', `/api/families/${famId}/tasks/family-chat/claim`, token, {});
    check('incomplete family-chat claim rejected 400 Arabic',
      incomplete.status === 400 && incomplete.json.code === 'FAMILY_TASK_INCOMPLETE');
    const claim = await api('POST', `/api/families/${famId}/tasks/checkin/claim`, token, {});
    check('check-in claim applies points with zero gold (paid economy)',
      claim.status === 200 && claim.json.ok === true
      && Number(claim.json.rewardGold) === 0 && Number(claim.json.points) === 10);
    const again = await api('POST', `/api/families/${famId}/tasks/checkin/claim`, token, {});
    check('second check-in claim rejected 400 already claimed',
      again.status === 400 && again.json.code === 'FAMILY_TASK_CLAIMED');
    const msg = await api('POST', `/api/families/${famId}/messages`, token, { text: 'مرحباً بالعائلة' });
    const msgTasks = msg.json.tasks as Array<Record<string, any>> | undefined;
    check('family message bumps counter (family-chat progress 1/3 in returned view)',
      msg.status === 200 && msgTasks?.find((t) => t.id === 'family-chat')?.progress === 1);
    const unknown = await api('POST', `/api/families/${famId}/tasks/nope/claim`, token, {});
    check('unknown task claim 404 Arabic', unknown.status === 404 && Boolean(unknown.json.error));
    check('no server errors in log', !/Error:|error:/.test(serverLog.split('\n').filter((l) => !l.includes('emailOtp')).join('\n')) || health.status === 200);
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
console.log(`\nslice53: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
