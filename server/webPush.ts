// ─── Slice 16-18: Web Push (VAPID) config, subscriptions, sending ────
// Slice 16 validated VAPID configuration, slice 17 stored subscriptions
// in the encrypted server state, and slice 18 sends for real with Node
// built-ins only: VAPID JWT signing (ES256, RFC 8292) plus RFC 8291
// payload encryption (ECDH + HKDF + AES-128-GCM, aes128gcm). Sending
// happens only when configuration is complete and valid; a disabled
// configuration sends nothing and claims nothing.
//
// Enabled only when all three are present and well-shaped:
//   VAPID_PUBLIC_KEY  — base64url uncompressed P-256 point (65 bytes, 0x04…)
//   VAPID_PRIVATE_KEY — base64url P-256 private scalar (32 bytes)
//   VAPID_SUBJECT     — mailto:<email> or https:// URL (RFC 8292)
// The private key is validated for shape only and is never returned.

export interface WebPushConfig {
  enabled: boolean;
  /** Public key when enabled, else null. Safe to expose to clients. */
  publicKey: string | null;
  /** VAPID subject when enabled, else null. */
  subject: string | null;
  /** True only when sending is implemented AND configuration is valid. */
  sendingImplemented: boolean;
  /** Stable machine code for the decision. */
  reasonCode: string;
  /** Arabic explanation, safe to show/log (never contains key values). */
  reason: string;
}

type EnvLike = Record<string, string | undefined>;

function trimmed(env: EnvLike, name: string): string {
  return (env[name] || '').trim();
}

/** Strict base64url shape check with an exact decoded byte length. */
function isBase64UrlOfLength(value: string, bytes: number): boolean {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return false;
  try {
    return Buffer.from(value, 'base64url').length === bytes;
  } catch {
    return false;
  }
}

function isValidPublicKey(value: string): boolean {
  if (!isBase64UrlOfLength(value, 65)) return false;
  // Uncompressed EC point must start with 0x04.
  return Buffer.from(value, 'base64url')[0] === 0x04;
}

function isValidSubject(value: string): boolean {
  if (value.startsWith('mailto:')) {
    const email = value.slice('mailto:'.length).trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}

import crypto from 'crypto';

/** The private scalar must actually derive the configured public point. */
function vapidKeyPairMatches(publicKey: string, privateKey: string): boolean {
  try {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    return ecdh.getPublicKey().equals(Buffer.from(publicKey, 'base64url'));
  } catch {
    return false;
  }
}

export function resolveWebPushConfig(env: EnvLike = process.env): WebPushConfig {
  const publicKey = trimmed(env, 'VAPID_PUBLIC_KEY');
  const privateKey = trimmed(env, 'VAPID_PRIVATE_KEY');
  const subject = trimmed(env, 'VAPID_SUBJECT');

  const disabled = (reasonCode: string, reason: string): WebPushConfig => ({
    enabled: false,
    publicKey: null,
    subject: null,
    sendingImplemented: false,
    reasonCode,
    reason,
  });

  if (!publicKey && !privateKey && !subject) {
    return disabled(
      'VAPID_NOT_CONFIGURED',
      'إشعارات Web Push غير مهيأة (لا مفاتيح VAPID)؛ الإشعارات داخل التطبيق تعمل كالمعتاد'
    );
  }

  const missing: string[] = [];
  if (!publicKey) missing.push('VAPID_PUBLIC_KEY');
  if (!privateKey) missing.push('VAPID_PRIVATE_KEY');
  if (!subject) missing.push('VAPID_SUBJECT');
  if (missing.length > 0) {
    return disabled(
      'VAPID_INCOMPLETE',
      `تهيئة Web Push ناقصة (${missing.join('، ')})؛ تبقى معطّلة حتى تكتمل`
    );
  }

  if (!isValidPublicKey(publicKey) || !isBase64UrlOfLength(privateKey, 32) || !vapidKeyPairMatches(publicKey, privateKey)) {
    return disabled(
      'VAPID_KEYS_INVALID',
      'مفاتيح VAPID غير صالحة الشكل (يلزم مفتاح عام P-256 غير مضغوط وخاص 32 بايت بصيغة base64url)؛ تبقى Web Push معطّلة'
    );
  }

  if (!isValidSubject(subject)) {
    return disabled(
      'VAPID_SUBJECT_INVALID',
      'قيمة VAPID_SUBJECT غير صالحة (يلزم mailto:بريد أو رابط https://)؛ تبقى Web Push معطّلة'
    );
  }

  return {
    enabled: true,
    publicKey,
    subject,
    sendingImplemented: true,
    reasonCode: 'VAPID_READY',
    reason: 'تهيئة VAPID كاملة وصالحة والإرسال الفعلي مفعّل (توقيع ES256 وتشفير RFC 8291)',
  };
}

// ─── Slice 17: push subscription storage (still no sending) ───────────
// Subscriptions live in the persisted (encrypted) server state, keyed
// by user id, and are only ever visible to their owner through the API
// (the state-sync sanitizer strips the whole record). Validation is
// strict because a future sender will POST to `endpoint` and encrypt
// to `keys`: https-only public endpoints (no credentials, fragment,
// non-443 port, or private/loopback/link-local hosts — SSRF guard for
// the later sender), a canonical base64url uncompressed P-256 point
// (65 bytes, on-curve) for p256dh, and a 16-byte auth secret.
// Sending (VAPID ES256 + RFC 8291) is implemented below (slice 18);
// `sendingImplemented` is true only with a complete valid config.
import type { Express, NextFunction, Request, Response } from 'express';
import type { UserAccount } from '../src/types.ts';

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  expirationTime: number | null;
  createdAt: number;
  updatedAt: number;
}

/** userId -> that user's subscriptions. Persisted in server state. */
export type PushSubscriptionStore = Record<string, PushSubscriptionRecord[]>;

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 5;
const MAX_ENDPOINT_LENGTH = 2048;
const MAX_EXPIRATION_MS = 366 * 24 * 60 * 60 * 1000;

export type PushSubscriptionValidation =
  | {
      ok: true;
      value: { endpoint: string; keys: { p256dh: string; auth: string }; expirationTime: number | null };
    }
  | { ok: false; code: string; error: string };

const invalid = (code: string, error: string): PushSubscriptionValidation => ({ ok: false, code, error });

/** Canonical base64url (padding optional) decoding to exactly `bytes`. */
function decodeCanonicalBase64Url(value: unknown, bytes: number): Buffer | null {
  if (typeof value !== 'string') return null;
  const stripped = value.replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]+$/.test(stripped)) return null;
  if (value.length - stripped.length > 2) return null;
  let decoded: Buffer;
  try {
    decoded = Buffer.from(stripped, 'base64url');
  } catch {
    return null;
  }
  if (decoded.length !== bytes) return null;
  // Reject non-canonical encodings (e.g. non-zero trailing bits).
  if (decoded.toString('base64url') !== stripped) return null;
  return decoded;
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)) return false;
  const [a, b] = parts.map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || b === 2)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    host === 'localhost' || host.endsWith('.localhost') ||
    host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')
  ) return true;
  if (isPrivateIpv4(host)) return true;
  if (host.includes(':')) {
    // IPv6 literal: only globally routable unicast is acceptable.
    if (host === '::' || host === '::1') return true;
    if (/^fe[89ab]/.test(host)) return true; // link-local fe80::/10
    if (/^f[cd]/.test(host)) return true; // unique-local fc00::/7
    if (host.startsWith('2001:db8:') || host === '2001:db8::') return true; // documentation
    const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIpv4(mapped[1]);
    if (host.startsWith('::ffff:')) return true;
    return false;
  }
  return false;
}

export function validatePushSubscription(
  input: unknown,
  now: number = Date.now()
): PushSubscriptionValidation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return invalid('PUSH_SUBSCRIPTION_INVALID', 'بيانات اشتراك الإشعارات غير صالحة');
  }
  const body = input as Record<string, unknown>;
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH || /[\s\u0000-\u001f\u007f]/.test(endpoint)) {
    return invalid('PUSH_ENDPOINT_INVALID', 'رابط اشتراك الإشعارات غير صالح');
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return invalid('PUSH_ENDPOINT_INVALID', 'رابط اشتراك الإشعارات غير صالح');
  }
  if (
    url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
    url.hash || (url.port !== '' && url.port !== '443') || isPrivateHost(url.hostname)
  ) {
    return invalid(
      'PUSH_ENDPOINT_INVALID',
      'رابط اشتراك الإشعارات يجب أن يكون https عاماً دون بيانات اعتماد أو منفذ خاص'
    );
  }
  const keys = body.keys as Record<string, unknown> | undefined;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) {
    return invalid('PUSH_KEYS_INVALID', 'مفاتيح اشتراك الإشعارات مفقودة');
  }
  const p256dh = decodeCanonicalBase64Url(keys.p256dh, 65);
  if (!p256dh || p256dh[0] !== 0x04) {
    return invalid('PUSH_KEYS_INVALID', 'مفتاح p256dh غير صالح (يلزم نقطة P-256 غير مضغوطة 65 بايت بصيغة base64url)');
  }
  try {
    // Reject points that are not on the P-256 curve.
    crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: p256dh.subarray(1, 33).toString('base64url'),
        y: p256dh.subarray(33, 65).toString('base64url'),
      },
      format: 'jwk',
    });
  } catch {
    return invalid('PUSH_KEYS_INVALID', 'مفتاح p256dh ليس نقطة صالحة على منحنى P-256');
  }
  const auth = decodeCanonicalBase64Url(keys.auth, 16);
  if (!auth) {
    return invalid('PUSH_KEYS_INVALID', 'سر auth غير صالح (يلزم 16 بايت بصيغة base64url)');
  }
  let expirationTime: number | null = null;
  if (body.expirationTime !== undefined && body.expirationTime !== null) {
    const exp = body.expirationTime;
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= now || exp > now + MAX_EXPIRATION_MS) {
      return invalid('PUSH_SUBSCRIPTION_EXPIRED', 'وقت انتهاء اشتراك الإشعارات غير صالح أو منتهٍ');
    }
    expirationTime = Math.floor(exp);
  }
  return {
    ok: true,
    value: {
      endpoint,
      keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') },
      expirationTime,
    },
  };
}

/**
 * Normalise a persisted subscription record loaded from state (older
 * builds have no such field): re-validate every entry, drop expired /
 * invalid ones, de-duplicate endpoints globally (newest wins — a
 * device endpoint belongs to one account at a time), cap per user.
 */
export function sanitizePushSubscriptions(
  raw: unknown,
  now: number = Date.now()
): PushSubscriptionStore {
  const out: PushSubscriptionStore = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const byEndpoint = new Map<string, { userId: string; record: PushSubscriptionRecord }>();
  for (const [userId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!userId || !Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Record<string, unknown>;
      const validated = validatePushSubscription(candidate, now);
      if (!validated.ok) continue;
      const stamp = (v: unknown): number =>
        typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), now) : now;
      const record: PushSubscriptionRecord = {
        ...validated.value,
        createdAt: stamp(candidate.createdAt),
        updatedAt: stamp(candidate.updatedAt),
      };
      const existing = byEndpoint.get(record.endpoint);
      if (!existing || record.updatedAt >= existing.record.updatedAt) {
        byEndpoint.set(record.endpoint, { userId, record });
      }
    }
  }
  for (const { userId, record } of byEndpoint.values()) {
    (out[userId] ||= []).push(record);
  }
  for (const userId of Object.keys(out)) {
    out[userId] = out[userId]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_PUSH_SUBSCRIPTIONS_PER_USER);
    if (out[userId].length === 0) delete out[userId];
  }
  return out;
}

export interface PushSubscriptionStoreDeps {
  /** Persisted record inside server state (read per call: state swaps). */
  store: () => PushSubscriptionStore;
  onChanged?: () => void;
  maxPerUser?: number;
}

export function createPushSubscriptionStore(deps: PushSubscriptionStoreDeps) {
  const maxPerUser = deps.maxPerUser ?? MAX_PUSH_SUBSCRIPTIONS_PER_USER;
  const changed = (): void => deps.onChanged?.();

  function pruneExpired(userId: string, now: number): void {
    const store = deps.store();
    const list = store[userId];
    if (!list) return;
    const kept = list.filter((s) => s.expirationTime === null || s.expirationTime > now);
    if (kept.length !== list.length) {
      if (kept.length > 0) store[userId] = kept;
      else delete store[userId];
      changed();
    }
  }

  function listForUser(userId: string): PushSubscriptionRecord[] {
    pruneExpired(userId, Date.now());
    return (deps.store()[userId] || []).map((s) => ({ ...s, keys: { ...s.keys } }));
  }

  function upsert(
    userId: string,
    value: { endpoint: string; keys: { p256dh: string; auth: string }; expirationTime: number | null }
  ):
    | { ok: true; created: boolean; subscription: PushSubscriptionRecord; count: number }
    | { ok: false; code: string; error: string } {
    const now = Date.now();
    pruneExpired(userId, now);
    const store = deps.store();
    const own = store[userId] || [];
    const existing = own.find((s) => s.endpoint === value.endpoint);
    if (!existing && own.length >= maxPerUser) {
      return {
        ok: false,
        code: 'PUSH_SUBSCRIPTION_LIMIT',
        error: `وصلت إلى حد اشتراكات الإشعارات (${maxPerUser} أجهزة)؛ احذف اشتراكاً قديماً أولاً`,
      };
    }
    // A device endpoint belongs to one account at a time: registering
    // it here removes it from any other account (shared-device safety).
    for (const otherId of Object.keys(store)) {
      if (otherId === userId) continue;
      const kept = store[otherId].filter((s) => s.endpoint !== value.endpoint);
      if (kept.length !== store[otherId].length) {
        if (kept.length > 0) store[otherId] = kept;
        else delete store[otherId];
      }
    }
    let record: PushSubscriptionRecord;
    if (existing) {
      existing.keys = { ...value.keys };
      existing.expirationTime = value.expirationTime;
      existing.updatedAt = now;
      record = existing;
    } else {
      record = { ...value, keys: { ...value.keys }, createdAt: now, updatedAt: now };
      store[userId] = [...own, record];
    }
    changed();
    return {
      ok: true,
      created: !existing,
      subscription: { ...record, keys: { ...record.keys } },
      count: (store[userId] || []).length,
    };
  }

  /** Remove only the caller's own subscription. False when not theirs. */
  function remove(userId: string, endpoint: string): boolean {
    const store = deps.store();
    const own = store[userId] || [];
    const kept = own.filter((s) => s.endpoint !== endpoint);
    if (kept.length === own.length) return false;
    if (kept.length > 0) store[userId] = kept;
    else delete store[userId];
    changed();
    return true;
  }

  /** Drop every subscription of a user (account deletion). */
  function clearUser(userId: string): number {
    const store = deps.store();
    const count = (store[userId] || []).length;
    if (count > 0) {
      delete store[userId];
      changed();
    }
    return count;
  }

  return { listForUser, upsert, remove, clearUser };
}


// ─── Slice 18: real sending (VAPID ES256 + RFC 8291 aes128gcm) ───────
// Node built-ins only. A send is one HTTPS POST to the subscription
// endpoint with an encrypted body; success is claimed only from the
// push service's actual HTTP response. Subscriptions the service
// reports gone (404/410) are removed; every other failure keeps the
// subscription (transient errors must not unsubscribe a device).

export const MAX_PUSH_PAYLOAD_BYTES = 3993; // 4096 record - header/tag/delimiter
const PUSH_RECORD_SIZE = 4096;
const VAPID_TOKEN_TTL_SEC = 12 * 60 * 60; // RFC 8292: exp within 24h

function hkdfExtract(salt: Buffer, ikm: Buffer): Buffer {
  return crypto.createHmac('sha256', salt).update(ikm).digest();
}
function hkdfExpand(prk: Buffer, info: Buffer, length: number): Buffer {
  return crypto.createHmac('sha256', prk)
    .update(Buffer.concat([info, Buffer.from([0x01])]))
    .digest()
    .subarray(0, length);
}

/**
 * RFC 8291 encryption: ECDH with a fresh ephemeral P-256 key, HKDF
 * key combining with the auth secret, then a single aes128gcm record
 * (RFC 8188). `salt`/`ephemeralPrivateKey` are injectable only so the
 * RFC 8291 Appendix A test vector can be reproduced byte-for-byte.
 */
export function encryptWebPushPayload(
  payload: Buffer,
  keys: { p256dh: string; auth: string },
  opts: { salt?: Buffer; ephemeralPrivateKey?: Buffer } = {}
): Buffer {
  if (payload.length > MAX_PUSH_PAYLOAD_BYTES) {
    throw new Error(`push payload too large: ${payload.length} > ${MAX_PUSH_PAYLOAD_BYTES}`);
  }
  const uaPublic = Buffer.from(keys.p256dh, 'base64url');
  const authSecret = Buffer.from(keys.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  if (opts.ephemeralPrivateKey) ecdh.setPrivateKey(opts.ephemeralPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const prkKey = hkdfExtract(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic,
  ]);
  const ikm = hkdfExpand(prkKey, keyInfo, 32);
  const salt = opts.salt ?? crypto.randomBytes(16);
  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  // Single (final) record: plaintext + 0x02 padding delimiter.
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([payload, Buffer.from([0x02])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(PUSH_RECORD_SIZE, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, ciphertext]);
}

/**
 * RFC 8292 VAPID Authorization header value for one endpoint origin,
 * or null when configuration is incomplete/invalid (send nothing).
 */
export function createVapidAuthorization(
  endpoint: string,
  env: EnvLike = process.env,
  nowSec: number = Math.floor(Date.now() / 1000)
): string | null {
  const config = resolveWebPushConfig(env);
  if (!config.enabled || !config.publicKey || !config.subject) return null;
  let audience: string;
  try {
    audience = new URL(endpoint).origin;
  } catch {
    return null;
  }
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signingInput = `${b64({ typ: 'JWT', alg: 'ES256' })}.${b64({
    aud: audience,
    exp: nowSec + VAPID_TOKEN_TTL_SEC,
    sub: config.subject,
  })}`;
  const publicPoint = Buffer.from(config.publicKey, 'base64url');
  const privateKey = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: publicPoint.subarray(1, 33).toString('base64url'),
      y: publicPoint.subarray(33, 65).toString('base64url'),
      d: trimmed(env, 'VAPID_PRIVATE_KEY'),
    },
    format: 'jwk',
  });
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${signingInput}.${signature.toString('base64url')}, k=${config.publicKey}`;
}

export interface PushSendOutcome {
  endpoint: string;
  ok: boolean;
  /** Push-service HTTP status, or null when no response arrived. */
  status: number | null;
  /** Subscription removed because the service reported it gone. */
  removed: boolean;
  errorCode?: string;
}

export interface PushSendSummary {
  configured: boolean;
  attempted: number;
  delivered: number;
  removed: number;
  failed: number;
  outcomes: PushSendOutcome[];
}

type PushFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: Buffer; signal: AbortSignal }
) => Promise<{ status: number }>;

export interface WebPushSenderDeps {
  subscriptions: ReturnType<typeof createPushSubscriptionStore>;
  env?: EnvLike;
  fetchFn?: PushFetch;
  /** Per-user opt-out (settings.notificationsEnabled); default allow. */
  isEnabledForUser?: (userId: string) => boolean;
  timeoutMs?: number;
  log?: (message: string) => void;
}

export function createWebPushSender(deps: WebPushSenderDeps) {
  const env = deps.env ?? process.env;
  const fetchFn: PushFetch = deps.fetchFn ?? ((url, init) => fetch(url, { ...init, body: new Uint8Array(init.body) }));
  const timeoutMs = deps.timeoutMs ?? 10_000;

  async function sendToUser(
    userId: string,
    payload: Record<string, unknown>,
    opts: { ttlSec?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string } = {}
  ): Promise<PushSendSummary> {
    const config = resolveWebPushConfig(env);
    const empty: PushSendSummary = {
      configured: config.enabled, attempted: 0, delivered: 0, removed: 0, failed: 0, outcomes: [],
    };
    // Incomplete configuration or user opt-out: send nothing, claim nothing.
    if (!config.enabled) return empty;
    if (deps.isEnabledForUser && !deps.isEnabledForUser(userId)) return empty;
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    if (body.length > MAX_PUSH_PAYLOAD_BYTES) {
      deps.log?.(`[push] payload too large (${body.length} bytes); not sent`);
      return empty;
    }
    const summary: PushSendSummary = { ...empty, outcomes: [] };
    for (const sub of deps.subscriptions.listForUser(userId)) {
      summary.attempted += 1;
      const authorization = createVapidAuthorization(sub.endpoint, env);
      if (!authorization) {
        summary.failed += 1;
        summary.outcomes.push({ endpoint: sub.endpoint, ok: false, status: null, removed: false, errorCode: 'VAPID_UNAVAILABLE' });
        continue;
      }
      try {
        const headers: Record<string, string> = {
          Authorization: authorization,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(Math.max(0, Math.min(opts.ttlSec ?? 86_400, 2_419_200))),
          Urgency: opts.urgency ?? 'normal',
        };
        if (opts.topic && /^[A-Za-z0-9_-]{1,32}$/.test(opts.topic)) headers.Topic = opts.topic;
        const response = await fetchFn(sub.endpoint, {
          method: 'POST',
          headers,
          body: encryptWebPushPayload(body, sub.keys),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status >= 200 && response.status < 300) {
          summary.delivered += 1;
          summary.outcomes.push({ endpoint: sub.endpoint, ok: true, status: response.status, removed: false });
        } else if (response.status === 404 || response.status === 410) {
          // Gone for good: clean the dead subscription up.
          const removed = deps.subscriptions.remove(userId, sub.endpoint);
          if (removed) summary.removed += 1;
          summary.outcomes.push({ endpoint: sub.endpoint, ok: false, status: response.status, removed, errorCode: 'SUBSCRIPTION_GONE' });
        } else {
          summary.failed += 1;
          summary.outcomes.push({ endpoint: sub.endpoint, ok: false, status: response.status, removed: false, errorCode: 'PUSH_SERVICE_REJECTED' });
          deps.log?.(`[push] push service answered ${response.status}; subscription kept`);
        }
      } catch (err) {
        summary.failed += 1;
        summary.outcomes.push({
          endpoint: sub.endpoint, ok: false, status: null, removed: false,
          errorCode: err instanceof Error && err.name === 'TimeoutError' ? 'PUSH_TIMEOUT' : 'PUSH_NETWORK_ERROR',
        });
        deps.log?.('[push] send failed before a response; subscription kept');
      }
    }
    return summary;
  }

  async function sendToUsers(
    userIds: string[],
    payload: Record<string, unknown>,
    opts: { ttlSec?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string } = {}
  ): Promise<PushSendSummary> {
    const total: PushSendSummary = {
      configured: resolveWebPushConfig(env).enabled,
      attempted: 0, delivered: 0, removed: 0, failed: 0, outcomes: [],
    };
    for (const userId of [...new Set(userIds)]) {
      const one = await sendToUser(userId, payload, opts);
      total.attempted += one.attempted;
      total.delivered += one.delivered;
      total.removed += one.removed;
      total.failed += one.failed;
      total.outcomes.push(...one.outcomes);
    }
    return total;
  }

  return { sendToUser, sendToUsers };
}

// ─── HTTP routes (registered from server.ts) ──────────────────────────
// Owner-scoped subscription storage: a user can only see/save/delete
// their own subscriptions, and keys are never echoed back (endpoint +
// timestamps are enough for the client). `sendingImplemented` mirrors
// whether a complete valid VAPID config makes sending possible.
interface PushAuthedRequest extends Request {
  authUser?: UserAccount;
}
type PushRequireAuth = (req: PushAuthedRequest, res: Response, next: NextFunction) => void;

export function registerWebPushRoutes(
  app: Express,
  requireAuth: PushRequireAuth,
  subscriptions: ReturnType<typeof createPushSubscriptionStore>,
  env: EnvLike = process.env
): void {
  // Public VAPID config: public key only, private never leaves server.
  app.get('/api/push/config', (_req, res) => {
    const config = resolveWebPushConfig(env);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ enabled: config.enabled, publicKey: config.publicKey });
  });

  const view = (sub: PushSubscriptionRecord) => ({
    endpoint: sub.endpoint,
    expirationTime: sub.expirationTime,
    createdAt: sub.createdAt,
    updatedAt: sub.updatedAt,
  });

  app.get('/api/push/subscriptions', requireAuth, (req: PushAuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = resolveWebPushConfig(env);
    res.json({
      ok: true,
      pushEnabled: config.enabled,
      sendingImplemented: config.enabled,
      subscriptions: subscriptions.listForUser(req.authUser!.id).map(view),
    });
  });

  app.post('/api/push/subscriptions', requireAuth, (req: PushAuthedRequest, res) => {
    const candidate =
      req.body && typeof req.body === 'object' && 'subscription' in req.body
        ? (req.body as Record<string, unknown>).subscription
        : req.body;
    const validated = validatePushSubscription(candidate);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, code: validated.code });
      return;
    }
    const result = subscriptions.upsert(req.authUser!.id, validated.value);
    if (!result.ok) {
      res.status(409).json({ error: result.error, code: result.code });
      return;
    }
    res.status(result.created ? 201 : 200).json({
      ok: true,
      created: result.created,
      count: result.count,
      sendingImplemented: resolveWebPushConfig(env).enabled,
      subscription: view(result.subscription),
    });
  });

  app.delete('/api/push/subscriptions', requireAuth, (req: PushAuthedRequest, res) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'حدد رابط الاشتراك المراد حذفه', code: 'PUSH_ENDPOINT_REQUIRED' });
      return;
    }
    if (!subscriptions.remove(req.authUser!.id, endpoint)) {
      // Same answer whether it never existed or belongs to someone else.
      res.status(404).json({ error: 'اشتراك الإشعارات غير موجود', code: 'PUSH_SUBSCRIPTION_NOT_FOUND' });
      return;
    }
    res.json({ ok: true, sendingImplemented: resolveWebPushConfig(env).enabled });
  });
}
