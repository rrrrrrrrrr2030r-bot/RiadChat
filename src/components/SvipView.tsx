import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Crown, Gift, ScrollText, X } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';
import { formatCompactNumber } from '../utils/format';
import type { SvipLevelInfo, SvipPrivilege } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface SvipData {
  level: number;
  points: number;
  expiresAt: number | null;
  validityDays: number;
  nextLevel: { level: number; pointsRequired: number; pointsRemaining: number } | null;
  dailyGiftGold: number;
  levels: SvipLevelInfo[];
  privileges: Array<SvipPrivilege & { unlocked: boolean }>;
  settings: { doNotDisturb: boolean; antiTrack: boolean };
}

async function api(path: string, body?: unknown, method?: string) {
  const res = await fetch(resolveApiUrl(path), {
    method: method || (body === undefined ? 'GET' : 'POST'),
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

const LEVEL_GRADIENTS = [
  'from-slate-500 to-slate-700',
  'from-sky-500 to-blue-700',
  'from-teal-500 to-emerald-700',
  'from-violet-500 to-purple-700',
  'from-fuchsia-500 to-pink-700',
  'from-rose-500 to-red-700',
  'from-amber-500 to-orange-700',
  'from-yellow-400 to-amber-600',
  'from-indigo-500 to-violet-800',
  'from-purple-600 to-fuchsia-800',
  'from-rose-600 to-purple-900',
  'from-amber-300 via-yellow-500 to-amber-700',
];

/** Luxury dark SVIP page: levels 1–12, privileges, daily gift, rules. */
export const SvipView: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { currentUser, showToast, openWallet, freeRewardsEnabled } = useAppSelector(
    (app) => ({
      currentUser: app.currentUser,
      showToast: app.showToast,
      openWallet: app.openWallet,
      freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true,
    }),
    shallowEqual
  );
  const [data, setData] = useState<SvipData | null>(null);
  const [selected, setSelected] = useState(1);
  const [showRules, setShowRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const trapRef = useFocusTrap(open, onClose);

  const refresh = useCallback(async () => {
    const res = await api('/api/svip/me');
    if (res.ok) {
      setData(res.svip as SvipData);
      setSelected(Math.max(1, (res.svip as SvipData).level));
    }
  }, []);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  if (!open) return null;

  const level = data?.level ?? currentUser.svip;
  const selectedInfo = data?.levels.find((l) => l.level === selected);

  const claimDaily = async () => {
    setBusy(true);
    const res = await api('/api/svip/daily-claim', {});
    setBusy(false);
    if (res.ok) {
      showToast(`استلمت هدية SVIP اليومية: +${formatCompactNumber(res.amountGold)} ذهبية`, 'success');
      void refresh();
    } else {
      showToast(res.error || 'تعذر استلام الهدية اليومية', 'error');
    }
  };

  const toggleSetting = async (key: 'doNotDisturb' | 'antiTrack', value: boolean) => {
    const res = await api('/api/svip/settings', { [key]: value }, 'PATCH');
    if (res.ok) {
      setData(res.svip as SvipData);
      showToast('تم حفظ الإعداد', 'success');
    } else {
      showToast(res.error || 'تعذر حفظ الإعداد', 'error');
    }
  };

  return (
    <div dir="rtl" className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      <div ref={trapRef} role="dialog" aria-modal="true" aria-label="SVIP مرح" className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl bg-gradient-to-b from-[#1B1035] via-[#120A28] to-[#0A0618] border border-amber-300/40 text-white shadow-[0_0_50px_rgba(245,158,11,0.25)]">
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 bg-[#150C2E]/95 backdrop-blur border-b border-amber-300/20">
          <h2 className="flex items-center gap-2 text-lg font-display font-extrabold">
            <Crown className="w-6 h-6 text-amber-300" /> SVIP مرح
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowRules((v) => !v)}
              aria-expanded={showRules} className="flex min-h-[44px] items-center gap-1 px-3 rounded-full bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
            >
              <ScrollText className="w-4 h-4" /> القواعد
            </button>
            <button type="button" onClick={onClose} aria-label="إغلاق" className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {/* Current status */}
          <div className="rounded-2xl bg-gradient-to-l from-amber-500/25 via-violet-600/25 to-indigo-600/25 border border-amber-300/40 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-amber-100">
                مستواك الحالي: {level > 0 ? `SVIP${level}` : 'غير مفعّل'}
              </span>
              <span className="text-xs font-mono-num text-slate-300">
                نقاطك: {(data?.points ?? 0).toLocaleString('en-US')}
              </span>
            </div>
            {data?.nextLevel && (
              <>
                <div className="h-2.5 rounded-full bg-black/50 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-amber-300 to-yellow-500"
                    style={{
                      width: `${Math.min(100, Math.round(((data.points || 0) / data.nextLevel.pointsRequired) * 100))}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] text-slate-300">
                  تبقّى {data.nextLevel.pointsRemaining.toLocaleString('en-US')} نقطة للوصول إلى SVIP{data.nextLevel.level} (نقطة لكل دولار شحن مسجل)
                </p>
              </>
            )}
            {data?.expiresAt && level > 0 && (
              <p className="text-[11px] text-slate-400">
                صالح حتى {new Date(data.expiresAt).toLocaleDateString('ar-SA')} · يُجدَّد 30 يوماً مع كل شحن
              </p>
            )}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={busy || !freeRewardsEnabled}
                onClick={() => void claimDaily()}
                title={freeRewardsEnabled ? undefined : 'العملات بالشحن المدفوع — لا هدايا مجانية حالياً'}
                className="flex-1 min-h-[44px] rounded-full bg-gradient-to-l from-amber-400 to-yellow-500 text-amber-950 text-sm font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Gift className="w-4 h-4" />
                {freeRewardsEnabled
                  ? `هدية يومية ${data?.dailyGiftGold ? `+${formatCompactNumber(data.dailyGiftGold)}` : ''}`
                  : 'الهدية اليومية موقفة — شحن مدفوع'}
              </button>
              <button
                type="button"
                onClick={() => { onClose(); openWallet('gold'); }}
                className="flex-1 min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-sm font-bold cursor-pointer"
              >
                اشحن لرفع مستواك
              </button>
            </div>
          </div>

          {showRules && (
            <div className="rounded-2xl bg-white/5 border border-white/10 p-4 text-xs leading-relaxed text-slate-300 space-y-1.5">
              <h3 className="text-sm font-extrabold text-amber-200">قواعد SVIP</h3>
              <p>• تُحتسب النقاط من الشحن الحقيقي المسجل فقط: نقطة واحدة مقابل كل دولار.</p>
              <p>• مدة الصلاحية 30 يوماً من آخر شحن، وتُسوّى المستويات تلقائياً عند الانتهاء.</p>
              {freeRewardsEnabled ? (
                <p>• الهدية اليومية تُستلم مرة واحدة يومياً بتوقيت السعودية وتُقيد في دفتر العملات.</p>
              ) : (
                <p>• العملات بالشحن المدفوع حالياً، فلا هدية يومية مجانية حتى يفعّلها المالك.</p>
              )}
              <p>• الامتيازات تسري طوال مدة الصلاحية وتتوقف عند انتهائها حتى الشحن مجدداً.</p>
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                {(data?.levels || []).map((l) => (
                  <span key={l.level} className="rounded-lg bg-black/40 px-2 py-1 text-center font-mono-num">
                    SVIP{l.level}: {l.pointsRequired.toLocaleString('en-US')} نقطة
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Level carousel SVIP1–12 */}
          <div>
            <h3 className="text-sm font-extrabold mb-2">المستويات</h3>
            <div ref={scrollRef} className="flex gap-2.5 overflow-x-auto pb-2 snap-x">
              {(data?.levels || []).map((l) => (
                <button
                  key={l.level}
                  type="button"
                  onClick={() => setSelected(l.level)}
                  className={`snap-center shrink-0 w-24 rounded-2xl p-3 text-center border cursor-pointer transition-all ${
                    selected === l.level
                      ? 'border-amber-300 ring-2 ring-amber-300/50 scale-[1.03]'
                      : 'border-white/10 opacity-80 hover:opacity-100'
                  } bg-gradient-to-b ${LEVEL_GRADIENTS[l.level - 1]}`}
                >
                  <Crown className="w-7 h-7 mx-auto text-amber-200" />
                  <div className="font-display font-extrabold mt-1">SVIP{l.level}</div>
                  <div className="text-[10px] font-mono-num text-white/85">
                    {l.pointsRequired.toLocaleString('en-US')} نقطة
                  </div>
                  {level >= l.level && <div className="text-[10px] font-bold text-emerald-200 mt-0.5">مفعّل ✓</div>}
                </button>
              ))}
            </div>
            {selectedInfo && (
              <p className="text-xs text-slate-300">
                SVIP{selectedInfo.level}: يتطلب {selectedInfo.pointsRequired.toLocaleString('en-US')} نقطة ·
                هدية يومية {formatCompactNumber(selectedInfo.dailyGiftGold)} ذهبية
              </p>
            )}
          </div>

          {/* Privileges grid */}
          <div>
            <h3 className="text-sm font-extrabold mb-2">الامتيازات الحصرية</h3>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {(data?.privileges || []).map((p) => (
                <div
                  key={p.id}
                  className={`rounded-2xl border p-2.5 text-center space-y-1 ${
                    p.unlocked
                      ? 'border-amber-300/60 bg-amber-400/10'
                      : 'border-white/10 bg-white/5 opacity-60'
                  }`}
                >
                  <div className="text-xl">{p.icon}</div>
                  <div className="text-[10px] font-bold leading-tight">{p.label}</div>
                  <div className="text-[9px] font-mono-num text-amber-200">SVIP{p.minLevel}+</div>
                </div>
              ))}
            </div>
          </div>

          {/* Toggles */}
          <div className="space-y-2.5">
            {[
              { key: 'doNotDisturb' as const, label: 'وضع عدم الإزعاج', desc: 'منع الرسائل الخاصة (SVIP9+)' },
              { key: 'antiTrack' as const, label: 'ممنوع التتبع', desc: 'إخفاؤك من الترتيبات العامة (SVIP8+)' },
            ].map((row) => {
              const value = Boolean(data?.settings[row.key]);
              return (
                <div key={row.key} className="flex items-center justify-between gap-3 rounded-2xl bg-white/5 border border-white/10 px-4 py-3">
                  <div>
                    <div className="text-sm font-bold">{row.label}</div>
                    <div className="text-[11px] text-slate-400">{row.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={value}
                    aria-label={row.label}
                    onClick={() => void toggleSetting(row.key, !value)}
                    className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${value ? 'bg-amber-500' : 'bg-slate-600'}`}
                  >
                    <span className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${value ? 'right-1' : 'right-6'}`} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
