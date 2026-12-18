// Slice 17 verification: (1) locked-room grants + kick cooldowns persist
// in the encrypted server state across a real restart (expired entries
// cleaned at boot), (2) direct-message logic extracted to
// server/directMessages.ts with identical behaviour, (3) Web Push
// subscription storage (strict validation, owner-scoped, per-user cap,
// account-deletion cleanup) with NO sending yet.
// Run: bun x tsx scripts/slice17-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createRoomAccess,
  sanitizeRoomAccessRecord,
  ROOM_ACCESS_GRANT_MS,
  ROOM_KICK_COOLDOWN_MS,
  type RoomAccessRecord,
} from '../server/roomAccess.ts';
import {
  createPushSubscriptionStore,
  sanitizePushSubscriptions,
  validatePushSubscription,
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  type PushSubscriptionStore,
} from '../server/webPush.ts';
import { createDirectMessages, type DirectMessageRecord } from '../server/directMessages.ts';
import type { UserAccount, VoiceRoom } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3237;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice17.test';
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

function p256dhKey(): string {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]).toString('base64url');
}
const authSecret = () => crypto.randomBytes(16).toString('base64url');
const subscription = (endpoint: string) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: p256dhKey(), auth: authSecret() },
});

// ── Unit: persistent room access ──────────────────────────────────────
function roomAccessUnitChecks() {
  const users = new Map<string, UserAccount>();
  const mkUser = (id: string) => {
    const u = { id, name: id, role: 'USER' } as UserAccount;
    users.set(id, u);
    return u;
  };
  const roomOwner = mkUser('u-owner');
  const guest = mkUser('u-guest');
  const kicked = mkUser('u-kicked');
  const room = { id: 'room-1', ownerId: 'u-owner', messages: [] } as unknown as VoiceRoom;
  const grants: RoomAccessRecord = {};
  const kicks: RoomAccessRecord = {};
  let changes = 0;
  const deps = {
    primaryAdminId: () => '900',
    hasRoomPassword: () => true,
    findUser: (id: string) => users.get(id),
    grantsStore: () => grants,
    kickStore: () => kicks,
    onChanged: () => { changes++; },
  };
  const access = createRoomAccess(deps);
  access.grantRoomAccess('room-1', 'u-guest');
  access.markRoomKick('room-1', 'u-kicked');
  check('persist: grant/kick written to store records with 12h/10m expiry',
    Math.abs(grants['room-1:u-guest'] - (Date.now() + ROOM_ACCESS_GRANT_MS)) < 5000
    && Math.abs(kicks['room-1:u-kicked'] - (Date.now() + ROOM_KICK_COOLDOWN_MS)) < 5000
    && changes >= 2);
  // Simulated restart: a fresh instance over the same persisted records.
  const restarted = createRoomAccess(deps);
  const kickedRes = restarted.checkRoomAccess(room, kicked);
  check('persist: after restart grant admits, kick still rejects',
    restarted.checkRoomAccess(room, guest).ok
    && !kickedRes.ok && kickedRes.code === 'ROOM_KICKED'
    && restarted.checkRoomAccess(room, roomOwner).ok);
  // Expired + invalid + far-future entries are pruned, valid kept.
  grants['room-1:u-old'] = Date.now() - 1000;
  grants['room-1:u-far'] = Date.now() + ROOM_ACCESS_GRANT_MS * 4;
  grants['bad-key'] = Date.now() + 1000;
  kicks['room-1:u-old'] = Date.now() - 1000;
  const removed = restarted.pruneRoomAccess();
  check('persist: prune removes expired/invalid/far-future, keeps valid',
    removed === 4 && grants['room-1:u-guest'] > Date.now()
    && kicks['room-1:u-kicked'] > Date.now()
    && !('room-1:u-old' in grants) && !('room-1:u-far' in grants));
  // Expired on use: check deletes the stale entry.
  grants['room-1:u-guest'] = Date.now() - 1;
  const expiredRes = restarted.checkRoomAccess(room, guest);
  check('persist: expired grant rejected and deleted on use',
    !expiredRes.ok && expiredRes.code === 'ROOM_PASSWORD_REQUIRED'
    && !('room-1:u-guest' in grants));
  // Backward compatibility: old state without the fields / corrupt shapes.
  check('persist: sanitize tolerates absent/corrupt old state',
    Object.keys(sanitizeRoomAccessRecord(undefined, ROOM_ACCESS_GRANT_MS)).length === 0
    && Object.keys(sanitizeRoomAccessRecord(null, ROOM_ACCESS_GRANT_MS)).length === 0
    && Object.keys(sanitizeRoomAccessRecord('junk', ROOM_ACCESS_GRANT_MS)).length === 0
    && Object.keys(sanitizeRoomAccessRecord([], ROOM_ACCESS_GRANT_MS)).length === 0
    && Object.keys(sanitizeRoomAccessRecord(
      { 'r:u': Date.now() + 1000, 'r:v': 'soon', ':x': Date.now() + 1000 },
      ROOM_ACCESS_GRANT_MS)).join() === 'r:u');
  // Revoke/clear still work on the persisted records.
  restarted.grantRoomAccess('room-1', 'u-guest');
  restarted.revokeRoomAccess('room-1');
  check('persist: room-wide revoke (password change) clears stored grants',
    Object.keys(grants).length === 0);
  restarted.grantRoomAccess('room-1', 'u-guest');
  restarted.clearUserRoomAccess('u-kicked');
  check('persist: clearUserRoomAccess clears stored kick, keeps others',
    Object.keys(kicks).length === 0 && grants['room-1:u-guest'] > Date.now());
}

// ── Unit: push subscription validation + store ────────────────────────
function pushUnitChecks() {
  const good = subscription('https://push.example.com/send/abc123');
  const okRes = validatePushSubscription(good);
  check('push: valid subscription accepted, keys normalised',
    okRes.ok && okRes.value.endpoint === good.endpoint
    && Buffer.from(okRes.value.keys.p256dh, 'base64url').length === 65
    && Buffer.from(okRes.value.keys.auth, 'base64url').length === 16);
  const badEndpoints = [
    'http://push.example.com/x', // not https
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://192.168.1.5/x',
    'https://10.0.0.9/x',
    'https://[::1]/x',
    'https://[fe80::1]/x',
    'https://user:pass@push.example.com/x',
    'https://push.example.com:8443/x',
    'https://push.example.com/x#frag',
    'https://intranet/x',
    'not a url',
    '',
  ];
  const endpointResults = badEndpoints.map((endpoint) =>
    validatePushSubscription({ ...good, endpoint }));
  check('push: http/private/loopback/credential/port/fragment endpoints rejected',
    endpointResults.every((r) => !r.ok && r.code === 'PUSH_ENDPOINT_INVALID' && hasArabic(r.error)),
    JSON.stringify(endpointResults.filter((r) => r.ok)));
  const offCurve = Buffer.concat([
    Buffer.from([0x04]), Buffer.alloc(32, 1), Buffer.alloc(32, 2),
  ]).toString('base64url');
  const badKeys: Array<Record<string, unknown>> = [
    { p256dh: 'AAAA', auth: good.keys.auth },
    { p256dh: Buffer.alloc(65, 7).toString('base64url'), auth: good.keys.auth }, // no 0x04
    { p256dh: offCurve, auth: good.keys.auth }, // not on curve
    { p256dh: good.keys.p256dh, auth: 'AAAA' },
    { p256dh: good.keys.p256dh, auth: crypto.randomBytes(15).toString('base64url') },
    { p256dh: good.keys.p256dh, auth: crypto.randomBytes(17).toString('base64url') },
    { p256dh: `${good.keys.p256dh.slice(0, -1)}!`, auth: good.keys.auth },
    { auth: good.keys.auth },
  ];
  check('push: bad p256dh/auth shapes rejected (length, 0x04, on-curve, charset)',
    badKeys.every((keys) => {
      const r = validatePushSubscription({ endpoint: good.endpoint, keys });
      return !r.ok && r.code === 'PUSH_KEYS_INVALID' && hasArabic(r.error);
    }));
  check('push: expired/absurd expirationTime rejected, future accepted',
    !validatePushSubscription({ ...good, expirationTime: Date.now() - 1 }).ok
    && !validatePushSubscription({ ...good, expirationTime: 'tomorrow' }).ok
    && validatePushSubscription({ ...good, expirationTime: Date.now() + 86400000 }).ok);

  const store: PushSubscriptionStore = {};
  let changes = 0;
  const subs = createPushSubscriptionStore({ store: () => store, onChanged: () => { changes++; } });
  const first = subs.upsert('u1', validatePushSubscription(good).ok
    ? (validatePushSubscription(good) as Extract<ReturnType<typeof validatePushSubscription>, { ok: true }>).value
    : (() => { throw new Error('unreachable'); })());
  check('push store: first upsert created', first.ok && first.created && first.count === 1);
  const updated = subs.upsert('u1', { ...good, keys: { p256dh: p256dhKey(), auth: authSecret() }, expirationTime: null });
  check('push store: same endpoint updates in place (count stays 1)',
    updated.ok && !updated.created && updated.count === 1 && changes >= 2);
  for (let i = 2; i <= MAX_PUSH_SUBSCRIPTIONS_PER_USER; i++) {
    subs.upsert('u1', { ...subscription(`https://push.example.com/u1/${i}`), expirationTime: null });
  }
  const overLimit = subs.upsert('u1',
    { ...subscription('https://push.example.com/u1/extra'), expirationTime: null });
  check(`push store: cap of ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} per user enforced`,
    !overLimit.ok && overLimit.code === 'PUSH_SUBSCRIPTION_LIMIT' && hasArabic(overLimit.error)
    && subs.listForUser('u1').length === MAX_PUSH_SUBSCRIPTIONS_PER_USER);
  // Same device endpoint registered by another account moves to them.
  const moved = subs.upsert('u2', { ...good, expirationTime: null });
  check('push store: endpoint moves to the account that registers it',
    moved.ok && subs.listForUser('u2').some((s) => s.endpoint === good.endpoint)
    && !subs.listForUser('u1').some((s) => s.endpoint === good.endpoint));
  check('push store: cannot delete another user\'s subscription',
    subs.remove('u1', good.endpoint) === false
    && subs.listForUser('u2').length === 1
    && subs.remove('u2', good.endpoint) === true
    && subs.listForUser('u2').length === 0);
  subs.upsert('u3', { ...subscription('https://push.example.com/u3/1'), expirationTime: null });
  check('push store: clearUser drops all (account deletion)',
    subs.clearUser('u3') === 1 && subs.listForUser('u3').length === 0 && !('u3' in store));
  // Sanitizing persisted state: invalid/expired dropped, dedupe, cap.
  const now = Date.now();
  const dirty = sanitizePushSubscriptions({
    u1: [
      { ...subscription('https://push.example.com/keep'), createdAt: now - 1000, updatedAt: now - 1000 },
      { ...subscription('http://push.example.com/bad'), createdAt: now, updatedAt: now },
      { ...subscription('https://push.example.com/expired'), expirationTime: now - 1, createdAt: now, updatedAt: now },
    ],
    u2: [
      { ...subscription('https://push.example.com/keep'), createdAt: now, updatedAt: now },
    ],
    junk: 'nope',
  }, now);
  check('push store: sanitize drops invalid/expired, newest endpoint owner wins',
    (dirty.u1 || []).length === 0
    && (dirty.u2 || []).length === 1
    && dirty.u2[0].endpoint === 'https://push.example.com/keep'
    && Object.keys(sanitizePushSubscriptions(undefined)).length === 0);
}

// ── Unit: direct messages extraction ──────────────────────────────────
function directMessagesUnitChecks() {
  const users = new Map<string, UserAccount>();
  const mkUser = (id: string, extra: Partial<UserAccount> = {}) => {
    const u = { id, name: `name-${id}`, avatar: '', role: 'USER', ...extra } as UserAccount;
    users.set(id, u);
    return u;
  };
  const owner = mkUser('900', { role: 'OWNER' });
  const alice = mkUser('u-alice');
  const bob = mkUser('u-bob');
  const dnd = mkUser('u-dnd', { settings: { doNotDisturb: true } as UserAccount['settings'] });
  let messages: DirectMessageRecord[] = [];
  const dm = createDirectMessages({
    primaryAdminId: () => '900',
    findUser: (id) => users.get(id),
    getMessages: () => messages,
    setMessages: (next) => { messages = next; },
    isBlockedBetween: (a, b) => a.id === 'u-alice' && b?.id === 'u-bob',
    hasDndPrivilege: (u) => u.id === 'u-dnd',
  });
  check('dm: user without recipient falls back to owner; named recipient honoured',
    (() => {
      const fallback = dm.resolveRecipient(alice, '');
      const named = dm.resolveRecipient(alice, 'u-bob');
      const selfNamed = dm.resolveRecipient(alice, 'u-alice');
      return fallback.ok && fallback.recipient.id === '900'
        && named.ok && named.recipient.id === 'u-bob'
        && selfNamed.ok && selfNamed.recipient.id === '900';
    })());
  const ownerNoTarget = dm.resolveRecipient(owner, '');
  const ownerSelf = dm.resolveRecipient(owner, '900');
  const ownerNamed = dm.resolveRecipient(owner, 'u-alice');
  check('dm: owner must name a real other recipient (400 Arabic)',
    !ownerNoTarget.ok && ownerNoTarget.status === 400 && hasArabic(ownerNoTarget.error)
    && !ownerSelf.ok && ownerNamed.ok && ownerNamed.recipient.id === 'u-alice');
  const dndRes = dm.checkCanMessage(alice, dnd);
  const blockedRes = dm.checkCanMessage(alice, bob);
  check('dm: do-not-disturb and block gates (403 Arabic), owner exempt',
    !dndRes.ok && dndRes.status === 403 && dndRes.error.includes('عدم الإزعاج')
    && !blockedRes.ok && blockedRes.status === 403 && blockedRes.error.includes('الحظر')
    && dm.checkCanMessage(alice, owner).ok);
  const msg = dm.createMessage(alice, owner, 'مرحباً');
  dm.appendMessage(msg);
  dm.appendMessage(dm.createMessage(owner, alice, 'أهلاً'));
  check('dm: list is own-only for users, all for owner, newest first',
    dm.listMessagesForViewer(alice).length === 2
    && dm.listMessagesForViewer(bob).length === 0
    && dm.listMessagesForViewer(owner).length === 2
    && dm.listMessagesForViewer(alice)[0].text === 'أهلاً');
  dm.markMessagesRead(alice);
  check('dm: mark read only for the recipient',
    messages.find((m) => m.recipientId === 'u-alice')?.read === true
    && messages.find((m) => m.recipientId === '900')?.read === false);
  for (let i = 0; i < 505; i++) dm.appendMessage(dm.createMessage(alice, owner, `m${i}`));
  check('dm: stored list capped at 500', messages.length === 500);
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
    PORT: String(PORT),
    NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: OWNER_EMAIL,
    PRIMARY_ADMIN_PASSWORD: OWNER_PASS,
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
  roomAccessUnitChecks();
  pushUnitChecks();
  directMessagesUnitChecks();

  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice17-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  const readState = () => JSON.parse(fs.readFileSync(dbFile, 'utf8')).state as Record<string, any>;
  try {
    // ── Phase A: grant + kick + subscription + DM, then shut down ─────
    await startServer();
    const mk = async (i: number) => {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `شريحة17 ${i}`, email: `s17u${i}@slice17.test`, password: 's17-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      return { id: String(reg.json.user.id), token: reg.json.token as string };
    };
    const roomOwner = await mk(1);
    const guest = await mk(2);
    const kickedUser = await mk(3);
    const outsider = await mk(4);
    const roomRes = await api('POST', '/api/rooms/create', roomOwner.token,
      { title: 'غرفة الشريحة 17 المقفلة' });
    const roomId = roomRes.json.room?.id as string;
    const seatNumbers = (roomRes.json.room?.seats || []).map((s: any) => s.seatNumber) as number[];
    check('live: room created', Boolean(roomId) && seatNumbers.length > 1);
    const lock = await api('PATCH', `/api/rooms/${roomId}/settings`, roomOwner.token,
      { password: 'room-pass-17' });
    check('live: room locked with password', lock.status === 200, String(lock.status));

    const verify = await api('POST', `/api/rooms/${roomId}/verify-password`,
      guest.token, { password: 'room-pass-17' });
    check('live: guest grant issued via verify-password', verify.status === 200);
    const kickedJoin = await api('POST', `/api/rooms/${roomId}/join`, kickedUser.token,
      { password: 'room-pass-17' });
    const kickedSeat = await api('POST', `/api/rooms/${roomId}/seat`, kickedUser.token,
      { seatNumber: seatNumbers[1] });
    const kick = await api('POST', `/api/rooms/${roomId}/kick`, roomOwner.token,
      { userId: kickedUser.id });
    check('live: user seated then kicked (cooldown started)',
      kickedJoin.status === 200 && kickedSeat.status === 200 && kick.status === 200,
      `${kickedJoin.status}/${kickedSeat.status}/${kick.status}`);
    const kickedRejoin = await api('POST', `/api/rooms/${roomId}/join`, kickedUser.token, {});
    check('live: kicked user rejected before restart',
      kickedRejoin.status === 403 && kickedRejoin.json.code === 'ROOM_KICKED');

    // Push subscriptions: guest + outsider, owner-scoped visibility.
    const guestSub = subscription('https://push.example.com/guest/device1');
    const outsiderSub = subscription('https://push.example.com/outsider/device1');
    const subRes = await api('POST', '/api/push/subscriptions', guest.token, guestSub);
    check('live push: subscription saved (201, no keys echoed, not sending)',
      subRes.status === 201 && subRes.json.created === true
      && subRes.json.sendingImplemented === false
      && subRes.json.subscription.endpoint === guestSub.endpoint
      && !JSON.stringify(subRes.json).includes(guestSub.keys.p256dh)
      && !JSON.stringify(subRes.json).includes(guestSub.keys.auth),
      JSON.stringify(subRes.json));
    await api('POST', '/api/push/subscriptions', outsider.token, outsiderSub);
    const guestList = await api('GET', '/api/push/subscriptions', guest.token);
    const outsiderList = await api('GET', '/api/push/subscriptions', outsider.token);
    check('live push: each user sees only their own subscriptions',
      guestList.json.subscriptions.length === 1
      && guestList.json.subscriptions[0].endpoint === guestSub.endpoint
      && outsiderList.json.subscriptions.length === 1
      && outsiderList.json.subscriptions[0].endpoint === outsiderSub.endpoint
      && guestList.json.sendingImplemented === false);
    const anonList = await api('GET', '/api/push/subscriptions');
    const badSub = await api('POST', '/api/push/subscriptions', guest.token,
      { endpoint: 'http://push.example.com/x', keys: guestSub.keys });
    const badKeysRes = await api('POST', '/api/push/subscriptions', guest.token,
      { endpoint: 'https://push.example.com/x', keys: { p256dh: 'AAAA', auth: 'AAAA' } });
    check('live push: anonymous 401, invalid endpoint/keys 400 Arabic',
      anonList.status === 401
      && badSub.status === 400 && badSub.json.code === 'PUSH_ENDPOINT_INVALID' && hasArabic(badSub.json.error)
      && badKeysRes.status === 400 && badKeysRes.json.code === 'PUSH_KEYS_INVALID');
    const deleteOthers = await api('DELETE', '/api/push/subscriptions', guest.token,
      { endpoint: outsiderSub.endpoint });
    check('live push: deleting another user\'s subscription 404, theirs intact',
      deleteOthers.status === 404
      && (await api('GET', '/api/push/subscriptions', outsider.token)).json.subscriptions.length === 1);

    // Direct messages through the extracted module.
    const dmSend = await api('POST', '/api/messages', guest.token,
      { recipientId: roomOwner.id, text: 'رسالة الشريحة 17' });
    const dmListOwner = await api('GET', '/api/messages', roomOwner.token);
    const dmListOutsider = await api('GET', '/api/messages', outsider.token);
    check('live dm: sent, recipient sees it, outsider does not',
      dmSend.status === 200 && dmSend.json.message.recipientId === roomOwner.id
      && dmListOwner.json.messages.some((m: any) => m.text === 'رسالة الشريحة 17')
      && !dmListOutsider.json.messages.some((m: any) => m.text === 'رسالة الشريحة 17'));
    const dmEmpty = await api('POST', '/api/messages', guest.token, { text: '   ' });
    check('live dm: empty text 400 Arabic (unchanged)',
      dmEmpty.status === 400 && hasArabic(dmEmpty.json.error));

    // No server-only records leak into client state.
    const guestState = await api('GET', '/api/state', guest.token);
    const stateJson = JSON.stringify(guestState.json.state || {});
    check('live: state-sync has no grants/kicks/push records or endpoints',
      !('roomAccessGrants' in guestState.json.state)
      && !('roomKickUntil' in guestState.json.state)
      && !('pushSubscriptions' in guestState.json.state)
      && !stateJson.includes(guestSub.endpoint)
      && !stateJson.includes(guestSub.keys.auth));

    await sleep(700); // let the coalesced persist write land
    await stopServer();
    const stateA = readState();
    check('persisted file: grant, kick cooldown and subscriptions stored',
      stateA.roomAccessGrants?.[`${roomId}:${guest.id}`] > Date.now()
      && stateA.roomKickUntil?.[`${roomId}:${kickedUser.id}`] > Date.now()
      && stateA.pushSubscriptions?.[guest.id]?.[0]?.endpoint === guestSub.endpoint);

    // Inject expired/invalid entries, as an old/hand-edited state could.
    const payload = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    payload.state.roomAccessGrants[`${roomId}:${outsider.id}`] = Date.now() - 1000;
    payload.state.roomKickUntil[`${roomId}:${outsider.id}`] = Date.now() - 1000;
    payload.state.pushSubscriptions[outsider.id].push({
      endpoint: 'http://push.example.com/expired', expirationTime: Date.now() - 1,
      keys: outsiderSub.keys, createdAt: Date.now(), updatedAt: Date.now(),
    });
    fs.writeFileSync(dbFile, JSON.stringify(payload));

    // ── Phase B: restart — grant admits, kick holds, expired cleaned ──
    await startServer();
    const guestRejoin = await api('POST', `/api/rooms/${roomId}/join`, guest.token, {});
    check('restart: persisted grant admits without password',
      guestRejoin.status === 200, JSON.stringify(guestRejoin.json).slice(0, 160));
    const kickedAfter = await api('POST', `/api/rooms/${roomId}/join`, kickedUser.token, {});
    check('restart: kicked user still rejected (cooldown persisted)',
      kickedAfter.status === 403 && kickedAfter.json.code === 'ROOM_KICKED');
    const outsiderJoin = await api('POST', `/api/rooms/${roomId}/join`, outsider.token, {});
    check('restart: expired grant does not admit (password required)',
      outsiderJoin.status === 403 && outsiderJoin.json.code === 'ROOM_PASSWORD_REQUIRED');
    const guestListAfter = await api('GET', '/api/push/subscriptions', guest.token);
    const outsiderListAfter = await api('GET', '/api/push/subscriptions', outsider.token);
    check('restart: subscriptions persisted, invalid/expired one cleaned',
      guestListAfter.json.subscriptions.length === 1
      && outsiderListAfter.json.subscriptions.length === 1
      && outsiderListAfter.json.subscriptions[0].endpoint === outsiderSub.endpoint);

    // Password change revokes the persisted grant.
    const relock = await api('PATCH', `/api/rooms/${roomId}/settings`, roomOwner.token,
      { password: 'room-pass-17-new' });
    const guestAfterRelock = await api('POST', `/api/rooms/${roomId}/join`, guest.token, {});
    check('restart: password change revokes persisted grant',
      relock.status === 200 && guestAfterRelock.status === 403
      && guestAfterRelock.json.code === 'ROOM_PASSWORD_REQUIRED');
    const guestNewPass = await api('POST', `/api/rooms/${roomId}/join`, guest.token,
      { password: 'room-pass-17-new' });
    check('restart: new password re-grants', guestNewPass.status === 200);

    // Account deletion removes push subscriptions + room access.
    const deleter = await mk(5);
    const deleterSub = subscription('https://push.example.com/deleter/device1');
    await api('POST', '/api/push/subscriptions', deleter.token, deleterSub);
    await api('POST', `/api/rooms/${roomId}/verify-password`, deleter.token,
      { password: 'room-pass-17-new' });
    const deletion = await api('POST', '/api/auth/delete-account', deleter.token,
      { confirmation: 'حذف', password: 's17-pass-123456' });
    check('live: account deleted', deletion.status === 200,
      JSON.stringify(deletion.json).slice(0, 200));
    await sleep(700);
    await stopServer();
    const stateB = readState();
    check('deletion: subscriptions and grants of deleted user gone from state',
      !(deleter.id in (stateB.pushSubscriptions || {}))
      && !JSON.stringify(stateB.pushSubscriptions || {}).includes(deleterSub.endpoint)
      && !(`${roomId}:${deleter.id}` in (stateB.roomAccessGrants || {})));
    check('boot cleanup: expired grant/kick removed from persisted state',
      !(`${roomId}:${outsider.id}` in (stateB.roomAccessGrants || {}))
      && !(`${roomId}:${outsider.id}` in (stateB.roomKickUntil || {})));

    // ── Phase C: restart with DB encryption — same state, encrypted ───
    await startServer({ DB_ENCRYPTION_KEY: 'slice17-test-encryption-key' });
    const guestEncrypted = await api('POST', `/api/rooms/${roomId}/join`, guest.token, {});
    const guestListEncrypted = await api('GET', '/api/push/subscriptions', guest.token);
    check('encrypted restart: grant and subscription still work',
      guestEncrypted.status === 200
      && guestListEncrypted.json.subscriptions.length === 1);
    await sleep(700);
    await stopServer();
    const rawFile = fs.readFileSync(dbFile, 'utf8');
    const envelope = JSON.parse(rawFile);
    check('encrypted at rest: envelope only, no endpoint/grant plaintext',
      envelope.encrypted === true && envelope.alg === 'aes-256-gcm'
      && !rawFile.includes(guestSub.endpoint)
      && !rawFile.includes(`${roomId}:${guest.id}`));
    check('no server errors in log', !/\[api-error\]|Unhandled|TypeError/.test(serverLog),
      serverLog.slice(-400));
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData && fs.existsSync(stash)) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(dbFile)).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }
  console.log(`\nslice17: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
