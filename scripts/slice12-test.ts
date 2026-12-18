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
const hasArabic = (s: unknown) => typeof s === 'string' && /[\u0600-\u06FF]/.test(s);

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
    const [famOwner, applicant, rejected, stranger, poor] = users;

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

    // ── Table entry fees + prize settlement ─────────────────────────────
    for (const u of [famOwner, applicant]) {
      const g = await api('POST', `/api/admin/users/${u.id}/grant`, ownerToken, { deltaGold: 100_000 });
      if (!g.json.ok) throw new Error(`grant failed ${JSON.stringify(g.json)}`);
    }
    const goldOf = async (u: { id: string; token: string }) => {
      const st = await api('GET', '/api/state', u.token);
      const me = (st.json.state?.users || []).find((x: any) => String(x.id) === u.id);
      return me?.gold as number;
    };
    const badFee = await api('POST', '/api/games/tables', famOwner.token, { game: 'crush', entryFee: 99_000_000 });
    check('oversized entry fee rejected 400', badFee.status === 400 && badFee.json.code === 'BAD_ENTRY_FEE');
    const created2 = await api('POST', '/api/games/tables', famOwner.token, { game: 'crush', entryFee: 10_000 });
    const tableId = created2.json.table?.id as string;
    check('fee table created with declared fee/pool',
      created2.status === 201 && created2.json.table.entryFee === 10_000
      && created2.json.table.prizePool === 10_000, JSON.stringify(created2.json).slice(0, 200));
    await api('POST', `/api/games/tables/${tableId}/join`, applicant.token, {});
    const before1 = await goldOf(famOwner);
    const before2 = await goldOf(applicant);
    const started = await api('POST', `/api/games/tables/${tableId}/start`, famOwner.token, {});
    check('start charges both players, pool doubles',
      started.json.table.status === 'playing' && started.json.table.prizePool === 20_000);
    check('entry fees debited exactly once',
      (await goldOf(famOwner)) === before1 - 10_000
      && (await goldOf(applicant)) === before2 - 10_000);
    // Applicant leaves mid-game (2-player) -> host wins pool
    const left = await api('POST', `/api/games/tables/${tableId}/leave`, applicant.token, {});
    check('forfeit settles prize to winner',
      left.json.table.status === 'finished' && left.json.table.winnerUserId === famOwner.id
      && left.json.table.prizeSettled === true);
    check('winner received full pool, loser kept debit',
      (await goldOf(famOwner)) === before1 + 10_000
      && (await goldOf(applicant)) === before2 - 10_000);
    const leftAgain = await api('POST', `/api/games/tables/${tableId}/leave`, applicant.token, {});
    check('repeat leave does not double-pay', (await goldOf(famOwner)) === before1 + 10_000,
      JSON.stringify(leftAgain.json).slice(0, 120));
    const ownerState = await api('GET', '/api/state', ownerToken);
    const ledger = ownerState.json.state?.coinLedger || [];
    check('ledger has table-entry x2 + table-prize x1 for this table',
      ledger.filter((e: any) => e.ref === tableId && e.reason === 'table-entry').length === 2
      && ledger.filter((e: any) => e.ref === tableId && e.reason === 'table-prize').length === 1,
      JSON.stringify(ledger.filter((e: any) => e.ref === tableId)));

    // Insufficient balance: start fails 402, nobody charged
    const poorTable = await api('POST', '/api/games/tables', poor.token, { game: 'crush', entryFee: 10_000 });
    const poorTableId = poorTable.json.table?.id as string;
    await api('POST', `/api/games/tables/${poorTableId}/join`, stranger.token, {});
    const poorStart = await api('POST', `/api/games/tables/${poorTableId}/start`, poor.token, {});
    check('insufficient balance start 402 Arabic, table stays waiting',
      poorStart.status === 402 && poorStart.json.code === 'ENTRY_FEE_FAILED' && hasArabic(poorStart.json.error));
    const poorView = await api('GET', `/api/games/tables/${poorTableId}`, poor.token);
    check('failed start leaves table waiting + unsettled',
      poorView.json.table.status === 'waiting' && poorView.json.table.prizeSettled === false);
    // Matchmaking never drops a player into a fee table
    const mm = await api('POST', '/api/games/matchmaking', rejected.token, { game: 'crush' });
    check('matchmaking avoids fee tables', mm.json.table?.entryFee === 0 && mm.json.table?.id !== poorTableId);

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
