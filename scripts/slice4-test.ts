// Slice 4 verification: mock email provider + real server restart cycles.
// Run: bun x tsx scripts/slice4-test.ts   (uses a throwaway data/ dir)
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { sendEmailWithFallback } from '../server/agency2fa.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}

// ── 1. Mock email provider ──────────────────────────────────────────────
async function emailTests() {
  console.log('[email mock provider]');
  const saved = { ...process.env };
  process.env.RESEND_API_KEY = 'test-key';
  delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
  delete process.env.OTP_EMAIL_FROM; delete process.env.EMAIL_FROM;

  // Resend testing-sender restriction (the muse.ai failure): classified.
  let calls = 0;
  const restrictedFetch = (async () => {
    calls++;
    return new Response(
      JSON.stringify({ name: 'validation_error', message: 'You can only send testing emails to your own email address. To send emails to other recipients, please verify a domain.' }),
      { status: 403 }
    );
  }) as typeof fetch;
  const r1 = await sendEmailWithFallback(
    { destination: 'someone@muse.ai', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: restrictedFetch, retryDelayMs: 1 }
  );
  check('restricted sender classified provider_restricted', !r1.ok && r1.errorCode === 'provider_restricted');
  check('restricted error explains domain verification', /توثيق نطاق/.test(r1.error || ''));
  check('no retry on permanent 403', calls === 1);

  // Transient 500 then success: one retry recovers.
  calls = 0;
  const flakyFetch = (async () => {
    calls++;
    return calls === 1
      ? new Response('oops', { status: 500 })
      : new Response(JSON.stringify({ id: '1' }), { status: 200 });
  }) as typeof fetch;
  const r2 = await sendEmailWithFallback(
    { destination: 'a@b.com', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: flakyFetch, retryDelayMs: 1 }
  );
  check('transient 500 retried then delivered via resend', r2.ok && r2.deliveryMode === 'resend' && calls === 2);

  // Resend restricted + SMTP configured: falls back to SMTP mock.
  process.env.SMTP_HOST = 'smtp.example.com';
  process.env.SMTP_USER = 'sender@example.com';
  process.env.SMTP_PASS = 'secret';
  let smtpMail: { from: string; to: string } | null = null as { from: string; to: string } | null;
  const r3 = await sendEmailWithFallback(
    { destination: 'someone@muse.ai', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    {
      fetchFn: restrictedFetch,
      retryDelayMs: 1,
      smtpSend: async (mail) => { smtpMail = mail; },
    }
  );
  check('falls back to SMTP when Resend restricted', r3.ok && r3.deliveryMode === 'smtp');
  check('SMTP from is the owned account, not resend.dev', smtpMail?.from === 'sender@example.com');

  // Both fail: classified Resend error wins.
  const r4 = await sendEmailWithFallback(
    { destination: 'someone@muse.ai', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    {
      fetchFn: restrictedFetch,
      retryDelayMs: 1,
      smtpSend: async () => { throw new Error('smtp down'); },
    }
  );
  check('both fail -> provider_restricted surfaced', !r4.ok && r4.errorCode === 'provider_restricted');

  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
}

// ── 2. Real server restart persistence ──────────────────────────────────
const PORT = 3217;
const BASE = `http://127.0.0.1:${PORT}`;
let server: ChildProcess | null = null;

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'DB_ENCRYPTION_KEY']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT),
    NODE_ENV: 'development',
    ALLOW_OTP_PREVIEW: 'true',
    PRIMARY_ADMIN_EMAIL: 'owner@slice4.test',
    PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
    GAME_TURN_TIMEOUT_MS: '60000',
  });
  server = spawn('bun', ['x', 'tsx', 'server.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout?.on('data', (d) => { log += d; });
  server.stderr?.on('data', (d) => { log += d; });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return log;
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

async function integration() {
  console.log('[server restart persistence]');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice4-stash');
  const hadData = fs.existsSync(dataDir);
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const owner = await api('POST', '/api/auth/login', undefined, {
      email: 'owner@slice4.test', password: 'owner-pass-123',
    });
    check('owner login', Boolean(owner.json.token), JSON.stringify(owner.json).slice(0, 200));
    const ownerToken = owner.json.token as string;

    const a = await register('لاعب أ', 'a@slice4.test');
    const b = await register('لاعب ب', 'b@slice4.test');

    // Activity reward: threshold 2 messages -> grant, must survive restart.
    await api('POST', '/api/admin/activity-rewards/settings', ownerToken, {
      enabled: true, messageThreshold: 2, messageRewardGold: 777,
      giftGoldThreshold: 0, presenceMinutesThreshold: 0,
      dailyCapPerUser: 0, dailyCapPerRoom: 0,
    });
    const roomId = a.user.personalRoomId || (a as any).json?.state?.rooms?.[0]?.id;
    const stateA = await api('GET', '/api/state', a.token);
    const myRoom = (stateA.json.state?.rooms || stateA.json.rooms || [])
      .find((r: any) => r.ownerId === a.user.id);
    const rid = roomId || myRoom?.id;
    check('personal room found', Boolean(rid));
    await api('POST', `/api/rooms/${rid}/message`, a.token, { text: 'رسالة 1' });
    const m2 = await api('POST', `/api/rooms/${rid}/message`, a.token, { text: 'رسالة 2' });
    check('activity reward granted at threshold', (m2.json.activityGrants || []).some((g: any) => g.amountGold === 777),
      JSON.stringify(m2.json.activityGrants));

    // Waiting table + invite, then restart: both must survive.
    const created = await api('POST', '/api/games/tables', a.token, { game: 'domino' });
    const tableId = created.json.table?.id;
    check('domino table created', Boolean(tableId));
    const inv = await api('POST', `/api/games/tables/${tableId}/invite`, a.token, { userId: b.user.id });
    check('invite sent', inv.status === 201, JSON.stringify(inv.json));
    await new Promise((r) => setTimeout(r, 600)); // let coalesced persist flush
    await stopServer();
    await startServer();

    const invites = await api('GET', '/api/games/invites', b.token);
    check('invite survives restart', (invites.json.invites || []).some((i: any) => i.tableId === tableId),
      JSON.stringify(invites.json));
    const inviteId = invites.json.invites[0]?.id;
    const accepted = await api('POST', `/api/games/invites/${inviteId}/respond`, b.token, { accept: true });
    check('invite accept after restart joins table', accepted.json.table?.players?.length === 2);
    const started = await api('POST', `/api/games/tables/${tableId}/start`, a.token, {});
    check('table starts', started.json.table?.status === 'playing');
    const handBefore = JSON.stringify(started.json.table?.state?.hands || started.json.table?.state);
    await new Promise((r) => setTimeout(r, 600));
    await stopServer();
    await startServer();

    const after = await api('GET', `/api/games/tables/${tableId}`, a.token);
    check('playing table survives restart', after.json.table?.status === 'playing');
    check('hand state preserved across restart',
      JSON.stringify(after.json.table?.state?.hands || after.json.table?.state) === handBefore);
    check('turn deadline re-armed after restart',
      typeof after.json.table?.turnDeadline === 'number' && after.json.table.turnDeadline > Date.now());

    // Finish by leave (2-player forfeit) -> weekly points, restart, ranking stays.
    await api('POST', `/api/games/tables/${tableId}/leave`, b.token, {});
    const rank1 = await api('GET', '/api/games/ranking/weekly', a.token);
    check('weekly points recorded', (rank1.json.ranking || []).some((r: any) => r.userId === a.user.id && r.points >= 3),
      JSON.stringify(rank1.json.ranking));
    await new Promise((r) => setTimeout(r, 600));
    await stopServer();
    await startServer();
    const rank2 = await api('GET', '/api/games/ranking/weekly', a.token);
    check('weekly ranking survives restart', (rank2.json.ranking || []).some((r: any) => r.userId === a.user.id && r.points >= 3));

    const rules = await api('GET', `/api/activity-rewards/rules?roomId=${rid}`, a.token);
    check('activity grant survives restart', (rules.json.myGrants || []).some((g: any) => g.amountGold === 777),
      JSON.stringify(rules.json.myGrants));
    const m3 = await api('POST', `/api/rooms/${rid}/message`, a.token, { text: 'رسالة 3' });
    check('no double grant after restart', !(m3.json.activityGrants || []).some((g: any) => g.rule === 'messages'));

    // Backup create + drill + rollback round-trip (owner only).
    const bk = await api('POST', '/api/ops/backups/create', ownerToken, { reason: 'slice4-test' });
    check('backup created', Boolean(bk.json.backup?.id), JSON.stringify(bk.json).slice(0, 200));
    const drill = await api('POST', '/api/ops/backups/restore-drill', ownerToken, { backupId: bk.json.backup.id });
    check('restore drill passes with tables counted',
      drill.json.drill?.passed === true && drill.json.drill?.tablesVerified >= 1,
      JSON.stringify(drill.json.drill));
    const denied = await api('POST', '/api/ops/backups/create', a.token, {});
    check('backup denied for non-owner', denied.status === 403);
    const rollback = await api('POST', '/api/ops/backups/rollback', ownerToken, {
      backupId: bk.json.backup.id, ownerConfirmed: true,
    });
    check('rollback restores backup', rollback.json.ok === true, JSON.stringify(rollback.json).slice(0, 200));
    const rank3 = await api('GET', '/api/games/ranking/weekly', a.token);
    check('games state intact after rollback', (rank3.json.ranking || []).length > 0);
    await stopServer();
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
  }
}

await emailTests();
await integration();
console.log(`\nSlice4 test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
