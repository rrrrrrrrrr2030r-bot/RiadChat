import React, { useCallback, useEffect, useState } from 'react';
import CoinIcon from './CoinIcon';
import { OwnerTotpCard } from './OwnerTotpCard';
import { OwnerMetricsCard } from './OwnerMetricsCard';
import { Ban, Gift, KeyRound, RefreshCw, Search, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { formatCompactNumber } from '../utils/format';
import type { ActivityRewardGrant, ActivityRewardSettings, RechargeSettings } from '../types';

interface Overview {
  ok: boolean;
  error?: string;
  stats: {
    users: number;
    bannedUsers: number;
    rooms: number;
    hosts: number;
    liveRooms: number;
    pendingAgencyRequests: number;
    pendingReports: number;
    totalGold: number;
    giftsToday: number;
    giftGoldToday: number;
    coinRoundsToday: number;
    coinStakedToday: number;
    coinPaidToday: number;
  };
  users: Array<{
    id: string;
    name: string;
    email?: string;
    gold: number;
    diamonds: number;
    level: number;
    role: string;
    isBanned?: boolean;
    createdAt?: string;
  }>;
  rooms: Array<{ id: string; title: string; ownerId: string; ownerName: string; heat: number; listeners: number; seated: number }>;
  hosts: Array<{ id: string; userId: string; roomId: string; giftsReceivedGold: number; pendingCommissionGold: number; commissionRate: number }>;
  agencyRequests: Array<Record<string, unknown>>;
  reports: Array<Record<string, unknown>>;
  moderatorLog?: Array<{ id: string; actorId: string; actorName: string; action: string; targetId?: string; targetName?: string; roomTitle?: string; detail?: string; createdAt: number }>;
  moderationSettings?: { wordFilterEnabled: boolean; customBlockedWords?: string[] };
  giftCatalog: Array<{ id: string; name: string; icon: string; costGold: number; heatGain: number; category?: string; active?: boolean }>;
  giftLog: Array<{ id: string; senderName: string; recipientName: string; giftName: string; giftIcon: string; quantity: number; totalCost: number; createdAt: number }>;
  coinGameSettings: { enabled: boolean; roundSeconds: number; bettingSeconds: number; minBet: number; maxBet: number; houseEdgePercent: number };
  coinRounds: Array<{ game: string; roundId: number; resultSymbolId: string; totalStaked: number; totalPaid: number; settledAt: number }>;
  ledger: Array<{ id: string; userId: string; delta: number; balanceAfter: number; reason: string; createdAt: number }>;
  auditLog: Array<{ id: string; action: string; detail?: string; createdAt: number }>;
}

const CATEGORIES = ['هدية', 'النشاط', 'العشاق', 'مكافأة', 'SVIP', 'بلد'];
const REPORT_CATEGORY_LABELS: Record<string, string> = {
  abuse: 'إساءة أو تحرش',
  spam: 'إزعاج أو سبام',
  fraud: 'احتيال أو انتحال',
  inappropriate: 'محتوى غير لائق',
  other: 'أخرى',
};

async function api(path: string, body?: unknown, method?: string): Promise<Overview & Record<string, unknown>> {
  const res = await fetch(path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

export const AdminPanel: React.FC = () => {
  // Slice 38: section selector — only the economy settings toggle is
  // read from state; the panel data itself comes from its own fetches.
  // Slice 46: narrowed to the one rendered boolean.
  const { showToast, freeRewardsEnabled } = useAppSelector(
    (app) => ({
      showToast: app.showToast,
      freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true,
    }),
    shallowEqual
  );
  const [data, setData] = useState<Overview | null>(null);
  const [search, setSearch] = useState('');
  const [newBlockedWord, setNewBlockedWord] = useState('');
  const [grantAmounts, setGrantAmounts] = useState<Record<string, string>>({});
  const [resetPasswords, setResetPasswords] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<Overview['coinGameSettings'] | null>(null);
  const [giftForm, setGiftForm] = useState({ id: '', name: '', icon: '🎁', costGold: '10000', heatGain: '10000', category: 'هدية' });
  const [activitySettings, setActivitySettings] = useState<ActivityRewardSettings | null>(null);
  const [activityGrants, setActivityGrants] = useState<ActivityRewardGrant[]>([]);
  const [activityGrantedToday, setActivityGrantedToday] = useState(0);
  const [rechargeCfg, setRechargeCfg] = useState<RechargeSettings | null>(null);
  const [agentForm, setAgentForm] = useState({ name: '', country: '', contact: '', note: '' });

  const refreshActivity = useCallback(async () => {
    const res = await api('/api/admin/activity-rewards');
    if (res.ok) {
      setActivitySettings(res.settings as ActivityRewardSettings);
      setActivityGrants((res.grants as ActivityRewardGrant[]) || []);
      setActivityGrantedToday(Number(res.grantedTodayTotal) || 0);
    }
  }, []);

  const refresh = useCallback(async (q = search) => {
    const res = await api(`/api/admin/overview${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    if (res.ok) {
      setData(res);
      setSettings(res.coinGameSettings);
      void refreshActivity();
      void api('/api/wallet/recharge-config').then((cfg) => {
        if (cfg.ok) setRechargeCfg(cfg as unknown as RechargeSettings);
      });
    } else {
      showToast(res.error || 'تعذر تحميل لوحة التحكم', 'error');
    }
  }, [search, showToast, refreshActivity]);

  useEffect(() => {
    void refresh('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = async (path: string, body?: unknown, method?: string, success = 'تم التنفيذ') => {
    const res = await api(path, body, method);
    if (res.ok) {
      showToast(success, 'success');
      await refresh();
    } else {
      showToast(res.error || 'فشل التنفيذ', 'error');
    }
  };

  if (!data) return <p className="p-4 text-center text-slate-500">جارٍ تحميل لوحة تحكم المالك…</p>;

  const statCards: Array<[string, string]> = [
    ['المستخدمون', String(data.stats.users)],
    ['المحظورون', String(data.stats.bannedUsers)],
    ['الغرف', `${data.stats.rooms} (${data.stats.liveRooms} مباشرة)`],
    ['المضيفون', String(data.stats.hosts)],
    ['طلبات وكالات معلقة', String(data.stats.pendingAgencyRequests)],
    ['بلاغات معلقة', String(data.stats.pendingReports)],
    ['إجمالي الذهب', formatCompactNumber(data.stats.totalGold)],
    ['جولات العملات اليوم', String(data.stats.coinRoundsToday)],
    ['رهانات اليوم', formatCompactNumber(data.stats.coinStakedToday)],
    ['مدفوعات اليوم', formatCompactNumber(data.stats.coinPaidToday)],
    ['هدايا اليوم', `${data.stats.giftsToday} (${formatCompactNumber(data.stats.giftGoldToday)})`],
  ];

  return (
    <div className="space-y-4 p-3">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-black text-slate-900">
          <ShieldCheck className="text-emerald-600" /> لوحة تحكم المالك الشاملة
        </h2>
        <button type="button" onClick={() => void refresh()} className="flex items-center gap-1 rounded-full bg-slate-900 px-3 py-1.5 text-xs font-bold text-white">
          <RefreshCw size={14} /> تحديث
        </button>
      </div>

      <OwnerTotpCard />

      <OwnerMetricsCard />

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {statCards.map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="text-[11px] font-bold text-slate-500">{label}</div>
            <div className="text-lg font-black text-slate-900">{value}</div>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <h3 className="mb-2 font-black">المستخدمون</h3>
        <div className="mb-2 flex gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث بالاسم أو المعرف أو البريد"
            aria-label="بحث المستخدمين بالاسم أو المعرف أو البريد"
            inputMode="search"
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-200 px-3 text-sm"
          />
          <button type="button" onClick={() => void refresh()} className="flex min-h-[44px] items-center gap-1 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white cursor-pointer">
            <Search size={15} /> بحث
          </button>
        </div>
        <div className="max-h-80 space-y-2 overflow-y-auto">
          {data.users.length === 0 && (
            <p role="status" className="py-4 text-center text-sm text-slate-600">
              {search.trim() ? `لا نتائج لبحث «${search.trim()}»` : 'لا مستخدمون بعد'}
            </p>
          )}
          {data.users.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-2 text-sm">
              <div className="min-w-[160px] flex-1">
                <b>{u.name}</b> <span className="text-xs text-slate-500">ID:{u.id} · Lv.{u.level} · {u.role}{u.isBanned ? ' · محظور' : ''}</span>
                <div className="text-xs text-slate-500">{u.email || ''} · <CoinIcon size={12} /> {formatCompactNumber(u.gold)} · 💎 {formatCompactNumber(u.diamonds)}</div>
              </div>
              <input
                value={grantAmounts[u.id] || ''}
                onChange={(e) => setGrantAmounts((prev) => ({ ...prev, [u.id]: e.target.value }))}
                placeholder="+/- عملات"
                inputMode="numeric"
                className="w-28 rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
              />
              <button
                type="button"
                className="flex min-h-[44px] items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-black text-white"
                onClick={() => {
                  const amount = Number(grantAmounts[u.id]);
                  if (!amount) return showToast('أدخل مبلغاً صحيحاً', 'warning');
                  const verb = amount > 0 ? 'منح' : 'خصم';
                  if (!window.confirm(`${verb} ${Math.abs(amount).toLocaleString('en-US')} عملة ${amount > 0 ? 'إلى' : 'من'} ${u.name} (ID:${u.id})؟ سيُسجَّل في دفتر القيود والتدقيق.`)) return;
                  void act(`/api/admin/users/${u.id}/grant`, { deltaGold: amount }, undefined, 'تم تعديل الرصيد وتسجيله');
                }}
              >
                <CoinIcon size={14} /> منح/خصم
              </button>
              {u.id !== '900' && (
              <button
                type="button"
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-black text-white ${u.isBanned ? 'bg-emerald-600' : 'bg-rose-600'}`}
                onClick={() => void act(`/api/admin/users/${u.id}/ban`, { banned: !u.isBanned }, undefined, u.isBanned ? 'تم رفع الحظر' : 'تم الحظر')}
              >
                <Ban size={14} /> {u.isBanned ? 'رفع الحظر' : 'حظر'}
              </button>
              )}
              {u.id !== '900' && (
                <>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={resetPasswords[u.id] || ''}
                    onChange={(e) => setResetPasswords((prev) => ({ ...prev, [u.id]: e.target.value }))}
                    placeholder="كلمة مرور جديدة (8+)"
                    className="w-36 rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                  />
                  <button
                    type="button"
                    className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-black text-white"
                    onClick={() => {
                      const newPassword = resetPasswords[u.id] || '';
                      if (newPassword.length < 8) return showToast('كلمة المرور الجديدة 8 أحرف على الأقل', 'warning');
                      if (!window.confirm(`إعادة تعيين كلمة مرور «${u.name}» (ID:${u.id}) وإلغاء كل جلساته؟`)) return;
                      void (async () => {
                        const res = await api(`/api/admin/users/${u.id}/reset-password`, { newPassword, confirm: true });
                        setResetPasswords((prev) => ({ ...prev, [u.id]: '' }));
                        if (res.ok) {
                          showToast('تمت إعادة تعيين كلمة المرور وإلغاء الجلسات', 'success');
                          await refresh();
                        } else {
                          showToast(res.error || 'فشلت إعادة التعيين', 'error');
                        }
                      })();
                    }}
                  >
                    <KeyRound size={14} /> إعادة تعيين كلمة المرور
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <h3 className="mb-2 font-black">الغرف</h3>
        <div className="max-h-60 space-y-2 overflow-y-auto">
          {data.rooms.map((r) => (
            <div key={r.id} className="flex items-center gap-2 rounded-xl bg-slate-50 p-2 text-sm">
              <div className="flex-1">
                <b>{r.title}</b> <span className="text-xs text-slate-500">{r.id} · المالك {r.ownerName} · مستمعون {r.listeners} · مقاعد {r.seated} · حرارة {formatCompactNumber(r.heat)}</span>
              </div>
              <button
                type="button"
                className="flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-black text-white"
                onClick={() => {
                  if (window.confirm(`حذف الغرفة «${r.title}» نهائياً؟`)) void act(`/api/admin/rooms/${r.id}`, undefined, 'DELETE', 'تم حذف الغرفة');
                }}
              >
                <Trash2 size={14} /> حذف
              </button>
            </div>
          ))}
          {!data.rooms.length && <p className="text-sm text-slate-500">لا غرف بعد</p>}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <h3 className="mb-2 flex items-center gap-1 font-black"><Gift size={16} /> كتالوج الهدايا</h3>
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <input value={giftForm.id} onChange={(e) => setGiftForm({ ...giftForm, id: e.target.value })} placeholder="المعرف (gift-...)" className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
          <input value={giftForm.name} onChange={(e) => setGiftForm({ ...giftForm, name: e.target.value })} placeholder="اسم الهدية" className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
          <input value={giftForm.icon} onChange={(e) => setGiftForm({ ...giftForm, icon: e.target.value })} placeholder="الأيقونة" className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
          <input value={giftForm.costGold} onChange={(e) => setGiftForm({ ...giftForm, costGold: e.target.value })} placeholder="السعر بالعملات" inputMode="numeric" className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
          <input value={giftForm.heatGain} onChange={(e) => setGiftForm({ ...giftForm, heatGain: e.target.value })} placeholder="الحرارة" inputMode="numeric" className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
          <select value={giftForm.category} onChange={(e) => setGiftForm({ ...giftForm, category: e.target.value })} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <button
          type="button"
          className="mb-3 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-black text-white"
          onClick={() => void act('/api/admin/gifts', { ...giftForm, costGold: Number(giftForm.costGold), heatGain: Number(giftForm.heatGain) }, undefined, 'تم حفظ الهدية')}
        >
          إضافة / تحديث هدية
        </button>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {data.giftCatalog.map((g) => (
            <div key={g.id} className={`rounded-xl p-2 text-sm ${g.active === false ? 'bg-rose-50 opacity-60' : 'bg-slate-50'}`}>
              <div className="flex items-center justify-between">
                <span className="text-xl">{g.icon}</span>
                <span className="rounded-full bg-violet-100 px-2 text-[10px] font-bold text-violet-700">{g.category || 'هدية'}</span>
              </div>
              <b>{g.name}</b>
              <div className="text-xs text-slate-500"><CoinIcon size={12} /> {formatCompactNumber(g.costGold)} · حرارة {formatCompactNumber(g.heatGain)}</div>
              <div className="mt-1 flex gap-1">
                <button type="button" className="rounded-lg bg-slate-200 px-2 py-1 text-[11px] font-bold" onClick={() => setGiftForm({ id: g.id, name: g.name, icon: g.icon, costGold: String(g.costGold), heatGain: String(g.heatGain), category: g.category || 'هدية' })}>تعديل</button>
                {g.active !== false && (
                  <button type="button" className="rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-700" onClick={() => void act(`/api/admin/gifts/${g.id}`, undefined, 'DELETE', 'تم تعطيل الهدية')}>تعطيل</button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {settings && (
        <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <h3 className="mb-2 font-black">إعدادات ألعاب العملات</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="flex items-center gap-2 rounded-lg bg-slate-50 px-2 py-2 text-sm font-bold">
              <input type="checkbox" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} /> مفعلة
            </label>
            {([
              ['roundSeconds', 'مدة الجولة (ث)'],
              ['bettingSeconds', 'مدة الاختيار (ث)'],
              ['minBet', 'أدنى رهان'],
              ['maxBet', 'أقصى رهان'],
              ['houseEdgePercent', 'هامش الدار %'],
            ] as const).map(([key, label]) => (
              <label key={key} className="rounded-lg bg-slate-50 px-2 py-1.5 text-xs font-bold text-slate-600">
                {label}
                <input
                  type="number"
                  value={settings[key]}
                  onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-900"
                />
              </label>
            ))}
          </div>
          <button type="button" className="mt-3 rounded-xl bg-violet-600 px-4 py-2 text-sm font-black text-white" onClick={() => void act('/api/admin/coin-games/settings', settings, undefined, 'تم حفظ إعدادات الألعاب')}>
            حفظ الإعدادات
          </button>
          <div className="mt-3 max-h-40 space-y-1 overflow-y-auto text-xs text-slate-600">
            {data.coinRounds.slice(0, 20).map((r) => (
              <div key={`${r.game}-${r.roundId}`} className="flex justify-between rounded-lg bg-slate-50 px-2 py-1">
                <span>{r.game === 'fruit' ? '🍊 فواكه' : '🍗 عجلة'} · جولة {r.roundId} · {r.resultSymbolId}</span>
                <span>رهانات {formatCompactNumber(r.totalStaked)} · مدفوع {formatCompactNumber(r.totalPaid)}</span>
              </div>
            ))}
          </div>
        </section>
      )}


      <section className="rounded-2xl border border-amber-300 bg-amber-50 p-3 shadow-sm">
        <h3 className="mb-1 font-black"><CoinIcon size={17} /> اقتصاد الشحن المدفوع</h3>
        <p className="mb-2 text-xs text-slate-600">
          مصدر العملات الأساسي هو الشحن المدفوع المسجل. المكافآت المجانية (تسجيل يومي، مهام، مكافآت نشاط،
          هدية SVIP اليومية، دعوات، جائزة كبرى، استرداد) متوقفة افتراضياً ولا تعمل إلا بتفعيلك هنا.
        </p>
        <label className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-black">
          <input
            type="checkbox"
            checked={freeRewardsEnabled}
            onChange={(e) => void act('/api/admin/economy-settings', { freeRewardsEnabled: e.target.checked }, 'PATCH', e.target.checked ? 'فُعّلت المكافآت المجانية' : 'أُوقفت المكافآت المجانية — الشحن المدفوع فقط')}
          />
          تفعيل المكافآت المجانية (متوقفة افتراضياً)
        </label>
      </section>

      {activitySettings && (
        <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <h3 className="mb-1 flex items-center gap-1 font-black"><Sparkles size={16} className="text-amber-500" /> مكافآت نشاط الغرف (قواعد معلنة)</h3>
          <p className="mb-2 text-xs text-slate-500">
            تُمنح تلقائياً عبر دفتر القيود عند تحقق القاعدة في غرفة واحدة اليوم، مرة واحدة لكل قاعدة/مستخدم/غرفة/يوم،
            وبحدود يومية. عتبة 0 تعطّل القاعدة. مُنح اليوم: {formatCompactNumber(activityGrantedToday)} ذهبية.
            {!freeRewardsEnabled && ' تنبيه: المكافآت المجانية موقفة أعلاه، فلن تُمنح مكافآت نشاط حتى تفعّلها.'}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="flex items-center gap-2 rounded-lg bg-slate-50 px-2 py-2 text-sm font-bold">
              <input type="checkbox" checked={activitySettings.enabled} onChange={(e) => setActivitySettings({ ...activitySettings, enabled: e.target.checked })} /> مفعلة
            </label>
            {([
              ['messageThreshold', 'عتبة رسائل الغرفة'],
              ['messageRewardGold', 'مكافأة الرسائل'],
              ['giftGoldThreshold', 'عتبة ذهب الهدايا'],
              ['giftRewardGold', 'مكافأة الهدايا'],
              ['presenceMinutesThreshold', 'عتبة دقائق الحضور'],
              ['presenceRewardGold', 'مكافأة الحضور'],
              ['dailyCapPerUser', 'حد يومي لكل مستخدم (0=بلا حد)'],
              ['dailyCapPerRoom', 'حد يومي لكل غرفة/مستخدم (0=بلا حد)'],
            ] as const).map(([key, label]) => (
              <label key={key} className="rounded-lg bg-slate-50 px-2 py-1.5 text-xs font-bold text-slate-600">
                {label}
                <input
                  type="number"
                  value={activitySettings[key]}
                  onChange={(e) => setActivitySettings({ ...activitySettings, [key]: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-900"
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            className="mt-3 rounded-xl bg-amber-500 px-4 py-2 text-sm font-black text-white"
            onClick={() => void act('/api/admin/activity-rewards/settings', activitySettings as unknown as Record<string, unknown>, undefined, 'تم حفظ قواعد مكافآت النشاط')}
          >
            حفظ قواعد النشاط
          </button>
          <div className="mt-3 max-h-44 space-y-1 overflow-y-auto text-xs text-slate-600">
            {activityGrants.slice(0, 30).map((g) => (
              <div key={g.id} className="flex justify-between rounded-lg bg-amber-50 px-2 py-1">
                <span>
                  {g.rule === 'messages' ? '💬 رسائل' : g.rule === 'gifts' ? '🎁 هدايا' : '⏱️ حضور'} · {g.userName} ({g.userId}) · غرفة {g.roomId} · {g.dayKey}
                </span>
                <b className="text-emerald-600">+{formatCompactNumber(g.amountGold)}</b>
              </div>
            ))}
            {!activityGrants.length && <p className="text-slate-500">لا منح نشاط بعد</p>}
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <h3 className="mb-2 font-black">الوكالات والمضيفون</h3>
        <div className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {data.hosts.map((h) => (
            <div key={h.id} className="flex justify-between rounded-lg bg-slate-50 px-2 py-1.5">
              <span>مضيف {h.userId} · غرفة {h.roomId}</span>
              <span className="text-xs text-slate-500">هدايا {formatCompactNumber(h.giftsReceivedGold)} · عمولة معلقة {formatCompactNumber(h.pendingCommissionGold)} · {h.commissionRate}%</span>
            </div>
          ))}
          {!data.hosts.length && <p className="text-slate-500">لا مضيفون بعد</p>}
          {data.agencyRequests.slice(0, 10).map((r, i) => (
            <div key={String(r.id || i)} className="rounded-lg bg-amber-50 px-2 py-1.5 text-xs">
              طلب وكالة: {String(r.applicantName || r.userId || '')} · {String(r.status || 'pending')}
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-black">البلاغات والإشراف (مرتبة بالخطورة ثم الأحدث)</h3>
          <label className="flex min-h-[44px] items-center gap-2 text-xs font-black text-slate-700">
            <input
              type="checkbox"
              checked={data.moderationSettings?.wordFilterEnabled !== false}
              onChange={(e) => void act('/api/admin/moderation/settings', { wordFilterEnabled: e.target.checked }, undefined, e.target.checked ? 'فُعّل مرشح الكلمات' : 'أُوقف مرشح الكلمات')}
              className="h-5 w-5 accent-violet-600"
            />
            مرشح الكلمات في الغرف والخاص
          </label>
        </div>
        <div className="max-h-56 space-y-2 overflow-y-auto text-sm">
          {data.reports.map((r, i) => (
            <div key={String(r.id || i)} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-2 py-1.5">
              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-black text-rose-700">
                {REPORT_CATEGORY_LABELS[String(r.category || 'other')] || 'أخرى'} · خطورة {String(r.severity ?? '—')}
              </span>
              <span className="min-w-0 flex-1 break-words">
                {String(r.reason || r.details || 'بلاغ')} · الهدف {String(r.targetName || '')} ({String(r.targetId || '')})
                {r.roomTitle ? ` · ${String(r.roomTitle)}` : ''} · {String(r.status || 'open')}
              </span>
              <button type="button" className="min-h-[36px] rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-black text-white" onClick={() => void act(`/api/admin/reports/${String(r.id)}`, { status: 'resolved' }, undefined, 'تم حل البلاغ')}>حل</button>
              <button type="button" className="min-h-[36px] rounded-lg bg-slate-300 px-2 py-1 text-[11px] font-black" onClick={() => void act(`/api/admin/reports/${String(r.id)}`, { status: 'dismissed' }, undefined, 'تم تجاهل البلاغ')}>تجاهل</button>
            </div>
          ))}
          {!data.reports.length && <p className="text-slate-500">لا بلاغات</p>}
        </div>
        <h4 className="mb-1 mt-3 text-sm font-black">كلمات مخصصة محظورة (إضافة المالك)</h4>
        <div className="flex flex-wrap items-center gap-2">
          {(data.moderationSettings?.customBlockedWords || []).map((w) => (
            <span key={w} className="flex items-center gap-1 rounded-full bg-rose-50 px-2 py-1 text-xs font-black text-rose-700">
              {w}
              <button
                type="button"
                aria-label={`إزالة ${w}`}
                className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-full bg-rose-200 text-rose-800"
                onClick={() => void act('/api/admin/moderation/words', { word: w }, 'DELETE', 'أُزيلت الكلمة من المرشح')}
              >
                ×
              </button>
            </span>
          ))}
          {!(data.moderationSettings?.customBlockedWords || []).length && (
            <span className="text-xs text-slate-500">لا كلمات مخصصة بعد — القائمة الأساسية تعمل دائماً</span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            value={newBlockedWord}
            onChange={(e) => setNewBlockedWord(e.target.value)}
            placeholder="كلمة واحدة لحظرها"
            className="min-h-[44px] flex-1 rounded-lg border border-slate-200 px-3 text-sm"
          />
          <button
            type="button"
            className="min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-black text-white"
            onClick={() => {
              const word = newBlockedWord.trim();
              if (!word) return;
              setNewBlockedWord('');
              void act('/api/admin/moderation/words', { word }, undefined, 'أُضيفت الكلمة إلى المرشح');
            }}
          >
            إضافة للمرشح
          </button>
        </div>
        <h4 className="mb-1 mt-3 text-sm font-black">سجل إجراءات المشرفين</h4>
        <div className="max-h-48 space-y-1.5 overflow-y-auto text-xs">
          {(data.moderatorLog || []).map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-violet-50 px-2 py-1.5">
              <span className="font-black text-violet-800">{entry.action}</span>
              <span className="min-w-0 flex-1 break-words">
                {entry.actorName} (ID:{entry.actorId})
                {entry.targetName ? ` ← ${entry.targetName}` : ''}
                {entry.roomTitle ? ` · ${entry.roomTitle}` : ''}
                {entry.detail ? ` · ${entry.detail}` : ''}
              </span>
              <span className="text-slate-500">{new Date(entry.createdAt).toLocaleString('ar-EG')}</span>
            </div>
          ))}
          {!(data.moderatorLog || []).length && <p className="text-slate-500">لا إجراءات مسجلة بعد</p>}
        </div>
      </section>


      {rechargeCfg && (
        <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm space-y-3">
          <h3 className="font-black">المحفظة والشحن (سعر التبادل · الباقات · منافذ الشحن)</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-bold text-slate-600">
              ذهب مقابل كل ماسة
              <input
                type="number"
                min={1}
                value={rechargeCfg.diamondExchangeRate}
                onChange={(e) => setRechargeCfg({ ...rechargeCfg, diamondExchangeRate: Number(e.target.value) || 0 })}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-bold text-slate-600">
              رابط إعادة الشحن (https)
              <input
                type="url"
                dir="ltr"
                value={rechargeCfg.rechargeUrl}
                onChange={(e) => setRechargeCfg({ ...rechargeCfg, rechargeUrl: e.target.value })}
                placeholder="https://…"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-left"
              />
            </label>
          </div>
          <div className="text-xs text-slate-600">
            الباقات الحالية: {rechargeCfg.packages.map((pk) => `${formatCompactNumber(pk.gold)}=$${pk.usd}`).join(' · ')}
          </div>
          <div className="space-y-1.5">
            {rechargeCfg.agents.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5 text-sm">
                <span>{a.name} · {a.country} · {a.contact}</span>
                <button
                  type="button"
                  className="rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-black text-rose-700"
                  onClick={() => setRechargeCfg({ ...rechargeCfg, agents: rechargeCfg.agents.filter((x) => x.id !== a.id) })}
                >
                  حذف
                </button>
              </div>
            ))}
            {!rechargeCfg.agents.length && <p className="text-xs text-slate-500">لا منافذ مضافة — ستظهر المنافذ الموثّقة تلقائياً للمستخدمين.</p>}
          </div>
          <div className="grid gap-2 sm:grid-cols-4">
            {(['name', 'country', 'contact', 'note'] as const).map((field) => (
              <input
                key={field}
                value={agentForm[field]}
                onChange={(e) => setAgentForm({ ...agentForm, [field]: e.target.value })}
                placeholder={{ name: 'اسم المنفذ', country: 'الدولة', contact: 'وسيلة التواصل', note: 'ملاحظة/سعر' }[field]}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-black text-white"
              onClick={() => {
                if (!agentForm.name.trim()) return;
                setRechargeCfg({
                  ...rechargeCfg,
                  agents: [...rechargeCfg.agents, { id: `agent-${Date.now()}`, ...agentForm, active: true }],
                });
                setAgentForm({ name: '', country: '', contact: '', note: '' });
              }}
            >
              إضافة منفذ شحن
            </button>
            <button
              type="button"
              className="rounded-xl bg-violet-600 px-4 py-2 text-sm font-black text-white"
              onClick={() => void act('/api/admin/recharge-config', rechargeCfg, undefined, 'تم حفظ إعدادات الشحن')}
            >
              حفظ إعدادات الشحن
            </button>
          </div>
        </section>
      )}

      <section className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <h3 className="mb-2 font-black">دفتر قيود العملات</h3>
          <div className="max-h-56 space-y-1 overflow-y-auto text-xs">
            {data.ledger.slice(0, 40).map((e) => (
              <div key={e.id} className="flex justify-between rounded-lg bg-slate-50 px-2 py-1">
                <span>{e.userId} · {e.reason}</span>
                <b className={e.delta >= 0 ? 'text-emerald-600' : 'text-rose-600'}>{e.delta >= 0 ? '+' : ''}{formatCompactNumber(e.delta)}</b>
              </div>
            ))}
            {!data.ledger.length && <p className="text-slate-500">لا قيود بعد</p>}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <h3 className="mb-2 font-black">سجل الهدايا وتدقيق الإدارة</h3>
          <div className="max-h-56 space-y-1 overflow-y-auto text-xs">
            {data.giftLog.slice(0, 20).map((g) => (
              <div key={g.id} className="rounded-lg bg-slate-50 px-2 py-1">
                {g.giftIcon} {g.senderName} ← {g.recipientName} · {g.giftName} ×{g.quantity} · {formatCompactNumber(g.totalCost)}
              </div>
            ))}
            {data.auditLog.slice(0, 20).map((a) => (
              <div key={a.id} className="rounded-lg bg-violet-50 px-2 py-1">
                🛡️ {a.action} {a.detail || ''}
              </div>
            ))}
            {!data.giftLog.length && !data.auditLog.length && <p className="text-slate-500">لا سجلات بعد</p>}
          </div>
        </div>
      </section>
    </div>
  );
};
