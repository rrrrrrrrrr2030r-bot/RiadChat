// Slice 8 verification: public email-code gate (EMAIL_OTP_PUBLIC, owner
// exception), owner-assisted password reset with session revocation, and
// DB_ENCRYPTION_KEY migration (plaintext -> encrypted on boot, fail-closed
// without the key). Run: bun x tsx scripts/slice8-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3222;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice8.test';
const OWNER_PASS = 'owner-pass-123';
const USER_EMAIL = 'a@slice8.test';
const OLD_PASS = 'old-pass-123456';
const NEW_PASS = 'new-pass-654321';
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;
let serverLog = '';

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}

async function startServer(extraEnv: Record<string, string> = {}, expectBoot = true) {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'BREVO_API_KEY', 'BREVO_FROM', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    ALLOW_OTP_PREVIEW: 'true',
    PRIMARY_ADMIN_EMAIL: OWNER_EMAIL,
    PRIMARY_ADMIN_PASSWORD: OWNER_PASS,
    ...extraEnv,
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  let exited = false;
  server.once('exit', () => { exited = true; });
  for (let i = 0; i < 80; i++) {
    if (exited) break;
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) {
        if (!expectBoot) throw new Error('server booted but was expected to refuse');
        return;
      }
    } catch (e) {
      if (!expectBoot && e instanceof Error && e.message.includes('expected to refuse')) throw e;
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!expectBoot && exited) return;
  throw new Error(`server did not start as expected (exited=${exited}):\n${serverLog.slice(-2000)}`);
}

async function stopServer() {
  if (!server) return;
  const proc = server;
  server = null;
  if (proc.exitCode === null) {
    proc.kill('SIGTERM');
    await Promise.race([
      new Promise((r) => proc.once('exit', r)),
      new Promise((r) => setTimeout(r, 5000)),
    ]);
    try { proc.kill('SIGKILL'); } catch { /* gone */ }
  }
  await new Promise((r) => setTimeout(r, 400));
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

const dbFile = () => path.join(root, 'data', 'riyadh-chat-db.json');
const hashFile = () => crypto.createHash('sha256').update(fs.readFileSync(dbFile())).digest('hex');

async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice8-stash');
  const hadData = fs.existsSync(dataDir);
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    // ── Phase A: EMAIL_OTP_PUBLIC off (default) ──────────────────────────
    await startServer();
    const health = await api('GET', '/api/health');
    check('health emailOtpPublic=false by default', health.json.emailOtpPublic === false);
    check('health dbEncryptedAtRest=false without key', health.json.dbEncryptedAtRest === false);

    const pubSend = await api('POST', '/api/auth/email/send-code', undefined, { email: USER_EMAIL });
    check('public send-code rejected 403', pubSend.status === 403 && pubSend.json.code === 'EMAIL_OTP_DISABLED', JSON.stringify(pubSend.json));
    check('rejection message is clear Arabic pointing to password/Google',
      String(pubSend.json.error || '').includes('كلمة المرور') && String(pubSend.json.error || '').includes('Google'));
    const pubVerify = await api('POST', '/api/auth/email/verify-code', undefined, { email: USER_EMAIL, code: '123456' });
    check('public verify-code rejected 403', pubVerify.status === 403 && pubVerify.json.code === 'EMAIL_OTP_DISABLED');

    const ownerSend = await api('POST', '/api/auth/email/send-code', undefined, { email: OWNER_EMAIL });
    check('owner email exception: code issued', ownerSend.status === 200 && Boolean(ownerSend.json.previewOtp), JSON.stringify(ownerSend.json).slice(0, 200));
    const ownerVerify = await api('POST', '/api/auth/email/verify-code', undefined, {
      email: OWNER_EMAIL, code: ownerSend.json.previewOtp,
    });
    check('owner email exception: verify logs owner in', Boolean(ownerVerify.json.token) && ownerVerify.json.user?.id === '900');

    const owner = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    check('owner password login', Boolean(owner.json.token));
    const ownerToken = owner.json.token as string;

    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم الاستعادة', email: USER_EMAIL, password: OLD_PASS,
    });
    check('user register', Boolean(reg.json.token), JSON.stringify(reg.json).slice(0, 200));
    const userToken = reg.json.token as string;
    const userId = reg.json.user.id as string;

    // ── Owner-assisted password reset ────────────────────────────────────
    const forbidden = await api('POST', `/api/admin/users/${userId}/reset-password`, userToken, { newPassword: NEW_PASS, confirm: true });
    check('non-owner reset rejected 403', forbidden.status === 403);
    const noConfirm = await api('POST', `/api/admin/users/${userId}/reset-password`, ownerToken, { newPassword: NEW_PASS });
    check('reset without confirm rejected 400', noConfirm.status === 400);
    const short = await api('POST', `/api/admin/users/${userId}/reset-password`, ownerToken, { newPassword: 'short', confirm: true });
    check('short new password rejected 400', short.status === 400);
    const ownerTarget = await api('POST', '/api/admin/users/900/reset-password', ownerToken, { newPassword: NEW_PASS, confirm: true });
    check('owner target rejected 400', ownerTarget.status === 400);
    const missing = await api('POST', '/api/admin/users/424242/reset-password', ownerToken, { newPassword: NEW_PASS, confirm: true });
    check('unknown user rejected 404', missing.status === 404);

    const reset = await api('POST', `/api/admin/users/${userId}/reset-password`, ownerToken, { newPassword: NEW_PASS, confirm: true });
    check('owner reset succeeds', reset.status === 200 && reset.json.ok === true && reset.json.sessionsRevoked === true, JSON.stringify(reset.json));

    const meOld = await api('GET', '/api/auth/me', userToken);
    check('old session revoked after reset', meOld.status === 401, `status=${meOld.status}`);
    const oldLogin = await api('POST', '/api/auth/login', undefined, { email: USER_EMAIL, password: OLD_PASS });
    check('old password no longer works', oldLogin.status === 401);
    const newLogin = await api('POST', '/api/auth/login', undefined, { email: USER_EMAIL, password: NEW_PASS });
    check('new password works', Boolean(newLogin.json.token));

    const overview = await api('GET', '/api/admin/overview', ownerToken);
    const audit = (overview.json.auditLog || []) as Array<Record<string, any>>;
    check('audit entry recorded', audit.some((a) => a.action === 'user-password-reset' && a.detail === userId));
    check('new password never appears in overview/audit', !JSON.stringify(overview.json).includes(NEW_PASS));

    await stopServer();
    const plainRaw = fs.readFileSync(dbFile(), 'utf8');
    check('state file is plaintext before key is set', !plainRaw.includes('"encrypted":true') && plainRaw.includes(USER_EMAIL));

    // ── Phase B: EMAIL_OTP_PUBLIC=true restores the public flow ─────────
    await startServer({ EMAIL_OTP_PUBLIC: 'true' });
    const healthB = await api('GET', '/api/health');
    check('health emailOtpPublic=true when enabled', healthB.json.emailOtpPublic === true);
    const pubSendB = await api('POST', '/api/auth/email/send-code', undefined, { email: 'b@slice8.test' });
    check('public send-code works when enabled', pubSendB.status === 200 && Boolean(pubSendB.json.previewOtp));
    const pubVerifyB = await api('POST', '/api/auth/email/verify-code', undefined, {
      email: 'b@slice8.test', code: pubSendB.json.previewOtp, name: 'مستخدم الرمز',
    });
    check('public verify-code works when enabled', Boolean(pubVerifyB.json.token));
    await stopServer();

    // ── Phase C: DB_ENCRYPTION_KEY migration on existing plaintext ──────
    const TEST_KEY = 'slice8-test-encryption-key-not-a-real-secret';
    await startServer({ DB_ENCRYPTION_KEY: TEST_KEY });
    const healthC = await api('GET', '/api/health');
    check('health dbEncryptedAtRest=true with key', healthC.json.dbEncryptedAtRest === true);
    const loginC = await api('POST', '/api/auth/login', undefined, { email: USER_EMAIL, password: NEW_PASS });
    check('existing account readable after key enabled', Boolean(loginC.json.token));
    await new Promise((r) => setTimeout(r, 600));
    const encRaw = fs.readFileSync(dbFile(), 'utf8');
    let envelope: Record<string, any> = {};
    try { envelope = JSON.parse(encRaw); } catch { /* checked below */ }
    check('state file rewritten as AES-256-GCM envelope on boot',
      envelope.encrypted === true && envelope.alg === 'aes-256-gcm');
    check('plaintext email no longer in state file', !encRaw.includes(USER_EMAIL));
    await stopServer();

    // Restart with the same key: encrypted state loads fine.
    await startServer({ DB_ENCRYPTION_KEY: TEST_KEY });
    const loginC2 = await api('POST', '/api/auth/login', undefined, { email: USER_EMAIL, password: NEW_PASS });
    check('encrypted state reloads with same key', Boolean(loginC2.json.token));
    await stopServer();
    const encHash = hashFile();

    // ── Phase D: missing key must fail closed, never overwrite ──────────
    await startServer({}, false);
    check('boot refused without key on encrypted state', serverLog.includes('DB_ENCRYPTION_KEY'));
    await stopServer();
    check('encrypted state untouched after refused boot', hashFile() === encHash);

    // And with the key back, everything is still there.
    await startServer({ DB_ENCRYPTION_KEY: TEST_KEY });
    const loginD = await api('POST', '/api/auth/login', undefined, { email: USER_EMAIL, password: NEW_PASS });
    check('state intact after fail-closed episode', Boolean(loginD.json.token));
    await stopServer();
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
  }
  console.log(`\nSlice 8: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
