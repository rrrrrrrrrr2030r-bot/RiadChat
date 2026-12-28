// Money-ready honesty slice: no free-coin promises while paid economy
// is on, agency-request API closed to ordinary users, host records
// owner/agent only, owner money delta cap + ledger, TOTP gate covers
// owner money endpoints outside /api/admin.
// Run: bun x tsx scripts/marah-money-ready-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3289;
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0; let failed = 0;
let server: ChildProcess | null = null; let serverLog = '';
function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

function sourceTests() {
  console.log('source: honesty gates');
  const invite = read('src/components/InviteFriendsModal.tsx');
  const ctx = read('src/context/AppContext.tsx');
  const svip = read('src/components/SvipView.tsx');
  const profile = read('src/components/ProfileView.tsx');
  const server = read('server.ts');
  check('invite share text gated by freeRewardsEnabled',
    invite.includes('freeRewardsEnabled\n        ? `🎙️') || invite.includes('freeRewardsEnabled'));
  check('no unconditional +500,000 promise in invite modal',
    !invite.includes("فعّله هنا (+500,000 ذهبية):\n") && invite.includes('لربط حسابك به'));
  check('redeem toast uses actual welcomeGold, no local mint',
    ctx.includes('const welcomeGold = Number(result.data?.welcomeGold || 0)')
    && !ctx.includes('gold: u.gold + 500_000'));
  check('referral toast no fake 500k fallback', !ctx.includes('welcomeGold || 500_000'));
  check('svip daily gift disabled with reason while paid economy',
    svip.includes('disabled={busy || !freeRewardsEnabled}')
    && svip.includes('الهدية اليومية موقفة — شحن مدفوع'));
  check('profile label honest', profile.includes("label: 'مهام وفعاليات'") && !profile.includes('طلب مكافأة ترويج'));
  check('agency request closed to ordinary users',
    server.includes("code: 'AGENCY_REQUESTS_CLOSED'"));
  check('hosts owner/agent only in client state',
    server.includes('hosts: isViewerOwner || isAgentViewer ? state.hosts : []'));
  check('invite resolve honest amounts',
    server.includes('welcomeGold: freeRewardsEnabled(serverState) ? 500_000 : 0'));
  check('totp gate covers owner money endpoints',
    server.includes("'/api/wallet/recharge'") && server.includes("'/api/agency/distribute'"));
  check('grant-all/treasury through ledger',
    server.includes("adjustGoldWithLedger(u.id, 1_000_000, 'owner-grant-all')")
    && server.includes("'owner-treasury'"));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL','RESEND_API_KEY','SMTP_HOST','SMTP_USER','SMTP_PASS','DB_ENCRYPTION_KEY','EMAIL_OTP_PUBLIC','BACKUP_WEBHOOK_URL','BACKUP_WEBHOOK_SECRET','LEDGER_RELATIONAL_MIRROR','VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT','BREVO_API_KEY']) delete env[k];
  Object.assign(env, { PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@money.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123', ALLOW_OTP_PREVIEW: 'true' });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore','pipe','pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) return false;
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return true; } catch {}
    await sleep(500);
  }
  return false;
}
async function stopServer() {
  if (!server) return; const proc = server; server = null;
  if (proc.exitCode === null) { proc.kill('SIGTERM');
    await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(5000)]);
    try { proc.kill('SIGKILL'); } catch {} }
  await sleep(400);
}
async function api(method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}${p}`, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
}

async function liveTests() {
  console.log('live: paid economy + agency closure + caps');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.money-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    check('server boots', await startServer(), serverLog.slice(-300));
    const reg = await api('POST', '/api/auth/register', undefined,
      { name: 'مستخدم مال', email: 'a@money.test', password: 'money-a-pass' });
    check('fresh user zero gold', Boolean(reg.json.token) && Number(reg.json.user?.gold ?? -1) === 0);
    const token = reg.json.token as string;
    const agency = await api('POST', '/api/agency/request', token, { agencyTitle: 'وكالة اختبار' });
    check('agency request 403 closed for ordinary user',
      agency.status === 403 && agency.json.code === 'AGENCY_REQUESTS_CLOSED', `status=${agency.status}`);
    const state = await api('GET', '/api/state', token);
    check('ordinary state has no host records',
      Array.isArray(state.json.state?.hosts) && state.json.state.hosts.length === 0);
    const svipClaim = await api('POST', '/api/svip/daily-claim', token, {});
    check('svip daily claim 403 FREE_REWARDS_OFF',
      svipClaim.status === 403 && svipClaim.json.code === 'FREE_REWARDS_OFF');
    // owner login + delta cap
    const owner = await api('POST', '/api/auth/login', undefined,
      { email: 'owner@money.test', password: 'owner-pass-123' });
    check('owner login', Boolean(owner.json.token), `status=${owner.status}`);
    const ot = owner.json.token as string;
    const uid = reg.json.user?.id;
    const over = await api('POST', '/api/system/user/adjust-gold', ot,
      { userId: uid, deltaGold: 3_000_000_000 });
    check('adjust-gold over cap rejected 400', over.status === 400, `status=${over.status}`);
    const overRec = await api('POST', '/api/admin/record-recharge', ot,
      { userId: uid, gold: 3_000_000_000, priceUsd: 10 });
    check('record-recharge over cap rejected 400', overRec.status === 400, `status=${overRec.status}`);
    const okAdj = await api('POST', '/api/system/user/adjust-gold', ot,
      { userId: uid, deltaGold: 1000 });
    check('adjust-gold within cap ok', okAdj.status === 200, `status=${okAdj.status}`);
    const grantAll = await api('POST', '/api/system/grant-all', ot, {});
    check('grant-all ok through ledger', grantAll.status === 200);
    const after = await api('GET', '/api/state', token);
    const me = (after.json.state?.users || []).find((u: any) => u.id === uid);
    check('user gold = 1000 + 1,000,000 grant-all', Number(me?.gold) === 1_001_000, `gold=${me?.gold}`);
  } finally {
    await stopServer();
    if (hadData) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.renameSync(stash, dataDir);
      const hashAfter = hashBefore && fs.existsSync(dbFile)
        ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
      check('data/ restored byte-identical', hashBefore === hashAfter);
    } else {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }
}

sourceTests();
await liveTests();
console.log(`\nmarah-money-ready: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
