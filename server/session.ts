// ─── Slice 15: session tokens + cookies, extracted from server.ts ─────
// Behaviour is identical to the inline original: HMAC-SHA256 signed
// payload {uid, role, tv, exp} with a 30-day lifetime, token-version
// revocation, timing-safe signature comparison, and the same cookie
// attributes (SameSite=None+Secure+Partitioned on HTTPS/production,
// SameSite=Lax otherwise). The secret and token-version are read
// through callbacks because both can change after boot (secret loaded
// from the database, credentials replaced on restore).
import crypto from 'crypto';
import type { Request, Response } from 'express';
import type { UserRole } from '../src/types.ts';

export interface SessionDeps {
  /** Current signing secret (may be replaced once loaded from storage). */
  getSecret: () => string;
  cookieName: string;
  /** Current token version for a user; a mismatch revokes the token. */
  getTokenVersion: (uid: string) => number;
}

export function createSession(deps: SessionDeps) {
  function signToken(uid: string, role: UserRole): string {
    const tv = deps.getTokenVersion(uid);
    const payload = Buffer.from(
      JSON.stringify({
        uid,
        role,
        tv,
        exp: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30-day long-lived login session
      })
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', deps.getSecret())
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  function verifyToken(token: string): { uid: string; role: UserRole; exp: number } | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', deps.getSecret())
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        uid: string;
        role: UserRole;
        tv?: number;
        exp: number;
      };
      if (!parsed.uid || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
        return null;
      }
      const tokenVer = typeof parsed.tv === 'number' ? parsed.tv : 1;
      if (tokenVer !== deps.getTokenVersion(parsed.uid)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function parseCookies(cookieHeader?: string): Record<string, string> {
    const result: Record<string, string> = {};
    if (!cookieHeader) return result;
    for (const part of cookieHeader.split(';')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = part.slice(0, eqIdx).trim();
      const val = part.slice(eqIdx + 1).trim();
      if (key) {
        try {
          result[key] = decodeURIComponent(val);
        } catch {
          result[key] = val;
        }
      }
    }
    return result;
  }

  function isRequestHttps(req: Request): boolean {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return req.secure || proto === 'https';
  }

  function setSessionCookie(req: Request, res: Response, token: string): void {
    const secure = isRequestHttps(req) || process.env.NODE_ENV === 'production';
    const parts = [
      `${deps.cookieName}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'Max-Age=2592000', // 30 days
    ];
    if (secure) {
      // Required for HTTPS iframe embeds (AI Studio preview & cross-site auth)
      parts.push('SameSite=None', 'Secure', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.append('Set-Cookie', parts.join('; '));
  }

  function clearSessionCookie(req: Request, res: Response): void {
    const secure = isRequestHttps(req) || process.env.NODE_ENV === 'production';
    const parts = [
      `${deps.cookieName}=`,
      'Path=/',
      'HttpOnly',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ];
    if (secure) {
      parts.push('SameSite=None', 'Secure', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.append('Set-Cookie', parts.join('; '));
  }

  function extractSessionToken(req: Request): { token: string; fromCookie: boolean } {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) return { token: bearer, fromCookie: false };
    }
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[deps.cookieName] || '';
    return { token: cookieToken, fromCookie: Boolean(cookieToken) };
  }

  /** Viewer id from a valid, non-banned session, else null. */
  function resolveOptionalViewerId(req: Request, isBanned: (userId: string) => boolean): string | null {
    const { token } = extractSessionToken(req);
    if (!token) return null;
    const verified = verifyToken(token);
    if (!verified || isBanned(verified.uid)) return null;
    return verified.uid;
  }

  return {
    signToken,
    verifyToken,
    parseCookies,
    isRequestHttps,
    setSessionCookie,
    clearSessionCookie,
    extractSessionToken,
    resolveOptionalViewerId,
  };
}
