// Slice 24 verification: (1) focus trap + dialog semantics + 44px
// close targets for the remaining windows (agencies x4 with
// independent open states, agency-dashboard add-host, DataOps owner
// confirmation, system archive-moderator, legal, notification panel,
// user profile card), Escape only where closing was already allowed;
// (2) pure auth module extracted to server/auth.ts (scrypt password
// hash/verify, email/phone normalisation, Arabic/Persian login-digit
// normalisation, OTP code generation + constant-time comparison) —
// verbatim, no behaviour/message/code change; (3) live local server:
// register/login (case-insensitive email), wrong password, duplicate
// email, Arabic-digit phone set + login, owner email-code OTP
// (wrong then correct), public email-code still gated. data/
// restored byte-identical.
// Run: bun x tsx scripts/slice24-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  generateOtpCode,
  hashPassword,
  normalizeEmail,
  normalizeLoginDigits,
  normalizePhone,
  otpCodesMatch,
  verifyPassword,
} from '../server/auth.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3244;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice24.test';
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
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const count = (s: string, sub: string) => s.split(sub).length - 1;

// ---------- 1) dialog trap wiring (remaining windows) ----------
function trapWiringTests() {
  console.log('focus trap + semantics: remaining windows');
  const agencies = read('src/components/AgenciesView.tsx');
  check('agencies: 4 independent traps (states not mutually exclusive)',
    agencies.includes('useFocusTrap(pickerOpen, () => setPickerOpen(false))')
    && agencies.includes('useFocusTrap(stockModalOpen, () => setStockModalOpen(false))')
    && agencies.includes('useFocusTrap(statsOpen, () => setStatsOpen(false))')
    && agencies.includes('useFocusTrap(linkModalOpen, () => setLinkModalOpen(false))')
    && ['pickerTrapRef', 'stockTrapRef', 'statsTrapRef', 'linkTrapRef']
      .every((r) => agencies.includes(`ref={${r}}`)));
  check('agencies: 4x dialog/modal/Arabic label + 44px labelled closes',
    count(agencies, 'role="dialog"') === 4
    && count(agencies, 'aria-modal="true"') === 4
    && agencies.includes('aria-label="تحديد حساب المستفيد"')
    && agencies.includes('aria-label="شراء ذهبية وكيل الشحن"')
    && agencies.includes('aria-label="إحصائيات مبيعات الوكالة"')
    && agencies.includes('aria-label="رابط إعادة الشحن الشخصي"')
    && count(agencies, 'w-11 h-11 shrink-0 rounded-full bg-slate-100') === 4
    && count(agencies, 'aria-label="إغلاق"') === 4);

  const dash = read('src/components/AgencyDashboardView.tsx');
  check('agency dashboard add-host: trap + dialog/modal/label + 44px close',
    dash.includes('useFocusTrap(addHostOpen, () => setAddHostOpen(false))')
    && dash.includes('ref={addHostTrapRef}')
    && dash.includes('role="dialog"') && dash.includes('aria-modal="true"')
    && dash.includes('aria-label="تعيين مضيف جديد في الوكالة"')
    && dash.includes('w-11 h-11 shrink-0 rounded-full bg-[#1C124D]'));

  const ops = read('src/components/DataOpsPanel.tsx');
  check('dataops confirm: trap above early return + alertdialog/modal/dynamic label',
    ops.includes('useFocusTrap(Boolean(confirmModal), () => setConfirmModal(null))')
    && ops.indexOf('useFocusTrap(Boolean(confirmModal)')
      < ops.indexOf('if (!isPrimaryAdmin) {')
    && ops.includes('ref={confirmTrapRef}')
    && ops.includes('role="alertdialog"') && ops.includes('aria-modal="true"')
    && ops.includes('aria-label={confirmModal.title}')
    && ops.includes('onClick={() => setConfirmModal(null)}'));
  check('dataops confirm: 44px close + cancel/confirm buttons',
    ops.includes('w-11 h-11 shrink-0 rounded-lg hover:bg-slate-800')
    && ops.includes('min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold')
    && ops.includes('min-h-[44px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-xs font-extrabold text-slate-950 cursor-pointer'));

  const system = read('src/components/SystemView.tsx');
  check('system archive-mod: trap + dialog/modal/label + 44px buttons',
    system.includes('useFocusTrap(Boolean(pendingArchiveMod)')
    && system.includes('ref={archiveTrapRef}')
    && system.includes('role="dialog"') && system.includes('aria-modal="true"')
    && system.includes('aria-label="تأكيد أرشفة المشرف"')
    && count(system, 'min-h-[44px] px-4 rounded-xl') === 2);

  const legal = read('src/components/LegalView.tsx');
  check('legal: trap(true,onClose) + dialog/modal/label kept + 44px close',
    legal.includes('useFocusTrap(true, onClose)')
    && legal.includes('ref={trapRef}')
    && legal.includes('role="dialog"') && legal.includes('aria-modal="true"')
    && legal.includes("aria-label={isTerms ? 'شروط الخدمة' : 'سياسة الخصوصية'}")
    && legal.includes('w-11 h-11 shrink-0 rounded-full hover:bg-slate-100'));

  const notif = read('src/components/NotificationCenter.tsx');
  check('notifications: trap(open,close) + dialog/modal/label + 44px close kept',
    notif.includes('useFocusTrap(open, () => setOpen(false))')
    && notif.includes('ref={panelTrapRef}')
    && notif.includes('role="dialog"') && notif.includes('aria-modal="true"')
    && notif.includes('aria-label="مركز إشعارات البث المباشر"')
    && notif.includes('className="w-11 h-11 rounded-lg hover:bg-slate-200/70'));

  const card = read('src/components/UserProfileCard.tsx');
  check('user profile card: trap(true,onClose) + dialog/modal/label + 44px close',
    card.includes('useFocusTrap(true, onClose)')
    && card.includes('ref={trapRef}')
    && card.includes('role="dialog"') && card.includes('aria-modal="true"')
    && card.includes('aria-label={`حساب ${user.name}`}')
    && card.includes('w-11 h-11 rounded-full bg-black/40')
    && !card.includes('w-8 h-8 rounded-full bg-black/40'));

  const hook = read('src/hooks/useFocusTrap.ts');
  check('trap hook: Escape only with onClose, stack for nested, focus restore',
    hook.includes('if (onCloseRef.current)')
    && hook.includes('trapStack')
    && hook.includes('opener.focus'));
}

// ---------- 2) auth module unit ----------
function authUnitTests() {
  console.log('auth module (pure extraction)');
  check('normalizeEmail: trim + lowercase, empty/undefined -> ""',
    normalizeEmail('  User@Example.COM ') === 'user@example.com'
    && normalizeEmail('') === '' && normalizeEmail(undefined) === ''
    && normalizeEmail('a@b.co') === 'a@b.co');
  check('normalizePhone: strips separators, ensures leading +, empty -> ""',
    normalizePhone('+966 55-555 5555') === '+966555555555'
    && normalizePhone('966555555555') === '+966555555555'
    && normalizePhone('(055) 555.5555') === '+0555555555'
    && normalizePhone('') === '' && normalizePhone(undefined) === ''
    && normalizePhone('abc') === '');
  check('normalizeLoginDigits: Arabic-Indic + Persian digits -> ASCII, rest kept',
    normalizeLoginDigits('٩٦٦٥٥٥') === '966555'
    && normalizeLoginDigits('۰۱۲۳۴۵۶۷۸۹') === '0123456789'
    && normalizeLoginDigits('+٩٦٦-abc') === '+966-abc'
    && normalizeLoginDigits('plain') === 'plain');

  const a = hashPassword('correct horse battery');
  const b = hashPassword('correct horse battery');
  check('hashPassword: 32-hex salt, 128-hex hash, random salt per call',
    /^[0-9a-f]{32}$/.test(a.salt) && /^[0-9a-f]{128}$/.test(a.hash)
    && a.salt !== b.salt && a.hash !== b.hash);
  const fixed1 = hashPassword('correct horse battery', 'fixed-salt');
  const fixed2 = hashPassword('correct horse battery', 'fixed-salt');
  check('hashPassword: existing salt is deterministic (scrypt params unchanged)',
    fixed1.hash === fixed2.hash && fixed1.salt === 'fixed-salt'
    && hashPassword('other password', 'fixed-salt').hash !== fixed1.hash);
  check('verifyPassword: accepts correct, rejects wrong/tampered/malformed',
    verifyPassword('correct horse battery', a.hash, a.salt)
    && verifyPassword('correct horse battery', fixed1.hash, 'fixed-salt')
    && !verifyPassword('wrong password', a.hash, a.salt)
    && !verifyPassword('correct horse battery', a.hash.slice(0, -2) + '00', a.salt)
    && !verifyPassword('correct horse battery', 'zz', a.salt)
    && !verifyPassword('correct horse battery', '', a.salt));

  let otpOk = true;
  for (let i = 0; i < 300; i++) {
    const code = generateOtpCode();
    if (!/^\d{6}$/.test(code) || Number(code) < 100000 || Number(code) > 999998) otpOk = false;
  }
  check('generateOtpCode: 300 samples all 6 digits in [100000, 999998]', otpOk);
  check('otpCodesMatch: equal yes, different/length-mismatch no',
    otpCodesMatch('123456', '123456')
    && !otpCodesMatch('123456', '123457')
    && !otpCodesMatch('123456', '12345')
    && !otpCodesMatch('123456', ''));

  const server = read('server.ts');
  check('server.ts imports auth module, no local copies left',
    server.includes("from './server/auth.ts'")
    && !server.includes('function hashPassword(')
    && !server.includes('function verifyPassword(')
    && !server.includes('function normalizeEmail(')
    && !server.includes('function normalizePhone(')
    && !server.includes('const normalizeLoginDigits')
    && !server.includes('crypto.randomInt(100000')
    && count(server, 'generateOtpCode()') === 2
    && count(server, 'otpCodesMatch(record.code, code)') === 2);
  check('dockerfile copies whole server/ dir (new module included)',
    read('Dockerfile').includes('COPY server ./server'));
}

// ---------- 3) live server ----------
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
    PRIMARY_ADMIN_EMAIL: OWNER_EMAIL, PRIMARY_ADMIN_PASSWORD: OWNER_PASS,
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
  console.log('live server auth module paths');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice24-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();

    // Register with padded mixed-case email -> normalizeEmail.
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم المصادقة', email: '  User@Slice24.Test ', password: 'slice24-user-pass',
    });
    const token = String(reg.json.token || '');
    check('register: padded mixed-case email accepted, token issued',
      reg.status === 201 && Boolean(token), JSON.stringify(reg.json).slice(0, 160));

    const dup = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم آخر', email: 'USER@slice24.test', password: 'slice24-other-pass',
    });
    check('register: duplicate email (other case) 409 verbatim message',
      dup.status === 409
      && dup.json.error === 'هذا البريد الإلكتروني مسجل مسبقاً، يرجى تسجيل الدخول');

    const short = await api('POST', '/api/auth/register', undefined, {
      name: 'قصير', email: 'short@slice24.test', password: '12345',
    });
    check('register: short password 400 verbatim message',
      short.status === 400 && short.json.error === 'كلمة المرور يجب أن تكون بين 8 و128 حرفاً');

    const wrong = await api('POST', '/api/auth/login', undefined, {
      email: 'user@slice24.test', password: 'not-the-password',
    });
    check('login: wrong password 401 verbatim message',
      wrong.status === 401 && wrong.json.error === 'بيانات الدخول غير صحيحة');

    const login = await api('POST', '/api/auth/login', undefined, {
      email: 'USER@SLICE24.TEST', password: 'slice24-user-pass',
    });
    check('login: uppercase email + correct password issues token',
      login.status === 200 && Boolean(login.json.token));

    // Phone with Arabic-Indic digits: set, then log in by that phone.
    const setPhone = await api('PATCH', '/api/auth/credentials', token, {
      phone: '+٩٦٦٥٥٥٥٥٥٥٥٥', currentPassword: 'slice24-user-pass',
    });
    check('credentials: Arabic-digit phone normalised and saved',
      setPhone.status === 200 && setPhone.json.phoneUpdated === true,
      JSON.stringify(setPhone.json).slice(0, 160));
    const phoneLogin = await api('POST', '/api/auth/login', undefined, {
      identifier: '٩٦٦٥٥٥٥٥٥٥٥٥', password: 'slice24-user-pass',
    });
    check('login: Arabic-digit phone identifier (no +) issues token',
      phoneLogin.status === 200 && Boolean(phoneLogin.json.token),
      JSON.stringify(phoneLogin.json).slice(0, 160));

    // Public email-code stays gated; owner exception issues a code.
    const pubSend = await api('POST', '/api/auth/email/send-code', undefined, {
      email: 'user@slice24.test',
    });
    check('email-code: public still gated 403 EMAIL_OTP_DISABLED',
      pubSend.status === 403 && pubSend.json.code === 'EMAIL_OTP_DISABLED');
    const ownerSend = await api('POST', '/api/auth/email/send-code', undefined, {
      email: OWNER_EMAIL,
    });
    const previewOtp = String(ownerSend.json.previewOtp || '');
    check('email-code: owner code issued (preview, 6 digits)',
      ownerSend.status === 200 && /^\d{6}$/.test(previewOtp));
    const wrongCode = previewOtp === '000000' ? '111111' : '000000';
    const ownerWrong = await api('POST', '/api/auth/email/verify-code', undefined, {
      email: OWNER_EMAIL, code: wrongCode,
    });
    check('email-code: wrong code 401 verbatim message',
      ownerWrong.status === 401 && ownerWrong.json.error === 'رمز التحقق غير صحيح');
    const ownerVerify = await api('POST', '/api/auth/email/verify-code', undefined, {
      email: OWNER_EMAIL, code: previewOtp,
    });
    check('email-code: correct code issues owner token',
      ownerVerify.status === 200 && Boolean(ownerVerify.json.token),
      JSON.stringify(ownerVerify.json).slice(0, 160));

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

trapWiringTests();
authUnitTests();
await liveTests();
console.log(`\nslice24: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
