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

    // ── Tournament lifecycle ────────────────────────────────────────────
    const badGame = await api('POST', '/api/games/tournaments', u1.token, { game: 'baloot', entryFee: 0 });
    check('team game tournament rejected 400 Arabic',
      badGame.status === 400 && badGame.json.code === 'BAD_TOURNAMENT_GAME' && hasArabic(badGame.json.error));
    const created = await api('POST', '/api/games/tournaments', u1.token, { game: 'crush', entryFee: 10_000 });
    const tid = created.json.tournament?.id as string;
    check('tournament created, host registered, pool declared',
      created.status === 201 && created.json.tournament.status === 'registration'
      && created.json.tournament.entrants.length === 1 && created.json.tournament.prizePool === 10_000);
    const dup = await api('POST', '/api/games/tournaments', u1.token, { game: 'crush', entryFee: 0 });
    check('second active tournament for same player 409', dup.status === 409 && dup.json.code === 'ALREADY_IN_TOURNAMENT');
    await api('POST', `/api/games/tournaments/${tid}/join`, u2.token, {});
    await api('POST', `/api/games/tournaments/${tid}/join`, u3.token, {});
    const early = await api('POST', `/api/games/tournaments/${tid}/start`, u1.token, {});
    check('start with 3 entrants 409', early.status === 409 && early.json.code === 'NOT_ENOUGH_PLAYERS');
    await api('POST', `/api/games/tournaments/${tid}/join`, u4.token, {});
    const full = await api('POST', `/api/games/tournaments/${tid}/join`, u5.token, {});
    check('5th entrant rejected full 409', full.status === 409 && full.json.code === 'TOURNAMENT_FULL');
    const notHost = await api('POST', `/api/games/tournaments/${tid}/start`, u2.token, {});
    check('non-host start 403', notHost.status === 403 && notHost.json.code === 'HOST_ONLY');
    const before = new Map<string, number>();
    for (const u of [u1, u2, u3, u4]) before.set(u.id, await goldOf(u));
    const started = await api('POST', `/api/games/tournaments/${tid}/start`, u1.token, {});
    const semis = started.json.tournament?.matches || [];
    check('start: running, 2 semis (1v4, 2v3), pool 40k',
      started.json.tournament.status === 'running' && semis.length === 2
      && semis[0].players.join() === [u1.id, u4.id].join()
      && semis[1].players.join() === [u2.id, u3.id].join()
      && started.json.tournament.prizePool === 40_000,
      JSON.stringify(started.json.tournament));
    let chargedAll = true;
    for (const u of [u1, u2, u3, u4]) chargedAll = chargedAll && (await goldOf(u)) === before.get(u.id)! - 10_000;
    check('entry fees charged exactly once to all 4', chargedAll);
    const semiTables = await Promise.all(semis.map((m: any) => api('GET', `/api/games/tables/${m.tableId}`, u1.token)));
    check('semi tables are real playing tables, fee-free inside',
      semiTables.every((r) => r.json.table.status === 'playing' && r.json.table.entryFee === 0
        && r.json.table.tournamentId === tid));
    // Semi 1: u4 leaves -> u1 advances. Semi 2: u3 leaves -> u2 advances.
    await api('POST', `/api/games/tables/${semis[0].tableId}/leave`, u4.token, {});
    let list = (await api('GET', '/api/games/tournaments', u1.token)).json.tournaments;
    let t = list.find((x: any) => x.id === tid);
    check('semi1 winner advances, no final yet',
      t.matches[0].winnerUserId === u1.id && t.matches.length === 2);
    await api('POST', `/api/games/tables/${semis[1].tableId}/leave`, u3.token, {});
    list = (await api('GET', '/api/games/tournaments', u1.token)).json.tournaments;
    t = list.find((x: any) => x.id === tid);
    const final = t.matches.find((m: any) => m.round === 'final');
    check('final created between semi winners',
      Boolean(final) && final.players.join() === [u1.id, u2.id].join() && Boolean(final.tableId),
      JSON.stringify(t.matches));
    await api('POST', `/api/games/tables/${final.tableId}/leave`, u2.token, {});
    list = (await api('GET', '/api/games/tournaments', u1.token)).json.tournaments;
    t = list.find((x: any) => x.id === tid);
    check('champion crowned, prize settled once',
      t.status === 'finished' && t.championUserId === u1.id && t.prizeSettled === true);
    check('champion net +30k, others -10k',
      (await goldOf(u1)) === before.get(u1.id)! + 30_000
      && (await goldOf(u2)) === before.get(u2.id)! - 10_000
      && (await goldOf(u3)) === before.get(u3.id)! - 10_000
      && (await goldOf(u4)) === before.get(u4.id)! - 10_000);
    const cancelFinished = await api('POST', `/api/games/tournaments/${tid}/cancel`, u1.token, {});
    check('cancel finished 409, no double pay',
      cancelFinished.status === 409 && (await goldOf(u1)) === before.get(u1.id)! + 30_000);
    const ownerState = await api('GET', '/api/state', ownerToken);
    const ledger = ownerState.json.state?.coinLedger || [];
    check('ledger: tournament-entry x4 + tournament-prize x1',
      ledger.filter((e: any) => e.ref === tid && e.reason === 'tournament-entry').length === 4
      && ledger.filter((e: any) => e.ref === tid && e.reason === 'tournament-prize').length === 1
      && ledger.every((e: any) => typeof e.id === 'string' && e.id.length > 10));

    // ── Cancel running tournament: full refund once ─────────────────────
    const c2 = await api('POST', '/api/games/tournaments', u5.token, { game: 'crush', entryFee: 5_000 });
    const tid2 = c2.json.tournament.id as string;
    for (const u of [u6, u2, u3]) await api('POST', `/api/games/tournaments/${tid2}/join`, u.token, {});
    const before2 = new Map<string, number>();
    for (const u of [u5, u6, u2, u3]) before2.set(u.id, await goldOf(u));
    await api('POST', `/api/games/tournaments/${tid2}/start`, u5.token, {});
    const cancelled = await api('POST', `/api/games/tournaments/${tid2}/cancel`, u5.token, {});
    check('running tournament cancelled by host', cancelled.json.tournament.status === 'cancelled');
    let refundedAll = true;
    for (const u of [u5, u6, u2, u3]) refundedAll = refundedAll && (await goldOf(u)) === before2.get(u.id)!;
    check('all entrants refunded exactly', refundedAll);
    const cancelAgain = await api('POST', `/api/games/tournaments/${tid2}/cancel`, u5.token, {});
    check('repeat cancel 409, no double refund',
      cancelAgain.status === 409 && (await goldOf(u5)) === before2.get(u5.id)!);
    const t2 = (await api('GET', '/api/games/tournaments', u5.token)).json.tournaments
      .find((x: any) => x.id === tid2);
    const matchTables = await Promise.all(t2.matches.map((m: any) => api('GET', `/api/games/tables/${m.tableId}`, u5.token)));
    check('cancelled match tables finished, bracket did not advance',
      matchTables.every((r) => r.json.table.status === 'finished') && t2.matches.length === 2);

    // ── Registration cancel: no charge at all ───────────────────────────
    const goldU1 = await goldOf(u1);
    const c3 = await api('POST', '/api/games/tournaments', u1.token, { game: 'domino', entryFee: 7_000 });
    await api('POST', `/api/games/tournaments/${c3.json.tournament.id}/cancel`, u1.token, {});
    check('registration cancel charges nothing', (await goldOf(u1)) === goldU1);

    // ── Persistence across restart ──────────────────────────────────────
    // No sleep: SIGTERM must flush the write-batch itself (slice 14).
    await stopServer();
    await startServer();
    const relogin = await api('POST', '/api/auth/login', undefined, { email: 's14u0@slice14.test', password: 's14-pass-123456' });
    const afterRestart = (await api('GET', '/api/games/tournaments', relogin.json.token)).json.tournaments || [];
    const restored = afterRestart.find((x: any) => x.id === tid);
    check('tournament + champion survive restart',
      Boolean(restored) && restored.status === 'finished' && restored.championUserId === u1.id
      && restored.matches.length === 3,
      JSON.stringify(afterRestart).slice(0, 300));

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
