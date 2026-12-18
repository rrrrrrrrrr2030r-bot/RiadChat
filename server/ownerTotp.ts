// Slice 20: optional owner two-factor authentication (TOTP, RFC 6238)
// built only on Node's built-in crypto — no new dependencies.
//
// Safety design (the owner must never be locked out by this feature):
// - Disabled by default; nothing is enforced until the owner explicitly
//   starts setup AND confirms with a correct code from their
//   authenticator app. A pending secret expires after 10 minutes and
//   enforces nothing.
// - The secret is returned exactly once, by the setup endpoint, to the
//   authenticated owner. It is stored only inside the encrypted server
//   state and stripped from every client state sync.
// - Recovery codes are shown exactly once at enable/regeneration time
//   and stored only as salted SHA-256 hashes; each works once.
// - Verification accepts the current 30s step ±1 (clock skew), rejects
//   replay of an already-used step, and locks after 5 failures for
//   5 minutes. Enforcement is a step-up gate on sensitive owner
//   mutations (see server.ts), never on login itself, so a lost phone
//   cannot lock the owner out of the app — recovery codes or disabling
//   with a recovery code remain available.
import crypto from 'crypto';

export const OWNER_TOTP_STEP_SECONDS = 30;
export const OWNER_TOTP_DIGITS = 6;
export const OWNER_TOTP_WINDOW = 1;
export const OWNER_TOTP_PENDING_TTL_MS = 10 * 60 * 1000;
export const OWNER_TOTP_STEP_UP_MS = 10 * 60 * 1000;
export const OWNER_TOTP_MAX_FAILURES = 5;
export const OWNER_TOTP_LOCK_MS = 5 * 60 * 1000;
export const OWNER_TOTP_RECOVERY_COUNT = 8;

export interface OwnerTotpRecord {
  enabled: boolean;
  /** Base32 secret; present only while enabled. Server-only. */
  secretBase32?: string;
  /** Base32 secret awaiting confirmation; enforces nothing. */
  pendingSecretBase32?: string;
  pendingExpiresAt?: number;
  /** Salted hashes (`saltHex:hashHex`) of one-time recovery codes. */
  recoveryCodeHashes?: string[];
  /** Highest TOTP counter already accepted (replay guard). */
  lastUsedCounter?: number;
  enabledAt?: number;
  failedAttempts?: number;
  lockedUntil?: number;
}

export type OwnerTotpResult =
  | { ok: true; method?: 'totp' | 'recovery'; recoveryCodes?: string[]; secretBase32?: string; otpauthUri?: string; pendingExpiresAt?: number }
  | { ok: false; status: number; code: string; error: string };

// ---------- Base32 (RFC 4648, no padding emitted) ----------
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer | null {
  const clean = String(input || '').toUpperCase().replace(/[\s=-]/g, '');
  if (!clean) return Buffer.alloc(0);
  if (/[^A-Z2-7]/.test(clean)) return null;
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// ---------- HOTP / TOTP (RFC 4226 / RFC 6238) ----------
export function hotp(
  secret: Buffer,
  counter: number,
  digits = OWNER_TOTP_DIGITS,
  algorithm: 'sha1' | 'sha256' | 'sha512' = 'sha1'
): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac(algorithm, secret).update(counterBuf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function totpAt(
  secret: Buffer,
  timeMs: number,
  opts: { digits?: number; algorithm?: 'sha1' | 'sha256' | 'sha512'; stepSeconds?: number } = {}
): string {
  const step = opts.stepSeconds ?? OWNER_TOTP_STEP_SECONDS;
  return hotp(secret, Math.floor(timeMs / 1000 / step), opts.digits ?? OWNER_TOTP_DIGITS, opts.algorithm ?? 'sha1');
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20)); // 160-bit secret
}

export function buildOtpAuthUri(secretBase32: string, account: string, issuer = 'RiadChat'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(OWNER_TOTP_DIGITS),
    period: String(OWNER_TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/**
 * Verify a 6-digit code against a base32 secret. Returns the matched
 * counter so callers can persist it as the replay guard.
 */
export function verifyTotpCode(
  secretBase32: string,
  code: string,
  nowMs: number,
  lastUsedCounter = -1
): { ok: boolean; counter?: number } {
  const clean = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return { ok: false };
  const secret = base32Decode(secretBase32);
  if (!secret || secret.length < 16) return { ok: false };
  const current = Math.floor(nowMs / 1000 / OWNER_TOTP_STEP_SECONDS);
  for (let delta = -OWNER_TOTP_WINDOW; delta <= OWNER_TOTP_WINDOW; delta++) {
    const counter = current + delta;
    if (counter <= lastUsedCounter) continue; // replay of a used step
    if (timingSafeStringEqual(hotp(secret, counter), clean)) return { ok: true, counter };
  }
  return { ok: false };
}

// ---------- Recovery codes (shown once, stored hashed) ----------
export function generateRecoveryCodes(count = OWNER_TOTP_RECOVERY_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const raw = base32Encode(crypto.randomBytes(10)); // 80 bits, 16 chars
    return raw.replace(/(.{4})(?=.)/g, '$1-');
  });
}

function normalizeRecoveryCode(code: string): string {
  return String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
}

export function hashRecoveryCode(code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHash('sha256').update(`${salt}:${normalizeRecoveryCode(code)}`).digest('hex');
  return `${salt}:${hash}`;
}

/** Index of the matching stored hash, or -1. */
export function findRecoveryCode(code: string, hashes: string[]): number {
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length !== 16) return -1;
  for (let i = 0; i < hashes.length; i++) {
    const [salt, expected] = String(hashes[i] || '').split(':');
    if (!salt || !expected) continue;
    const actual = crypto.createHash('sha256').update(`${salt}:${normalized}`).digest('hex');
    if (timingSafeStringEqual(actual, expected)) return i;
  }
  return -1;
}

// ---------- Persisted-record sanitization (boot / restore) ----------
function validSecret(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const decoded = base32Decode(value);
  return decoded && decoded.length >= 16 && decoded.length <= 64 ? value.toUpperCase() : undefined;
}

export function sanitizeOwnerTotpRecord(raw: unknown, nowMs = Date.now()): OwnerTotpRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const secret = validSecret(src.secretBase32);
  const enabled = src.enabled === true && Boolean(secret);
  const pendingSecret = validSecret(src.pendingSecretBase32);
  const pendingExpiresAt = Number(src.pendingExpiresAt) || 0;
  const pendingAlive = Boolean(pendingSecret) && pendingExpiresAt > nowMs
    && pendingExpiresAt <= nowMs + OWNER_TOTP_PENDING_TTL_MS + 5 * 60 * 1000;
  const recoveryCodeHashes = Array.isArray(src.recoveryCodeHashes)
    ? src.recoveryCodeHashes
        .filter((h): h is string => typeof h === 'string' && /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(h))
        .slice(0, 16)
    : [];
  if (!enabled && !pendingAlive) return undefined;
  const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : undefined);
  return {
    enabled,
    ...(enabled ? { secretBase32: secret, recoveryCodeHashes } : {}),
    ...(pendingAlive ? { pendingSecretBase32: pendingSecret, pendingExpiresAt } : {}),
    ...(num(src.lastUsedCounter) !== undefined ? { lastUsedCounter: num(src.lastUsedCounter) } : {}),
    ...(num(src.enabledAt) !== undefined ? { enabledAt: num(src.enabledAt) } : {}),
    ...(num(src.failedAttempts) !== undefined ? { failedAttempts: Math.min(num(src.failedAttempts)!, OWNER_TOTP_MAX_FAILURES) } : {}),
    ...(num(src.lockedUntil) !== undefined && num(src.lockedUntil)! > nowMs ? { lockedUntil: num(src.lockedUntil) } : {}),
  };
}

// ---------- Manager over the live server state ----------
export interface OwnerTotpDeps {
  /** Current state object (replaced on restore/reset, so read per call). */
  state: () => { ownerTotp?: OwnerTotpRecord };
  onChanged: () => void;
  now?: () => number;
}

export function createOwnerTotp(deps: OwnerTotpDeps) {
  const now = deps.now ?? Date.now;
  const record = (): OwnerTotpRecord => {
    const state = deps.state();
    if (!state.ownerTotp || typeof state.ownerTotp !== 'object') {
      state.ownerTotp = { enabled: false };
    }
    return state.ownerTotp;
  };
  const fail = (status: number, code: string, error: string): OwnerTotpResult => ({ ok: false, status, code, error });

  function registerFailure(rec: OwnerTotpRecord): void {
    rec.failedAttempts = (rec.failedAttempts || 0) + 1;
    if (rec.failedAttempts >= OWNER_TOTP_MAX_FAILURES) {
      rec.lockedUntil = now() + OWNER_TOTP_LOCK_MS;
      rec.failedAttempts = 0;
    }
    deps.onChanged();
  }

  function lockedResult(rec: OwnerTotpRecord): OwnerTotpResult | null {
    if (rec.lockedUntil && rec.lockedUntil > now()) {
      const minutes = Math.ceil((rec.lockedUntil - now()) / 60000);
      return fail(429, 'OWNER_TOTP_LOCKED', `محاولات كثيرة خاطئة؛ حاول مجدداً بعد ${minutes} دقيقة`);
    }
    return null;
  }

  /** Verify a TOTP or recovery code against the enabled secret. */
  function verify(code: string): OwnerTotpResult {
    const rec = record();
    if (!rec.enabled || !rec.secretBase32) {
      return fail(400, 'OWNER_TOTP_NOT_ENABLED', 'التحقق بخطوتين غير مفعّل');
    }
    const locked = lockedResult(rec);
    if (locked) return locked;
    const totp = verifyTotpCode(rec.secretBase32, code, now(), rec.lastUsedCounter ?? -1);
    if (totp.ok) {
      rec.lastUsedCounter = totp.counter;
      rec.failedAttempts = 0;
      rec.lockedUntil = undefined;
      deps.onChanged();
      return { ok: true, method: 'totp' };
    }
    const recoveryIndex = findRecoveryCode(code, rec.recoveryCodeHashes || []);
    if (recoveryIndex >= 0) {
      rec.recoveryCodeHashes = (rec.recoveryCodeHashes || []).filter((_, i) => i !== recoveryIndex);
      rec.failedAttempts = 0;
      rec.lockedUntil = undefined;
      deps.onChanged();
      return { ok: true, method: 'recovery' };
    }
    registerFailure(rec);
    return fail(403, 'OWNER_TOTP_INVALID', 'رمز التحقق غير صحيح');
  }

  return {
    isEnabled(): boolean {
      const rec = deps.state().ownerTotp;
      return Boolean(rec?.enabled && rec.secretBase32);
    },
    status() {
      const rec = deps.state().ownerTotp;
      const pendingAlive = Boolean(rec?.pendingSecretBase32 && (rec.pendingExpiresAt || 0) > now());
      return {
        enabled: Boolean(rec?.enabled && rec.secretBase32),
        pending: pendingAlive,
        pendingExpiresAt: pendingAlive ? rec!.pendingExpiresAt : undefined,
        recoveryCodesRemaining: rec?.enabled ? (rec.recoveryCodeHashes || []).length : 0,
        enabledAt: rec?.enabled ? rec.enabledAt : undefined,
      };
    },
    beginSetup(account: string): OwnerTotpResult {
      const rec = record();
      if (rec.enabled) {
        return fail(409, 'OWNER_TOTP_ALREADY_ENABLED', 'التحقق بخطوتين مفعّل أصلاً؛ أوقفه أولاً إن أردت إعادة الإعداد');
      }
      const secretBase32 = generateTotpSecret();
      rec.pendingSecretBase32 = secretBase32;
      rec.pendingExpiresAt = now() + OWNER_TOTP_PENDING_TTL_MS;
      deps.onChanged();
      // The secret leaves the server only here, once, to the owner.
      return {
        ok: true,
        secretBase32,
        otpauthUri: buildOtpAuthUri(secretBase32, account),
        pendingExpiresAt: rec.pendingExpiresAt,
      };
    },
    confirmSetup(code: string): OwnerTotpResult {
      const rec = record();
      if (rec.enabled) {
        return fail(409, 'OWNER_TOTP_ALREADY_ENABLED', 'التحقق بخطوتين مفعّل أصلاً');
      }
      if (!rec.pendingSecretBase32 || (rec.pendingExpiresAt || 0) <= now()) {
        rec.pendingSecretBase32 = undefined;
        rec.pendingExpiresAt = undefined;
        deps.onChanged();
        return fail(400, 'OWNER_TOTP_NO_PENDING', 'لا يوجد إعداد قيد الانتظار أو انتهت مهلته؛ ابدأ الإعداد مجدداً');
      }
      const locked = lockedResult(rec);
      if (locked) return locked;
      const totp = verifyTotpCode(rec.pendingSecretBase32, code, now());
      if (!totp.ok) {
        registerFailure(rec);
        return fail(403, 'OWNER_TOTP_INVALID', 'رمز التحقق غير صحيح؛ تأكد من تطبيق المصادقة وحاول مجدداً');
      }
      const recoveryCodes = generateRecoveryCodes();
      rec.enabled = true;
      rec.secretBase32 = rec.pendingSecretBase32;
      rec.pendingSecretBase32 = undefined;
      rec.pendingExpiresAt = undefined;
      rec.recoveryCodeHashes = recoveryCodes.map(hashRecoveryCode);
      rec.lastUsedCounter = totp.counter;
      rec.enabledAt = now();
      rec.failedAttempts = 0;
      rec.lockedUntil = undefined;
      deps.onChanged();
      // Recovery codes are shown exactly once, here.
      return { ok: true, method: 'totp', recoveryCodes };
    },
    cancelSetup(): OwnerTotpResult {
      const rec = record();
      rec.pendingSecretBase32 = undefined;
      rec.pendingExpiresAt = undefined;
      deps.onChanged();
      return { ok: true };
    },
    verify,
    disable(code: string): OwnerTotpResult {
      const result = verify(code);
      if (!result.ok) return result;
      deps.state().ownerTotp = { enabled: false };
      deps.onChanged();
      return { ok: true, method: result.method };
    },
    regenerateRecoveryCodes(code: string): OwnerTotpResult {
      const result = verify(code);
      if (!result.ok) return result;
      const recoveryCodes = generateRecoveryCodes();
      record().recoveryCodeHashes = recoveryCodes.map(hashRecoveryCode);
      deps.onChanged();
      return { ok: true, method: result.method, recoveryCodes };
    },
  };
}

export type OwnerTotpManager = ReturnType<typeof createOwnerTotp>;
