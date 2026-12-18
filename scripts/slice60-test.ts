// Slice 60 verification: final documentation/audit 10-60 (end of work window)
// (README/DEPLOY/ARCHITECTURE unified, aggregate counts, one-branch
// publish plan, live checks, rollback) + final audit: every
// admin/ops/system route requireOwner-guarded, every env var read
// in code documented in the examples, no secret-shaped strings in
// code/docs, no demo/seed model (only the one-time legacy-demo
// purge), aggregate slice test counts, notes+test file per slice.
// Live smoke on the real server; data/ restored byte-identical.
// Run: bun x tsx scripts/slice60-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3280;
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
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const walk = (dir: string, exts: string[]): string[] =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return walk(rel, exts);
    return exts.some((x) => e.name.endsWith(x)) ? [rel] : [];
  });

// Per-slice check counts as recorded in each slice's notes/checkpoint.
const SLICE_COUNTS: Record<number, number> = {
  10: 48, 11: 25, 12: 29, 13: 32, 14: 30, 15: 42, 16: 47, 17: 50,
  18: 34, 19: 35, 20: 58, 21: 53, 22: 40, 23: 28, 24: 33, 25: 41,
  26: 34, 27: 30, 28: 47, 29: 48, 30: 21, 31: 37, 32: 31, 33: 19,
  34: 45, 35: 36, 36: 29, 37: 36, 38: 13, 39: 14, 40: 21, 41: 24,
  42: 21, 43: 25, 44: 22, 45: 30, 46: 36, 47: 21, 48: 36, 49: 30, 50: 23, 51: 26, 52: 26, 53: 25, 54: 34,
  55: 23, 56: 24, 57: 29, 58: 19, 59: 24,
};

function docsAndAuditTests() {
  console.log('docs: unified 10-60 status');
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('README: live 10-59 PR #19 vs local 60, unpublished, aggregate count',
    readme.includes('الشرائح 10–59 حية') && readme.includes('الشرائح 10–60') && readme.includes('PR #19')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,584')
    && readme.includes('scripts/slice60-test.ts'));
  check('DEPLOY: one-branch publish plan + live checks + rollback for 10-60',
    deploy.includes('نشر الشرائح المتراكمة 10–60')
    && deploy.includes('دفع رأس الشريحة 60 وحده فرعاً واحداً')
    && deploy.includes('فحوص حية بعد النشر')
    && deploy.includes('التراجع') && deploy.includes('DB_ENCRYPTION_KEY')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–60'));
  check('ARCHITECTURE: 10-60 status table through slice 60',
    arch.includes('حالة الشرائح 10–60') && arch.includes('| 39 |')
    && arch.includes('| 40 |') && arch.includes('| 41 |')
    && arch.includes('| 42 |') && arch.includes('| 43 |') && arch.includes('| 44 |') && arch.includes('| 45 |') && arch.includes('| 46 |') && arch.includes('| 47 |') && arch.includes('| 48 |') && arch.includes('| 49 |') && arch.includes('| 50 |') && arch.includes('| 51 |') && arch.includes('| 52 |') && arch.includes('| 53 |') && arch.includes('| 54 |') && arch.includes('| 55 |') && arch.includes('| 56 |') && arch.includes('| 57 |') && arch.includes('| 58 |') && arch.includes('| 59 |') && arch.includes('| 60 |') && arch.includes('1,584') && arch.includes('204 نهاية') && arch.includes('57 admin/ops/system'));
  check('DEPLOY: owner-only optional activations + safe rollback documented',
    deploy.includes('تفعيلات لاحقة منفصلة بقرار المالك وحده')
    && deploy.includes('إعادة نشر نشر Railway السابق (الشريحة 59)')
    && deploy.includes('بدل 50 نشراً'));
  check('docs: no stale 10-30/10-59 status remains',
    ![readme, deploy, arch].some((d) => d.includes('الشرائح 10–30')
      || d.includes('نشر الشرائح المتراكمة 10–30')
      || d.includes('حالة الشرائح 10–30')
      || d.includes('نشر الشرائح المتراكمة 10–59')
      || d.includes('حالة الشرائح 10–59')));

  console.log('audit: slice artifacts + aggregate counts');
  const missing: string[] = [];
  for (let n = 10; n <= 60; n++) {
    if (!fs.existsSync(path.join(root, `OVERHAUL_SLICE${n}_NOTES.md`))) missing.push(`notes${n}`);
    if (!fs.existsSync(path.join(root, `scripts/slice${n}-test.ts`))) missing.push(`test${n}`);
  }
  check('every slice 10-60 has notes + test file', missing.length === 0, missing.join(','));
  const total = Object.values(SLICE_COUNTS).reduce((a, b) => a + b, 0);
  check(`aggregate slice 10-59 checks = ${total} (documented 1,584)`, total === 1584);

  console.log('audit: endpoints/permissions');
  const routeFiles = ['server.ts', ...walk('server', ['.ts'])];
  const routeSources = routeFiles.map(read).join('\n');
  const adminRoutes = [...routeSources.matchAll(
    /app\.(?:get|post|patch|put|delete)\('(\/api\/(?:admin|ops|system)[^']*)'([^)]*)/g,
  )];
  const unguarded = adminRoutes.filter((m) => !m[2].includes('requireOwner'));
  check(`${adminRoutes.length} admin/ops/system routes all requireOwner`,
    adminRoutes.length === 55 && unguarded.length === 0, // luck/multiplier deleted
    unguarded.map((m) => m[1]).join(','));
  const allRoutes = [...routeSources.matchAll(/app\.(?:get|post|patch|put|delete)\('\/api\//g)];
  check(`${allRoutes.length} API routes inventoried`, allRoutes.length === 180); // deleted-game routes removed, coin repeat/auto/progress added

  console.log('audit: env vars documented');
  const codeFiles = ['server.ts', 'vite.config.ts', ...walk('server', ['.ts']), ...walk('src', ['.ts', '.tsx'])];
  const code = codeFiles.map(read).join('\n');
  const vars = new Set<string>();
  for (const m of code.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) vars.add(m[1]);
  for (const m of code.matchAll(/(?<![A-Za-z])env\.([A-Z][A-Z0-9_]*)/g)) vars.add(m[1]);
  for (const m of code.matchAll(/import\.meta\.env\.(VITE_[A-Z0-9_]*)/g)) vars.add(m[1]);
  for (const v of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'LIVEKIT_URL',
    'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'VOICE_SFU_ENABLED', 'LEDGER_RELATIONAL_MIRROR',
    'OPS_ALERT_SERVER_ERRORS_5M', 'OPS_ALERT_AVG_LATENCY_MS_5M', 'OPS_ALERT_WS_DISCONNECTS_5M',
    'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET']) if (code.includes(v)) vars.add(v);
  vars.delete('PROD'); // Vite builtin, not configuration
  const examples = `${read('.env.example')}\n${read('.env.production.example')}`;
  const undocumented = [...vars].filter((v) => !examples.includes(v));
  check(`all ${vars.size} code env vars documented in examples`,
    undocumented.length === 0 && vars.size === 52, undocumented.join(','));

  console.log('audit: no secrets, no demo model');
  const scanFiles = [...codeFiles, 'README.md', 'DEPLOY.md', 'ARCHITECTURE.md',
    '.env.example', '.env.production.example'];
  const secretPatterns = [
    /sk-[A-Za-z0-9]{20,}/, /ghp_[A-Za-z0-9]{20,}/, /AKIA[0-9A-Z]{16}/,
    /xox[baprs]-[A-Za-z0-9-]{10,}/, /AIza[0-9A-Za-z_-]{30,}/,
  ];
  const secretHits = scanFiles.filter((f) => secretPatterns.some((re) => re.test(read(f))));
  check('no secret-shaped strings in code/docs/examples', secretHits.length === 0,
    secretHits.join(','));
  const exampleValues = examples.split('\n')
    .filter((l) => /^[A-Z_]+=.+/.test(l) && !l.includes('=false') && !l.includes('=true'))
    .filter((l) => /(KEY|SECRET|PASSWORD|PASS|TOKEN)=/.test(l))
    .filter((l) => {
      const v = l.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '');
      return v.length > 0 && !/^(MY|YOUR)[_-]/i.test(v) && !/placeholder|example/i.test(v);
    });
  check('env examples carry no real secret values (placeholders only)',
    exampleValues.length === 0, exampleValues.map((l) => l.split('=')[0]).join(','));
  check('dead GEMINI_API_KEY removed from examples (genai dependency gone)',
    !examples.includes('GEMINI_API_KEY'));
  const demoHits = [...walk('server', ['.ts']), ...walk('src', ['.ts', '.tsx']), 'server.ts']
    .flatMap((f) => read(f).split('\n')
      .filter((l) => /\bdemo\b/i.test(l)
        && !/legacy|purge|LEGACY_DEMO|one-time|migration/i.test(l))
      .map((l) => `${f}: ${l.trim().slice(0, 80)}`));
  check('no demo model in code (only legacy-demo purge)', demoHits.length === 0,
    demoHits.slice(0, 5).join(' | '));
  const useAppConsumers = walk('src', ['.ts', '.tsx'])
    .filter((f) => !f.includes('AppContext') && read(f).split('\n')
      .some((l) => /\buseApp\(\)/.test(l) && !l.trim().startsWith('//')));
  check('no useApp() consumers remain (slice 39 invariant)',
    useAppConsumers.length === 0, useAppConsumers.join(','));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice60.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: health, register, permissions');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice60-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await api('GET', '/api/health');
    check('health ok, email-code public off by default',
      health.status === 200 && health.json.ok === true && health.json.emailOtpPublic === false,
      JSON.stringify(health.json).slice(0, 200));
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة60', email: 'user@slice60.test', password: 'slice60-user-pass',
    });
    const token = String(reg.json.token || '');
    check('register works, zero starting gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0,
      JSON.stringify(reg.json).slice(0, 200));
    const metrics = await api('GET', '/api/ops/metrics', token);
    check('non-owner ops metrics 403', metrics.status === 403);
    const adminProbe = await api('GET', '/api/admin/ledger-reconciliation', token);
    check('non-owner admin ledger-reconciliation 403', adminProbe.status === 403, String(adminProbe.status));
    const anon = await api('GET', '/api/notifications');
    check('anonymous notifications 401', anon.status === 401);
    const unknown = await api('GET', '/api/definitely-not-a-route', token);
    check('unknown API route Arabic JSON 404',
      unknown.status === 404 && typeof unknown.json.error === 'string'
      && /[\u0600-\u06FF]/.test(unknown.json.error), JSON.stringify(unknown.json));
    check('no server errors in log',
      !/\[api-error\]|Unhandled|uncaught/i.test(serverLog), serverLog.slice(-400));
    await stopServer();
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    const hashAfter = hadData && fs.existsSync(dbFile)
      ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
    check('data/ restored byte-identical', hashBefore === hashAfter);
  }
}

async function main() {
  docsAndAuditTests();
  await liveTests();
  console.log(`\nslice60: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
