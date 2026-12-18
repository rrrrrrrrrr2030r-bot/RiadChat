// Unified API error handling (slice 11): every failure leaves as JSON with
// a clear Arabic message and a stable machine code; internals (stack,
// parser details) stay in server logs only, never in the response.
import type { NextFunction, Request, Response } from 'express';

export function apiNotFound(req: Request, res: Response) {
  res.status(404).json({
    ok: false,
    error: 'المسار المطلوب غير موجود',
    code: 'API_NOT_FOUND',
    path: req.path,
  });
}

export function jsonErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (res.headersSent) {
    next(err);
    return;
  }
  const e = err as { type?: string; status?: number; statusCode?: number; message?: string };
  const status = Number(e?.status || e?.statusCode || 500);
  if (e?.type === 'entity.parse.failed' || (err instanceof SyntaxError && status === 400)) {
    res.status(400).json({ ok: false, error: 'صيغة البيانات المرسلة غير صحيحة', code: 'BAD_JSON' });
    return;
  }
  if (e?.type === 'entity.too.large' || status === 413) {
    res.status(413).json({ ok: false, error: 'حجم البيانات المرسلة كبير جداً', code: 'PAYLOAD_TOO_LARGE' });
    return;
  }
  // Unexpected: log server-side with route context, answer generically.
  console.error(`[api-error] ${req.method} ${req.path}`, err);
  res.status(status >= 400 && status < 600 ? status : 500).json({
    ok: false,
    error: 'حدث خطأ غير متوقع في الخادم، حاول مجدداً بعد قليل',
    code: 'INTERNAL_ERROR',
  });
}
