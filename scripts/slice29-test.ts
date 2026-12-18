// Slice 29 verification: (1) owner operational alerts also go via
// Web Push — only when VAPID is configured, only to owner account
// 900's subscriptions, same 30-minute per-kind cooldown as the
// in-app alert (suppressed repeats send nothing), aggregate-only
// payload, owner opt-out respected, push failure recorded honestly
// (delivery counted only on push-service 2xx, 404/410 cleanup) and
// never breaking evaluation; (2) remaining pure report/moderation
// decisions extracted to server/moderation.ts unchanged.
// Unit push uses the real slice-18 sender (ES256 + RFC 8291)
// against a fake push service; live phases prove no-VAPID and
// configured+opted-out wiring on the real server (a live delivery
// would need a public push endpoint, so it is proven by the signed/
// encrypted unit send instead). data/ restored byte-identical.
// Run: bun x tsx scripts/slice29-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import {
  createOpsAlertEvaluator,
  createOpsAlertPushDispatcher,
  opsAlertPushPayload,
  DEFAULT_OPS_ALERT_THRESHOLDS,
  type FiredOpsAlert,
} from '../server/metricsAlerts.ts';
import {
  createPushSubscriptionStore,
  createWebPushSender,
  resolveWebPushConfig,
  type PushSubscriptionStore,
} from '../server/webPush.ts';
import {
  anonymizeReportsForDeletedUser,
  normalizeReportCategory,
  ownerUserBanDecision,
  reportResolutionDecision,
  roomBanDecision,
  roomKickDecision,
  severityForCategory,
  sortReportsForOwner,
} from '../server/moderation.ts';
import type { ReportRecord } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3249;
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
const b64 = (s: string) => Buffer.from(s, 'base64url');

function vapidKeys() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' }) as { x: string; y: string; d: string };
  const pub = Buffer.concat([Buffer.from([0x04]), b64(jwk.x), b64(jwk.y)]).toString('base64url');
  return { pub, priv: jwk.d };
}
function subscriptionKeys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const p256dh = Buffer.concat([Buffer.from([0x04]), b64(jwk.x), b64(jwk.y)]).toString('base64url');
  const privJwk = privateKey.export({ format: 'jwk' }) as { d: string };
  return { p256dh, auth: crypto.randomBytes(16).toString('base64url'), uaPrivate: b64(privJwk.d) };
}

/** Receiver-side RFC 8291 decryption, written from the RFC (slice 18). */
function decryptPush(body: Buffer, uaPrivate: Buffer, authSecret: Buffer): Buffer {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const uaPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(asPublic);
  const hmac = (key: Buffer, data: Buffer) => crypto.createHmac('sha256', key).update(data).digest();
  const prkKey = hmac(authSecret, secret);
  const ikm = hmac(prkKey, Buffer.concat([
    Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1]),
  ])).subarray(0, 32);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const record = body.subarray(21 + idlen);
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
  if (plain[plain.length - 1] !== 0x02) throw new Error('bad padding delimiter');
  return plain.subarray(0, plain.length - 1);
}

// ---------- 1) owner ops-alert Web Push (unit, fake push service) ----------
async function pushUnitTests() {
  console.log('owner ops-alert Web Push (VAPID/cooldown/owner-only/failure)');
  const { pub, priv } = vapidKeys();
  const env = { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: 'mailto:owner@slice29.test' };
  const thresholds = { ...DEFAULT_OPS_ALERT_THRESHOLDS, wsDisconnections5m: 3 };
  const breached = { requests5m: 10, serverErrors5m: 0, avgLatencyMs5m: 10, wsDisconnections5m: 3 };

  const makeWorld = (
    fetchFn: (url: string, init: { headers: Record<string, string>; body: Buffer }) => Promise<{ status: number }>,
    senderOpts: { env?: Record<string, string>; isEnabledForUser?: (id: string) => boolean } = {}
  ) => {
    const store: PushSubscriptionStore = {};
    const subs = createPushSubscriptionStore({ store: () => store });
    const ownerKeys = subscriptionKeys();
    const otherKeys = subscriptionKeys();
    subs.upsert('900', { endpoint: 'https://push.example.com/owner', keys: ownerKeys, expirationTime: null });
    subs.upsert('1001', { endpoint: 'https://push.example.com/other', keys: otherKeys, expirationTime: null });
    const logs: string[] = [];
    const sender = createWebPushSender({
      subscriptions: subs,
      env: senderOpts.env ?? env,
      fetchFn: fetchFn as never,
      isEnabledForUser: senderOpts.isEnabledForUser,
    });
    const dispatcher = createOpsAlertPushDispatcher({
      ownerId: '900',
      sender,
      isConfigured: () => resolveWebPushConfig(senderOpts.env ?? env).enabled,
      log: (m) => logs.push(m),
    });
    return { store, subs, ownerKeys, otherKeys, logs, sender, dispatcher };
  };

  // Threshold breach -> one signed/encrypted push, owner subscription only.
  const requests: Array<{ url: string; headers: Record<string, string>; body: Buffer }> = [];
  const world = makeWorld(async (url, init) => {
    requests.push({ url, headers: init.headers, body: init.body });
    return { status: 201 };
  });
  const evaluator = createOpsAlertEvaluator({ thresholds });
  const fired = evaluator.evaluate(breached);
  check('threshold breach fires one alert to dispatch', fired.length === 1 && fired[0].kind === 'ws-disconnections');
  const summary = await world.dispatcher.dispatch(fired);
  check('push delivered on 2xx, owner endpoint only, non-owner untouched',
    summary.configured && summary.attempted === 1 && summary.delivered === 1
    && summary.failed === 0 && summary.errors === 0
    && requests.length === 1 && requests[0].url === 'https://push.example.com/owner'
    && world.subs.listForUser('1001').length === 1,
    JSON.stringify(summary));

  const req = requests[0];
  const jwt = req.headers.Authorization.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
  const point = b64(pub);
  const verifyKey = crypto.createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33, 65).toString('base64url') },
    format: 'jwk',
  });
  const claims = jwt ? JSON.parse(b64(jwt[2]).toString()) : {};
  check('push is VAPID-signed ES256 for the endpoint origin',
    Boolean(jwt) && jwt![4] === pub && claims.aud === 'https://push.example.com'
    && crypto.verify('sha256', Buffer.from(`${jwt![1]}.${jwt![2]}`),
      { key: verifyKey, dsaEncoding: 'ieee-p1363' }, b64(jwt![3]))
    && req.headers['Content-Encoding'] === 'aes128gcm'
    && req.headers.TTL === '3600' && req.headers.Urgency === 'high'
    && req.headers.Topic === 'ops-ws-disconnections');

  const payload = JSON.parse(decryptPush(req.body, world.ownerKeys.uaPrivate, b64(world.ownerKeys.auth)).toString());
  check('encrypted payload opens to aggregate-only owner alert',
    JSON.stringify(Object.keys(payload).sort()) === JSON.stringify(['body', 'kind', 'tag', 'title', 'url'])
    && payload.kind === 'owner_ops_alert' && payload.url === '/'
    && payload.tag === 'owner_ops_alert-ws-disconnections'
    && payload.title.includes('انقطاعات') && payload.body.includes('3')
    && payload.body.includes('آخر 5 دقائق'),
    JSON.stringify(payload));
  check('payload carries no user data, path or IP',
    !JSON.stringify(payload).includes('900')
    && !JSON.stringify(payload).includes('@')
    && !JSON.stringify(payload).includes('/api/')
    && !/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(JSON.stringify(payload))
    && JSON.stringify(opsAlertPushPayload(fired[0])) === JSON.stringify(payload));

  // Same cooldown: suppressed repeat fires nothing and sends nothing.
  const suppressed = evaluator.evaluate(breached);
  const suppressedSummary = await world.dispatcher.dispatch(suppressed);
  check('cooldown-suppressed repeat sends no extra push',
    suppressed.length === 0 && suppressedSummary.alerts === 0
    && suppressedSummary.attempted === 0 && requests.length === 1
    && world.dispatcher.snapshot().lastAttempt?.attempted === 1);

  // No VAPID: nothing sent, nothing claimed, sender never fetched.
  let noVapidFetches = 0;
  const noVapid = makeWorld(async () => { noVapidFetches++; return { status: 201 }; }, { env: {} });
  const noVapidSummary = await noVapid.dispatcher.dispatch(fired);
  const directNoVapid = await noVapid.sender.sendToUser('900', { title: 'x' });
  check('no VAPID: no push attempted or claimed',
    !noVapidSummary.configured && noVapidSummary.attempted === 0
    && noVapidSummary.delivered === 0 && noVapidFetches === 0
    && !directNoVapid.configured && directNoVapid.attempted === 0
    && noVapid.dispatcher.snapshot().configured === false);

  // Owner notifications opt-out (sender isEnabledForUser) is respected.
  let optOutFetches = 0;
  const optedOut = makeWorld(
    async () => { optOutFetches++; return { status: 201 }; },
    { isEnabledForUser: (id) => id !== '900' }
  );
  const optOutSummary = await optedOut.dispatcher.dispatch(fired);
  check('owner notifications opt-out: configured but nothing sent',
    optOutSummary.configured && optOutSummary.attempted === 0
    && optOutSummary.delivered === 0 && optOutFetches === 0);

  // Push-service 500: failure recorded honestly, subscription kept.
  const failing = makeWorld(async () => ({ status: 500 }));
  const failSummary = await failing.dispatcher.dispatch(fired);
  check('push 500: delivered 0, failed 1, subscription kept, logged by counts',
    failSummary.attempted === 1 && failSummary.delivered === 0
    && failSummary.failed === 1 && failSummary.errors === 0
    && failing.subs.listForUser('900').length === 1
    && failing.logs.some((l) => l.includes('failed=1'))
    && !failing.logs.join(' ').includes('push.example.com')
    && failing.dispatcher.snapshot().lastAttempt?.delivered === 0,
    JSON.stringify(failSummary));

  // 404/410 cleanup through the existing sender.
  const gone = makeWorld(async (url) => ({ status: url.endsWith('/owner') ? 410 : 404 }));
  gone.subs.upsert('900', {
    endpoint: 'https://push.example.com/owner-old', keys: subscriptionKeys(), expirationTime: null,
  });
  const goneSummary = await gone.dispatcher.dispatch(fired);
  check('push 410/404: both dead owner subscriptions removed, none delivered',
    goneSummary.attempted === 2 && goneSummary.delivered === 0
    && goneSummary.removed === 2 && gone.subs.listForUser('900').length === 0
    && gone.subs.listForUser('1001').length === 1,
    JSON.stringify(goneSummary));

  // A throwing sender cannot break dispatch; later alerts still send.
  const twoAlerts: FiredOpsAlert[] = [
    fired[0],
    { kind: 'server-errors', title: 'تنبيه تشغيل: أخطاء خادم مرتفعة', message: 'سجّل الخادم 7 خطأ 5xx في آخر 5 دقائق (العتبة 5). راجع مقاييس التشغيل في لوحة المالك.' },
  ];
  let calls = 0;
  const throwLogs: string[] = [];
  const throwing = createOpsAlertPushDispatcher({
    ownerId: '900',
    isConfigured: () => true,
    log: (m) => throwLogs.push(m),
    sender: {
      sendToUser: async (userId) => {
        calls++;
        if (userId !== '900') throw new Error('wrong recipient');
        if (calls === 1) throw new Error('boom');
        return { configured: true, attempted: 1, delivered: 1, removed: 0, failed: 0 };
      },
    },
  });
  const throwSummary = await throwing.dispatch(twoAlerts);
  check('throwing sender: dispatch resolves, error counted, next alert sent',
    throwSummary.errors === 1 && throwSummary.delivered === 1 && calls === 2
    && throwLogs.some((l) => l.includes('send threw')));
}

// ---------- 2) pure report/moderation decisions ----------
function moderationUnitTests() {
  console.log('report/moderation pure decisions (verbatim order/messages)');
  const report = { id: 'rep-1', targetId: '1002', targetName: 'هدف' };
  const missing = reportResolutionDecision(undefined, 'dismissed');
  check('report resolution: missing report 404 Arabic, no code',
    !missing.ok && missing.status === 404 && missing.error === 'البلاغ غير موجود' && !missing.code);
  const dismissed = reportResolutionDecision(report, 'dismissed');
  const resolved = reportResolutionDecision(report, 'resolved');
  const defaulted = reportResolutionDecision(report, 'whatever');
  const noStatus = reportResolutionDecision(report, undefined);
  check('report resolution: dismissed explicit, everything else resolved',
    dismissed.ok && dismissed.status === 'dismissed' && dismissed.action === 'report-dismissed'
    && resolved.ok && resolved.status === 'resolved' && resolved.action === 'report-resolved'
    && defaulted.ok && defaulted.status === 'resolved'
    && noStatus.ok && noStatus.status === 'resolved');

  const banMissing = ownerUserBanDecision(undefined);
  const banOwner = ownerUserBanDecision({ role: 'OWNER', isBanned: false });
  const banOn = ownerUserBanDecision({ role: 'USER', isBanned: false });
  const banOff = ownerUserBanDecision({ role: 'USER', isBanned: true });
  const banUndef = ownerUserBanDecision({ role: 'USER' });
  check('owner user ban: missing/OWNER 400 Arabic, toggle both ways',
    !banMissing.ok && banMissing.status === 400
    && banMissing.error === 'لا يمكن حظر المالك أو مستخدم غير موجود'
    && !banOwner.ok && banOwner.status === 400
    && banOn.ok && banOn.nextIsBanned === true
    && banOff.ok && banOff.nextIsBanned === false
    && banUndef.ok && banUndef.nextIsBanned === true);

  let antiKickCalls = 0;
  let presentCalls = 0;
  const kickBase = {
    isManager: true, targetExists: true, targetRole: 'USER', targetId: '1002',
    roomOwnerId: '1001', actorId: '1001', actorIsPlatformOwner: false,
    targetAntiKick: () => { antiKickCalls++; return false; },
    targetPresent: () => { presentCalls++; return true; },
  };
  const kickForbidden = roomKickDecision({ ...kickBase, isManager: false });
  check('room kick: non-manager 403 RBAC, thunks untouched',
    !kickForbidden.ok && kickForbidden.status === 403 && kickForbidden.code === 'RBAC_FORBIDDEN'
    && kickForbidden.error === 'ليست لديك صلاحية لهذا الإجراء'
    && antiKickCalls === 0 && presentCalls === 0);
  const kickProtected = [
    { targetExists: false, targetRole: undefined },
    { targetRole: 'OWNER' },
    { targetId: '1001' },
    { actorId: '1002' },
  ].map((patch) => roomKickDecision({ ...kickBase, ...patch }));
  check('room kick: missing/OWNER/room-owner/self 400 Arabic, thunks untouched',
    kickProtected.every((d) => !d.ok && d.status === 400
      && d.error === 'لا يمكن طرد مالك الغرفة أو المالك' && !d.code)
    && antiKickCalls === 0 && presentCalls === 0);
  const kickAnti = roomKickDecision({
    ...kickBase, targetAntiKick: () => { antiKickCalls++; return true; },
  });
  check('room kick: SVIP anti-kick 403 Arabic, presence not evaluated',
    !kickAnti.ok && kickAnti.status === 403
    && kickAnti.error === 'هذا العضو محمي بامتياز SVIP «ممنوع الطرد»'
    && antiKickCalls === 1 && presentCalls === 0);
  const kickOwnerActor = roomKickDecision({
    ...kickBase, actorIsPlatformOwner: true,
    targetAntiKick: () => { antiKickCalls++; return true; },
  });
  check('room kick: platform owner passes anti-kick, thunk still ran (ensureSvip)',
    kickOwnerActor.ok && antiKickCalls === 2 && presentCalls === 1);
  const kickAbsent = roomKickDecision({ ...kickBase, targetPresent: () => false });
  check('room kick: absent target 400 Arabic; present target ok',
    !kickAbsent.ok && kickAbsent.status === 400
    && kickAbsent.error === 'المستخدم ليس داخل الغرفة الآن'
    && roomKickDecision(kickBase).ok);

  const banBase = {
    canManage: true, targetExists: true, targetRole: 'USER', targetId: '1002',
    roomOwnerId: '1001', bannedUserIds: ['1003'] as string[] | undefined,
  };
  const roomBanForbidden = roomBanDecision({ ...banBase, canManage: false });
  const roomBanProtected = [
    { targetExists: false, targetRole: undefined },
    { targetRole: 'OWNER' },
    { targetId: '1001' },
  ].map((patch) => roomBanDecision({ ...banBase, ...patch }));
  const roomBanOn = roomBanDecision(banBase);
  const roomBanOff = roomBanDecision({ ...banBase, bannedUserIds: ['1002', '1003'] });
  const roomBanFresh = roomBanDecision({ ...banBase, bannedUserIds: undefined });
  check('room ban: gate/protected errors verbatim, toggle list + action',
    !roomBanForbidden.ok && roomBanForbidden.status === 403
    && roomBanForbidden.code === 'RBAC_FORBIDDEN'
    && roomBanProtected.every((d) => !d.ok && d.status === 400
      && d.error === 'لا يمكن حظر صاحب الغرفة أو مالك المنصة')
    && roomBanOn.ok && !roomBanOn.exists && roomBanOn.action === 'room-ban'
    && JSON.stringify(roomBanOn.nextBannedUserIds) === JSON.stringify(['1003', '1002'])
    && roomBanOff.ok && roomBanOff.exists && roomBanOff.action === 'room-unban'
    && JSON.stringify(roomBanOff.nextBannedUserIds) === JSON.stringify(['1003'])
    && roomBanFresh.ok && JSON.stringify(roomBanFresh.nextBannedUserIds) === JSON.stringify(['1002']));

  const reports = [
    { id: 'r1', reporterId: '1009', reporterName: 'مبلّغ', targetId: '1002', targetName: 'هدف', roomTitle: 'غرفة', status: 'pending', category: 'abuse', severity: 40, createdAt: 2 },
    { id: 'r2', reporterId: '1002', reporterName: 'هدف', targetId: '1007', targetName: 'آخر', roomTitle: 'غرفة2', status: 'pending', category: 'spam', severity: 20, createdAt: 3 },
  ] as unknown as ReportRecord[];
  const anonymized = anonymizeReportsForDeletedUser(reports, '1002', 'deleted-account', 'مستخدم محذوف');
  check('anonymize reports: target scrubbed, others + originals untouched',
    anonymized[0].targetId === 'deleted-account' && anonymized[0].targetName === 'مستخدم محذوف'
    && anonymized[0].roomTitle === '' && anonymized[0].reporterId === '1009'
    && anonymized[1] === reports[1] && reports[0].targetId === '1002');

  const sorted = sortReportsForOwner([
    { id: 'a', status: 'resolved', category: 'inappropriate', severity: 50, createdAt: 9 },
    { id: 'b', status: 'pending', category: 'spam', severity: 20, createdAt: 8 },
    { id: 'c', status: 'pending', category: 'abuse', severity: 40, createdAt: 1 },
    { id: 'd', status: 'pending', category: 'abuse', severity: 40, createdAt: 5 },
  ] as unknown as ReportRecord[]);
  check('categories/severity ordering: pending, severity, newest',
    sorted.map((r) => r.id).join(',') === 'd,c,b,a'
    && severityForCategory('inappropriate') > severityForCategory('other')
    && normalizeReportCategory(undefined) === 'other'
    && normalizeReportCategory('nonsense') === null);

  const serverTs = read('server.ts');
  check('wiring: push dispatched to PRIMARY_ADMIN_ID only, decisions used',
    serverTs.includes('createOpsAlertPushDispatcher({')
    && serverTs.includes('ownerId: PRIMARY_ADMIN_ID')
    && serverTs.includes('opsAlertPush.dispatch(fired)')
    && serverTs.includes('push: opsAlertPush.snapshot()')
    && serverTs.includes('roomKickDecision({')
    && serverTs.includes('roomBanDecision({')
    && serverTs.includes('reportResolutionDecision(report, req.body?.status)')
    && serverTs.includes('ownerUserBanDecision(target)')
    && serverTs.includes('anonymizeReportsForDeletedUser('));
  check('wiring: moved Arabic messages not duplicated in server.ts',
    !serverTs.includes('لا يمكن طرد مالك الغرفة أو المالك')
    && !serverTs.includes('لا يمكن حظر صاحب الغرفة أو مالك المنصة')
    && !serverTs.includes('لا يمكن حظر المالك أو مستخدم غير موجود')
    && !serverTs.includes('البلاغ غير موجود')
    && read('src/components/OwnerMetricsCard.tsx').includes('Web Push غير مهيأ'));
}

// ---------- 3) live server (no VAPID, then VAPID + owner opt-out) ----------
async function startServer(extraEnv: Record<string, string> = {}) {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL',
    'BACKUP_WEBHOOK_SECRET', 'ALERT_WEBHOOK_URL', 'LEDGER_RELATIONAL_MIRROR',
    'OPS_ALERT_SERVER_ERRORS_5M', 'OPS_ALERT_AVG_LATENCY_MS_5M',
    'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice29.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
    OPS_ALERT_WS_DISCONNECTS_5M: '3',
  }, extraEnv);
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
  console.log('live server: moderation decisions + alert push gating');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice29-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    // Phase A: VAPID unconfigured.
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice29.test', password: 'owner-pass-123',
    });
    const ownerToken = String(ownerLogin.json.token || '');
    check('owner login works', ownerLogin.status === 200 && Boolean(ownerToken));

    const mk = async (name: string, email: string) => {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name, email, password: 'slice29-user-pass',
      });
      if (!reg.json.token) throw new Error(`register ${email} failed: ${JSON.stringify(reg.json)}`);
      return { id: String(reg.json.user.id), token: String(reg.json.token) };
    };
    const reporter = await mk('مبلّغ الشريحة', 'reporter@slice29.test');
    const target = await mk('هدف الشريحة', 'target@slice29.test');
    const roomOwner = await mk('مالك غرفة الشريحة', 'room@slice29.test');
    const guest = await mk('ضيف الشريحة', 'guest@slice29.test');

    const ownerSub = await api('POST', '/api/push/subscriptions', ownerToken, {
      endpoint: 'https://push.example.com/owner29',
      keys: (() => { const k = subscriptionKeys(); return { p256dh: k.p256dh, auth: k.auth }; })(),
      expirationTime: null,
    });
    const userSub = await api('POST', '/api/push/subscriptions', reporter.token, {
      endpoint: 'https://push.example.com/reporter29',
      keys: (() => { const k = subscriptionKeys(); return { p256dh: k.p256dh, auth: k.auth }; })(),
      expirationTime: null,
    });
    check('subscriptions stored, sending not implemented without VAPID',
      ownerSub.status === 201 && userSub.status === 201
      && ownerSub.json.sendingImplemented === false);

    // Reports + owner resolution through the extracted decisions.
    const abuse = await api('POST', '/api/reports', reporter.token,
      { targetId: target.id, category: 'abuse', reason: 'إساءة في الغرفة' });
    const spam = await api('POST', '/api/reports', guest.token,
      { targetId: target.id, category: 'spam', reason: 'رسائل مزعجة' });
    const queue = await api('GET', '/api/admin/moderation', ownerToken);
    check('owner queue severity-ordered live',
      queue.status === 200
      && queue.json.reports[0].id === abuse.json.report.id
      && queue.json.reports[1].id === spam.json.report.id);
    const dismiss = await api('POST', `/api/system/reports/${abuse.json.report.id}`, ownerToken,
      { status: 'dismissed' });
    const resolveDefault = await api('POST', `/api/system/reports/${spam.json.report.id}`, ownerToken,
      { status: 'whatever' });
    const queueAfter = await api('GET', '/api/admin/moderation', ownerToken);
    const statusById = new Map((queueAfter.json.reports as any[]).map((r) => [r.id, r.status]));
    check('report dismiss explicit + unknown status resolves (verbatim)',
      dismiss.status === 200 && resolveDefault.status === 200
      && statusById.get(abuse.json.report.id) === 'dismissed'
      && statusById.get(spam.json.report.id) === 'resolved');
    const missingReport = await api('POST', '/api/system/reports/rep-ghost', ownerToken, {});
    check('missing report 404 Arabic live',
      missingReport.status === 404 && missingReport.json.error === 'البلاغ غير موجود');
    const nonOwnerQueue = await api('GET', '/api/admin/moderation', reporter.token);
    check('moderation queue owner-only live', nonOwnerQueue.status === 403);

    // Room kick/ban decisions live.
    const roomRes = await api('POST', '/api/rooms/create', roomOwner.token, { title: 'غرفة إشراف الشريحة 29' });
    const room = roomRes.json.room;
    const roomId = String(room.id);
    const seatNumber = room.seats[1].seatNumber;
    const sit = await api('POST', `/api/rooms/${roomId}/seat`, guest.token, { seatNumber });
    check('guest seated live', sit.status === 200, `status=${sit.status}`);
    const kickForbidden = await api('POST', `/api/rooms/${roomId}/kick`, reporter.token, { userId: guest.id });
    check('non-manager kick 403 RBAC live',
      kickForbidden.status === 403 && kickForbidden.json.code === 'RBAC_FORBIDDEN');
    const kickSelf = await api('POST', `/api/rooms/${roomId}/kick`, roomOwner.token, { userId: roomOwner.id });
    check('kick room owner/self 400 Arabic live',
      kickSelf.status === 400 && kickSelf.json.error === 'لا يمكن طرد مالك الغرفة أو المالك');
    const banGuest = await api('POST', `/api/rooms/${roomId}/ban`, roomOwner.token, { userId: guest.id });
    const unbanGuest = await api('POST', `/api/rooms/${roomId}/ban`, roomOwner.token, { userId: guest.id });
    check('room ban toggles on then off live',
      banGuest.status === 200 && (banGuest.json.room.bannedUserIds || []).includes(guest.id)
      && unbanGuest.status === 200 && !(unbanGuest.json.room.bannedUserIds || []).includes(guest.id));
    const banOwnerTarget = await api('POST', `/api/rooms/${roomId}/ban`, roomOwner.token, { userId: '900' });
    check('room ban platform owner 400 Arabic live',
      banOwnerTarget.status === 400 && banOwnerTarget.json.error === 'لا يمكن حظر صاحب الغرفة أو مالك المنصة');
    const sitAgain = await api('POST', `/api/rooms/${roomId}/seat`, guest.token, { seatNumber });
    const kickGuest = await api('POST', `/api/rooms/${roomId}/kick`, roomOwner.token, { userId: guest.id });
    const kickAbsent = await api('POST', `/api/rooms/${roomId}/kick`, roomOwner.token, { userId: guest.id });
    check('kick present guest ok, absent guest 400 Arabic live',
      sitAgain.status === 200 && kickGuest.status === 200
      && kickAbsent.status === 400 && kickAbsent.json.error === 'المستخدم ليس داخل الغرفة الآن',
      `sit=${sitAgain.status} kick=${kickGuest.status} absent=${kickAbsent.status}`);

    // Owner account ban toggle live.
    const banTarget = await api('POST', '/api/system/user/ban', ownerToken, { userId: target.id });
    const bannedUser = (banTarget.json.state.users as any[]).find((u) => u.id === target.id);
    const banOwner = await api('POST', '/api/system/user/ban', ownerToken, { userId: '900' });
    const unbanTarget = await api('POST', '/api/system/user/ban', ownerToken, { userId: target.id });
    const unbannedUser = (unbanTarget.json.state.users as any[]).find((u) => u.id === target.id);
    check('owner ban toggle live, owner account protected 400 Arabic',
      banTarget.status === 200 && bannedUser.isBanned === true
      && banOwner.status === 400 && banOwner.json.error === 'لا يمكن حظر المالك أو مستخدم غير موجود'
      && unbanTarget.status === 200 && unbannedUser.isBanned === false);

    // Alert crossing without VAPID: in-app only, push honestly idle.
    const ownerAlerts = async () => {
      const res = await api('GET', '/api/notifications', ownerToken);
      return ((res.json.notifications || []) as any[]).filter((n) => n.kind === 'owner_ops_alert');
    };
    check('no owner alert before threshold', (await ownerAlerts()).length === 0);
    await connectAndCloseWs();
    await connectAndCloseWs();
    await connectAndCloseWs();
    await sleep(700);
    const alertsA = await ownerAlerts();
    const metricsA = await api('GET', '/api/ops/metrics', ownerToken);
    const pushA = metricsA.json.alerts?.push;
    check('no VAPID live: in-app owner alert once, push configured=false attempted=0',
      alertsA.length === 1 && pushA?.configured === false && pushA?.ownerOnly === true
      && pushA?.lastAttempt?.alerts === 1 && pushA?.lastAttempt?.attempted === 0
      && pushA?.lastAttempt?.delivered === 0,
      JSON.stringify(pushA));
    const attemptAtA = pushA?.lastAttempt?.at;
    await connectAndCloseWs();
    await connectAndCloseWs();
    await sleep(700);
    const metricsA2 = await api('GET', '/api/ops/metrics', ownerToken);
    check('cooldown live: no repeat alert, no extra push attempt',
      (await ownerAlerts()).length === 1
      && metricsA2.json.alerts?.push?.lastAttempt?.at === attemptAtA);
    const reporterNotifs = await api('GET', '/api/notifications', reporter.token);
    check('non-owner received no ops alert live',
      ((reporterNotifs.json.notifications || []) as any[]).every((n) => n.kind !== 'owner_ops_alert'));
    check('phase A: no server errors in log',
      !/\[api-error\]|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
    await stopServer();

    // Phase B: VAPID configured, owner subscription exists (phase A),
    // but owner notifications are off -> attempted 0, in-app still fires.
    const { pub, priv } = vapidKeys();
    await startServer({
      VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv,
      VAPID_SUBJECT: 'mailto:owner@slice29.test',
    });
    const ownerLoginB = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice29.test', password: 'owner-pass-123',
    });
    const ownerTokenB = String(ownerLoginB.json.token || '');
    const configB = await api('GET', '/api/push/config');
    const subsB = await api('GET', '/api/push/subscriptions', ownerTokenB);
    check('phase B: VAPID configured, owner subscription persisted',
      configB.json.enabled === true && configB.json.publicKey === pub
      && !JSON.stringify(configB.json).includes(priv)
      && subsB.json.sendingImplemented === true
      && subsB.json.subscriptions.length === 1);
    const optOut = await api('PATCH', '/api/user/settings', ownerTokenB, { notificationsEnabled: false });
    check('owner notifications opt-out saved', optOut.status === 200
      && optOut.json.settings.notificationsEnabled === false);
    const ownerAlertsB = async () => {
      const res = await api('GET', '/api/notifications', ownerTokenB);
      return ((res.json.notifications || []) as any[]).filter((n) => n.kind === 'owner_ops_alert');
    };
    const beforeB = (await ownerAlertsB()).length;
    await connectAndCloseWs();
    await connectAndCloseWs();
    await connectAndCloseWs();
    await sleep(800);
    const metricsB = await api('GET', '/api/ops/metrics', ownerTokenB);
    const pushB = metricsB.json.alerts?.push;
    check('VAPID + opt-out live: in-app alert fires, push attempted=0 delivered=0',
      (await ownerAlertsB()).length === beforeB + 1
      && pushB?.configured === true
      && pushB?.lastAttempt?.attempted === 0
      && pushB?.lastAttempt?.delivered === 0,
      JSON.stringify(pushB));
    await connectAndCloseWs();
    await sleep(600);
    check('phase B cooldown: still one new alert',
      (await ownerAlertsB()).length === beforeB + 1);
    await api('PATCH', '/api/user/settings', ownerTokenB, { notificationsEnabled: true });
    check('phase B: no server errors in log',
      !/\[api-error\]|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
    await stopServer();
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
  await pushUnitTests();
  moderationUnitTests();
  await liveTests();
  console.log(`\nslice29: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
