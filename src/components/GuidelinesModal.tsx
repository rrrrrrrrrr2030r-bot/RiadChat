import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { useFocusTrap } from '../hooks/useFocusTrap';

/**
 * Community guidelines shown on first login (slice 5). Consent is stored
 * per user on the server; declining logs the user out.
 */
export const GuidelinesModal: React.FC = () => {
  const { currentUser, acceptGuidelines, logoutAccount } = useAppSelector(
    ({ currentUser, acceptGuidelines, logoutAccount }) => ({ currentUser, acceptGuidelines, logoutAccount }),
    shallowEqual
  );
  const [busy, setBusy] = useState(false);
  // Focus trap only — no Escape close: guidelines must be answered
  // (agree, or decline and log out), there is no dismiss path.
  const trapRef = useFocusTrap(Boolean(currentUser && !currentUser.guidelinesAcceptedAt));
  const [error, setError] = useState<string | null>(null);

  if (!currentUser || currentUser.guidelinesAcceptedAt) return null;

  const agree = async () => {
    setBusy(true);
    setError(null);
    const ok = await acceptGuidelines();
    setBusy(false);
    if (!ok) setError('تعذر حفظ موافقتك، تحقق من الاتصال وحاول مجدداً.');
  };

  return (
    <div dir="rtl" className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
      <div ref={trapRef} role="dialog" aria-modal="true" aria-label="إرشادات مجتمع رياض شات" className="w-full max-w-md rounded-3xl bg-white text-slate-800 shadow-2xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-2xl bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </span>
          <h2 className="text-lg font-display font-extrabold">إرشادات مجتمع رياض شات</h2>
        </div>
        <div className="text-sm leading-relaxed text-slate-600 space-y-2 max-h-[45vh] overflow-y-auto">
          <p>أهلاً بك في رياض شات. قبل أن تبدأ، يرجى الالتزام بما يلي:</p>
          <ul className="list-disc pr-5 space-y-1.5">
            <li>احترام جميع المستخدمين وعدم الإساءة أو التحرش أو خطاب الكراهية.</li>
            <li>عدم نشر محتوى مخالف للقوانين أو منافٍ للآداب العامة.</li>
            <li>عدم انتحال شخصية الآخرين أو مشاركة بياناتهم الخاصة.</li>
            <li>العملات والهدايا داخل التطبيق افتراضية ولا تُستبدل بنقود.</li>
            <li>يحق للإدارة تقييد أو حظر الحسابات المخالفة دون إشعار مسبق.</li>
          </ul>
          <p>بالضغط على «موافق» فأنت تقبل هذه الإرشادات وشروط الخدمة وسياسة الخصوصية.</p>
        </div>
        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-300 px-3.5 py-2.5 text-xs font-bold text-rose-700">
            {error}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void logoutAccount()}
            className="min-h-[50px] rounded-full bg-slate-100 hover:bg-slate-200 text-sm font-bold text-slate-700 cursor-pointer disabled:opacity-60"
          >
            غير موافق والخروج
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void agree()}
            className="min-h-[50px] rounded-full bg-teal-600 hover:bg-teal-700 text-sm font-extrabold text-white cursor-pointer disabled:opacity-60"
          >
            {busy ? 'جارٍ الحفظ...' : 'موافق'}
          </button>
        </div>
      </div>
    </div>
  );
};
