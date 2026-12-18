// Slice 31 verification: expanded real-load test + wallet decisions module.
// Load: 60 real registered accounts, 5 rooms x 12 seated, 30 concurrent
// speakers (6/room, base64 Opus-sized chunks every 200 ms, 8 s), 240 room
// messages during voice load, 60 concurrent gifts + duplicate idempotency
// wave, 300 concurrent coin-game bets. Honest numbers printed as metrics.
// Wallet: pure decision units + live routes (recharge-config view, owner
// patch/record-recharge, recharge gate, diamond exchange).
// Run: bun x tsx scripts/slice31-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import {
  applyRechargeConfigPatch,
  diamondExchangeDecision,
  rechargeConfigView,
  recordRechargeDecision,
  walletRechargeDecision,
} from '../server/wallet.ts';
import { DEFAULT_RECHARGE_SETTINGS } from '../server/economy.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3231;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice31.test';
const OWNER_PASS = 'owner-pass-123';
const ROOMS = 5;
const PER_ROOM = 12;
const N = ROOMS * PER_ROOM;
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

// ── Wallet pure units ─────────────────────────────────────────────────────
function walletUnits() {
  const cfg = structuredClone(DEFAULT_RECHARGE_SETTINGS);
  cfg.packages.push({ id: 'off', gold: 5, usd: 1, active: false });
  const view = rechargeConfigView(cfg, [
    { id: '7', name: 'وكيل', country: 'SA', isVerifiedAgent: true },
    { id: '8', name: 'محظور', isVerifiedAgent: true, isBanned: true },
    { id: '9', name: 'عادي' },
  ]);
  check('wallet view: inactive package hidden, verified agent derived, banned excluded',
    !view.packages.some((p) => p.id === 'off') && view.agents.length === 1 && view.agents[0].id === '7');
  cfg.agents = [{ id: 'a1', name: 'منفذ', country: '', contact: 'x', note: '', active: true },
    { id: 'a2', name: 'موقوف', country: '', contact: '', note: '', active: false }];
  check('wallet view: owner agents win over derived, inactive hidden',
    rechargeConfigView(cfg, [{ id: '7', name: 'وكيل', isVerifiedAgent: true }]).agents.map((a) => a.id).join() === 'a1');

  check('record-recharge: empty rejected verbatim',
    recordRechargeDecision({}).ok === false &&
    (recordRechargeDecision({}) as { error: string }).error === 'حدد كمية ذهب أو ماس');
  const rec = recordRechargeDecision({ gold: 100.9, diamonds: -5, priceUsd: 2.5 });
  check('record-recharge: floored/clamped', rec.ok && rec.gold === 100 && rec.diamonds === 0 && rec.priceUsd === 2.5);

  const patched = applyRechargeConfigPatch(structuredClone(DEFAULT_RECHARGE_SETTINGS), {
    diamondExchangeRate: 20_000_000, // above cap: ignored
    packages: [{ id: 'x', gold: 1000, usd: 1 }, { id: 'y', gold: 0, usd: 1 }],
    agents: [{ name: '  منفذ  ' }, { name: '   ' }],
    rechargeUrl: 'http://insecure.example',
  });
  check('config patch: rate cap, zero-gold package and blank agent dropped, http url refused',
    patched.diamondExchangeRate === 15_000 && patched.packages.length === 1 &&
    patched.agents.length === 1 && patched.agents[0].name === 'منفذ' && patched.rechargeUrl === '');
  const patched2 = applyRechargeConfigPatch(patched, { diamondExchangeRate: 9000, rechargeUrl: 'https://pay.example/x' });
  check('config patch: valid rate + https url applied', patched2.diamondExchangeRate === 9000 && patched2.rechargeUrl === 'https://pay.example/x');

  const gate = walletRechargeDecision(false, 1000);
  check('wallet recharge: non-owner 402 PLAY_BILLING_REQUIRED',
    !gate.ok && gate.status === 402 && (gate.body as { code?: string }).code === 'PLAY_BILLING_REQUIRED');
  check('wallet recharge: owner zero rejected, positive floored',
    !walletRechargeDecision(true, 0).ok &&
    (walletRechargeDecision(true, 10.9) as { gold: number }).gold === 10);

  check('exchange: insufficient rejected verbatim',
    diamondExchangeDecision(5, 4, 15_000, false).ok === false);
  const ex = diamondExchangeDecision(10, 10, 15_000, false);
  check('exchange: base rate math', ex.ok && ex.rate === 15_000 && ex.gainedGold === 150_000);
  const exVip = diamondExchangeDecision(10, 10, 15_000, true);
  check('exchange: SVIP +5% floored', exVip.ok && exVip.rate === 15_750 && exVip.gainedGold === 157_500);
}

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
  idx: number; room: number; id: string; token: string; ws: WebSocket | null;
  audio: Map<string, Set<number>>; audioDup: number; latencies: number[];
  stateFrames: number; stateBytes: number; roomMessages: number; giftAnimations: number;
}

function connectWs(c: Client): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(c.token)}`, {
      headers: { 'X-Forwarded-For': `10.31.${Math.floor(c.idx / 250)}.${(c.idx % 250) + 1}` },
    });
    c.ws = ws;
    const to = setTimeout(() => reject(new Error(`ws connect timeout ${c.idx}`)), 15000);
    ws.on('open', () => { clearTimeout(to); resolve(); });
    ws.on('error', (e) => { clearTimeout(to); reject(e); });
    ws.on('message', (raw) => {
      const text = raw.toString();
      let msg: any;
      try { msg = JSON.parse(text); } catch { return; }
      if (msg.type === 'voice:audio' && typeof msg.data === 'string') {
        const head = Buffer.from(msg.data, 'base64').subarray(0, 40).toString('utf8');
        const m = head.match(/^t=(\d+);s=(\d+);/);
        if (m) {
          c.latencies.push(Date.now() - Number(m[1]));
          const seq = Number(m[2]);
          const set = c.audio.get(msg.from) || new Set<number>();
          if (set.has(seq)) c.audioDup++;
          set.add(seq);
          c.audio.set(msg.from, set);
        }
      } else if (msg.type === 'state:sync') { c.stateFrames++; c.stateBytes += text.length; }
      else if (msg.type === 'room:message') c.roomMessages++;
      else if (msg.type === 'gift:animation') c.giftAnimations++;
    });
  });
}

function audioChunk(seq: number): string {
  const buf = Buffer.alloc(1600, 0x55);
  buf.write(`t=${Date.now()};s=${seq};`, 0, 'utf8');
  return buf.toString('base64');
}

async function main() {
  walletUnits();
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice31-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = ownerLogin.json.token as string;
    check('owner login', Boolean(ownerToken));

    // ── 60 accounts (parallel batches; auth limiter is per-email) ───────
    const clients: Client[] = [];
    const regStart = Date.now();
    for (let base = 0; base < N; base += 20) {
      const regs = await Promise.all(Array.from({ length: 20 }, (_, k) => {
        const i = base + k;
        return api('POST', '/api/auth/register', undefined, {
          name: `حمل31 ${i + 1}`, email: `load31-${i}@slice31.test`, password: 'load-pass-123456',
        });
      }));
      regs.forEach((reg, k) => {
        const i = base + k;
        if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
        clients.push({
          idx: i, room: Math.floor(i / PER_ROOM), id: String(reg.json.user.id), token: reg.json.token,
          ws: null, audio: new Map(), audioDup: 0, latencies: [],
          stateFrames: 0, stateBytes: 0, roomMessages: 0, giftAnimations: 0,
        });
      });
    }
    metrics.registerMs = Date.now() - regStart;
    check('60 accounts registered', clients.length === 60, String(clients.length));
    const START_GOLD = 20_000_000;
    await Promise.all(clients.map((c) =>
      api('POST', `/api/admin/users/${c.id}/grant`, ownerToken, { deltaGold: START_GOLD })));

    // ── Wallet routes live ──────────────────────────────────────────────
    const cfgView = await api('GET', '/api/wallet/recharge-config', clients[0].token);
    check('wallet config view live (packages + rate)', cfgView.status === 200 &&
      cfgView.json.packages.length >= 6 && cfgView.json.diamondExchangeRate === 15_000,
      JSON.stringify(cfgView.json).slice(0, 160));
    const gateLive = await api('POST', '/api/wallet/recharge', clients[0].token, { gold: 1000 });
    check('wallet recharge gate live 402', gateLive.status === 402 && gateLive.json.code === 'PLAY_BILLING_REQUIRED',
      JSON.stringify(gateLive.json));
    const recLive = await api('POST', '/api/admin/record-recharge', ownerToken,
      { userId: clients[0].id, diamonds: 10, priceUsd: 1 });
    check('record-recharge live credits diamonds', recLive.status === 200 && recLive.json.diamonds === 10,
      JSON.stringify(recLive.json));
    const exLive = await api('POST', '/api/wallet/exchange', clients[0].token, { diamondAmount: 4 });
    check('diamond exchange live at declared rate', exLive.status === 200 &&
      exLive.json.rate === 15_000 && exLive.json.gainedGold === 60_000, JSON.stringify(exLive.json).slice(0, 160));
    const exBad = await api('POST', '/api/wallet/exchange', clients[0].token, { diamondAmount: 999 });
    check('exchange over balance rejected verbatim', exBad.status === 400 &&
      String(exBad.json.error).includes('ألماس غير كافٍ'));
    const patchLive = await api('POST', '/api/admin/recharge-config', ownerToken,
      { diamondExchangeRate: 16_000, rechargeUrl: 'http://bad.example' });
    check('config patch live: rate applied, http url refused',
      patchLive.json.config.diamondExchangeRate === 16_000 && patchLive.json.config.rechargeUrl === '');
    await api('POST', '/api/admin/recharge-config', ownerToken, { diamondExchangeRate: 15_000 });

    // ── 5 rooms x 12 seats ──────────────────────────────────────────────
    const roomIds: string[] = [];
    for (let r = 0; r < ROOMS; r++) {
      const members = clients.slice(r * PER_ROOM, (r + 1) * PER_ROOM);
      const roomRes = await api('POST', '/api/rooms/create', members[0].token, { title: `غرفة حمل31 ${r + 1}` });
      const room = roomRes.json.room;
      if (!room?.id) throw new Error(`room ${r} failed: ${JSON.stringify(roomRes.json)}`);
      roomIds.push(room.id);
      const seatNumbers = room.seats.map((s: any) => s.seatNumber) as number[];
      const seatResults = await Promise.all(members.slice(1).map((c, i) =>
        api('POST', `/api/rooms/${room.id}/seat`, c.token, { seatNumber: seatNumbers[i + 1] })));
      if (!seatResults.every((x) => x.status === 200)) {
        throw new Error(`seating room ${r}: ${JSON.stringify(seatResults.map((x) => x.status))}`);
      }
    }
    check('5 rooms created, 60 seated (12/room)', roomIds.length === 5);
    const stateNow = (await api('GET', '/api/state', clients[0].token)).json.state;
    const loadRoom = stateNow.rooms.find((r: any) => r.id === roomIds[0]);
    const emptySeat = loadRoom.seats.find((x: any) => !x.userId);
    const occupiedSeat = loadRoom.seats.find((x: any) => x.userId);
    check('empty seats compact in state, occupied seats full',
      Boolean(emptySeat) && Object.keys(emptySeat).length <= 2 &&
      Boolean(occupiedSeat?.userName) && 'isMuted' in occupiedSeat,
      JSON.stringify(emptySeat));

    await Promise.all(clients.map(connectWs));
    for (const c of clients) c.ws!.send(JSON.stringify({ type: 'voice:watch', roomId: roomIds[c.room] }));
    await sleep(700);
    check('all 60 WebSocket connected + watching own room',
      clients.every((c) => c.ws?.readyState === WebSocket.OPEN));

    // ── Voice load: 6 speakers/room x 5 chunks/s x 8 s + chat ───────────
    const SPEAKERS_PER_ROOM = 6;
    const SECONDS = 8;
    const perSpeaker = SECONDS * 5;
    const speakers = clients.filter((c) => c.idx % PER_ROOM < SPEAKERS_PER_ROOM);
    const loadStart = Date.now();
    const senders = speakers.map((c) => (async () => {
      for (let seq = 0; seq < perSpeaker; seq++) {
        c.ws!.send(JSON.stringify({ type: 'voice:audio', roomId: roomIds[c.room], data: audioChunk(seq), seq }));
        await sleep(200);
      }
    })());
    const msgPosts: Promise<{ status: number }>[] = [];
    for (const c of clients) {
      for (let k = 0; k < 4; k++) {
        msgPosts.push(api('POST', `/api/rooms/${roomIds[c.room]}/message`, c.token,
          { text: `رسالة حمل31 ${c.idx}-${k}` }));
        await sleep(30);
      }
    }
    await Promise.all(senders);
    const loadMs = Date.now() - loadStart;
    await sleep(2000);
    const msgResults = await Promise.all(msgPosts);
    check('240 concurrent room messages accepted', msgResults.every((r) => r.status === 200),
      JSON.stringify(msgResults.map((r) => r.status).filter((s) => s !== 200).slice(0, 10)));

    let expectedTotal = 0;
    let receivedTotal = 0;
    let crossRoomLeaks = 0;
    for (const c of clients) {
      for (const sp of speakers) {
        const got = c.audio.get(sp.id)?.size || 0;
        if (sp.room !== c.room) { crossRoomLeaks += got; continue; }
        if (sp.id === c.id) continue;
        expectedTotal += perSpeaker;
        receivedTotal += got;
      }
    }
    const allLat = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
    const pct = (p: number) => allLat[Math.min(allLat.length - 1, Math.floor((p / 100) * allLat.length))] || 0;
    const dupTotal = clients.reduce((a, c) => a + c.audioDup, 0);
    const stateFrames = clients.reduce((a, c) => a + c.stateFrames, 0);
    const stateBytes = clients.reduce((a, c) => a + c.stateBytes, 0);
    metrics.voice = {
      rooms: ROOMS, clients: N, speakers: speakers.length, seconds: SECONDS,
      chunksPerSpeaker: perSpeaker, expectedDeliveries: expectedTotal,
      receivedDeliveries: receivedTotal,
      lossPct: Number((((expectedTotal - receivedTotal) / expectedTotal) * 100).toFixed(3)),
      duplicates: dupTotal, crossRoomLeaks,
      latencyMs: {
        avg: Math.round(allLat.reduce((a, b) => a + b, 0) / Math.max(1, allLat.length)),
        p50: pct(50), p95: pct(95), max: allLat[allLat.length - 1] || 0,
      },
      loadWallMs: loadMs,
      stateSyncFramesDuringLoad: stateFrames,
      stateSyncBytesDuringLoad: stateBytes,
      roomMessageFrames: clients.reduce((a, c) => a + c.roomMessages, 0),
    };
    console.log('  voice metrics:', JSON.stringify(metrics.voice));
    check('voice delivery loss < 1% (30 speakers, 5 rooms)', (metrics.voice as any).lossPct < 1);
    check('no duplicate audio chunks', dupTotal === 0);
    check('no cross-room audio leaks', crossRoomLeaks === 0, String(crossRoomLeaks));
    check('voice latency p95 < 250ms locally', (metrics.voice as any).latencyMs.p95 < 250,
      String((metrics.voice as any).latencyMs.p95));
    check('room:message frames >=90% of 2880', (metrics.voice as any).roomMessageFrames >= 2592,
      String((metrics.voice as any).roomMessageFrames));
    check('state:sync capped (<25 frames/client)', stateFrames / N < 25, String(stateFrames / N));

    // ── Gifts: 60 concurrent + duplicate wave ───────────────────────────
    const catalog = (await api('GET', '/api/gifts/catalog', clients[0].token)).json.catalog as any[];
    const gift = catalog.filter((g) => (g.category || '').toLowerCase() !== 'svip')
      .sort((a, b) => a.costGold - b.costGold)[0];
    const balBefore = new Map<string, number>();
    await Promise.all(clients.map(async (c) => {
      balBefore.set(c.id, (await api('GET', '/api/coin-games/fruit', c.token)).json.view.balance);
    }));
    const giftWave = (dup: boolean) => Promise.all(clients.map((c) =>
      api('POST', `/api/rooms/${roomIds[c.room]}/gift-send`, c.token, {
        giftId: gift.id,
        recipientId: clients[c.room * PER_ROOM].id,
        quantity: 1,
        clientMessageId: `slice31-gift-${c.idx}`,
      }).then((r) => ({ c, r, dup }))));
    const giftStart = Date.now();
    const firstWave = await giftWave(false);
    const dupWave = await giftWave(true);
    metrics.giftWaveMs = Date.now() - giftStart;
    check('60 concurrent gifts ok', firstWave.every(({ r }) => r.json.ok === true),
      JSON.stringify(firstWave.filter(({ r }) => !r.json.ok).slice(0, 2).map(({ r }) => r.json)));
    check('duplicate gift wave all flagged duplicate', dupWave.every(({ r }) => r.json.duplicate === true));
    let giftDebitOk = true;
    await Promise.all(clients.filter((c) => c.idx % PER_ROOM !== 0).map(async (c) => {
      const bal = (await api('GET', '/api/coin-games/fruit', c.token)).json.view.balance;
      if (bal !== (balBefore.get(c.id) || 0) - gift.costGold) giftDebitOk = false;
    }));
    check('each non-owner sender debited exactly once', giftDebitOk);

    // ── Coin bets: 60 users x 5 concurrent ──────────────────────────────
    await api('POST', '/api/admin/coin-games/settings', ownerToken, {
      enabled: true, roundSeconds: 20, bettingSeconds: 15, minBet: 10_000, maxBet: 100_000_000, houseEdgePercent: 5,
    });
    let view: any = null;
    for (let i = 0; i < 50; i++) {
      view = (await api('GET', '/api/coin-games/fruit', clients[0].token)).json.view;
      if (view?.timing?.phase === 'betting' && view.timing.bettingClosesAt - view.serverNow > 8000) break;
      await sleep(500);
    }
    check('coin betting window open', view?.timing?.phase === 'betting', JSON.stringify(view?.timing));
    const symbols = (view.symbols as any[]).map((s) => s.id);
    const betStart = Date.now();
    const betResults = await Promise.all(clients.flatMap((c) =>
      Array.from({ length: 5 }, (_, k) =>
        api('POST', '/api/coin-games/fruit/bet', c.token,
          { symbolId: symbols[(c.idx + k) % symbols.length], amount: 10_000 }))));
    metrics.betWaveMs = Date.now() - betStart;
    const accepted = betResults.filter((r) => r.status === 200).length;
    check(`300 concurrent bets accepted (${accepted}/300)`, accepted === 300,
      JSON.stringify(betResults.filter((r) => r.status !== 200).slice(0, 3).map((r) => r.json)));

    // ── Owner metrics under load + log hygiene ──────────────────────────
    const ops = await api('GET', '/api/ops/metrics', ownerToken);
    metrics.opsWsClients = ops.json.ws?.clientsNow ?? ops.json.metrics?.ws?.clientsNow;
    check('owner metrics endpoint responds under load', ops.status === 200, String(ops.status));
    const errLines = serverLog.split('\n').filter((l) => /error|exception|unhandled/i.test(l) && !/errorCode|EMAIL_OTP/.test(l));
    metrics.serverErrorLines = errLines.slice(0, 10);
    check('no server errors in log during expanded load', errLines.length === 0, errLines.slice(0, 5).join(' | '));

    for (const c of clients) { try { c.ws?.close(); } catch { /* gone */ } }
    console.log('  metrics:', JSON.stringify(metrics, null, 1));
  } finally {
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('local data/ restored byte-for-byte', hashAfter === hashBefore);
    }
  }
  console.log(`\nSlice 31: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
