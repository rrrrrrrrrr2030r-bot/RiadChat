// Slice 21 verification: (1) Arabic-normalized search shared module
// (src/utils/searchText.ts) — ة/ه, إ/ا, ى/ي, diacritics/tatweel,
// Arabic-Indic digits, ID:/# decorations, multi-token AND, Latin accents;
// (2) programmatic a11y on main screens — global :focus-visible, dialog/
// alertdialog semantics on previously bare modals, tablist/tab +
// aria-selected (rooms feed, wallet), aria-current nav, aria-pressed
// filters, Arabic aria-labels, 44px touch targets, faint-text contrast
// raised (ratios computed, not eyeballed); (3) live local server with
// real accounts: /api/rooms + /api/users + owner admin search all match
// normalized Arabic/digits, category filter normalized, no-results is
// an empty list, /api/users still requires auth.
// Run: bun x tsx scripts/slice21-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { matchesSearch, normalizeSearchText, searchTokens } from '../src/utils/searchText.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3241;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice21.test';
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

// ---------- 1) search normalization unit ----------
function searchUnitTests() {
  console.log('arabic search normalization');
  check('ة/ه + إ/ا folding', normalizeSearchText('سهرة الإمارات') === 'سهره الامارات');
  check('ى/ي, ؤ/و, ئ/ي, ء dropped',
    normalizeSearchText('ليلى مؤمن سائل شيء') === 'ليلي مومن سايل شي');
  check('diacritics + tatweel dropped',
    normalizeSearchText('رِيَــاضٌ') === 'رياض');
  check('arabic-indic + extended digits -> ascii',
    normalizeSearchText('١٠٠١ ۹۰۰') === '1001 900');
  check('latin accents + case folded', normalizeSearchText('Café RIAD') === 'cafe riad');
  check('persian ی/ک folded', normalizeSearchText('یوسف کتاب') === 'يوسف كتاب');
  check('null/undefined/number safe',
    normalizeSearchText(null) === '' && normalizeSearchText(undefined) === ''
    && normalizeSearchText(1001) === '1001');
  check('tokens drop ID:/# decorations',
    JSON.stringify(searchTokens('ID: ٩٠٠')) === '["900"]'
    && JSON.stringify(searchTokens('#1001')) === '["1001"]');
  check('matches ة query against ه text and vice versa',
    matchesSearch('سهرة', ['سهره رياض']) && matchesSearch('سهره', ['سهرة رياض']));
  check('matches hamza-less query, diacritic query',
    matchesSearch('امارات', ['الإمارات']) && matchesSearch('رِياض', ['رياض شات']));
  check('matches arabic digits against ascii id and reverse',
    matchesSearch('١٠٠١', ['1001']) && matchesSearch('1001', ['١٠٠١']));
  check('multi-token AND across fields',
    matchesSearch('سهره ٩٠٠', ['سهرة رياض', '900'])
    && !matchesSearch('سهره ٩٠١', ['سهرة رياض', '900']));
  check('empty/blank query matches all, non-match rejected',
    matchesSearch('', ['أي شيء']) && matchesSearch('   ', [])
    && !matchesSearch('قطر', ['اليمن', 'السعودية']));
  check('email substring still works (admin search)',
    matchesSearch('Slice21.Test', ['user@slice21.test']));
}

// ---------- 2) a11y static checks + contrast math ----------
function luminance(hex: string): number {
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function a11yStaticTests() {
  console.log('a11y static + contrast');
  const css = read('src/index.css');
  check('global :focus-visible indicator in CSS',
    css.includes(':focus-visible') && css.includes('outline: 3px solid #c026d3'));
  // WCAG AA normal text = 4.5:1. Pairs actually used after the raise:
  check('contrast: slate-600 on white >= 4.5', contrast('#475569', '#ffffff') >= 4.5,
    contrast('#475569', '#ffffff').toFixed(2));
  check('contrast: slate-700 on mint header >= 4.5', contrast('#334155', '#e5f9ec') >= 4.5,
    contrast('#334155', '#e5f9ec').toFixed(2));
  check('contrast: slate-500 placeholder on white >= 4.5', contrast('#64748b', '#ffffff') >= 4.5,
    contrast('#64748b', '#ffffff').toFixed(2));
  check('contrast: slate-300 on dark room sheet >= 4.5', contrast('#cbd5e1', '#1d1b27') >= 4.5,
    contrast('#cbd5e1', '#1d1b27').toFixed(2));
  check('old faint slate-400 on white was indeed < 4.5 (2.56)',
    contrast('#94a3b8', '#ffffff') < 4.5);

  const rooms = read('src/components/RoomsView.tsx');
  check('rooms: tablist/tab/aria-selected + pressed filters',
    rooms.includes('role="tablist"') && rooms.includes('role="tab"')
    && rooms.includes('aria-selected={active}') && count(rooms, 'aria-pressed={active}') >= 2);
  check('rooms: search labelled, expanded state, clear 44px, no-results status',
    rooms.includes('aria-label="بحث في الغرف بالاسم أو المالك أو الرقم"')
    && rooms.includes('aria-expanded={searchOpen}')
    && rooms.includes('لا نتائج لبحث')
    && rooms.includes('role="status"'));
  check('rooms: create/password dialogs + header icons 44px',
    count(rooms, 'role="dialog"') >= 2 && count(rooms, 'aria-modal="true"') >= 2
    && count(rooms, 'w-11 h-11 rounded-full p-[1.5px]') >= 3);
  check('rooms: no faint slate-400 text left', !rooms.includes('text-slate-400'));

  const wallet = read('src/components/WalletView.tsx');
  check('wallet: tablist tabs + exchange/history dialogs',
    wallet.includes('role="tablist"') && count(wallet, 'aria-selected={tab ===') === 2
    && count(wallet, 'role="dialog"') >= 2);

  const bottom = read('src/components/BottomNav.tsx');
  const top = read('src/components/TopBar.tsx');
  check('nav: aria-current on bottom + desktop, account menu expanded',
    bottom.includes("aria-current={active ? 'page' : undefined}")
    && top.includes("aria-current={isActive ? 'page' : undefined}")
    && top.includes('aria-expanded={accountMenuOpen}'));

  const dialogFiles: Array<[string, string]> = [
    ['src/components/GuidelinesModal.tsx', 'إرشادات مجتمع رياض شات'],
    ['src/components/InviteFriendsModal.tsx', 'دعوة الأصدقاء وروابط الانضمام'],
    ['src/components/RoomMembersSheet.tsx', 'مشاركون الغرفة'],
    ['src/components/SvipView.tsx', 'SVIP رياض شات'],
    ['src/components/PWAInstallButton.tsx', 'تثبيت تطبيق رياض شات'],
    ['src/components/ProfileView.tsx', 'نافذة حسابي'],
  ];
  check('previously bare modals now dialog+aria-modal+arabic label',
    dialogFiles.every(([f, label]) => {
      const s = read(f);
      return s.includes('role="dialog"') && s.includes('aria-modal="true"') && s.includes(label);
    }));
  const roomSettings = read('src/components/RoomSettingsModal.tsx');
  check('room settings sheets + editor are dialogs (5)',
    count(roomSettings, 'role="dialog"') >= 5 && count(roomSettings, 'aria-modal="true"') >= 5);
  const live = read('src/components/LiveRoomView.tsx');
  check('live room: calculator/seat dialogs + entry alertdialog + invite no-results',
    live.includes('aria-label="حاسبة حرارة الغرفة والذهب"')
    && live.includes('aria-label="إدارة المقعد"')
    && live.includes('role="alertdialog"')
    && live.includes('لا نتائج لبحث'));
  check('live room header hit areas expanded to 44px (36 visual + inset)',
    count(live, "after:-inset-1") >= 5);

  const notif = read('src/components/NotificationCenter.tsx');
  check('notification icon buttons labelled (not title-only) + 44px',
    notif.includes('aria-label="تحديد الكل كمقروء"')
    && notif.includes('aria-label="إعدادات الإشعارات"')
    && count(notif, 'w-11 h-11') >= 4);
  const square = read('src/components/SquareView.tsx');
  const family = read('src/components/FamilyView.tsx');
  const auth = read('src/components/AuthScreen.tsx');
  check('square/family/auth: faint slate-400 text gone',
    !square.includes('text-slate-400') && !family.includes('text-slate-400')
    && !auth.includes('text-slate-400') && !auth.includes('placeholder:text-slate-400'));
  check('square like is pressed-state + labelled',
    square.includes('aria-pressed={liked}') && square.includes('الإعجاب بالمنشور'));
  const admin = read('src/components/AdminPanel.tsx');
  check('admin user search labelled + no-results status',
    admin.includes('aria-label="بحث المستخدمين') && admin.includes('لا نتائج لبحث'));
  check('dockerfile copies shared search module for runtime',
    read('Dockerfile').includes('COPY src/utils/searchText.ts'));
  check('server + client share one search module (no duplicate logic)',
    read('server.ts').includes("from './src/utils/searchText.ts'")
    && read('server/overhaul.ts').includes("from '../src/utils/searchText.ts'")
    && rooms.includes("from '../utils/searchText'"));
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
const items = (r: { json: Record<string, unknown> }) =>
  (Array.isArray(r.json.items) ? r.json.items : []) as Array<Record<string, unknown>>;

async function liveTests() {
  console.log('live server normalized search');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice21-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined,
      { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = String(ownerLogin.json.token || '');
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'ليلى الإماراتية', email: 'layla@slice21.test', password: 'slice21-user-pass',
    });
    const userToken = String(reg.json.token || '');
    const userId = String((reg.json.user as Record<string, unknown>)?.id || '');
    check('owner + arabic-name user registered', Boolean(ownerToken && userToken && userId));

    const roomRes = await api('POST', '/api/rooms/create', userToken, {
      title: 'سهرة الإمارات الكبرى', country: 'الإمارات', category: 'ترفيه',
      description: 'جلسة طرب وسمر',
    });
    const roomId = String((roomRes.json.room as Record<string, unknown>)?.id || '');
    check('room created', Boolean(roomId), JSON.stringify(roomRes.json).slice(0, 200));

    const byHa = await api('GET', `/api/rooms?q=${encodeURIComponent('سهره')}`);
    check('rooms search: ه finds ة title', items(byHa).some((r) => r.id === roomId));
    const byHamza = await api('GET', `/api/rooms?q=${encodeURIComponent('امارات')}`);
    check('rooms search: hamza-less finds الإمارات', items(byHamza).some((r) => r.id === roomId));
    const byOwner = await api('GET', `/api/rooms?q=${encodeURIComponent('ليلي')}`);
    check('rooms search: owner name ى/ي normalized', items(byOwner).some((r) => r.id === roomId));
    const arabicDigitsId = userId.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
    const byDigits = await api('GET', `/api/rooms?q=${encodeURIComponent(arabicDigitsId)}`);
    check('rooms search: arabic digits find owner ID', items(byDigits).some((r) => r.id === roomId),
      `userId=${userId}`);
    const byMulti = await api('GET', `/api/rooms?q=${encodeURIComponent('سهره طرب')}`);
    check('rooms search: multi-token across title+description',
      items(byMulti).some((r) => r.id === roomId));
    const byCategory = await api('GET',
      `/api/rooms?category=${encodeURIComponent('تَرْفِيه')}&q=${encodeURIComponent('سهره')}`);
    check('rooms category filter normalized (diacritics)',
      items(byCategory).some((r) => r.id === roomId));
    const noResults = await api('GET', `/api/rooms?q=${encodeURIComponent('غرفة-لا-وجود-لها-أبدا')}`);
    check('rooms no-results is empty list, still ok',
      noResults.status === 200 && noResults.json.ok === true && items(noResults).length === 0);

    const usersByName = await api('GET', `/api/users?q=${encodeURIComponent('ليلي الاماراتيه')}`, ownerToken);
    check('users search: normalized name tokens', items(usersByName).some((u) => u.id === userId));
    const usersByDigits = await api('GET', `/api/users?q=${encodeURIComponent(`ID: ${arabicDigitsId}`)}`, ownerToken);
    check('users search: "ID: ١٠٠١" decoration + digits', items(usersByDigits).some((u) => u.id === userId));
    check('users search still requires auth', (await api('GET', '/api/users?q=x')).status === 401);
    const usersNone = await api('GET', `/api/users?q=${encodeURIComponent('اسم-غير-موجود-أبدا')}`, ownerToken);
    check('users no-results empty list', usersNone.status === 200 && items(usersNone).length === 0);

    const adminSearch = await api('GET',
      `/api/admin/overview?q=${encodeURIComponent('ليلي')}`, ownerToken);
    const adminUsers = (Array.isArray(adminSearch.json.users) ? adminSearch.json.users : []) as Array<Record<string, unknown>>;
    check('owner admin user search normalized', adminUsers.some((u) => u.id === userId));
    check('admin search still owner-only',
      (await api('GET', '/api/admin/overview?q=x', userToken)).status === 403);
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

searchUnitTests();
a11yStaticTests();
await liveTests();
console.log(`\nslice21: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
