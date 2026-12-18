// ─── Slice 24: authentication module (pure part) ─────────────────────
// Extracted verbatim from server.ts (no behaviour change): password
// hashing/verification (scrypt, per-password salt), email/phone
// normalisation, Arabic-Indic/Persian digit normalisation for login
// identifiers, and the one-time-code generator/comparison. Everything
// stateful stays in server.ts: credential records, OTP stores and
// failure lockouts, rate limits, session issuing, owner claim/recovery
// and the routes themselves — this module only transforms or checks
// the values handed to it, which is what makes the extraction safe.
// Docker runtime copies the whole server/ directory, so no Dockerfile
// change is needed for this module.
import crypto from 'crypto';

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function normalizeEmail(raw?: string): string {
  return String(raw || '').trim().toLowerCase();
}

export function normalizePhone(raw?: string): string {
  const cleaned = String(raw || '').replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

// Arabic-Indic (٠-٩) and Persian (۰-۹) digits in login identifiers and
// phone numbers become ASCII digits before email/phone normalisation.
export const normalizeLoginDigits = (value: string): string =>
  value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

// Six-digit one-time code, same bounds as the inline generation it
// replaced (crypto.randomInt's upper bound is exclusive).
export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 999999));
}

// Constant-time one-time-code comparison (lengths must match first).
export function otpCodesMatch(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected);
  const providedBuf = Buffer.from(provided);
  return (
    expectedBuf.length === providedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, providedBuf)
  );
}
