import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crown,
  LogIn,
  LogOut,
  MessageCircle,
  Plus,
  Send,
  Shield,
  Trash2,
  Trophy,
  UserMinus,
  Users,
} from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';
import { formatCompactNumber } from '../utils/format';
import type { FamilyMessage, FamilyRole, FamilyView as Family } from '../types';

const FAMILY_ICONS = ['👑','🦁','🦅','🌙','⭐','🔥','💎','🌴','⚔️','🛡️'];
const ROLE_LABEL: Record<FamilyRole, string> = {
  owner: 'المالك',
  admin: 'مشرف',
  member: 'عضو',
};

async function api<T>(path: string, body?: unknown, method?: string): Promise<T & { ok?: boolean; error?: string }> {
  const res = await fetch(resolveApiUrl(path), {
    method: method || (body === undefined ? 'GET' : 'POST'),
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

export const FamilyView: React.FC = () => {
  const { currentUser, showToast, freeRewardsEnabled } = useAppSelector(
    (app) => ({
      currentUser: app.currentUser,
      showToast: app.showToast,
      freeRewardsEnabled: app.state.economySettings?.freeRewardsEnabled === true,
    }),
    shallowEqual
  );
  const [families, setFamilies] = useState<Family[]>([]);
  const [detail, setDetail] = useState<Family | null>(null);
  const [messages, setMessages] = useState<FamilyMessage[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [chatText, setChatText] = useState('');
  const [busy, setBusy] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    const data = await api<{ families?: Family[] }>('/api/families');
    if (Array.isArray(data.families)) setFamilies(data.families);
  }, []);

  const openDetail = useCallback(async (familyId: string) => {
    const data = await api<{ family?: Family }>(`/api/families/${familyId}`);
    if (data.family) {
      setDetail(data.family);
      if (data.family.myRole) {
        const chat = await api<{ messages?: FamilyMessage[] }>(`/api/families/${familyId}/messages`);
        if (Array.isArray(chat.messages)) setMessages(chat.messages);
      } else {
        setMessages([]);
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the open family's chat/tasks fresh without a manual reload.
  useEffect(() => {
    if (!detail?.myRole) return;
    const id = window.setInterval(() => void openDetail(detail.id), 20_000);
    return () => window.clearInterval(id);
  }, [detail?.id, detail?.myRole, openDetail]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const act = async (path: string, body?: unknown, method?: string, success = 'تم بنجاح 🎉') => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await api<{ family?: Family; families?: Family[]; messages?: FamilyMessage[]; rewardGold?: number; points?: number }>(
        path,
        body,
        method
      );
      if (!data.ok) {
        showToast(data.error || 'تعذر تنفيذ العملية', 'error');
        return;
      }
      if (data.rewardGold) {
        showToast(`استلمت +${formatCompactNumber(data.rewardGold)} ذهبية و+${data.points || 0} نقطة عائلة 🏆`, 'success');
      } else if (data.points) {
        // Paid-recharge economy: family tasks grant points only while
        // free rewards are off (server returns rewardGold=0).
        showToast(`استلمت +${data.points} نقطة عائلة 🏆 — العملات بالشحن المدفوع`, 'success');
      } else {
        showToast(success, 'success');
      }
      if (Array.isArray(data.messages)) setMessages(data.messages);
      await load();
      if (data.family) setDetail(data.family);
      else if (detail) await openDetail(detail.id);
    } finally {
      setBusy(false);
    }
  };

  const sendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !chatText.trim()) return;
    const text = chatText.trim();
    setChatText('');
    await act(`/api/families/${detail.id}/messages`, { text }, undefined, 'أُرسلت الرسالة');
  };

  const myFamilies = families.filter((f) => f.myRole);
  const myRole = detail?.myRole || null;

  return (
    <section className="mx-auto mt-6 max-w-4xl space-y-4 rounded-3xl border border-slate-200 bg-white p-5">
      <div className="flex items-center gap-2">
        <Users className="h-5 w-5 text-emerald-600" />
        <h2 className="font-display text-lg font-extrabold text-slate-900">العائلات والمهام المشتركة</h2>
      </div>
      <p className="text-xs leading-relaxed text-slate-500">
        أنشئ عائلة (حتى 20 عضوًا) أو انضم لعائلة قائمة. الأدوار: مالك ومشرف وعضو. مهام يومية متعددة
        تُحتسب من أفعال حقيقية (دردشة، هدايا، حضور موثق، مايك) وتمنح نقاط عائلة ترفع المستوى
        والترتيب{freeRewardsEnabled ? ' + ذهبيات عبر دفتر القيود' : ' — العملات بالشحن المدفوع، لا ذهب مجاني من المهام'}.
        كل مهمة مرة واحدة يوميًا لكل عضو (بتوقيت الرياض).
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim().length >= 2) {
            void act('/api/families', { name: name.trim(), description: description.trim() }, undefined, 'أُنشئت العائلة 🎉');
            setName('');
            setDescription('');
          }
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={30}
          placeholder="اسم عائلة جديدة..."
          aria-label="اسم عائلة جديدة"
          className="h-11 flex-1 rounded-xl bg-slate-100 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={200}
          placeholder="وصف قصير (اختياري)"
          aria-label="وصف العائلة (اختياري)"
          className="h-11 flex-1 rounded-xl bg-slate-100 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
        />
        <button
          type="submit"
          disabled={busy}
          className="flex h-11 items-center justify-center gap-1 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> إنشاء
        </button>
      </form>

      {myFamilies.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {myFamilies.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => void openDetail(f.id)}
              aria-pressed={detail?.id === f.id}
              className={`flex min-h-[44px] items-center rounded-full px-3 text-xs font-bold cursor-pointer ${
                detail?.id === f.id ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              عائلتي: {f.name} · Lv.{f.level} · {ROLE_LABEL[f.myRole as FamilyRole]}
            </button>
          ))}
        </div>
      )}

      {detail && (
        <article className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 font-black text-slate-900">
                <span aria-hidden>{detail.icon || '👑'}</span> {detail.name}
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                  مستوى {detail.level}
                </span>
                <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-700">
                  الترتيب #{detail.rank}
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-500">
                المالك: {detail.ownerName} · الأعضاء {detail.memberCount}/{detail.maxMembers} · النقاط{' '}
                {detail.points.toLocaleString('en-US')}
                {detail.nextLevelPoints
                  ? ` · المستوى التالي عند ${detail.nextLevelPoints.toLocaleString('en-US')} نقطة`
                  : ' · أعلى مستوى'}
                {' '}· جوائز مهام: {formatCompactNumber(detail.totalTaskGold)} ذهبية
              </div>
              {detail.description && <p className="mt-1 text-xs text-slate-600">{detail.description}</p>}
              {detail.nextLevelPoints && (
                <div className="mt-2 h-2 w-56 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-emerald-500 to-amber-400"
                    style={{ width: `${Math.min(100, (detail.points / detail.nextLevelPoints) * 100)}%` }}
                  />
                </div>
              )}
            </div>
            <div className="flex gap-2">
              {!myRole && !detail.myRequestPending && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(`/api/families/${detail.id}/join`, {}, undefined, detail.requiresApproval ? 'أُرسل طلب الانضمام ⏳' : 'انضممت إلى العائلة 🎉')}
                  className="flex items-center gap-1 rounded-xl bg-violet-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  <LogIn className="h-3.5 w-3.5" /> {detail.requiresApproval ? 'طلب انضمام' : 'انضمام'}
                </button>
              )}
              {!myRole && detail.myRequestPending && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(`/api/families/${detail.id}/requests/me`, undefined, 'DELETE', 'أُلغي طلب الانضمام')}
                  className="rounded-xl bg-amber-100 px-3 py-2 text-xs font-bold text-amber-800 disabled:opacity-50"
                >
                  ⏳ طلبك قيد المراجعة — إلغاء
                </button>
              )}
              {myRole && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(myRole === 'owner' ? 'مغادرة العائلة ستنقل الملكية لأقدم مشرف/عضو. متابعة؟' : 'مغادرة العائلة؟')) {
                      void act(`/api/families/${detail.id}/leave`, {}, undefined, 'غادرت العائلة');
                      setDetail(null);
                    }
                  }}
                  className="flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" /> مغادرة
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-xl bg-white px-3 py-2 text-xs font-bold text-slate-500"
              >
                إغلاق
              </button>
            </div>
          </div>

          {(myRole === 'owner' || myRole === 'admin') && (
            <div className="space-y-2 rounded-xl border border-violet-200 bg-white p-3">
              <div className="text-sm font-black text-slate-900">إعدادات العائلة وطلبات الانضمام</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {FAMILY_ICONS.map((icon) => (
                  <button key={icon} type="button" disabled={busy} aria-label={`أيقونة ${icon}`}
                    onClick={() => void act(`/api/families/${detail.id}/settings`, { icon }, 'PATCH', 'حُدّثت أيقونة العائلة')}
                    className={`h-9 w-9 rounded-xl text-lg ${detail.icon === icon ? 'bg-violet-600' : 'bg-slate-100'}`}>{icon}</button>
                ))}
                <button type="button" disabled={busy}
                  onClick={() => void act(`/api/families/${detail.id}/settings`, { requiresApproval: !detail.requiresApproval }, 'PATCH', detail.requiresApproval ? 'الانضمام صار مفتوحاً' : 'الانضمام صار بموافقة')}
                  className="rounded-xl bg-violet-100 px-3 py-2 text-xs font-bold text-violet-800 disabled:opacity-50">
                  {detail.requiresApproval ? '🔒 الانضمام بموافقة — اضغط للفتح' : '🔓 الانضمام مفتوح — اضغط للقفل بموافقة'}
                </button>
              </div>
              {(detail.joinRequests || []).length === 0 ? (
                <p className="text-xs text-slate-600">لا طلبات انضمام معلقة.</p>
              ) : (detail.joinRequests || []).map((r) => (
                <div key={r.userId} className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <b className="flex-1 text-slate-900">{r.name}</b>
                  <button type="button" disabled={busy} onClick={() => void act(`/api/families/${detail.id}/requests/${r.userId}/approve`, {}, undefined, 'قُبل العضو 🎉')} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">قبول</button>
                  <button type="button" disabled={busy} onClick={() => void act(`/api/families/${detail.id}/requests/${r.userId}/reject`, {}, undefined, 'رُفض الطلب')} className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-bold text-rose-700 disabled:opacity-50">رفض</button>
                </div>
              ))}
            </div>
          )}

          {myRole && detail.tasks && (
            <div>
              <h3 className="mb-2 flex items-center gap-1 text-sm font-black text-slate-900">
                <Trophy className="h-4 w-4 text-amber-500" /> مهام اليوم
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {detail.tasks.map((task) => (
                  <div key={task.id} className="rounded-xl border border-slate-200 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <b className="text-sm text-slate-900">{task.title}</b>
                      <span className="text-[11px] font-bold text-slate-500">
                        {task.progress}/{task.target}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">{task.description}</p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full bg-amber-400"
                        style={{ width: `${Math.min(100, (task.progress / task.target) * 100)}%` }}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busy || !task.claimable}
                      onClick={() => void act(`/api/families/${detail.id}/tasks/${task.id}/claim`, {})}
                      className="mt-2 w-full rounded-lg bg-amber-500 py-1.5 text-xs font-black text-white disabled:opacity-40"
                    >
                      {task.claimedToday
                        ? 'استُلمت اليوم ✓'
                        : !freeRewardsEnabled
                          ? task.claimable
                            ? `استلام +${task.points} نقطة عائلة`
                            : `المكافأة ${task.points} نقطة عائلة`
                          : task.claimable
                            ? `استلام +${formatCompactNumber(task.rewardGold)} ذهبية · +${task.points} نقطة`
                            : `المكافأة ${formatCompactNumber(task.rewardGold)} ذهبية · ${task.points} نقطة`}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <h3 className="mb-2 flex items-center gap-1 text-sm font-black text-slate-900">
              <Users className="h-4 w-4 text-emerald-600" /> الأعضاء
            </h3>
            <div className="space-y-1.5">
              {(detail.members || []).map((member) => {
                const canKick =
                  myRole === 'owner'
                    ? member.id !== currentUser.id
                    : myRole === 'admin' && member.role === 'member';
                return (
                  <div key={member.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm">
                    <span className="flex min-w-[140px] flex-1 items-center gap-1.5">
                      {member.role === 'owner' && <Crown className="h-4 w-4 text-amber-500" />}
                      {member.role === 'admin' && <Shield className="h-4 w-4 text-violet-600" />}
                      <b className="text-slate-900">{member.name}</b>
                      <span className="text-[11px] text-slate-600">
                        {ROLE_LABEL[member.role]} · Lv.{member.level} · {member.points} نقطة
                        {member.id === currentUser.id ? ' · أنت' : ''}
                      </span>
                    </span>
                    {myRole === 'owner' && member.role !== 'owner' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void act(
                            `/api/families/${detail.id}/members/${member.id}/role`,
                            { role: member.role === 'admin' ? 'member' : 'admin' },
                            undefined,
                            member.role === 'admin' ? 'أُنزل إلى عضو' : 'رُقّي إلى مشرف 🛡️'
                          )
                        }
                        className="rounded-lg bg-violet-100 px-2 py-1 text-[11px] font-bold text-violet-700 disabled:opacity-50"
                      >
                        {member.role === 'admin' ? 'خفض لعضو' : 'ترقية لمشرف'}
                      </button>
                    )}
                    {canKick && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`طرد ${member.name} من العائلة؟`)) {
                            void act(`/api/families/${detail.id}/members/${member.id}/kick`, {}, undefined, 'تم الطرد');
                          }
                        }}
                        className="flex items-center gap-1 rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-700 disabled:opacity-50"
                      >
                        <UserMinus className="h-3.5 w-3.5" /> طرد
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {myRole ? (
            <div>
              <h3 className="mb-2 flex items-center gap-1 text-sm font-black text-slate-900">
                <MessageCircle className="h-4 w-4 text-sky-600" /> دردشة العائلة
              </h3>
              <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3">
                {messages.length === 0 && (
                  <p className="py-3 text-center text-xs text-slate-600">لا رسائل بعد — ابدأ دردشة العائلة.</p>
                )}
                {messages.map((msg) => {
                  const mine = msg.senderId === currentUser.id;
                  const canDelete = mine || myRole === 'owner' || myRole === 'admin';
                  return (
                    <div key={msg.id} className={`flex ${mine ? 'justify-start' : 'justify-end'}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-xs leading-snug ${
                          mine ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-800'
                        }`}
                      >
                        <span className={`font-bold ${mine ? 'text-emerald-100' : 'text-sky-700'}`}>{msg.senderName}</span>
                        <span className="block">{msg.text}</span>
                        <span className={`mt-0.5 flex items-center gap-2 text-[10px] ${mine ? 'text-emerald-200' : 'text-slate-600'}`}>
                          {new Date(msg.createdAt).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })}
                          {canDelete && (
                            <button
                              type="button"
                              aria-label="حذف الرسالة"
                              onClick={() => void act(`/api/families/${detail.id}/messages/${msg.id}`, undefined, 'DELETE', 'حُذفت الرسالة')}
                              className="opacity-70 hover:opacity-100"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
              <form onSubmit={sendChat} className="mt-2 flex gap-2">
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  maxLength={500}
                  placeholder="رسالة لعائلتك..."
                  className="h-10 flex-1 rounded-xl bg-white px-3 text-sm ring-1 ring-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                />
                <button
                  type="submit"
                  disabled={busy || !chatText.trim()}
                  className="flex h-10 items-center gap-1 rounded-xl bg-sky-600 px-4 text-sm font-bold text-white disabled:opacity-50"
                >
                  <Send className="h-4 w-4" /> إرسال
                </button>
              </form>
            </div>
          ) : (
            <p className="rounded-xl bg-white px-3 py-2 text-xs text-slate-500">
              دردشة العائلة والمهام اليومية متاحة للأعضاء فقط — انضم للعائلة للمشاركة.
            </p>
          )}
        </article>
      )}

      <div>
        <h3 className="mb-2 flex items-center gap-1 text-sm font-black text-slate-900">
          <Trophy className="h-4 w-4 text-amber-500" /> ترتيب العائلات
        </h3>
        <div className="space-y-2">
          {families.length === 0 && (
            <p className="py-4 text-center text-xs text-slate-600">لا توجد عائلات بعد — أنشئ أول عائلة وادعُ أصدقاءك.</p>
          )}
          {families.map((f) => (
            <article
              key={f.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 p-4 sm:flex-row sm:items-center"
            >
              <div>
                <div className="font-bold text-slate-900">
                  <span className="text-amber-500">#{f.rank}</span> {f.icon || '👑'} {f.name}{' '}
                  <span className="text-xs text-slate-600">
                    ({f.memberCount}/{f.maxMembers}) · مستوى {f.level} · {f.points.toLocaleString('en-US')} نقطة
                  </span>
                  {f.myRole && (
                    <span className="mr-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                      أنت {ROLE_LABEL[f.myRole]}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500">
                  المالك: {f.ownerName} · مجموع جوائز المهام: {formatCompactNumber(f.totalTaskGold)} ذهبية
                  {f.description ? ` · ${f.description}` : ''}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => void openDetail(f.id)}
                  className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700"
                >
                  عرض
                </button>
                {!f.myRole && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(`/api/families/${f.id}/join`, {}, undefined, f.requiresApproval ? 'أُرسل طلب الانضمام ⏳' : 'انضممت إلى العائلة 🎉')}
                    className="flex items-center gap-1 rounded-xl bg-violet-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <LogIn className="h-3.5 w-3.5" /> {f.myRequestPending ? '⏳ قيد المراجعة' : f.requiresApproval ? 'طلب انضمام' : 'انضمام'}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
};
