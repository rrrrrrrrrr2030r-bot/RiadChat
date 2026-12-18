// Slice 19 verification: (1) client Web Push flow (src/utils/webPush.ts)
// with fake browser env — unsupported / server-disabled / denied /
// subscribe+save / rollback on server failure / unsubscribe;
// (2) public/push-sw.js handlers in a vm with a fake service-worker
// scope — Arabic notification, generic fallback, click focuses/opens;
// (3) economy settings module extracted unchanged; (4) live local server:
// push config honest without/with VAPID, subscription save/list/delete
// through the same endpoints the client calls.
// Run: bun x tsx scripts/slice19-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';
import {
  disablePush,
  enablePush,
  getPushUiState,
  urlBase64ToUint8Array,
  type PushEnv,
  type PushSubscriptionLike,
} from '../src/utils/webPush.ts';
import {
  DEFAULT_RECHARGE_SETTINGS,
  FREE_REWARDS_OFF_MSG,
  ensureEconomySettings,
  ensureRechargeSettings,
  freeRewardsEnabled,
} from '../server/economy.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3239;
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
const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// ---------- 1) client flow with fake env ----------
function fakeEnv(opts: {
  supported?: boolean;
  permission?: NotificationPermission;
  requestResult?: NotificationPermission;
  config?: { enabled: boolean; publicKey: string | null };
  existing?: PushSubscriptionLike | null;
  postStatus?: number;
  deleteStatus?: number;
  hasRegistration?: boolean;
}) {
  const calls: string[] = [];
  let current: PushSubscriptionLike | null = opts.existing ?? null;
  const makeSub = (): PushSubscriptionLike => ({
    endpoint: 'https://push.example.test/sub/1',
    unsubscribe: async () => { calls.push('local-unsubscribe'); current = null; return true; },
    toJSON: () => ({ endpoint: 'https://push.example.test/sub/1', keys: { p256dh: 'x', auth: 'y' } }),
  });
  const env: PushEnv = {
    supported: opts.supported !== false,
    permission: () => opts.permission ?? 'default',
    requestPermission: async () => { calls.push('request-permission'); return opts.requestResult ?? 'granted'; },
    getRegistration: async () =>
      opts.hasRegistration === false
        ? undefined
        : {
            pushManager: {
              getSubscription: async () => current,
              subscribe: async (o) => {
                calls.push(`subscribe:${o.userVisibleOnly}:${o.applicationServerKey.length}`);
                current = makeSub();
                return current;
              },
            },
          },
    fetchFn: async (url, init) => {
      calls.push(`${init?.method || 'GET'} ${url}`);
      if (url.endsWith('/api/push/config')) return jsonRes(200, opts.config ?? { enabled: true, publicKey: 'BPublicKeyForTest_1234567890' });
      if (init?.method === 'POST') return jsonRes(opts.postStatus ?? 201, opts.postStatus && opts.postStatus >= 400 ? { error: 'رفض الخادم الاشتراك' } : { ok: true });
      if (init?.method === 'DELETE') return jsonRes(opts.deleteStatus ?? 200, opts.deleteStatus === 404 ? { error: 'غير موجود' } : { ok: true });
      return jsonRes(404, {});
    },
  };
  return { env, calls, get current() { return current; } };
}

async function clientTests() {
  console.log('client web push flow');
  check('urlBase64 decode', Buffer.from(urlBase64ToUint8Array('SGVsbG8td29ybGQ')).toString() === 'Hello-world');

  const unsupported = fakeEnv({ supported: false });
  check('unsupported state', (await getPushUiState(unsupported.env)) === 'unsupported');
  check('unsupported enable does nothing', (await enablePush(unsupported.env)) === 'unsupported' && unsupported.calls.length === 0);

  const disabled = fakeEnv({ config: { enabled: false, publicKey: null } });
  check('server-disabled state', (await getPushUiState(disabled.env)) === 'server-disabled');
  check('server-disabled never subscribes', (await enablePush(disabled.env)) === 'server-disabled' && !disabled.calls.some((c) => c.startsWith('subscribe')));

  const denied = fakeEnv({ permission: 'denied' });
  check('denied state', (await getPushUiState(denied.env)) === 'denied');
  const deniedOnRequest = fakeEnv({ permission: 'default', requestResult: 'denied' });
  check('denied on request', (await enablePush(deniedOnRequest.env)) === 'denied' && !deniedOnRequest.calls.some((c) => c.startsWith('subscribe')));

  const noSw = fakeEnv({ permission: 'granted', hasRegistration: false });
  check('no service worker state', (await getPushUiState(noSw.env)) === 'no-service-worker');

  const happy = fakeEnv({ permission: 'default', requestResult: 'granted' });
  check('unsubscribed before enable', (await getPushUiState(happy.env)) === 'unsubscribed');
  check('enable subscribes + saves', (await enablePush(happy.env)) === 'subscribed'
    && happy.calls.includes('request-permission')
    && happy.calls.some((c) => c.startsWith('subscribe:true:'))
    && happy.calls.includes('POST /api/push/subscriptions'));
  check('subscribed state after enable', (await getPushUiState(happy.env)) === 'subscribed');
  check('disable deletes server + local', (await disablePush(happy.env)) === 'unsubscribed'
    && happy.calls.includes('DELETE /api/push/subscriptions')
    && happy.calls.includes('local-unsubscribe') && happy.current === null);

  const rollback = fakeEnv({ permission: 'granted', postStatus: 409 });
  let rollbackError = '';
  try { await enablePush(rollback.env); } catch (e) { rollbackError = e instanceof Error ? e.message : ''; }
  check('server failure rolls back local subscription', rollbackError === 'رفض الخادم الاشتراك'
    && rollback.calls.includes('local-unsubscribe') && rollback.current === null);

  const existingSub: PushSubscriptionLike = {
    endpoint: 'https://push.example.test/sub/9',
    unsubscribe: async () => true,
    toJSON: () => ({ endpoint: 'https://push.example.test/sub/9', keys: {} }),
  };
  const gone = fakeEnv({ permission: 'granted', existing: existingSub, deleteStatus: 404 });
  check('disable tolerates server 404', (await disablePush(gone.env)) === 'unsubscribed');
}

// ---------- 2) service worker handler ----------
async function swTests() {
  console.log('push service worker');
  const code = fs.readFileSync(path.join(root, 'public/push-sw.js'), 'utf8');
  const listeners: Record<string, (e: unknown) => void> = {};
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  let focused = false;
  let opened = '';
  let navigated = '';
  const scope = {
    location: { origin: 'https://riadchat.example' },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); },
    },
    clients: {
      matchAll: async () => [{
        url: 'https://riadchat.example/',
        focus: async () => { focused = true; },
        navigate: async (u: string) => { navigated = u; },
      }],
      openWindow: async (u: string) => { opened = u; },
    },
    addEventListener: (name: string, fn: (e: unknown) => void) => { listeners[name] = fn; },
  };
  vm.runInNewContext(code, { self: scope, URL, console });
  check('push + click listeners registered', Boolean(listeners.push && listeners.notificationclick));

  let waited: Promise<unknown> | null = null;
  listeners.push({
    data: { json: () => ({ title: 'طلب انضمام جديد لعائلتك', body: 'سارة طلبت الانضمام', url: '/', tag: 'family_join_request' }) },
    waitUntil: (p: Promise<unknown>) => { waited = p; },
  });
  await waited;
  check('arabic notification shown rtl', shown.length === 1 && shown[0].title.includes('طلب انضمام')
    && shown[0].options.dir === 'rtl' && shown[0].options.lang === 'ar'
    && (shown[0].options.data as { url: string }).url === '/');

  listeners.push({ data: { json: () => { throw new Error('bad'); } }, waitUntil: (p: Promise<unknown>) => { waited = p; } });
  await waited;
  check('invalid payload shows generic arabic notice', shown.length === 2 && shown[1].title === 'رياض شات');

  listeners.push({ data: { json: () => ({ title: 'x', body: 'y', url: '//evil.example/phish' }) }, waitUntil: (p: Promise<unknown>) => { waited = p; } });
  await waited;
  check('external url in payload neutralized to /', (shown[2].options.data as { url: string }).url === '/');

  let closed = false;
  listeners.notificationclick({
    notification: { close: () => { closed = true; }, data: { url: '/?tab=rooms' } },
    waitUntil: (p: Promise<unknown>) => { waited = p; },
  });
  await waited;
  check('click closes + focuses + navigates existing window', closed && focused && navigated === '/?tab=rooms' && opened === '');
}

// ---------- 3) economy module ----------
function economyTests() {
  console.log('economy module');
  const state: Record<string, unknown> = {};
  check('free rewards default off', freeRewardsEnabled(state as never) === false);
  check('off message is the paid-recharge arabic text', FREE_REWARDS_OFF_MSG.includes('الشحن'));
  const on = { economySettings: { freeRewardsEnabled: true } };
  check('owner-enabled stays on', ensureEconomySettings(on).freeRewardsEnabled === true);
  const junk = { economySettings: { freeRewardsEnabled: 'yes' as never } };
  check('non-boolean coerced off', ensureEconomySettings(junk).freeRewardsEnabled === false);
  const fresh: Record<string, unknown> = {};
  const cfg = ensureRechargeSettings(fresh as never);
  check('default recharge packages', cfg.packages.length === 6 && cfg.diamondExchangeRate === 15_000 && cfg.agents.length === 0);
  cfg.packages.push({ id: 'x', gold: 1, usd: 1, active: true });
  check('defaults not mutated by caller', DEFAULT_RECHARGE_SETTINGS.packages.length === 6);
  const broken = { rechargeSettings: { diamondExchangeRate: -5, packages: [], agents: 'no' as never, rechargeUrl: 7 as never } };
  const fixed = ensureRechargeSettings(broken as never);
  check('broken recharge settings repaired', fixed.diamondExchangeRate === 15_000 && fixed.packages.length === 6
    && Array.isArray(fixed.agents) && fixed.rechargeUrl === '');
}

// ---------- 4) live server ----------
async function startServer(extraEnv: Record<string, string> = {}) {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'LEDGER_RELATIONAL_MIRROR',
    'VOICE_SFU_ENABLED', 'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET',
    'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice19.test',
    PRIMARY_ADMIN_PASSWORD: 'slice19-owner-pass',
    ALLOW_OTP_PREVIEW: 'true',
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
  console.log('live server push endpoints');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice19-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const cfgOff = await api('GET', '/api/push/config');
    check('config honest disabled without VAPID', cfgOff.json.enabled === false && !cfgOff.json.publicKey);
    await stopServer();

    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = privateKey.export({ format: 'jwk' }) as { x: string; y: string; d: string };
    const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
    await startServer({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: jwk.d, VAPID_SUBJECT: 'mailto:owner@slice19.test' });
    const cfgOn = await api('GET', '/api/push/config');
    check('config enabled with public key only', cfgOn.json.enabled === true && cfgOn.json.publicKey === pub
      && !JSON.stringify(cfgOn.json).includes(jwk.d));

    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مختبر إشعارات', email: 'push@slice19.test', password: 'slice19-user-pass',
    });
    const token = String(reg.json.token || '');
    check('registered test user', Boolean(token), JSON.stringify(reg.json).slice(0, 200));

    const subKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const subJwk = subKeys.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    const subscription = {
      endpoint: 'https://push.example.test/sub/live-1',
      expirationTime: null,
      keys: {
        p256dh: Buffer.concat([Buffer.from([4]), Buffer.from(subJwk.x, 'base64url'), Buffer.from(subJwk.y, 'base64url')]).toString('base64url'),
        auth: crypto.randomBytes(16).toString('base64url'),
      },
    };
    const saved = await api('POST', '/api/push/subscriptions', token, { subscription });
    check('client-shaped subscription saved', saved.status === 201 && saved.json.sendingImplemented === true);
    const listed = await api('GET', '/api/push/subscriptions', token);
    check('subscription listed without keys', Array.isArray(listed.json.subscriptions)
      && (listed.json.subscriptions as unknown[]).length === 1
      && !JSON.stringify(listed.json).includes(subscription.keys.auth));
    const anon = await api('GET', '/api/push/subscriptions');
    check('anonymous cannot list subscriptions', anon.status === 401);
    const removed = await api('DELETE', '/api/push/subscriptions', token, { endpoint: subscription.endpoint });
    const listedAfter = await api('GET', '/api/push/subscriptions', token);
    check('unsubscribe removes record', removed.status === 200
      && (listedAfter.json.subscriptions as unknown[]).length === 0);
    check('no server errors in log', !/Error:|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData && fs.existsSync(stash)) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }
}

await clientTests();
await swTests();
economyTests();
await liveTests();
console.log(`\nslice19: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
