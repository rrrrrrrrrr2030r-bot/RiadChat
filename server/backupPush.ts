import crypto from 'crypto';

/**
 * Optional off-server backup push (slice 26).
 *
 * Disabled by default: automatic pushing requires BOTH a public HTTPS
 * webhook URL and a signing secret (BACKUP_WEBHOOK_SECRET, >= 16 chars).
 * Every attempt is HMAC-SHA256 signed over `${timestamp}.${body}` so the
 * receiver can verify authenticity and reject replays by timestamp age.
 * Transient failures (network/timeout/408/429/5xx) retry with backoff;
 * other 4xx are final. Success is reported only on a real 2xx response.
 */

export interface BackupPushConfig {
  enabled: boolean;
  url: string;
  secret: string;
  /** Arabic reason when disabled (never contains the secret or URL). */
  reason: string;
}

export interface BackupPushResult {
  ok: boolean;
  attempts: number;
  status?: number;
  error?: string;
}

export interface BackupPushOptions {
  secret?: string;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
  maxAttempts?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  logger?: (line: string) => void;
}

export const BACKUP_WEBHOOK_SECRET_MIN_LENGTH = 16;
export const BACKUP_PUSH_MAX_ATTEMPTS = 3;

/**
 * Strict SSRF guard for optional off-server backup & alert webhook URLs.
 * Allows HTTPS public hosts only; blocks loopback, private LAN, cloud
 * metadata IPs, embedded credentials, and fragments.
 * (Moved verbatim from dataProtection.ts in slice 26, plus the
 * credentials/fragment rejection; dataProtection re-exports it.)
 */
export function validateSafeWebhookUrl(rawUrl: string): { ok: boolean; normalized: string; error?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: true, normalized: '' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { ok: false, normalized: '', error: 'يجب أن يبدأ رابط Webhook بـ https:// فقط' };
    }
    if (parsed.username || parsed.password || parsed.hash) {
      return {
        ok: false,
        normalized: '',
        error: 'ممنوع تضمين بيانات اعتماد أو جزء (#) داخل رابط Webhook',
      };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^fc[0-9a-f]{2}:/i.test(host) ||
      /^fd[0-9a-f]{2}:/i.test(host) ||
      /^fe80:/i.test(host)
    ) {
      return {
        ok: false,
        normalized: '',
        error: 'ممنوع استخدام عناوين الشبكة الداخلية أو المحلية في روابط Webhook',
      };
    }
    return { ok: true, normalized: parsed.toString() };
  } catch {
    return { ok: false, normalized: '', error: 'صيغة رابط Webhook غير صالحة' };
  }
}

export function resolveBackupPushConfig(input: {
  url?: string | null;
  secret?: string | null;
}): BackupPushConfig {
  const secret = String(input.secret || '').trim();
  const validated = validateSafeWebhookUrl(String(input.url || ''));
  if (!validated.ok) {
    return { enabled: false, url: '', secret: '', reason: validated.error || 'رابط النسخ الخارجي غير صالح' };
  }
  if (!validated.normalized) {
    return { enabled: false, url: '', secret: '', reason: 'رابط النسخ الخارجي غير مضبوط' };
  }
  if (secret.length < BACKUP_WEBHOOK_SECRET_MIN_LENGTH) {
    return {
      enabled: false,
      url: validated.normalized,
      secret: '',
      reason: 'سر توقيع النسخ الخارجي غير مضبوط أو قصير',
    };
  }
  return { enabled: true, url: validated.normalized, secret, reason: '' };
}

/** HMAC-SHA256 hex over `${timestampSeconds}.${body}`. */
export function signBackupPush(secret: string, timestampSeconds: number, body: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestampSeconds}.${body}`, 'utf8')
    .digest('hex');
}

export function verifyBackupPushSignature(
  secret: string,
  timestampSeconds: number,
  body: string,
  signatureHex: string
): boolean {
  const expected = signBackupPush(secret, timestampSeconds, body);
  const given = String(signatureHex || '').trim().toLowerCase().replace(/^sha256=/, '');
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export async function sendBackupPush(params: {
  url: string;
  backupId: string;
  checksumSha256: string;
  body: string;
  options?: BackupPushOptions;
}): Promise<BackupPushResult> {
  const opts = params.options || {};
  const validated = validateSafeWebhookUrl(params.url);
  if (!validated.ok || !validated.normalized) {
    return { ok: false, attempts: 0, error: validated.error || 'رابط النسخ الخارجي غير مضبوط' };
  }
  const secret = String(opts.secret || '').trim();
  const fetchImpl = opts.fetchImpl || fetch;
  const sleepImpl = opts.sleepImpl || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const nowImpl = opts.nowImpl || Date.now;
  const maxAttempts = Math.min(5, Math.max(1, Math.floor(opts.maxAttempts || BACKUP_PUSH_MAX_ATTEMPTS)));
  const timeoutMs = Math.max(1_000, Math.floor(opts.timeoutMs || 8_000));
  const baseDelayMs = Math.max(0, Math.floor(opts.baseDelayMs ?? 1_000));
  const log = opts.logger || ((line: string) => console.log(line));
  const bodySha256 = crypto.createHash('sha256').update(params.body, 'utf8').digest('hex');

  let lastError = 'تعذر الاتصال بخادم النسخ الخارجي ضمن المهلة';
  let lastStatus: number | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const timestamp = Math.floor(nowImpl() / 1000);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Riad-Backup-Id': params.backupId,
      'X-Riad-Backup-Sha256': params.checksumSha256,
      'X-Riad-Backup-Body-Sha256': bodySha256,
      'X-Riad-Backup-Timestamp': String(timestamp),
      'X-Riad-Backup-Attempt': String(attempt),
    };
    if (secret) {
      headers['X-Riad-Backup-Signature'] =
        `sha256=${signBackupPush(secret, timestamp, params.body)}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(validated.normalized, {
        method: 'POST',
        headers,
        body: params.body,
        signal: controller.signal,
        redirect: 'error',
      });
      lastStatus = res.status;
      // Drain the body so the connection can close cleanly.
      await res.text().catch(() => '');
      if (res.ok) {
        log(`[BackupPush] backup ${params.backupId} delivered (HTTP ${res.status}, attempt ${attempt}/${maxAttempts})`);
        return { ok: true, attempts: attempt, status: res.status };
      }
      lastError = `رفض الخادم الخارجي النسخة (HTTP ${res.status})`;
      log(`[BackupPush] backup ${params.backupId} rejected (HTTP ${res.status}, attempt ${attempt}/${maxAttempts})`);
      if (!isRetryableStatus(res.status)) {
        return { ok: false, attempts: attempt, status: res.status, error: lastError };
      }
    } catch {
      lastStatus = undefined;
      lastError = 'تعذر الاتصال بخادم النسخ الخارجي ضمن المهلة';
      log(`[BackupPush] backup ${params.backupId} network/timeout failure (attempt ${attempt}/${maxAttempts})`);
    } finally {
      clearTimeout(timer);
    }
    if (attempt < maxAttempts && baseDelayMs > 0) {
      await sleepImpl(baseDelayMs * 2 ** (attempt - 1));
    }
  }
  return { ok: false, attempts: maxAttempts, status: lastStatus, error: lastError };
}
