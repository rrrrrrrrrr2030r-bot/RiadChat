// Slice 49 verification: pure Google Play billing decisions
// extracted from server.ts (server/playBilling.ts — product
// catalog, token hashing, idempotent credit, RTDN refund) with
// byte-identical finite-input behavior vs the pre-extraction
// helpers, plus hardening: repeat verify returns the credited
// user (old shape crashed the route), another account's token is
// refused, non-finite balances sanitize instead of poisoning.
// Docs range 10-50. Live smoke on the real server (products route
// serving the module catalog, unconfigured verify/webhook gates,
// register); data/ restored byte-identical. No real Google Play
// call is made: credit/refund are proven at unit level only.
// Run: bun x tsx scripts/slice49-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  applyPlayRefund,
  creditPlayProduct,
  findPlayProduct,
  PLAY_PRODUCTS,
  playPurchaseTokenHash,
  type PlayBillingState,
  type PlayProduct,
} from '../server/playBilling.ts';
import type { UserAccount } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3269;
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
const NOW = 1766000000000;

const mkUser = (id: string, gold = 0, diamonds = 0): UserAccount =>
  ({ id, gold, diamonds, ownedEntries: [], title: '' } as unknown as UserAccount);

function unitTests() {
  console.log('unit: catalog');
  check('catalog: 16 products (10 current + 6 legacy), unique ids, ladder intact',
    PLAY_PRODUCTS.length === 16
    && new Set(PLAY_PRODUCTS.map((p) => p.id)).size === 16
    && findPlayProduct('gold_6m')?.gold === 6_000_000
    && findPlayProduct('gold_1700m')?.priceUsd === 199.99
    && findPlayProduct('gold_1m')?.gold === 1_000_000
    && findPlayProduct('pkg_emperor')?.bonusGold === 175_000_000);
  check('findPlayProduct: unknown/empty id is undefined',
    findPlayProduct('nope') === undefined && findPlayProduct('') === undefined);
  check('token hash is plain sha256 hex (same as pre-extraction)',
    playPurchaseTokenHash('tok-1')
      === crypto.createHash('sha256').update('tok-1').digest('hex'));

  console.log('unit: credit equivalence vs pre-extraction helper');
  // Reference: pre-extraction creditPlayProduct, verbatim except the
  // clock and SVIP callback are parameters (they were Date.now() and
  // the imported awardSvipPoints) so outputs are comparable.
  const oldCredit = (
    state: PlayBillingState, userId: string, product: PlayProduct,
    purchaseToken: string, award: (u: UserAccount, usd: number) => void,
  ) => {
    const hash = crypto.createHash('sha256').update(purchaseToken).digest('hex');
    if ((state.playOrders || []).some((o) => o.purchaseTokenHash === hash)) return { ok: true, already: true };
    const user = state.users.find((u) => u.id === userId);
    if (!user) return { ok: false };
    user.gold += product.gold + (product.bonusGold || 0);
    user.diamonds = Number((user.diamonds + (product.diamonds || 0)).toFixed(2));
    const extra = product as { entryItem?: string; titleGrant?: string };
    if (extra.entryItem && !user.ownedEntries.includes(extra.entryItem)) user.ownedEntries.push(extra.entryItem);
    if (extra.entryItem) user.activeEntry = extra.entryItem;
    if (extra.titleGrant) user.title = extra.titleGrant;
    award(user, Number((product as { priceUsd?: number }).priceUsd) || 0);
    state.playOrders = [...(state.playOrders || []), { id: `play-${NOW}-${hash.slice(0, 8)}`, userId, productId: product.id, purchaseTokenHash: hash, gold: product.gold + (product.bonusGold || 0), diamonds: product.diamonds || 0, createdAt: new Date(NOW).toISOString() }];
    return { ok: true, user };
  };
  let equiv = true;
  for (const productId of ['gold_1m', 'gold_50m', 'pkg_knight', 'pkg_duke', 'pkg_emperor']) {
    const product = findPlayProduct(productId)!;
    const a: PlayBillingState = { users: [mkUser('u1', 123, 4.567)], playOrders: [] };
    const b: PlayBillingState = { users: [mkUser('u1', 123, 4.567)], playOrders: [] };
    const awardsA: number[] = [];
    const awardsB: number[] = [];
    const ra = creditPlayProduct(a, 'u1', product, `tok-${productId}`,
      { awardSvipPoints: (_u, usd) => awardsA.push(usd), now: () => NOW });
    const rb = oldCredit(b, 'u1', product, `tok-${productId}`, (_u, usd) => awardsB.push(usd));
    if (ra.ok !== rb.ok || JSON.stringify(a) !== JSON.stringify(b)
      || JSON.stringify(awardsA) !== JSON.stringify(awardsB)) equiv = false;
  }
  check('credit identical to pre-extraction helper on finite inputs (5 products)', equiv);

  const st: PlayBillingState = { users: [mkUser('u1'), mkUser('u2')], playOrders: [] };
  let awardCalls = 0;
  const deps = { awardSvipPoints: () => { awardCalls++; }, now: () => NOW };
  const first = creditPlayProduct(st, 'u1', findPlayProduct('pkg_knight')!, 'tok-x', deps);
  check('package credit grants gold+bonus, diamonds, entry and title',
    first.ok === true && st.users[0].gold === 31_250_000 && st.users[0].diamonds === 1200
    && st.users[0].ownedEntries.length === 1 && st.users[0].activeEntry === 'سيارة رياضية نيون 3D'
    && st.users[0].title === 'فارس الغرف' && awardCalls === 1);
  const retry = creditPlayProduct(st, 'u1', findPlayProduct('pkg_knight')!, 'tok-x', deps);
  check('repeat verify returns credited user, no double credit (was route crash)',
    retry.ok === true && retry.already === true && retry.user === st.users[0]
    && st.users[0].gold === 31_250_000 && st.playOrders!.length === 1 && awardCalls === 1);
  const other = creditPlayProduct(st, 'u2', findPlayProduct('pkg_knight')!, 'tok-x', deps);
  check("another account's token refused, no credit or user leak",
    other.ok === false && other.already === true && other.user === undefined
    && st.users[1].gold === 0 && st.playOrders!.length === 1);
  const ghost = creditPlayProduct(st, 'ghost', findPlayProduct('gold_1m')!, 'tok-y', deps);
  check('unknown user refused, no order recorded',
    ghost.ok === false && ghost.user === undefined && st.playOrders!.length === 1);
  const noOrders: PlayBillingState = { users: [mkUser('u9', 5)] };
  const fresh = creditPlayProduct(noOrders, 'u9', findPlayProduct('gold_1m')!, 'tok-z', deps);
  check('missing playOrders array is created on first credit',
    fresh.ok === true && noOrders.playOrders!.length === 1 && noOrders.users[0].gold === 1_000_005);

  console.log('unit: non-finite / corrupt hardening');
  const corrupt: PlayBillingState = {
    users: [{ ...mkUser('u1', Number.NaN, Number.POSITIVE_INFINITY), ownedEntries: 'x' as never }],
    playOrders: [],
  };
  const healed = creditPlayProduct(corrupt, 'u1', findPlayProduct('pkg_duke')!, 'tok-c', deps);
  check('NaN gold / Infinity diamonds / non-array entries sanitize (was poisoning/crash)',
    healed.ok === true && corrupt.users[0].gold === 130_000_000
    && corrupt.users[0].diamonds === 5500 && Array.isArray(corrupt.users[0].ownedEntries));

  console.log('unit: refund clawback');
  const rst: PlayBillingState = { users: [mkUser('u1', 2_000_000, 10)], playOrders: [] };
  creditPlayProduct(rst, 'u1', findPlayProduct('gold_1m')!, 'tok-r', deps);
  check('refund deducts credited gold once, marks order refunded',
    applyPlayRefund(rst, 'tok-r') === true && rst.users[0].gold === 2_000_000
    && rst.playOrders![0].refunded === true
    && applyPlayRefund(rst, 'tok-r') === false && rst.users[0].gold === 2_000_000);
  check('refund of unknown token is a no-op false',
    applyPlayRefund(rst, 'tok-unknown') === false);
  const spent: PlayBillingState = { users: [mkUser('u1', 10, 1)], playOrders: [] };
  creditPlayProduct(spent, 'u1', findPlayProduct('pkg_knight')!, 'tok-s', deps);
  spent.users[0].gold = 10;
  spent.users[0].diamonds = 1;
  check('refund floors balances at 0 when already spent',
    applyPlayRefund(spent, 'tok-s') === true
    && spent.users[0].gold === 0 && spent.users[0].diamonds === 0);
  const orphan: PlayBillingState = {
    users: [],
    playOrders: [{ id: 'play-1', userId: 'gone', productId: 'gold_1m', purchaseTokenHash: playPurchaseTokenHash('tok-o'), gold: 5, diamonds: 0, createdAt: '' }],
  };
  check('refund with missing buyer still marks order once (broadcast/persist gate)',
    applyPlayRefund(orphan, 'tok-o') === true && orphan.playOrders![0].refunded === true
    && applyPlayRefund(orphan, 'tok-o') === false);
  const nanBuyer: PlayBillingState = { users: [mkUser('u1', Number.NaN, Number.NaN)], playOrders: [] };
  creditPlayProduct(nanBuyer, 'u1', findPlayProduct('gold_5m')!, 'tok-n', deps);
  nanBuyer.users[0].gold = Number.NaN;
  nanBuyer.users[0].diamonds = Number.NaN;
  check('refund over NaN balances floors to 0, never NaN',
    applyPlayRefund(nanBuyer, 'tok-n') === true
    && nanBuyer.users[0].gold === 0 && nanBuyer.users[0].diamonds === 0);
}

function wiringAndDocsTests() {
  console.log('wiring + docs 10-50');
  const server = read('server.ts');
  const mod = read('server/playBilling.ts');
  check('server.ts imports the module and no longer defines catalog/credit/order type',
    server.includes("from './server/playBilling.ts'")
    && !/^const PLAY_PRODUCTS\b/m.test(server)
    && !/^function creditPlayProduct\b/m.test(server)
    && !/^interface PlayOrderRecord\b/m.test(server));
  check('module is pure: no express/http/fs/env/global state (crypto hash only)',
    !/from '(express|http|fs|path|ws|pg)'/.test(mod) && !mod.includes('process.env')
    && !mod.includes('serverState') && !mod.includes('fetch('));
  check('routes still wired: products/verify/webhook with injected state + SVIP',
    server.includes("app.get('/api/payments/play/products'")
    && server.includes("app.post('/api/payments/play/verify'")
    && server.includes("app.post('/api/payments/play/webhook'")
    && server.includes('creditPlayProduct(serverState, me.id, product, purchaseToken, { awardSvipPoints })')
    && server.includes('applyPlayRefund(serverState, notif.purchaseToken)'));
  check('env/OAuth/HTTP verification stayed in server.ts (not faked in module)',
    server.includes('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON')
    && server.includes('fetchPlayPurchase') && server.includes('consumePlayPurchase'));
  const readme = read('README.md');
  const deploy = read('DEPLOY.md');
  const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-50, unpublished, aggregate 1,331',
    readme.includes('الشرائح 10–59 حية') && readme.includes('الشرائح 10–60')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,584')
    && readme.includes('scripts/slice60-test.ts'));
  check('DEPLOY: head-50 one-branch publish instead of 41 deploys',
    deploy.includes('نشر الشرائح المتراكمة 10–60')
    && deploy.includes('دفع رأس الشريحة 60 وحده فرعاً واحداً')
    && deploy.includes('بدل 50 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–60'));
  check('ARCHITECTURE: 10-50 table row 49 + playBilling module listed',
    arch.includes('حالة الشرائح 10–60') && arch.includes('| 49 |')
    && arch.includes('server/playBilling.ts') && arch.includes('`playBilling`'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
    'GOOGLE_PLAY_PACKAGE_NAME', 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON',
    'GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PLAY_PRIVATE_KEY',
    'GOOGLE_PLAY_RTDN_SECRET']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice49.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: health, register, Play products/verify/webhook gates');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice49-stash');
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
    const products = await api('GET', '/api/payments/play/products');
    check('products route serves module catalog, honestly unconfigured locally',
      products.status === 200 && products.json.ok === true
      && products.json.configured === false
      && Array.isArray(products.json.products) && products.json.products.length === 10
      && products.json.products[0].id === 'gold_6m'
      && products.json.products[9].id === 'pkg_emperor',
      JSON.stringify(products.json).slice(0, 200));
    const anonVerify = await api('POST', '/api/payments/play/verify', undefined,
      { productId: 'gold_1m', purchaseToken: 'tok-live' });
    check('verify without auth is 401 (no anonymous credit path)',
      anonVerify.status === 401, JSON.stringify(anonVerify.json).slice(0, 200));
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة49', email: 'user@slice49.test', password: 'slice49-user-pass',
    });
    const token = String(reg.json.token || '');
    check('register works, zero starting gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0,
      JSON.stringify(reg.json).slice(0, 200));
    const verify = await api('POST', '/api/payments/play/verify', token,
      { productId: 'gold_1m', purchaseToken: 'tok-live' });
    check('verify while Play unconfigured is honest Arabic 503, no credit',
      verify.status === 503 && verify.json.configured === false
      && /[\u0600-\u06FF]/.test(String(verify.json.error || '')),
      JSON.stringify(verify.json).slice(0, 200));
    const webhook = await api('POST', '/api/payments/play/webhook', undefined, {});
    check('RTDN webhook without secret fails closed (503)',
      webhook.status === 503, JSON.stringify(webhook.json).slice(0, 200));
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
  unitTests();
  wiringAndDocsTests();
  await liveTests();
  console.log(`\nslice49: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
