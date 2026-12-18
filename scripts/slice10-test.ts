// Slice 10 verification: identity (gold coin SVG + R app icon), unified
// colors/responsive source checks, and moderation (report categories +
// severity order, moderator action log owner-only, Arabic word filter).
// Run: bun x tsx scripts/slice10-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3224;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice10.test';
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

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(tsx?|css|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice10-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    // ── Identity assets on disk ─────────────────────────────────────────
    const coinSvg = readSrc('public/coin.svg');
    const iconSvg = readSrc('public/icon.svg');
    check('coin.svg is an SVG with bright gold + R + mic + star ornaments',
      coinSvg.includes('<svg') && coinSvg.includes('#FFC400') && coinSvg.includes('coinStar')
      && coinSvg.includes('M188 330V128') && coinSvg.includes('x="238" y="336"'));
    check('icon.svg is an SVG with violet/fuchsia/gold R + waveform + mic',
      iconSvg.includes('<svg') && iconSvg.includes('#7C3AED') && iconSvg.includes('#C026D3')
      && iconSvg.includes('#FFC400') && iconSvg.includes('iconRClip') && iconSvg.includes('x="404" y="330"'));
    // Well-formed XML: balanced svg root + no stray unescaped ampersands.
    for (const [name, svg] of [['coin.svg', coinSvg], ['icon.svg', iconSvg]] as const) {
      check(`${name} well-formed-ish XML (root closed, no bare &)`,
        svg.trim().endsWith('</svg>') && !/&(?!amp;|lt;|gt;|quot;|#)/.test(svg));
    }
    const indexHtml = readSrc('index.html');
    check('index.html favicon points at /icon.svg (PNG/ICO kept as fallback)',
      indexHtml.includes('rel="icon" type="image/svg+xml" href="/icon.svg"')
      && indexHtml.includes('/pwa-192x192.png') && indexHtml.includes('/favicon.ico')
      && indexHtml.includes('/apple-touch-icon.png'));
    const viteConfig = readSrc('vite.config.ts');
    check('PWA manifest lists SVG icon first, PNG + maskable kept, coin precached',
      viteConfig.includes("src: '/icon.svg'") && viteConfig.includes("type: 'image/svg+xml'")
      && viteConfig.includes("src: '/pwa-512x512.png'") && viteConfig.includes('pwa-maskable-512x512.png')
      && viteConfig.includes("'coin.svg'"));
    check('app name unchanged (no rename this slice)',
      indexHtml.includes('رياض شات') && viteConfig.includes("short_name: 'رياض شات'"));

    // No coin emoji / generic Coins glyph left in the UI source.
    const uiFiles = walk(path.join(root, 'src'));
    const coinEmojiFiles = uiFiles.filter((f) => fs.readFileSync(f, 'utf8').includes('🪙'));
    check('no 🪙 emoji anywhere in src/', coinEmojiFiles.length === 0,
      coinEmojiFiles.map((f) => path.relative(root, f)).join(','));
    const lucideCoins = uiFiles.filter((f) => /<Coins[\s>]/.test(fs.readFileSync(f, 'utf8')));
    check('no lucide <Coins> glyph left in src/', lucideCoins.length === 0,
      lucideCoins.map((f) => path.relative(root, f)).join(','));
    const coinIconUsers = uiFiles.filter((f) => fs.readFileSync(f, 'utf8').includes('CoinIcon'));
    check('CoinIcon used across wallet/gifts/games/rooms/admin (>=10 files)',
      coinIconUsers.length >= 10, String(coinIconUsers.length));
    // Odd explicit blues removed from wallet/messages/store (sea room theme
    // background in LiveRoomView is an intentional room backdrop, exempt).
    const oddBlue = ['src/components/WalletView.tsx', 'src/components/MessagesView.tsx',
      'src/components/StoreView.tsx', 'src/components/RoomMembersSheet.tsx']
      .filter((rel) => /#32AAFF|#27A6FF|#1B2A74|#1E3A8A/.test(readSrc(rel)));
    check('no odd explicit blue hex left in wallet/messages/store/members',
      oddBlue.length === 0, oddBlue.join(','));
    // Responsive guardrails: no fixed width above phone size without max-w.
    const fixedWide = uiFiles.flatMap((f) => {
      const text = fs.readFileSync(f, 'utf8');
      return [...text.matchAll(/(?<!max-)(?<!sm:)(?<!md:)(?<!lg:)w-\[(\d{3,})px\]/g)]
        .filter((m) => Number(m[1]) > 360)
        .map((m) => `${path.relative(root, f)}:${m[0]}`);
    });
    check('no fixed width >360px in src/ at phone size (max-w caps and sm:+ fine)',
      fixedWide.length === 0, fixedWide.join(','));

    await startServer();

    // ── Assets served 200 by the real local server ──────────────────────
    for (const asset of ['/coin.svg', '/icon.svg']) {
      const r = await fetch(`${BASE}${asset}`);
      const body = await r.text();
      check(`${asset} served 200 as SVG`, r.status === 200 && body.includes('<svg'),
        `${r.status} ${r.headers.get('content-type')}`);
    }
    const home = await fetch(`${BASE}/`);
    const homeHtml = await home.text();
    check('served index references /icon.svg', home.status === 200 && homeHtml.includes('/icon.svg'));

    // ── Accounts ────────────────────────────────────────────────────────
    const ownerLogin = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = ownerLogin.json.token as string;
    check('owner login', Boolean(ownerToken), JSON.stringify(ownerLogin.json).slice(0, 160));
    const users: Array<{ id: string; token: string }> = [];
    for (let i = 0; i < 4; i++) {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `إشراف ${i + 1}`, email: `mod${i}@slice10.test`, password: 'mod-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      users.push({ id: String(reg.json.user.id), token: reg.json.token });
    }
    const [reporter, target, roomOwner, guest] = users;

    // ── Report categories ───────────────────────────────────────────────
    const invalid = await api('POST', '/api/reports', reporter.token,
      { targetId: target.id, category: 'nonsense', reason: 'x' });
    check('invalid report category rejected 400', invalid.status === 400
      && invalid.json.code === 'REPORT_CATEGORY_INVALID', JSON.stringify(invalid.json).slice(0, 160));
    const selfReport = await api('POST', '/api/reports', reporter.token,
      { targetId: reporter.id, category: 'abuse' });
    check('self-report rejected 400', selfReport.status === 400);
    const ghost = await api('POST', '/api/reports', reporter.token,
      { targetId: '999999', category: 'abuse' });
    check('report on unknown user 404', ghost.status === 404);

    // Create in low-to-high severity order, with a pause so createdAt differs.
    const spam = await api('POST', '/api/reports', reporter.token,
      { targetId: target.id, category: 'spam', reason: 'رسائل مزعجة متكررة' });
    await sleep(30);
    const fraud = await api('POST', '/api/reports', guest.token,
      { targetId: target.id, category: 'fraud', reason: 'يطلب تحويلاً خارج التطبيق' });
    await sleep(30);
    const abuse = await api('POST', '/api/reports', roomOwner.token,
      { targetId: target.id, category: 'abuse', reason: 'إساءة لفظية في الغرفة' });
    await sleep(30);
    const inappropriate = await api('POST', '/api/reports', reporter.token,
      { targetId: target.id, category: 'inappropriate', reason: 'محتوى غير لائق' });
    check('reports created with category + severity saved',
      [spam, fraud, abuse, inappropriate].every((r) => r.status === 200 && r.json.report?.category)
      && inappropriate.json.report.severity > abuse.json.report.severity
      && abuse.json.report.severity > fraud.json.report.severity
      && fraud.json.report.severity > spam.json.report.severity,
      JSON.stringify([spam, fraud, abuse, inappropriate].map((r) => r.json.report?.severity)));
    const dup = await api('POST', '/api/reports', reporter.token,
      { targetId: target.id, category: 'spam', reason: 'مرة أخرى' });
    check('duplicate pending report returns original, no flood',
      dup.json.duplicate === true && dup.json.report.id === spam.json.report.id);
    const legacy = await api('POST', '/api/reports', guest.token,
      { targetId: reporter.id, reason: 'بلاغ بلا تصنيف من عميل قديم' });
    check('legacy report without category maps to other (backward compatible)',
      legacy.status === 200 && legacy.json.report.category === 'other');

    // ── Owner queue ordering + permissions ──────────────────────────────
    const queue = await api('GET', '/api/admin/moderation', ownerToken);
    const order = (queue.json.reports || []).map((r: any) => r.category);
    check('owner queue sorted by severity then newest',
      JSON.stringify(order.slice(0, 4)) === JSON.stringify(['inappropriate', 'abuse', 'fraud', 'spam']),
      JSON.stringify(order));
    const overview = await api('GET', '/api/admin/overview', ownerToken);
    const overviewOrder = (overview.json.reports || []).map((r: any) => r.category);
    check('admin overview reports also severity-sorted',
      JSON.stringify(overviewOrder.slice(0, 4)) === JSON.stringify(['inappropriate', 'abuse', 'fraud', 'spam']),
      JSON.stringify(overviewOrder));
    for (const [name, method, p, body] of [
      ['moderation queue', 'GET', '/api/admin/moderation', undefined],
      ['moderation settings', 'POST', '/api/admin/moderation/settings', { wordFilterEnabled: false }],
      ['admin overview', 'GET', '/api/admin/overview', undefined],
    ] as const) {
      const res = await api(method, p, reporter.token, body);
      check(`non-owner rejected 403: ${name}`, res.status === 403, String(res.status));
    }
    const normalState = (await api('GET', '/api/state', reporter.token)).json.state;
    check('no moderation leak in non-owner state',
      (normalState.reports || []).length === 0 && (normalState.moderatorLog || []).length === 0
      && !normalState.moderationSettings);

    // ── Moderator action log: real room actions ─────────────────────────
    const roomRes = await api('POST', '/api/rooms/create', roomOwner.token, { title: 'غرفة إشراف الشريحة 10' });
    const room = roomRes.json.room;
    check('room created', Boolean(room?.id), JSON.stringify(roomRes.json).slice(0, 160));
    const roomId = room.id as string;
    const seatNumbers = room.seats.map((s: any) => s.seatNumber) as number[];
    const sit = await api('POST', `/api/rooms/${roomId}/seat`, guest.token, { seatNumber: seatNumbers[1] });
    check('guest seated', sit.status === 200, String(sit.status));
    const mute = await api('POST', `/api/rooms/${roomId}/mute`, roomOwner.token,
      { seatNumber: seatNumbers[1], muted: true });
    check('room owner force-mutes guest', mute.status === 200);
    const kick = await api('POST', `/api/rooms/${roomId}/kick`, roomOwner.token, { userId: guest.id });
    check('room owner kicks guest', kick.status === 200, JSON.stringify(kick.json).slice(0, 160));

    const queue2 = await api('GET', '/api/admin/moderation', ownerToken);
    const log = queue2.json.moderatorLog || [];
    check('moderator log records force-mute + kick with actor/target/room/time',
      log.some((e: any) => e.action === 'room-force-mute' && e.actorId === roomOwner.id
        && e.targetId === guest.id && e.roomId === roomId && e.createdAt > 0)
      && log.some((e: any) => e.action === 'room-kick' && e.actorId === roomOwner.id
        && e.targetId === guest.id && e.roomId === roomId),
      JSON.stringify(log.slice(0, 3)));
    check('moderator log newest first',
      log.length >= 2 && log[0].createdAt >= log[1].createdAt);

    // ── Word filter: room + direct, clean text untouched ────────────────
    const dirty = await api('POST', `/api/rooms/${roomId}/message`, roomOwner.token,
      { text: 'يا شرموطة اسمعني' });
    check('room message accepted (not blocked whole)', dirty.status === 200);
    const roomAfterDirty = (dirty.json.state?.rooms || []).find((r: any) => r.id === roomId);
    const dirtyMsg = (roomAfterDirty?.messages || []).slice(-1)[0];
    check('blocked word starred in stored room message',
      Boolean(dirtyMsg) && !String(dirtyMsg.text).includes('شرموطة') && String(dirtyMsg.text).includes('*')
      && String(dirtyMsg.text).includes('اسمعني'), JSON.stringify(dirtyMsg));
    const clean = await api('POST', `/api/rooms/${roomId}/message`, roomOwner.token,
      { text: 'أهلاً وسهلاً بالجميع في المجلس، كسوة العيد جميلة' });
    const roomAfterClean = (clean.json.state?.rooms || []).find((r: any) => r.id === roomId);
    const cleanMsg = (roomAfterClean?.messages || []).slice(-1)[0];
    check('clean Arabic untouched (incl. innocent substring كسوة)',
      cleanMsg?.text === 'أهلاً وسهلاً بالجميع في المجلس، كسوة العيد جميلة',
      JSON.stringify(cleanMsg));
    const dm = await api('POST', '/api/messages', reporter.token,
      { recipientId: target.id, text: 'أنت قحبة فعلاً' });
    check('direct message blocked word starred',
      dm.status === 200 && !String(dm.json.message?.text || '').includes('قحبة')
      && String(dm.json.message?.text || '').includes('*'), JSON.stringify(dm.json.message));
    const dmClean = await api('POST', '/api/messages', reporter.token,
      { recipientId: target.id, text: 'مساء الخير، كيف حالك اليوم؟' });
    check('clean direct message untouched',
      dmClean.json.message?.text === 'مساء الخير، كيف حالك اليوم؟');

    // Owner can switch the filter off and back on.
    const off = await api('POST', '/api/admin/moderation/settings', ownerToken, { wordFilterEnabled: false });
    check('owner disables word filter', off.status === 200 && off.json.settings.wordFilterEnabled === false);
    const unfiltered = await api('POST', `/api/rooms/${roomId}/message`, roomOwner.token,
      { text: 'شرموطة' });
    const roomUnfiltered = (unfiltered.json.state?.rooms || []).find((r: any) => r.id === roomId);
    check('filter off: word passes through (owner choice)',
      (roomUnfiltered?.messages || []).slice(-1)[0]?.text === 'شرموطة');
    const on = await api('POST', '/api/admin/moderation/settings', ownerToken, { wordFilterEnabled: true });
    check('owner re-enables word filter', on.status === 200 && on.json.settings.wordFilterEnabled === true);
    const badSetting = await api('POST', '/api/admin/moderation/settings', ownerToken, { wordFilterEnabled: 'yes' });
    check('non-boolean filter setting rejected 400', badSetting.status === 400);
    const queue3 = await api('GET', '/api/admin/moderation', ownerToken);
    check('filter toggles recorded in moderator log',
      (queue3.json.moderatorLog || []).some((e: any) => e.action === 'word-filter-off')
      && (queue3.json.moderatorLog || []).some((e: any) => e.action === 'word-filter-on'));

    // Resolve a report -> logged too.
    const resolve = await api('POST', `/api/admin/reports/${inappropriate.json.report.id}`, ownerToken,
      { status: 'resolved' });
    check('owner resolves report', resolve.status === 200);
    const queue4 = await api('GET', '/api/admin/moderation', ownerToken);
    check('report resolution in moderator log + pending still first',
      (queue4.json.moderatorLog || []).some((e: any) => e.action === 'report-resolved')
      && queue4.json.reports[0].status === 'pending'
      && queue4.json.reports[0].category === 'abuse',
      JSON.stringify((queue4.json.reports || []).map((r: any) => `${r.category}:${r.status}`)));

    const errLines = serverLog.split('\n').filter((l) => /error|exception|unhandled/i.test(l) && !/errorCode|EMAIL_OTP/.test(l));
    check('no server errors in log', errLines.length === 0, errLines.slice(0, 5).join(' | '));
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('local data/ restored byte-for-byte', hashAfter === hashBefore);
    }
  }
  console.log(`\nSlice 10: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
