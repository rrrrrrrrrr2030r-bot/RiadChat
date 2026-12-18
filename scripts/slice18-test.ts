// Slice 18 verification: (1) real Web Push sending with Node built-ins
// only — VAPID ES256 JWT (RFC 8292) + RFC 8291 aes128gcm payload
// encryption reproduced byte-for-byte against the RFC Appendix A test
// vector and opened by an independent receiver-side decryption, sender
// behaviour against a fake push service (201 delivered, 404/410 remove,
// 500/network/timeout keep, unconfigured/opt-out sends nothing);
// (2) family domain module extracted to server/families.ts unchanged.
// Run: bun x tsx scripts/slice18-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createPushSubscriptionStore,
  createVapidAuthorization,
  createWebPushSender,
  encryptWebPushPayload,
  resolveWebPushConfig,
  MAX_PUSH_PAYLOAD_BYTES,
  type PushSubscriptionStore,
} from '../server/webPush.ts';
import {
  FAMILY_TASKS,
  familyLevelInfo,
  familyRoleOf,
  familySummaryView,
  normalizeFamilyRecord,
  rankedFamilies,
} from '../server/families.ts';
import type { FamilyRecord } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3238;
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

/** Receiver-side RFC 8291 decryption, written from the RFC. */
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

// ── Unit: RFC 8291 vector + round trip ────────────────────────────────
function encryptionChecks() {
  // RFC 8291 §5 / Appendix A fixed inputs and expected body.
  const body = encryptWebPushPayload(
    Buffer.from('When I grow up, I want to be a watermelon'),
    {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    },
    {
      salt: b64('DGv6ra1nlYgDCS1FRnbzlw'),
      ephemeralPrivateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
    }
  );
  const expected = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml'
    + 'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT'
    + 'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
  check('rfc8291: Appendix A vector reproduced byte-for-byte',
    body.toString('base64url') === expected && body.length === 144,
    body.toString('base64url'));
  const opened = decryptPush(body, b64('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'), b64('BTBZMqHH6r4Tts7J_aSIgg'));
  check('rfc8291: receiver decryption opens the vector',
    opened.toString() === 'When I grow up, I want to be a watermelon');

  // Fresh keys, Arabic JSON payload, independent decryption.
  const keys = subscriptionKeys();
  const payload = Buffer.from(JSON.stringify({ title: 'طلب انضمام', body: 'أهلاً بك في العائلة' }));
  const fresh = encryptWebPushPayload(payload, keys);
  check('rfc8291: fresh encryption decrypts to the exact payload',
    decryptPush(fresh, keys.uaPrivate, b64(keys.auth)).equals(payload));
  const fresh2 = encryptWebPushPayload(payload, keys);
  check('rfc8291: fresh salt/ephemeral per message (ciphertexts differ)',
    !fresh.equals(fresh2));
  let tooLarge = false;
  try { encryptWebPushPayload(Buffer.alloc(MAX_PUSH_PAYLOAD_BYTES + 1), keys); } catch { tooLarge = true; }
  check('rfc8291: payload over 3993 bytes rejected', tooLarge);
  const tampered = Buffer.from(fresh);
  tampered[tampered.length - 1] ^= 0xff;
  let tamperRejected = false;
  try { decryptPush(tampered, keys.uaPrivate, b64(keys.auth)); } catch { tamperRejected = true; }
  check('rfc8291: tampered ciphertext rejected by GCM tag', tamperRejected);
}

// ── Unit: VAPID config + JWT ──────────────────────────────────────────
function vapidChecks() {
  const { pub, priv } = vapidKeys();
  const env = { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: 'mailto:owner@riadchat.example' };
  const config = resolveWebPushConfig(env);
  check('vapid: valid pair enables sending', config.enabled && config.sendingImplemented === true);
  const other = vapidKeys();
  const mismatched = resolveWebPushConfig({ ...env, VAPID_PRIVATE_KEY: other.priv });
  check('vapid: mismatched private key disables (pair must match)',
    !mismatched.enabled && mismatched.reasonCode === 'VAPID_KEYS_INVALID'
    && mismatched.sendingImplemented === false);
  check('vapid: unconfigured sends nothing (no authorization)',
    createVapidAuthorization('https://push.example.com/x', {}) === null);

  const now = 1_800_000_000;
  const auth = createVapidAuthorization('https://push.example.com:443/send/abc', env, now)!;
  const m = auth.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
  check('vapid: Authorization header shape vapid t=<jwt>, k=<public>', Boolean(m) && m![4] === pub, auth);
  const header = JSON.parse(b64(m![1]).toString());
  const claims = JSON.parse(b64(m![2]).toString());
  check('vapid: JWT header ES256 and claims aud/exp/sub',
    header.alg === 'ES256' && header.typ === 'JWT'
    && claims.aud === 'https://push.example.com'
    && claims.exp === now + 12 * 3600 && claims.sub === 'mailto:owner@riadchat.example',
    JSON.stringify(claims));
  const point = b64(pub);
  const verifyKey = crypto.createPublicKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
  const ok = crypto.verify('sha256', Buffer.from(`${m![1]}.${m![2]}`),
    { key: verifyKey, dsaEncoding: 'ieee-p1363' }, b64(m![3]));
  check('vapid: ES256 signature verifies with the public key', ok && b64(m![3]).length === 64);
}

// ── Unit: sender against a fake push service ──────────────────────────
async function senderChecks() {
  const { pub, priv } = vapidKeys();
  const env = { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: 'mailto:owner@riadchat.example' };
  const store: PushSubscriptionStore = {};
  const subs = createPushSubscriptionStore({ store: () => store });
  const keysA = subscriptionKeys();
  const keysB = subscriptionKeys();
  subs.upsert('u1', { endpoint: 'https://push.example.com/a', keys: keysA, expirationTime: null });
  subs.upsert('u1', { endpoint: 'https://push.example.com/b', keys: keysB, expirationTime: null });

  const requests: Array<{ url: string; headers: Record<string, string>; body: Buffer }> = [];
  const statuses = new Map<string, number>([
    ['https://push.example.com/a', 201],
    ['https://push.example.com/b', 410],
  ]);
  const sender = createWebPushSender({
    subscriptions: subs, env,
    fetchFn: async (url, init) => {
      requests.push({ url, headers: init.headers, body: init.body });
      return { status: statuses.get(url) ?? 500 };
    },
  });
  const summary = await sender.sendToUser('u1', { title: 'عنوان', body: 'نص الإشعار', kind: 'family_join_request' },
    { ttlSec: 3600, urgency: 'high', topic: 'family_join_request' });
  check('sender: 201 delivered, 410 removed, counts honest',
    summary.configured && summary.attempted === 2 && summary.delivered === 1
    && summary.removed === 1 && summary.failed === 0
    && subs.listForUser('u1').length === 1
    && subs.listForUser('u1')[0].endpoint === 'https://push.example.com/a',
    JSON.stringify(summary));
  const reqA = requests.find((r) => r.url.endsWith('/a'))!;
  check('sender: request headers (vapid/encoding/ttl/urgency/topic)',
    reqA.headers.Authorization.startsWith('vapid t=')
    && reqA.headers.Authorization.endsWith(`, k=${pub}`)
    && reqA.headers['Content-Encoding'] === 'aes128gcm'
    && reqA.headers.TTL === '3600' && reqA.headers.Urgency === 'high'
    && reqA.headers.Topic === 'family_join_request');
  const opened = JSON.parse(decryptPush(reqA.body, keysA.uaPrivate, b64(keysA.auth)).toString());
  check('sender: encrypted body opens to the notification payload',
    opened.title === 'عنوان' && opened.body === 'نص الإشعار' && opened.kind === 'family_join_request');

  // 404 also cleans up; 500 / network / timeout keep the subscription.
  subs.upsert('u2', { endpoint: 'https://push.example.com/gone', keys: subscriptionKeys(), expirationTime: null });
  subs.upsert('u2', { endpoint: 'https://push.example.com/err', keys: subscriptionKeys(), expirationTime: null });
  subs.upsert('u2', { endpoint: 'https://push.example.com/down', keys: subscriptionKeys(), expirationTime: null });
  const sender2 = createWebPushSender({
    subscriptions: subs, env,
    fetchFn: async (url) => {
      if (url.endsWith('/gone')) return { status: 404 };
      if (url.endsWith('/err')) return { status: 500 };
      const e = new Error('boom'); e.name = 'TimeoutError'; throw e;
    },
  });
  const s2 = await sender2.sendToUser('u2', { title: 'x' });
  check('sender: 404 removed, 500 and timeout kept as failures',
    s2.attempted === 3 && s2.delivered === 0 && s2.removed === 1 && s2.failed === 2
    && subs.listForUser('u2').length === 2
    && s2.outcomes.find((o) => o.endpoint.endsWith('/down'))?.errorCode === 'PUSH_TIMEOUT'
    && s2.outcomes.find((o) => o.endpoint.endsWith('/err'))?.status === 500,
    JSON.stringify(s2));

  // Unconfigured: no fetch at all, nothing claimed.
  let fetches = 0;
  const unconfigured = createWebPushSender({
    subscriptions: subs, env: {},
    fetchFn: async () => { fetches++; return { status: 201 }; },
  });
  const s3 = await unconfigured.sendToUser('u1', { title: 'x' });
  check('sender: unconfigured VAPID sends nothing',
    !s3.configured && s3.attempted === 0 && fetches === 0 && subs.listForUser('u1').length === 1);
  // User opt-out: no fetch either.
  const optedOut = createWebPushSender({
    subscriptions: subs, env, isEnabledForUser: () => false,
    fetchFn: async () => { fetches++; return { status: 201 }; },
  });
  const s4 = await optedOut.sendToUsers(['u1', 'u1'], { title: 'x' });
  check('sender: notifications opt-out sends nothing (dedupe users)',
    s4.attempted === 0 && fetches === 0);
  // Oversized payload: refused before any fetch.
  const s5 = await sender.sendToUser('u1', { title: 'x'.repeat(5000) });
  check('sender: oversized payload refused, subscription kept',
    s5.attempted === 0 && requests.length === 2 && subs.listForUser('u1').length === 1);
}

// ── Unit: extracted family module ─────────────────────────────────────
function familyChecks() {
  const fam = normalizeFamilyRecord({
    id: 'f1', name: 'عائلة', ownerId: 'o1', ownerName: 'مالك',
    memberIds: ['m1', 'm1', 'o1'], memberRoles: { m1: 'admin', ghost: 'admin' },
    points: Number.NaN, totalTaskGold: 300_000, messages: [{ id: 'x', text: 'hi' }, { bad: 1 }],
    icon: '💣', color: 'pink', requiresApproval: 'yes',
    joinRequests: [
      { userId: 'r1', name: 'طالب', avatar: '', createdAt: 't' },
      { userId: 'r1', name: 'مكرر', avatar: '', createdAt: 't' },
      { userId: 'm1', name: 'عضو', avatar: '', createdAt: 't' },
    ],
  } as unknown as FamilyRecord);
  check('families: normalize dedupes members/requests, fixes icon/color/approval',
    fam.memberIds.join(',') === 'm1,o1' && fam.memberRoles!.o1 === 'owner'
    && fam.memberRoles!.m1 === 'admin' && !('ghost' in fam.memberRoles!)
    && fam.icon === '👑' && fam.color === 'violet' && fam.requiresApproval === false
    && fam.joinRequests!.length === 1 && fam.messages!.length === 1);
  check('families: legacy points credited from task gold', fam.points === 30);
  check('families: roles owner/admin/member/stranger',
    familyRoleOf(fam, 'o1') === 'owner' && familyRoleOf(fam, 'm1') === 'admin'
    && familyRoleOf({ ...fam, memberRoles: {} }, 'm1') === 'member'
    && familyRoleOf(fam, 'nobody') === null);
  check('families: levels and next threshold',
    familyLevelInfo(0).level === 1 && familyLevelInfo(0).nextLevelPoints === 100
    && familyLevelInfo(20_000).level === 12 && familyLevelInfo(20_000).nextLevelPoints === null);
  const other = { ...fam, id: 'f2', points: 500, memberIds: ['o1'], createdAt: '2026-01-01' } as FamilyRecord;
  const ranked = rankedFamilies({ families: [fam, other] });
  check('families: ranking by points then members, summary view shape',
    ranked[0].fam.id === 'f2' && ranked[0].rank === 1 && ranked[1].rank === 2
    && familySummaryView(fam, 'r1', 2).myRequestPending === true
    && familySummaryView(fam, 'o1', 2).myRole === 'owner'
    && FAMILY_TASKS.length === 6);
}

// ── Live server ───────────────────────────────────────────────────────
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice18.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
  }, extraEnv);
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
  encryptionChecks();
  vapidChecks();
  await senderChecks();
  familyChecks();

  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice18-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    // Phase A: VAPID unconfigured — family flow works, nothing sent.
    await startServer();
    const mk = async (i: number) => {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `شريحة18 ${i}`, email: `s18u${i}@slice18.test`, password: 's18-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      return { id: String(reg.json.user.id), token: reg.json.token as string };
    };
    const famOwner = await mk(1);
    const applicant = await mk(2);
    const configA = await api('GET', '/api/push/config');
    check('live A: push config disabled without VAPID',
      configA.json.enabled === false && configA.json.publicKey === null);
    const created = await api('POST', '/api/families', famOwner.token,
      { name: 'عائلة الشريحة 18', requiresApproval: true });
    const famId = created.json.family?.id as string;
    check('live A: approval family created (extracted module)', Boolean(famId), JSON.stringify(created.json).slice(0, 200));
    const join = await api('POST', `/api/families/${famId}/join`, applicant.token, {});
    const ownerNotifs = await api('GET', '/api/notifications', famOwner.token);
    check('live A: join request pending + in-app notification, no push claimed',
      join.json.pending === true
      && JSON.stringify(ownerNotifs.json).includes('family_join_request'));
    const listA = await api('GET', '/api/push/subscriptions', famOwner.token);
    check('live A: sendingImplemented false while unconfigured',
      listA.json.pushEnabled === false && listA.json.sendingImplemented === false);
    await stopServer();

    // Phase B: VAPID configured — config/list report sending ready;
    // recipient without a subscription => no external call, flow intact.
    const { pub, priv } = vapidKeys();
    await startServer({
      VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv,
      VAPID_SUBJECT: 'mailto:owner@slice18.test',
    });
    const configB = await api('GET', '/api/push/config');
    check('live B: push config enabled with public key only',
      configB.json.enabled === true && configB.json.publicKey === pub
      && !JSON.stringify(configB.json).includes(priv));
    const listB = await api('GET', '/api/push/subscriptions', famOwner.token);
    check('live B: sendingImplemented true once VAPID valid',
      listB.json.pushEnabled === true && listB.json.sendingImplemented === true
      && listB.json.subscriptions.length === 0);
    const applicant2 = await mk(3);
    const join2 = await api('POST', `/api/families/${famId}/join`, applicant2.token, {});
    const approve = await api('POST', `/api/families/${famId}/requests/${applicant2.id}/approve`, famOwner.token, {});
    const applicantNotifs = await api('GET', '/api/notifications', applicant2.token);
    check('live B: join + approve flow intact with push configured',
      join2.json.pending === true && approve.json.approved === true
      && JSON.stringify(applicantNotifs.json).includes('family_join_approved'));
    const families = await api('GET', '/api/families', famOwner.token);
    check('live B: families list/ranking via extracted module',
      JSON.stringify(families.json).includes('عائلة الشريحة 18'));
    await sleep(300);
    check('live: no server errors in log',
      !/Error:|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-500));
    await stopServer();
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData && fs.existsSync(stash)) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }
  console.log(`\nslice18: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
