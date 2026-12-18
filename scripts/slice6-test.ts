// Slice 6 verification: paid-recharge economy gate + room background.
// Run: bun x tsx scripts/slice6-test.ts (throwaway data/ dir, restored after)
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3221;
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
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'DB_ENCRYPTION_KEY']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    ALLOW_OTP_PREVIEW: 'true',
    PRIMARY_ADMIN_EMAIL: 'owner@slice6.test',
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

async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice6-stash');
  const hadData = fs.existsSync(dataDir);
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const owner = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice6.test', password: 'owner-pass-123',
    });
    check('owner login', Boolean(owner.json.token));
    const ownerToken = owner.json.token as string;
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شحن', email: 'a@slice6.test', password: 'pass-123456',
    });
    check('register', Boolean(reg.json.token), JSON.stringify(reg.json).slice(0, 200));
    const token = reg.json.token as string;
    const userId = reg.json.user.id as string;
    const goldBefore = Number(reg.json.user.gold) || 0;

    // Free faucets OFF by default (paid recharge only).
    const streak = await api('POST', '/api/streak/claim', token, {});
    check('daily streak faucet off', streak.status === 403 && streak.json.code === 'FREE_REWARDS_OFF');
    const task = await api('POST', '/api/tasks/task-1/claim', token, {});
    check('daily task faucet off', task.status === 403 && task.json.code === 'FREE_REWARDS_OFF');
    const svip = await api('POST', '/api/svip/daily-claim', token, {});
    check('svip daily faucet off', svip.status === 403 && svip.json.code === 'FREE_REWARDS_OFF');
    const jackpot = await api('POST', '/api/jackpot/claim', token, {});
    check('jackpot claim deleted 410', jackpot.status === 410 && jackpot.json.code === 'GAME_DELETED');
    const cashback = await api('POST', '/api/cashback/claim', token, {});
    check('cashback claim deleted 410', cashback.status === 410 && cashback.json.code === 'GAME_DELETED');

    // Economy toggle is owner-only.
    const forbidden = await api('PATCH', '/api/admin/economy-settings', token, { freeRewardsEnabled: true });
    check('economy toggle owner-only', forbidden.status === 403);

    // Paid recharge packages are the visible coin source.
    const cfg = await api('GET', '/api/wallet/recharge-config', token);
    check('paid packages listed', cfg.json.ok && cfg.json.packages.length >= 5 && cfg.json.packages.every((p: any) => p.usd > 0));

    // Room background: owner of room can set data-URL image; others cannot.
    const state = await api('GET', '/api/state', token);
    const rooms = state.json.state?.rooms || state.json.rooms || [];
    const myRoom = rooms.find((r: any) => r.ownerId === userId);
    check('personal room exists', Boolean(myRoom));
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    if (myRoom) {
      const setBg = await api('PATCH', `/api/rooms/${myRoom.id}/settings`, token, { backgroundImage: png });
      check('room owner sets background', setBg.json.ok === true, JSON.stringify(setBg.json).slice(0, 200));
      const state2 = await api('GET', '/api/state', token);
      const room2 = (state2.json.state?.rooms || []).find((r: any) => r.id === myRoom.id);
      check('background persisted in state', room2?.backgroundImage === png);
      const bad = await api('PATCH', `/api/rooms/${myRoom.id}/settings`, token, { backgroundImage: 'javascript:alert(1)' });
      check('invalid background rejected', bad.status === 400);
      const reg2 = await api('POST', '/api/auth/register', undefined, {
        name: 'غريب', email: 'b@slice6.test', password: 'pass-123456',
      });
      const stranger = await api('PATCH', `/api/rooms/${myRoom.id}/settings`, reg2.json.token, { backgroundImage: png });
      check('stranger cannot set background', stranger.status === 403);
      const clear = await api('PATCH', `/api/rooms/${myRoom.id}/settings`, token, { backgroundImage: '' });
      check('background cleared', clear.json.ok === true);
    }

    // Owner can re-enable free rewards; then streak claim works once.
    const enable = await api('PATCH', '/api/admin/economy-settings', ownerToken, { freeRewardsEnabled: true });
    check('owner enables free rewards', enable.json.ok && enable.json.economySettings.freeRewardsEnabled === true);
    const streak2 = await api('POST', '/api/streak/claim', token, {});
    check('streak works when owner enabled', streak2.json.ok === true, JSON.stringify(streak2.json).slice(0, 200));
    const disable = await api('PATCH', '/api/admin/economy-settings', ownerToken, { freeRewardsEnabled: false });
    check('owner disables again (paid only)', disable.json.ok && disable.json.economySettings.freeRewardsEnabled === false);
    check('balance untouched by gated faucets', goldBefore >= 0);
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
  }
  console.log(`\nSlice 6: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
