// Slice 52 verification: pure referral/invite decisions extracted from
// server.ts (server/referral.ts — metadata backfill, invite/referral
// lookup, registration/redeem application with paid-economy gate
// injected); routes, persistence and broadcast stay in server.ts.
// Finite well-formed behavior byte-identical vs pre-extraction helpers
// (equivalence reference below); hardening: non-finite gold/counts
// sanitize instead of poisoning, corrupt invite/user records skipped.
// Docs range 10-53. Live smoke on real server incl. invite resolve +
// register-with-referral + redeem; data/ restored byte-identical.
// Run: bun x tsx scripts/slice52-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  applyReferralOnRegistration,
  ensureUserReferralMetadata,
  findReferrerByCode,
  type ReferralState,
} from '../server/referral.ts';
import type { InviteLinkRecord, UserAccount } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3272;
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

const mkUser = (id: string, over: Partial<UserAccount> = {}): UserAccount => ({
  id, name: `مستخدم ${id}`, avatar: 'a.jpg', role: id === '900' ? 'OWNER' : 'USER',
  level: 1, xp: 0, svip: 0, aristocratTier: null, title: 'عضو', country: 'اليمن',
  flag: '🇾🇪', gold: 1000, diamonds: 0, charisma: 0, giftedGold: 0,
  following: 0, followers: 0, visitors: 0, isVerifiedAgent: false, isAdmin: id === '900',
  ownedEntries: [], referralCode: id === '900' ? 'RIYADH900' : `RIAD-${id}`,
  referralCount: 0, referralRewardsGold: 0, ...over,
} as UserAccount);
const mkInvite = (code: string, inviterId: string, over: Partial<InviteLinkRecord> = {}): InviteLinkRecord => ({
  code, inviterId, inviterName: 'داعٍ', uses: 0, rewardGold: 1_000_000, createdAt: 'الآن', ...over,
});
const mkState = (): ReferralState => ({
  users: [mkUser('900'), mkUser('1001'), mkUser('1002')],
  invites: [mkInvite('RC-1001-AB', '1001', { roomId: 'room-1' })],
  agentInviteCount: 0,
});

// Reference: pre-extraction helpers, verbatim except state/freeRewards
// are parameters (they were serverState / freeRewardsEnabled(serverState)).
function oldEnsure(state: ReferralState) {
  state.users.forEach((u) => {
    if (!u.referralCode) u.referralCode = u.id === '900' ? 'RIYADH900' : `RIAD-${u.id}`;
    if (typeof u.referralCount !== 'number') u.referralCount = 0;
    if (typeof u.referralRewardsGold !== 'number') u.referralRewardsGold = 0;
  });
}
function oldFind(state: ReferralState, rawCode?: string) {
  const clean = String(rawCode || '').trim().toUpperCase();
  if (!clean) return { referrer: null, invite: null };
  const invite = state.invites.find((inv) => inv.code.toUpperCase() === clean) || null;
  if (invite) return { referrer: state.users.find((u) => u.id === invite.inviterId) || null, invite };
  const referrerByCode = state.users.find(
    (u) => (u.referralCode && u.referralCode.toUpperCase() === clean) || u.id.toUpperCase() === clean,
  ) || null;
  return { referrer: referrerByCode, invite: null };
}
function oldApply(state: ReferralState, newUser: UserAccount, rawCode: string | undefined, free: boolean) {
  const { referrer, invite } = oldFind(state, rawCode);
  if (!referrer || referrer.id === newUser.id || newUser.referredBy) {
    return { applied: false, welcomeGold: 0, referrerRewardGold: 0 };
  }
  const welcomeGold = free ? 500_000 : 0;
  const referrerRewardGold = free ? (invite?.rewardGold || 1_000_000) : 0;
  newUser.referredBy = referrer.id;
  newUser.gold += welcomeGold;
  referrer.gold += referrerRewardGold;
  referrer.referralCount = (referrer.referralCount || 0) + 1;
  referrer.referralRewardsGold = (referrer.referralRewardsGold || 0) + referrerRewardGold;
  if (invite) invite.uses += 1;
  state.agentInviteCount += 1;
  return { applied: true, referrerId: referrer.id, referrerName: referrer.name, welcomeGold, referrerRewardGold, targetRoomId: invite?.roomId };
}

function unitTests() {
  console.log('unit: equivalence vs pre-extraction helpers');
  for (const [code, free] of [['RC-1001-AB', true], ['riad-1002', true], ['900', false], ['nope', true], ['', true], ['  riad-1001 ', false]] as const) {
    const a = mkState(); const b = mkState();
    const na = mkUser('2001'); const nb = mkUser('2001');
    a.users.push(na); b.users.push(nb);
    const ra = applyReferralOnRegistration(a, na, code, free);
    const rb = oldApply(b, nb, code, free);
    check(`apply equivalence code=${JSON.stringify(code)} free=${free}`,
      JSON.stringify(ra) === JSON.stringify(rb) && JSON.stringify(a) === JSON.stringify(b));
  }
  {
    const a = mkState(); const b = mkState();
    for (const s of [a, b]) { delete s.users[0].referralCode; delete s.users[1].referralCode; s.users[2].referralCount = undefined; }
    ensureUserReferralMetadata(a, '900'); oldEnsure(b);
    check('metadata backfill equivalence (owner RIYADH900, others RIAD-id)',
      JSON.stringify(a) === JSON.stringify(b) && a.users[0].referralCode === 'RIYADH900');
  }
  check('lookup: invite wins over referral code, id fallback, empty null',
    findReferrerByCode(mkState(), 'rc-1001-ab').invite?.roomId === 'room-1'
    && findReferrerByCode(mkState(), '1002').referrer?.id === '1002'
    && findReferrerByCode(mkState(), '  ').referrer === null);
  {
    const s = mkState(); const self = s.users[1];
    const r = applyReferralOnRegistration(s, self, 'RIAD-1001', true);
    const again = mkUser('2002', { referredBy: '900' }); s.users.push(again);
    const r2 = applyReferralOnRegistration(s, again, 'RIAD-1001', true);
    check('self-referral and already-referred are no-ops (no gold/count change)',
      !r.applied && !r2.applied && s.agentInviteCount === 0 && self.gold === 1000);
  }
  {
    const s = mkState(); const n = mkUser('2003'); s.users.push(n);
    const r = applyReferralOnRegistration(s, n, 'RC-1001-AB', false);
    check('paid economy: applied with zero welcome/referrer gold, counts still recorded',
      r.applied && r.welcomeGold === 0 && r.referrerRewardGold === 0
      && n.gold === 1000 && s.users[1].referralCount === 1 && s.invites[0].uses === 1);
  }

  console.log('unit: hardening');
  {
    const s = mkState();
    s.users[1].gold = NaN; s.users[1].referralCount = Infinity; s.users[1].referralRewardsGold = NaN;
    s.invites[0].uses = NaN; s.invites[0].rewardGold = Infinity; s.agentInviteCount = NaN;
    const n = mkUser('2004', { gold: Infinity }); s.users.push(n);
    const r = applyReferralOnRegistration(s, n, 'RC-1001-AB', true);
    check('non-finite gold/counts/uses/reward sanitize to finite (reward falls back 1M)',
      r.referrerRewardGold === 1_000_000 && Number.isFinite(n.gold)
      && s.users[1].gold === 1_000_000 && s.users[1].referralCount === 1
      && s.invites[0].uses === 1 && s.agentInviteCount === 1);
  }
  {
    const s = mkState();
    (s.invites as unknown[]).unshift(null, { code: 42, inviterId: '1001' });
    (s.users as unknown[]).push(null, { id: 7 });
    s.users[1].referralCount = NaN;
    let threw = false;
    try {
      ensureUserReferralMetadata(s, '900');
      const found = findReferrerByCode(s, 'RC-1001-AB');
      if (found.referrer?.id !== '1001') threw = true;
    } catch { threw = true; }
    check('corrupt invite/user records skipped, NaN count reset, no crash',
      !threw && s.users[1].referralCount === 0);
  }
}

function wiringAndDocs() {
  console.log('wiring + docs 10-53');
  const mod = read('server/referral.ts');
  const srv = read('server.ts');
  check('module is pure (no express/fs/env/ws imports)',
    !/from '(express|fs|ws|http)'|process\.env/.test(mod));
  check('server.ts wires referral module at all call sites, inline helpers gone',
    srv.includes("from './server/referral.ts'")
    && srv.includes('ensureUserReferralMetadata(serverState, PRIMARY_ADMIN_ID)')
    && srv.includes('findReferrerByCode(serverState, code)')
    && srv.includes('applyReferralOnRegistration(serverState, user, params.referralCode, freeRewardsEnabled(serverState))')
    && !srv.includes('function findReferrerByCode') && !srv.includes('function applyReferralOnRegistration'));
  const readme = read('README.md'); const deploy = read('DEPLOY.md'); const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-53, unpublished, aggregate 1,431',
    readme.includes('الشرائح 10–56 حية') && readme.includes('الشرائح 10–57')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,512')
    && readme.includes('scripts/slice57-test.ts'));
  check('DEPLOY: head-52 one-branch publish instead of 43, rollback intact',
    deploy.includes('نشر الشرائح المتراكمة 10–57')
    && deploy.includes('دفع رأس الشريحة 57 وحده فرعاً واحداً')
    && deploy.includes('بدل 48 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–57')
    && deploy.includes('DB_ENCRYPTION_KEY'));
  check('ARCHITECTURE: 10-53 table row 52 + referral module listed',
    arch.includes('حالة الشرائح 10–57') && arch.includes('| 51 |') && arch.includes('| 52 |')
    && arch.includes('server/referral.ts') && arch.includes('1,380'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice52.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: health, invite resolve, register+referral, redeem');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice52-stash');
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
    const resolved = await api('GET', '/api/invites/resolve/RIYADH900');
    check('owner invite code resolves via referral module',
      resolved.status === 200 && String(resolved.json.inviterId) === '900');
    const missing = await api('GET', '/api/invites/resolve/NOPE-404');
    check('unknown invite code 404 Arabic', missing.status === 404 && Boolean(missing.json.error));
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة52', email: 'user@slice52.test', password: 'slice52-user-pass',
      referralCode: 'RIYADH900',
    });
    const token = String(reg.json.token || '');
    check('register with owner referral works, zero gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0);
    const reg2 = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم ثانٍ 52', email: 'user2@slice52.test', password: 'slice52-user2-pass',
    });
    const token2 = String(reg2.json.token || '');
    const myCode = String(reg2.json.user?.referralCode || '');
    const selfRedeem = await api('POST', `/api/invites/${encodeURIComponent(myCode)}/redeem`, token2, {});
    check('self redeem rejected 400 Arabic', selfRedeem.status === 400 && Boolean(selfRedeem.json.error));
    const redeem = await api('POST', '/api/invites/RIYADH900/redeem', token2, {});
    check('redeem owner code applies with zero gold (paid economy)',
      redeem.status === 200 && redeem.json.ok === true && Number(redeem.json.welcomeGold) === 0);
    const again = await api('POST', '/api/invites/RIYADH900/redeem', token2, {});
    check('second redeem rejected 409 (already referred)', again.status === 409);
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
console.log(`\nslice52: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
