// Slice 13 verification: generated PNG icons/store graphics on disk,
// owner-managed custom blocked words, family join in-app notifications.
// Run: bun x tsx scripts/slice13-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3227;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice13.test';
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
const hasArabic = (s: unknown) => typeof s === 'string' && /[\u0600-\u06FF]/.test(s);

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


async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice13-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    // ── Generated icons / store graphics (binary, local-only) ──────────
    const pngSize = (rel: string) => {
      const buf = fs.readFileSync(path.join(root, rel));
      return buf.readUInt32BE(16) + 'x' + buf.readUInt32BE(20);
    };
    const expected: Array<[string, string]> = [
      ['public/pwa-192x192.png', '192x192'],
      ['public/pwa-512x512.png', '512x512'],
      ['public/pwa-maskable-512x512.png', '512x512'],
      ['public/apple-touch-icon.png', '180x180'],
      ['mobile/assets/app-icon.png', '512x512'],
      ['store-listing/graphics/icon-512.png', '512x512'],
      ['store-listing/graphics/feature-graphic-1024x500.png', '1024x500'],
      ['store-listing/graphics/promo-01-voice-rooms.png', '1080x1920'],
      ['store-listing/graphics/promo-02-games.png', '1080x1920'],
      ['store-listing/graphics/promo-03-gifts-families.png', '1080x1920'],
    ];
    for (const [rel, dim] of expected) {
      check(`icon/graphic ${rel} is ${dim}`, fs.existsSync(path.join(root, rel)) && pngSize(rel) === dim);
    }
    check('favicon.ico generated', fs.existsSync(path.join(root, 'public/favicon.ico'))
      && fs.statSync(path.join(root, 'public/favicon.ico')).size > 500);

    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = ownerLogin.json.token as string;
    check('owner login', Boolean(ownerToken));
    const users: Array<{ id: string; token: string }> = [];
    for (let i = 0; i < 4; i++) {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `شريحة13 ${i + 1}`, email: `s13u${i}@slice13.test`, password: 's13-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      users.push({ id: String(reg.json.user.id), token: reg.json.token });
    }
    const [famOwner, applicant, rejected, stranger] = users;

    // ── Owner-managed custom blocked words ──────────────────────────────
    const nonOwnerAdd = await api('POST', '/api/admin/moderation/words', stranger.token, { word: 'بطيخ' });
    check('non-owner cannot add blocked word 403', nonOwnerAdd.status === 403);
    const badWord = await api('POST', '/api/admin/moderation/words', ownerToken, { word: 'كلمتان هنا' });
    check('multi-token word rejected 400', badWord.status === 400 && badWord.json.code === 'BAD_CUSTOM_WORD' && hasArabic(badWord.json.error));
    const added = await api('POST', '/api/admin/moderation/words', ownerToken, { word: 'بطيخ' });
    check('owner adds custom word', added.json.ok === true
      && (added.json.settings.customBlockedWords || []).includes('بطيخ'));
    const dup = await api('POST', '/api/admin/moderation/words', ownerToken, { word: 'بطيخ' });
    check('duplicate custom word idempotent', dup.json.duplicate === true
      && dup.json.settings.customBlockedWords.filter((w: string) => w === 'بطيخ').length === 1);
    // Live filtering: DM containing the custom word is starred, rest intact
    const dm = await api('POST', '/api/messages', applicant.token,
      { recipientId: famOwner.id, text: 'أحب بطيخ الصيف وبطيخية' });
    check('custom word starred in live DM, substring word untouched',
      dm.status === 200 && String(dm.json.message?.text || '').includes('***')
      && !String(dm.json.message?.text || '').includes(' بطيخ ')
      && String(dm.json.message?.text || '').includes('بطيخية'),
      JSON.stringify(dm.json).slice(0, 200));
    // Toggling the filter off/on preserves the custom list
    await api('POST', '/api/admin/moderation/settings', ownerToken, { wordFilterEnabled: false });
    const dmOff = await api('POST', '/api/messages', applicant.token,
      { recipientId: famOwner.id, text: 'بطيخ' });
    check('filter off lets custom word through', String(dmOff.json.message?.text || '') === 'بطيخ');
    const backOn = await api('POST', '/api/admin/moderation/settings', ownerToken, { wordFilterEnabled: true });
    check('toggle preserves custom words', (backOn.json.settings.customBlockedWords || []).includes('بطيخ'));
    const removed = await api('DELETE', '/api/admin/moderation/words', ownerToken, { word: 'بطيخ' });
    check('owner removes custom word', removed.json.ok === true
      && !(removed.json.settings.customBlockedWords || []).includes('بطيخ'));
    const removeAgain = await api('DELETE', '/api/admin/moderation/words', ownerToken, { word: 'بطيخ' });
    check('removing missing word 404', removeAgain.status === 404);
    const modQueue = await api('GET', '/api/admin/moderation', ownerToken);
    check('moderator log records word add/remove',
      (modQueue.json.moderatorLog || []).some((e: any) => e.action === 'word-filter-add')
      && (modQueue.json.moderatorLog || []).some((e: any) => e.action === 'word-filter-remove'));
    const modQueueStranger = await api('GET', '/api/admin/moderation', stranger.token);
    check('moderation queue owner-only 403', modQueueStranger.status === 403);

    // ── Family join notifications ───────────────────────────────────────
    const created = await api('POST', '/api/families', famOwner.token,
      { name: 'عائلة الشريحة 13', description: 'اختبار', requiresApproval: true });
    const famId = created.json.family?.id as string;
    check('approval family created', created.status === 200 && Boolean(famId));
    await api('POST', `/api/families/${famId}/join`, applicant.token, {});
    await api('POST', `/api/families/${famId}/join`, applicant.token, {}); // duplicate: no 2nd notif
    await api('POST', `/api/families/${famId}/join`, rejected.token, {});
    const notifsOf = async (u: { token: string }) => {
      const r = await api('GET', '/api/notifications', u.token);
      return (r.json.notifications || []) as Array<Record<string, any>>;
    };
    const ownerNotifs = await notifsOf(famOwner);
    check('family manager notified once per new request (2, no duplicate)',
      ownerNotifs.filter((n) => n.kind === 'family_join_request').length === 2,
      JSON.stringify(ownerNotifs.map((n) => n.kind)));
    check('stranger gets no family notifications',
      (await notifsOf(stranger)).filter((n) => String(n.kind).startsWith('family_')).length === 0);
    await api('POST', `/api/families/${famId}/requests/${applicant.id}/approve`, famOwner.token, {});
    const applicantNotifs = await notifsOf(applicant);
    check('applicant notified of approval in Arabic',
      applicantNotifs.some((n) => n.kind === 'family_join_approved' && hasArabic(n.title)));
    await api('POST', `/api/families/${famId}/requests/${rejected.id}/reject`, famOwner.token, {});
    const rejectedNotifs = await notifsOf(rejected);
    check('applicant notified of rejection',
      rejectedNotifs.some((n) => n.kind === 'family_join_rejected'));
    // Re-approve (idempotent, no request) sends no extra notification
    await api('POST', `/api/families/${famId}/requests/${applicant.id}/approve`, famOwner.token, {});
    check('idempotent re-approve sends no extra notification',
      (await notifsOf(applicant)).filter((n) => n.kind === 'family_join_approved').length === 1);

    const health = await api('GET', '/api/health');
    check('health ok', health.status === 200 && health.json.ok === true);
    check('no server errors in log', !/\[api-error\]|Unhandled|TypeError/.test(serverLog),
      serverLog.slice(-400));
  } finally {
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData && fs.existsSync(stash)) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('data/ restored byte-identical', hashAfter === hashBefore);
    }
  }
  console.log(`\nslice13: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
