// Slice 5 verification: guidelines, settings/block, wallet config, SVIP, self-gift.
// Run: bun x tsx scripts/slice5-test.ts (throwaway data/ dir, restored after)
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3219;
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'DB_ENCRYPTION_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    ALLOW_OTP_PREVIEW: 'true',
    PRIMARY_ADMIN_EMAIL: 'owner@slice5.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
  });
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout?.on('data', (d) => { log += d; });
  server.stderr?.on('data', (d) => { log += d; });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server did not start:\n${log.slice(-2000)}`);
}

async function stopServer() {
  if (!server) return;
  const proc = server;
  server = null;
  proc.kill('SIGTERM');
  await Promise.race([
    new Promise((r) => proc.once('exit', r)),
    new Promise((r) => setTimeout(r, 5000)),
  ]);
  try { proc.kill('SIGKILL'); } catch { /* gone */ }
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

async function register(name: string, email: string) {
  const r = await api('POST', '/api/auth/register', undefined, { name, email, password: 'pass-123456' });
  if (!r.json.token) throw new Error(`register ${email} failed: ${JSON.stringify(r.json)}`);
  return { token: r.json.token as string, user: r.json.user };
}

async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice5-stash');
  const hadData = fs.existsSync(dataDir);
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const owner = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice5.test', password: 'owner-pass-123',
    });
    check('owner login', Boolean(owner.json.token));
    const ownerToken = owner.json.token as string;
    const a = await register('لاعب أ', 'a@slice5.test');
    const b = await register('لاعب ب', 'b@slice5.test');

    // Phone OTP without provider: clear 503 + email fallback hint.
    const phone = await api('POST', '/api/auth/phone/send-otp', undefined, { phone: '+967700000000' });
    check('phone OTP 503 without SMS provider', phone.status === 503 && phone.json.hint === 'email-code', JSON.stringify(phone.json));

    // Guidelines consent persists on self view, hidden from others.
    const g = await api('POST', '/api/auth/guidelines/accept', a.token, {});
    check('guidelines accept', g.json.ok === true && Boolean(g.json.guidelinesAcceptedAt));
    const stateB = await api('GET', '/api/state', b.token);
    const users = stateB.json.state?.users || stateB.json.users || [];
    const aSeenByB = users.find((u: any) => u.id === a.user.id);
    check('guidelines/settings hidden from others', aSeenByB && aSeenByB.guidelinesAcceptedAt === undefined && aSeenByB.settings === undefined);

    // Settings toggles + block list.
    const s = await api('PATCH', '/api/user/settings', a.token, { hideGifts: true, notificationsEnabled: false });
    check('settings saved', s.json.ok && s.json.settings.hideGifts === true && s.json.settings.notificationsEnabled === false);
    const blk = await api('POST', '/api/user/block', a.token, { userId: b.user.id });
    check('block toggle on', blk.json.ok && blk.json.blocked === true);
    const dm = await api('POST', '/api/messages', b.token, { recipientId: a.user.id, text: 'سلام' });
    check('DM blocked by block list', dm.status === 403, JSON.stringify(dm.json));
    const unblk = await api('POST', '/api/user/block', a.token, { userId: b.user.id });
    check('block toggle off', unblk.json.ok && unblk.json.blocked === false);

    // Wallet recharge config: public read, owner write, exchange ledger.
    const cfg = await api('GET', '/api/wallet/recharge-config', a.token);
    check('recharge config readable with packages', cfg.json.ok && cfg.json.packages.length >= 5 && cfg.json.diamondExchangeRate > 0);
    const forbidden = await api('POST', '/api/admin/recharge-config', a.token, { diamondExchangeRate: 1 });
    check('recharge config owner-only', forbidden.status === 403);
    const setCfg = await api('POST', '/api/admin/recharge-config', ownerToken, {
      diamondExchangeRate: 1000,
      rechargeUrl: 'https://example.com/recharge',
      agents: [{ id: 'ag1', name: 'منفذ تجريبي', contact: '@test', country: 'اليمن', note: 'تحويل' }],
    });
    check('owner saves recharge config', setCfg.json.ok && setCfg.json.ok === true);

    // SVIP: no level yet, daily claim denied, legacy gold upgrade retired.
    const svip0 = await api('GET', '/api/svip/me', a.token);
    check('svip view has 12 levels + privileges', svip0.json.ok && svip0.json.svip.levels.length === 12 && svip0.json.svip.privileges.length >= 12);
    const claim0 = await api('POST', '/api/svip/daily-claim', a.token, {});
    check('daily claim denied without SVIP', claim0.status === 403);
    const legacy = await api('POST', '/api/user/svip', a.token, {});
    check('gold-bought SVIP retired', legacy.status === 400);
    const dnd0 = await api('PATCH', '/api/svip/settings', a.token, { doNotDisturb: true });
    check('DND gated to SVIP9+', dnd0.status === 403);

    // Owner-recorded recharge awards SVIP points ($100 -> SVIP4 at 100 pts).
    const credit = await api('POST', '/api/admin/record-recharge', ownerToken, {
      userId: a.user.id, gold: 5_000_000, diamonds: 100, reason: 'test recharge', priceUsd: 100,
    });
    check('owner credit with USD value', credit.json.ok === true, JSON.stringify(credit.json).slice(0, 200));
    const svip1 = await api('GET', '/api/svip/me', a.token);
    check('SVIP points from recorded recharge', svip1.json.svip.points === 100 && svip1.json.svip.level === 4, JSON.stringify(svip1.json.svip).slice(0, 200));
    const claim1 = await api('POST', '/api/svip/daily-claim', a.token, {});
    check('daily gift claimed via ledger', claim1.json.ok && claim1.json.amountGold > 0);
    const claim2 = await api('POST', '/api/svip/daily-claim', a.token, {});
    check('svip daily gift off in paid-recharge economy (slice 6)', claim2.status === 403 && claim2.json.code === 'FREE_REWARDS_OFF');

    // Diamond exchange at configured rate (100 diamonds -> 100K gold).
    const ex = await api('POST', '/api/wallet/exchange', a.token, { diamondAmount: 10 });
    check('diamond exchange at declared rate', ex.json.ok && ex.json.gainedGold === 10_000, JSON.stringify(ex.json).slice(0, 200));

    // Self-gift allowed in own room.
    const stateA = await api('GET', '/api/state', a.token);
    const rooms = stateA.json.state?.rooms || stateA.json.rooms || [];
    const myRoom = rooms.find((r: any) => r.ownerId === a.user.id);
    check('personal room exists', Boolean(myRoom));
    if (myRoom) {
      const catalog = await api('GET', '/api/gifts/catalog', a.token);
      const gift = (catalog.json.catalog || []).find((x: any) => x.category !== 'svip') || catalog.json.catalog?.[0];
      const selfGift = await api('POST', `/api/rooms/${myRoom.id}/gift-send`, a.token, {
        giftId: gift.id, recipientId: a.user.id, quantity: 1,
      });
      check('self-gift allowed', selfGift.json.ok === true, JSON.stringify(selfGift.json).slice(0, 200));
    }
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
  }
  console.log(`\nSlice 5: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
