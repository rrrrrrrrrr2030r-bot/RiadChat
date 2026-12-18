// Slice 15 verification: session module extracted from server.ts
// (identical token/cookie behaviour, unit + live cookie login/logout),
// read-only ledger-mirror reconciliation (unit, simulated mirror), and
// 8-player tournaments with the declared draw-replay cap over real
// tables. Run: bun x tsx scripts/slice15-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createSession } from '../server/session.ts';
import { compareLedgerEntries, reconcileLedgerMirror } from '../server/ledgerMirror.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3229;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice15.test';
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
  return { status: r.status, json, headers: r.headers };
}

function sessionUnitChecks() {
  let secret = 'unit-secret-1';
  const versions = new Map<string, number>([['u1', 1]]);
  const s = createSession({
    getSecret: () => secret,
    cookieName: 'riad_chat_session',
    getTokenVersion: (uid) => versions.get(uid) ?? 1,
  });
  const token = s.signToken('u1', 'user' as never);
  const verified = s.verifyToken(token);
  check('session: sign/verify roundtrip', verified?.uid === 'u1' && verified.exp > Date.now());
  const [payload, sig] = token.split('.');
  check('session: tampered signature rejected',
    s.verifyToken(`${payload}.${sig.slice(0, -2)}xx`) === null);
  check('session: malformed token rejected', s.verifyToken('nope') === null && s.verifyToken('') === null);
  versions.set('u1', 2);
  check('session: token-version bump revokes old token', s.verifyToken(token) === null);
  versions.set('u1', 1);
  secret = 'unit-secret-2';
  check('session: secret rotation invalidates old token', s.verifyToken(token) === null);
  secret = 'unit-secret-1';
  const expiredPayload = Buffer.from(JSON.stringify(
    { uid: 'u1', role: 'user', tv: 1, exp: Date.now() - 1000 })).toString('base64url');
  const expiredSig = crypto.createHmac('sha256', secret).update(expiredPayload).digest('base64url');
  check('session: expired token rejected', s.verifyToken(`${expiredPayload}.${expiredSig}`) === null);
  check('session: cookie parsing with encoding + junk',
    JSON.stringify(s.parseCookies('a=1; riad_chat_session=x%20y; junk; b=')) ===
    JSON.stringify({ a: '1', riad_chat_session: 'x y', b: '' }));
  const bearerReq = { headers: { authorization: `Bearer ${token}` } } as never;
  const cookieReq = { headers: { cookie: `riad_chat_session=${encodeURIComponent(token)}` } } as never;
  check('session: extract bearer wins, cookie fallback',
    s.extractSessionToken(bearerReq).token === token
    && s.extractSessionToken(bearerReq).fromCookie === false
    && s.extractSessionToken(cookieReq).token === token
    && s.extractSessionToken(cookieReq).fromCookie === true);
  check('session: resolve viewer, banned -> null',
    s.resolveOptionalViewerId(cookieReq, () => false) === 'u1'
    && s.resolveOptionalViewerId(cookieReq, () => true) === null);
  let setCookie = '';
  // Slice 25: session cookie appends (never clobbers another cookie).
  const res = { append: (_k: string, v: string) => { setCookie = v; } } as never;
  s.setSessionCookie({ headers: {}, secure: false } as never, res, token);
  check('session: dev cookie HttpOnly SameSite=Lax 30d',
    setCookie.startsWith('riad_chat_session=') && setCookie.includes('HttpOnly')
    && setCookie.includes('SameSite=Lax') && setCookie.includes('Max-Age=2592000'));
  s.setSessionCookie({ headers: { 'x-forwarded-proto': 'https' }, secure: false } as never, res, token);
  check('session: https cookie SameSite=None Secure Partitioned',
    setCookie.includes('SameSite=None') && setCookie.includes('Secure') && setCookie.includes('Partitioned'));
  s.clearSessionCookie({ headers: {}, secure: false } as never, res);
  check('session: clear cookie Max-Age=0', setCookie.includes('Max-Age=0'));
}

async function reconcileUnitChecks() {
  const entries = [
    { id: 'led-a', userId: 'u1', delta: -1000, balanceAfter: 9000, reason: 'x', createdAt: 1 },
    { id: 'led-b', userId: 'u2', delta: 1000, balanceAfter: 1000, reason: 'y', createdAt: 2 },
  ];
  const off = await reconcileLedgerMirror(entries, async () => { throw new Error('must not query'); }, false);
  check('reconcile: flag off -> disabled report, no query',
    off.enabled === false && off.ok === true && off.stateEntries === 2);
  const noPool = await reconcileLedgerMirror(entries, null, true);
  check('reconcile: no pool -> disabled report', noPool.enabled === false);
  const sqlSeen: string[] = [];
  const fakeMirror = async (sql: string) => {
    sqlSeen.push(sql);
    if (sql.includes('to_regclass')) return { rows: [{ exists: true }] };
    if (sql.includes('COUNT(*)')) return { rows: [{ rows: 5, delta_sum: 777 }] };
    if (sql.includes('ANY')) return { rows: [{ id: 'led-a', delta: -1000 }, { id: 'led-b', delta: 1000 }] };
    throw new Error(`unexpected sql ${sql}`);
  };
  const good = await reconcileLedgerMirror(entries, fakeMirror, true);
  check('reconcile: matched window ok, extra mirror rows informational',
    good.ok === true && good.matched === 2 && good.mirrorRows === 5
    && good.extraMirrorRows === 3 && good.missingInMirror.length === 0,
    JSON.stringify(good));
  check('reconcile: SELECT-only queries', sqlSeen.every((q) => q.trimStart().startsWith('SELECT')));
  const gap = compareLedgerEntries(entries,
    [{ id: 'led-a', delta: -999 }], { rows: 1, deltaSum: -999 });
  check('reconcile: missing + delta mismatch flagged not ok',
    gap.ok === false && gap.missingInMirror.join() === 'led-b'
    && gap.deltaMismatches.length === 1 && gap.deltaMismatches[0].mirrorDelta === -999);
  const noTable = await reconcileLedgerMirror(entries,
    async () => ({ rows: [{ exists: false }] }), true);
  check('reconcile: missing table = empty mirror, gaps reported',
    noTable.ok === false && noTable.missingInMirror.length === 2 && noTable.mirrorRows === 0);
  const boom = await reconcileLedgerMirror(entries,
    async () => { throw new Error('db down'); }, true);
  check('reconcile: query failure -> ok:false Arabic error, no throw',
    boom.ok === false && hasArabic(boom.error));
}

async function main() {
  sessionUnitChecks();
  await reconcileUnitChecks();
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice15-stash');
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
    const setCookie = ownerLogin.headers.get('set-cookie') || '';
    check('live login sets session cookie HttpOnly',
      setCookie.includes('riad_chat_session=') && setCookie.includes('HttpOnly'), setCookie);
    const cookieOnly = await fetch(`${BASE}/api/state`, {
      headers: { Cookie: setCookie.split(';')[0], 'X-Requested-With': 'XMLHttpRequest' },
    });
    check('cookie-only session authenticates /api/state', cookieOnly.status === 200);

    const users: Array<{ id: string; token: string }> = [];
    for (let i = 0; i < 9; i++) {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `شريحة15 ${i + 1}`, email: `s15u${i}@slice15.test`, password: 's15-pass-123456',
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

    // ── Reconciliation endpoint: owner-only, disabled by default ───────
    const recOwner = await api('GET', '/api/admin/ledger-reconciliation', ownerToken);
    check('reconciliation endpoint owner: disabled report (flag off)',
      recOwner.status === 200 && recOwner.json.reconciliation.enabled === false
      && recOwner.json.reconciliation.stateEntries > 0,
      JSON.stringify(recOwner.json).slice(0, 200));
    const recUser = await api('GET', '/api/admin/ledger-reconciliation', users[0].token);
    check('reconciliation endpoint non-owner 403', recUser.status === 403);
    const recAnon = await api('GET', '/api/admin/ledger-reconciliation');
    check('reconciliation endpoint anonymous 401', recAnon.status === 401);

    // ── 8-player tournament ─────────────────────────────────────────────
    const badSize = await api('POST', '/api/games/tournaments', users[0].token,
      { game: 'crush', entryFee: 0, size: 6 });
    check('tournament size 6 rejected 400 Arabic',
      badSize.status === 400 && badSize.json.code === 'BAD_TOURNAMENT_SIZE' && hasArabic(badSize.json.error));
    const created = await api('POST', '/api/games/tournaments', users[0].token,
      { game: 'crush', entryFee: 10_000, size: 8 });
    const tid = created.json.tournament?.id as string;
    check('8-player tournament created, size + draw cap declared',
      created.status === 201 && created.json.tournament.size === 8
      && created.json.tournament.drawReplayCap === 3);
    for (let i = 1; i < 7; i++) {
      await api('POST', `/api/games/tournaments/${tid}/join`, users[i].token, {});
    }
    const early = await api('POST', `/api/games/tournaments/${tid}/start`, users[0].token, {});
    check('start with 7/8 entrants 409', early.status === 409 && early.json.code === 'NOT_ENOUGH_PLAYERS');
    await api('POST', `/api/games/tournaments/${tid}/join`, users[7].token, {});
    const full = await api('POST', `/api/games/tournaments/${tid}/join`, users[8].token, {});
    check('9th entrant rejected full 409', full.status === 409 && full.json.code === 'TOURNAMENT_FULL');
    const before = new Map<string, number>();
    for (const u of users.slice(0, 8)) before.set(u.id, await goldOf(u));
    const started = await api('POST', `/api/games/tournaments/${tid}/start`, users[0].token, {});
    const quarters = started.json.tournament?.matches || [];
    const seedExpect = [[0, 7], [3, 4], [1, 6], [2, 5]]
      .map(([x, y]) => [users[x].id, users[y].id].join());
    check('start: 4 quarter-finals standard seeding, pool 80k',
      started.json.tournament.status === 'running' && quarters.length === 4
      && quarters.every((m: any) => m.round === 'quarter')
      && quarters.map((m: any) => m.players.join()).join('|') === seedExpect.join('|')
      && started.json.tournament.prizePool === 80_000,
      JSON.stringify(quarters));
    let chargedAll = true;
    for (const u of users.slice(0, 8)) {
      chargedAll = chargedAll && (await goldOf(u)) === before.get(u.id)! - 10_000;
    }
    check('entry fees charged exactly once to all 8', chargedAll);

    const getT = async () => (await api('GET', '/api/games/tournaments', users[0].token))
      .json.tournaments.find((x: any) => x.id === tid);
    // Quarters: second player leaves each time -> first advances.
    for (const m of quarters) {
      const loser = users.find((u) => u.id === m.players[1])!;
      await api('POST', `/api/games/tables/${m.tableId}/leave`, loser.token, {});
    }
    let t = await getT();
    const semis = t.matches.filter((m: any) => m.round === 'semi');
    check('semis created from quarter winners',
      semis.length === 2
      && semis[0].players.join() === [users[0].id, users[3].id].join()
      && semis[1].players.join() === [users[1].id, users[2].id].join(),
      JSON.stringify(t.matches));
    for (const m of semis) {
      const loser = users.find((u) => u.id === m.players[1])!;
      await api('POST', `/api/games/tables/${m.tableId}/leave`, loser.token, {});
    }
    t = await getT();
    const final = t.matches.find((m: any) => m.round === 'final');
    check('final created between semi winners',
      Boolean(final) && final.players.join() === [users[0].id, users[1].id].join());
    await api('POST', `/api/games/tables/${final.tableId}/leave`, users[1].token, {});
    t = await getT();
    check('8-player champion crowned, prize settled once',
      t.status === 'finished' && t.championUserId === users[0].id && t.prizeSettled === true
      && t.matches.length === 7);
    check('champion net +70k, other 7 net -10k',
      (await goldOf(users[0])) === before.get(users[0].id)! + 70_000
      && (await goldOf(users[5])) === before.get(users[5].id)! - 10_000);
    const ownerState = await api('GET', '/api/state', ownerToken);
    const ledger = ownerState.json.state?.coinLedger || [];
    check('ledger: tournament-entry x8 + tournament-prize x1',
      ledger.filter((e: any) => e.ref === tid && e.reason === 'tournament-entry').length === 8
      && ledger.filter((e: any) => e.ref === tid && e.reason === 'tournament-prize').length === 1);

    // ── Default size stays 4 (slice 14 compatibility) ───────────────────
    const c4 = await api('POST', '/api/games/tournaments', users[8].token, { game: 'crush', entryFee: 0 });
    check('default tournament size still 4',
      c4.status === 201 && c4.json.tournament.size === 4);
    await api('POST', `/api/games/tournaments/${c4.json.tournament.id}/cancel`, users[8].token, {});

    // ── Logout revokes the session token (extracted module, live) ───────
    const relogin = await api('POST', '/api/auth/login', undefined,
      { email: 's15u8@slice15.test', password: 's15-pass-123456' });
    const liveToken = relogin.json.token as string;
    const beforeLogout = await api('GET', '/api/state', liveToken);
    await api('POST', '/api/auth/logout', liveToken, {});
    const afterLogout = await api('GET', '/api/state', liveToken);
    check('logout revokes token (200 before, 401 after)',
      beforeLogout.status === 200 && afterLogout.status === 401,
      `${beforeLogout.status}/${afterLogout.status}`);

    // ── Persistence across restart ──────────────────────────────────────
    await stopServer();
    await startServer();
    const relogin2 = await api('POST', '/api/auth/login', undefined,
      { email: 's15u0@slice15.test', password: 's15-pass-123456' });
    const restored = (await api('GET', '/api/games/tournaments', relogin2.json.token))
      .json.tournaments.find((x: any) => x.id === tid);
    check('8-player tournament + champion survive restart',
      Boolean(restored) && restored.status === 'finished'
      && restored.championUserId === users[0].id && restored.size === 8
      && restored.matches.length === 7,
      JSON.stringify(restored).slice(0, 300));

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
  console.log(`\nslice15: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
