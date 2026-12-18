// Slice 35 verification: message-list array-append patches (delta=2).
// Pure: append/sliding-window detection, exact reconstruction,
// fallbacks (edit/delete/clear/reorder/>64/no baseline/non-messages),
// strict atomic validation, baseline derivation, byte simulation
// vs slice-34 whole-field patches.
// Live: patch vs delta=1 vs legacy on the same broadcast, privacy
// (locked room/family/DM/PII), family append for members only,
// reconstruction equals forceFull, reconnect whole-once then append.
// Run: bun x tsx scripts/slice35-test.ts
// Uses a throwaway data/ dir; the original is restored afterwards.
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import {
  applyStateDeltaWithPatches,
  itemSectionKey,
  validateRecordPatches,
} from '../src/utils/stateDelta.ts';
import {
  arrayBaselinesOfRecord,
  buildRecordPatches,
  computeBaselineArrayBaselines,
  computeBaselineFieldHashes,
  diffFromSectionHashes,
  serializeStateSections,
  type SectionArrayBaselines,
  type SectionFieldHashes,
  type SectionHashes,
} from '../server/stateDelta.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3235;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice35.test';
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
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
      : val
  );

function msg(id: string, text = 'رسالة طويلة '.repeat(8)) {
  return { id, text, senderId: '1001', senderName: 'رياض', type: 'chat', timestamp: 'الآن' };
}
function bigRoom(id: string, messages: unknown[], over: Record<string, unknown> = {}) {
  return {
    id, title: 'غرفة كبيرة ' + id, description: 'وصف طويل '.repeat(20),
    heat: 10, ownerId: '1001', isLocked: false,
    seats: Array.from({ length: 20 }, (_, s) => ({ seatNumber: s + 1, userId: s < 3 ? '100' + s : null, isMuted: false })),
    messages, ...over,
  };
}

interface Baseline {
  hashes: SectionHashes;
  fieldHashes: SectionFieldHashes;
  arrayBaselines: SectionArrayBaselines;
}
function baselineOf(state: Record<string, unknown>): Baseline {
  const ser = serializeStateSections(state, undefined, true);
  return {
    hashes: ser.hashes,
    fieldHashes: computeBaselineFieldHashes({
      sections: ser.sections, hashes: ser.hashes,
      sectionLengths: ser.sectionLengths, source: 'fragment',
    }),
    arrayBaselines: computeBaselineArrayBaselines({
      sections: ser.sections, hashes: ser.hashes,
      sectionLengths: ser.sectionLengths, source: 'fragment',
    }),
  };
}
function deltaOf(base: Baseline, state: Record<string, unknown>, withAppend = true) {
  const ser = serializeStateSections(state, undefined, true);
  const diff = diffFromSectionHashes(base.hashes, ser.sections, ser.hashes);
  const built = buildRecordPatches(
    base.fieldHashes, diff.changed, ser.sectionLengths, undefined,
    withAppend ? base.arrayBaselines : undefined
  );
  const nextBase: Baseline = {
    hashes: ser.hashes,
    fieldHashes: computeBaselineFieldHashes({
      sections: ser.sections, hashes: ser.hashes,
      sectionLengths: ser.sectionLengths, source: 'object',
      prevHashes: base.hashes, prevFieldHashes: base.fieldHashes,
      patches: built.patches,
    }),
    arrayBaselines: computeBaselineArrayBaselines({
      sections: ser.sections, hashes: ser.hashes,
      sectionLengths: ser.sectionLengths, source: 'object',
      prevHashes: base.hashes, prevArrayBaselines: base.arrayBaselines,
      patches: built.patches,
    }),
  };
  return { ser, diff, built, nextBase };
}

function pureUnits() {
  const roomKey = itemSectionKey('rooms', 'room-1');
  const msgs31 = Array.from({ length: 31 }, (_, m) => msg(`m${m}`));
  const state1: Record<string, unknown> = {
    rooms: [bigRoom('room-1', msgs31), bigRoom('room-2', [msg('a')])],
    families: [{
      id: 'fam-1', name: 'عائلة كبيرة', description: 'وصف '.repeat(30),
      messages: Array.from({ length: 200 }, (_, m) => msg(`f${m}`, 'دردشة عائلة '.repeat(4))),
      members: [{ userId: '1001', role: 'owner' }],
    }],
  };
  const base1 = baselineOf(state1);
  check('array baseline keeps item hashes only (no message text)',
    base1.arrayBaselines[roomKey]?.messages.itemHashes.length === 31 &&
    !JSON.stringify(base1.arrayBaselines).includes('رسالة طويلة'));

  // Sliding window: cap 31, one new message => drop 1, append 1.
  const state2 = {
    ...state1,
    rooms: [bigRoom('room-1', [...msgs31.slice(-30), msg('m31', 'رسالة جديدة كلياً')]),
      bigRoom('room-2', [msg('a')])],
  };
  const d2 = deltaOf(base1, state2);
  const p2 = d2.built.patches[roomKey];
  check('sliding-window append travels as append{drop:1,items:[new]} only',
    Boolean(p2?.append?.messages) && p2!.append!.messages.drop === 1 &&
    p2!.append!.messages.items.length === 1 &&
    (p2!.append!.messages.items[0] as any).id === 'm31' &&
    !('messages' in p2!.set) && !(roomKey in d2.built.sections),
    canonical(p2));
  const merged2 = applyStateDeltaWithPatches(state1, d2.built.sections, d2.diff.removed, d2.built.patches);
  check('append application reconstructs exactly, base unmutated',
    merged2 !== null && canonical(merged2) === canonical(state2) &&
    ((state1.rooms as any[])[0].messages as any[]).length === 31 &&
    ((state1.rooms as any[])[0].messages as any[])[0].id === 'm0');

  // Derived baseline equals fresh baseline; chained append works.
  const fresh2 = baselineOf(state2);
  check('derived field+array baselines equal fresh baselines after append',
    canonical(d2.nextBase.fieldHashes[roomKey]) === canonical(fresh2.fieldHashes[roomKey]) &&
    canonical(d2.nextBase.arrayBaselines[roomKey]) === canonical(fresh2.arrayBaselines[roomKey]));
  const state3 = {
    ...state2,
    rooms: [bigRoom('room-1', [...(state2.rooms[0].messages as any[]).slice(-30), msg('m32')]),
      bigRoom('room-2', [msg('a')])],
  };
  const d3 = deltaOf(d2.nextBase, state3);
  check('chained append after derived baseline (drop 1, m32)',
    d3.built.patches[roomKey]?.append?.messages.drop === 1 &&
    (d3.built.patches[roomKey]?.append?.messages.items[0] as any)?.id === 'm32');

  // Pure growth (no drop) + simultaneous small field change.
  const grow1 = { rooms: [bigRoom('room-1', msgs31.slice(0, 10))] };
  const growBase = baselineOf(grow1);
  const grow2 = { rooms: [bigRoom('room-1', [...msgs31.slice(0, 10), msg('g1'), msg('g2')], { heat: 99 })] };
  const dGrow = deltaOf(growBase, grow2);
  check('pure growth append{drop:0,items:2} combined with set{heat}',
    dGrow.built.patches[roomKey]?.append?.messages.drop === 0 &&
    dGrow.built.patches[roomKey]?.append?.messages.items.length === 2 &&
    dGrow.built.patches[roomKey]?.set.heat === 99);

  // Family cap 200 sliding window.
  const famKey = itemSectionKey('families', 'fam-1');
  const famMsgs = (state1.families as any[])[0].messages as any[];
  const stateFam = {
    ...state1,
    families: [{ ...(state1.families as any[])[0],
      messages: [...famMsgs.slice(-199), msg('f200', 'رسالة عائلة جديدة')] }],
  };
  const dFam = deltaOf(base1, stateFam);
  check('family 200-cap append{drop:1,items:1}',
    dFam.built.patches[famKey]?.append?.messages.drop === 1 &&
    (dFam.built.patches[famKey]?.append?.messages.items[0] as any)?.id === 'f200');

  // Fallbacks: whole field in set (or whole record), never append.
  const edited = msgs31.map((m, i) => (i === 5 ? { ...m, text: 'نص معدّل' } : m));
  const dEdit = deltaOf(base1, { ...state1, rooms: [bigRoom('room-1', edited), bigRoom('room-2', [msg('a')])] });
  check('edited existing message => no append (whole field/record travels)',
    !dEdit.built.patches[roomKey]?.append &&
    (Array.isArray(dEdit.built.patches[roomKey]?.set.messages) || roomKey in dEdit.built.sections));
  const deleted = msgs31.filter((m) => m.id !== 'm5');
  const dDel = deltaOf(base1, { ...state1, rooms: [bigRoom('room-1', deleted), bigRoom('room-2', [msg('a')])] });
  check('deleted message (moderation filter) => no append',
    !dDel.built.patches[roomKey]?.append);
  const cleared = [msg('clr-1', 'تم مسح الدردشة')];
  const dClear = deltaOf(base1, { ...state1, rooms: [bigRoom('room-1', cleared), bigRoom('room-2', [msg('a')])] });
  check('cleared chat => no append', !dClear.built.patches[roomKey]?.append);
  const reordered = [...msgs31].reverse();
  const dRe = deltaOf(base1, { ...state1, rooms: [bigRoom('room-1', reordered), bigRoom('room-2', [msg('a')])] });
  check('reordered messages => no append', !dRe.built.patches[roomKey]?.append);
  const many = [...msgs31.slice(-30), ...Array.from({ length: 70 }, (_, i) => msg(`bulk${i}`))];
  const dMany = deltaOf(base1, { ...state1, rooms: [bigRoom('room-1', many), bigRoom('room-2', [msg('a')])] });
  check('>64 new items => no append', !dMany.built.patches[roomKey]?.append);
  const dNoBase = deltaOf(base1, state2, false);
  check('no array baseline (reconnect) => slice-34 behaviour, no append',
    !dNoBase.built.patches[roomKey]?.append &&
    (Array.isArray(dNoBase.built.patches[roomKey]?.set.messages) || roomKey in dNoBase.built.sections));
  const emptyBase = baselineOf({ rooms: [bigRoom('room-1', [])] });
  const dEmpty = deltaOf(emptyBase, { rooms: [bigRoom('room-1', [msg('first')])] });
  check('empty messages baseline => first fill travels whole field, no append',
    !dEmpty.built.patches[roomKey]?.append);
  check('non-messages arrays never append-baselined (seats)',
    arrayBaselinesOfRecord(bigRoom('room-1', msgs31))?.seats === undefined);
  const dType = deltaOf(base1, {
    ...state1,
    rooms: [bigRoom('room-1', 'ليست مصفوفة' as unknown as unknown[]), bigRoom('room-2', [msg('a')])],
  });
  check('messages type change => no append', !dType.built.patches[roomKey]?.append);

  // Strict atomic client validation for append ops.
  const baseState = JSON.parse(JSON.stringify(state1)) as Record<string, unknown>;
  const baseCanon = canonical(baseState);
  const goodHash = 'a'.repeat(24);
  const invalid: Array<[string, unknown]> = [
    ['append drop negative', { [roomKey]: { set: {}, append: { messages: { drop: -1, items: [msg('x')], hash: goodHash } } } }],
    ['append drop fractional', { [roomKey]: { set: {}, append: { messages: { drop: 1.5, items: [msg('x')], hash: goodHash } } } }],
    ['append drop beyond base length', { [roomKey]: { set: {}, append: { messages: { drop: 99, items: [msg('x')], hash: goodHash } } } }],
    ['append items empty', { [roomKey]: { set: {}, append: { messages: { drop: 0, items: [], hash: goodHash } } } }],
    ['append items >64', { [roomKey]: { set: {}, append: { messages: { drop: 0, items: Array.from({ length: 65 }, (_, i) => msg('y' + i)), hash: goodHash } } } }],
    ['append hash malformed', { [roomKey]: { set: {}, append: { messages: { drop: 0, items: [msg('x')], hash: 'zz' } } } }],
    ['append extra key', { [roomKey]: { set: {}, append: { messages: { drop: 0, items: [msg('x')], hash: goodHash, evil: 1 } } } }],
    ['append overlaps set', { [roomKey]: { set: { messages: [] }, append: { messages: { drop: 0, items: [msg('x')], hash: goodHash } } } }],
    ['append overlaps del', { [roomKey]: { set: {}, del: ['messages'], append: { messages: { drop: 0, items: [msg('x')], hash: goodHash } } } }],
    ['append dangerous item key', JSON.parse(`{"${roomKey.replace(/"/g, '\\"')}":{"set":{},"append":{"messages":{"drop":0,"items":[{"__proto__":{"polluted":1}}],"hash":"${goodHash}"}}}}`)],
    ['append on id field', { [roomKey]: { set: {}, append: { id: { drop: 0, items: ['x'], hash: goodHash } } } }],
    ['append target field not array in base', { [roomKey]: { set: {}, append: { title: { drop: 0, items: ['x'], hash: goodHash } } } }],
    ['append not an object', { [roomKey]: { set: {}, append: [1] } }],
  ];
  let allRejected = true;
  for (const [name, patches] of invalid) {
    if (applyStateDeltaWithPatches(baseState, {}, [], patches) !== null) {
      allRejected = false; console.log(`    not rejected: ${name}`);
    }
  }
  check(`invalid append batches rejected atomically (${invalid.length} cases)`, allRejected);
  check('base untouched and prototype unpolluted after append rejections',
    canonical(baseState) === baseCanon && ({} as any).polluted === undefined);
  check('validateRecordPatches accepts a clean append batch',
    validateRecordPatches({
      [roomKey]: { set: {}, append: { messages: { drop: 1, items: [msg('x')], hash: goodHash } } },
    }) !== null);

  // Byte simulation: 20 broadcasts, 65 rooms, message appends.
  // Before = slice 34 (whole messages field), after = append patch.
  const rooms = Array.from({ length: 65 }, (_, i) =>
    bigRoom('room-' + i, Array.from({ length: 31 }, (_, m) => msg(`r${i}-m${m}`))));
  let simState: Record<string, unknown> = { rooms };
  let simBase = baselineOf(simState);
  let bytesBefore = 0;
  let bytesAfter = 0;
  let appendCount = 0;
  for (let round = 0; round < 20; round++) {
    const nextRooms = (simState.rooms as any[]).map((r, i) =>
      i % 13 === round % 13
        ? { ...r, heat: r.heat + 1,
            messages: [...r.messages.slice(-30), msg(`x${round}-${i}`, 'رسالة جديدة '.repeat(6))] }
        : r);
    simState = { rooms: nextRooms };
    const before = deltaOf(simBase, simState, false);
    const after = deltaOf(simBase, simState, true);
    bytesBefore += Buffer.byteLength(JSON.stringify({
      sections: before.built.sections, patches: before.built.patches, removed: before.diff.removed,
    }));
    bytesAfter += Buffer.byteLength(JSON.stringify({
      sections: after.built.sections, patches: after.built.patches, removed: after.diff.removed,
    }));
    appendCount += Object.values(after.built.patches).filter((p) => p.append).length;
    simBase = after.nextBase;
  }
  metrics.simMessageAppends = {
    slice34Bytes: bytesBefore, slice35Bytes: bytesAfter, appendCount,
    reductionPct: Math.round((1 - bytesAfter / bytesBefore) * 1000) / 10,
  };
  check('20-broadcast message-append simulation: append patches cut bytes >70% vs slice 34',
    bytesAfter < bytesBefore * 0.3 && appendCount >= 90,
    JSON.stringify(metrics.simMessageAppends));

  // Single frame measurement.
  const frameBefore = JSON.stringify({ sections: dNoBase.built.sections, patches: dNoBase.built.patches });
  const frameAfter = JSON.stringify({ sections: d2.built.sections, patches: d2.built.patches });
  metrics.singleAppend = {
    slice34Bytes: Buffer.byteLength(frameBefore),
    slice35Bytes: Buffer.byteLength(frameAfter),
  };
  check('single sliding-window append frame far smaller than slice-34 frame',
    Buffer.byteLength(frameAfter) < Buffer.byteLength(frameBefore) * 0.25,
    JSON.stringify(metrics.singleAppend));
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
    PORT: String(PORT), NODE_ENV: 'development',
    PRIMARY_ADMIN_EMAIL: OWNER_EMAIL, PRIMARY_ADMIN_PASSWORD: OWNER_PASS,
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
  name: string; id: string; token: string; level: 0 | 1 | 2;
  ws: WebSocket | null;
  baseState: Record<string, any> | null;
  sectionHashes: Record<string, string>;
  version: number; hash: string; gaps: number;
  rawFrames: string[];
  events: Array<{ type: string; msg: any; bytes: number }>;
}

function connectWs(c: Client, reconnect = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const deltaParam = c.level === 2 ? '&delta=2' : c.level === 1 ? '&delta=1' : '';
    const url = `ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(c.token)}${deltaParam}`;
    const ws = new WebSocket(url);
    c.ws = ws;
    const to = setTimeout(() => reject(new Error(`ws timeout ${c.name}`)), 15000);
    ws.on('open', () => {
      clearTimeout(to);
      if (c.level > 0) {
        c.version = 0;
        ws.send(JSON.stringify({ type: 'auth', token: c.token }));
        ws.send(JSON.stringify({
          type: 'state:request', delta: true,
          ...(c.level === 2 ? { deltaLevel: 2 } : {}),
          ...(reconnect && c.baseState
            ? { knownHash: c.hash || undefined, knownSections: c.sectionHashes }
            : {}),
        }));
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
      c.events.push({ type: msg.type, msg, bytes: Buffer.byteLength(text) });
      if (msg.type === 'state:sync') {
        c.baseState = msg.state;
        if (msg.sectionHashes) c.sectionHashes = msg.sectionHashes;
        if (typeof msg.version === 'number') c.version = msg.version;
        if (typeof msg.hash === 'string') c.hash = msg.hash;
      } else if (msg.type === 'state:delta') {
        const merged = c.baseState && msg.baseVersion === c.version
          ? applyStateDeltaWithPatches(c.baseState, msg.sections, msg.removed || [], msg.patches)
          : null;
        if (merged) {
          c.baseState = merged;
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
  const stash = path.join(root, 'data.slice35-stash');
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

    const mk = async (name: string, level: 0 | 1 | 2): Promise<Client> => {
      const reg = await api('POST', '/api/auth/register', undefined, {
        name, email: `${name}@slice35.test`, password: 'slice35-pass-123',
      });
      if (!reg.json.token) throw new Error(`register ${name}: ${JSON.stringify(reg.json)}`);
      const c: Client = {
        name, id: String(reg.json.user.id), token: reg.json.token, level,
        ws: null, baseState: null, sectionHashes: {}, version: 0, hash: '',
        gaps: 0, rawFrames: [], events: [],
      };
      clients.push(c);
      return c;
    };
    const owner: Client = {
      name: 'owner', id: '900', token: ownerToken, level: 2,
      ws: null, baseState: null, sectionHashes: {}, version: 0, hash: '',
      gaps: 0, rawFrames: [], events: [],
    };
    clients.push(owner);
    const a = await mk('alpha35', 2);
    const b = await mk('bravo35', 2);      // locked insider + family member
    const cOut = await mk('charlie35', 2); // patch outsider
    const dDelta1 = await mk('delta35', 1);
    const eLegacy = await mk('echo35', 0);

    // Locked room + family secrets (privacy), public room at cap.
    const roomRes = await api('POST', '/api/rooms/create', a.token, { title: 'غرفة خصوصية 35' });
    const roomId = roomRes.json.room.id as string;
    await api('POST', `/api/rooms/${roomId}/message`, a.token, { text: 'سر-الغرفة-المقفلة-35' });
    await api('PATCH', `/api/rooms/${roomId}/settings`, a.token, { password: 'room-pass-35' });
    await api('POST', `/api/rooms/${roomId}/join`, b.token, { password: 'room-pass-35' });

    const pubRes = await api('POST', '/api/rooms/create', a.token, { title: 'مجلس عام 35' });
    const pubId = pubRes.json.room.id as string;
    for (let i = 0; i < 31; i++) {
      await api('POST', `/api/rooms/${pubId}/message`, a.token,
        { text: `رسالة عامة رقم ${i} ` + 'كلام طويل '.repeat(12) });
    }
    await api('PATCH', `/api/rooms/${pubId}/settings`, a.token,
      { description: 'وصف المجلس العام '.repeat(6), welcomeMessage: 'أهلاً بكم في المجلس' });

    const famRes = await api('POST', '/api/families', a.token,
      { name: 'عائلة 35', description: 'اختبار '.repeat(20), icon: '🦅', color: 'amber', requiresApproval: false });
    const famId = famRes.json.family.id as string;
    await api('POST', `/api/families/${famId}/join`, b.token, {});
    for (let i = 0; i < 8; i++) {
      await api('POST', `/api/families/${famId}/messages`, a.token,
        { text: `سر-دردشة-العائلة-35-${i} ` + 'كلام عائلي '.repeat(10) });
    }
    await api('POST', '/api/messages', a.token, { recipientId: b.id, text: 'سر-رسالة-خاصة-35' });

    for (const cl of clients) await connectWs(cl);
    await sleep(2000);

    const stateOf = (cl: Client) => cl.baseState as Record<string, any>;
    const roomOf = (cl: Client, id: string) => (stateOf(cl).rooms as any[]).find((r) => r.id === id);
    const famOf = (cl: Client) => (stateOf(cl).families as any[]).find((f) => f.id === famId);
    check('all clients hold state, no delta gaps',
      clients.every((cl) => cl.baseState && cl.gaps === 0),
      clients.map((cl) => `${cl.name}:${Boolean(cl.baseState)}/${cl.gaps}`).join(' '));
    check('public room at sliding cap before append (31 messages)',
      roomOf(cOut, pubId).messages.length === 31,
      `len=${roomOf(cOut, pubId).messages.length}`);

    // Live append: one new public-room message at cap.
    const pubKey = itemSectionKey('rooms', pubId);
    const marks = new Map(clients.map((cl) => [cl.name, cl.events.length]));
    await api('POST', `/api/rooms/${pubId}/message`, a.token,
      { text: 'رسالة الإلحاق الحية 35 ' + 'جديد '.repeat(10) });
    await sleep(4000);
    const since = (cl: Client) => cl.events.slice(marks.get(cl.name));
    const cAppendEv = since(cOut).find((ev) =>
      ev.type === 'state:delta' && ev.msg.patches?.[pubKey]?.append?.messages);
    const dWholeEv = since(dDelta1).find((ev) =>
      ev.type === 'state:delta' && ev.msg.sections?.[pubKey]);
    check('patch client receives append{drop:1,items:[new]} for capped room',
      Boolean(cAppendEv) &&
      cAppendEv!.msg.patches[pubKey].append.messages.drop === 1 &&
      cAppendEv!.msg.patches[pubKey].append.messages.items.length === 1 &&
      String(cAppendEv!.msg.patches[pubKey].append.messages.items[0].text).includes('رسالة الإلحاق الحية 35') &&
      !('messages' in cAppendEv!.msg.patches[pubKey].set) &&
      !(pubKey in (cAppendEv!.msg.sections ?? {})),
      `cEvents=${since(cOut).map((e) => e.type).join(',')}`);
    check('delta=1 client receives whole room section, never patches/append',
      Boolean(dWholeEv) && Array.isArray(dWholeEv!.msg.sections[pubKey].messages) &&
      dWholeEv!.msg.patches === undefined &&
      !dDelta1.rawFrames.join('').includes('"append"'));
    check('legacy client never receives patches/append',
      !eLegacy.rawFrames.join('').includes('"patches"') &&
      !eLegacy.rawFrames.join('').includes('"append"'));
    check('appended state correct: cap kept, newest last, gaps 0',
      roomOf(cOut, pubId).messages.length === 31 &&
      String(roomOf(cOut, pubId).messages.at(-1).text).includes('رسالة الإلحاق الحية 35') &&
      cOut.gaps === 0 && b.gaps === 0 && owner.gaps === 0);
    if (cAppendEv && dWholeEv) {
      metrics.liveAppend = { patchFrameBytes: cAppendEv.bytes, delta1FrameBytes: dWholeEv.bytes };
      check('live append frame smaller than delta=1 frame for same broadcast',
        cAppendEv.bytes < dWholeEv.bytes, JSON.stringify(metrics.liveAppend));
    } else {
      check('live append frame smaller than delta=1 frame for same broadcast', false, 'missing events');
    }

    // Family append: member gets append, outsider gets nothing secret.
    const famKey = itemSectionKey('families', famId);
    const famMarks = new Map(clients.map((cl) => [cl.name, cl.events.length]));
    await api('POST', `/api/families/${famId}/messages`, a.token,
      { text: 'سر-إلحاق-عائلة-35 ' + 'جديد '.repeat(10) });
    await sleep(4000);
    const famSince = (cl: Client) => cl.events.slice(famMarks.get(cl.name));
    const bFamEv = famSince(b).find((ev) =>
      ev.type === 'state:delta' && ev.msg.patches?.[famKey]?.append?.messages);
    check('family member receives family append patch',
      Boolean(bFamEv) &&
      String(bFamEv!.msg.patches[famKey].append.messages.items[0].text).includes('سر-إلحاق-عائلة-35') &&
      JSON.stringify(famOf(b).messages).includes('سر-إلحاق-عائلة-35') &&
      b.gaps === 0,
      `bEvents=${famSince(b).map((e) => e.type).join(',')}`);
    check('privacy: locked/family/DM/PII secrets absent from outsider raw frames',
      [cOut, dDelta1, eLegacy].every((cl) =>
        !cl.rawFrames.join('').includes('سر-الغرفة-المقفلة-35') &&
        !cl.rawFrames.join('').includes('سر-دردشة-العائلة-35') &&
        !cl.rawFrames.join('').includes('سر-إلحاق-عائلة-35') &&
        !cl.rawFrames.join('').includes('سر-رسالة-خاصة-35') &&
        !cl.rawFrames.join('').includes('alpha35@slice35.test')) &&
      roomOf(cOut, roomId).messages.length === 0 &&
      famOf(cOut).messages.length === 0);

    // Reconstruction equals forceFull.
    const beforeFull = canonical(stateOf(cOut));
    cOut.ws!.send(JSON.stringify({ type: 'state:request', delta: true, deltaLevel: 2, forceFull: true }));
    await sleep(1500);
    check('append reconstruction matches forceFull snapshot (outsider)',
      canonical(stateOf(cOut)) === beforeFull && cOut.gaps === 0);

    // Reconnect: whole record once (no array baseline), then append resumes.
    cOut.ws!.close();
    await sleep(500);
    await api('POST', `/api/rooms/${pubId}/message`, a.token,
      { text: 'رسالة أثناء الانقطاع 35 ' + 'جديد '.repeat(10) });
    const reconMark = cOut.events.length;
    await connectWs(cOut, true);
    await sleep(2000);
    const reconEv = cOut.events.slice(reconMark).find((ev) => ev.type === 'state:delta' || ev.type === 'state:sync');
    check('reconnect delta: changed room whole/set, no append, state correct',
      Boolean(reconEv) && reconEv!.type === 'state:delta' && reconEv!.msg.baseVersion === 0 &&
      !reconEv!.msg.patches?.[pubKey]?.append &&
      String(roomOf(cOut, pubId).messages.at(-1).text).includes('رسالة أثناء الانقطاع 35') &&
      cOut.gaps === 0,
      `ev=${reconEv?.type} base=${reconEv?.msg.baseVersion} gaps=${cOut.gaps}`);
    const mark2 = cOut.events.length;
    await api('POST', `/api/rooms/${pubId}/message`, a.token,
      { text: 'رسالة استئناف الإلحاق 35 ' + 'جديد '.repeat(10) });
    await sleep(4000);
    const resumed = cOut.events.slice(mark2).find((ev) =>
      ev.type === 'state:delta' && ev.msg.patches?.[pubKey]?.append?.messages);
    check('append patches resume after reconnect baseline',
      Boolean(resumed) &&
      String(roomOf(cOut, pubId).messages.at(-1).text).includes('رسالة استئناف الإلحاق 35') &&
      cOut.gaps === 0);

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
  console.log(`\nslice35: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
