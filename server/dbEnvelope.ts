import crypto from 'crypto';

/**
 * Encrypted-at-rest payload envelope (slice 54, extracted from
 * server.ts). Pure with the derived key injected: no
 * express/http/fs/env/ws and no module-global state. Reading the
 * DB_ENCRYPTION_KEY env var, persistence, backup scheduling and boot
 * fail-closed policy stay in server.ts.
 *
 * Wire format is unchanged (AES-256-GCM, scrypt-derived key, hex
 * iv/tag, base64 data, v:1) so envelopes written before the
 * extraction decrypt byte-identically, and a fixed-IV encryption is
 * byte-identical to the pre-extraction helper.
 *
 * Hardening only for corrupt/foreign envelopes, which previously
 * fell through to the plaintext path or died inside crypto with a
 * generic error: an object claiming `encrypted: true` with an
 * unknown alg/version, or with malformed iv/tag/data, now fails
 * closed with a clear error instead of being treated as plaintext
 * state (which the boot path could then seed over). Detection
 * (`isEncryptedDbEnvelope`) likewise keys on `encrypted: true`
 * alone so the boot refusal triggers for any such envelope.
 */

export interface EncryptedDbEnvelope {
  encrypted: true;
  alg: 'aes-256-gcm';
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

const DB_KEY_SALT = 'riad-chat-db-aes256gcm-v1';
const IV_HEX = /^[0-9a-fA-F]{24}$/;
const TAG_HEX = /^[0-9a-fA-F]{32}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertKey(key: Buffer): void {
  if (key.length !== 32) {
    throw new Error('DB encryption key must be 32 bytes');
  }
}

/** Derive the AES-256 key from the operator secret; empty = no encryption. */
export function deriveDbEncryptionKey(rawSecret: string): Buffer | null {
  const raw = String(rawSecret || '').trim();
  return raw ? crypto.scryptSync(raw, DB_KEY_SALT, 32) : null;
}

/**
 * Encrypt a JSON payload string. Without a key the plaintext is
 * returned unchanged (local/dev mode, exactly as before). The IV is
 * injectable only so tests can prove byte-identical output.
 */
export function encryptDatabasePayload(
  plaintextJson: string,
  key: Buffer | null,
  iv: Buffer = crypto.randomBytes(12)
): string {
  if (!key) return plaintextJson;
  assertKey(key);
  if (iv.length !== 12) {
    throw new Error('DB encryption IV must be 12 bytes');
  }
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const envelope: EncryptedDbEnvelope = {
    encrypted: true,
    alg: 'aes-256-gcm',
    v: 1,
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    data: encrypted.toString('base64'),
  };
  return JSON.stringify(envelope);
}

/**
 * True when the raw payload claims to be an encrypted envelope,
 * whatever its alg/version — the boot path uses this to refuse
 * starting (and seeding over the row/file) when decryption failed.
 */
export function isEncryptedDbEnvelope(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) && parsed.encrypted === true;
  } catch {
    return false;
  }
}

/**
 * Validate an envelope-shaped object. Returns null for plaintext
 * payloads; throws (fail closed) for anything claiming encryption
 * that this build cannot safely decrypt.
 */
function parseEnvelope(parsedUnknown: unknown, label: string): EncryptedDbEnvelope | null {
  if (!isRecord(parsedUnknown) || parsedUnknown.encrypted !== true) return null;
  if (parsedUnknown.alg !== 'aes-256-gcm' || parsedUnknown.v !== 1) {
    throw new Error(
      `Unsupported encrypted ${label} envelope (alg=${String(parsedUnknown.alg)}, v=${String(parsedUnknown.v)}); ` +
        'refusing to treat it as plaintext'
    );
  }
  const { iv, tag, data } = parsedUnknown;
  if (
    typeof iv !== 'string' || !IV_HEX.test(iv) ||
    typeof tag !== 'string' || !TAG_HEX.test(tag) ||
    typeof data !== 'string' || !BASE64.test(data)
  ) {
    throw new Error(`Malformed encrypted ${label} envelope; refusing to treat it as plaintext`);
  }
  return parsedUnknown as unknown as EncryptedDbEnvelope;
}

function decryptEnvelope(envelope: EncryptedDbEnvelope, key: Buffer): string {
  assertKey(key);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Parse a persisted payload: plaintext JSON passes through with
 * `wasEncrypted: false` (the boot migration re-encrypts it when a
 * key is configured); an envelope requires the key and decrypts.
 */
export function decryptDatabasePayload<T = unknown>(
  rawFileText: string,
  key: Buffer | null
): { parsed: T; wasEncrypted: boolean } {
  const parsedUnknown = JSON.parse(rawFileText) as unknown;
  const envelope = parseEnvelope(parsedUnknown, 'database');
  if (!envelope) {
    return { parsed: parsedUnknown as T, wasEncrypted: false };
  }
  if (!key) {
    throw new Error('Encrypted database detected but DB_ENCRYPTION_KEY is not configured');
  }
  return {
    parsed: JSON.parse(decryptEnvelope(envelope, key)) as T,
    wasEncrypted: true,
  };
}

/**
 * Decode a backup body produced by `encryptDatabasePayload`:
 * plaintext backups return as-is, envelopes decrypt to the inner
 * JSON string. Same fail-closed envelope validation as the DB path.
 */
export function decodeBackupPayload(raw: string, key: Buffer | null): string {
  const envelope = parseEnvelope(JSON.parse(raw) as unknown, 'backup');
  if (!envelope) return raw;
  if (!key) {
    throw new Error('Encrypted backup detected but DB_ENCRYPTION_KEY is not configured');
  }
  return decryptEnvelope(envelope, key);
}
