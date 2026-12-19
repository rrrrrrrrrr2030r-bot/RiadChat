// Slice 4 verification: mock email provider + real server restart cycles.
// Run: bun x tsx scripts/slice4-test.ts   (uses a throwaway data/ dir)
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isEmailDeliveryConfigured, sendEmailWithFallback } from '../server/agency2fa.ts';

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
  delete process.env.BREVO_API_KEY; delete process.env.BREVO_FROM;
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

  // ── Brevo (HTTPS, tried first when BREVO_API_KEY is present) ──────────
  const clearMailEnv = () => {
    for (const k of ['BREVO_API_KEY', 'BREVO_FROM', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'OTP_EMAIL_FROM', 'EMAIL_FROM']) delete process.env[k];
  };

  // Readiness: Brevo alone is enough for emailOtpReady.
  clearMailEnv();
  process.env.BREVO_API_KEY = 'brevo-test-key';
  process.env.BREVO_FROM = 'owner@example.com';
  check('email readiness true with Brevo alone', isEmailDeliveryConfigured() === true);

  // Brevo selected first even when Resend is also configured.
  process.env.RESEND_API_KEY = 'resend-must-not-be-used';
  let brevoUrl = '';
  let brevoApiKey = '';
  let brevoBody: any = null;
  let brevoCalls = 0;
  const brevoOkFetch = (async (url: any, init: any) => {
    brevoCalls++;
    brevoUrl = String(url);
    brevoApiKey = String(init?.headers?.['api-key'] || '');
    brevoBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ messageId: 'brevo-1' }), { status: 201 });
  }) as typeof fetch;
  const rb1 = await sendEmailWithFallback(
    { destination: 'someone@muse.ai', subject: 'رمز الدخول', text: 'code-body', isProd: true, logTag: 'test' },
    { fetchFn: brevoOkFetch, retryDelayMs: 1 }
  );
  check('Brevo delivers when key present', rb1.ok && rb1.deliveryMode === 'brevo');
  check('Brevo endpoint + api-key header used', brevoUrl === 'https://api.brevo.com/v3/smtp/email' && brevoApiKey === 'brevo-test-key' && brevoCalls === 1);
  check('Brevo sender/to/body preserved', brevoBody?.sender?.email === 'owner@example.com' && brevoBody?.to?.[0]?.email === 'someone@muse.ai' && brevoBody?.subject === 'رمز الدخول' && brevoBody?.textContent === 'code-body');

  // Transient Brevo 500 then success: one retry recovers.
  let flakyBrevoCalls = 0;
  const flakyBrevoFetch = (async () => {
    flakyBrevoCalls++;
    return flakyBrevoCalls === 1
      ? new Response('oops', { status: 500 })
      : new Response(JSON.stringify({ messageId: 'brevo-2' }), { status: 201 });
  }) as typeof fetch;
  const rb2 = await sendEmailWithFallback(
    { destination: 'a@b.com', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: flakyBrevoFetch, retryDelayMs: 1 }
  );
  check('transient Brevo 500 retried then delivered', rb2.ok && rb2.deliveryMode === 'brevo' && flakyBrevoCalls === 2);

  // Resend unchanged when Brevo is absent.
  clearMailEnv();
  process.env.RESEND_API_KEY = 'resend-key';
  let resendCalls = 0;
  let lastUrl = '';
  const resendOkFetch = (async (url: any) => {
    resendCalls++;
    lastUrl = String(url);
    return new Response(JSON.stringify({ id: 'r1' }), { status: 200 });
  }) as typeof fetch;
  const rb3 = await sendEmailWithFallback(
    { destination: 'a@b.com', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: resendOkFetch, retryDelayMs: 1 }
  );
  check('Resend unchanged when Brevo absent', rb3.ok && rb3.deliveryMode === 'resend' && lastUrl === 'https://api.resend.com/emails' && resendCalls === 1);

  // SMTP fallback unchanged: Brevo fails, no Resend, SMTP mock succeeds.
  clearMailEnv();
  process.env.BREVO_API_KEY = 'brevo-test-key';
  process.env.BREVO_FROM = 'owner@example.com';
  process.env.SMTP_HOST = 'smtp.example.com';
  process.env.SMTP_USER = 'sender@example.com';
  process.env.SMTP_PASS = 'secret';
  const brevoDownFetch = (async () => new Response(JSON.stringify({ code: 'invalid_parameter', message: 'bad request' }), { status: 400 })) as typeof fetch;
  const rb4 = await sendEmailWithFallback(
    { destination: 'someone@muse.ai', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: brevoDownFetch, retryDelayMs: 1, smtpSend: async () => {} }
  );
  check('falls back to SMTP when Brevo rejected', rb4.ok && rb4.deliveryMode === 'smtp');

  // Brevo key/sender failure surfaces as a delivery error, without leaking the key.
  clearMailEnv();
  process.env.BREVO_API_KEY = 'brevo-super-secret-test-key';
  process.env.BREVO_FROM = 'owner@example.com';
  let badKeyCalls = 0;
  const badKeyFetch = (async () => {
    badKeyCalls++;
    return new Response(JSON.stringify({ code: 'unauthorized', message: 'Bad API key' }), { status: 401 });
  }) as typeof fetch;
  const rb5 = await sendEmailWithFallback(
    { destination: 'a@b.com', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: badKeyFetch, retryDelayMs: 1 }
  );
  check('Brevo 401 classified provider_rejected', !rb5.ok && rb5.deliveryMode === 'brevo' && rb5.errorCode === 'provider_rejected' && badKeyCalls === 1);
  check('Brevo failure does not leak API key', !(rb5.error || '').includes('brevo-super-secret-test-key'));

  // Verified-sender problem is classified restricted (still no key leak).
  const unverifiedSenderFetch = (async () => new Response(JSON.stringify({ code: 'sender_not_authorized', message: 'Sender not verified' }), { status: 403 })) as typeof fetch;
  const rb6 = await sendEmailWithFallback(
    { destination: 'a@b.com', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: unverifiedSenderFetch, retryDelayMs: 1 }
  );
  check('Brevo unverified sender classified provider_restricted', !rb6.ok && rb6.errorCode === 'provider_restricted' && !(rb6.error || '').includes('brevo-super-secret-test-key'));

  // Missing sender: explicit not_configured, and no HTTP call is made.
  clearMailEnv();
  process.env.BREVO_API_KEY = 'brevo-test-key';
  let missingSenderCalls = 0;
  const countingFetch = (async () => { missingSenderCalls++; return new Response('{}', { status: 200 }); }) as typeof fetch;
  const rb7 = await sendEmailWithFallback(
    { destination: 'a@b.com', subject: 'x', text: 'y', isProd: true, logTag: 'test' },
    { fetchFn: countingFetch, retryDelayMs: 1 }
  );
  check('Brevo without sender is explicit not_configured and makes no call', !rb7.ok && rb7.deliveryMode === 'brevo' && rb7.errorCode === 'not_configured' && missingSenderCalls === 0);

  clearMailEnv();

  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
}

// ── 2. Real server restart persistence ──────────────────────────────────
const PORT = 3217;
const BASE = `http://127.0.0.1:${PORT}`;
let server: ChildProcess | null = null;

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'BREVO_API_KEY', 'BREVO_FROM', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'DB_ENCRYPTION_KEY']) delete env[k];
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

    await api('PATCH', '/api/admin/economy-settings', ownerToken, { freeRewardsEnabled: true });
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

    // Deleted table games answer 410; a real coin bet survives restart.
    const created = await api('POST', '/api/games/tables', a.token, { game: 'domino' });
    check('deleted domino table endpoint 410', created.status === 410
      && created.json.code === 'GAME_DELETED');
    const grant = await api('POST', `/api/admin/users/${a.user.id}/grant`, ownerToken, {
      deltaGold: 100_000,
    });
    check('owner grants test gold', grant.status === 200, JSON.stringify(grant.json).slice(0, 200));
    // Synchronize with the server betting window before betting (batch 27:
    // test-harness race). Mirror two-games waitBetting: poll the wheel view
    // until phase==='betting' with >4000ms left before betting closes.
    for (let i = 0; i < 60; i++) {
      const v = (await api('GET', '/api/coin-games/wheel', a.token)).json.view;
      if (v?.timing?.phase === 'betting' && v.timing.bettingClosesAt - v.serverNow > 4000) break;
      if (i === 59) throw new Error('no betting window for wheel');
      await new Promise((r) => setTimeout(r, 500));
    }
    const bet = await api('POST', '/api/coin-games/wheel/bet', a.token, {
      symbolId: 'fish', amount: 100,
    });
    check('wheel bet placed', bet.status === 200 && bet.json.ok === true,
      JSON.stringify(bet.json).slice(0, 200));
    await new Promise((r) => setTimeout(r, 600)); // let coalesced persist flush
    await stopServer();
    await startServer();

    const invites = await api('GET', '/api/games/invites', b.token);
    check('deleted invites endpoint 410 after restart', invites.status === 410);
    const wheel = await api('GET', '/api/coin-games/wheel', a.token);
    check('coin game view survives restart', wheel.status === 200 && wheel.json.ok === true);
    const ranking = await api('GET', '/api/games/ranking/weekly', a.token);
    check('deleted weekly ranking 410', ranking.status === 410);
    await new Promise((r) => setTimeout(r, 600));
    await stopServer();
    await startServer();

    const rules = await api('GET', `/api/activity-rewards/rules?roomId=${rid}`, a.token);
    check('activity grant survives restart', (rules.json.myGrants || []).some((g: any) => g.amountGold === 777),
      JSON.stringify(rules.json.myGrants));
    const m3 = await api('POST', `/api/rooms/${rid}/message`, a.token, { text: 'رسالة 3' });
    check('no double grant after restart', !(m3.json.activityGrants || []).some((g: any) => g.rule === 'messages'));

    // Backup create + drill + rollback round-trip (owner only).
    const bk = await api('POST', '/api/ops/backups/create', ownerToken, { reason: 'slice4-test' });
    check('backup created', Boolean(bk.json.backup?.id), JSON.stringify(bk.json).slice(0, 200));
    const drill = await api('POST', '/api/ops/backups/restore-drill', ownerToken, { backupId: bk.json.backup.id });
    check('restore drill passes (legacy games informational only)',
      drill.json.drill?.passed === true,
      JSON.stringify(drill.json.drill));
    const denied = await api('POST', '/api/ops/backups/create', a.token, {});
    check('backup denied for non-owner', denied.status === 403);
    const rollback = await api('POST', '/api/ops/backups/rollback', ownerToken, {
      backupId: bk.json.backup.id, ownerConfirmed: true,
    });
    check('rollback restores backup', rollback.json.ok === true, JSON.stringify(rollback.json).slice(0, 200));
    const rank3 = await api('GET', '/api/coin-games/fruit', a.token);
    check('coin games intact after rollback', rank3.status === 200 && rank3.json.ok === true);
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
