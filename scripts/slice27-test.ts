// Slice 27 verification: owner-only operational metrics + remaining
// pure SVIP decisions extracted from server.ts routes.
// (1) Metrics aggregate only: status class/method/coarse route class
// (ids and queries never survive classification), latency histogram
// + p95 upper bound, 60-minute ring windows, WS counters, room
// summary that ignores the legacy listeners base number.
// (2) SVIP daily-claim decision and settings patch keep the exact
// statuses/Arabic messages/mutation order of the inline routes.
// (3) Live server: owner reads metrics after real traffic + a real
// WebSocket connection, non-owner 403, anonymous 401, SVIP settings
// gate still 403 live, no user data in the metrics payload.
// data/ restored byte-identical. Run: bun x tsx scripts/slice27-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import {
  classifyRoute,
  createOperationalMetrics,
  summarizeRooms,
} from '../server/metrics.ts';
import {
  applySvipSettingsPatch,
  svipDailyClaimDecision,
  SVIP_LEVELS,
} from '../server/svip.ts';
import type { UserAccount } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3247;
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

// ---------- 1) metrics unit ----------
function metricsUnitTests() {
  console.log('metrics aggregation (no user data)');
  check('classify: coarse classes, ids/query dropped',
    classifyRoute('/api/health') === 'health'
    && classifyRoute('/api/rooms/room-900/messages?page=2') === 'rooms'
    && classifyRoute('/api/admin/users/1001/grant') === 'admin'
    && classifyRoute('/api/ops/metrics') === 'ops'
    && classifyRoute('/api/unknown-thing/x') === 'api-other'
    && classifyRoute('/assets/index-abc.js') === 'static'
    && classifyRoute('/') === 'static');

  let clock = Date.UTC(2026, 11, 18, 12, 0, 0);
  const m = createOperationalMetrics({ now: () => clock });
  m.recordHttp({ method: 'GET', pathname: '/api/rooms', status: 200, durationMs: 5 });
  m.recordHttp({ method: 'POST', pathname: '/api/rooms/room-1/gift-send', status: 403, durationMs: 15 });
  m.recordHttp({ method: 'GET', pathname: '/api/health', status: 200, durationMs: 2 });
  m.recordHttp({ method: 'DELETE', pathname: '/api/ops/backups/x', status: 500, durationMs: 3000 });
  m.recordWsConnect(1);
  m.recordWsConnect(3);
  m.recordWsDisconnect();
  m.recordWsFrameIn(100);
  m.recordWsFrameOut(250);
  const snap = m.snapshot({ wsClients: 2, rooms: summarizeRooms([], []) });
  check('http totals/status/methods',
    snap.http.requests === 4 && snap.http.errors === 2 && snap.http.serverErrors === 1
    && snap.http.errorRatePercent === 50
    && snap.http.statusClasses['2xx'] === 2 && snap.http.statusClasses['4xx'] === 1
    && snap.http.statusClasses['5xx'] === 1
    && snap.http.methods.GET === 2 && snap.http.methods.POST === 1 && snap.http.methods.DELETE === 1);
  check('latency avg/max/histogram/p95 overflow honest',
    snap.http.maxLatencyMs === 3000
    && Math.abs(snap.http.avgLatencyMs - (5 + 15 + 2 + 3000) / 4) < 0.11
    && snap.http.latencyHistogram.reduce((sum, b) => sum + b.count, 0) === 4
    && snap.http.latencyHistogram[snap.http.latencyHistogram.length - 1].count === 1
    && snap.http.p95UpperBoundMs === null);
  const roomsRoute = snap.http.byRouteClass.find((r) => r.routeClass === 'rooms');
  check('route class aggregates without raw ids',
    Boolean(roomsRoute) && roomsRoute!.requests === 2 && roomsRoute!.errors === 1
    && !JSON.stringify(snap).includes('room-1'));
  check('ws counters + peak',
    snap.websocket.clients === 2 && snap.websocket.peakClients === 3
    && snap.websocket.connectionsTotal === 2 && snap.websocket.disconnectionsTotal === 1
    && snap.websocket.framesIn === 1 && snap.websocket.bytesIn === 100
    && snap.websocket.framesOut === 1 && snap.websocket.bytesOut === 250);
  check('windows: last5/last60 see current minute',
    snap.http.last5Minutes.requests === 4 && snap.http.last60Minutes.requests === 4
    && snap.http.last60Minutes.errors === 2);
  clock += 61 * 60_000;
  const later = m.snapshot({ wsClients: 0, rooms: summarizeRooms([], []) });
  check('windows: ring expires after 61 minutes, totals kept',
    later.http.last60Minutes.requests === 0 && later.http.requests === 4
    && later.uptimeSeconds === 61 * 60);

  const fast = createOperationalMetrics({ now: () => clock });
  for (let i = 0; i < 20; i += 1) {
    fast.recordHttp({ method: 'GET', pathname: '/api/health', status: 200, durationMs: 8 });
  }
  check('p95 upper bound from histogram',
    fast.snapshot({ wsClients: 0, rooms: summarizeRooms([], []) }).http.p95UpperBoundMs === 10);

  const rooms = summarizeRooms(
    [
      { isLive: true, seats: [{ userId: '1' }, { userId: null }] },
      { isLive: false, seats: [{ userId: '2' }] },
      { isLive: false, seats: [] },
    ] as never,
    ['room-a', 'room-a', 'room-b']
  );
  check('rooms summary: active/live/seated/watched distinct',
    rooms.total === 3 && rooms.active === 2 && rooms.live === 1
    && rooms.seated === 2 && rooms.watched === 2);
}

// ---------- 2) SVIP decisions unit ----------
function fakeUser(patch: Partial<UserAccount>): UserAccount {
  return {
    id: '1001', name: 'اختبار', gold: 0, diamonds: 0, svip: 0,
    ownedEntries: [], settings: {},
    ...patch,
  } as UserAccount;
}

function svipUnitTests() {
  console.log('svip pure decisions (verbatim behavior)');
  const noSvip = svipDailyClaimDecision(fakeUser({ svipPoints: 0 }), '2026-12-18');
  check('daily claim: non-SVIP 403 Arabic',
    !noSvip.ok && noSvip.status === 403
    && noSvip.error === 'الهدية اليومية متاحة لأعضاء SVIP فقط — اشحن لتفعيل مستواك');

  const member = fakeUser({
    svipPoints: SVIP_LEVELS[0].pointsRequired,
    svipExpiresAt: Date.now() + 86_400_000,
  });
  const claim = svipDailyClaimDecision(member, '2026-12-18');
  check('daily claim: SVIP1 amount from table',
    claim.ok && claim.level === 1 && claim.amountGold === SVIP_LEVELS[0].dailyGiftGold);
  member.svipDailyClaimedDay = '2026-12-18';
  const again = svipDailyClaimDecision(member, '2026-12-18');
  check('daily claim: same Riyadh day 409 Arabic',
    !again.ok && again.status === 409
    && again.error === 'استلمت هدية SVIP اليومية اليوم — عد غداً بتوقيت السعودية');

  const settings: { doNotDisturb?: boolean; antiTrack?: boolean } = {};
  const dndDenied = applySvipSettingsPatch(fakeUser({ svipPoints: 0 }), { doNotDisturb: true }, settings);
  check('settings: DND without SVIP9 403, nothing applied',
    !dndDenied.ok && dndDenied.status === 403
    && dndDenied.error === 'وضع عدم الإزعاج يتطلب SVIP9 فأعلى'
    && settings.doNotDisturb === undefined);
  const disableOk = applySvipSettingsPatch(
    fakeUser({ svipPoints: 0 }), { doNotDisturb: false, antiTrack: false }, settings
  );
  check('settings: disabling never needs privilege',
    disableOk.ok && settings.doNotDisturb === false && settings.antiTrack === false);

  // Original mutation order: accepted DND stays applied even when the
  // later antiTrack check rejects (SVIP9 has both, so use a user with
  // DND privilege only via level 9 vs anti-track level 8 — both pass;
  // instead verify order with DND ok + antiTrack ok, and DND denied
  // leaves antiTrack untouched).
  const rich = fakeUser({
    svipPoints: SVIP_LEVELS[8].pointsRequired,
    svipExpiresAt: Date.now() + 86_400_000,
  });
  const richSettings: { doNotDisturb?: boolean; antiTrack?: boolean } = {};
  const richPatch = applySvipSettingsPatch(rich, { doNotDisturb: true, antiTrack: true }, richSettings);
  check('settings: SVIP9 enables both',
    richPatch.ok && richSettings.doNotDisturb === true && richSettings.antiTrack === true);
  const poorSettings: { doNotDisturb?: boolean; antiTrack?: boolean } = {};
  const poorPatch = applySvipSettingsPatch(
    fakeUser({ svipPoints: 0 }), { doNotDisturb: true, antiTrack: false }, poorSettings
  );
  check('settings: DND denial short-circuits antiTrack (original order)',
    !poorPatch.ok && poorSettings.antiTrack === undefined);
  const junk = applySvipSettingsPatch(rich, { doNotDisturb: 'yes' as never }, richSettings);
  check('settings: non-boolean ignored', junk.ok && richSettings.doNotDisturb === true);

  const serverTs = read('server.ts');
  check('wiring: routes use extracted decisions, messages not duplicated inline',
    serverTs.includes('svipDailyClaimDecision(me, today)')
    && serverTs.includes('applySvipSettingsPatch(me, req.body, settings)')
    && !serverTs.includes('الهدية اليومية متاحة لأعضاء SVIP فقط')
    && !serverTs.includes('وضع عدم الإزعاج يتطلب SVIP9'));
  check('wiring: metrics endpoint owner-only + card in admin panel',
    serverTs.includes("app.get('/api/ops/metrics', requireAuth, requireOwner")
    && read('src/components/AdminPanel.tsx').includes('<OwnerMetricsCard />')
    && read('src/components/OwnerMetricsCard.tsx').includes('/api/ops/metrics'));
}

// ---------- 3) live server ----------
async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL',
    'BACKUP_WEBHOOK_SECRET', 'ALERT_WEBHOOK_URL', 'LEDGER_RELATIONAL_MIRROR',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice27.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  server.kill('SIGTERM');
  await sleep(600);
  server.kill('SIGKILL');
  server = null;
}
async function api(method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

async function liveTests() {
  console.log('live server: metrics after real traffic + WS');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice27-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice27.test', password: 'owner-pass-123',
    });
    const ownerToken = String(ownerLogin.json.token || '');
    check('owner login works', ownerLogin.status === 200 && Boolean(ownerToken));

    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم المقاييس', email: 'user@slice27.test', password: 'slice27-user-pass',
    });
    const userToken = String(reg.json.token || '');
    check('register works', reg.status === 201 && Boolean(userToken), `status=${reg.status}`);

    // Real traffic: a 404 and an SVIP gate rejection.
    const notFound = await api('GET', '/api/no-such-route-27', ownerToken);
    const dnd = await api('PATCH', '/api/svip/settings', userToken, { doNotDisturb: true });
    check('traffic generated: api 404 + svip settings 403 Arabic',
      notFound.status === 404 && dnd.status === 403
      && String(dnd.json.error || '') === 'وضع عدم الإزعاج يتطلب SVIP9 فأعلى',
      `404=${notFound.status} dnd=${dnd.status}`);

    // Real WebSocket connection + ping frame.
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(userToken)}`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('ws timeout')), 8000);
      ws.on('open', () => { clearTimeout(timer); resolve(); });
      ws.on('error', (err) => { clearTimeout(timer); reject(err); });
    });
    ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
    await sleep(700);

    const metricsRes = await api('GET', '/api/ops/metrics', ownerToken);
    const metrics = (metricsRes.json.metrics || {}) as Record<string, never>;
    const http = (metrics.http || {}) as Record<string, never>;
    const websocket = (metrics.websocket || {}) as Record<string, never>;
    const rooms = (metrics.rooms || {}) as Record<string, never>;
    check('owner metrics: counts real traffic incl errors',
      metricsRes.status === 200
      && Number(http.requests) >= 5
      && Number(http.errors) >= 2
      && Number((http.statusClasses as Record<string, number>)['4xx']) >= 2
      && Number(http.avgLatencyMs) >= 0,
      JSON.stringify(http).slice(0, 300));
    check('owner metrics: ws client + frames counted live',
      Number(websocket.clients) >= 1
      && Number(websocket.connectionsTotal) >= 1
      && Number(websocket.framesIn) >= 1
      && Number(websocket.framesOut) >= 1,
      JSON.stringify(websocket));
    check('owner metrics: rooms summary present',
      Number(rooms.total) >= 1 && Number(rooms.active) >= 0 && Number(rooms.seated) >= 0);
    const payload = JSON.stringify(metricsRes.json);
    check('metrics payload: no user data leaked',
      !payload.includes('user@slice27.test')
      && !payload.includes('owner@slice27.test')
      && !payload.includes(userToken)
      && !payload.includes('127.0.0.1')
      && !payload.includes('no-such-route-27'));

    const nonOwner = await api('GET', '/api/ops/metrics', userToken);
    const anon = await api('GET', '/api/ops/metrics');
    check('permissions: non-owner 403, anonymous 401',
      nonOwner.status === 403 && anon.status === 401,
      `nonOwner=${nonOwner.status} anon=${anon.status}`);

    ws.close();
    await sleep(400);
    const after = await api('GET', '/api/ops/metrics', ownerToken);
    const afterWs = ((after.json.metrics as Record<string, never>)?.websocket || {}) as Record<string, never>;
    check('ws disconnect counted', Number(afterWs.disconnectionsTotal) >= 1);

    check('no server errors in dev log', !/\[api-error\]|Unhandled|uncaught/i.test(serverLog),
      serverLog.slice(-400));
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    const hashAfter = hadData && fs.existsSync(dbFile)
      ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
      : null;
    check('data/ restored byte-identical', hashBefore === hashAfter);
  }
}

async function main() {
  metricsUnitTests();
  svipUnitTests();
  await liveTests();
  console.log(`\nslice27: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
