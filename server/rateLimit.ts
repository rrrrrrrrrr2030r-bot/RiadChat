// Sliding-window in-memory rate limiter for auth, OTP & room password
// endpoints (extracted from server.ts in slice 11, behaviour unchanged).
import type { NextFunction, Request, Response } from 'express';

export function getClientIp(req: Request): string {
  // Express resolves req.ip through the configured trusted-proxy chain
  // (app.set('trust proxy', 1) in production). Never trust a raw
  // X-Forwarded-For header supplied directly by the client.
  const raw = String((req as Request & { ip?: string }).ip || req.socket.remoteAddress || 'unknown');
  return raw.split(',')[0].trim().replace(/^::ffff:/i, '') || 'unknown';
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
  message?: string;
}) {
  const buckets = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const ip = getClientIp(req);
    const key = options.keyFn ? `${ip}:${options.keyFn(req)}` : ip;
    const cutoff = now - options.windowMs;
    const timestamps = (buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (timestamps.length >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        ok: false,
        error:
          options.message ||
          'تم تجاوز الحد المسموح من المحاولات، يرجى الانتظار قليلاً ثم إعادة المحاولة',
        code: 'RATE_LIMITED',
        retryAfterSec,
      });
      return;
    }
    timestamps.push(now);
    buckets.set(key, timestamps);
    if (buckets.size > 2000) {
      for (const [bucketKey, list] of buckets.entries()) {
        if (!list.length || list[list.length - 1] <= cutoff) {
          buckets.delete(bucketKey);
        }
      }
    }
    next();
  };
}
