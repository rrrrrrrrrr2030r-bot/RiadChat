// Slice 32 verification: sectioned state delta broadcasts.
// Pure split/apply/diff units, live protocol (legacy full frames,
// delta opt-in, reconnect delta from stored section hashes, bogus
// hashes and forceFull falling back to full), and a comparative load
// test: 20 legacy + 20 delta clients in the same 4 rooms under voice
// + chat + gifts, measuring state bytes per client type (before/after
// in one run) and verifying every delta client's reconstructed state
// deep-equals a forceFull snapshot.
// Run: bun x tsx scripts/slice32-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import { applyStateDelta, splitStateSections } from '../src/utils/stateDelta.ts';
import { diffStateSections, sanitizeKnownSectionHashes } from '../server/stateDelta.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3232;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice32.test';
const OWNER_PASS = 'owner-pass-123';
const ROOMS = 4;
const PER_ROOM = 10;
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

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

// ── Pure units ────────────────────────────────────────────────────────
function pureUnits() {
  const base: Record<string, unknown> = {
    announcement: 'أهلاً',
    rooms: [
      { id: 'room-1', heat: 5 },
      { id: 'room"]weird', heat: 7 },
    ],
    users: [{ id: '1001', gold: 10 }],
    settings: { maintenance: false },
    empty: [],
    dupes: [{ id: 'x' }, { id: 'x' }],
  };
  const sections = splitStateSections(base);
  check('split: id arrays split per record + order, dupes/empty stay whole',
    '["rooms","room-1"]' in sections && '["rooms","@order"]' in sections &&
    '["dupes"]' in sections && '["empty"]' in sections && '["announcement"]' in sections);

  const next: Record<string, unknown> = {
    announcement: 'أهلاً',
    rooms: [{ id: 'room"]weird', heat: 99 }, { id: 'room-2', heat: 1 }],
    users: [{ id: '1001', gold: 10 }],
    settings: { maintenance: true },
    empty: [],
    dupes: [{ id: 'x' }, { id: 'x' }],
    brandNew: 42,
  };
  const baseHashes = diffStateSections({}, base).hashes;
  const diff = diffStateSections(baseHashes, next);
  const rebuilt = applyStateDelta(structuredClone(base), diff.changed, diff.removed);
  check('delta roundtrip: change/remove/add/reorder reconstructs exactly',
    canonical(rebuilt) === canonical(next), canonical(rebuilt).slice(0, 200));
  check('delta only carries changed sections (users untouched)',
    !Object.keys(diff.changed).some((k) => k.startsWith('["users"')) &&
    diff.removed.includes('["rooms","room-1"]'));

  const wholeToSplit = applyStateDelta(
    { items: 'scalar' } as Record<string, unknown>,
    splitStateSections({ items: [{ id: 'a', v: 1 }] }),
    ['["items"]']
  );
  check('whole->split switch rebuilds array from sections',
    canonical(wholeToSplit) === canonical({ items: [{ id: 'a', v: 1 }] }));
  const splitToWhole = applyStateDelta(
    { items: [{ id: 'a', v: 1 }] } as Record<string, unknown>,
    { '["items"]': 'scalar' },
    ['["items","@order"]', '["items","a"]']
  );
  check('split->whole switch replaces, never merges',
    canonical(splitToWhole) === canonical({ items: 'scalar' }));
  const removedWhole = applyStateDelta(
    { a: 1, b: 2 } as Record<string, unknown>, {}, ['["b"]']);
  check('removed whole key is deleted', canonical(removedWhole) === canonical({ a: 1 }));

  check('known-section validation: valid map passes, garbage rejected',
    sanitizeKnownSectionHashes({ '["a"]': 'a'.repeat(24) }) !== null &&
    sanitizeKnownSectionHashes({ '["a"]': 'nope' }) === null &&
    sanitizeKnownSectionHashes('x') === null &&
    sanitizeKnownSectionHashes({}) === null);

  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const mobile = fs.readFileSync(
    path.join(root, 'mobile/src/context/MobileAppContext.tsx'), 'utf8');
  const client = fs.readFileSync(path.join(root, 'src/context/AppContext.tsx'), 'utf8');
  check('wiring: Dockerfile copies shared delta util, mobile stays legacy, client gap->forceFull',
    dockerfile.includes('COPY src/utils/stateDelta.ts') &&
    !mobile.includes('state:delta') && !mobile.includes('delta=1') &&
    client.includes('forceFull: true'));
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
  idx: number; room: number; id: string; token: string; delta: boolean;
  ws: WebSocket | null;
  audio: Map<string, Set<number>>; audioDup: number; latencies: number[];
  stateFrames: number; stateBytes: number; deltaFrames: number; deltaBytes: number;
  fullFrames: number; roomMessages: number;
  baseState: Record<string, unknown> | null;
  sectionHashes: Record<string, string>;
  version: number; hash: string;
  events: Array<{ type: string; bytes: number; at: number; msg: any }>;
}

function connectWs(c: Client, reconnect = false, knownSectionsOverride?: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = `ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(c.token)}${c.delta ? '&delta=1' : ''}`;
    const ws = new WebSocket(url, {
      headers: { 'X-Forwarded-For': `10.32.${Math.floor(c.idx / 250)}.${(c.idx % 250) + 1}` },
    });
    c.ws = ws;
    const to = setTimeout(() => reject(new Error(`ws connect timeout ${c.idx}`)), 15000);
    ws.on('open', () => {
      clearTimeout(to);
      if (c.delta) {
        ws.send(JSON.stringify({ type: 'auth', token: c.token }));
        ws.send(JSON.stringify({
          type: 'state:request',
          delta: true,
          knownHash: reconnect && knownSectionsOverride === undefined ? c.hash || undefined : undefined,
          knownSections: knownSectionsOverride !== undefined ? knownSectionsOverride : reconnect && c.baseState ? c.sectionHashes : undefined,
        }));
      }
      resolve();
    });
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
        return;
      }
      if (msg.type === 'room:message') { c.roomMessages++; return; }
      if (msg.type === 'state:sync' || msg.type === 'state:delta' || msg.type === 'state:unchanged') {
        c.stateFrames++;
        c.stateBytes += text.length;
        c.events.push({ type: msg.type, bytes: text.length, at: Date.now(), msg });
        if (msg.type === 'state:sync') {
          c.fullFrames++;
          c.baseState = msg.state;
          if (msg.sectionHashes) c.sectionHashes = msg.sectionHashes;
          if (typeof msg.version === 'number') c.version = msg.version;
          if (typeof msg.hash === 'string') c.hash = msg.hash;
        } else if (msg.type === 'state:delta') {
          c.deltaFrames++;
          c.deltaBytes += text.length;
          if (c.baseState && msg.baseVersion === c.version) {
            c.baseState = applyStateDelta(c.baseState, msg.sections, msg.removed || []);
            const hashes = { ...c.sectionHashes, ...(msg.sectionHashes || {}) };
            for (const k of msg.removed || []) delete hashes[k];
            c.sectionHashes = hashes;
            c.version = msg.version;
            c.hash = msg.hash;
          } else {
            c.events.push({ type: 'delta-gap', bytes: 0, at: Date.now(), msg });
          }
        } else {
          if (typeof msg.version === 'number') c.version = msg.version;
          if (typeof msg.hash === 'string') c.hash = msg.hash;
        }
      }
    });
  });
}

async function waitEvent(c: Client, type: string, afterAt: number, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ev = c.events.find((e) => e.type === type && e.at >= afterAt);
    if (ev) return ev;
    await sleep(100);
  }
  return null;
}

function audioChunk(seq: number): string {
  const buf = Buffer.alloc(1600, 0x55);
  buf.write(`t=${Date.now()};s=${seq};`, 0, 'utf8');
  return buf.toString('base64');
}

async function main() {
  pureUnits();
  const dataDir = path.join(root, 'data');
  const stash = path.join(root, 'data.slice32-stash');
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

    for (let base = 0; base < N; base += 20) {
      const regs = await Promise.all(Array.from({ length: 20 }, (_, k) => {
        const i = base + k;
        return api('POST', '/api/auth/register', undefined, {
          name: `حمل32 ${i + 1}`, email: `load32-${i}@slice32.test`, password: 'load-pass-123456',
        });
      }));
      regs.forEach((reg, k) => {
        const i = base + k;
        if (!reg.json.token) throw new Error(`register ${i} failed: ${JSON.stringify(reg.json)}`);
        clients.push({
          idx: i, room: Math.floor(i / PER_ROOM), id: String(reg.json.user.id),
          token: reg.json.token, delta: i % 2 === 1, ws: null,
          audio: new Map(), audioDup: 0, latencies: [],
          stateFrames: 0, stateBytes: 0, deltaFrames: 0, deltaBytes: 0,
          fullFrames: 0, roomMessages: 0,
          baseState: null, sectionHashes: {}, version: 0, hash: '', events: [],
        });
      });
    }
    check('40 accounts registered (20 legacy + 20 delta)', clients.length === 40);
    await Promise.all(clients.map((c) =>
      api('POST', `/api/admin/users/${c.id}/grant`, ownerToken, { deltaGold: 20_000_000 })));

    const roomIds: string[] = [];
    for (let r = 0; r < ROOMS; r++) {
      const members = clients.slice(r * PER_ROOM, (r + 1) * PER_ROOM);
      const roomRes = await api('POST', '/api/rooms/create', members[0].token, { title: `غرفة حمل32 ${r + 1}` });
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
    check('4 rooms created, 40 seated (10/room, mixed legacy/delta)', roomIds.length === 4);

    await Promise.all(clients.map((c) => connectWs(c)));
    for (const c of clients) c.ws!.send(JSON.stringify({ type: 'voice:watch', roomId: roomIds[c.room] }));
    await sleep(1200);
    const legacy0 = clients.find((c) => !c.delta)!;
    const delta0 = clients.find((c) => c.delta)!;
    check('legacy initial frame is full without version/sectionHashes',
      legacy0.events.some((e) => e.type === 'state:sync' && e.msg.version === undefined && e.msg.sectionHashes === undefined));
    check('delta initial frame is full with version + sectionHashes (baseline)',
      delta0.events.some((e) => e.type === 'state:sync' && typeof e.msg.version === 'number' && e.msg.sectionHashes) &&
      Boolean(delta0.baseState) && Object.keys(delta0.sectionHashes).length > 50,
      `hashes=${Object.keys(delta0.sectionHashes).length}`);

    // ── One mutation: legacy gets full, delta gets sections only ──────
    const t0 = Date.now();
    await api('POST', `/api/rooms/${roomIds[0]}/message`, clients[0].token, { text: 'رسالة دلتا أولى' });
    const deltaEv = await waitEvent(delta0, 'state:delta', t0, 9000);
    const legacyEv = await waitEvent(legacy0, 'state:sync', t0, 9000);
    check('mutation broadcast: delta client got state:delta, legacy got full state:sync',
      Boolean(deltaEv) && Boolean(legacyEv),
      `delta=${deltaEv?.type} legacy=${legacyEv?.type}`);
    if (deltaEv && legacyEv) {
      metrics.singleMutation = { deltaBytes: deltaEv.bytes, legacyBytes: legacyEv.bytes };
      check('single-mutation delta is far smaller than full frame',
        deltaEv.bytes < legacyEv.bytes * 0.5,
        `delta=${deltaEv.bytes} legacy=${legacyEv.bytes}`);
      check('delta sections do not include untouched user records wholesale',
        Object.keys(deltaEv.msg.sections).length < 30,
        `sections=${Object.keys(deltaEv.msg.sections).length}`);
    }

    // ── Reconnect delta from stored hashes ────────────────────────────
    const recon = clients.find((c) => c.delta && c.room === 1)!;
    const reconVersionBefore = recon.version;
    recon.ws?.close();
    await sleep(600);
    await api('POST', `/api/rooms/${roomIds[1]}/message`, clients[PER_ROOM].token, { text: 'أثناء الانقطاع' });
    await sleep(600);
    const tRecon = Date.now();
    recon.events = recon.events.filter((e) => e.at < tRecon);
    await connectWs(recon, true);
    recon.ws!.send(JSON.stringify({ type: 'voice:watch', roomId: roomIds[recon.room] }));
    const reconEv = await waitEvent(recon, 'state:delta', tRecon, 6000);
    check('reconnect answered with state:delta (baseVersion 0), not full',
      Boolean(reconEv) && reconEv!.msg.baseVersion === 0,
      `ev=${reconEv?.type} base=${reconEv?.msg.baseVersion} versionBefore=${reconVersionBefore}`);

    // ── Bogus hashes / invalid hashes / forceFull all fall back ───────
    // Bogus/invalid hashes are judged on a fresh socket: with a live
    // baseline the server rightly ignores client-supplied hashes.
    const bogus: Record<string, string> = {};
    for (const k of Object.keys(recon.sectionHashes)) bogus[k] = 'b'.repeat(24);
    recon.ws?.close();
    await sleep(500);
    let tAsk = Date.now();
    await connectWs(recon, true, bogus);
    recon.ws!.send(JSON.stringify({ type: 'voice:watch', roomId: roomIds[recon.room] }));
    const bogusEv = await waitEvent(recon, 'state:sync', tAsk, 6000);
    check('bogus section hashes fall back to full (delta not smaller)',
      Boolean(bogusEv) && bogusEv!.msg.state !== undefined);
    recon.ws?.close();
    await sleep(500);
    tAsk = Date.now();
    await connectWs(recon, true, { x: 'bad' });
    recon.ws!.send(JSON.stringify({ type: 'voice:watch', roomId: roomIds[recon.room] }));
    const invalidEv = await waitEvent(recon, 'state:sync', tAsk, 6000);
    check('invalid knownSections falls back to full', Boolean(invalidEv));
    tAsk = Date.now();
    recon.ws!.send(JSON.stringify({ type: 'state:request', delta: true, forceFull: true }));
    const forceEv = await waitEvent(recon, 'state:sync', tAsk, 6000);
    check('forceFull returns full snapshot (gap recovery path)', Boolean(forceEv));

    // ── Comparative load: voice + chat + gifts ────────────────────────
    await sleep(3500); // let coalesced broadcasts settle
    for (const c of clients) {
      c.stateFrames = 0; c.stateBytes = 0; c.deltaFrames = 0; c.deltaBytes = 0;
      c.fullFrames = 0; c.roomMessages = 0; c.latencies = []; c.audio.clear(); c.audioDup = 0;
      c.events = [];
    }
    const SPEAKERS_PER_ROOM = 4;
    const SECONDS = 6;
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
          { text: `رسالة حمل32 ${c.idx}-${k}` }));
        await sleep(25);
      }
    }
    await Promise.all(senders);
    const msgResults = await Promise.all(msgPosts);
    check('160 room messages accepted during voice load',
      msgResults.every((r) => r.status === 200));

    const catalog = (await api('GET', '/api/gifts/catalog', clients[0].token)).json.catalog as any[];
    const gift = catalog.filter((g) => (g.category || '').toLowerCase() !== 'svip')
      .sort((a, b) => a.costGold - b.costGold)[0];
    const giftResults = await Promise.all(clients.map((c) =>
      api('POST', `/api/rooms/${roomIds[c.room]}/gift-send`, c.token, {
        giftId: gift.id,
        recipientId: clients[c.room * PER_ROOM].id,
        quantity: 1,
        clientMessageId: `slice32-gift-${c.idx}`,
      })));
    check('40 concurrent gifts ok', giftResults.every((r) => r.json.ok === true),
      JSON.stringify(giftResults.filter((r) => !r.json.ok).slice(0, 2).map((r) => r.json)));
    await sleep(4500); // final coalesced broadcasts land
    const loadMs = Date.now() - loadStart;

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
    const legacyClients = clients.filter((c) => !c.delta);
    const deltaClients = clients.filter((c) => c.delta);
    const sum = (list: Client[], f: (c: Client) => number) => list.reduce((a, c) => a + f(c), 0);
    const legacyBytesPer = sum(legacyClients, (c) => c.stateBytes) / legacyClients.length;
    const deltaBytesPer = sum(deltaClients, (c) => c.stateBytes) / deltaClients.length;
    metrics.load = {
      clients: N, rooms: ROOMS, speakers: speakers.length, seconds: SECONDS, loadMs,
      voiceExpected: expectedTotal, voiceReceived: receivedTotal,
      lossPct: Number((((expectedTotal - receivedTotal) / expectedTotal) * 100).toFixed(3)),
      duplicates: sum(clients, (c) => c.audioDup), crossRoomLeaks,
      latencyMs: {
        avg: Math.round(allLat.reduce((a, b) => a + b, 0) / Math.max(1, allLat.length)),
        p50: pct(50), p95: pct(95), max: allLat[allLat.length - 1] || 0,
      },
      legacy: {
        framesPerClient: sum(legacyClients, (c) => c.stateFrames) / legacyClients.length,
        bytesPerClient: Math.round(legacyBytesPer),
      },
      delta: {
        framesPerClient: sum(deltaClients, (c) => c.stateFrames) / deltaClients.length,
        bytesPerClient: Math.round(deltaBytesPer),
        deltaFramesPerClient: sum(deltaClients, (c) => c.deltaFrames) / deltaClients.length,
        fullFramesPerClient: sum(deltaClients, (c) => c.fullFrames) / deltaClients.length,
      },
      stateBytesReductionPct: Number((100 * (1 - deltaBytesPer / legacyBytesPer)).toFixed(1)),
      roomMessageFrames: sum(clients, (c) => c.roomMessages),
      deltaGaps: sum(deltaClients, (c) => c.events.filter((e) => e.type === 'delta-gap').length),
    };
    console.log('  load metrics:', JSON.stringify(metrics.load));
    check('voice delivery loss < 1% under delta load', (metrics.load as any).lossPct < 1);
    check('no duplicate audio, no cross-room leaks',
      (metrics.load as any).duplicates === 0 && crossRoomLeaks === 0);
    check('voice latency p95 < 250ms locally', (metrics.load as any).latencyMs.p95 < 250,
      String((metrics.load as any).latencyMs.p95));
    check('delta clients received state:delta frames during load',
      (metrics.load as any).delta.deltaFramesPerClient >= 1,
      String((metrics.load as any).delta.deltaFramesPerClient));
    check('delta state bytes per client < 50% of legacy (same load)',
      deltaBytesPer < legacyBytesPer * 0.5,
      `delta=${Math.round(deltaBytesPer)} legacy=${Math.round(legacyBytesPer)}`);
    check('no delta version gaps during load', (metrics.load as any).deltaGaps === 0);

    // ── Reconstruction correctness for every delta client ─────────────
    let reconOk = 0;
    const reconBad: string[] = [];
    for (const c of deltaClients) {
      const snapshot = c.baseState ? structuredClone(c.baseState) : null;
      const tAsk2 = Date.now();
      c.ws!.send(JSON.stringify({ type: 'state:request', delta: true, forceFull: true }));
      const ev = await waitEvent(c, 'state:sync', tAsk2, 6000);
      if (snapshot && ev && canonical(snapshot) === canonical(ev.msg.state)) reconOk++;
      else {
        const a = snapshot || {};
        const b = ev?.msg.state || {};
        const diffKeys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
          .filter((k) => canonical((a as any)[k]) !== canonical((b as any)[k]));
        reconBad.push(`${c.idx}:${diffKeys.join(',')}`);
      }
    }
    metrics.reconstruction = { ok: reconOk, of: deltaClients.length, bad: reconBad };
    check('every delta client reconstruction deep-equals forceFull snapshot',
      reconOk === deltaClients.length, reconBad.join(' | '));

    const errLines = serverLog.split('\n').filter((l) => /error|exception|unhandled/i.test(l) && !/errorCode|EMAIL_OTP/.test(l));
    metrics.serverErrorLines = errLines.slice(0, 10);
    check('no server errors in log', errLines.length === 0, errLines.slice(0, 5).join(' | '));
    console.log('  metrics:', JSON.stringify(metrics, null, 1));
  } finally {
    for (const c of clients) { try { c.ws?.close(); } catch { /* gone */ } }
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (hadData) fs.renameSync(stash, dataDir);
    if (hashBefore) {
      const hashAfter = crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(dataDir, 'riyadh-chat-db.json'))).digest('hex');
      check('local data/ restored byte-for-byte', hashAfter === hashBefore);
    }
  }
  console.log(`\nSlice 32: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
