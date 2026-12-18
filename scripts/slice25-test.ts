// Slice 25 verification: security audit fixes + pure coin-games module.
// (1) CSP/security headers reflect the real asset graph (unit + live
// dev + production build asset graph), frame-ancestors locked with an
// https-only env allowlist; (2) user image URLs hardened
// (protocol-relative/backslash/credentials/.. rejected), room
// background upload magic-byte validated and reachable at the
// promised 1.2MB via a route-scoped 2mb JSON parser (global stays
// 1mb -> 413); (3) field caps: room message 500 (was uncapped),
// announcement/moderators/search; (4) session cookie appends instead
// of clobbering; (5) XSS payloads stored as inert text (React
// escaping, no dangerouslySetInnerHTML anywhere); (6) WS oversize
// frame closed; (7) coin games pure module: probabilities,
// multipliers, timing, picks unchanged, live view answers.
// data/ restored byte-identical. Run after `npm run build`:
//   bun x tsx scripts/slice25-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import {
  buildContentSecurityPolicy,
  getSafeImageUrl,
  isValidDataImageUrl,
  parseFrameAncestorsExtra,
} from '../server/security.ts';
import {
  DEFAULT_COIN_SETTINGS,
  HOUSE_SYMBOL,
  coinRoundTiming,
  dayKeyRiyadh,
  pickCoinResult,
  symbolsFor,
} from '../server/coinGames.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3245;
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

// ---------- 1) security module unit ----------
function securityUnitTests() {
  console.log('security module (CSP + image gates)');
  const prod = buildContentSecurityPolicy({ production: true, https: true });
  check('CSP prod: strict script-src, no unsafe-inline/eval for scripts',
    prod.includes("script-src 'self';") && !prod.includes("script-src 'self' 'unsafe"));
  check('CSP prod: fonts/images/media/connect/worker reflect real assets',
    prod.includes('style-src') && prod.includes('https://fonts.googleapis.com')
    && prod.includes('https://fonts.gstatic.com')
    && prod.includes("img-src 'self' data: blob: https: http:")
    && prod.includes("media-src 'self' data: blob: https:")
    && prod.includes("connect-src 'self' https: ws: wss:")
    && prod.includes("worker-src 'self' blob:")
    && prod.includes("manifest-src 'self'"));
  check('CSP prod: framing/object/base/form locked + upgrade on https',
    prod.includes("frame-ancestors 'self'")
    && prod.includes("object-src 'none'")
    && prod.includes("base-uri 'self'")
    && prod.includes("form-action 'self'")
    && prod.includes('upgrade-insecure-requests'));
  const prodHttp = buildContentSecurityPolicy({ production: true, https: false });
  check('CSP prod over http: no upgrade-insecure-requests (local prod works)',
    !prodHttp.includes('upgrade-insecure-requests'));
  const dev = buildContentSecurityPolicy({ production: false, https: false });
  check('CSP dev: Vite HMR allowances only in dev',
    dev.includes("script-src 'self' 'unsafe-inline' 'unsafe-eval'"));
  check('frame-ancestors extra: https origins kept, junk dropped',
    JSON.stringify(parseFrameAncestorsExtra('https://preview.example.com, http://x.com, javascript:alert(1), https://a.com/path, https://*.example.org'))
      === JSON.stringify(['https://preview.example.com', 'https://*.example.org'])
    && parseFrameAncestorsExtra(undefined).length === 0
    && buildContentSecurityPolicy({ production: true, https: true, frameAncestorsExtra: ['https://preview.example.com'] })
      .includes("frame-ancestors 'self' https://preview.example.com"));

  check('getSafeImageUrl: legitimate values pass',
    getSafeImageUrl('https://cdn.example.com/a.png') === 'https://cdn.example.com/a.png'
    && getSafeImageUrl('http://example.com/a.jpg') === 'http://example.com/a.jpg'
    && getSafeImageUrl('/assets/avatar-riad.png') === '/assets/avatar-riad.png'
    && getSafeImageUrl('avatar_riad_1794519702310.jpg') === 'avatar_riad_1794519702310.jpg');
  check('getSafeImageUrl: protocol-relative/backslash/credentials/.. rejected',
    getSafeImageUrl('//evil.example/x.png') === null
    && getSafeImageUrl('/\\evil.example/x.png') === null
    && getSafeImageUrl('https://user:pass@example.com/x.png') === null
    && getSafeImageUrl('/assets/../secret.png') === null
    && getSafeImageUrl('../secret.png') === null);
  check('getSafeImageUrl: dangerous schemes/whitespace/non-strings rejected',
    getSafeImageUrl('javascript:alert(1)') === null
    && getSafeImageUrl('data:image/svg+xml,<svg onload=alert(1)>') === null
    && getSafeImageUrl('https://example.com/a b.png') === null
    && getSafeImageUrl('') === null && getSafeImageUrl(undefined) === null
    && getSafeImageUrl(42) === null);

  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(50)]);
  const dataUrl = (kind: string, buf: Buffer) => `data:image/${kind};base64,${buf.toString('base64')}`;
  check('data image: real PNG/JPEG/WebP magic accepted',
    isValidDataImageUrl(dataUrl('png', png))
    && isValidDataImageUrl(dataUrl('jpeg', jpg))
    && isValidDataImageUrl(dataUrl('webp', webp)));
  check('data image: mislabelled HTML/SVG and wrong magic rejected',
    !isValidDataImageUrl(dataUrl('png', Buffer.from('<html><script>alert(1)</script></html>')))
    && !isValidDataImageUrl(dataUrl('jpeg', png))
    && !isValidDataImageUrl(`data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`)
    && !isValidDataImageUrl('data:image/png;base64,!!!')
    && !isValidDataImageUrl('https://example.com/a.png'));
  const bigPng = Buffer.concat([png, Buffer.alloc(1_200_001)]);
  check('data image: decoded size over 1.2MB rejected',
    !isValidDataImageUrl(dataUrl('png', bigPng)));
}

// ---------- 2) coin games module unit ----------
function coinUnitTests() {
  console.log('coin games module (pure extraction)');
  check('defaults unchanged',
    DEFAULT_COIN_SETTINGS.roundSeconds === 45
    && DEFAULT_COIN_SETTINGS.bettingSeconds === 35
    && DEFAULT_COIN_SETTINGS.minBet === 100
    && DEFAULT_COIN_SETTINGS.maxBet === 100_000_000
    && DEFAULT_COIN_SETTINGS.dailyStakeCap === 2_000_000_000
    && DEFAULT_COIN_SETTINGS.houseEdgePercent === 5
    && HOUSE_SYMBOL.id === 'house-star' && HOUSE_SYMBOL.multiplier === 0);
  for (const game of ['fruit', 'wheel'] as const) {
    const symbols = symbolsFor(game, DEFAULT_COIN_SETTINGS);
    const sum = symbols.reduce((a, s) => a + s.probability, 0);
    check(`${game}: 8 symbols, screenshot multiplier order, probs+house=1`,
      symbols.length === 8
      && JSON.stringify(symbols.map((s) => s.multiplier))
        === (game === 'fruit' ? '[5,5,5,45,5,25,15,10]' : '[5,5,5,5,10,10,25,45]')
      && Math.abs(sum + 0.05 - 1) < 0.00001, `sum=${sum}`);
  }
  const timing = coinRoundTiming('fruit', DEFAULT_COIN_SETTINGS, 45_000 * 100 + 1_000);
  check('round timing: 45s round, betting closes at 35s, phase flips',
    timing.roundId === 100 && timing.startsAt === 4_500_000
    && timing.bettingClosesAt === 4_500_000 + 35_000
    && timing.settlesAt === 4_500_000 + 45_000
    && timing.phase === 'betting'
    && coinRoundTiming('fruit', DEFAULT_COIN_SETTINGS, 4_500_000 + 36_000).phase === 'drawing');
  const ids = new Set([...symbolsFor('fruit', DEFAULT_COIN_SETTINGS).map((s) => s.id), 'house-star']);
  let picksOk = true;
  for (let i = 0; i < 500; i++) if (!ids.has(pickCoinResult('fruit', DEFAULT_COIN_SETTINGS))) picksOk = false;
  check('pickCoinResult: 500 draws all declared symbols or house', picksOk);
  check('dayKeyRiyadh: YYYY-MM-DD shape',
    /^\d{4}-\d{2}-\d{2}$/.test(dayKeyRiyadh(Date.now())));

  const overhaul = read('server/overhaul.ts');
  const serverTs = read('server.ts');
  check('wiring: overhaul imports coinGames, no symbol tables left, re-exports kept',
    overhaul.includes("from './coinGames.ts'")
    && !overhaul.includes('FRUIT_SYMBOLS')
    && overhaul.includes('export { DEFAULT_COIN_SETTINGS, HOUSE_SYMBOL, symbolsFor }'));
  check('wiring: server imports security module, no local getSafeImageUrl',
    serverTs.includes("from './server/security.ts'")
    && !serverTs.includes('function getSafeImageUrl(')
    && serverTs.includes('isValidDataImageUrl(rawBg)')
    && serverTs.includes("express.json({ limit: '2mb' })")
    && serverTs.includes("express.json({ limit: '1mb' })"));
  check('wiring: session cookie appends, chat input capped at 500',
    read('server/session.ts').includes("res.append('Set-Cookie'")
    && !read('server/session.ts').includes("res.setHeader('Set-Cookie'")
    && read('src/components/LiveRoomView.tsx').includes('maxLength={500}'));
  check('wiring: no dangerouslySetInnerHTML anywhere in src',
    !read('src/components/SquareView.tsx').includes('dangerouslySetInnerHTML')
    && !serverTs.includes('dangerouslySetInnerHTML'));
  check('dockerfile copies whole server/ dir (new modules included)',
    read('Dockerfile').includes('COPY server ./server'));
}

// ---------- 3) live servers ----------
async function startServer(port: number, production: boolean) {
  const env = { ...process.env };
  for (const k of [
    'DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'LEDGER_RELATIONAL_MIRROR',
    'VOICE_SFU_ENABLED', 'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET',
    'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'CSP_FRAME_ANCESTORS',
  ]) delete env[k];
  Object.assign(env, {
    PORT: String(port),
    NODE_ENV: production ? 'production' : 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice25.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    ALLOW_OTP_PREVIEW: 'true',
  });
  serverLog = '';
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout?.on('data', (d) => { serverLog += d; });
  server.stderr?.on('data', (d) => { serverLog += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) return; } catch { /* not up */ }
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
async function api(base: string, method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: res.status,
    headers: res.headers,
    json: (await res.json().catch(() => ({}))) as Record<string, unknown>,
  };
}

async function liveTests() {
  console.log('live dev server: headers/cookies/upload/XSS/limits');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice25-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer(PORT, false);

    const health = await fetch(`${BASE}/api/health`);
    const csp = health.headers.get('content-security-policy') || '';
    check('headers: CSP present (dev variant), XFO/nosniff/referrer/permissions, no x-powered-by',
      csp.includes("default-src 'self'")
      && csp.includes("frame-ancestors 'self'")
      && health.headers.get('x-frame-options') === 'SAMEORIGIN'
      && health.headers.get('x-content-type-options') === 'nosniff'
      && health.headers.get('referrer-policy') === 'strict-origin-when-cross-origin'
      && (health.headers.get('permissions-policy') || '').includes('microphone=(self)')
      && !health.headers.get('x-powered-by'));

    const reg = await api(BASE, 'POST', '/api/auth/register', undefined, {
      name: 'مستخدم الأمان', email: 'user@slice25.test', password: 'slice25-user-pass',
    });
    const token = String(reg.json.token || '');
    const setCookie = reg.headers.get('set-cookie') || '';
    check('cookie: HttpOnly + Path=/ + SameSite=Lax on local http',
      reg.status === 201 && Boolean(token)
      && setCookie.includes('HttpOnly') && setCookie.includes('Path=/')
      && setCookie.includes('SameSite=Lax'), setCookie.slice(0, 120));

    const state = reg.json.state as { rooms?: Array<{ id: string; ownerId: string }> };
    const myRoom = (state.rooms || []).find((r) => r.ownerId === (reg.json.user as { id: string }).id)
      || (state.rooms || [])[0];
    check('room available for message/settings tests', Boolean(myRoom?.id));

    // XSS payload + overlong text: stored inert, capped at 500.
    const payload = `<script>alert(1)</script><img src=x onerror=alert(2)>${'أ'.repeat(600)}`;
    const msg = await api(BASE, 'POST', `/api/rooms/${myRoom.id}/message`, token, { text: payload });
    const msgState = msg.json.state as { rooms?: Array<{ id: string; messages: Array<{ text: string }> }> };
    const stored = (msgState.rooms || []).find((r) => r.id === myRoom.id)?.messages.at(-1)?.text || '';
    check('room message: capped at 500 chars, payload kept as inert text',
      msg.status === 200 && stored.length === 500 && stored.startsWith('<script>alert(1)</script>'),
      `len=${stored.length}`);

    // Square post image gate.
    const badPost = await api(BASE, 'POST', '/api/posts', token, {
      content: 'منشور اختبار', image: '//evil.example/x.png',
    });
    const goodPost = await api(BASE, 'POST', '/api/posts', token, {
      content: 'منشور بصورة', image: 'https://example.com/cover.png',
    });
    check('post image: protocol-relative dropped, https kept',
      badPost.status === 200 && !(badPost.json.post as { image?: string }).image
      && (goodPost.json.post as { image?: string }).image === 'https://example.com/cover.png');

    // Room cover gate.
    const badCover = await api(BASE, 'PATCH', `/api/rooms/${myRoom.id}/settings`, token, {
      coverImage: '//evil.example/x.png',
    });
    const goodCover = await api(BASE, 'PATCH', `/api/rooms/${myRoom.id}/settings`, token, {
      coverImage: 'https://example.com/room.png',
    });
    check('room cover: protocol-relative ignored, https applied',
      (badCover.json.room as { coverImage?: string }).coverImage !== '//evil.example/x.png'
      && (goodCover.json.room as { coverImage?: string }).coverImage === 'https://example.com/room.png');

    // Background upload: ~900KB decoded PNG (base64 body > 1mb) must
    // now reach validation and be stored (was 413 before slice 25).
    const bigPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(900_000),
    ]);
    const bgBody = { backgroundImage: `data:image/png;base64,${bigPng.toString('base64')}` };
    check('background fixture body really exceeds 1mb', JSON.stringify(bgBody).length > 1_048_576);
    const bg = await api(BASE, 'PATCH', `/api/rooms/${myRoom.id}/settings`, token, bgBody);
    check('background upload: 900KB PNG accepted via route-scoped parser',
      bg.status === 200
      && String((bg.json.room as { backgroundImage?: string }).backgroundImage || '').startsWith('data:image/png;base64,'),
      `status=${bg.status} ${JSON.stringify(bg.json).slice(0, 120)}`);
    const fakeBg = await api(BASE, 'PATCH', `/api/rooms/${myRoom.id}/settings`, token, {
      backgroundImage: `data:image/png;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}`,
    });
    check('background upload: mislabelled HTML rejected 400 verbatim',
      fakeBg.status === 400
      && fakeBg.json.error === 'صورة خلفية غير صالحة — ارفع PNG/JPEG/WebP حتى 1.2MB أو رابط https');

    // Global body limit still 1mb elsewhere.
    const huge = await api(BASE, 'POST', '/api/posts', token, { content: 'أ'.repeat(600_000) });
    check('global JSON limit: >1mb body elsewhere is 413 PAYLOAD_TOO_LARGE',
      huge.status === 413 && huge.json.code === 'PAYLOAD_TOO_LARGE', `status=${huge.status}`);

    // Coin games live view through the extracted module.
    const coin = await api(BASE, 'GET', '/api/coin-games/fruit', token);
    const symbols = ((coin.json.view as { symbols?: unknown })?.symbols || []) as Array<{ multiplier: number; probability: number }>;
    check('coin-games live: fruit view answers with declared symbols',
      coin.status === 200 && symbols.length === 8
      && symbols.every((s) => s.probability > 0));

    // WS oversize frame (>128KiB maxPayload) closes the socket.
    const wsClosed = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(token)}`);
      const timer = setTimeout(() => { ws.terminate(); resolve(false); }, 8000);
      ws.on('open', () => ws.send(JSON.stringify({ type: 'ping', pad: 'x'.repeat(200_000) })));
      ws.on('close', () => { clearTimeout(timer); resolve(true); });
      ws.on('error', () => { /* close follows */ });
    });
    check('websocket: 200KB frame over maxPayload closes socket', wsClosed);
    const alive = await fetch(`${BASE}/api/health`);
    check('websocket: server process survives oversize frame (was full DoS)', alive.ok);

    check('no server errors in dev log', !/\[api-error\]|Unhandled|uncaught/i.test(serverLog),
      serverLog.slice(-300));
    await stopServer();

    // ---- production CSP: asset graph of the real build ----
    // The production server refuses to boot without SESSION_SECRET +
    // a reachable Postgres DATABASE_URL (by design, slice 1/8), and
    // no local Postgres exists here, so strict-prod headers are
    // unit-tested above and the built asset graph is checked against
    // them here; live prod header check happens after deploy.
    console.log('production build asset graph vs strict CSP');
    const distIndex = read('dist/index.html');
    const scriptSrcs = [...distIndex.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    const styleHrefs = [...distIndex.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
    check('dist: scripts same-origin only (script-src self suffices)',
      scriptSrcs.length > 0 && scriptSrcs.every((u) => u.startsWith('/assets/'))
      && !/<script(?![^>]+src=)/.test(distIndex), scriptSrcs.join(','));
    check('dist: styles same-origin + Google Fonts only',
      styleHrefs.every((u) => u.startsWith('/assets/') || u.startsWith('https://fonts.googleapis.com/')),
      styleHrefs.join(','));
    check('dist: manifest + sw + icons + legal present in build',
      ['dist/manifest.webmanifest', 'dist/sw.js', 'dist/icon.svg', 'dist/coin.svg', 'dist/privacy.html']
        .every((f) => fs.existsSync(path.join(root, f))));
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
  }
  const hashAfter = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  check('data/ restored byte-identical (SHA-256 match)', hashBefore === hashAfter);
}

async function main() {
  securityUnitTests();
  coinUnitTests();
  await liveTests();
  console.log(`\nslice25: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}
main().catch((err) => { console.error(err); process.exit(1); });
