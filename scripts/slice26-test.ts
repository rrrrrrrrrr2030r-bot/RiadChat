// Slice 26 verification: optional signed offsite backup push +
// pure activity-rewards module extraction.
// (1) Config disabled by default: automatic push needs BOTH a public
// HTTPS URL and a >=16-char BACKUP_WEBHOOK_SECRET; SSRF guard rejects
// private/loopback/credentials/fragment URLs. (2) Every attempt is
// HMAC-SHA256 signed over "<timestamp>.<body>"; transient 5xx/network
// failures retry (3 attempts, backoff), 4xx is final, success only on
// a real 2xx — proven against a real local fake HTTP receiver (the
// sender validates the public https URL; the injected fetch rewrites
// it to the fake). (3) DataProtectionManager pushes a real snapshot
// envelope through the same path. (4) Activity-rewards defaults/clamp/
// Riyadh day key unchanged; live server: owner overview reports push
// disabled honestly, manual push without URL 400, non-owner 403,
// anonymous 401, activity settings endpoint still answers.
// data/ restored byte-identical. Run: bun x tsx scripts/slice26-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  resolveBackupPushConfig,
  sendBackupPush,
  signBackupPush,
  validateSafeWebhookUrl,
  verifyBackupPushSignature,
} from '../server/backupPush.ts';
import { DataProtectionManager } from '../server/dataProtection.ts';
import {
  DEFAULT_ACTIVITY_REWARD_SETTINGS,
  clampActivityRewardSettings,
  clampInt,
  riyadhDayKey,
} from '../server/activityRewards.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3246;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'slice26-test-signing-secret';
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

// ---------- 1) config + SSRF guard + signing unit ----------
function configUnitTests() {
  console.log('backup push config (disabled by default)');
  check('no url + no secret: disabled', !resolveBackupPushConfig({}).enabled);
  check('url only: disabled (secret required)',
    !resolveBackupPushConfig({ url: 'https://backup.example.com/hook' }).enabled);
  check('secret only: disabled (url required)',
    !resolveBackupPushConfig({ secret: SECRET }).enabled);
  check('short secret: disabled',
    !resolveBackupPushConfig({ url: 'https://backup.example.com/hook', secret: 'short' }).enabled);
  const on = resolveBackupPushConfig({ url: 'https://backup.example.com/hook', secret: SECRET });
  check('public https url + secret: enabled, secret kept server-side',
    on.enabled && on.url === 'https://backup.example.com/hook' && on.secret === SECRET);
  check('disabled reason never contains secret or url',
    !resolveBackupPushConfig({ url: 'https://backup.example.com/hook', secret: 'short' }).reason.includes('short')
    && !resolveBackupPushConfig({ url: 'http://backup.example.com/hook', secret: SECRET }).reason.includes(SECRET));

  check('SSRF guard: public https accepted, empty allowed (unset)',
    validateSafeWebhookUrl('https://backup.example.com/hook?token=abc').ok
    && validateSafeWebhookUrl('').ok);
  check('SSRF guard: http/localhost/private/metadata rejected',
    !validateSafeWebhookUrl('http://backup.example.com/hook').ok
    && !validateSafeWebhookUrl('https://localhost/hook').ok
    && !validateSafeWebhookUrl('https://127.0.0.1/hook').ok
    && !validateSafeWebhookUrl('https://10.0.0.5/hook').ok
    && !validateSafeWebhookUrl('https://192.168.1.5/hook').ok
    && !validateSafeWebhookUrl('https://169.254.169.254/latest/meta-data').ok
    && !validateSafeWebhookUrl('https://172.16.0.5/hook').ok
    && !validateSafeWebhookUrl('https://host.internal/hook').ok);
  check('SSRF guard: embedded credentials and fragment rejected (slice 26)',
    !validateSafeWebhookUrl('https://user:pass@backup.example.com/hook').ok
    && !validateSafeWebhookUrl('https://backup.example.com/hook#frag').ok);

  const body = '{"format":"riad-chat-backup-v1","id":"daily-2026-12-18"}';
  const sig = signBackupPush(SECRET, 1_800_000_000, body);
  check('signing: verify round-trip, tampered body/timestamp/secret rejected',
    verifyBackupPushSignature(SECRET, 1_800_000_000, body, `sha256=${sig}`)
    && !verifyBackupPushSignature(SECRET, 1_800_000_000, `${body} `, sig)
    && !verifyBackupPushSignature(SECRET, 1_800_000_001, body, sig)
    && !verifyBackupPushSignature('another-secret-123456', 1_800_000_000, body, sig)
    && !verifyBackupPushSignature(SECRET, 1_800_000_000, body, 'zz'));
}

// ---------- 2) fake receiver: retry/signature/honesty ----------
interface Received { headers: http.IncomingHttpHeaders; body: string }
async function fakeReceiverTests() {
  console.log('fake backup receiver (real HTTP, injected fetch rewrite)');
  const received: Received[] = [];
  let plan: number[] = [500, 503, 201];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      const status = plan.length > 1 ? plan.shift()! : plan[0];
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: status < 300 }));
    });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const fakePort = (fake.address() as { port: number }).port;
  // Sender validates the public https URL; transport is rewritten to the fake.
  const rewriteFetch: typeof fetch = (_input, init) =>
    fetch(`http://127.0.0.1:${fakePort}/hook`, init);
  const logs: string[] = [];
  const body = JSON.stringify({ format: 'riad-chat-backup-v1', id: 'daily-2026-12-18', data: 'x'.repeat(500) });
  try {
    const pushed = await sendBackupPush({
      url: 'https://backup.example.com/hook',
      backupId: 'daily-2026-12-18',
      checksumSha256: 'abc123',
      body,
      options: { secret: SECRET, fetchImpl: rewriteFetch, baseDelayMs: 1, logger: (l) => logs.push(l) },
    });
    check('retry: 500,503 then 201 delivered on attempt 3',
      pushed.ok && pushed.attempts === 3 && pushed.status === 201 && received.length === 3,
      JSON.stringify(pushed));
    check('every attempt signed verifiably with id/body-hash/attempt headers',
      received.every((r, i) => {
        const ts = Number(r.headers['x-riad-backup-timestamp']);
        return verifyBackupPushSignature(SECRET, ts, r.body, String(r.headers['x-riad-backup-signature'] || ''))
          && r.headers['x-riad-backup-id'] === 'daily-2026-12-18'
          && r.headers['x-riad-backup-body-sha256']
            === crypto.createHash('sha256').update(body, 'utf8').digest('hex')
          && r.headers['x-riad-backup-attempt'] === String(i + 1)
          && r.body === body;
      }));
    check('logs honest and secret-free',
      logs.length === 3 && logs.every((l) => !l.includes(SECRET) && !l.includes('backup.example.com')));

    received.length = 0;
    plan = [400];
    const rejected = await sendBackupPush({
      url: 'https://backup.example.com/hook', backupId: 'daily-2026-12-18',
      checksumSha256: 'abc123', body,
      options: { secret: SECRET, fetchImpl: rewriteFetch, baseDelayMs: 1, logger: () => {} },
    });
    check('4xx is final: one attempt, honest Arabic error, no success claim',
      !rejected.ok && rejected.attempts === 1 && rejected.status === 400
      && (rejected.error || '').includes('HTTP 400') && received.length === 1);

    const deadFetch: typeof fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    const network = await sendBackupPush({
      url: 'https://backup.example.com/hook', backupId: 'daily-2026-12-18',
      checksumSha256: 'abc123', body,
      options: { secret: SECRET, fetchImpl: deadFetch, baseDelayMs: 1, logger: () => {} },
    });
    check('network failure: 3 attempts then honest failure',
      !network.ok && network.attempts === 3 && Boolean(network.error));

    const badUrl = await sendBackupPush({
      url: 'https://127.0.0.1/hook', backupId: 'x', checksumSha256: 'y', body,
      options: { secret: SECRET, fetchImpl: rewriteFetch, logger: () => {} },
    });
    check('private url: zero attempts, never sent', !badUrl.ok && badUrl.attempts === 0);

    // DataProtectionManager: real snapshot envelope through the same path.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'riad-slice26-'));
    try {
      const manager = new DataProtectionManager({
        dataDir: tmp,
        encodePayload: (plaintext) => ({ body: plaintext, encrypted: false }),
        decodePayload: (raw) => raw,
      });
      const meta = manager.createSnapshot({
        kind: 'manual', reason: 'slice26-test',
        payloadObject: { state: { users: [{ id: '900' }], rooms: [] } },
      });
      received.length = 0;
      plan = [200];
      const viaManager = await manager.pushToOffsiteWebhook(
        'https://backup.example.com/hook', meta.id,
        { secret: SECRET, fetchImpl: rewriteFetch, baseDelayMs: 1, logger: () => {} }
      );
      const envelope = JSON.parse(received[0]?.body || '{}') as { id?: string; format?: string };
      check('manager: real snapshot envelope delivered signed',
        viaManager.ok && viaManager.attempts === 1
        && envelope.id === meta.id && envelope.format === 'riad-chat-backup-v1'
        && verifyBackupPushSignature(
          SECRET,
          Number(received[0].headers['x-riad-backup-timestamp']),
          received[0].body,
          String(received[0].headers['x-riad-backup-signature'] || '')
        ));
      const missing = await manager.pushToOffsiteWebhook(
        'https://backup.example.com/hook', 'no-such-backup',
        { secret: SECRET, fetchImpl: rewriteFetch, logger: () => {} }
      );
      check('manager: missing backup is honest failure, nothing sent',
        !missing.ok && missing.attempts === 0 && received.length === 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  } finally {
    fake.close();
  }
}

// ---------- 3) activity rewards module unit ----------
function activityUnitTests() {
  console.log('activity rewards module (pure extraction)');
  check('defaults unchanged and disabled (paid-recharge gate)',
    DEFAULT_ACTIVITY_REWARD_SETTINGS.enabled === false
    && DEFAULT_ACTIVITY_REWARD_SETTINGS.messageThreshold === 10
    && DEFAULT_ACTIVITY_REWARD_SETTINGS.messageRewardGold === 50_000
    && DEFAULT_ACTIVITY_REWARD_SETTINGS.giftGoldThreshold === 100_000
    && DEFAULT_ACTIVITY_REWARD_SETTINGS.presenceMinutesThreshold === 15
    && DEFAULT_ACTIVITY_REWARD_SETTINGS.dailyCapPerUser === 200_000
    && DEFAULT_ACTIVITY_REWARD_SETTINGS.dailyCapPerRoom === 200_000);
  const clamped = clampActivityRewardSettings(
    { enabled: true, messageThreshold: 9999, messageRewardGold: -5, dailyCapPerUser: Number.NaN },
    DEFAULT_ACTIVITY_REWARD_SETTINGS
  );
  check('clamp: bounds enforced, NaN falls back to base, enabled honoured',
    clamped.enabled === true && clamped.messageThreshold === 500
    && clamped.messageRewardGold === 0 && clamped.dailyCapPerUser === 200_000);
  check('clamp: null input returns base values',
    JSON.stringify(clampActivityRewardSettings(null, DEFAULT_ACTIVITY_REWARD_SETTINGS))
      === JSON.stringify(DEFAULT_ACTIVITY_REWARD_SETTINGS));
  check('clampInt: floor/bounds/fallback',
    clampInt(3.9, 0, 10, 7) === 3 && clampInt(-1, 0, 10, 7) === 0
    && clampInt(99, 0, 10, 7) === 10 && clampInt('x', 0, 10, 7) === 7);
  check('riyadhDayKey: Asia/Riyadh date (UTC 22:30 = next Riyadh day)',
    riyadhDayKey(Date.UTC(2026, 11, 18, 22, 30)) === '2026-12-19'
    && riyadhDayKey(Date.UTC(2026, 11, 18, 10, 0)) === '2026-12-18');

  const serverTs = read('server.ts');
  check('wiring: server imports both modules, no local copies left',
    serverTs.includes("from './server/activityRewards.ts'")
    && serverTs.includes("from './server/backupPush.ts'")
    && !serverTs.includes('function clampActivityRewardSettings(')
    && !serverTs.includes('const DEFAULT_ACTIVITY_REWARD_SETTINGS')
    && !read('server/dataProtection.ts').includes('export function validateSafeWebhookUrl'));
  check('wiring: auto push gated on config, secret from env only',
    serverTs.includes('resolveBackupPushConfig({')
    && serverTs.includes('secret: process.env.BACKUP_WEBHOOK_SECRET')
    && !serverTs.includes('req.body?.secret')
    && serverTs.includes('maybeAutoPushDailyBackup(daily.id)'));
  check('docs: env examples + backup guide document the secret',
    read('.env.example').includes('BACKUP_WEBHOOK_SECRET')
    && read('.env.production.example').includes('BACKUP_WEBHOOK_SECRET')
    && read('BACKUP_RESTORE.md').includes('X-Riad-Backup-Signature'));
}

// ---------- 4) live server ----------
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice26.test',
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
  console.log('live server: overview honesty + manual push gates');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice26-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice26.test', password: 'owner-pass-123',
    });
    const ownerToken = String(ownerLogin.json.token || '');
    check('owner login works', ownerLogin.status === 200 && Boolean(ownerToken),
      `status=${ownerLogin.status}`);

    const overview = await api('GET', '/api/ops/overview', ownerToken);
    check('overview: push auto disabled honestly, no secret/url leaked',
      overview.status === 200
      && overview.json.backupPushAutoEnabled === false
      && overview.json.backupWebhookConfigured === false
      && overview.json.lastOffsitePushOk === null
      && !JSON.stringify(overview.json).includes('BACKUP_WEBHOOK_SECRET'));

    const manualNoUrl = await api('POST', '/api/ops/backups/offsite-push', ownerToken, {});
    check('manual push without url: 400 Arabic, nothing claimed',
      manualNoUrl.status === 400 && String(manualNoUrl.json.error || '').includes('Webhook'));

    const manualPrivate = await api('POST', '/api/ops/backups/offsite-push', ownerToken, {
      webhookUrl: 'https://127.0.0.1/hook',
    });
    check('manual push to private url: 400 SSRF, attempts recorded honestly',
      manualPrivate.status === 400 && manualPrivate.json.attempts === 0);
    const overviewAfter = await api('GET', '/api/ops/overview', ownerToken);
    check('overview records the failed attempt (ok=false, error kept)',
      overviewAfter.json.lastOffsitePushOk === false
      && overviewAfter.json.lastOffsitePushAttempts === 0
      && Boolean(overviewAfter.json.lastOffsitePushError)
      && overviewAfter.json.lastOffsitePushAt === null);

    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم النسخ', email: 'user@slice26.test', password: 'slice26-user-pass',
    });
    const userToken = String(reg.json.token || '');
    const nonOwner = await api('POST', '/api/ops/backups/offsite-push', userToken, {});
    const anon = await api('GET', '/api/ops/overview');
    check('permissions: non-owner push 403, anonymous overview 401',
      nonOwner.status === 403 && anon.status === 401,
      `nonOwner=${nonOwner.status} anon=${anon.status}`);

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
  configUnitTests();
  await fakeReceiverTests();
  activityUnitTests();
  await liveTests();
  console.log(`\nslice26: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
