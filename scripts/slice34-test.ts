// Slice 34 verification: record field patches (delta=2 / deltaLevel:2).
// Pure: patch build/apply (change/add/delete/nested/type-change),
// strict atomic validation (dangerous keys, overlaps, bad shapes),
// no-patch fallbacks (small/new/removed/order/whole/not-smaller),
// baseline field-hash sources, byte + CPU before/after simulations.
// Live: patch client vs delta=1 vs legacy on the same broadcast,
// strict privacy (locked room/family/DM/PII/owner sections),
// reconnect without a field baseline sends whole records once,
// reconstruction equals forceFull, no version gaps.
// Run: bun x tsx scripts/slice34-test.ts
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
  buildRecordPatches,
  computeBaselineFieldHashes,
  createBroadcastSectionCache,
  diffFromSectionHashes,
  fieldHashesOfRecord,
  fragmentRecordFieldHashes,
  serializeStateSections,
  type SectionFieldHashes,
  type SectionHashes,
} from '../server/stateDelta.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3234;
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@slice34.test';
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

// ── Pure units ────────────────────────────────────────────────────────
function bigRoom(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: 'غرفة كبيرة ' + id,
    description: 'وصف طويل '.repeat(20),
    heat: 10,
    ownerId: '1001',
    isLocked: false,
    seats: Array.from({ length: 20 }, (_, s) => ({ seatNumber: s + 1, userId: s < 3 ? '100' + s : null, isMuted: false })),
    messages: Array.from({ length: 20 }, (_, m) => ({ id: `${id}-m${m}`, text: 'رسالة طويلة '.repeat(8), senderId: '1001' })),
    ...over,
  };
}
function bigUser(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, name: 'مستخدم ' + id, gold: 5000, diamonds: 12, level: 7,
    avatar: 'https://cdn.example/' + id + '.png',
    bio: 'نبذة شخصية طويلة '.repeat(12),
    followers: 321, following: 123, vipLevel: 2,
    ...over,
  };
}

interface Baseline { hashes: SectionHashes; fieldHashes: SectionFieldHashes }
function baselineOf(state: Record<string, unknown>): Baseline {
  const ser = serializeStateSections(state, undefined, true);
  return {
    hashes: ser.hashes,
    fieldHashes: computeBaselineFieldHashes({
      sections: ser.sections, hashes: ser.hashes,
      sectionLengths: ser.sectionLengths, source: 'fragment',
    }),
  };
}
function deltaOf(base: Baseline, state: Record<string, unknown>) {
  const ser = serializeStateSections(state, undefined, true);
  const diff = diffFromSectionHashes(base.hashes, ser.sections, ser.hashes);
  const built = buildRecordPatches(base.fieldHashes, diff.changed, ser.sectionLengths);
  return { ser, diff, built };
}

function pureUnits() {
  const roomKey = itemSectionKey('rooms', 'room-1');
  const state1: Record<string, unknown> = {
    rooms: [bigRoom('room-1'), bigRoom('room-2')],
    users: [bigUser('1001')],
    settings: { maintenance: false, announcement: 'أهلاً '.repeat(30) },
  };
  const base1 = baselineOf(state1);
  check('baseline keeps field hashes for large records only (hashes, no values)',
    Boolean(base1.fieldHashes[roomKey]?.heat) &&
    !JSON.stringify(base1.fieldHashes).includes('غرفة كبيرة'));

  // Small field change on a large record => patch with only that field.
  const state2 = { ...state1, rooms: [bigRoom('room-1', { heat: 11 }), bigRoom('room-2')] };
  const d2 = deltaOf(base1, state2);
  check('heat change travels as patch {heat} only, no whole section',
    canonical(d2.built.patches[roomKey]) === canonical({ set: { heat: 11 } }) &&
    !(roomKey in d2.built.sections));
  const merged2 = applyStateDeltaWithPatches(state1, d2.built.sections, d2.diff.removed, d2.built.patches);
  check('patch application reconstructs the new state exactly',
    merged2 !== null && canonical(merged2) === canonical(state2));
  check('base state not mutated by patch application',
    (state1.rooms as any[])[0].heat === 10);

  // Add + delete + nested-array + type-change fields in one patch.
  const room3 = bigRoom('room-1', { heat: 'ساخنة', welcomeMessage: 'مرحباً بالجميع' });
  delete (room3 as any).description;
  (room3.seats as any[])[0] = { seatNumber: 1, userId: '1009', isMuted: true };
  const state3 = { ...state1, rooms: [room3, bigRoom('room-2')] };
  const d3 = deltaOf(base1, state3);
  const p3 = d3.built.patches[roomKey];
  check('add/delete/type-change/nested: set carries whole field values, del names removed',
    Boolean(p3) && p3.set.heat === 'ساخنة' && p3.set.welcomeMessage === 'مرحباً بالجميع' &&
    Array.isArray(p3.set.seats) && (p3.set.seats as any[])[0].userId === '1009' &&
    canonical(p3.del) === canonical(['description']) && !('messages' in p3.set));
  const merged3 = applyStateDeltaWithPatches(state1, d3.built.sections, d3.diff.removed, d3.built.patches);
  check('add/delete/nested patch reconstructs exactly (deleted field gone)',
    merged3 !== null && canonical(merged3) === canonical(state3) &&
    !('description' in (merged3.rooms as any[])[0]));

  // Undefined-valued field reads as deletion (JSON semantics).
  const stateU = { ...state1, rooms: [bigRoom('room-1', { description: undefined }), bigRoom('room-2')] };
  const dU = deltaOf(base1, stateU);
  check('field becoming undefined travels as del, never as set',
    canonical(dU.built.patches[roomKey]?.del) === canonical(['description']) &&
    !('description' in (dU.built.patches[roomKey]?.set ?? {})));

  // No-patch fallbacks: whole record/section every time.
  const small1 = { users: [{ id: '1', gold: 1 }], rooms: [bigRoom('room-1')] };
  const smallBase = baselineOf(small1);
  const dSmall = deltaOf(smallBase, { users: [{ id: '1', gold: 2 }], rooms: [bigRoom('room-1')] });
  check('small record is never patched (whole section)',
    Object.keys(dSmall.built.patches).length === 0 &&
    itemSectionKey('users', '1') in dSmall.built.sections);
  const dNew = deltaOf(base1, { ...state1, rooms: [bigRoom('room-1'), bigRoom('room-2'), bigRoom('room-3')] });
  check('new record travels whole (no field baseline for it)',
    itemSectionKey('rooms', 'room-3') in dNew.built.sections &&
    !(itemSectionKey('rooms', 'room-3') in dNew.built.patches));
  const dRemoved = deltaOf(base1, { ...state1, rooms: [bigRoom('room-2')] });
  check('removed record travels as removed section, never a patch',
    dRemoved.diff.removed.includes(roomKey) && !(roomKey in dRemoved.built.patches));
  const dOrder = deltaOf(base1, { ...state1, rooms: [bigRoom('room-2'), bigRoom('room-1')] });
  check('order-only change patches nothing',
    Object.keys(dOrder.built.patches).length === 0 &&
    Object.keys(dOrder.built.sections).length === 1);
  const dWhole = deltaOf(base1, { ...state1, settings: { maintenance: true, announcement: 'x'.repeat(200) } });
  check('whole top-level section is never patched',
    Object.keys(dWhole.built.patches).length === 0 && '["settings"]' in dWhole.built.sections);
  const dType = deltaOf(base1, { ...state1, rooms: ['ليست سجلاً', bigRoom('room-2')] });
  check('record type change falls back to whole value',
    Object.keys(dType.built.patches).length === 0 && '["rooms"]' in dType.built.sections);
  const roomBig = bigRoom('room-1', {
    title: 'عنوان مختلف تماماً '.repeat(4),
    description: 'وصف آخر '.repeat(30),
    seats: Array.from({ length: 20 }, (_, s) => ({ seatNumber: s + 1, userId: '200' + s, isMuted: true, note: 'x'.repeat(30) })),
    messages: Array.from({ length: 20 }, (_, m) => ({ id: `n${m}`, text: 'نص مختلف '.repeat(10), senderId: '2002' })),
  });
  const dBig = deltaOf(base1, { ...state1, rooms: [roomBig, bigRoom('room-2')] });
  check('patch not clearly smaller than the record => whole record',
    !(roomKey in dBig.built.patches) && roomKey in dBig.built.sections);
  const evilRoom = JSON.parse(
    JSON.stringify(bigRoom('room-1')).replace('"heat":10', '"heat":10,"__proto__":{"x":1}')
  ) as Record<string, unknown>;
  check('record with dangerous own key is unpatchable (field hashes null)',
    fieldHashesOfRecord(evilRoom) === null);

  // Baseline derivation: patched entry describes the client record.
  const nextFields = computeBaselineFieldHashes({
    sections: d2.ser.sections, hashes: d2.ser.hashes,
    sectionLengths: d2.ser.sectionLengths, source: 'object',
    prevHashes: base1.hashes, prevFieldHashes: base1.fieldHashes,
    patches: d2.built.patches,
  });
  check('derived baseline fields equal the patched record field hashes',
    canonical(nextFields[roomKey]) ===
    canonical(fieldHashesOfRecord((state2.rooms as any[])[0])));
  check('unchanged section reuses its baseline field entry',
    nextFields[itemSectionKey('rooms', 'room-2')] === base1.fieldHashes[itemSectionKey('rooms', 'room-2')]);

  // Fragment source describes sent bytes even after in-place mutation.
  const mutRoom = bigRoom('room-9');
  const cache = createBroadcastSectionCache();
  serializeStateSections({ rooms: [mutRoom] }, cache, true);
  const fragFieldsBefore = fragmentRecordFieldHashes(mutRoom, cache);
  (mutRoom as any).heat = 999;
  const fragFieldsAfter = fragmentRecordFieldHashes(mutRoom, cache);
  check('fragment field hashes describe sent bytes, not later mutation',
    fragFieldsBefore !== null && fragFieldsAfter === fragFieldsBefore &&
    fragFieldsAfter!.heat !== fieldHashesOfRecord(mutRoom)!.heat);

  // Strict atomic client validation.
  const baseState = JSON.parse(JSON.stringify(state1)) as Record<string, unknown>;
  const baseCanon = canonical(baseState);
  const goodPatch = { [roomKey]: { set: { heat: 42 } } };
  const invalid: Array<[string, unknown, unknown?, unknown?]> = [
    ['__proto__ in set', JSON.parse(`{"${roomKey.replace(/"/g, '\\"')}":{"set":{"__proto__":{"polluted":1}}}}`)],
    ['constructor in del', { [roomKey]: { set: {}, del: ['constructor'] } }],
    ['prototype nested in set value', { [roomKey]: { set: { meta: JSON.parse('{"prototype":1}') } } }],
    ['extra key in patch object', { [roomKey]: { set: { heat: 1 }, evil: true } }],
    ['set not an object', { [roomKey]: { set: [1, 2] } }],
    ['del duplicates', { [roomKey]: { set: {}, del: ['heat', 'heat'] } }],
    ['set/del overlap', { [roomKey]: { set: { heat: 1 }, del: ['heat'] } }],
    ['empty patch', { [roomKey]: { set: {} } }],
    ['whole-section target', { '["rooms"]': { set: { heat: 1 } } }],
    ['order-section target', { '["rooms","@order"]': { set: { heat: 1 } } }],
    ['missing target record', { [itemSectionKey('rooms', 'nope')]: { set: { heat: 1 } } }],
    ['id mismatch in set', { [roomKey]: { set: { id: 'room-2' } } }],
    ['del of id', { [roomKey]: { set: {}, del: ['id'] } }],
    ['patch overlaps changed section', goodPatch, { [roomKey]: bigRoom('room-1') }],
    ['patch overlaps removed section', goodPatch, {}, [roomKey]],
    ['patch with whole-key replacement', goodPatch, { '["rooms"]': [] }],
    ['patches not an object', [goodPatch]],
    ['undefined value in set', { [roomKey]: { set: { heat: undefined } } }],
  ];
  let allRejected = true;
  for (const [name, patches, changed = {}, removed = []] of invalid) {
    const out = applyStateDeltaWithPatches(baseState, changed, removed, patches);
    if (out !== null) { allRejected = false; console.log(`    not rejected: ${name}`); }
  }
  check(`invalid patch batches rejected atomically (${invalid.length} cases)`, allRejected);
  check('base untouched and Object.prototype unpolluted after rejections',
    canonical(baseState) === baseCanon && ({} as any).polluted === undefined);
  check('validateRecordPatches accepts a clean batch, rejects empty batch',
    validateRecordPatches(goodPatch) !== null && validateRecordPatches({}) === null);
  check('malformed sections/removed rejected even without patches',
    applyStateDeltaWithPatches(baseState, 'nope', [], undefined) === null &&
    applyStateDeltaWithPatches(baseState, {}, 'nope', undefined) === null);

  // Byte measurement 1: one large record, one small field.
  const wholeFrame = JSON.stringify({ type: 'state:delta', sections: d2.diff.changed, removed: [] });
  const patchFrame = JSON.stringify({ type: 'state:delta', sections: d2.built.sections, patches: d2.built.patches, removed: [] });
  metrics.singleRecord = { wholeBytes: Buffer.byteLength(wholeFrame), patchBytes: Buffer.byteLength(patchFrame) };
  check('single large record: patch frame far smaller than whole-record delta',
    Buffer.byteLength(patchFrame) < Buffer.byteLength(wholeFrame) * 0.2,
    JSON.stringify(metrics.singleRecord));

  // Byte measurement 2: 20 broadcasts, small changes on large records.
  const users = Array.from({ length: 60 }, (_, i) => bigUser(String(1000 + i)));
  const rooms = Array.from({ length: 65 }, (_, i) => bigRoom('room-' + i));
  let simState: Record<string, unknown> = { users, rooms, settings: { maintenance: false } };
  let simBase = baselineOf(simState);
  let bytesWhole = 0;
  let bytesPatch = 0;
  let patchCount = 0;
  for (let round = 0; round < 20; round++) {
    const nextUsers = (simState.users as any[]).map((u, i) =>
      i % 12 === round % 12 ? { ...u, gold: u.gold + 100 } : u);
    const nextRooms = (simState.rooms as any[]).map((r, i) =>
      i % 13 === round % 13 ? { ...r, heat: r.heat + 1 } : r);
    simState = { users: nextUsers, rooms: nextRooms, settings: { maintenance: false } };
    const d = deltaOf(simBase, simState);
    bytesWhole += Buffer.byteLength(JSON.stringify({ type: 'state:delta', sections: d.diff.changed, removed: d.diff.removed, sectionHashes: {} }));
    bytesPatch += Buffer.byteLength(JSON.stringify({ type: 'state:delta', sections: d.built.sections, patches: d.built.patches, removed: d.diff.removed, sectionHashes: {} }));
    patchCount += Object.keys(d.built.patches).length;
    simBase = {
      hashes: d.ser.hashes,
      fieldHashes: computeBaselineFieldHashes({
        sections: d.ser.sections, hashes: d.ser.hashes,
        sectionLengths: d.ser.sectionLengths, source: 'object',
        prevHashes: simBase.hashes, prevFieldHashes: simBase.fieldHashes,
        patches: d.built.patches,
      }),
    };
  }
  metrics.sim20Broadcasts = {
    wholeBytes: bytesWhole, patchBytes: bytesPatch, patchCount,
    reductionPct: Math.round((1 - bytesPatch / bytesWhole) * 1000) / 10,
  };
  check('20-broadcast simulation: patches cut delta bytes by >70%',
    bytesPatch < bytesWhole * 0.3 && patchCount > 150, JSON.stringify(metrics.sim20Broadcasts));

  // Byte measurement 3 (honest worst case): room-message appends,
  // where the changed messages field is most of the record.
  // Realistic proportions: 12 moderate messages, 20 seats, metadata.
  // (With 20 very long messages the messages field alone exceeds the
  // 60% patch ceiling and the record correctly travels whole: 0%
  // saving, never worse. Measured during development; see notes.)
  const msgRooms = rooms.map((r) => ({
    ...r,
    messages: Array.from({ length: 12 }, (_, m) => ({
      id: `${r.id}-m${m}`, text: 'رسالة غرفة '.repeat(4), senderId: '1001',
    })),
  }));
  let msgState: Record<string, unknown> = {
    users, rooms: msgRooms, settings: { maintenance: false },
  };
  let msgBase = baselineOf(msgState);
  let msgWhole = 0;
  let msgPatch = 0;
  for (let round = 0; round < 20; round++) {
    const nextRooms = (msgState.rooms as any[]).map((r, i) =>
      i % 13 === round % 13
        ? { ...r, heat: r.heat + 1, messages: [...r.messages.slice(-29),
            { id: `x${round}-${i}`, text: 'رسالة جديدة '.repeat(6), senderId: '1001' }] }
        : r);
    msgState = { users, rooms: nextRooms, settings: { maintenance: false } };
    const d = deltaOf(msgBase, msgState);
    msgWhole += Buffer.byteLength(JSON.stringify({ sections: d.diff.changed, removed: d.diff.removed }));
    msgPatch += Buffer.byteLength(JSON.stringify({
      sections: d.built.sections,
      ...(Object.keys(d.built.patches).length ? { patches: d.built.patches } : {}),
      removed: d.diff.removed,
    }));
    msgBase = {
      hashes: d.ser.hashes,
      fieldHashes: computeBaselineFieldHashes({
        sections: d.ser.sections, hashes: d.ser.hashes,
        sectionLengths: d.ser.sectionLengths, source: 'object',
        prevHashes: msgBase.hashes, prevFieldHashes: msgBase.fieldHashes,
        patches: d.built.patches,
      }),
    };
  }
  metrics.simMessageAppends = {
    wholeBytes: msgWhole, patchBytes: msgPatch,
    reductionPct: Math.round((1 - msgPatch / msgWhole) * 1000) / 10,
  };
  check('message-append simulation: patches cut delta bytes >25% at realistic proportions',
    msgPatch < msgWhole * 0.75, JSON.stringify(metrics.simMessageAppends));

  // CPU: slice-33 pass (serialize+hash, shared cache) vs + patch work
  // for 40 patch-capable viewers with a few changed large records.
  const pubUsers = users.map((u) => ({ ...u }));
  const pubRooms = rooms.map((r) => ({ ...r, heat: (r.heat as number) + 1 }));
  const viewerState = (v: number): Record<string, unknown> => {
    const us = [...pubUsers];
    us[v % 60] = { ...users[v % 60], email: 'me' + v + '@x' };
    return { users: us, rooms: pubRooms, settings: { maintenance: false }, streakDay: v % 7 };
  };
  const cpuBase = baselineOf({ users: pubUsers, rooms, settings: { maintenance: false } });
  let t0 = performance.now();
  const cache33 = createBroadcastSectionCache();
  for (let v = 0; v < 40; v++) serializeStateSections(viewerState(v), cache33, true);
  const ms33 = performance.now() - t0;
  t0 = performance.now();
  const cache34 = createBroadcastSectionCache();
  let cpuPatches = 0;
  for (let v = 0; v < 40; v++) {
    const ser = serializeStateSections(viewerState(v), cache34, true);
    const diff = diffFromSectionHashes(cpuBase.hashes, ser.sections, ser.hashes);
    const built = buildRecordPatches(cpuBase.fieldHashes, diff.changed, ser.sectionLengths, cache34);
    cpuPatches += Object.keys(built.patches).length;
    computeBaselineFieldHashes({
      sections: ser.sections, hashes: ser.hashes, sectionLengths: ser.sectionLengths,
      cache: cache34, source: 'object',
      prevHashes: cpuBase.hashes, prevFieldHashes: cpuBase.fieldHashes,
      patches: built.patches,
    });
  }
  const ms34 = performance.now() - t0;
  metrics.cpu40Viewers = {
    slice33Ms: Math.round(ms33), slice34Ms: Math.round(ms34),
    overheadPct: Math.round((ms34 / ms33 - 1) * 1000) / 10, cpuPatches,
  };
  check('CPU: patch work adds <50% over slice-33 pass (40 viewers, shared cache)',
    ms34 < ms33 * 1.5 && cpuPatches > 0, JSON.stringify(metrics.cpu40Viewers));

  // Wiring: capability is explicit and separate; mobile stays legacy.
  const client = fs.readFileSync(path.join(root, 'src/context/AppContext.tsx'), 'utf8');
  const apiBase = fs.readFileSync(path.join(root, 'src/utils/apiBase.ts'), 'utf8');
  const mobile = fs.readFileSync(path.join(root, 'mobile/src/context/MobileAppContext.tsx'), 'utf8');
  check('wiring: client declares delta=2/deltaLevel:2, mobile declares nothing',
    apiBase.includes("params.set('delta', '2')") &&
    client.includes('deltaLevel: 2') &&
    client.includes('applyStateDeltaWithPatches') &&
    !mobile.includes('state:delta') && !mobile.includes('deltaLevel'));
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
        c.version = 0; // per-socket version restarts (mirrors web client)
        ws.send(JSON.stringify({ type: 'auth', token: c.token }));
        ws.send(JSON.stringify({
          type: 'state:request',
          delta: true,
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
  const stash = path.join(root, 'data.slice34-stash');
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
        name, email: `${name}@slice34.test`, password: 'slice34-pass-123',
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
    const a = await mk('alpha34', 2);    // room + family owner
    const b = await mk('bravo34', 2);    // locked-room insider + family member
    const cOut = await mk('charlie34', 2); // patch outsider
    const dDelta1 = await mk('delta34', 1); // slice-32/33 outsider
    const eLegacy = await mk('echo34', 0);  // legacy outsider

    // Locked room with a secret message, then lock it; B enters.
    const roomRes = await api('POST', '/api/rooms/create', a.token, { title: 'غرفة خصوصية 34' });
    const roomId = roomRes.json.room.id as string;
    await api('POST', `/api/rooms/${roomId}/message`, a.token, { text: 'سر-الغرفة-المقفلة-34' });
    await api('PATCH', `/api/rooms/${roomId}/settings`, a.token, { password: 'room-pass-34' });
    const bJoin = await api('POST', `/api/rooms/${roomId}/join`, b.token, { password: 'room-pass-34' });
    check('insider joined locked room by password', bJoin.status === 200, `status=${bJoin.status}`);

    // Public room with a large record (long messages), title changes later.
    const pubRes = await api('POST', '/api/rooms/create', a.token, { title: 'مجلس عام 34' });
    const pubId = pubRes.json.room.id as string;
    for (let i = 0; i < 6; i++) {
      await api('POST', `/api/rooms/${pubId}/message`, a.token,
        { text: `رسالة عامة رقم ${i} ` + 'كلام طويل '.repeat(15) });
    }
    await api('PATCH', `/api/rooms/${pubId}/settings`, a.token,
      { description: 'وصف المجلس العام '.repeat(6), welcomeMessage: 'أهلاً بكم في المجلس' });

    // Family: A owns, B joins (open), secret family chat. DM A -> B.
    const famRes = await api('POST', '/api/families', a.token,
      { name: 'عائلة 34', description: 'اختبار', icon: '🦅', color: 'amber', requiresApproval: false });
    const famId = famRes.json.family.id as string;
    await api('POST', `/api/families/${famId}/join`, b.token, {});
    await api('POST', `/api/families/${famId}/messages`, a.token, { text: 'سر-دردشة-العائلة-34' });
    await api('POST', '/api/messages', a.token, { recipientId: b.id, text: 'سر-رسالة-خاصة-34' });

    for (const cl of clients) await connectWs(cl);
    await sleep(1500);
    await api('POST', `/api/rooms/${roomId}/message`, a.token, { text: 'رسالة ثانية داخل المقفلة' });
    await api('POST', '/api/messages', b.token, { recipientId: a.id, text: 'رد خاص 34' });
    await sleep(3500);

    const stateOf = (cl: Client) => cl.baseState as Record<string, any>;
    const roomOf = (cl: Client, id: string) => (stateOf(cl).rooms as any[]).find((r) => r.id === id);
    const famOf = (cl: Client) => (stateOf(cl).families as any[]).find((f) => f.id === famId);
    const userOf = (cl: Client, id: string) => (stateOf(cl).users as any[]).find((u) => u.id === id);

    check('all clients hold state, no delta gaps',
      clients.every((cl) => cl.baseState && cl.gaps === 0),
      clients.map((cl) => `${cl.name}:${Boolean(cl.baseState)}/${cl.gaps}`).join(' '));
    check('locked-room chat: insider + owner see it, outsiders (patch/delta1/legacy) do not',
      JSON.stringify(roomOf(b, roomId).messages).includes('سر-الغرفة-المقفلة-34') &&
      JSON.stringify(roomOf(owner, roomId).messages).includes('سر-الغرفة-المقفلة-34') &&
      roomOf(cOut, roomId).messages.length === 0 &&
      roomOf(dDelta1, roomId).messages.length === 0 &&
      roomOf(eLegacy, roomId).messages.length === 0);
    check('family chat + DMs: members/parties only',
      JSON.stringify(famOf(b).messages).includes('سر-دردشة-العائلة-34') &&
      famOf(cOut).messages.length === 0 && famOf(dDelta1).messages.length === 0 &&
      JSON.stringify(stateOf(b).directMessages).includes('سر-رسالة-خاصة-34') &&
      !JSON.stringify(stateOf(cOut).directMessages).includes('سر-رسالة-خاصة-34') &&
      !JSON.stringify(stateOf(dDelta1).directMessages).includes('سر-رسالة-خاصة-34'));
    check('private PII + owner-only sections never reach outsiders',
      userOf(a, a.id).email === 'alpha34@slice34.test' &&
      userOf(cOut, a.id).email === undefined && userOf(dDelta1, a.id).email === undefined &&
      Array.isArray(stateOf(owner).reports) &&
      (stateOf(cOut).reports as any[]).length === 0 &&
      stateOf(cOut).moderationSettings === undefined);
    check('no secret strings in any raw frame received by outsiders',
      [cOut, dDelta1, eLegacy].every((cl) =>
        !cl.rawFrames.join('').includes('سر-الغرفة-المقفلة-34') &&
        !cl.rawFrames.join('').includes('سر-دردشة-العائلة-34') &&
        !cl.rawFrames.join('').includes('سر-رسالة-خاصة-34') &&
        !cl.rawFrames.join('').includes('alpha34@slice34.test')));
    check('delta=1 and legacy clients never receive patches',
      [dDelta1, eLegacy].every((cl) => !cl.rawFrames.join('').includes('"patches"')));
    check('legacy frames carry no version/sectionHashes (unchanged wire)',
      eLegacy.events.every((ev) => ev.msg.version === undefined && ev.msg.sectionHashes === undefined));

    // Live patch: small title change on the large public-room record.
    const pubKey = itemSectionKey('rooms', pubId);
    const marks = new Map(clients.map((cl) => [cl.name, cl.events.length]));
    await api('PATCH', `/api/rooms/${pubId}/settings`, a.token, { title: 'مجلس عام 34 — محدث' });
    await sleep(3000);
    const since = (cl: Client) => cl.events.slice(marks.get(cl.name));
    const cPatchEv = since(cOut).find((ev) => ev.type === 'state:delta' && ev.msg.patches?.[pubKey]);
    const dWholeEv = since(dDelta1).find((ev) => ev.type === 'state:delta' && ev.msg.sections?.[pubKey]);
    check('patch client receives title-only patch for the large room record',
      Boolean(cPatchEv) && cPatchEv!.msg.patches[pubKey].set.title === 'مجلس عام 34 — محدث' &&
      !('messages' in cPatchEv!.msg.patches[pubKey].set) &&
      !('seats' in cPatchEv!.msg.patches[pubKey].set) &&
      !(pubKey in (cPatchEv!.msg.sections ?? {})),
      `cEvents=${since(cOut).map((e) => e.type).join(',')}`);
    check('delta=1 client receives the whole room section for the same change',
      Boolean(dWholeEv) && Array.isArray(dWholeEv!.msg.sections[pubKey].messages) &&
      dWholeEv!.msg.patches === undefined);
    check('patched state is correct and complete (title new, messages intact)',
      roomOf(cOut, pubId).title === 'مجلس عام 34 — محدث' &&
      roomOf(cOut, pubId).messages.length >= 6 && cOut.gaps === 0);
    if (cPatchEv && dWholeEv) {
      metrics.liveTitleChange = { patchFrameBytes: cPatchEv.bytes, delta1FrameBytes: dWholeEv.bytes };
      check('live patch frame smaller than delta=1 frame for same broadcast',
        cPatchEv.bytes < dWholeEv.bytes, JSON.stringify(metrics.liveTitleChange));
    } else {
      check('live patch frame smaller than delta=1 frame for same broadcast', false, 'missing events');
    }

    // Reconstruction equals forceFull for the patch client.
    const beforeFull = canonical(stateOf(cOut));
    cOut.ws!.send(JSON.stringify({ type: 'state:request', delta: true, deltaLevel: 2, forceFull: true }));
    await sleep(1500);
    check('patch reconstruction matches forceFull snapshot (outsider)',
      canonical(stateOf(cOut)) === beforeFull && cOut.gaps === 0);

    // Reconnect without a server field baseline: whole records once,
    // then patches resume on the next broadcast.
    cOut.ws!.close();
    await sleep(500);
    await api('PATCH', `/api/rooms/${pubId}/settings`, a.token, { title: 'مجلس عام 34 — بعد انقطاع' });
    const reconMark = cOut.events.length;
    await connectWs(cOut, true);
    await sleep(2000);
    const reconEv = cOut.events.slice(reconMark).find((ev) => ev.type === 'state:delta' || ev.type === 'state:sync');
    check('reconnect answered with delta (baseVersion 0), changed record whole, no patch',
      Boolean(reconEv) && reconEv!.type === 'state:delta' && reconEv!.msg.baseVersion === 0 &&
      Boolean(reconEv!.msg.sections?.[pubKey]) && !reconEv!.msg.patches?.[pubKey] &&
      roomOf(cOut, pubId).title === 'مجلس عام 34 — بعد انقطاع' && cOut.gaps === 0,
      `ev=${reconEv?.type} base=${reconEv?.msg.baseVersion} gaps=${cOut.gaps}`);
    const mark2 = cOut.events.length;
    await api('PATCH', `/api/rooms/${pubId}/settings`, a.token, { title: 'مجلس عام 34 — رقعة جديدة' });
    await sleep(3000);
    const resumed = cOut.events.slice(mark2).find((ev) => ev.type === 'state:delta' && ev.msg.patches?.[pubKey]);
    check('patches resume after reconnect baseline is established',
      Boolean(resumed) && resumed!.msg.patches[pubKey].set.title === 'مجلس عام 34 — رقعة جديدة' &&
      roomOf(cOut, pubId).title === 'مجلس عام 34 — رقعة جديدة' && cOut.gaps === 0);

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
  console.log(`\nslice34: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
