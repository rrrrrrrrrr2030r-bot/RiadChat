import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import nodemailer from 'nodemailer';

export type Agency2FAChannel = 'sms' | 'email' | 'whatsapp';

export interface Agency2FAChallenge {
  userId: string;
  channel: Agency2FAChannel;
  destination: string;
  maskedDestination: string;
  otpHash: string;
  otpSalt: string;
  expiresAt: number;
  resendAvailableAt: number;
  attempts: number;
}

export interface Agency2FATokenPayload {
  uid: string;
  jti: string;
  channel: Agency2FAChannel;
  iat?: number;
  exp: number;
}

export const AGENCY_2FA_COOKIE_NAME = 'riad_agency_2fa';
export const AGENCY_2FA_SESSION_MS = 30 * 60 * 1000; // 30 minutes
export const AGENCY_2FA_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const AGENCY_2FA_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const AGENCY_2FA_MAX_ATTEMPTS = 5;

export function maskEmail(email?: string): string {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return '';
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '';
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local[0]}${'*'.repeat(Math.min(5, Math.max(2, local.length - 2)))}${local[local.length - 1]}@${domain}`;
}

export function maskPhone(phone?: string): string {
  const clean = String(phone || '').trim();
  if (!clean) return '';
  const digits = clean.replace(/[^\d+]/g, '');
  if (digits.length < 6) return '***';
  const prefix = digits.slice(0, Math.min(4, digits.length - 2));
  const suffix = digits.slice(-2);
  return `${prefix}${'•'.repeat(Math.max(4, digits.length - prefix.length - suffix.length))}${suffix}`;
}

function hashOtp(code: string, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(code, salt, 32).toString('hex');
  return { hash, salt };
}

function verifyOtpHash(code: string, hash: string, salt: string): boolean {
  try {
    const derived = crypto.scryptSync(code, salt, 32);
    const expected = Buffer.from(hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function isSmsDeliveryConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
}

/**
 * WhatsApp OTP delivery is provider-agnostic and gated OFF until the owner
 * configures a provider with his own identity/payment. Two supported paths:
 * 1. Twilio WhatsApp: TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN +
 *    TWILIO_WHATSAPP_FROM (approved WhatsApp sender, e.g. whatsapp:+1...).
 * 2. Generic HTTPS webhook: WHATSAPP_OTP_WEBHOOK_URL (+ optional
 *    WHATSAPP_OTP_WEBHOOK_TOKEN bearer) receiving JSON {to, code, text}.
 * Until one path is configured no code is stored or sent.
 */
export function isWhatsAppDeliveryConfigured(): boolean {
  const twilioWhatsApp = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_WHATSAPP_FROM?.trim()
  );
  const webhook = Boolean(process.env.WHATSAPP_OTP_WEBHOOK_URL?.trim());
  return twilioWhatsApp || webhook;
}

export function isEmailDeliveryConfigured(): boolean {
  const hasBrevo = Boolean(process.env.BREVO_API_KEY?.trim());
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  const hasSmtp = Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
  return hasBrevo || hasResend || hasSmtp;
}

function parseSenderAddress(raw: string): { email: string; name?: string } | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const bracket = clean.match(/^(.*?)<([^>]+)>$/);
  if (bracket) {
    const name = bracket[1].trim().replace(/^"|"$/g, '').trim();
    const email = bracket[2].trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { email, ...(name ? { name } : {}) } : null;
  }
  const email = clean.toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { email } : null;
}


export interface EmailSendResult {
  ok: boolean;
  deliveryMode: 'brevo' | 'resend' | 'smtp' | 'dev_preview';
  error?: string;
  /** Machine-readable failure class for logs/UI, never provider secrets. */
  errorCode?: 'provider_restricted' | 'provider_rejected' | 'network' | 'not_configured';
}

/**
 * Send one email via Brevo (when BREVO_API_KEY is set), else Resend, with
 * SMTP as the final fallback when configured. Brevo/Resend go over HTTPS,
 * which matters on Railway plans below Pro where outbound SMTP is disabled.
 * A verified Brevo single sender (e.g. the owner's Gmail) can deliver to
 * any recipient on the free plan without a custom domain; the Resend shared
 * testing sender cannot.
 *
 * Known root cause this guards against: Resend's shared testing sender
 * `onboarding@resend.dev` may only deliver to the Resend account owner's
 * own address until a custom domain is verified — sends to any other
 * domain (e.g. muse.ai) are rejected with 403 validation_error while
 * the owner's Gmail succeeds. The fallback + classified error make that
 * visible instead of a generic failure.
 */
export interface EmailProviderDeps {
  /** Injectable for tests with a mock provider; defaults to global fetch. */
  fetchFn?: typeof fetch;
  /** Injectable SMTP sender for tests; defaults to nodemailer. */
  smtpSend?: (mail: { from: string; to: string; subject: string; text?: string; html?: string }) => Promise<void>;
  retryDelayMs?: number;
}

export async function sendEmailWithFallback(
  params: {
    destination: string;
    subject: string;
    text?: string;
    html?: string;
    isProd: boolean;
    logTag: string;
  },
  deps: EmailProviderDeps = {}
): Promise<EmailSendResult> {
  const { destination, subject, text, html, isProd, logTag } = params;
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const hasSmtp = Boolean(smtpHost && smtpUser && smtpPass);
  const emailFrom =
    process.env.OTP_EMAIL_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    (resendKey
      ? 'Marah <onboarding@resend.dev>'
      : process.env.SMTP_FROM?.trim() || smtpUser) ||
    'security@riadchat.app';
  const masked = maskEmail(destination);
  let lastError: EmailSendResult | null = null;

  const brevoKey = process.env.BREVO_API_KEY?.trim();
  const brevoFromRaw =
    process.env.BREVO_FROM?.trim() ||
    process.env.OTP_EMAIL_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim();
  const brevoSender = brevoFromRaw ? parseSenderAddress(brevoFromRaw) : null;

  if (brevoKey) {
    if (!brevoSender) {
      console.error(
        `[${logTag}] Brevo sender not configured: to=${masked} ` +
        `(set BREVO_FROM to a verified sender address)`
      );
      lastError = {
        ok: false,
        deliveryMode: 'brevo',
        errorCode: 'not_configured',
        error: 'خدمة بريد Brevo غير مكتملة في إعدادات السيرفر — أضف عنوان مرسل موثّق في BREVO_FROM',
      };
    } else {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await (deps.fetchFn || fetch)('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'api-key': brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              sender: brevoSender,
              to: [{ email: destination }],
              subject,
              textContent: text,
              htmlContent: html,
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (res.ok) return { ok: true, deliveryMode: 'brevo' };
          if ((res.status === 429 || res.status >= 500) && attempt === 0) {
            await new Promise((r) => setTimeout(r, deps.retryDelayMs ?? 400));
            continue;
          }
          const errText = await res.text().catch(() => '');
          let providerCode = '';
          let providerMessage = '';
          try {
            const parsed = JSON.parse(errText);
            providerCode = String(parsed?.code || '');
            providerMessage = String(parsed?.message || '');
          } catch { /* non-JSON provider error */ }
          const senderProblem =
            res.status === 403 &&
            /sender|verif|domain|authenticated/i.test(`${providerCode} ${providerMessage}`);
          console.error(
            `[${logTag}] Brevo rejected: status=${res.status} code=${providerCode || 'unknown'} ` +
            `to=${masked} from=${brevoSender.email} msg=${providerMessage.slice(0, 160)}`
          );
          lastError = {
            ok: false,
            deliveryMode: 'brevo',
            errorCode: senderProblem ? 'provider_restricted' : 'provider_rejected',
            error: senderProblem
              ? 'مزود البريد يرفض عنوان المرسل حتى يتم توثيقه في Brevo — تحقق من BREVO_FROM'
              : 'تعذر إرسال رمز الدخول إلى البريد حالياً — حاول مجدداً بعد قليل',
          };
        } catch (err) {
          console.error(`[${logTag}] Brevo network error: to=${masked}`, err instanceof Error ? err.message : err);
          lastError = { ok: false, deliveryMode: 'brevo', errorCode: 'network', error: 'حدث خطأ شبكي أثناء إرسال البريد — حاول مجدداً' };
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, deps.retryDelayMs ?? 400));
            continue;
          }
        }
        break;
      }
    }
    if (lastError && !resendKey && !hasSmtp) return lastError;
    if (lastError) console.error(`[${logTag}] Falling back to Resend/SMTP for to=${masked}`);
  }

  if (resendKey) {
   for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await (deps.fetchFn || fetch)('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: emailFrom, to: [destination], subject, text, html }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) return { ok: true, deliveryMode: 'resend' };
      // Transient provider failure (rate limit / 5xx): one retry before
      // falling back, so a blip does not fail the user's login code.
      if ((res.status === 429 || res.status >= 500) && attempt === 0) {
        await new Promise((r) => setTimeout(r, deps.retryDelayMs ?? 400));
        continue;
      }
      const errText = await res.text().catch(() => '');
      let providerName = '';
      let providerMessage = '';
      try {
        const parsed = JSON.parse(errText);
        providerName = String(parsed?.name || '');
        providerMessage = String(parsed?.message || '');
      } catch { /* non-JSON provider error */ }
      const restricted =
        res.status === 403 &&
        /testing emails|verify a domain|own email/i.test(providerMessage);
      console.error(
        `[${logTag}] Resend rejected: status=${res.status} name=${providerName || 'unknown'} ` +
        `to=${masked} from=${emailFrom} msg=${providerMessage.slice(0, 160)}`
      );
      lastError = {
        ok: false,
        deliveryMode: 'resend',
        errorCode: restricted ? 'provider_restricted' : 'provider_rejected',
        error: restricted
          ? 'مزود البريد الحالي يرسل فقط إلى بريد مالك الحساب حتى يتم توثيق نطاق إرسال خاص — جرّب بريداً آخر أو سجّل بكلمة المرور'
          : 'تعذر إرسال رمز الدخول إلى البريد حالياً — حاول مجدداً بعد قليل',
      };
    } catch (err) {
      console.error(`[${logTag}] Resend network error: to=${masked}`, err instanceof Error ? err.message : err);
      lastError = { ok: false, deliveryMode: 'resend', errorCode: 'network', error: 'حدث خطأ شبكي أثناء إرسال البريد — حاول مجدداً' };
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, deps.retryDelayMs ?? 400));
        continue;
      }
    }
    break;
   }
    if (!hasSmtp && lastError) return lastError;
    console.error(`[${logTag}] Falling back to SMTP for to=${masked}`);
  }

  if (hasSmtp) {
    try {
      const smtpPort = Number(process.env.SMTP_PORT || 587);
      const smtpSecure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || smtpPort === 465;
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure,
        auth: { user: smtpUser, pass: smtpPass },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
      });
      // SMTP must send from an address the account owns; the Resend testing
      // sender would be rejected/spoofed here.
      const smtpFrom =
        process.env.SMTP_FROM?.trim() ||
        (emailFrom.includes('onboarding@resend.dev') ? smtpUser! : emailFrom);
      if (deps.smtpSend) {
        await deps.smtpSend({ from: smtpFrom, to: destination, subject, text, html });
      } else {
        await transporter.sendMail({ from: smtpFrom, to: destination, subject, text, html });
      }
      return { ok: true, deliveryMode: 'smtp' };
    } catch (err) {
      const code = (err as { code?: string; responseCode?: number })?.code || '';
      const responseCode = (err as { responseCode?: number })?.responseCode || '';
      console.error(`[${logTag}] SMTP failed: to=${masked} code=${code} responseCode=${responseCode}`,
        err instanceof Error ? err.message.slice(0, 200) : err);
      // Prefer the classified earlier-provider error (e.g. domain/sender
      // restriction) when several providers failed — it tells the
      // user/owner what to fix.
      if (lastError) return lastError;
      return {
        ok: false,
        deliveryMode: 'smtp',
        errorCode: 'provider_rejected',
        error: 'تعذر الإرسال عبر خادم البريد حالياً — جرّب بريداً آخر أو سجّل بكلمة المرور',
      };
    }
  }

  if (isProd) {
    return {
      ok: false,
      deliveryMode: 'smtp',
      errorCode: 'not_configured',
      error: 'خدمة البريد غير مفعّلة في إعدادات السيرفر بعد — أضف BREVO_API_KEY مع BREVO_FROM موثّق أو RESEND_API_KEY مع نطاق موثّق أو إعدادات SMTP في Railway',
    };
  }
  return { ok: true, deliveryMode: 'dev_preview' };
}

export async function dispatchAgencyOtp(params: {
  channel: Agency2FAChannel;
  destination: string;
  code: string;
  userName: string;
  isProd: boolean;
}): Promise<{
  ok: boolean;
  deliveryMode: 'twilio' | 'whatsapp' | 'brevo' | 'resend' | 'smtp' | 'dev_preview';
  previewOtp?: string;
  error?: string;
}> {
  const { channel, destination, code, userName, isProd } = params;

  if (channel === 'whatsapp') {
    const text = `مرح: رمز الدخول هو ${code} (صالح لمدة 5 دقائق). لا تشاركه مع أي شخص.`;
    const webhookUrl = process.env.WHATSAPP_OTP_WEBHOOK_URL?.trim();
    if (webhookUrl) {
      try {
        const token = process.env.WHATSAPP_OTP_WEBHOOK_TOKEN?.trim();
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ to: destination, code, text, userName }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) {
          console.error('[WhatsAppOTP] webhook failed:', res.status);
          return { ok: false, deliveryMode: 'whatsapp', error: 'تعذر إرسال رمز واتساب حالياً — سجّل دخولك بكلمة المرور' };
        }
        return { ok: true, deliveryMode: 'whatsapp' };
      } catch (err) {
        console.error('[WhatsAppOTP] webhook error:', err instanceof Error ? err.message : err);
        return { ok: false, deliveryMode: 'whatsapp', error: 'حدث خطأ شبكي أثناء إرسال رمز واتساب' };
      }
    }
    const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
    const fromRaw = process.env.TWILIO_WHATSAPP_FROM?.trim();
    if (sid && authToken && fromRaw) {
      try {
        const from = fromRaw.startsWith('whatsapp:') ? fromRaw : `whatsapp:${fromRaw}`;
        const to = destination.startsWith('whatsapp:') ? destination : `whatsapp:${destination}`;
        const body = new URLSearchParams({ To: to, From: from, Body: text });
        const auth = Buffer.from(`${sid}:${authToken}`).toString('base64');
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
          {
            method: 'POST',
            headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
            signal: AbortSignal.timeout(10000),
          }
        );
        if (!res.ok) {
          console.error('[WhatsAppOTP] Twilio WhatsApp failed:', res.status);
          return { ok: false, deliveryMode: 'whatsapp', error: 'تعذر إرسال رمز واتساب حالياً — سجّل دخولك بكلمة المرور' };
        }
        return { ok: true, deliveryMode: 'whatsapp' };
      } catch (err) {
        console.error('[WhatsAppOTP] Twilio WhatsApp error:', err instanceof Error ? err.message : err);
        return { ok: false, deliveryMode: 'whatsapp', error: 'حدث خطأ شبكي أثناء إرسال رمز واتساب' };
      }
    }
    if (isProd) {
      return {
        ok: false,
        deliveryMode: 'whatsapp',
        error: 'خدمة كود واتساب غير مفعّلة حالياً — سجّل دخولك بكلمة المرور',
      };
    }
    return { ok: true, deliveryMode: 'dev_preview', previewOtp: code };
  }

  if (channel === 'sms') {
    const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
    const fromNumber = process.env.TWILIO_FROM_NUMBER?.trim();
    if (sid && authToken && fromNumber) {
      try {
        const body = new URLSearchParams({
          To: destination,
          From: fromNumber,
          Body: `مرح: رمز المصادقة الثنائية للوكيل هو ${code} (صالح لمدة 5 دقائق). لا تشاركه مع أي شخص.`,
        });
        const auth = Buffer.from(`${sid}:${authToken}`).toString('base64');
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: body.toString(),
          }
        );
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          console.error('[Agency2FA] Twilio SMS failed:', res.status, errText.slice(0, 200));
          return {
            ok: false,
            deliveryMode: 'twilio',
            error: 'تعذر إرسال رسالة SMS عبر مزود الخدمة حالياً — جرب قناة البريد الإلكتروني',
          };
        }
        return { ok: true, deliveryMode: 'twilio' };
      } catch (err) {
        console.error('[Agency2FA] Twilio SMS error:', err);
        return {
          ok: false,
          deliveryMode: 'twilio',
          error: 'حدث خطأ شبكي أثناء إرسال رسالة SMS',
        };
      }
    }
    if (isProd) {
      return {
        ok: false,
        deliveryMode: 'twilio',
        error: 'خدمة رسائل SMS غير مفعّلة في إعدادات السيرفر بعد — يرجى استخدام البريد الإلكتروني أو إعداد Twilio',
      };
    }
    return { ok: true, deliveryMode: 'dev_preview', previewOtp: code };
  }

  const result = await sendEmailWithFallback({
    destination,
    subject: 'رمز المصادقة الثنائية (2FA) لصلاحيات الوكيل — مرح',
    text: `مرحباً ${userName}،\n\nرمز التحقق الثنائي لدخول بوابة الوكيل في مرح هو: ${code}\nصالح لمدة 5 دقائق فقط.\nإذا لم تطلب هذا الرمز، يرجى تغيير كلمة المرور فوراً.`,
    isProd,
    logTag: 'Agency2FA',
  });
  return { ...result, previewOtp: result.deliveryMode === 'dev_preview' ? code : undefined };
}

export async function dispatchEmailLoginOtp(params: {
  destination: string;
  code: string;
  userName: string;
  isProd: boolean;
}): Promise<{
  ok: boolean;
  deliveryMode: 'brevo' | 'resend' | 'smtp' | 'dev_preview';
  previewOtp?: string;
  error?: string;
  errorCode?: EmailSendResult['errorCode'];
}> {
  const { destination, code, userName, isProd } = params;
  const result = await sendEmailWithFallback({
    destination,
    subject: 'رمز دخول مرح — أكده الآن',
    text: `مرحباً ${userName}،\n\nرمز الدخول إلى مرح هو: ${code}\nصالح لمدة 5 دقائق فقط.\nلا تشارك هذا الرمز مع أي شخص. إذا لم تطلبه، تجاهل هذه الرسالة.`,
    isProd,
    logTag: 'EmailLogin OTP',
  });
  return { ...result, previewOtp: result.deliveryMode === 'dev_preview' ? code : undefined };
}

export class Agency2FAManager {
  private secret: string;
  private readonly challenges = new Map<string, Agency2FAChallenge>();
  private readonly revokedJtis = new Map<string, number>();
  private readonly revokedBeforeByUser = new Map<string, number>();

  constructor(sessionSecret: string) {
    this.secret = crypto
      .createHmac('sha256', sessionSecret)
      .update('riad-chat-agency-2fa-v1')
      .digest('hex');
  }

  updateSecret(sessionSecret: string): void {
    this.secret = crypto
      .createHmac('sha256', sessionSecret)
      .update('riad-chat-agency-2fa-v1')
      .digest('hex');
  }

  private pruneRevoked() {
    const now = Date.now();
    for (const [jti, exp] of this.revokedJtis.entries()) {
      if (exp <= now) this.revokedJtis.delete(jti);
    }
  }

  signToken(userId: string, channel: Agency2FAChannel): { token: string; expiresAt: number; jti: string } {
    const now = Date.now();
    const expiresAt = now + AGENCY_2FA_SESSION_MS;
    const jti = crypto.randomBytes(12).toString('hex');
    const payload = Buffer.from(
      JSON.stringify({ uid: userId, jti, channel, iat: now, exp: expiresAt } satisfies Agency2FATokenPayload)
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
    return { token: `${payload}.${sig}`, expiresAt, jti };
  }

  verifyToken(token: string | undefined, expectedUserId?: string): Agency2FATokenPayload | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Agency2FATokenPayload;
      if (!parsed.uid || !parsed.jti || !parsed.exp) return null;
      if (parsed.exp <= Date.now()) return null;
      if (expectedUserId && parsed.uid !== expectedUserId) return null;
      this.pruneRevoked();
      if (this.revokedJtis.has(parsed.jti)) return null;
      const revokedBefore = this.revokedBeforeByUser.get(parsed.uid) || 0;
      const issuedAt = typeof parsed.iat === 'number' ? parsed.iat : parsed.exp - AGENCY_2FA_SESSION_MS;
      if (revokedBefore > 0 && issuedAt <= revokedBefore) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  extractTokenFromRequest(req: Request): string {
    const headerToken = String(req.header('X-Agency-2FA-Token') || '').trim();
    if (headerToken) return headerToken;
    const rawCookie = req.headers.cookie;
    if (!rawCookie) return '';
    for (const part of rawCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === AGENCY_2FA_COOKIE_NAME) {
        try {
          return decodeURIComponent(part.slice(idx + 1).trim());
        } catch {
          return part.slice(idx + 1).trim();
        }
      }
    }
    return '';
  }

  private isSecureRequest(req: Request): boolean {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return req.secure || forwardedProto === 'https' || process.env.NODE_ENV === 'production';
  }

  setCookie(req: Request, res: Response, token: string): void {
    const secure = this.isSecureRequest(req);
    const maxAgeSec = Math.floor(AGENCY_2FA_SESSION_MS / 1000);
    const parts = [
      `${AGENCY_2FA_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      `Max-Age=${maxAgeSec}`,
      secure ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (secure) {
      parts.push('Secure', 'Partitioned');
    }
    res.append('Set-Cookie', parts.join('; '));
  }

  clearCookie(req: Request, res: Response): void {
    const secure = this.isSecureRequest(req);
    const parts = [
      `${AGENCY_2FA_COOKIE_NAME}=`,
      'Path=/',
      'HttpOnly',
      'Max-Age=0',
      secure ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (secure) {
      parts.push('Secure', 'Partitioned');
    }
    res.append('Set-Cookie', parts.join('; '));
  }

  revokeFromRequest(req: Request, res: Response): void {
    const token = this.extractTokenFromRequest(req);
    const parsed = this.verifyToken(token);
    if (parsed) {
      this.revokedJtis.set(parsed.jti, parsed.exp);
    }
    this.clearCookie(req, res);
  }

  revokeAllForUser(userId: string): void {
    this.challenges.delete(userId);
    this.revokedBeforeByUser.set(userId, Date.now());
  }

  createChallenge(userId: string, channel: Agency2FAChannel, destination: string): {
    ok: boolean;
    code?: string;
    challenge?: Agency2FAChallenge;
    retryAfterSec?: number;
  } {
    const existing = this.challenges.get(userId);
    const now = Date.now();
    if (existing && existing.resendAvailableAt > now) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resendAvailableAt - now) / 1000));
      return { ok: false, retryAfterSec };
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const hashed = hashOtp(code);
    const challenge: Agency2FAChallenge = {
      userId,
      channel,
      destination,
      maskedDestination: channel === 'email' ? maskEmail(destination) : maskPhone(destination),
      otpHash: hashed.hash,
      otpSalt: hashed.salt,
      expiresAt: now + AGENCY_2FA_OTP_TTL_MS,
      resendAvailableAt: now + AGENCY_2FA_RESEND_COOLDOWN_MS,
      attempts: 0,
    };
    this.challenges.set(userId, challenge);
    return { ok: true, code, challenge };
  }

  verifyChallenge(userId: string, submittedCode: string): {
    ok: boolean;
    error?: string;
    channel?: Agency2FAChannel;
    destination?: string;
  } {
    const challenge = this.challenges.get(userId);
    if (!challenge) {
      return { ok: false, error: 'لم يتم طلب رمز تحقق أو انتهت صلاحيته — اطلب رمزاً جديداً' };
    }
    if (challenge.expiresAt <= Date.now()) {
      this.challenges.delete(userId);
      return { ok: false, error: 'انتهت صلاحية رمز التحقق (5 دقائق) — يرجى طلب رمز جديد' };
    }
    if (challenge.attempts >= AGENCY_2FA_MAX_ATTEMPTS) {
      this.challenges.delete(userId);
      return { ok: false, error: 'تم تجاوز الحد الأقصى للمحاولات الخاطئة — اطلب رمزاً جديداً' };
    }

    const cleanCode = String(submittedCode || '').replace(/\D/g, '').trim();
    if (cleanCode.length !== 6) {
      return { ok: false, error: 'يرجى إدخال رمز التحقق المكون من 6 أرقام' };
    }

    if (!verifyOtpHash(cleanCode, challenge.otpHash, challenge.otpSalt)) {
      challenge.attempts += 1;
      const remaining = Math.max(0, AGENCY_2FA_MAX_ATTEMPTS - challenge.attempts);
      if (remaining === 0) {
        this.challenges.delete(userId);
        return { ok: false, error: 'رمز التحقق غير صحيح وتم إلغاء المحاولة — اطلب رمزاً جديداً' };
      }
      return {
        ok: false,
        error: `رمز التحقق غير صحيح — تبقى لديك ${remaining} محاولات`,
      };
    }

    // Single-use OTP: consume immediately upon verification
    this.challenges.delete(userId);
    return {
      ok: true,
      channel: challenge.channel,
      destination: challenge.destination,
    };
  }

  getActiveSession(req: Request, userId: string): Agency2FATokenPayload | null {
    const token = this.extractTokenFromRequest(req);
    return this.verifyToken(token, userId);
  }

  createMiddleware<TReq extends Request & { authUser?: { id: string } }>() {
    return (req: TReq, res: Response, next: NextFunction) => {
      const user = req.authUser;
      if (!user) {
        res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً', code: 'AUTH_REQUIRED' });
        return;
      }
      const active = this.getActiveSession(req, user.id);
      if (!active) {
        res.status(403).json({
          error: 'مطلوب تأكيد المصادقة الثنائية (2FA) لصلاحيات الوكيل قبل تنفيذ هذه العملية',
          code: 'AGENCY_2FA_REQUIRED',
        });
        return;
      }
      next();
    };
  }
}
