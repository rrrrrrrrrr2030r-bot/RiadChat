// Slice 20 verification: (1) owner TOTP (server/ownerTotp.ts) against
// RFC 4648 base32 and RFC 6238 test vectors, window/replay/lockout,
// recovery codes hashed + one-time, manager lifecycle with fake clock;
// (2) gifts module extracted unchanged (catalog resolution, clamp,
// recipient rewards); (3) live local server: disabled-by-default (no
// gate), setup/confirm, sensitive owner mutation gated after restart
// (step-up grant is in-memory), inline x-owner-totp header, recovery
// code step-up + disable, secret never in state sync, legacy gift
// route still charges through the extracted module.
// Run: bun x tsx scripts/slice20-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  createOwnerTotp,
  findRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  sanitizeOwnerTotpRecord,
  totpAt,
  verifyTotpCode,
  type OwnerTotpRecord,
} from '../server/ownerTotp.ts';
import {
  LEGACY_GIFT_CATALOG,
  clampGiftQuantity,
  giftRecipientRewards,
  resolveGift,
} from '../server/gifts.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3240;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice20.test';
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

// ---------- 1) RFC vectors + primitives ----------
function vectorTests() {
  console.log('rfc vectors + primitives');
  // RFC 4648 base32 vectors
  const vectors: Array<[string, string]> = [
    ['', ''], ['f', 'MY'], ['fo', 'MZXQ'], ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'], ['fooba', 'MZXW6YTB'], ['foobar', 'MZXW6YTBOI'],
  ];
  check('base32 RFC4648 encode vectors',
    vectors.every(([plain, encoded]) => base32Encode(Buffer.from(plain)) === encoded));
  check('base32 decode round-trip + padding tolerated',
    vectors.every(([plain, encoded]) => base32Decode(encoded)?.toString() === plain)
    && base32Decode('MZXW6YTBOI======')?.toString() === 'foobar');
  check('base32 invalid rejected', base32Decode('not!base32') === null && base32Decode('0189') === null);

  // RFC 6238 Appendix B vectors (8 digits)
  const sha1Secret = Buffer.from('12345678901234567890');
  const sha1Vectors: Array<[number, string]> = [
    [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
    [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
  ];
  check('totp RFC6238 SHA1 vectors',
    sha1Vectors.every(([t, code]) => totpAt(sha1Secret, t * 1000, { digits: 8 }) === code));
  check('totp RFC6238 SHA256/SHA512 vectors',
    totpAt(Buffer.from('12345678901234567890123456789012'), 59000, { digits: 8, algorithm: 'sha256' }) === '46119246'
    && totpAt(Buffer.from('1234567890123456789012345678901234567890123456789012345678901234'), 59000, { digits: 8, algorithm: 'sha512' }) === '90693936');

  const secret = base32Encode(sha1Secret);
  const now = 1234567890 * 1000;
  const code = totpAt(sha1Secret, now);
  check('verify accepts current step', verifyTotpCode(secret, code, now).ok);
  check('verify accepts ±1 step (clock skew)',
    verifyTotpCode(secret, totpAt(sha1Secret, now - 30000), now).ok
    && verifyTotpCode(secret, totpAt(sha1Secret, now + 30000), now).ok);
  check('verify rejects ±2 steps and malformed codes',
    !verifyTotpCode(secret, totpAt(sha1Secret, now - 60000), now).ok
    && !verifyTotpCode(secret, '12345', now).ok
    && !verifyTotpCode(secret, 'abcdef', now).ok);
  const matched = verifyTotpCode(secret, code, now);
  check('replay of used counter rejected',
    matched.ok && !verifyTotpCode(secret, code, now, matched.counter).ok);
  check('otpauth uri shape',
    buildOtpAuthUri(secret, 'owner@test').startsWith('otpauth://totp/RiadChat%3Aowner%40test?secret=')
    && buildOtpAuthUri(secret, 'owner@test').includes('digits=6&period=30'));

  const codes = generateRecoveryCodes();
  const hashes = codes.map(hashRecoveryCode);
  check('recovery codes: 8 unique, hashed storage, find + normalize',
    codes.length === 8 && new Set(codes).size === 8
    && hashes.every((h) => /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(h))
    && !hashes.join(' ').includes(codes[0].replace(/-/g, ''))
    && findRecoveryCode(codes[3].toLowerCase().replace(/-/g, ' '), hashes) === 3
    && findRecoveryCode('AAAA-AAAA-AAAA-AAAA', hashes) === -1);
}

// ---------- 2) manager lifecycle (fake clock) ----------
function managerTests() {
  console.log('owner totp manager lifecycle');
  let nowMs = 1_700_000_000_000;
  const state: { ownerTotp?: OwnerTotpRecord } = {};
  let changes = 0;
  const mgr = createOwnerTotp({ state: () => state, onChanged: () => { changes++; }, now: () => nowMs });
  const codeFor = (secret: string, at = nowMs) => totpAt(base32Decode(secret)!, at);
  const wrongFor = (secret: string) => {
    const good = codeFor(secret);
    return good === '000000' ? '000001' : '000000';
  };

  check('disabled by default, verify refused Arabic',
    !mgr.isEnabled() && mgr.status().enabled === false
    && (() => { const r = mgr.verify('123456'); return !r.ok && hasArabic(r.error); })());

  const setup = mgr.beginSetup('owner@test');
  check('setup returns secret+uri once, still not enabled',
    setup.ok && Boolean(setup.secretBase32) && Boolean(setup.otpauthUri) && !mgr.isEnabled()
    && mgr.status().pending === true);
  const secret = setup.ok ? setup.secretBase32! : '';
  const badConfirm = mgr.confirmSetup(wrongFor(secret));
  check('confirm with wrong code refused, still disabled',
    !badConfirm.ok && badConfirm.status === 403 && !mgr.isEnabled());
  const confirmed = mgr.confirmSetup(codeFor(secret));
  check('confirm with correct code enables + 8 recovery codes',
    confirmed.ok && mgr.isEnabled() && confirmed.recoveryCodes?.length === 8
    && mgr.status().recoveryCodesRemaining === 8);
  const recovery = confirmed.ok ? confirmed.recoveryCodes! : [];
  check('stored record holds hashes, never plain recovery codes',
    !JSON.stringify(state).includes(recovery[0].replace(/-/g, '')));
  const setupAgain = mgr.beginSetup('owner@test');
  check('setup while enabled -> 409', !setupAgain.ok && setupAgain.status === 409);
  check('replay of confirm code refused', !mgr.verify(codeFor(secret)).ok);

  nowMs += 31_000;
  check('next-step code verifies', mgr.verify(codeFor(secret)).ok);
  check('recovery code verifies once then is consumed',
    mgr.verify(recovery[0]).ok && mgr.status().recoveryCodesRemaining === 7
    && !mgr.verify(recovery[0]).ok);

  // Lockout: 5 failures lock for 5 minutes even for a correct code.
  for (let i = 0; i < 5; i++) mgr.verify(wrongFor(secret));
  nowMs += 31_000;
  const locked = mgr.verify(codeFor(secret));
  check('lockout after 5 failures (429 Arabic)',
    !locked.ok && locked.status === 429 && hasArabic(locked.error));
  nowMs += 5 * 60_000 + 1000;
  check('correct code works after lock expiry', mgr.verify(codeFor(secret)).ok);

  const regen = mgr.regenerateRecoveryCodes(recovery[1]);
  check('regenerate via recovery code, old codes dead',
    regen.ok && regen.recoveryCodes?.length === 8
    && !mgr.verify(recovery[2]).ok);
  const newRecovery = regen.ok ? regen.recoveryCodes! : [];
  check('disable via recovery code clears record',
    mgr.disable(newRecovery[0]).ok && !mgr.isEnabled()
    && state.ownerTotp?.secretBase32 === undefined);

  // Pending expiry + sanitize
  const setup2 = mgr.beginSetup('owner@test');
  const secret2 = setup2.ok ? setup2.secretBase32! : '';
  nowMs += 11 * 60_000;
  const expired = mgr.confirmSetup(codeFor(secret2));
  check('expired pending setup cannot confirm',
    !expired.ok && expired.code === 'OWNER_TOTP_NO_PENDING' && !mgr.isEnabled());
  check('sanitize drops garbage / enabled-without-secret / expired pending',
    sanitizeOwnerTotpRecord('junk', nowMs) === undefined
    && sanitizeOwnerTotpRecord({ enabled: true }, nowMs) === undefined
    && sanitizeOwnerTotpRecord(
      { enabled: false, pendingSecretBase32: secret2, pendingExpiresAt: nowMs - 1000 }, nowMs
    ) === undefined);
  const kept = sanitizeOwnerTotpRecord(
    { enabled: true, secretBase32: secret2, recoveryCodeHashes: ['bad', hashRecoveryCode(recovery[3])] },
    nowMs
  );
  check('sanitize keeps valid enabled record, filters bad hashes',
    kept?.enabled === true && kept.recoveryCodeHashes?.length === 1);
  check('every mutation scheduled a save', changes > 10);
}

// ---------- 3) gifts module ----------
function giftTests() {
  console.log('gifts module');
  check('legacy catalog intact (14 gifts, dragon 100M)',
    Object.keys(LEGACY_GIFT_CATALOG).length === 14
    && LEGACY_GIFT_CATALOG['gift-dragon'].costGold === 100_000_000);
  const catalog = [
    { id: 'gift-star', name: 'نجمة المالك', costGold: 999, heatGain: 111, icon: '⭐', active: true },
    { id: 'gift-crown', name: 'معطلة', costGold: 1, heatGain: 1, icon: 'x', active: false },
  ];
  check('state catalog wins over legacy',
    resolveGift(catalog, 'gift-star')?.costGold === 999);
  check('inactive catalog entry falls back to legacy',
    resolveGift(catalog, 'gift-crown')?.costGold === 250_000);
  check('legacy fallback + unknown undefined',
    resolveGift(undefined, 'gift-hi')?.costGold === 300
    && resolveGift(catalog, 'nope') === undefined);
  check('quantity clamp 1..100 default 1',
    clampGiftQuantity(undefined) === 1 && clampGiftQuantity(0) === 1
    && clampGiftQuantity(3.9) === 3 && clampGiftQuantity(500) === 100);
  check('recipient rewards (no min-1 diamond loop)',
    giftRecipientRewards(300).diamondBonus === 0
    && giftRecipientRewards(300).charismaGain === 1
    && giftRecipientRewards(1_000_000).diamondBonus === 50
    && giftRecipientRewards(1_000_000).charismaGain === 100);
}

// ---------- 4) live server ----------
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
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: OWNER_EMAIL,
    PRIMARY_ADMIN_PASSWORD: OWNER_PASS,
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
async function api(method: string, p: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

async function liveTests() {
  console.log('live server owner totp + legacy gift');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice20-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = String(ownerLogin.json.token || '');
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مختبر شريحة 20', email: 'user@slice20.test', password: 'slice20-user-pass',
    });
    const userToken = String(reg.json.token || '');
    const userId = String((reg.json.user as Record<string, unknown>)?.id || '');
    check('owner + user logged in', Boolean(ownerToken && userToken && userId));

    const statusOff = await api('GET', '/api/admin/totp/status', ownerToken);
    check('totp disabled by default', statusOff.json.enabled === false && statusOff.json.pending === false);
    check('non-owner status 403, anon 401',
      (await api('GET', '/api/admin/totp/status', userToken)).status === 403
      && (await api('GET', '/api/admin/totp/status')).status === 401);
    const grantOff = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken, { deltaGold: 5000 });
    check('sensitive action ungated while disabled', grantOff.status === 200 && grantOff.json.ok === true,
      JSON.stringify(grantOff.json).slice(0, 200));

    const setup = await api('POST', '/api/admin/totp/setup', ownerToken, {});
    const secret = String(setup.json.secret || '');
    check('setup returns secret + otpauth uri',
      setup.status === 200 && secret.length >= 26 && String(setup.json.otpauthUri).startsWith('otpauth://totp/'));
    const grantPending = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken, { deltaGold: 100 });
    check('pending setup enforces nothing', grantPending.status === 200);
    const goodCode = totpAt(base32Decode(secret)!, Date.now());
    const wrongCode = goodCode === '000000' ? '000001' : '000000';
    check('confirm wrong code 403 Arabic',
      await api('POST', '/api/admin/totp/confirm', ownerToken, { code: wrongCode })
        .then((r) => r.status === 403 && hasArabic(r.json.error)));
    const confirm = await api('POST', '/api/admin/totp/confirm', ownerToken, { code: goodCode });
    const recovery = (confirm.json.recoveryCodes as string[]) || [];
    check('confirm enables + recovery codes shown once',
      confirm.status === 200 && confirm.json.enabled === true && recovery.length === 8);
    const statusOn = await api('GET', '/api/admin/totp/status', ownerToken);
    check('status enabled, secret absent from status + state sync',
      statusOn.json.enabled === true && statusOn.json.recoveryCodesRemaining === 8
      && !JSON.stringify(statusOn.json).includes(secret));
    const stateSync = await api('GET', '/api/state', ownerToken);
    check('owner state sync has no totp secret/record',
      !JSON.stringify(stateSync.json).includes(secret)
      && !JSON.stringify(stateSync.json).includes('ownerTotp'));
    const grantStepUp = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken, { deltaGold: 100 });
    check('confirm opened step-up grant', grantStepUp.status === 200);

    // Restart: record persists, in-memory step-up grant does not.
    await stopServer();
    await startServer();
    const ownerLogin2 = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken2 = String(ownerLogin2.json.token || '');
    const statusRestart = await api('GET', '/api/admin/totp/status', ownerToken2);
    check('enabled persists across restart, login never gated',
      Boolean(ownerToken2) && statusRestart.json.enabled === true
      && statusRestart.json.stepUpActive === false);
    const grantGated = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken2, { deltaGold: 100 });
    check('sensitive action gated after restart (403 OWNER_TOTP_REQUIRED Arabic)',
      grantGated.status === 403 && grantGated.json.code === 'OWNER_TOTP_REQUIRED'
      && hasArabic(grantGated.json.error));
    const grantBadHeader = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken2,
      { deltaGold: 100 }, { 'x-owner-totp': '000000' === goodCode ? '000001' : '000000' });
    check('wrong inline code refused', grantBadHeader.status === 403 && grantBadHeader.json.code === 'OWNER_TOTP_INVALID');
    const grantRecovery = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken2,
      { deltaGold: 100 }, { 'x-owner-totp': recovery[0] });
    check('recovery code inline header opens gate', grantRecovery.status === 200);
    const grantAfter = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken2, { deltaGold: 100 });
    check('step-up grant covers following actions', grantAfter.status === 200);
    const overview = await api('GET', '/api/admin/overview', ownerToken2);
    check('admin GET overview still readable', overview.status === 200 && overview.json.ok === true);

    const disable = await api('POST', '/api/admin/totp/disable', ownerToken2, { code: recovery[1] });
    check('disable with recovery code', disable.status === 200 && disable.json.enabled === false);
    const grantDisabled = await api('POST', `/api/admin/users/${userId}/grant`, ownerToken2, { deltaGold: 100 });
    check('gate lifted after disable', grantDisabled.status === 200);

    // Legacy gift route through extracted module: user gifts room owner.
    const roomRes = await api('POST', '/api/rooms/create', ownerToken2, { title: 'غرفة هدايا الشريحة 20' });
    const roomId = String((roomRes.json.room as Record<string, unknown>)?.id
      || (roomRes.json.state as Record<string, unknown>)?.rooms
      && ((roomRes.json.state as { rooms: Array<{ id: string }> }).rooms[0]?.id) || '');
    check('room created for gift test', Boolean(roomId), JSON.stringify(roomRes.json).slice(0, 200));
    const giftRes = await api('POST', `/api/rooms/${roomId}/gift`, userToken,
      { giftId: 'gift-hi', recipientId: '900', quantity: 2, clientMessageId: 'slice20-gift-1' });
    check('legacy gift charged via extracted module', giftRes.status === 200 && giftRes.json.ok === true,
      JSON.stringify(giftRes.json).slice(0, 200));
    const giftDup = await api('POST', `/api/rooms/${roomId}/gift`, userToken,
      { giftId: 'gift-hi', recipientId: '900', quantity: 2, clientMessageId: 'slice20-gift-1' });
    check('legacy gift duplicate not recharged', giftDup.json.duplicate === true);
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

vectorTests();
managerTests();
giftTests();
await liveTests();
console.log(`\nslice20: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
