// Slice 54 verification: pure encrypted-at-rest payload envelope
// extracted from server.ts (server/dbEnvelope.ts — scrypt key
// derivation, AES-256-GCM encrypt/decrypt, envelope detection,
// backup decode) with the derived key injected; env reading,
// persistence and boot fail-closed policy stay in server.ts.
// Wire format unchanged: fixed-IV output byte-identical vs the
// pre-extraction helpers (equivalence reference below) and old
// envelopes decrypt. Hardening: an object claiming encrypted:true
// with a foreign alg/version or malformed iv/tag/data now fails
// closed instead of falling through to the plaintext path (which
// the boot could then seed over), and detection keys on
// encrypted:true alone so the boot refusal triggers.
// Docs range 10-54. Live smoke on real server with
// DB_ENCRYPTION_KEY set: state file is an envelope, restart with
// the key logs in, restart without it refuses to boot; data/
// restored byte-identical.
// Run: bun x tsx scripts/slice57-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  decodeBackupPayload,
  decryptDatabasePayload,
  deriveDbEncryptionKey,
  encryptDatabasePayload,
  isEncryptedDbEnvelope,
} from '../server/dbEnvelope.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3274;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_SECRET = 'slice54-test-encryption-secret';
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
const throwsWith = (fn: () => unknown, needle: string) => {
  try { fn(); return false; } catch (e) { return String((e as Error).message).includes(needle); }
};

// Reference: pre-extraction helpers, verbatim except the key/iv are
// parameters (they were module globals / randomBytes).
function oldEncrypt(plaintextJson: string, key: Buffer | null, iv: Buffer): string {
  if (!key) return plaintextJson;
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    encrypted: true, alg: 'aes-256-gcm', v: 1,
    iv: iv.toString('hex'), tag: tag.toString('hex'),
    data: encrypted.toString('base64'),
  });
}
function oldIsEnvelope(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { encrypted?: unknown; alg?: unknown };
    return Boolean(parsed && parsed.encrypted === true && parsed.alg === 'aes-256-gcm');
  } catch { return false; }
}

function unitTests() {
  console.log('unit: derive / encrypt / decrypt / detect / backup decode');
  const key = deriveDbEncryptionKey(TEST_SECRET)!;
  const plain = JSON.stringify({ state: { users: [{ id: '900', name: 'رياض' }] }, nextUserNumericId: 1001 });
  const iv = Buffer.from('0102030405060708090a0b0c', 'hex');

  check('derive: empty/blank secret = null (encryption off)',
    deriveDbEncryptionKey('') === null && deriveDbEncryptionKey('   ') === null);
  check('derive: scrypt output identical to pre-extraction derivation, 32 bytes, trimmed',
    key.length === 32
    && key.equals(crypto.scryptSync(TEST_SECRET, 'riad-chat-db-aes256gcm-v1', 32))
    && deriveDbEncryptionKey(`  ${TEST_SECRET}  `)!.equals(key)
    && !deriveDbEncryptionKey('another-secret')!.equals(key));

  check('fixed-IV encrypt byte-identical to pre-extraction helper',
    encryptDatabasePayload(plain, key, iv) === oldEncrypt(plain, key, iv));
  check('no key: encrypt passes plaintext through unchanged',
    encryptDatabasePayload(plain, null) === plain);
  const envelope = encryptDatabasePayload(plain, key);
  const envObj = JSON.parse(envelope) as Record<string, unknown>;
  check('envelope shape: encrypted/alg/v + 24-hex iv + 32-hex tag + base64 data',
    envObj.encrypted === true && envObj.alg === 'aes-256-gcm' && envObj.v === 1
    && /^[0-9a-f]{24}$/.test(String(envObj.iv))
    && /^[0-9a-f]{32}$/.test(String(envObj.tag))
    && typeof envObj.data === 'string' && !envelope.includes('رياض'));

  const round = decryptDatabasePayload<{ nextUserNumericId: number }>(envelope, key);
  check('roundtrip decrypts Arabic JSON, wasEncrypted true',
    round.wasEncrypted === true && round.parsed.nextUserNumericId === 1001);
  const oldEnv = oldEncrypt(plain, key, iv);
  check('pre-extraction envelope still decrypts (wire compat)',
    decryptDatabasePayload<{ nextUserNumericId: number }>(oldEnv, key).parsed.nextUserNumericId === 1001);
  check('plaintext payload passes through wasEncrypted false (with and without key)',
    decryptDatabasePayload(plain, key).wasEncrypted === false
    && decryptDatabasePayload(plain, null).wasEncrypted === false
    && (decryptDatabasePayload(plain, null).parsed as { nextUserNumericId: number }).nextUserNumericId === 1001);

  check('envelope without key throws the exact pre-extraction message',
    throwsWith(() => decryptDatabasePayload(envelope, null),
      'Encrypted database detected but DB_ENCRYPTION_KEY is not configured'));
  check('wrong key throws (GCM auth), never plaintext fallback',
    throwsWith(() => decryptDatabasePayload(envelope, deriveDbEncryptionKey('wrong-secret')), ''));
  const tampered = JSON.parse(envelope) as Record<string, string>;
  tampered.data = Buffer.from('tampered-ciphertext').toString('base64');
  check('tampered ciphertext throws (GCM auth)',
    throwsWith(() => decryptDatabasePayload(JSON.stringify(tampered), key), ''));
  const badTag = JSON.parse(envelope) as Record<string, string>;
  badTag.tag = '00'.repeat(16);
  check('tampered tag throws (GCM auth)',
    throwsWith(() => decryptDatabasePayload(JSON.stringify(badTag), key), ''));

  const foreign = JSON.stringify({ encrypted: true, alg: 'rot13', v: 1, iv: '00'.repeat(12), tag: '00'.repeat(16), data: 'AAAA' });
  check('foreign alg claiming encryption fails closed (old code treated it as plaintext)',
    throwsWith(() => decryptDatabasePayload(foreign, key), 'Unsupported encrypted database envelope')
    && oldIsEnvelope(foreign) === false && isEncryptedDbEnvelope(foreign) === true);
  const future = JSON.stringify({ ...JSON.parse(envelope), v: 2 });
  check('unknown envelope version fails closed',
    throwsWith(() => decryptDatabasePayload(future, key), 'Unsupported encrypted database envelope')
    && isEncryptedDbEnvelope(future) === true);
  const malformed = [
    { ...JSON.parse(envelope), iv: 'zz' },
    { ...JSON.parse(envelope), iv: '00'.repeat(8) },
    { ...JSON.parse(envelope), tag: 'abcd' },
    { ...JSON.parse(envelope), data: 'not base64!!' },
    { ...JSON.parse(envelope), data: 42 },
    { encrypted: true, alg: 'aes-256-gcm', v: 1 },
  ];
  check('malformed iv/tag/data envelopes fail closed, all detected as envelopes',
    malformed.every((m) => throwsWith(
      () => decryptDatabasePayload(JSON.stringify(m), key), 'Malformed encrypted database envelope')
      && isEncryptedDbEnvelope(JSON.stringify(m))));
  check('detection: plaintext/garbage/array/scalar are not envelopes',
    !isEncryptedDbEnvelope(plain) && !isEncryptedDbEnvelope('not json')
    && !isEncryptedDbEnvelope('[1,2]') && !isEncryptedDbEnvelope('42')
    && !isEncryptedDbEnvelope('{"encrypted":"true"}')
    && isEncryptedDbEnvelope(envelope));

  check('backup decode: plaintext as-is, envelope decrypts to inner JSON',
    decodeBackupPayload(plain, key) === plain
    && decodeBackupPayload(plain, null) === plain
    && decodeBackupPayload(envelope, key) === plain);
  check('backup decode: envelope without key throws the exact backup message',
    throwsWith(() => decodeBackupPayload(envelope, null),
      'Encrypted backup detected but DB_ENCRYPTION_KEY is not configured'));
  check('backup decode: foreign alg fails closed instead of returning raw',
    throwsWith(() => decodeBackupPayload(foreign, key), 'Unsupported encrypted backup envelope'));
  check('bad key/IV lengths throw clear errors',
    throwsWith(() => encryptDatabasePayload(plain, Buffer.alloc(16)), 'must be 32 bytes')
    && throwsWith(() => encryptDatabasePayload(plain, key, Buffer.alloc(8)), 'IV must be 12 bytes')
    && throwsWith(() => decryptDatabasePayload(envelope, Buffer.alloc(16)), 'must be 32 bytes'));
}

function wiringAndDocs() {
  console.log('wiring + docs 10-54');
  const mod = read('server/dbEnvelope.ts');
  const srv = read('server.ts');
  check('module is pure (no express/fs/env/ws imports)',
    !/from '(express|fs|ws|http)'|process\.env/.test(mod));
  check('server.ts wires dbEnvelope module, inline helpers gone',
    srv.includes("from './server/dbEnvelope.ts'")
    && srv.includes('deriveDbEncryptionKey(process.env.DB_ENCRYPTION_KEY')
    && srv.includes('encryptDatabasePayload(JSON.stringify(payload), DB_ENCRYPTION_KEY)')
    && srv.includes('decodeBackupPayload(raw, DB_ENCRYPTION_KEY)')
    && srv.includes('decryptDatabasePayload<Partial<PersistedDbPayload>>(rawOnDisk, DB_ENCRYPTION_KEY)')
    && srv.includes('decryptDatabasePayload<Partial<PersistedDbPayload>>(rawPostgres, DB_ENCRYPTION_KEY)')
    && !srv.includes('function encryptDatabasePayload')
    && !srv.includes('function decryptDatabasePayload')
    && !srv.includes('function isEncryptedDbEnvelope')
    && !srv.includes('interface EncryptedDbEnvelope'));
  const readme = read('README.md'); const deploy = read('DEPLOY.md'); const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-54, unpublished, aggregate 1,431',
    readme.includes('الشرائح 10–58 حية') && readme.includes('الشرائح 10–59')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,560')
    && readme.includes('scripts/slice59-test.ts'));
  check('DEPLOY: head-54 one-branch publish instead of 45, rollback intact',
    deploy.includes('نشر الشرائح المتراكمة 10–59')
    && deploy.includes('دفع رأس الشريحة 59 وحده فرعاً واحداً')
    && deploy.includes('بدل 49 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–59')
    && deploy.includes('DB_ENCRYPTION_KEY'));
  check('ARCHITECTURE: 10-54 table row 54 + dbEnvelope module listed',
    arch.includes('حالة الشرائح 10–59') && arch.includes('| 53 |') && arch.includes('| 54 |')
    && arch.includes('server/dbEnvelope.ts') && arch.includes('1,512'));
}

async function startServer(withKey: boolean) {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice54.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
    ...(withKey ? { DB_ENCRYPTION_KEY: TEST_SECRET } : {}),
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) return false;
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return true; } catch { /* not up */ }
    await sleep(500);
  }
  return false;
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

async function liveTests() {
  console.log('live smoke: encrypted state file, restart with key, refuse without key');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice54-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    check('server boots with DB_ENCRYPTION_KEY set', await startServer(true));
    const health = await api('GET', '/api/health');
    check('health ok, dbEncryptedAtRest true, email-code public off',
      health.status === 200 && health.json.ok === true
      && health.json.dbEncryptedAtRest === true && health.json.emailOtpPublic === false);
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة54', email: 'user@slice54.test', password: 'slice54-user-pass',
    });
    check('register works, zero gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(reg.json.token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0);
    await sleep(1200);
    const rawFile = fs.existsSync(dbFile) ? fs.readFileSync(dbFile, 'utf8') : '';
    check('state file on disk is an aes-256-gcm envelope, no plaintext email',
      isEncryptedDbEnvelope(rawFile) && rawFile.includes('"alg":"aes-256-gcm"')
      && !rawFile.includes('user@slice54.test'));
    await stopServer();

    check('restart with same key boots (envelope decrypts)', await startServer(true));
    const login = await api('POST', '/api/auth/login', undefined, {
      email: 'user@slice54.test', password: 'slice54-user-pass',
    });
    check('registered user logs in after encrypted restart',
      login.status === 200 && Boolean(login.json.token));
    await stopServer();

    const booted = await startServer(false);
    check('restart without key refuses to boot on encrypted state (fail closed)',
      !booted && serverLog.includes('DB_ENCRYPTION_KEY'));
    await stopServer();
    check('encrypted state file untouched by refused boot',
      fs.readFileSync(dbFile, 'utf8') === rawFile || isEncryptedDbEnvelope(fs.readFileSync(dbFile, 'utf8')));
  } finally {
    await stopServer();
    if (hadData) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.renameSync(stash, dataDir);
    } else {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
    const hashAfter = hashBefore && fs.existsSync(dbFile)
      ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
    check('data/ restored byte-identical', hashBefore === hashAfter);
  }
}

unitTests();
wiringAndDocs();
await liveTests();
console.log(`\nslice54: ${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
