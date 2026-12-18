// Rename verification: «رياض شات» -> «مرح | Marah» (owner decision
// 2026-12-18; «سهرة لايف» was a proposal, not adopted).
// Public name everywhere; repo name, package id com.riadchat.app,
// storage/session keys, OTP issuer and existing user/room data stay.
// Run: bun x tsx scripts/rename-marah-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3291;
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

function staticTests() {
  console.log('static: new name in public surfaces');
  const index = read('index.html');
  check('index title/og/apple title = مرح | Marah',
    index.includes('<title>مرح | Marah — غرف صوتية وألعاب وهدايا</title>')
    && index.includes('apple-mobile-web-app-title" content="مرح"')
    && !index.includes('رياض شات'));
  const vite = read('vite.config.ts');
  check('vite manifest name مرح | Marah…, short_name مرح',
    vite.includes("name: 'مرح | Marah — غرف صوتية وألعاب وهدايا'")
    && vite.includes("short_name: 'مرح'") && !vite.includes('رياض شات'));
  const server = read('server.ts');
  check('server manifest + /api/version appName = مرح',
    server.includes("name: 'مرح | Marah — غرف صوتية وألعاب وهدايا'")
    && server.includes("short_name: 'مرح'") && server.includes("appName: 'مرح'"));
  check('auth screen + top bar brand = مرح',
    read('src/components/AuthScreen.tsx').includes('alt="مرح"')
    && read('src/components/TopBar.tsx').includes('<span className="text-slate-900">مرح</span>'));
  check('room welcome messages = مرح',
    read('src/components/LiveRoomView.tsx').includes('مرحباً بك في مرح')
    && read('src/context/AppContext.tsx').includes('أهلاً وسهلاً بكم في مرح'));
  for (const page of ['terms', 'privacy', 'delete-account']) {
    const html = read(`public/${page}.html`);
    check(`legal ${page}: مرح (Marah), no old name, package id kept`,
      html.includes('مرح (Marah)') && !html.includes('رياض شات')
      && html.includes('com.riadchat.app'));
  }
  check('store listing title/short/full = مرح',
    read('store-listing/ar/title.txt').trim() === 'مرح: غرف صوتية وألعاب'
    && read('store-listing/ar/short.txt').includes('مرح')
    && read('store-listing/ar/full.txt').includes('مرح تطبيق ترفيهي')
    && !read('store-listing/ar/full.txt').includes('رياض شات'));
  const twa = JSON.parse(read('twa/twa-manifest.json')) as Record<string, string>;
  check('twa name مرح | Marah, launcher مرح, packageId unchanged',
    twa.name === 'مرح | Marah' && twa.launcherName === 'مرح'
    && twa.packageId === 'com.riadchat.app');
  check('docs README/DEPLOY/ARCHITECTURE = مرح, former name documented',
    read('README.md').startsWith('# مرح | Marah')
    && read('README.md').includes('الاسم السابق: «رياض شات»')
    && read('README.md').includes('«سهرة لايف» كان مقترحاً')
    && read('DEPLOY.md').startsWith('# مرح')
    && read('ARCHITECTURE.md').startsWith('# بنية مرح'));
  check('mobile display name = مرح, package unchanged',
    read('mobile/app.json').includes('"displayName": "مرح"')
    && read('mobile/app.json').includes('"package": "com.riadchat.app"')
    && read('mobile/src/screens/AuthScreen.tsx').includes('>مرح</Text>'));

  console.log('static: no old public name left (intentional exceptions only)');
  const publicFiles = [
    'index.html', 'metadata.json', 'vite.config.ts', 'server.ts',
    ...walk('src', ['.ts', '.tsx']), ...walk('server', ['.ts']),
    ...walk('public', ['.html', '.js', '.svg']),
    ...walk('store-listing', ['.txt', '.md', '.py']),
    'twa/twa-manifest.json', 'twa/README.md',
  ];
  const offenders = publicFiles.filter((f) => {
    // Intentional: legacy-announcement exact-match migration in server.ts.
    const text = read(f).replace(
      'مرحباً بكم في الانطلاقة الرسمية لتطبيق رياض شات — أنشئ حسابك وغرفتك الصوتية الآن!', '');
    return text.includes('رياض شات') || text.includes('Riad Chat');
  });
  check('zero رياض شات / Riad Chat in public code+pages', offenders.length === 0,
    offenders.join(','));

  console.log('static: identifiers that must not change');
  const appCtx = read('src/context/AppContext.tsx');
  check('storage/session keys unchanged',
    appCtx.includes("'riad_chat_session_token_v1'")
    && appCtx.includes("'riad_chat_state_v4_prod'")
    && server.includes("'riad_chat_session'")
    && read('src/lib/supabase.ts').includes("'riad_chat_supabase_auth'"));
  check('package id unchanged everywhere it identifies the app',
    read('mobile/app.json').includes('com.riadchat.app')
    && read('src/components/ProfileView.tsx').includes("packageId: 'com.riadchat.app'")
    && server.includes("'com.riadchat.app'"));
  check('OTP issuer unchanged (existing authenticator enrollment)',
    read('server/ownerTotp.ts').includes("issuer = 'RiadChat'"));
  check('rename notes document former + unadopted names',
    read('RENAME_MARAH_NOTES.md').includes('«رياض شات»')
    && read('RENAME_MARAH_NOTES.md').includes('«سهرة لايف»'));
}

async function startServer() {
  server = spawn('bun', ['x', 'tsx', 'server.ts'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`server did not start: ${serverLog.slice(-500)}`);
}
async function stopServer() {
  if (!server) return;
  server.kill('SIGTERM');
  await sleep(400);
  server = null;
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
  console.log('live local: health, manifest, version, register, permissions');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.rename-marah-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await api('GET', '/api/health');
    check('health ok', health.status === 200 && health.json.ok === true,
      JSON.stringify(health.json).slice(0, 200));
    const manifest = await api('GET', '/manifest.webmanifest');
    check('served manifest name مرح | Marah…, short_name مرح',
      String(manifest.json.name || '').startsWith('مرح | Marah')
      && manifest.json.short_name === 'مرح', JSON.stringify(manifest.json).slice(0, 200));
    const version = await api('GET', '/api/version');
    check('/api/version appName = مرح', version.json.appName === 'مرح');
    const terms = await (await fetch(`${BASE}/terms.html`)).text();
    check('served terms page = مرح, no old name',
      terms.includes('مرح (Marah)') && !terms.includes('رياض شات'));
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم مرح', email: 'user@rename-marah.test', password: 'rename-marah-pass',
    });
    const token = String(reg.json.token || '');
    check('register works, zero starting gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0,
      JSON.stringify(reg.json).slice(0, 200));
    const adminProbe = await api('GET', '/api/admin/ledger-reconciliation', token);
    check('non-owner admin endpoint 403', adminProbe.status === 403, String(adminProbe.status));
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
  staticTests();
  await liveTests();
  console.log(`\nrename-marah: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
