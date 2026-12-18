import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import {
  PUSH_MESSAGES,
  browserPushEnv,
  disablePush,
  enablePush,
  getPushUiState,
  type PushUiState,
} from '../utils/webPush';

// Slice 19: Web Push opt-in in account settings. Every state is honest:
// unsupported browser, server without VAPID, denied permission, and a
// real subscription are shown as they are — no fake "enabled".
export const PushNotificationsCard: React.FC = () => {
  const [state, setState] = useState<PushUiState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getPushUiState(browserPushEnv())
      .then((s) => {
        if (alive) setState(s);
      })
      .catch(() => {
        if (alive) setError('تعذر التحقق من حالة إشعارات الدفع.');
      });
    return () => {
      alive = false;
    };
  }, []);

  const toggle = useCallback(async () => {
    if (busy || !state) return;
    setBusy(true);
    setError(null);
    try {
      const env = browserPushEnv();
      setState(state === 'subscribed' ? await disablePush(env) : await enablePush(env));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء تغيير إشعارات الدفع.');
    } finally {
      setBusy(false);
    }
  }, [busy, state]);

  const canToggle = state === 'subscribed' || state === 'unsubscribed';

  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
          {state === 'subscribed' ? (
            <Bell className="w-4 h-4 shrink-0 text-amber-300" />
          ) : (
            <BellOff className="w-4 h-4 shrink-0 text-slate-400" />
          )}
          إشعارات الدفع على هذا الجهاز
        </div>
        <div className="text-[11px] text-slate-400">
          {error || (state ? PUSH_MESSAGES[state] : 'جارٍ التحقق من حالة الإشعارات...')}
        </div>
      </div>
      {canToggle && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggle()}
          className="min-h-[44px] px-4 rounded-full bg-amber-400/15 hover:bg-amber-400/25 border border-amber-300/40 text-amber-100 text-[11px] sm:text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
        >
          {busy ? 'جارٍ...' : state === 'subscribed' ? 'إيقاف' : 'تفعيل'}
        </button>
      )}
    </div>
  );
};
