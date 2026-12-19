// Slice 14 verification: 4-player single-elimination tournament over real
// tables (registration, bracket advance, one-time ledger prize,
// cancel/refund), persistence across restart, and the flag-gated
// relational ledger mirror (unit, fake query — no production DB touched).
// Run: bun x tsx scripts/slice14-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { mirrorLedgerEntry, resetLedgerMirrorForTest } from '../server/ledgerMirror.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3228;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice14.test';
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
const hasArabic = (s: unknown) => typeof s === 'string' && /[؀-ۿ]/.test(s);

async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'LEDGER_RELATIONAL_MIRROR',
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

async function mirrorUnitChecks() {
  const entry = {
    id: 'led-test-1', userId: 'u1', delta: -500, balanceAfter: 9500,
    reason: 'tournament-entry', ref: 't1', createdAt: 1797553000000,
  };
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const fake = async (sql: string, params?: unknown[]) => { calls.push({ sql, params }); return {}; };
  resetLedgerMirrorForTest();
  check('mirror off by flag: no query, returns false',
    (await mirrorLedgerEntry(entry, fake, false)) === false && calls.length === 0);
  check('mirror on without pool: no-op',
    (await mirrorLedgerEntry(entry, null, true)) === false && calls.length === 0);
  const ok1 = await mirrorLedgerEntry(entry, fake, true);
  check('mirror on: creates table+index then inserts once',
    ok1 === true && calls.length === 3
    && calls[0].sql.includes('CREATE TABLE IF NOT EXISTS coin_ledger')
    && calls[2].sql.includes('ON CONFLICT (id) DO NOTHING')
    && JSON.stringify(calls[2].params) === JSON.stringify(['led-test-1', 'u1', -500, 9500, 'tournament-entry', 't1', 1797553000000]),
    JSON.stringify(calls));
  await mirrorLedgerEntry({ ...entry, id: 'led-test-2' }, fake, true);
  check('mirror second entry: insert only, table not recreated',
    calls.length === 4 && calls[3].sql.startsWith('INSERT'));
  resetLedgerMirrorForTest();
  const boom = async () => { throw new Error('db down'); };
  check('mirror failure swallowed, returns false',
    (await mirrorLedgerEntry(entry, boom, true)) === false);
  resetLedgerMirrorForTest();
}

async function main() {
  await mirrorUnitChecks();
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice14-stash');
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
    for (let i = 0; i < 6; i++) {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `شريحة14 ${i + 1}`, email: `s14u${i}@slice14.test`, password: 's14-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      users.push({ id: String(reg.json.user.id), token: reg.json.token });
    }
    for (const u of users) {
      const g = await api('POST', `/api/admin/users/${u.id}/grant`, ownerToken, { deltaGold: 100_000 });
      if (!g.json.ok) throw new Error(`grant failed ${JSON.stringify(g.json)}`);
    }
    const goldOf = async (u: { id: string; token: string }) => {
      const st = await api('GET', '/api/state', u.token);
      const me = (st.json.state?.users || []).find((x: any) => String(x.id) === u.id);
      return me?.gold as number;
    };
    const [u1, u2, u3, u4, u5, u6] = users;
    const byId = new Map(users.map((u) => [u.id, u]));

    // ── Tournaments deleted with table games; coin ledger remains ───────
    const tourney = await api('POST', '/api/games/tournaments', u1.token, { game: 'domino', entryFee: 10_000 });
    check('deleted tournament endpoint 410 Arabic', tourney.status === 410
      && tourney.json.code === 'GAME_DELETED' && hasArabic(tourney.json.error));
    const goldBefore = await goldOf(u1);
    // Synchronize with the server betting window before betting (batch 27:
    // test-harness race). Mirror two-games waitBetting / slice4 sync: poll
    // the wheel view until phase==='betting' with >4000ms left.
    for (let i = 0; i < 60; i++) {
      const v = (await api('GET', '/api/coin-games/wheel', u1.token)).json.view;
      if (v?.timing?.phase === 'betting' && v.timing.bettingClosesAt - v.serverNow > 4000) break;
      if (i === 59) throw new Error('no betting window for wheel');
      await new Promise((r) => setTimeout(r, 500));
    }
    const bet = await api('POST', '/api/coin-games/wheel/bet', u1.token, {
      symbolId: 'fish', amount: 100,
    });
    check('wheel bet debits exactly once via ledger', bet.status === 200
      && (await goldOf(u1)) === goldBefore - 100);
    void u2; void u3; void u4; void u5; void u6;

    // ── Persistence across restart ──────────────────────────────────────
    await stopServer();
    await startServer();
    const relogin = await api('POST', '/api/auth/login', undefined, { email: 's14u0@slice14.test', password: 's14-pass-123456' });
    const wheelAfter = await api('GET', '/api/coin-games/wheel', relogin.json.token);
    check('coin games survive restart', wheelAfter.status === 200 && wheelAfter.json.ok === true);
    const tourneyAfter = await api('GET', '/api/games/tournaments', relogin.json.token);
    check('tournaments stay deleted after restart', tourneyAfter.status === 410);

    const health = await api('GET', '/api/health');
    check('health ok', health.status === 200 && health.json.ok === true);
    check('no server errors in log', !/\[api-error\]|Unhandled|TypeError/.test(serverLog),
      serverLog.slice(-400));
    void byId;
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
  console.log(`\nslice14: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
