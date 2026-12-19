// Slice 12 verification: family join requests + emblem/settings, table
// entry fees with ledger prize settlement/refund, silent-error logging.
// Run: bun x tsx scripts/slice12-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3226;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice12.test';
const OWNER_PASS = 'owner-pass-123';
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;
let serverLog = '';

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: OWNER_EMAIL,
    PRIMARY_ADMIN_PASSWORD: OWNER_PASS,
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

async function api(method: string, p: string, token?: string, body?: unknown) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await r.json().catch(() => ({}))) as Record<string, any>;
  return { status: r.status, json };
}


async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice12-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = ownerLogin.json.token as string;
    check('owner login', Boolean(ownerToken));
    const users: Array<{ id: string; token: string }> = [];
    for (let i = 0; i < 5; i++) {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `شريحة12 ${i + 1}`, email: `s12u${i}@slice12.test`, password: 's12-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      users.push({ id: String(reg.json.user.id), token: reg.json.token });
    }
    const [famOwner, applicant, rejected, stranger] = users;

    // ── Family with approval + emblem ───────────────────────────────────
    const created = await api('POST', '/api/families', famOwner.token,
      { name: 'عائلة الشريحة 12', description: 'اختبار', icon: '🦅', color: 'amber', requiresApproval: true });
    const famId = created.json.family?.id as string;
    check('family created with emblem/colour/approval',
      created.status === 200 && created.json.family.icon === '🦅'
      && created.json.family.color === 'amber' && created.json.family.requiresApproval === true,
      JSON.stringify(created.json).slice(0, 200));
    const badIcon = await api('PATCH', `/api/families/${famId}/settings`, famOwner.token, { icon: '💣' });
    check('unsafe family icon rejected 400', badIcon.status === 400 && badIcon.json.code === 'BAD_FAMILY_ICON');
    const strangerSettings = await api('PATCH', `/api/families/${famId}/settings`, stranger.token, { icon: '⭐' });
    check('non-manager settings 403', strangerSettings.status === 403 && strangerSettings.json.code === 'FAMILY_MANAGERS_ONLY');

    const join1 = await api('POST', `/api/families/${famId}/join`, applicant.token, {});
    check('join becomes pending request, not membership',
      join1.json.pending === true && join1.json.family.myRequestPending === true
      && !join1.json.family.memberIds.includes(applicant.id));
    const joinDup = await api('POST', `/api/families/${famId}/join`, applicant.token, {});
    check('duplicate join request idempotent', joinDup.json.pending === true);
    await api('POST', `/api/families/${famId}/join`, rejected.token, {});
    const ownerDetail = await api('GET', `/api/families/${famId}`, famOwner.token);
    check('manager sees exactly 2 pending requests',
      (ownerDetail.json.family.joinRequests || []).length === 2,
      JSON.stringify(ownerDetail.json.family.joinRequests));
    const strangerDetail = await api('GET', `/api/families/${famId}`, stranger.token);
    check('stranger detail hides join requests', strangerDetail.json.family.joinRequests === undefined);
    const strangerState = await api('GET', '/api/state', stranger.token);
    const stFam = (strangerState.json.state?.families || []).find((f: any) => f.id === famId);
    check('state sync hides others requests + family chat from stranger',
      stFam && (stFam.joinRequests || []).length === 0 && (stFam.messages || []).length === 0);
    const strangerApprove = await api('POST', `/api/families/${famId}/requests/${applicant.id}/approve`, stranger.token, {});
    check('stranger cannot approve 403', strangerApprove.status === 403);
    const approved = await api('POST', `/api/families/${famId}/requests/${applicant.id}/approve`, famOwner.token, {});
    check('approve adds member + clears request',
      approved.json.approved === true && approved.json.family.memberIds.includes(applicant.id)
      && !(approved.json.family.joinRequests || []).some((r: any) => r.userId === applicant.id));
    const approvedAgain = await api('POST', `/api/families/${famId}/requests/${applicant.id}/approve`, famOwner.token, {});
    check('re-approve existing member idempotent', approvedAgain.status === 200);
    const rejectRes = await api('POST', `/api/families/${famId}/requests/${rejected.id}/reject`, famOwner.token, {});
    check('reject clears request without membership',
      rejectRes.json.approved === false && !rejectRes.json.family.memberIds.includes(rejected.id)
      && (rejectRes.json.family.joinRequests || []).length === 0);
    // Cancel own request
    await api('POST', `/api/families/${famId}/join`, rejected.token, {});
    const cancelled = await api('DELETE', `/api/families/${famId}/requests/me`, rejected.token);
    check('applicant can cancel own request', cancelled.json.family.myRequestPending === false);
    // Open the family: direct join works again (backward compatible)
    await api('PATCH', `/api/families/${famId}/settings`, famOwner.token, { requiresApproval: false });
    const direct = await api('POST', `/api/families/${famId}/join`, rejected.token, {});
    check('open family direct join still works', direct.json.family.memberIds.includes(rejected.id));

    // ── Deleted table games: endpoints 410, coin games remain ───────────
    for (const u of [famOwner, applicant]) {
      const g = await api('POST', `/api/admin/users/${u.id}/grant`, ownerToken, { deltaGold: 100_000 });
      if (!g.json.ok) throw new Error(`grant failed ${JSON.stringify(g.json)}`);
    }
    const feeTable = await api('POST', '/api/games/tables', famOwner.token, { game: 'domino', entryFee: 5_000 });
    check('deleted fee-table endpoint 410', feeTable.status === 410
      && feeTable.json.code === 'GAME_DELETED');
    const mm = await api('POST', '/api/games/matchmaking', rejected.token, { game: 'crush' });
    check('deleted matchmaking endpoint 410', mm.status === 410);
    // Synchronize with the server betting window before betting (batch 27:
    // test-harness race). Mirror two-games waitBetting / slice4 sync: poll
    // the fruit view until phase==='betting' with >4000ms left.
    for (let i = 0; i < 60; i++) {
      const v = (await api('GET', '/api/coin-games/fruit', famOwner.token)).json.view;
      if (v?.timing?.phase === 'betting' && v.timing.bettingClosesAt - v.serverNow > 4000) break;
      if (i === 59) throw new Error('no betting window for fruit');
      await new Promise((r) => setTimeout(r, 500));
    }
    const coinBet = await api('POST', '/api/coin-games/fruit/bet', famOwner.token, {
      symbolId: 'orange', amount: 10_000,
    });
    check('fruit bet still works after table deletion', coinBet.status === 200
      && coinBet.json.ok === true, JSON.stringify(coinBet.json).slice(0, 200));

    // ── Robustness ──────────────────────────────────────────────────────
    const health = await api('GET', '/api/health');
    check('health ok', health.status === 200 && health.json.ok === true);
    check('no server errors in log', !/\[api-error\]|Unhandled|TypeError/.test(serverLog),
      serverLog.slice(-400));
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData && fs.existsSync(stash)) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }
  console.log(`\nslice12: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
