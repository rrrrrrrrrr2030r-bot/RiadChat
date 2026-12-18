// Slice 9 verification: strongest local real-load test.
// 20 real registered accounts, one room, 20 seats, concurrent voice:audio
// relay load (same protocol as the client: base64 Opus-sized chunks every
// 200 ms), seat management under load, disconnect/reconnect seat restore,
// concurrent coin-game bets + settlement conservation, concurrent gifts with
// duplicate idempotency keys, all-mic self-gift, two full multiplayer matches
// (ludo + domino) driven through the real API, family + tasks.
// Run: bun x tsx scripts/slice9-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3223;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice9.test';
const OWNER_PASS = 'owner-pass-123';
const N = 20;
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
    await Promise.race([
      new Promise((r) => proc.once('exit', r)),
      sleep(5000),
    ]);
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
  idx: number;
  id: string;
  token: string;
  ws: WebSocket | null;
  audio: Map<string, Set<number>>; // senderId -> seqs received
  audioDup: number;
  latencies: number[];
  stateFrames: number;
  stateBytes: number;
  restored: boolean;
  ejected: boolean;
  giftAnimations: number;
  roomMessages: number;
}

function connectWs(c: Client): Promise<void> {
  return new Promise((resolve, reject) => {
    // Distinct X-Forwarded-For per client simulates 20 distinct networks
    // (the server trusts one proxy hop, as on Railway); the per-IP cap of 20
    // would otherwise reject the 21st local socket.
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(c.token)}`, {
      headers: { 'X-Forwarded-For': `10.9.0.${c.idx + 1}` },
    });
    c.ws = ws;
    const to = setTimeout(() => reject(new Error(`ws connect timeout ${c.idx}`)), 10000);
    ws.on('open', () => { clearTimeout(to); resolve(); });
    ws.on('error', (e) => { clearTimeout(to); reject(e); });
    ws.on('message', (raw) => {
      const text = raw.toString();
      let msg: any;
      try { msg = JSON.parse(text); } catch { return; }
      if (msg.type === 'voice:audio' && typeof msg.data === 'string') {
        const buf = Buffer.from(msg.data, 'base64');
        const head = buf.subarray(0, 40).toString('utf8');
        const m = head.match(/^t=(\d+);s=(\d+);/);
        if (m) {
          c.latencies.push(Date.now() - Number(m[1]));
          const seq = Number(m[2]);
          const set = c.audio.get(msg.from) || new Set<number>();
          if (set.has(seq)) c.audioDup++;
          set.add(seq);
          c.audio.set(msg.from, set);
        }
      } else if (msg.type === 'state:sync') {
        c.stateFrames++;
        c.stateBytes += text.length;
      } else if (msg.type === 'room:seat:restored') {
        c.restored = true;
      } else if (msg.type === 'room:ejected') {
        c.ejected = true;
      } else if (msg.type === 'room:message') {
        c.roomMessages++;
      } else if (msg.type === 'gift:animation') {
        c.giftAnimations++;
      }
    });
  });
}

function audioChunk(seq: number): string {
  // ~64 kbps Opus, 200 ms chunk = 1600 bytes, base64 like the real client.
  const buf = Buffer.alloc(1600, 0x55);
  buf.write(`t=${Date.now()};s=${seq};`, 0, 'utf8');
  return buf.toString('base64');
}

async function main() {
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice9-stash');
  const hadData = fs.existsSync(dataDir);
  const hashBefore = hadData && fs.existsSync(path.join(dataDir, 'riyadh-chat-db.json'))
    ? crypto.createHash('sha256').update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex')
    : null;
  if (hadData) fs.renameSync(dataDir, stash);
  try {
    await startServer();
    const ownerLogin = await api('POST', '/api/auth/login', undefined, { email: OWNER_EMAIL, password: OWNER_PASS });
    const ownerToken = ownerLogin.json.token as string;
    check('owner login', Boolean(ownerToken), JSON.stringify(ownerLogin.json).slice(0, 200));

    // ── Login simplification (slice 9 follow-up) ────────────────────────
    const health = await api('GET', '/api/health');
    const ap = health.json.authProviders || {};
    check('health authProviders: email paths on, unconfigured social/phone off',
      ap.emailPassword === true && ap.emailCode === true && ap.google === false && ap.facebook === false && ap.phone === false,
      JSON.stringify(ap));
    // Owner email-code login end to end (preview OTP in local dev only).
    const sendCode = await api('POST', '/api/auth/email/send-code', undefined, { email: OWNER_EMAIL });
    check('owner email code sent', sendCode.status === 200 && Boolean(sendCode.json.previewOtp),
      JSON.stringify(sendCode.json).slice(0, 200));
    const verifyCode = await api('POST', '/api/auth/email/verify-code', undefined,
      { email: OWNER_EMAIL, code: sendCode.json.previewOtp });
    check('owner logged in by email code', verifyCode.status === 200 && Boolean(verifyCode.json.token),
      JSON.stringify(verifyCode.json).slice(0, 200));
    const publicCode = await api('POST', '/api/auth/email/send-code', undefined, { email: 'someone@slice9.test' });
    check('public email code still gated with clear message',
      publicCode.status === 403 && String(publicCode.json.error || '').includes('كلمة المرور'),
      JSON.stringify(publicCode.json).slice(0, 200));

    // ── 20 real accounts ────────────────────────────────────────────────
    const clients: Client[] = [];
    for (let i = 0; i < N; i++) {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name: `حمل ${i + 1}`, email: `load${i}@slice9.test`, password: 'load-pass-123456',
      });
      if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
      clients.push({
        idx: i, id: String(reg.json.user.id), token: reg.json.token, ws: null,
        audio: new Map(), audioDup: 0, latencies: [], stateFrames: 0, stateBytes: 0,
        restored: false, ejected: false, giftAnimations: 0, roomMessages: 0,
      });
    }
    check('20 accounts registered', clients.length === 20);
    const freshView = (await api('GET', '/api/coin-games/fruit', clients[0].token)).json.view;
    check('new account starts at 0 gold (paid-recharge economy)', freshView.balance === 0,
      String(freshView.balance));
    const START_GOLD = 20_000_000;
    await Promise.all(clients.map((c) =>
      api('POST', `/api/admin/users/${c.id}/grant`, ownerToken, { deltaGold: START_GOLD })));

    // ── Room + 20 seats ─────────────────────────────────────────────────
    const roomRes = await api('POST', '/api/rooms/create', clients[0].token, { title: 'غرفة حمل الشريحة 9' });
    const room = roomRes.json.room;
    check('room created with 20 seats', Boolean(room?.id) && room.seats.length === 20,
      JSON.stringify(roomRes.json).slice(0, 200));
    const roomId = room.id as string;
    const seatNumbers = room.seats.map((s: any) => s.seatNumber) as number[];
    check('room owner auto-seated on seat 1', room.seats[0].userId === clients[0].id,
      JSON.stringify(room.seats[0]));
    const seatResults = await Promise.all(clients.slice(1).map((c, i) =>
      api('POST', `/api/rooms/${roomId}/seat`, c.token, { seatNumber: seatNumbers[i + 1] })));
    check('all 20 seated (owner auto + 19 concurrent)', seatResults.every((r) => r.status === 200),
      JSON.stringify(seatResults.map((r) => r.status)));

    await Promise.all(clients.map(connectWs));
    for (const c of clients) c.ws!.send(JSON.stringify({ type: 'voice:watch', roomId }));
    await sleep(500);
    check('all 20 WebSocket connected + watching', clients.every((c) => c.ws?.readyState === WebSocket.OPEN));

    // ── Voice relay load: 10 speakers × 5 chunks/s × 10 s ───────────────
    const SPEAKERS = 10;
    const SECONDS = 10;
    const perSpeaker = SECONDS * 5;
    const msgPosts: Promise<{ status: number }>[] = [];
    const loadStart = Date.now();
    const senders = clients.slice(0, SPEAKERS).map((c) => (async () => {
      for (let seq = 0; seq < perSpeaker; seq++) {
        c.ws!.send(JSON.stringify({ type: 'voice:audio', roomId, data: audioChunk(seq), seq }));
        await sleep(200);
      }
    })());
    // Concurrent room chat: 20 users × 5 messages during the voice load.
    for (const c of clients) {
      for (let k = 0; k < 5; k++) {
        msgPosts.push(api('POST', `/api/rooms/${roomId}/message`, c.token, { text: `رسالة حمل ${c.idx}-${k}` }));
        await sleep(90);
      }
    }
    await Promise.all(senders);
    const loadMs = Date.now() - loadStart;
    await sleep(1500); // drain
    const msgResults = await Promise.all(msgPosts);
    check('100 concurrent room messages accepted', msgResults.every((r) => r.status === 200),
      JSON.stringify(msgResults.map((r) => r.status).filter((s) => s !== 200)));

    let expectedTotal = 0;
    let receivedTotal = 0;
    let worstLossPct = 0;
    for (const c of clients) {
      for (let s = 0; s < SPEAKERS; s++) {
        if (clients[s].id === c.id) continue;
        expectedTotal += perSpeaker;
        const got = c.audio.get(clients[s].id)?.size || 0;
        receivedTotal += got;
        worstLossPct = Math.max(worstLossPct, ((perSpeaker - got) / perSpeaker) * 100);
      }
    }
    const allLat = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
    const pct = (p: number) => allLat[Math.min(allLat.length - 1, Math.floor((p / 100) * allLat.length))] || 0;
    const dupTotal = clients.reduce((a, c) => a + c.audioDup, 0);
    const stateFrames = clients.reduce((a, c) => a + c.stateFrames, 0);
    const stateBytes = clients.reduce((a, c) => a + c.stateBytes, 0);
    metrics.voice = {
      speakers: SPEAKERS, seconds: SECONDS, chunksPerSpeaker: perSpeaker,
      expectedDeliveries: expectedTotal, receivedDeliveries: receivedTotal,
      lossPct: Number((((expectedTotal - receivedTotal) / expectedTotal) * 100).toFixed(3)),
      worstPairLossPct: Number(worstLossPct.toFixed(2)),
      duplicates: dupTotal,
      latencyMs: { avg: Math.round(allLat.reduce((a, b) => a + b, 0) / Math.max(1, allLat.length)), p50: pct(50), p95: pct(95), max: allLat[allLat.length - 1] || 0 },
      loadWallMs: loadMs,
      stateSyncFramesDuringLoad: stateFrames,
      stateSyncBytesDuringLoad: stateBytes,
      roomMessageFrames: clients.reduce((a, c) => a + c.roomMessages, 0),
    };
    console.log('  per-sender received totals:', clients.slice(0,SPEAKERS).map(sp=>clients.reduce((a,c)=>a+(c.audio.get(sp.id)?.size||0),0)).join(','));
    console.log('  voice metrics:', JSON.stringify(metrics.voice));
    check('voice delivery loss < 1%', (metrics.voice as any).lossPct < 1, JSON.stringify(metrics.voice));
    check('no duplicate audio chunks', dupTotal === 0);
    check('voice latency p95 < 250ms locally', (metrics.voice as any).latencyMs.p95 < 250);
    check('room:message instant frames delivered (>=90% of 2000)',
      (metrics.voice as any).roomMessageFrames >= 1800, String((metrics.voice as any).roomMessageFrames));
    check('state:sync capped during burst (<25 frames/client in 10s)',
      stateFrames / N < 25, String(stateFrames / N));

    // ── Seat management under load ──────────────────────────────────────
    const mgr = clients[0]; // room owner
    const victim = clients[1];
    const muteRes = await api('POST', `/api/rooms/${roomId}/mute`, mgr.token, { seatNumber: seatNumbers[1], muted: true });
    check('manager force-mutes seat 2', muteRes.status === 200 && muteRes.json.room.seats.find((s: any) => s.seatNumber === seatNumbers[1])?.forceMuted === true);
    const selfUnmute = await api('POST', `/api/rooms/${roomId}/mute`, victim.token, { seatNumber: seatNumbers[1], muted: false });
    check('force-muted user cannot self-unmute', selfUnmute.status === 403);
    const beforeMuted = clients[5].audio.get(victim.id)?.size || 0;
    for (let seq = 1000; seq < 1005; seq++) {
      victim.ws!.send(JSON.stringify({ type: 'voice:audio', roomId, data: audioChunk(seq), seq }));
      await sleep(60);
    }
    await sleep(600);
    check('muted speaker audio not relayed', (clients[5].audio.get(victim.id)?.size || 0) === beforeMuted);
    await api('POST', `/api/rooms/${roomId}/mute`, mgr.token, { seatNumber: seatNumbers[1], muted: false });

    // Remove user 3, lock their seat, invite user 3 to a free seat after unlock flow:
    const removed = clients[2];
    const removeRes = await api('POST', `/api/rooms/${roomId}/seat/remove`, mgr.token, { userId: removed.id });
    check('manager removes seat 3', removeRes.status === 200);
    const lockRes = await api('POST', `/api/rooms/${roomId}/seat/lock`, mgr.token, { seatNumber: seatNumbers[2], locked: true });
    check('manager locks empty seat', lockRes.status === 200);
    const sitLocked = await api('POST', `/api/rooms/${roomId}/seat`, removed.token, { seatNumber: seatNumbers[2] });
    check('locked seat rejects sitting', sitLocked.status === 400, String(sitLocked.status));
    await api('POST', `/api/rooms/${roomId}/seat/lock`, mgr.token, { seatNumber: seatNumbers[2], locked: false });
    const inviteRes = await api('POST', `/api/rooms/${roomId}/seat/invite`, mgr.token, { userId: removed.id, seatNumber: seatNumbers[2] });
    check('manager invites back', inviteRes.status === 200, JSON.stringify(inviteRes.json).slice(0, 160));
    const acceptRes = await api('POST', `/api/rooms/${roomId}/seat/invite/accept`, removed.token, { seatNumber: seatNumbers[2] });
    check('invite accepted, reseated', acceptRes.status === 200, JSON.stringify(acceptRes.json).slice(0, 160));

    // ── Disconnect 5, reconnect, seat restore ───────────────────────────
    const droppers = clients.slice(15, 20);
    for (const c of droppers) { c.restored = false; c.ws!.terminate(); }
    await sleep(800);
    await Promise.all(droppers.map(connectWs));
    await sleep(800);
    check('5 reconnected users got seat:restored', droppers.every((c) => c.restored));
    for (const c of droppers) c.ws!.send(JSON.stringify({ type: 'voice:watch', roomId }));

    // ── Coin games: concurrent bets + settlement conservation ───────────
    await api('POST', '/api/admin/coin-games/settings', ownerToken, {
      enabled: true, roundSeconds: 15, bettingSeconds: 10, minBet: 10_000, maxBet: 100_000_000, houseEdgePercent: 5,
    });
    // Wait for a fresh betting window with >=6s left.
    let view: any = null;
    for (let i = 0; i < 40; i++) {
      const v = await api('GET', '/api/coin-games/fruit', clients[0].token);
      view = v.json.view;
      if (!view) { console.log('coin view missing', v.status, JSON.stringify(v.json).slice(0,300)); break; }
      if (view.timing.phase === 'betting' && view.timing.bettingClosesAt - view.serverNow > 6000) break;
      await sleep(500);
    }
    check('coin betting window open', view?.timing?.phase === 'betting', JSON.stringify(view?.timing));
    const symbols = (view.symbols as any[]).map((s) => s.id);
    const BET = 10_000;
    const BETS_EACH = 10;
    const betResults = await Promise.all(clients.flatMap((c, ci) =>
      Array.from({ length: BETS_EACH }, (_, k) =>
        api('POST', '/api/coin-games/fruit/bet', c.token, { symbolId: symbols[(ci + k) % symbols.length], amount: BET }))));
    const accepted = betResults.filter((r) => r.status === 200).length;
    check(`200 concurrent bets accepted (${accepted}/200)`, accepted === 200,
      JSON.stringify(betResults.filter((r) => r.status !== 200).slice(0, 3).map((r) => r.json)));
    // Over-balance concurrent bets must never drive gold negative.
    const broke = clients[19];
    const drain = await Promise.all(Array.from({ length: 30 }, () =>
      api('POST', '/api/coin-games/fruit/bet', broke.token, { symbolId: symbols[0], amount: 5_000_000 })));
    const drainAccepted = drain.filter((r) => r.status === 200).length;
    const brokeView = (await api('GET', '/api/coin-games/fruit', broke.token)).json.view;
    check('over-balance bets rejected, gold never negative',
      brokeView.balance >= 0 && drainAccepted <= 4, `accepted=${drainAccepted} balance=${brokeView.balance}`);
    metrics.coinDrainAccepted = drainAccepted;

    // Wait for settlement of the betting round (<= ~17s).
    const roundId = view.timing.roundId;
    let settled = false;
    for (let i = 0; i < 45 && !settled; i++) {
      await sleep(500);
      const v = (await api('GET', '/api/coin-games/fruit', clients[0].token)).json.view;
      settled = (v.recentResults || []).some((r: any) => r.roundId === roundId);
    }
    check('round settled', settled);
    let conservationOk = true;
    let totalPaid = 0;
    for (const c of clients.slice(0, 19)) {
      const v = (await api('GET', '/api/coin-games/fruit', c.token)).json.view;
      const mine = (v.myHistory || []).filter((b: any) => b.roundId === roundId);
      const staked = mine.reduce((a: number, b: any) => a + b.amount, 0);
      const paid = mine.reduce((a: number, b: any) => a + (b.payout || 0), 0);
      totalPaid += paid;
      if (mine.length !== BETS_EACH || v.balance !== START_GOLD - staked + paid || v.balance < 0) {
        conservationOk = false;
        console.log(`    conservation mismatch user ${c.idx}: bets=${mine.length} balance=${v.balance} expected=${START_GOLD - staked + paid}`);
      }
    }
    check('settlement conservation per user (19 users)', conservationOk);
    metrics.coinTotalPaid = totalPaid;

    // ── Gifts: concurrent + duplicate idempotency + all-mic self ────────
    const catalog = (await api('GET', '/api/gifts/catalog', clients[0].token)).json.catalog as any[];
    const gift = catalog.filter((g) => (g.category || '').toLowerCase() !== 'svip')
      .sort((a, b) => a.costGold - b.costGold)[0];
    check('gift catalog has a cheap gift', Boolean(gift), JSON.stringify(catalog.slice(0, 2)));
    const balBefore = new Map<string, number>();
    for (const c of clients) {
      balBefore.set(c.id, (await api('GET', '/api/coin-games/fruit', c.token)).json.view.balance);
    }
    const giftSends = clients.map((c, i) => ({
      c, clientMessageId: `slice9-gift-${i}`,
    }));
    const firstWave = await Promise.all(giftSends.map(({ c, clientMessageId }) =>
      api('POST', `/api/rooms/${roomId}/gift-send`, c.token, {
        giftId: gift.id, recipientId: clients[0].id, quantity: 1, clientMessageId,
      })));
    const dupWave = await Promise.all(giftSends.map(({ c, clientMessageId }) =>
      api('POST', `/api/rooms/${roomId}/gift-send`, c.token, {
        giftId: gift.id, recipientId: clients[0].id, quantity: 1, clientMessageId,
      })));
    check('20 concurrent gifts ok', firstWave.every((r) => r.json.ok === true),
      JSON.stringify(firstWave.filter((r) => !r.json.ok).slice(0, 2)));
    check('duplicate gift ids all flagged duplicate', dupWave.every((r) => r.json.duplicate === true),
      JSON.stringify(dupWave.slice(0, 3).map((r) => r.json)));
    let giftDebitOk = true;
    for (const c of clients.slice(1)) {
      const bal = (await api('GET', '/api/coin-games/fruit', c.token)).json.view.balance;
      if (bal !== (balBefore.get(c.id) || 0) - gift.costGold) giftDebitOk = false;
    }
    check('each sender debited exactly once', giftDebitOk);
    await sleep(600);
    check('gift animations broadcast to room', clients[3].giftAnimations >= 1, String(clients[3].giftAnimations));

    const allMic = await api('POST', `/api/rooms/${roomId}/gift-send`, clients[0].token, {
      giftId: gift.id, recipientId: 'all-mic', quantity: 1, clientMessageId: 'slice9-allmic',
    });
    check('all-mic gift includes sender (self-gift promise)',
      allMic.json.ok === true && (allMic.json.recipients || []).includes(clients[0].id),
      JSON.stringify(allMic.json).slice(0, 200));
    metrics.allMicRecipients = (allMic.json.recipients || []).length;

    // ── Multiplayer: ludo + domino full matches concurrently ────────────
    // Game bots act faster than any human; retry through the surge cap.
    const apiRetry = async (method: string, p: string, token?: string, body?: unknown) => {
      for (let i = 0; i < 30; i++) {
        const r = await api(method, p, token, body);
        if (r.status !== 429) return r;
        await sleep(3000);
      }
      return api(method, p, token, body);
    };
    async function playLudo(a: Client, b: Client) {
      const t = await apiRetry('POST', '/api/games/tables', a.token, { game: 'ludo' });
      const id = t.json.table.id;
      await apiRetry('POST', `/api/games/tables/${id}/join`, b.token, {});
      await apiRetry('POST', `/api/games/tables/${id}/start`, a.token, {});
      const players = [a, b];
      for (let step = 0; step < 3000; step++) {
        const cur = (await apiRetry('GET', `/api/games/tables/${id}`, a.token)).json.table;
        if (cur.status === 'finished') return { finished: true, steps: step, winner: cur.winnerUserId };
        const me = players[cur.currentSeat];
        if (cur.state.awaitingRoll) {
          await apiRetry('POST', `/api/games/tables/${id}/action`, me.token, { action: 'roll' });
        } else {
          let moved = false;
          for (let piece = 0; piece < 4 && !moved; piece++) {
            const r = await apiRetry('POST', `/api/games/tables/${id}/action`, me.token, { action: 'move', piece });
            moved = r.status === 200;
          }
          if (!moved) return { finished: false, steps: step, winner: null };
        }
      }
      return { finished: false, steps: 3000, winner: null };
    }
    async function playDomino(a: Client, b: Client) {
      const t = await apiRetry('POST', '/api/games/tables', a.token, { game: 'domino' });
      const id = t.json.table.id;
      await apiRetry('POST', `/api/games/tables/${id}/join`, b.token, {});
      await apiRetry('POST', `/api/games/tables/${id}/start`, a.token, {});
      const players = [a, b];
      for (let step = 0; step < 500; step++) {
        const probe = (await apiRetry('GET', `/api/games/tables/${id}`, a.token)).json.table;
        if (probe.status === 'finished') return { finished: true, steps: step, winner: probe.winnerUserId };
        const me = players[probe.currentSeat];
        const mine = (await apiRetry('GET', `/api/games/tables/${id}`, me.token)).json.table;
        const st = mine.state;
        if (st.legalMoves?.length) {
          const mv = st.legalMoves[0];
          const r = await apiRetry('POST', `/api/games/tables/${id}/action`, me.token,
            { action: 'play', tile: mv.tile, end: mv.end });
          if (r.status !== 200) return { finished: false, steps: step, winner: null };
        } else if (st.canDraw) {
          await apiRetry('POST', `/api/games/tables/${id}/action`, me.token, { action: 'draw' });
        } else if (st.canPass) {
          await apiRetry('POST', `/api/games/tables/${id}/action`, me.token, { action: 'pass' });
        } else {
          return { finished: false, steps: step, winner: null };
        }
      }
      return { finished: false, steps: 500, winner: null };
    }
    const [ludo, domino] = await Promise.all([
      playLudo(clients[4], clients[5]),
      playDomino(clients[6], clients[7]),
    ]);
    metrics.ludo = ludo;
    metrics.domino = domino;
    check('ludo match finished via API', ludo.finished && Boolean(ludo.winner), JSON.stringify(ludo));
    check('domino match finished via API', domino.finished && Boolean(domino.winner), JSON.stringify(domino));

    // ── Family + tasks ──────────────────────────────────────────────────
    const famRes = await api('POST', '/api/families', clients[8].token, { name: 'عائلة الحمل 9', description: 'اختبار' });
    const fam = famRes.json.family || famRes.json;
    check('family created', Boolean(fam?.id), JSON.stringify(famRes.json).slice(0, 200));
    const joins = await Promise.all(clients.slice(9, 14).map((c) =>
      api('POST', `/api/families/${fam.id}/join`, c.token, {})));
    check('5 members joined family concurrently', joins.every((r) => r.status === 200),
      JSON.stringify(joins.map((r) => r.status)));
    const famMsg = await api('POST', `/api/families/${fam.id}/messages`, clients[9].token, { text: 'سلام العائلة' });
    check('family chat message', famMsg.status === 200, JSON.stringify(famMsg.json).slice(0, 160));
    const outsiderMsgs = await api('GET', `/api/families/${fam.id}/messages`, clients[19].token);
    check('non-member cannot read family chat', outsiderMsgs.status === 403 || !(outsiderMsgs.json.messages || []).length,
      String(outsiderMsgs.status));

    // ── Owner-only admin (slice 9 follow-up) ────────────────────────────
    const normal = clients[10];
    const adminAttempts: Array<[string, string, unknown?]> = [
      ['GET', '/api/admin/overview'],
      ['POST', `/api/admin/users/${clients[11].id}/grant`, { deltaGold: 1000 }],
      ['POST', `/api/admin/users/${clients[11].id}/ban`, { banned: true }],
      ['POST', `/api/admin/users/${clients[11].id}/reset-password`, { newPassword: 'hacked-pass-123', confirm: true }],
      ['POST', '/api/admin/coin-games/settings', { enabled: false }],
      ['PATCH', '/api/admin/economy-settings', { freeRewardsEnabled: true }],
      ['DELETE', `/api/admin/rooms/${roomId}`],
      ['GET', '/api/admin/activity-rewards'],
    ];
    const adminResults = [];
    for (const [m, path, body] of adminAttempts) adminResults.push(await api(m, path, normal.token, body));
    check('all admin endpoints reject non-owner 403',
      adminResults.every((r) => r.status === 403),
      JSON.stringify(adminResults.map((r) => r.status)));
    const normalState = (await api('GET', '/api/state', normal.token)).json.state;
    check('no admin data leak in state for non-owner',
      (normalState.giftLog || []).length === 0 &&
      (normalState.adminAuditLog || []).length === 0 &&
      (normalState.reports || []).length === 0 &&
      (normalState.coinLedger || []).every((e: any) => e.userId === normal.id),
      JSON.stringify({ giftLog: normalState.giftLog?.length, audit: normalState.adminAuditLog?.length }));

    // Owner grants/deducts coins to a user (same path serves agents, who
    // are verified users) with ledger + audit trail.
    const grantTarget = clients[12];
    const bal0 = (await api('GET', '/api/coin-games/fruit', grantTarget.token)).json.view.balance;
    const grant = await api('POST', `/api/admin/users/${grantTarget.id}/grant`, ownerToken, { deltaGold: 777_000 });
    const deduct = await api('POST', `/api/admin/users/${grantTarget.id}/grant`, ownerToken, { deltaGold: -77_000 });
    const bal1 = (await api('GET', '/api/coin-games/fruit', grantTarget.token)).json.view.balance;
    check('owner grant+deduct applied exactly', grant.json.ok && deduct.json.ok && bal1 === bal0 + 700_000,
      `${bal0} -> ${bal1}`);
    const overview = (await api('GET', '/api/admin/overview', ownerToken)).json;
    check('grant recorded in ledger + audit',
      (overview.ledger || []).some((e: any) => e.userId === grantTarget.id && e.delta === 777_000 && e.reason === 'admin-grant') &&
      (overview.auditLog || []).some((a: any) => a.action === 'user-grant' && String(a.detail).includes(grantTarget.id)),
      JSON.stringify((overview.ledger || []).slice(0, 2)));
    const overDeduct = await api('POST', `/api/admin/users/${grantTarget.id}/grant`, ownerToken, { deltaGold: -999_000_000 });
    check('over-deduct rejected, balance intact', overDeduct.status === 400 &&
      (await api('GET', '/api/coin-games/fruit', grantTarget.token)).json.view.balance === bal1);

    // ── Server log hygiene ──────────────────────────────────────────────
    const errLines = serverLog.split('\n').filter((l) => /error|exception|unhandled/i.test(l) && !/errorCode|EMAIL_OTP/.test(l));
    metrics.serverErrorLines = errLines.slice(0, 10);
    check('no server errors in log during load', errLines.length === 0, errLines.slice(0, 5).join(' | '));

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
  console.log(`\nSlice 9: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
