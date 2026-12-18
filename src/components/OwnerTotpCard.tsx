import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';

// Slice 20: owner-only TOTP 2FA card in the admin panel. Disabled by
// default; setup shows the secret once (type it into an authenticator
// app), confirmation requires a correct code before anything is
// enforced, and recovery codes are shown once to save offline. When
// enabled, entering a code here opens a 10-minute window for sensitive
// owner actions (coin grants, password resets, backups, ...). Login
// itself is never gated, so the owner cannot be locked out of the app.

interface TotpStatus {
  enabled: boolean;
  pending: boolean;
  recoveryCodesRemaining: number;
  stepUpActive: boolean;
}

async function api(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

export const OwnerTotpCard: React.FC = () => {
  const { showToast } = useAppSelector(
    ({ showToast }) => ({ showToast }),
    shallowEqual
  );
  const [status, setStatus] = useState<TotpStatus | null>(null);
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const res = await api('/api/admin/totp/status');
    if (res.ok) {
      setStatus({
        enabled: Boolean(res.enabled),
        pending: Boolean(res.pending),
        recoveryCodesRemaining: Number(res.recoveryCodesRemaining) || 0,
        stepUpActive: Boolean(res.stepUpActive),
      });
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };

  const beginSetup = () => run(async () => {
    const res = await api('/api/admin/totp/setup', {});
    if (res.ok) {
      setSecret(String(res.secret || ''));
      setRecoveryCodes([]);
      showToast('أدخل المفتاح في تطبيق المصادقة ثم أكّد برمز صحيح', 'success');
    } else showToast(String(res.error || 'تعذر بدء الإعداد'), 'error');
    await refresh();
  });

  const confirmSetup = () => run(async () => {
    const res = await api('/api/admin/totp/confirm', { code });
    if (res.ok) {
      setSecret('');
      setCode('');
      setRecoveryCodes((res.recoveryCodes as string[]) || []);
      showToast('فُعّل التحقق بخطوتين — احفظ رموز الاسترداد الآن', 'success');
    } else showToast(String(res.error || 'رمز غير صحيح'), 'error');
    await refresh();
  });

  const verifyStepUp = () => run(async () => {
    const res = await api('/api/admin/totp/verify', { code });
    if (res.ok) {
      setCode('');
      showToast('تم التأكيد — الإجراءات الحساسة مفتوحة 10 دقائق', 'success');
    } else showToast(String(res.error || 'رمز غير صحيح'), 'error');
    await refresh();
  });

  const disable = () => run(async () => {
    if (!window.confirm('إيقاف التحقق بخطوتين؟ ستحتاج رمزاً صحيحاً أو رمز استرداد.')) return;
    const res = await api('/api/admin/totp/disable', { code });
    if (res.ok) {
      setCode('');
      setRecoveryCodes([]);
      showToast('أُوقف التحقق بخطوتين', 'success');
    } else showToast(String(res.error || 'رمز غير صحيح'), 'error');
    await refresh();
  });

  const regenerate = () => run(async () => {
    const res = await api('/api/admin/totp/recovery-codes', { code });
    if (res.ok) {
      setCode('');
      setRecoveryCodes((res.recoveryCodes as string[]) || []);
      showToast('رموز استرداد جديدة — القديمة لم تعد صالحة', 'success');
    } else showToast(String(res.error || 'رمز غير صحيح'), 'error');
    await refresh();
  });

  if (!status) return null;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <h3 className="mb-1 flex items-center gap-2 font-black">
        {status.enabled ? <ShieldCheck className="text-emerald-600" /> : <ShieldOff className="text-slate-400" />}
        التحقق بخطوتين للمالك (TOTP)
      </h3>
      <p className="mb-2 text-xs leading-5 text-slate-500">
        {status.enabled
          ? `مفعّل. الإجراءات الحساسة (منح عملات، إعادة كلمات سر، نسخ احتياطي) تطلب رمز تطبيق المصادقة، والتأكيد يفتحها 10 دقائق. رموز الاسترداد المتبقية: ${status.recoveryCodesRemaining}. الدخول نفسه لا يُقفل أبداً بهذا الرمز.`
          : 'غير مفعّل. عند تفعيله تطلب الإجراءات الحساسة في لوحة المالك رمزاً من تطبيق مصادقة (مثل Google Authenticator)، دون قفل تسجيل الدخول.'}
        {status.enabled && status.stepUpActive ? ' التأكيد الحالي سارٍ الآن.' : ''}
      </p>

      {secret && (
        <div className="mb-2 rounded-xl bg-amber-50 p-2 text-xs leading-5 text-amber-900">
          <div className="font-black">المفتاح السري — يظهر مرة واحدة:</div>
          <div dir="ltr" className="break-all font-mono text-sm font-bold">{secret}</div>
          <div>أدخله يدوياً في تطبيق المصادقة (حساب RiadChat) ثم أدخل الرمز المكوّن من 6 أرقام للتأكيد. لا يُفرض شيء قبل التأكيد، وتنتهي مهلة الإعداد بعد 10 دقائق.</div>
        </div>
      )}

      {recoveryCodes.length > 0 && (
        <div className="mb-2 rounded-xl bg-emerald-50 p-2 text-xs leading-5 text-emerald-900">
          <div className="font-black">رموز الاسترداد — تظهر مرة واحدة، احفظها خارج الهاتف:</div>
          <div dir="ltr" className="grid grid-cols-2 gap-1 font-mono font-bold">
            {recoveryCodes.map((c) => <span key={c}>{c}</span>)}
          </div>
          <div>كل رمز يعمل مرة واحدة بدل رمز التطبيق إن فقدت الهاتف.</div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(secret || status.enabled) && (
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="رمز 6 أرقام أو رمز استرداد"
            inputMode="numeric"
            autoComplete="one-time-code"
            className="min-h-[44px] w-52 rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
        )}
        {!status.enabled && !secret && (
          <button type="button" disabled={busy} onClick={() => void beginSetup()} className="flex min-h-[44px] items-center gap-1 rounded-xl bg-violet-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50">
            <KeyRound size={15} /> بدء إعداد التحقق بخطوتين
          </button>
        )}
        {!status.enabled && secret && (
          <>
            <button type="button" disabled={busy || !code} onClick={() => void confirmSetup()} className="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50">
              تأكيد وتفعيل
            </button>
            <button type="button" disabled={busy} onClick={() => { setSecret(''); void api('/api/admin/totp/cancel', {}).then(refresh); }} className="min-h-[44px] rounded-xl bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700 disabled:opacity-50">
              إلغاء الإعداد
            </button>
          </>
        )}
        {status.enabled && (
          <>
            <button type="button" disabled={busy || !code} onClick={() => void verifyStepUp()} className="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50">
              تأكيد لفتح الإجراءات الحساسة
            </button>
            <button type="button" disabled={busy || !code} onClick={() => void regenerate()} className="min-h-[44px] rounded-xl bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700 disabled:opacity-50">
              رموز استرداد جديدة
            </button>
            <button type="button" disabled={busy || !code} onClick={() => void disable()} className="min-h-[44px] rounded-xl bg-rose-100 px-4 py-2 text-sm font-black text-rose-700 disabled:opacity-50">
              إيقاف التحقق
            </button>
          </>
        )}
      </div>
    </section>
  );
};
