// Slice 11 verification: architecture doc, unified Arabic JSON errors,
// API 404, owner-only guard audit across admin/ops/system, rate limiter,
// dead asset removal. Run: bun x tsx scripts/slice11-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3225;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice11.test';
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
const hasArabic = (s: unknown) => typeof s === 'string' && /[\u0600-\u06FF]/.test(s);

async function startServer() {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER',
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
  return { status: r.status, json };
}

async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice11-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    // ── Static: architecture doc + extracted modules + dead asset ───────
    const arch = fs.readFileSync(path.join(root, 'ARCHITECTURE.md'), 'utf8');
    check('ARCHITECTURE.md covers modules, realtime, SFU threshold, relational plan',
      arch.includes('server/overhaul.ts') && arch.includes('لعبتان فقط') && arch.includes('200 مستمع')
      && arch.includes('كتابة مزدوجة') && arch.includes('ledger')
      && arch.includes('لوحة تحكم للمالك فقط'));
    const serverTs = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
    check('rate limiter + error handler extracted to server modules',
      fs.existsSync(path.join(root, 'server/rateLimit.ts'))
      && fs.existsSync(path.join(root, 'server/errors.ts'))
      && serverTs.includes("from './server/rateLimit.ts'")
      && serverTs.includes("from './server/errors.ts'")
      && !serverTs.includes('function createRateLimiter'));
    check('dead riad_app_icon jpg removed locally',
      !fs.existsSync(path.join(root, 'src/assets/images/riad_app_icon_1794519701539.jpg')));
    // No English user-facing error strings left in server code.
    const serverFiles = ['server.ts', ...fs.readdirSync(path.join(root, 'server'))
      .filter((f) => f.endsWith('.ts')).map((f) => `server/${f}`)];
    const englishErrors = serverFiles.flatMap((rel) => {
      const text = fs.readFileSync(path.join(root, rel), 'utf8');
      return [...text.matchAll(/error: '([A-Za-z][^']*)'/g)].map((m) => `${rel}:${m[1]}`);
    });
    check('zero English error: strings in server code', englishErrors.length === 0,
      englishErrors.join(' | '));
    // Guard audit: every admin/ops/system route carries requireOwner.
    const routeRe = /app\.(get|post|put|patch|delete)\('([^']+)'([^\n]*)/g;
    let sensitive = 0;
    const unguarded: string[] = [];
    const allServerTs = serverFiles.map((rel) => fs.readFileSync(path.join(root, rel), 'utf8')).join('\n');
    for (const m of allServerTs.matchAll(routeRe)) {
      const [, method, p, rest] = m;
      if (/\/(admin|ops|system)\//.test(p) || p.startsWith('/api/admin') || p.startsWith('/api/ops') || p.startsWith('/api/system')) {
        sensitive++;
        if (!rest.includes('requireOwner')) unguarded.push(`${method} ${p}`);
      }
    }
    check(`all ${sensitive} admin/ops/system routes owner-guarded in source`,
      sensitive >= 40 && unguarded.length === 0, unguarded.join(','));

    await startServer();

    // ── Unified errors over real HTTP ───────────────────────────────────
    const notFound = await api('GET', '/api/definitely-not-a-route');
    check('unknown API path -> 404 Arabic JSON (not SPA shell)',
      notFound.status === 404 && notFound.json.code === 'API_NOT_FOUND'
      && hasArabic(notFound.json.error), JSON.stringify(notFound.json).slice(0, 160));
    const badJsonRes = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{broken json',
    });
    const badJson = (await badJsonRes.json().catch(() => ({}))) as Record<string, any>;
    check('malformed JSON -> 400 Arabic JSON, no HTML/stack leak',
      badJsonRes.status === 400 && badJson.code === 'BAD_JSON' && hasArabic(badJson.error)
      && !JSON.stringify(badJson).includes('SyntaxError'),
      `${badJsonRes.status} ${JSON.stringify(badJson).slice(0, 160)}`);
    const tooLargeRes = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(1_200_000) }),
    });
    const tooLarge = (await tooLargeRes.json().catch(() => ({}))) as Record<string, any>;
    check('oversize body -> 413 Arabic JSON',
      tooLargeRes.status === 413 && tooLarge.code === 'PAYLOAD_TOO_LARGE' && hasArabic(tooLarge.error),
      `${tooLargeRes.status} ${JSON.stringify(tooLarge).slice(0, 160)}`);
    const noAuth = await api('GET', '/api/state');
    check('missing session -> 401 Arabic + code',
      noAuth.status === 401 && noAuth.json.code === 'AUTH_REQUIRED' && hasArabic(noAuth.json.error));
    const badAuth = await api('GET', '/api/state', 'not-a-real-token');
    check('invalid session -> 401 Arabic + code',
      badAuth.status === 401 && badAuth.json.code === 'AUTH_INVALID' && hasArabic(badAuth.json.error));

    // ── Accounts + owner-only enforcement live ──────────────────────────
    const ownerLogin = await api('POST', '/api/auth/login', undefined,
      { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = ownerLogin.json.token as string;
    check('owner login', Boolean(ownerToken));
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم عادي', email: 'user@slice11.test', password: 'user-pass-123456',
    });
    const userToken = reg.json.token as string;
    check('regular user register', Boolean(userToken));
    const ownerOnlySamples: Array<[string, string, unknown?]> = [
      ['GET', '/api/ops/overview'],
      ['POST', '/api/system/announcement', { text: 'x' }],
      ['POST', '/api/system/grant-all', { amount: 1 }],
      ['POST', '/api/admin/record-recharge', { userId: '1', amount: 1 }],
      ['GET', '/api/admin/activity-rewards'],
      ['POST', '/api/ops/backups/create', {}],
      ['POST', '/api/system/reset', {}],
    ];
    for (const [method, p, body] of ownerOnlySamples) {
      const r = await api(method, p, userToken, body);
      check(`non-owner ${method} ${p} -> 403 Arabic owner-only`,
        r.status === 403 && r.json.code === 'RBAC_FORBIDDEN' && hasArabic(r.json.error)
        && !('userId' in r.json),
        `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    }
    const ownerOverview = await api('GET', '/api/ops/overview', ownerToken);
    check('owner can read ops overview', ownerOverview.status === 200);
    const userState = await api('GET', '/api/state', userToken);
    const st = (userState.json.state || userState.json) as Record<string, any>;
    check('non-owner state: audit/moderator logs empty, ledger only own entries',
      userState.status === 200
      && Array.isArray(st.adminAuditLog) && st.adminAuditLog.length === 0
      && Array.isArray(st.moderatorLog) && st.moderatorLog.length === 0
      && Array.isArray(st.coinLedger)
      && st.coinLedger.every((e: any) => String(e.userId) === String(reg.json.user.id)),
      JSON.stringify({ a: st.adminAuditLog?.length, m: st.moderatorLog?.length, l: st.coinLedger?.length }));

    // ── Rate limiter still works after extraction ───────────────────────
    let limited = false;
    for (let i = 0; i < 40 && !limited; i++) {
      const r = await api('POST', '/api/auth/login', undefined,
        { email: 'nobody@slice11.test', password: 'wrong-pass-123' });
      if (r.status === 429 && r.json.code === 'RATE_LIMITED' && hasArabic(r.json.error)) limited = true;
    }
    check('auth rate limiter trips with Arabic 429', limited);

    // ── Realtime path still alive after refactor ────────────────────────
    const health = await api('GET', '/api/health');
    check('health ok after refactor', health.status === 200 && health.json.ok === true
      && health.json.authProviders?.emailPassword === true);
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
  console.log(`\nslice11: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
