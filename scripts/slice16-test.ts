// Slice 16 verification: room-access module extracted from server.ts
// (identical manager/ban/kick/members-only/password/sanitize behaviour),
// voice-provider decision behind a default-off SFU flag (relay unless
// LiveKit config is complete + valid; no connection, no tokens), and
// Web Push VAPID configuration only (public key endpoint, private key
// never exposed, no sending). Run: bun x tsx scripts/slice16-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRoomAccess } from '../server/roomAccess.ts';
import { resolveVoiceProvider } from '../server/voiceProvider.ts';
import { resolveWebPushConfig } from '../server/webPush.ts';
import type { UserAccount, VoiceRoom } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3230;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice16.test';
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
    'VOICE_SFU_ENABLED', 'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET',
    'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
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

function roomAccessUnitChecks() {
  const users = new Map<string, UserAccount>();
  const mkUser = (id: string, role: UserAccount['role'], extra: Partial<UserAccount> = {}) => {
    const u = { id, name: id, role, ...extra } as UserAccount;
    users.set(id, u);
    return u;
  };
  const admin = mkUser('900', 'USER');
  const owner = mkUser('u-owner', 'OWNER');
  const supervisor = mkUser('u-sup', 'SUPERVISOR');
  const roomOwner = mkUser('u-room-owner', 'USER');
  const guest = mkUser('u-guest', 'USER');
  const guest2 = mkUser('u-guest2', 'USER');
  const banned = mkUser('u-banned', 'USER', { isBanned: true });
  const passwords = new Set<string>();
  const access = createRoomAccess({
    primaryAdminId: () => '900',
    hasRoomPassword: (roomId) => passwords.has(roomId),
    findUser: (id) => users.get(id),
  });
  const room = {
    id: 'room-1', ownerId: 'u-room-owner', password: 'plain-should-hide',
    messages: [{ id: 'm1', text: 'داخل الغرفة' }],
  } as unknown as VoiceRoom;

  check('roomAccess: managers = primary admin/OWNER/SUPERVISOR/room owner',
    [admin, owner, supervisor, roomOwner].every((u) => access.isRoomManagerUser(room, u))
    && !access.isRoomManagerUser(room, guest)
    && !access.isRoomManagerUser(room, null));
  const anon = access.checkRoomAccess(room, null);
  check('roomAccess: anonymous 401 AUTH_REQUIRED Arabic',
    !anon.ok && anon.status === 401 && anon.code === 'AUTH_REQUIRED' && hasArabic(anon.error));
  check('roomAccess: managers pass even when locked/banned-listed',
    (() => {
      passwords.add('room-1');
      const lockedRoom = { ...room, bannedUserIds: ['u-room-owner', '900'] } as VoiceRoom;
      return access.checkRoomAccess(lockedRoom, roomOwner).ok
        && access.checkRoomAccess(lockedRoom, admin).ok;
    })());
  const bannedRes = access.checkRoomAccess(room, banned);
  const roomBannedRes = access.checkRoomAccess(
    { ...room, bannedUserIds: ['u-guest'] } as VoiceRoom, guest);
  check('roomAccess: account-banned and room-banned 403 ROOM_BANNED',
    !bannedRes.ok && bannedRes.code === 'ROOM_BANNED'
    && !roomBannedRes.ok && roomBannedRes.code === 'ROOM_BANNED' && hasArabic(roomBannedRes.error));

  // Kick cooldown (open room: isolate from password check).
  passwords.delete('room-1');
  access.markRoomKick('room-1', 'u-guest');
  const kicked = access.checkRoomAccess(room, guest);
  check('roomAccess: kick cooldown 403 ROOM_KICKED, others unaffected',
    !kicked.ok && kicked.status === 403 && kicked.code === 'ROOM_KICKED'
    && access.checkRoomAccess(room, guest2).ok);
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60 * 1000;
  const afterCooldown = access.checkRoomAccess(room, guest);
  Date.now = realNow;
  check('roomAccess: kick cooldown expires after 10m', afterCooldown.ok);

  // Members-only: plain USER blocked, non-USER role passes.
  const membersRoom = { ...room, membersOnlyEntry: true } as VoiceRoom;
  const host = mkUser('u-host', 'HOST');
  const membersRes = access.checkRoomAccess(membersRoom, guest2);
  check('roomAccess: members-only blocks USER, allows HOST',
    !membersRes.ok && membersRes.code === 'ROOM_MEMBERS_ONLY'
    && access.checkRoomAccess(membersRoom, host).ok);

  // Password grant lifecycle. (Clear the guest's still-running kick
  // cooldown first so the password check is what answers.)
  access.clearUserRoomAccess('u-guest');
  passwords.add('room-1');
  const noGrant = access.checkRoomAccess(room, guest);
  check('roomAccess: locked room without grant 403 ROOM_PASSWORD_REQUIRED',
    !noGrant.ok && noGrant.code === 'ROOM_PASSWORD_REQUIRED' && hasArabic(noGrant.error));
  access.grantRoomAccess('room-1', 'u-guest');
  access.grantRoomAccess('room-1', 'u-guest2');
  check('roomAccess: grant admits', access.checkRoomAccess(room, guest).ok);
  Date.now = () => realNow() + 13 * 60 * 60 * 1000;
  const expired = access.checkRoomAccess(room, guest);
  Date.now = realNow;
  check('roomAccess: grant expires after 12h',
    !expired.ok && expired.code === 'ROOM_PASSWORD_REQUIRED');
  access.revokeRoomAccess('room-1', 'u-guest');
  check('roomAccess: individual revoke, other grant kept',
    !access.checkRoomAccess(room, guest).ok && access.checkRoomAccess(room, guest2).ok);
  access.revokeRoomAccess('room-1');
  check('roomAccess: room-wide revoke clears all grants',
    !access.checkRoomAccess(room, guest2).ok);

  // clearUserRoomAccess: grants + kicks across rooms, others kept.
  access.grantRoomAccess('room-1', 'u-guest');
  access.grantRoomAccess('room-2', 'u-guest');
  access.grantRoomAccess('room-1', 'u-guest2');
  passwords.add('room-2');
  const room2 = { ...room, id: 'room-2' } as VoiceRoom;
  access.markRoomKick('room-2', 'u-guest');
  access.clearUserRoomAccess('u-guest');
  check('roomAccess: clearUserRoomAccess drops grants+kicks everywhere, others kept',
    !access.checkRoomAccess(room, guest).ok
    && (() => { const r = access.checkRoomAccess(room2, guest);
      return !r.ok && r.code === 'ROOM_PASSWORD_REQUIRED'; })()
    && access.checkRoomAccess(room, guest2).ok);

  // Sanitize: password field hidden; locked messages hidden from
  // outsiders/anonymous, visible to granted insider and manager.
  const outsiderView = access.sanitizeRoomForClient(room, 'u-guest');
  const anonView = access.sanitizeRoomForClient(room, null);
  const insiderView = access.sanitizeRoomForClient(room, 'u-guest2');
  const managerView = access.sanitizeRoomForClient(room, 'u-room-owner');
  check('roomAccess: sanitize hides password, flags hasPassword/isLocked',
    !('password' in outsiderView) && outsiderView.hasPassword === true
    && outsiderView.isLocked === true);
  check('roomAccess: sanitize hides locked messages from outsider/anon',
    outsiderView.messages.length === 0 && anonView.messages.length === 0);
  check('roomAccess: sanitize shows locked messages to insider/manager',
    insiderView.messages.length === 1 && managerView.messages.length === 1);
  passwords.delete('room-1');
  const openView = access.sanitizeRoomForClient(
    { ...room, isLocked: false } as VoiceRoom, null);
  check('roomAccess: sanitize open room messages visible, not locked',
    openView.messages.length === 1 && openView.isLocked === false
    && openView.hasPassword === false);
}

function voiceProviderUnitChecks() {
  const def = resolveVoiceProvider({});
  check('voice: default relay, sfu off, not configured, Arabic reason',
    def.kind === 'relay' && def.sfuEnabled === false
    && def.livekitConfigured === false && def.reasonCode === 'SFU_DISABLED'
    && hasArabic(def.reason) && def.url === null);
  const keysOnly = resolveVoiceProvider({
    LIVEKIT_API_KEY: 'key-1', LIVEKIT_API_SECRET: 'secret-1',
    LIVEKIT_URL: 'wss://livekit.example.com',
  });
  check('voice: flag off with full keys still relay (configured signal only)',
    keysOnly.kind === 'relay' && keysOnly.sfuEnabled === false
    && keysOnly.livekitConfigured === true);
  const full = resolveVoiceProvider({
    VOICE_SFU_ENABLED: 'true', LIVEKIT_URL: 'wss://livekit.example.com',
    LIVEKIT_API_KEY: 'key-1', LIVEKIT_API_SECRET: 'secret-1',
  });
  check('voice: flag on + complete valid config selects livekit',
    full.kind === 'livekit' && full.sfuEnabled === true
    && full.livekitConfigured === true && full.reasonCode === 'LIVEKIT_READY'
    && full.url === 'wss://livekit.example.com');
  const httpsFull = resolveVoiceProvider({
    VOICE_SFU_ENABLED: 'TRUE', LIVEKIT_URL: 'https://livekit.example.com',
    LIVEKIT_API_KEY: 'key-1', LIVEKIT_API_SECRET: 'secret-1',
  });
  check('voice: https URL + case-insensitive flag accepted', httpsFull.kind === 'livekit');
  const incomplete = resolveVoiceProvider({
    VOICE_SFU_ENABLED: 'true', LIVEKIT_API_KEY: 'key-1',
  });
  check('voice: flag on but incomplete -> relay, missing named, no values',
    incomplete.kind === 'relay' && incomplete.sfuEnabled === false
    && incomplete.reasonCode === 'LIVEKIT_INCOMPLETE'
    && incomplete.reason.includes('LIVEKIT_URL')
    && incomplete.reason.includes('LIVEKIT_API_SECRET')
    && !incomplete.reason.includes('key-1'));
  for (const badUrl of ['livekit.example.com', 'ws://livekit.example.com',
    'http://livekit.example.com', 'wss://', 'not a url']) {
    const bad = resolveVoiceProvider({
      VOICE_SFU_ENABLED: 'true', LIVEKIT_URL: badUrl,
      LIVEKIT_API_KEY: 'key-1', LIVEKIT_API_SECRET: 'secret-1',
    });
    if (!(bad.kind === 'relay' && bad.reasonCode === 'LIVEKIT_URL_INVALID')) {
      check(`voice: invalid URL rejected (${badUrl})`, false, JSON.stringify(bad));
      return;
    }
  }
  check('voice: invalid/non-wss/https URLs -> relay LIVEKIT_URL_INVALID', true);
  check('voice: decision never contains api key/secret',
    !JSON.stringify(full).includes('secret-1')
    && !JSON.stringify(full).includes('key-1'));
}

function webPushUnitChecks() {
  const def = resolveWebPushConfig({});
  check('push: default disabled, no public key, sending not implemented',
    def.enabled === false && def.publicKey === null
    && def.reasonCode === 'VAPID_NOT_CONFIGURED'
    && def.sendingImplemented === false && hasArabic(def.reason));
  // Real P-256 keypair in VAPID wire shape.
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' }) as { x: string; y: string; d: string };
  const pub = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]).toString('base64url');
  const priv = jwk.d;
  const full = resolveWebPushConfig({
    VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv,
    VAPID_SUBJECT: 'mailto:owner@riadchat.example',
  });
  check('push: complete valid config enabled with public key only',
    full.enabled === true && full.publicKey === pub
    && full.subject === 'mailto:owner@riadchat.example'
    && full.reasonCode === 'VAPID_READY');
  check('push: private key never in config output',
    !JSON.stringify(full).includes(priv));
  const httpsSubject = resolveWebPushConfig({
    VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv,
    VAPID_SUBJECT: 'https://riadchat.example/push',
  });
  check('push: https subject accepted', httpsSubject.enabled === true);
  for (const badSubject of ['owner@riadchat.example', 'mailto:not-an-email',
    'http://riadchat.example', 'ftp://x.example']) {
    const bad = resolveWebPushConfig({
      VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: badSubject,
    });
    if (!(bad.enabled === false && bad.reasonCode === 'VAPID_SUBJECT_INVALID'
      && bad.publicKey === null)) {
      check(`push: invalid subject rejected (${badSubject})`, false, JSON.stringify(bad));
      return;
    }
  }
  check('push: invalid subjects -> disabled VAPID_SUBJECT_INVALID', true);
  const incomplete = resolveWebPushConfig({ VAPID_PUBLIC_KEY: pub });
  check('push: partial config -> disabled, missing named, public key withheld',
    incomplete.enabled === false && incomplete.reasonCode === 'VAPID_INCOMPLETE'
    && incomplete.publicKey === null
    && incomplete.reason.includes('VAPID_PRIVATE_KEY'));
  const badKeys = resolveWebPushConfig({
    VAPID_PUBLIC_KEY: 'AAAA', VAPID_PRIVATE_KEY: priv,
    VAPID_SUBJECT: 'mailto:owner@riadchat.example',
  });
  const badPriv = resolveWebPushConfig({
    VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: 'AAAA',
    VAPID_SUBJECT: 'mailto:owner@riadchat.example',
  });
  check('push: malformed key shapes -> disabled VAPID_KEYS_INVALID',
    badKeys.enabled === false && badKeys.reasonCode === 'VAPID_KEYS_INVALID'
    && badPriv.enabled === false && badPriv.reasonCode === 'VAPID_KEYS_INVALID');
}

async function main() {
  roomAccessUnitChecks();
  voiceProviderUnitChecks();
  webPushUnitChecks();
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice16-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();

    // ── Health: relay default + provider decision, no secrets ──────────
    const health = await api('GET', '/api/health');
    check('live health: voice stays websocket-relay by default',
      health.status === 200 && health.json.ok === true
      && health.json.stack.voice === 'websocket-relay');
    check('live health: voiceProvider relay/sfu off/not configured',
      health.json.stack.voiceProvider?.kind === 'relay'
      && health.json.stack.voiceProvider?.sfuEnabled === false
      && health.json.stack.voiceProvider?.livekitConfigured === false
      && health.json.stack.livekitConfigured === false,
      JSON.stringify(health.json.stack));
    const pushConfig = await api('GET', '/api/push/config');
    check('live push config: disabled, publicKey null, exact shape',
      pushConfig.status === 200 && pushConfig.json.enabled === false
      && pushConfig.json.publicKey === null
      && Object.keys(pushConfig.json).sort().join() === 'enabled,publicKey',
      JSON.stringify(pushConfig.json));

    // ── Locked room end-to-end through the extracted module ────────────
    const ownerLogin = await api('POST', '/api/auth/login', undefined,
      { email: OWNER_EMAIL, password: OWNER_PASS });
    check('owner login', Boolean(ownerLogin.json.token));
    const mk = async (i: number) => {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `شريحة16 ${i}`, email: `s16u${i}@slice16.test`, password: 's16-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      return { id: String(reg.json.user.id), token: reg.json.token as string };
    };
    const roomOwner = await mk(1);
    const guest = await mk(2);
    const roomRes = await api('POST', '/api/rooms/create', roomOwner.token,
      { title: 'غرفة مقفلة الشريحة 16' });
    const roomId = roomRes.json.room?.id as string;
    check('room created', Boolean(roomId), JSON.stringify(roomRes.json).slice(0, 160));
    const lock = await api('PATCH', `/api/rooms/${roomId}/settings`, roomOwner.token,
      { password: 'room-pass-16' });
    check('room password set via settings', lock.status === 200, String(lock.status));

    const joinNoPass = await api('POST', `/api/rooms/${roomId}/join`, guest.token, {});
    check('locked room: join without password 403 ROOM_PASSWORD_REQUIRED',
      joinNoPass.status === 403 && joinNoPass.json.code === 'ROOM_PASSWORD_REQUIRED'
      && hasArabic(joinNoPass.json.error), JSON.stringify(joinNoPass.json));
    const joinWrong = await api('POST', `/api/rooms/${roomId}/join`, guest.token,
      { password: 'wrong-pass' });
    check('locked room: join with wrong password still 403',
      joinWrong.status === 403 && joinWrong.json.code === 'ROOM_PASSWORD_REQUIRED');
    const verifyWrong = await api('POST', `/api/rooms/${roomId}/verify-password`,
      guest.token, { password: 'wrong-pass' });
    check('verify-password wrong 403 ROOM_PASSWORD_INVALID',
      verifyWrong.status === 403 && verifyWrong.json.code === 'ROOM_PASSWORD_INVALID');
    const joinRight = await api('POST', `/api/rooms/${roomId}/join`, guest.token,
      { password: 'room-pass-16' });
    check('locked room: join with password ok (grant issued)',
      joinRight.status === 200 && joinRight.json.ok === true,
      JSON.stringify(joinRight.json).slice(0, 200));
    const joinAgain = await api('POST', `/api/rooms/${roomId}/join`, guest.token, {});
    check('locked room: grant admits re-join without password',
      joinAgain.status === 200);
    const ownerJoin = await api('POST', `/api/rooms/${roomId}/join`, roomOwner.token, {});
    check('locked room: room owner joins without password', ownerJoin.status === 200);

    // Sanitized state: outsider sees locked room without messages/password.
    const outsider = await mk(3);
    const outState = await api('GET', '/api/state', outsider.token);
    const outRoom = (outState.json.state?.rooms || []).find((r: any) => r.id === roomId);
    check('state: outsider sees hasPassword/isLocked, no password, no messages',
      Boolean(outRoom) && outRoom.hasPassword === true && outRoom.isLocked === true
      && !('password' in outRoom) && (outRoom.messages || []).length === 0,
      JSON.stringify(outRoom).slice(0, 240));
    const guestState = await api('GET', '/api/state', guest.token);
    const guestRoom = (guestState.json.state?.rooms || []).find((r: any) => r.id === roomId);
    check('state: granted guest sees locked-room messages',
      Boolean(guestRoom) && (guestRoom.messages || []).length > 0);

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
  console.log(`\nslice16: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
