// Slice 23 verification: (1) weak-network performance — precache is
// boot-shell only (lazy screens/game modals/owner SystemView and
// install icons excluded, runtime-cached after first open instead),
// game modals load on first open and stay mounted, non-critical
// images are loading=lazy/decoding=async; measured against dist/
// (run `npm run build` first). (2) Focus trap + dialog semantics for
// the remaining games/coin/tables/music windows (board, card, coin,
// tables, music sheet, games hall, level-up), Escape only where
// closing was already allowed, 44px close/header targets, Arabic
// labels. (3) Live local server: shell + sw.js served, coin-games
// and tables APIs answer for a registered user. data/ restored
// byte-identical.
// Run: npm run build && bun x tsx scripts/slice23-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3243;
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
const count = (s: string, sub: string) => s.split(sub).length - 1;

// ---------- 1) dialog trap wiring (games/coin/tables/music) ----------
function trapWiringTests() {
  console.log('focus trap + semantics: games/coin/tables/music windows');
  const board = read('src/components/BoardGamesModal.tsx');
  check('board games: trap(open,onClose) + dialog/modal/label + 44px close/tabs',
    board.includes('useFocusTrap(open, onClose)')
    && board.includes('ref={trapRef}')
    && board.includes('role="dialog"') && board.includes('aria-modal="true"')
    && board.includes('aria-label="ألعاب الطاولة"')
    && board.includes('className="w-11 h-11 rounded-full bg-white/10')
    && count(board, 'min-h-[44px] px-4 py-1.5') === 2);
  const card = read('src/components/CardGamesModal.tsx');
  check('card games: trap(true,onClose) + dialog/modal/game label + 44px close',
    card.includes('useFocusTrap(true, onClose)')
    && card.includes('ref={trapRef} className="fixed inset-0')
    && card.includes('role="dialog"') && card.includes('aria-modal="true"')
    && card.includes('aria-label={CARD_NAMES[kind]}')
    && card.includes('flex h-11 w-11 shrink-0'));
  const coin = read('src/components/CoinGamesPanel.tsx');
  check('coin games: trap(open,onClose) + dialog/modal/label + 44px close/chips/toggle',
    coin.includes('useFocusTrap(open, onClose)')
    && coin.includes('ref={trapRef} className="fixed inset-0')
    && coin.includes('role="dialog"') && coin.includes('aria-modal="true"')
    && coin.includes('aria-label="ألعاب العملات"')
    && coin.includes('flex h-11 w-11 shrink-0')
    && coin.includes('min-h-[44px] rounded-full px-4')
    && count(coin, 'min-h-[44px] rounded-2xl px-3') === 2);
  check('coin games: symbol buttons carry Arabic bet label (name + multiplier)',
    coin.includes('aria-label={`راهن على ${symbol.name} بمضاعف ${symbol.multiplier}`}'));
  const tables = read('src/components/MultiplayerTables.tsx');
  check('tables: trap(open,onClose) + dialog/modal/label + 44px close/lobby buttons',
    tables.includes('useFocusTrap(open, onClose)')
    && tables.includes('ref={trapRef}')
    && tables.includes('role="dialog"') && tables.includes('aria-modal="true"')
    && tables.includes('aria-label="طاولات اللعب الجماعي"')
    && tables.includes('className="w-11 h-11 rounded-full bg-white/10')
    && count(tables, 'min-h-[44px] px-3 py-1.5') >= 10);
  const live = read('src/components/LiveRoomView.tsx');
  check('music sheet: trap + aria-modal + inert when closed + 44px labelled close',
    live.includes('useFocusTrap(musicPanelOpen, () => setMusicPanelOpen(false))')
    && live.includes('ref={musicTrapRef}')
    && live.includes('aria-modal="true"\n            aria-label="مشغل الموسيقى"')
    && live.includes('inert={!musicPanelOpen}')
    && live.includes('aria-label="إغلاق مشغل الموسيقى"')
    && live.includes('flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10'));
  const hall = read('src/components/GamesView.tsx');
  check('games hall: trap(true,handleClose) + dialog/modal/label + 44px header',
    hall.includes('useFocusTrap(true, handleClose)')
    && hall.includes('ref={hallTrapRef}')
    && hall.includes('role="dialog"') && hall.includes('aria-modal="true"')
    && hall.includes('aria-label="صالة الألعاب"')
    && hall.includes('className="group relative w-11 h-11 rounded-full')
    && hall.includes('min-h-[44px] rounded-full'));
  const level = read('src/components/LevelUpModal.tsx');
  check('level-up: shared trap replaces ad-hoc Escape, labelledby kept',
    level.includes('useFocusTrap(Boolean(levelUpModal), dismissLevelUpModal)')
    && level.includes('ref={trapRef}')
    && level.includes('role="dialog"') && level.includes('aria-modal="true"')
    && level.includes('aria-labelledby="level-up-heading"')
    && !level.includes("e.key === 'Escape'"));
  const hook = read('src/hooks/useFocusTrap.ts');
  check('trap hook: Escape only with onClose, stack for nested, focus restore',
    hook.includes('if (onCloseRef.current)')
    && hook.includes('trapStack')
    && hook.includes('opener.focus'));
}

// ---------- 2) performance wiring (static) ----------
function perfWiringTests() {
  console.log('performance wiring: precache shell, lazy modals, images');
  const vite = read('vite.config.ts');
  check('precache: shell-only globs, no broad assets/*.js, no install icons',
    vite.includes("'assets/index-*.js'") && vite.includes("'assets/vendor-*.js'")
    && !vite.includes("'assets/*.js'") && !vite.includes("'assets/*.css'")
    && !vite.includes("'pwa-512x512.png',\n                'pwa-maskable")
    && vite.includes('includeManifestIcons: false')
    && !vite.includes('includeAssets: ['));
  check('runtime cache: lazy hashed chunks CacheFirst after first open',
    vite.includes("cacheName: 'riadchat-lazy-chunks'")
    && vite.includes("handler: 'CacheFirst'"));
  const lazy = read('src/components/lazyGameModals.tsx');
  check('lazy game modals: 4 dynamic imports + ever-opened + loading status',
    count(lazy, '() => import(') === 4
    && lazy.includes('useEverOpened')
    && lazy.includes('role="status"')
    && lazy.includes('aria-label="جارٍ تحميل اللعبة"'));
  const hall = read('src/components/GamesView.tsx');
  const live = read('src/components/LiveRoomView.tsx');
  check('games hall + live room: no static value imports of game modals',
    !/import \{[^}]*\b(BoardGamesModal|CoinGamesPanel|MultiplayerTables)\b[^}]*\} from/.test(hall)
    && !/import \{[^}]*\b(BoardGamesModal|CardGamesModal|CoinGamesPanel|MultiplayerTables)\b[^}]*\} from/.test(live)
    && hall.includes('useEverOpened(boardModalOpen)')
    && live.includes('useEverOpened(coinGamesOpen)')
    && live.includes('<CardGamesModalLazy'));
  // Image attributes across the client.
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.tsx')) files.push(p);
    }
  };
  walk(path.join(root, 'src'));
  let imgs = 0; let lazyImgs = 0; let decoding = 0;
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    imgs += count(s, '<img');
    lazyImgs += count(s, 'loading="lazy"') + count(s, "loading={priority ? 'eager' : 'lazy'}");
    decoding += count(s, 'decoding="async"');
  }
  check(`images: ${lazyImgs}/${imgs} lazy, ${decoding}/${imgs} decoding=async (eager = auth/topbar/coin/room focal)`,
    imgs >= 50 && lazyImgs >= 40 && decoding === imgs,
    `imgs=${imgs} lazy=${lazyImgs} decoding=${decoding}`);
}

// ---------- 3) measured build output ----------
function distTests() {
  console.log('measured dist/ (build first)');
  const swPath = path.join(root, 'dist/sw.js');
  check('dist/sw.js exists (npm run build before this test)', fs.existsSync(swPath));
  if (!fs.existsSync(swPath)) return;
  const sw = fs.readFileSync(swPath, 'utf8');
  const urls = [...sw.matchAll(/\{url:"([^"]+)"/g)].map((m) => m[1]);
  const unique = [...new Set(urls)];
  const bytes = unique.reduce((sum, u) => sum + fs.statSync(path.join(root, 'dist', u)).size, 0);
  const gzipBytes = unique.reduce(
    (sum, u) => sum + zlib.gzipSync(fs.readFileSync(path.join(root, 'dist', u)), { level: 9 }).length, 0);
  console.log(`    precache: ${urls.length} entries, ${unique.length} unique, ${bytes} B raw, ${gzipBytes} B gzip`);
  check('precache <= 20 entries and <= 1.30 MB raw (was 45 / 2.37 MB)',
    urls.length <= 20 && bytes <= 1_300_000, `${urls.length} entries ${bytes} B`);
  const heavy = ['SystemView', 'LiveRoomView', 'CoinGamesPanel', 'MultiplayerTables',
    'BoardGamesModal', 'CardGamesModal', 'ProfileView', 'WalletView', 'GamesView',
    'pwa-512', 'pwa-maskable'];
  check('precache excludes lazy screens/modals + install icons',
    heavy.every((h) => !unique.some((u) => u.includes(h))),
    unique.join(','));
  check('precache keeps boot shell (index js/css, vendors, identity, legal)',
    unique.some((u) => /assets\/index-.*\.js/.test(u))
    && unique.some((u) => /assets\/index-.*\.css/.test(u))
    && unique.some((u) => u.includes('vendor-react'))
    && unique.includes('icon.svg') && unique.includes('coin.svg')
    && unique.includes('privacy.html') && unique.includes('push-sw.js'));
  check('sw.js carries lazy-chunk runtime cache', sw.includes('riadchat-lazy-chunks'));
  const assets = fs.readdirSync(path.join(root, 'dist/assets'));
  const sizeOf = (prefix: string) => {
    const f = assets.find((a) => a.startsWith(prefix) && a.endsWith('.js'));
    return f ? fs.statSync(path.join(root, 'dist/assets', f)).size : -1;
  };
  const main = sizeOf('index-');
  const room = sizeOf('LiveRoomView-');
  console.log(`    main index chunk ${main} B, LiveRoomView chunk ${room} B`);
  check('main chunk <= 520 KB and LiveRoomView <= 150 KB (games split out)',
    main > 0 && main <= 520_000 && room > 0 && room <= 150_000,
    `main=${main} room=${room}`);
  check('game modal chunks exist as separate lazy files',
    ['BoardGamesModal-', 'CardGamesModal-', 'CoinGamesPanel-', 'MultiplayerTables-']
      .every((p) => sizeOf(p) > 0));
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
    PRIMARY_ADMIN_EMAIL: 'owner@slice23.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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

async function liveTests() {
  console.log('live server: shell, sw.js, games APIs');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice23-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const home = await fetch(`${BASE}/`);
    const homeText = await home.text();
    check('GET / serves app shell', home.status === 200 && homeText.includes('id="root"'));
    // Dev mode generates no service worker (production requires
    // DATABASE_URL), so sw.js is verified from dist/ above; here the
    // identity asset the shell precaches must answer live.
    const icon = await fetch(`${BASE}/icon.svg`);
    check('GET /icon.svg (precached identity) answers', icon.status === 200);
    const reg = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'لاعب الشريحة', email: 'player@slice23.test', password: 'slice23-player-pass' }),
    });
    const regJson = (await reg.json().catch(() => ({}))) as Record<string, unknown>;
    const token = String(regJson.token || '');
    check('player registered', Boolean(token));
    const coin = await fetch(`${BASE}/api/coin-games/fruit`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const coinJson = (await coin.json().catch(() => ({}))) as Record<string, unknown>;
    check('coin-games view answers (fruit round state)',
      coin.status === 200 && coinJson.ok === true);
    const tables = await fetch(`${BASE}/api/games/tables`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    check('tables list answers', tables.status === 200);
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
perfWiringTests();
distTests();
await liveTests();
console.log(`\nslice23: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
