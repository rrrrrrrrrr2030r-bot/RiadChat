// Slice 33 verification: broadcast-scoped shared sanitize/section cache.
// Pure: fragment assembly is byte-identical to JSON.stringify, identity
// cache reuses only same-reference sections, CPU before/after on a
// 40-viewer simulation. Live: strict privacy across one broadcast pass
// (locked-room chat, family chat, DMs, private PII, owner-only data)
// for delta + legacy + owner sockets, and delta reconstruction.
// Run: bun x tsx scripts/slice33-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import { applyStateDelta } from '../src/utils/stateDelta.ts';
import {
  createBroadcastSectionCache,
  diffFromSectionHashes,
  diffStateSections,
  serializeStateSections,
} from '../server/stateDelta.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3233;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice33.test';
const OWNER_PASS = 'owner-pass-123';
let passed = 0;
let failed = 0;
let server: ChildProcess | null = null;
let serverLog = '';
const metrics: Record<string, unknown> = {};

function check(name: string, cond: boolean, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Pure units ────────────────────────────────────────────────────────
function pureUnits() {
  const sharedRoom = { id: 'room-1', title: 'غرفة "سرية" \\ \n', heat: 5, seats: [{ seatNumber: 1 }] };
  const state: Record<string, unknown> = {
    rooms: [sharedRoom, { id: 'room-2', heat: 1 }],
    users: [{ id: '1001', gold: 10 }],
    settings: { maintenance: false, nested: { a: [1, null, true] } },
    empty: [],
    dupes: [{ id: 'x' }, { id: 'x' }],
    noIds: [{ v: 1 }, { v: 2 }],
    scalar: 'أهلاً',
    num: 42.5,
    nothing: null,
    omitted: undefined,
  };
  const cache = createBroadcastSectionCache();
  const ser = serializeStateSections(state, cache, true);
  check('assembly byte-identical to JSON.stringify (undefined omitted, escapes, split+whole)',
    ser.json === JSON.stringify(state));
  check('hashes match slice-32 diff hashes exactly',
    JSON.stringify(ser.hashes) === JSON.stringify(diffStateSections({}, state).hashes));
  const ser2 = serializeStateSections(state, cache, true);
  check('second viewer reuses shared fragments (identity cache)',
    ser2.json === ser.json && cache.reused > 0, `computed=${cache.computed} reused=${cache.reused}`);

  // A different object with private fields must never reuse a fragment.
  const priv = { id: 'room-1', title: 'خاص', secret: 'لا يظهر' };
  const serPriv = serializeStateSections({ rooms: [priv] }, cache, true);
  check('different reference never reuses another viewer fragment',
    serPriv.json.includes('لا يظهر') && !serPriv.json.includes('سرية'));

  // Mutation between passes: fresh cache re-reads in-place changes.
  sharedRoom.heat = 99;
  const ser3 = serializeStateSections(state, createBroadcastSectionCache(), true);
  check('fresh pass cache re-reads in-place mutation',
    ser3.json.includes('"heat":99') && ser3.hashes['["rooms","room-1"]'] !== ser.hashes['["rooms","room-1"]']);
  sharedRoom.heat = 5;

  const diff = diffFromSectionHashes(ser.hashes, ser.sections, ser.hashes);
  check('diffFromSectionHashes: identical baseline => no changes',
    Object.keys(diff.changed).length === 0 && diff.removed.length === 0);

  // CPU before/after: 40 viewers, shared variants vs fresh copies.
  const users = Array.from({ length: 60 }, (_, i) => ({
    id: String(1000 + i), name: 'مستخدم ' + i, gold: i * 1000, level: 5,
    avatar: 'https://x/' + i, bio: 'نبذة '.repeat(10),
  }));
  const rooms = Array.from({ length: 65 }, (_, i) => ({
    id: 'room-' + i, title: 'غرفة ' + i, heat: i,
    seats: Array.from({ length: 20 }, (_, s) =>
      s < 3 ? { seatNumber: s, userId: String(1000 + s), isMuted: false } : { seatNumber: s }),
    messages: Array.from({ length: 20 }, (_, m) => ({
      id: 'm' + i + '-' + m, text: 'رسالة '.repeat(8), senderId: '1001',
    })),
  }));
  const catalog = Array.from({ length: 100 }, (_, i) => ({ id: 'gift-' + i, name: 'هدية ' + i, price: i * 100 }));
  const oldState = (v: number): Record<string, unknown> => ({
    users: users.map((u) => ({ ...u })), rooms: rooms.map((r) => ({ ...r })),
    giftCatalog: catalog, settings: { maintenance: false },
    directMessages: [{ id: 'dm' + v, text: 'خاص ' + v }], streakDay: v % 7,
  });
  const pubUsers = users.map((u) => ({ ...u }));
  const pubRooms = rooms.map((r) => ({ ...r }));
  const newState = (v: number): Record<string, unknown> => {
    const us = [...pubUsers];
    us[v % 60] = { ...users[v % 60], email: 'me' + v + '@x' } as typeof us[number];
    return {
      users: us, rooms: pubRooms, giftCatalog: catalog,
      settings: { maintenance: false },
      directMessages: [{ id: 'dm' + v, text: 'خاص ' + v }], streakDay: v % 7,
    };
  };
  let t0 = performance.now();
  for (let v = 0; v < 40; v++) {
    const s = oldState(v);
    JSON.stringify(s);
    diffStateSections({}, s);
  }
  const oldMs = performance.now() - t0;
  const passCache = createBroadcastSectionCache();
  t0 = performance.now();
  for (let v = 0; v < 40; v++) serializeStateSections(newState(v), passCache, true);
  const newMs = performance.now() - t0;
  metrics.cpu40Viewers = { oldMs: Math.round(oldMs), newMs: Math.round(newMs), computed: passCache.computed, reused: passCache.reused };
  check('CPU: shared-cache pass faster than per-viewer stringify+hash (40 viewers)',
    newMs < oldMs * 0.75, `old=${Math.round(oldMs)}ms new=${Math.round(newMs)}ms`);
}

// ── Live server ───────────────────────────────────────────────────────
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

interface Client {
  name: string; id: string; token: string; delta: boolean;
  ws: WebSocket | null;
  baseState: Record<string, any> | null;
  sectionHashes: Record<string, string>;
  version: number; hash: string; gaps: number;
  rawFrames: string[];
}

function connectWs(c: Client): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = `ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(c.token)}${c.delta ? '&delta=1' : ''}`;
    const ws = new WebSocket(url);
    c.ws = ws;
    const to = setTimeout(() => reject(new Error(`ws timeout ${c.name}`)), 15000);
    ws.on('open', () => {
      clearTimeout(to);
      if (c.delta) {
        ws.send(JSON.stringify({ type: 'auth', token: c.token }));
        ws.send(JSON.stringify({ type: 'state:request', delta: true }));
      }
      resolve();
    });
    ws.on('error', (e) => { clearTimeout(to); reject(e); });
    ws.on('message', (raw) => {
      const text = raw.toString();
      let msg: any;
      try { msg = JSON.parse(text); } catch { return; }
      if (msg.type !== 'state:sync' && msg.type !== 'state:delta' && msg.type !== 'state:unchanged') return;
      c.rawFrames.push(text);
      if (msg.type === 'state:sync') {
        c.baseState = msg.state;
        if (msg.sectionHashes) c.sectionHashes = msg.sectionHashes;
        if (typeof msg.version === 'number') c.version = msg.version;
        if (typeof msg.hash === 'string') c.hash = msg.hash;
      } else if (msg.type === 'state:delta') {
        if (c.baseState && msg.baseVersion === c.version) {
          c.baseState = applyStateDelta(c.baseState, msg.sections, msg.removed || []);
          const hashes = { ...c.sectionHashes, ...(msg.sectionHashes || {}) };
          for (const k of msg.removed || []) delete hashes[k];
          c.sectionHashes = hashes;
          c.version = msg.version;
          c.hash = msg.hash;
        } else c.gaps++;
      } else if (typeof msg.version === 'number') {
        c.version = msg.version;
        if (typeof msg.hash === 'string') c.hash = msg.hash;
      }
    });
  });
}

async function main() {
  pureUnits();
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice33-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  const clients: Client[] = [];
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = ownerLogin.json.token as string;
    check('owner login', Boolean(ownerToken));

    const mk = async (name: string, delta: boolean): Promise<Client> => {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name, email: `${name}@slice33.test`, password: 'slice33-pass-123',
      });
      if (!reg.json.token) throw new Error(`register ${name}: ${JSON.stringify(reg.json)}`);
      const c: Client = {
        name, id: String(reg.json.user.id), token: reg.json.token, delta,
        ws: null, baseState: null, sectionHashes: {}, version: 0, hash: '', gaps: 0, rawFrames: [],
      };
      clients.push(c);
      return c;
    };
    const owner: Client = {
      name: 'owner', id: '900', token: ownerToken, delta: true,
      ws: null, baseState: null, sectionHashes: {}, version: 0, hash: '', gaps: 0, rawFrames: [],
    };
    clients.push(owner);
    const a = await mk('alpha33', true);   // room + family owner
    const b = await mk('bravo33', true);   // locked-room insider + family member
    const cOut = await mk('charlie33', true); // outsider / stranger
    const dLegacy = await mk('delta33', false); // legacy outsider

    // Locked room with a secret message, then lock it; B enters by password.
    const roomRes = await api('POST', '/api/rooms/create', a.token, { title: 'غرفة خصوصية 33' });
    const roomId = roomRes.json.room.id as string;
    await api('POST', `/api/rooms/${roomId}/message`, a.token, { text: 'سر-الغرفة-المقفلة-33' });
    await api('PATCH', `/api/rooms/${roomId}/settings`, a.token, { password: 'room-pass-33' });
    const bJoin = await api('POST', `/api/rooms/${roomId}/join`, b.token, { password: 'room-pass-33' });
    check('insider joined locked room by password', bJoin.status === 200, `status=${bJoin.status}`);

    // Family: A owns, B joins (open), secret family chat.
    const famRes = await api('POST', '/api/families', a.token,
      { name: 'عائلة 33', description: 'اختبار', icon: '🦅', color: 'amber', requiresApproval: false });
    const famId = famRes.json.family.id as string;
    await api('POST', `/api/families/${famId}/join`, b.token, {});
    await api('POST', `/api/families/${famId}/messages`, a.token, { text: 'سر-دردشة-العائلة-33' });

    // DM A -> B only.
    await api('POST', '/api/messages', a.token, { recipientId: b.id, text: 'سر-رسالة-خاصة-33' });

    // Connect everyone (same broadcast passes share the cache), then
    // trigger broadcasts so every socket receives state through the
    // shared-cache path, not only its explicit initial frame.
    for (const cl of clients) await connectWs(cl);
    await sleep(1500);
    await api('POST', `/api/rooms/${roomId}/message`, a.token, { text: 'رسالة ثانية داخل المقفلة' });
    await api('POST', '/api/messages', b.token, { recipientId: a.id, text: 'رد خاص 33' });
    await sleep(3500);

    const stateOf = (cl: Client) => cl.baseState as Record<string, any>;
    const roomOf = (cl: Client) => (stateOf(cl).rooms as any[]).find((r) => r.id === roomId);
    const famOf = (cl: Client) => (stateOf(cl).families as any[]).find((f) => f.id === famId);
    const userOf = (cl: Client, id: string) => (stateOf(cl).users as any[]).find((u) => u.id === id);

    check('all clients hold state, no delta gaps',
      clients.every((cl) => cl.baseState && cl.gaps === 0),
      clients.map((cl) => `${cl.name}:${Boolean(cl.baseState)}/${cl.gaps}`).join(' '));
    check('locked-room chat: insider + owner see it, outsiders (delta+legacy) do not',
      JSON.stringify(roomOf(b).messages).includes('سر-الغرفة-المقفلة-33') &&
      JSON.stringify(roomOf(owner).messages).includes('سر-الغرفة-المقفلة-33') &&
      roomOf(cOut).messages.length === 0 && roomOf(dLegacy).messages.length === 0);
    check('family chat: member sees it, stranger shell has none',
      JSON.stringify(famOf(b).messages).includes('سر-دردشة-العائلة-33') &&
      famOf(cOut).messages.length === 0 && famOf(dLegacy).messages.length === 0);
    check('DMs: parties see them, stranger/legacy see none of A<->B',
      JSON.stringify(stateOf(b).directMessages).includes('سر-رسالة-خاصة-33') &&
      !JSON.stringify(stateOf(cOut).directMessages).includes('سر-رسالة-خاصة-33') &&
      !JSON.stringify(stateOf(dLegacy).directMessages).includes('سر-رسالة-خاصة-33'));
    check('private PII: own email visible to self, never to others',
      userOf(a, a.id).email === 'alpha33@slice33.test' &&
      userOf(cOut, a.id).email === undefined &&
      userOf(dLegacy, a.id).email === undefined &&
      userOf(b, a.id).email === undefined);
    check('owner-only sections: reports/ledger present for owner, empty/absent for others',
      Array.isArray(stateOf(owner).reports) &&
      (stateOf(cOut).reports as any[]).length === 0 &&
      stateOf(cOut).moderationSettings === undefined &&
      (stateOf(cOut).giftLog as any[]).length === 0);
    check('no secret strings in any raw frame received by outsiders',
      [cOut, dLegacy].every((cl) =>
        !cl.rawFrames.join('').includes('سر-الغرفة-المقفلة-33') &&
        !cl.rawFrames.join('').includes('سر-دردشة-العائلة-33') &&
        !cl.rawFrames.join('').includes('سر-رسالة-خاصة-33') &&
        !cl.rawFrames.join('').includes('alpha33@slice33.test')));

    // Delta reconstruction equals a forceFull snapshot for a delta client.
    const before = JSON.stringify(stateOf(cOut));
    cOut.ws!.send(JSON.stringify({ type: 'state:request', delta: true, forceFull: true }));
    await sleep(1200);
    check('delta reconstruction matches forceFull snapshot (outsider)',
      JSON.stringify(stateOf(cOut)) === before);

    check('no server errors in log', !/Error:|Unhandled|uncaught/i.test(serverLog),
      serverLog.slice(-400));
  } finally {
    for (const cl of clients) { try { cl.ws?.close(); } catch { /* gone */ } }
    await stopServer();
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const after = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('data/ restored byte-identical', after === hashBefore);
    }
  }
  console.log('metrics', JSON.stringify(metrics));
  console.log(`\nslice33: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
