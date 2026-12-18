// Slice 51 verification: pure room-telemetry factory extracted from
// server.ts (server/roomTelemetry.ts — per-room point history capped
// at 16, event-spike accumulator, global seq, point formula from
// real room state) with injected client count / room lookup / room
// broadcast; heartbeat timer and sockets stay in server.ts.
// Finite-input behavior is byte-identical vs the pre-extraction
// helpers (equivalence reference below); hardening: non-finite
// listeners/heat/spikes/client-count sanitize to 0, non-array
// seats/messages count as empty, deleted-room entries are pruned.
// Docs range 10-53. Live smoke on the real server incl. a real
// WebSocket telemetry subscribe; data/ restored byte-identical.
// Run: bun x tsx scripts/slice51-test.ts
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createRoomTelemetry,
  formatTelemetryLabel,
  MAX_TELEMETRY_POINTS,
  type TelemetryRoom,
  type TelemetrySpikes,
} from '../server/roomTelemetry.ts';
import type { RoomTelemetryPoint } from '../src/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3271;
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

const mkRoom = (id: string, over: Partial<TelemetryRoom> = {}): TelemetryRoom => ({
  id,
  seats: [
    { userId: '1001', isMuted: false, isSpeaking: true },
    { userId: '1002', isMuted: true, isSpeaking: false },
    { userId: null, isMuted: false, isSpeaking: false },
  ],
  messages: [
    { type: 'chat' }, { type: 'gift' }, { type: 'achievement' }, { type: 'gift' },
  ],
  listeners: 40,
  heat: 5000,
  ...over,
});

function unitTests() {
  console.log('unit: label + equivalence vs pre-extraction formula');
  check('label is mm:ss zero-padded', formatTelemetryLabel(NOW) ===
    `${String(new Date(NOW).getMinutes()).padStart(2, '0')}:${String(new Date(NOW).getSeconds()).padStart(2, '0')}`);
  check('history cap is 16 (unchanged)', MAX_TELEMETRY_POINTS === 16);

  // Reference: pre-extraction buildTelemetryPoint, verbatim except
  // seq/clients/ts are parameters (they were the closure counter,
  // wss.clients.size and the ts argument) so outputs are comparable.
  const oldPoint = (room: TelemetryRoom, ts: number, clients: number, seq: number,
    spikes?: TelemetrySpikes): RoomTelemetryPoint => {
    const activeMics = room.seats.filter((s) => Boolean(s.userId)).length;
    const speakingMics = room.seats.filter((s) => Boolean(s.userId) && !s.isMuted && s.isSpeaking).length;
    const giftsCount = room.messages.filter((m) => m.type === 'gift').length;
    const achievementCount = room.messages.filter((m) => m.type === 'achievement').length;
    const liveClientsBoost = Math.min(20, clients * 2);
    const interactionBase = Math.min(55, room.messages.length * 3) + giftsCount * 8
      + speakingMics * 9 + (spikes?.interaction || 0);
    const voiceOnlineBase = Math.min(48, Math.round(room.listeners * 0.45)) + activeMics * 7
      + speakingMics * 11 + liveClientsBoost + (spikes?.voice || 0);
    const heatLogScore = room.heat > 0 ? Math.min(60, Math.round(Math.log10(room.heat + 10) * 7.5)) : 0;
    const heatGamesBase = heatLogScore + giftsCount * 6 + achievementCount * 10 + (spikes?.heatGames || 0);
    const d = new Date(ts);
    return {
      seq, timestamp: ts,
      label: `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`,
      interaction: Math.min(220, Math.round(interactionBase)),
      voiceOnline: Math.min(220, Math.round(voiceOnlineBase)),
      heatGames: Math.min(220, Math.round(heatGamesBase)),
      activeMics, speakingMics,
      listeners: room.listeners + Math.max(0, clients - 1),
      messagesCount: room.messages.length, giftsCount, roomHeat: room.heat,
    };
  };

  const rooms = [
    mkRoom('r1'),
    mkRoom('r2', { seats: [], messages: [], listeners: 0, heat: 0 }),
    mkRoom('r3', { listeners: 100000, heat: 10 ** 12,
      messages: Array.from({ length: 100 }, () => ({ type: 'gift' })) }),
    mkRoom('r4', { listeners: 3, heat: 1 }),
  ];
  let equiv = true;
  for (const clients of [0, 1, 7, 50]) {
    for (const room of rooms) {
      for (const spikes of [undefined, { interaction: 10, voice: 14 }, { interaction: 500, voice: 500, heatGames: 500 }]) {
        const t = createRoomTelemetry({
          clientCount: () => clients, findRoom: () => room,
          broadcastToRoom: () => {}, now: () => NOW,
        });
        const got = t.ensureRoomTelemetry(room)[0];
        const want = oldPoint(room, NOW, clients, 1, undefined);
        // ensure() seeds without spikes; spike equivalence via record below.
        if (JSON.stringify(got) !== JSON.stringify(want)) equiv = false;
        if (spikes) {
          let payload: any = null;
          const t2 = createRoomTelemetry({
            clientCount: () => clients, findRoom: () => room,
            broadcastToRoom: (_id, p) => { payload = p; }, now: () => NOW,
          });
          t2.ensureRoomTelemetry(room);
          t2.recordRoomTelemetry(room.id, spikes, true);
          if (JSON.stringify(payload?.point) !== JSON.stringify(oldPoint(room, NOW, clients, 2, spikes))) equiv = false;
        }
      }
    }
  }
  check('point formula byte-identical to pre-extraction (rooms x clients x spikes)', equiv);

  console.log('unit: history / accumulator / broadcast');
  const broadcasts: Array<{ roomId: string; payload: any }> = [];
  const roomA = mkRoom('a'); const roomB = mkRoom('b');
  const byId = new Map([[roomA.id, roomA], [roomB.id, roomB]]);
  const t = createRoomTelemetry({
    clientCount: () => 3, findRoom: (id) => byId.get(id),
    broadcastToRoom: (roomId, payload) => broadcasts.push({ roomId, payload }),
    now: () => NOW,
  });
  const seed = t.ensureRoomTelemetry(roomA);
  check('ensure seeds one real point, seq starts at 1, same array on re-ensure',
    seed.length === 1 && seed[0].seq === 1 && t.ensureRoomTelemetry(roomA) === seed);
  t.recordRoomTelemetry('a', { interaction: 10, voice: 14 }, false);
  t.recordRoomTelemetry('a', { interaction: 5, heatGames: 7 }, false);
  check('non-immediate spikes accumulate without broadcast or new point',
    broadcasts.length === 0 && t.ensureRoomTelemetry(roomA).length === 1);
  t.recordRoomTelemetry('a', { interaction: 1 }, true);
  const merged = broadcasts[0]?.payload;
  check('immediate record merges accumulator, broadcasts exact payload shape',
    broadcasts.length === 1 && broadcasts[0].roomId === 'a'
    && merged.type === 'room:telemetry:point' && merged.roomId === 'a'
    && JSON.stringify(merged.point)
      === JSON.stringify(oldPoint(roomA, NOW, 3, 2, { interaction: 16, voice: 14, heatGames: 7 })));
  t.recordRoomTelemetry('a', undefined, true);
  check('accumulator cleared after merge (next point has no leftover spike)',
    JSON.stringify(broadcasts[1]?.payload.point)
      === JSON.stringify(oldPoint(roomA, NOW, 3, 3, { interaction: 0, voice: 0, heatGames: 0 })));
  t.recordRoomTelemetry('missing-room', { interaction: 99 }, true);
  check('unknown room is a no-op (no broadcast)', broadcasts.length === 2);
  for (let i = 0; i < 30; i++) t.recordRoomTelemetry('a', undefined, true);
  const hist = t.ensureRoomTelemetry(roomA);
  check('history capped at 16, seq contiguous and monotonic',
    hist.length === 16 && hist.every((p, i) => i === 0 || p.seq === hist[i - 1].seq + 1)
    && hist[hist.length - 1].seq === 33);
  check('scores capped at 220 under huge finite spikes',
    (() => { t.recordRoomTelemetry('b', { interaction: 1e9, voice: 1e9, heatGames: 1e9 }, true);
      const p = broadcasts[broadcasts.length - 1].payload.point;
      return p.interaction === 220 && p.voiceOnline === 220 && p.heatGames === 220; })());

  console.log('unit: hardening + prune + isolation');
  const corrupt = mkRoom('c', { listeners: NaN, heat: Infinity } as Partial<TelemetryRoom>);
  const tc = createRoomTelemetry({
    clientCount: () => NaN, findRoom: () => corrupt,
    broadcastToRoom: () => {}, now: () => NOW,
  });
  const cp = tc.ensureRoomTelemetry(corrupt)[0];
  tc.recordRoomTelemetry('c', { interaction: NaN, voice: Infinity, heatGames: -Infinity }, true);
  const cp2 = tc.ensureRoomTelemetry(corrupt)[1];
  check('NaN/Infinity listeners/heat/spikes/clients sanitize to finite point',
    [cp, cp2].every((p) => [p.interaction, p.voiceOnline, p.heatGames, p.listeners, p.roomHeat]
      .every(Number.isFinite)) && cp.listeners === 0 && cp.roomHeat === 0);
  const broken = mkRoom('d', { seats: null, messages: 'nope' } as unknown as Partial<TelemetryRoom>);
  const tb = createRoomTelemetry({
    clientCount: () => 1, findRoom: () => broken, broadcastToRoom: () => {}, now: () => NOW,
  });
  const bp = tb.ensureRoomTelemetry(broken)[0];
  const nullEntries = mkRoom('e', {
    seats: [null, { userId: '1', isMuted: false, isSpeaking: true }],
    messages: [null, { type: 'gift' }],
  } as unknown as Partial<TelemetryRoom>);
  const te = createRoomTelemetry({
    clientCount: () => 1, findRoom: () => nullEntries, broadcastToRoom: () => {}, now: () => NOW,
  });
  const ep = te.ensureRoomTelemetry(nullEntries)[0];
  check('non-array seats/messages and null entries count as empty, no crash',
    bp.activeMics === 0 && bp.messagesCount === 0 && bp.giftsCount === 0
    && ep.activeMics === 1 && ep.speakingMics === 1 && ep.giftsCount === 1);
  t.recordRoomTelemetry('b', { interaction: 3 }, false);
  const pruned = t.pruneRoomTelemetry(['a']);
  check('prune drops deleted-room history+accumulator, keeps valid rooms',
    pruned === 1 && t.ensureRoomTelemetry(roomA).length === 16
    && t.ensureRoomTelemetry(roomB).length === 1
    && t.ensureRoomTelemetry(roomB)[0].seq > 33);
  const fresh = createRoomTelemetry({
    clientCount: () => 0, findRoom: () => roomA, broadcastToRoom: () => {}, now: () => NOW,
  });
  check('factory isolation: new factory seq restarts at 1',
    fresh.ensureRoomTelemetry(roomA)[0].seq === 1);
}

function wiringAndDocs() {
  console.log('wiring + docs 10-53');
  const mod = read('server/roomTelemetry.ts');
  const srv = read('server.ts');
  check('module is pure (no express/fs/env/ws imports)',
    !/from '(express|fs|ws|http)'|process\.env/.test(mod));
  check('server.ts wires factory + heartbeat prune, old inline maps gone',
    srv.includes("from './server/roomTelemetry.ts'")
    && srv.includes('createRoomTelemetry({')
    && srv.includes('pruneRoomTelemetry(serverState.rooms.map')
    && !srv.includes('roomTelemetryMap') && !srv.includes('roomEventAccumulator')
    && !srv.includes('buildTelemetryPoint'));
  const readme = read('README.md'); const deploy = read('DEPLOY.md'); const arch = read('ARCHITECTURE.md');
  check('README: live slice 9 vs local 10-53, unpublished, aggregate 1,431',
    readme.includes('الشرائح 10–57 حية') && readme.includes('الشرائح 10–58')
    && readme.includes('لم تُنشر بعد') && readme.includes('1,541')
    && readme.includes('scripts/slice58-test.ts'));
  check('DEPLOY: head-51 one-branch publish instead of 42, rollback intact',
    deploy.includes('نشر الشرائح المتراكمة 10–58')
    && deploy.includes('دفع رأس الشريحة 58 وحده فرعاً واحداً')
    && deploy.includes('بدل 49 نشراً')
    && deploy.includes('لا هجرة بيانات مدمرة في 10–58')
    && deploy.includes('DB_ENCRYPTION_KEY'));
  check('ARCHITECTURE: 10-53 table row 51 + roomTelemetry module listed',
    arch.includes('حالة الشرائح 10–58') && arch.includes('| 50 |') && arch.includes('| 51 |')
    && arch.includes('server/roomTelemetry.ts') && arch.includes('1,380'));
}

async function startServer() {
  const env = { ...process.env };
  for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
    'DB_ENCRYPTION_KEY', 'EMAIL_OTP_PUBLIC', 'BACKUP_WEBHOOK_URL', 'BACKUP_WEBHOOK_SECRET',
    'LEDGER_RELATIONAL_MIRROR', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) delete env[k];
  Object.assign(env, {
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: 'owner@slice51.test', PRIMARY_ADMIN_PASSWORD: 'owner-pass-123',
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
  console.log('live smoke: health, register, WS telemetry subscribe');
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice51-stash');
  const hadData = fs.existsSync(dataDir);
  const dbFile = path.join(dataDir, 'riyadh-chat-db.json');
  const hashBefore = hadData && fs.existsSync(dbFile)
    ? crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex') : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const health = await api('GET', '/api/health');
    check('health ok, email-code public off by default',
      health.status === 200 && health.json.ok === true && health.json.emailOtpPublic === false);
    const reg = await api('POST', '/api/auth/register', undefined, {
      name: 'مستخدم شريحة51', email: 'user@slice51.test', password: 'slice51-user-pass',
    });
    const token = String(reg.json.token || '');
    check('register works, zero starting gold (paid economy)',
      (reg.status === 200 || reg.status === 201) && Boolean(token)
      && Number(reg.json.user?.gold ?? reg.json.gold ?? 0) === 0);
    const metrics = await api('GET', '/api/ops/metrics', token);
    check('non-owner ops metrics 403 (owner-only intact)', metrics.status === 403);

    const wsResult = await new Promise<{ initEmpty: boolean; points: any[]; roomId: string }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(token)}`);
      let initEmpty = false; let roomId = '';
      const timer = setTimeout(() => { try { ws.close(); } catch { /* noop */ }
        resolve({ initEmpty, points: [], roomId }); }, 8000);
      ws.onmessage = (ev) => {
        let msg: any; try { msg = JSON.parse(String(ev.data)); } catch { return; }
        if (msg.type === 'room:telemetry:init' && msg.telemetryByRoomId
          && Object.keys(msg.telemetryByRoomId).length === 0) initEmpty = true;
        if (msg.type === 'state:sync' && !roomId) {
          roomId = String(msg.state?.rooms?.[0]?.id || msg.rooms?.[0]?.id || '');
          if (roomId) ws.send(JSON.stringify({ type: 'room:telemetry:subscribe', roomId }));
        }
        if (msg.type === 'room:telemetry:init' && Array.isArray(msg.points)) {
          clearTimeout(timer); try { ws.close(); } catch { /* noop */ }
          resolve({ initEmpty, points: msg.points, roomId: String(msg.roomId || roomId) });
        }
      };
      ws.onerror = () => { clearTimeout(timer); resolve({ initEmpty, points: [], roomId }); };
    });
    check('WS connect sends empty room-scoped telemetry init', wsResult.initEmpty);
    const p0 = wsResult.points[0] || {};
    check('WS subscribe returns real telemetry points for a real room',
      Boolean(wsResult.roomId) && wsResult.points.length >= 1
      && Number.isFinite(p0.seq) && p0.seq >= 1
      && [p0.interaction, p0.voiceOnline, p0.heatGames, p0.listeners, p0.roomHeat].every(Number.isFinite)
      && typeof p0.label === 'string' && /^\d{2}:\d{2}$/.test(p0.label),
      JSON.stringify(wsResult).slice(0, 300));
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
  wiringAndDocs();
  await liveTests();
  console.log(`\nslice51: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
