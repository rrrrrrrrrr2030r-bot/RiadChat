// Slice 28 verification: owner operational alerts + pure agency module.
// (1) Alert evaluator: thresholds (5xx/latency+min-sample/WS drops),
//     30-minute per-kind cooldown anti-spam, re-fire after cooldown,
//     active kinds clear when the window recovers, env clamps.
// (2) Agency pure math moved verbatim: transfer quote, application
//     decision order/messages, distribution plan, clamps, defaults,
//     boost math.
// (3) Live server: real WS connect/disconnect crossings dispatch ONE
//     owner-only in-app alert (cooldown suppresses repeats), metrics
//     endpoint reports alert state, non-owner gets no alert; agency
//     request/duplicate/approve/split-clamp/host flows unchanged.
// data/ restored byte-identical. Run: bun x tsx scripts/slice28-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import {
  createOpsAlertEvaluator,
  opsAlertThresholdsFromEnv,
  DEFAULT_OPS_ALERT_THRESHOLDS,
} from '../server/metricsAlerts.ts';
import { createOperationalMetrics } from '../server/metrics.ts';
import {
  agencyCommissionPatch,
  agencyDistributionPlan,
  agencyHostBoost,
  agencyHostDefaults,
  agencyRequestDecision,
  agencySplitPercent,
  agencyTransferQuote,
} from '../server/agency.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3248;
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

// ---------- 1) alert evaluator unit ----------
function alertUnitTests() {
  console.log('ops alert evaluator (thresholds + cooldown)');
  let clock = Date.UTC(2026, 11, 18, 12, 0, 0);
  const ev = createOpsAlertEvaluator({ now: () => clock });
  const calm = { requests5m: 100, serverErrors5m: 0, avgLatencyMs5m: 40, wsDisconnections5m: 0 };
  check('calm window fires nothing, nothing active',
    ev.evaluate(calm).length === 0 && ev.snapshot().activeKinds.length === 0);

  const bad = { requests5m: 100, serverErrors5m: 7, avgLatencyMs5m: 1500, wsDisconnections5m: 25 };
  const fired = ev.evaluate(bad);
  check('all three thresholds fire once with aggregate Arabic text',
    fired.length === 3
    && fired.every((a) => a.title.includes('تنبيه تشغيل') && a.message.includes('آخر 5 دقائق'))
    && fired[0].message.includes('7')
    && ev.snapshot().activeKinds.length === 3,
    JSON.stringify(fired));
  check('repeat evaluation inside cooldown fires nothing (anti-spam)',
    ev.evaluate(bad).length === 0 && ev.evaluate(bad).length === 0);

  clock += 29 * 60_000;
  check('still suppressed at 29 minutes', ev.evaluate(bad).length === 0);
  clock += 60_000;
  check('reminder fires once after 30-minute cooldown',
    ev.evaluate(bad).length === 3 && ev.evaluate(bad).length === 0);

  check('recovery clears active kinds',
    ev.evaluate(calm).length === 0 && ev.snapshot().activeKinds.length === 0);
  check('re-crossing inside cooldown stays suppressed',
    ev.evaluate(bad).length === 0 && ev.snapshot().activeKinds.length === 3);

  const latencyOnly = createOpsAlertEvaluator({ now: () => clock });
  check('latency needs minimum sample (19 slow requests: silent)',
    latencyOnly.evaluate({ requests5m: 19, serverErrors5m: 0, avgLatencyMs5m: 5000, wsDisconnections5m: 0 }).length === 0);
  check('latency fires at 20 requests over threshold',
    latencyOnly.evaluate({ requests5m: 20, serverErrors5m: 0, avgLatencyMs5m: 1000, wsDisconnections5m: 0 }).length === 1);
  check('just under thresholds stays silent',
    createOpsAlertEvaluator({ now: () => clock }).evaluate({
      requests5m: 100, serverErrors5m: 4, avgLatencyMs5m: 999, wsDisconnections5m: 19,
    }).length === 0);

  const envT = opsAlertThresholdsFromEnv({
    OPS_ALERT_SERVER_ERRORS_5M: '2',
    OPS_ALERT_AVG_LATENCY_MS_5M: '10',
    OPS_ALERT_WS_DISCONNECTS_5M: '999999999',
  });
  check('env thresholds parsed + clamped',
    envT.serverErrors5m === 2 && envT.avgLatencyMs5m === 50 && envT.wsDisconnections5m === 100_000);
  check('invalid env falls back to defaults',
    JSON.stringify(opsAlertThresholdsFromEnv({ OPS_ALERT_SERVER_ERRORS_5M: 'abc' }))
      === JSON.stringify(DEFAULT_OPS_ALERT_THRESHOLDS));

  // Metrics window feeds the evaluator (slice 27 ring + WS drops).
  let mClock = Date.UTC(2026, 11, 18, 12, 0, 0);
  const m = createOperationalMetrics({ now: () => mClock });
  m.recordHttp({ method: 'GET', pathname: '/api/rooms', status: 500, durationMs: 2000 });
  m.recordWsDisconnect();
  m.recordWsDisconnect();
  const window = m.alertWindow();
  check('metrics alertWindow aggregates last 5 minutes',
    window.requests5m === 1 && window.serverErrors5m === 1
    && window.avgLatencyMs5m === 2000 && window.wsDisconnections5m === 2,
    JSON.stringify(window));
  mClock += 6 * 60_000;
  const aged = m.alertWindow();
  check('alertWindow ages out after 5 minutes',
    aged.requests5m === 0 && aged.serverErrors5m === 0 && aged.wsDisconnections5m === 0);
}

// ---------- 2) agency pure unit ----------
function agencyUnitTests() {
  console.log('agency pure module (verbatim math)');
  const quote = agencyTransferQuote(1_000_001);
  check('transfer quote: 25% bonus floored, agent funds total, 5% pool',
    quote.bonusGold === 250_000 && quote.totalGold === 1_250_001 && quote.hostPoolGold === 50_000);

  const pending = { id: 'agreq-1', userId: '1001', status: 'pending' } as never;
  check('request decision: already approved first (400 Arabic)',
    (() => { const d = agencyRequestDecision({ isPrimaryAdmin: false, isVerifiedAgent: true, agencyTitle: 'x', contactNote: '' });
      return !d.ok && d.status === 400 && d.error === 'حسابك معتمد بالفعل كوكالة شحن'; })());
  check('request decision: short title 400 Arabic',
    (() => { const d = agencyRequestDecision({ isPrimaryAdmin: false, agencyTitle: 'ab', contactNote: '' });
      return !d.ok && d.status === 400 && d.error.includes('3 أحرف'); })());
  check('request decision: duplicate pending 409 with record',
    (() => { const d = agencyRequestDecision({ isPrimaryAdmin: false, agencyTitle: 'وكالة الخليج', contactNote: '', existingPending: pending });
      return !d.ok && d.status === 409 && d.existingPending === pending; })());
  check('request decision: ok trims + caps title 60 / note 180',
    (() => { const d = agencyRequestDecision({ isPrimaryAdmin: false, agencyTitle: `  ${'و'.repeat(80)}  `, contactNote: 'ن'.repeat(300) });
      return d.ok && d.agencyTitle.length === 60 && d.contactNote.length === 180; })());

  const plan = agencyDistributionPlan({
    hosts: [
      { userId: 'a', giftsReceivedGold: 300, pendingCommissionGold: 50 },
      { userId: 'b', giftsReceivedGold: 100, pendingCommissionGold: 10 },
      { userId: 'a', giftsReceivedGold: 0, pendingCommissionGold: 5 },
    ],
    bonusPool: 1000,
    agencyCommissionSplit: 20,
  });
  // agency 200, hosts pool 800, weights 300/100/1 (total 401):
  // a: 50+floor(800*300/401)=50+598=648, b: 10+199=209, a again: 5+1=6
  check('distribution plan: split/weights/payouts exact',
    plan.pendingTotal === 65 && plan.totalDistributable === 1065
    && plan.agencyShare === 200 && plan.hostsPoolShare === 800
    && plan.payoutsByUserId.get('a') === 654
    && plan.payoutsByUserId.get('b') === 209
    && plan.hostsDistributedTotal === 863,
    JSON.stringify([...plan.payoutsByUserId]));
  check('distribution plan: empty is zero',
    agencyDistributionPlan({ hosts: [], bonusPool: 0, agencyCommissionSplit: 20 }).totalDistributable === 0);

  check('commission patch: clamp + pending rescale',
    agencyCommissionPatch({ commissionRate: 10, pendingCommissionGold: 1000 }, 999).rate === 30
    && agencyCommissionPatch({ commissionRate: 10, pendingCommissionGold: 1000 }, 20).pendingCommissionGold === 2000
    && agencyCommissionPatch({ commissionRate: 10, pendingCommissionGold: 0 }, 20).pendingCommissionGold === 0
    && agencyCommissionPatch({ commissionRate: 10, pendingCommissionGold: 5 }, 'x').rate === 15);
  check('split percent clamp 5..40 default 20',
    agencySplitPercent(999) === 40 && agencySplitPercent(1) === 5 && agencySplitPercent('x') === 20);

  const defaults = agencyHostDefaults({ targetGold: 1, commissionRate: 99 });
  check('host defaults verbatim',
    defaults.targetGold === 10_000_000 && defaults.commissionRate === 30
    && defaults.giftsReceivedGold === 12_000_000 && defaults.diamondsEarned === 600
    && defaults.pendingCommissionGold === 3_600_000 && defaults.hoursLive === 1.5);

  const boost = agencyHostBoost(
    { giftsReceivedGold: 90, targetGold: 100, commissionRate: 10 }, 10);
  check('boost: amount floor 500k, target bonus, pool 10%',
    boost.amountGold === 500_000 && boost.reachedTarget === true
    && boost.pendingGain === 50_000 + 1_000_000 && boost.hostPoolGain === 50_000
    && boost.diamondsGain === 25);
  const noBoost = agencyHostBoost(
    { giftsReceivedGold: 200, targetGold: 100, commissionRate: 10 }, 5_000_000);
  check('boost: already past target gets no target bonus',
    noBoost.reachedTarget === false && noBoost.pendingGain === 500_000);

  const serverTs = read('server.ts');
  check('wiring: routes use agency module, messages not duplicated inline',
    serverTs.includes('agencyTransferQuote(baseGold)')
    && serverTs.includes('agencyRequestDecision({')
    && serverTs.includes('agencyDistributionPlan({')
    && !serverTs.includes('حسابك معتمد بالفعل كوكالة شحن')
    && !serverTs.includes('Math.floor(baseGold * 0.25)'));
  check('wiring: alerts dispatched to owner only + state in metrics endpoint',
    serverTs.includes("kind: 'owner_ops_alert'")
    // Slice 29 spread the snapshot to add push state alongside it.
    && serverTs.includes('alerts: { ...opsAlertEvaluator.snapshot(), push: opsAlertPush.snapshot() }')
    && read('src/components/OwnerMetricsCard.tsx').includes('تنبيهات تشغيل نشطة'));
}

// ---------- 3) live server ----------
async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL',
    'BACKUP_WEBHOOK_SECRET', 'ALERT_WEBHOOK_URL', 'LEDGER_RELATIONAL_MIRROR',
    'OPS_ALERT_SERVER_ERRORS_5M', 'OPS_ALERT_AVG_LATENCY_MS_5M',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice28.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
    // Low WS-drop threshold so real disconnects cross it live.
    OPS_ALERT_WS_DISCONNECTS_5M: '3',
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
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, never> };
}
async function connectAndCloseWs() {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ws timeout')), 8000);
    ws.on('open', () => { clearTimeout(timer); resolve(); });
    ws.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
  ws.close();
  await sleep(250);
}

async function liveTests() {
  console.log('live server: owner alert on real WS drops + agency flows');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice28-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice28.test', password: 'owner-pass-123',
    });
    const ownerToken = String(ownerLogin.json.token || '');
    check('owner login works', ownerLogin.status === 200 && Boolean(ownerToken));

    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم التنبيهات', email: 'user@slice28.test', password: 'slice28-user-pass',
    });
    const userToken = String(reg.json.token || '');
    const userId = String((reg.json.user as Record<string, never>)?.id || '');
    check('register works', reg.status === 201 && Boolean(userToken) && Boolean(userId));

    const ownerAlerts = async () => {
      const res = await api('GET', '/api/notifications', ownerToken);
      const list = (res.json.notifications || []) as Array<Record<string, never>>;
      return list.filter((n) => n.kind === 'owner_ops_alert');
    };
    check('no owner alert before threshold', (await ownerAlerts()).length === 0);

    // Three real WS disconnects cross the env threshold (3).
    await connectAndCloseWs();
    await connectAndCloseWs();
    await connectAndCloseWs();
    await sleep(600);
    const alerts1 = await ownerAlerts();
    check('owner alert dispatched once on crossing (aggregate Arabic)',
      alerts1.length === 1
      && String(alerts1[0].title).includes('انقطاعات')
      && String(alerts1[0].message).includes('آخر 5 دقائق')
      && !JSON.stringify(alerts1[0]).includes('user@slice28.test'),
      JSON.stringify(alerts1).slice(0, 300));

    // More disconnects inside cooldown: still exactly one alert.
    await connectAndCloseWs();
    await connectAndCloseWs();
    await sleep(600);
    check('cooldown suppresses repeat alerts live', (await ownerAlerts()).length === 1);

    const metricsRes = await api('GET', '/api/ops/metrics', ownerToken);
    const alertsState = (metricsRes.json.alerts || {}) as Record<string, never>;
    check('metrics endpoint reports active alert + thresholds',
      metricsRes.status === 200
      && (alertsState.activeKinds as string[]).includes('ws-disconnections')
      && Number((alertsState.thresholds as Record<string, never>).wsDisconnections5m) === 3
      && Number(alertsState.cooldownMinutes) === 30,
      JSON.stringify(alertsState));
    const nonOwnerMetrics = await api('GET', '/api/ops/metrics', userToken);
    check('alert state owner-only (non-owner 403)', nonOwnerMetrics.status === 403);

    const userNotifs = await api('GET', '/api/notifications', userToken);
    const userList = (userNotifs.json.notifications || []) as Array<Record<string, never>>;
    check('non-owner received no ops alert',
      userList.every((n) => n.kind !== 'owner_ops_alert'));

    // Agency flows unchanged through the pure module.
    const shortTitle = await api('POST', '/api/agency/request', userToken, { agencyTitle: 'ab' });
    check('agency request short title 400 Arabic live',
      shortTitle.status === 400 && String(shortTitle.json.error).includes('3 أحرف'));
    const submit = await api('POST', '/api/agency/request', userToken, {
      agencyTitle: 'وكالة شحن الخليج', contactNote: 'تواصل داخل التطبيق',
    });
    check('agency request submitted 201', submit.status === 201, `status=${submit.status}`);
    const duplicate = await api('POST', '/api/agency/request', userToken, {
      agencyTitle: 'وكالة أخرى',
    });
    check('agency duplicate pending 409 Arabic live',
      duplicate.status === 409 && String(duplicate.json.error).includes('قيد المراجعة'));
    const requestId = String((submit.json.request as Record<string, never>)?.id || '');
    const approve = await api('POST', `/api/agency/requests/${requestId}/approve`, ownerToken, {});
    check('owner approves agency request live', approve.status === 200);
    const again = await api('POST', '/api/agency/request', userToken, { agencyTitle: 'وكالة ثالثة' });
    check('approved agent re-request 400 Arabic live',
      again.status === 400 && String(again.json.error) === 'حسابك معتمد بالفعل كوكالة شحن');

    const split = await api('POST', '/api/agency/split', ownerToken, { pct: 999 });
    check('split clamp live (999 -> 40)',
      split.status === 200 && Number(split.json.agencyCommissionSplit) === 40);
    const distribute = await api('POST', '/api/agency/distribute', ownerToken, {});
    check('distribute with nothing pending 400 Arabic live',
      distribute.status === 400 && String(distribute.json.error).includes('لا توجد عمولة'));

    const hostAdd = await api('POST', '/api/agency/host/add', ownerToken, {
      userId, commissionRate: 99, targetGold: 1,
    });
    const host = (hostAdd.json.host || {}) as Record<string, never>;
    check('host add defaults live (rate 30, pending 3.6M)',
      hostAdd.status === 200 && Number(host.commissionRate) === 30
      && Number(host.pendingCommissionGold) === 3_600_000
      && Number(host.targetGold) === 10_000_000,
      JSON.stringify(host).slice(0, 200));
    const boost = await api('POST', '/api/agency/host/boost', ownerToken, {
      hostId: String(host.id), amountGold: 1,
    });
    const boosted = (boost.json.host || {}) as Record<string, never>;
    check('host boost floor live (500k added)',
      boost.status === 200 && Number(boosted.giftsReceivedGold) === 12_500_000);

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
  alertUnitTests();
  agencyUnitTests();
  await liveTests();
  console.log(`\nslice28: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
