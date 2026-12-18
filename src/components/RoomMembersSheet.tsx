import React, { useEffect, useState } from 'react';
import { Ban, LogOut, Mic, MicOff, ShieldCheck, X } from 'lucide-react';
import { shallowEqual, shallowListEqual, useAppSelector } from '../context/AppContext';
import type { VoiceRoom } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface Props {
  room: VoiceRoom;
  onClose: () => void;
}

/**
 * Room member management (owner / supervisor only).
 * Seated participants first, then the banned list with un-ban.
 * Actions are real server mutations (kick / ban), not decorative buttons.
 */
export const RoomMembersSheet: React.FC<Props> = ({ room, onClose }) => {
  // Slice 39: section selector. Slice 41: only the seated/banned
  // member records of this room wake the sheet — an unrelated user
  // changing elsewhere no longer re-renders it.
  const memberIds = [
    ...room.seats.map((s) => s.userId).filter(Boolean) as string[],
    ...(room.bannedUserIds || []),
  ];
  const memberUsers = useAppSelector(
    (app) => app.state.users.filter((u) => memberIds.includes(u.id)),
    shallowListEqual
  );
  const { currentUser, kickRoomUser, toggleRoomBanUser, showToast } = useAppSelector(
    (app) => ({ currentUser: app.currentUser, kickRoomUser: app.kickRoomUser, toggleRoomBanUser: app.toggleRoomBanUser, showToast: app.showToast }),
    shallowEqual
  );
  const [confirm, setConfirm] = useState<{ userId: string; action: 'kick' | 'ban' } | null>(null);
  const trapRef = useFocusTrap(true, onClose);

  const canManage =
    currentUser.role === 'OWNER' ||
    currentUser.role === 'SUPERVISOR' ||
    room.ownerId === currentUser.id;

  const seated = room.seats.filter((s) => Boolean(s.userId));
  const bannedIds = room.bannedUserIds || [];
  const bannedUsers = bannedIds
    .map((id) => memberUsers.find((u) => u.id === id))
    .filter(Boolean) as NonNullable<ReturnType<typeof memberUsers.find>>[];

  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirm]);

  if (!canManage) {
    return (
      <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4" onClick={onClose}>
        <div
          ref={trapRef}
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="إدارة المشاركين"
          className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-amber-300/50 bg-gradient-to-b from-[#2E1065] via-[#1E0A4A] to-[#0F0B28] p-5 text-center shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <ShieldCheck className="mx-auto mb-2 h-8 w-8 text-amber-300" />
          <p className="text-sm font-bold text-white">إدارة المشاركين لمالك الغرفة والمشرفين فقط</p>
          <button type="button" onClick={onClose} className="mt-4 min-h-[44px] px-4 rounded-full bg-white/10 text-xs font-bold text-white cursor-pointer">
            إغلاق
          </button>
        </div>
      </div>
    );
  }

  const act = (userId: string, action: 'kick' | 'ban') => {
    if (!confirm || confirm.userId !== userId || confirm.action !== action) {
      setConfirm({ userId, action });
      return;
    }
    setConfirm(null);
    if (action === 'kick') {
      kickRoomUser(room.id, userId);
      showToast('تم طرد المشارك من الغرفة', 'info');
    } else {
      toggleRoomBanUser(room.id, userId);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4" onClick={onClose}>
      <div
        ref={trapRef}
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-label="مشاركون الغرفة"
        className="flex max-h-[86vh] w-full max-w-md flex-col rounded-t-3xl sm:rounded-3xl border border-amber-300/50 bg-gradient-to-b from-[#2E1065] via-[#1E0A4A] to-[#0F0B28] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 via-gold to-rose-400 text-amber-950">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-sm font-extrabold text-white">مشاركون الغرفة</h2>
              <p className="text-[11px] text-slate-300">
                {seated.length} على المايك · {bannedIds.length} محظور
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-3">
          {/* Seated participants */}
          <section>
            <h3 className="mb-2 text-[11px] font-bold text-amber-200">على المقاعد الآن</h3>
            {seated.length === 0 ? (
              <p className="rounded-xl bg-white/5 px-3 py-3 text-center text-xs text-slate-300">لا أحد على المايك الآن.</p>
            ) : (
              <div className="space-y-2">
                {seated.map((seat) => {
                  const user = memberUsers.find((u) => u.id === seat.userId);
                  const isOwner = seat.userId === room.ownerId;
                  const isSelf = seat.userId === currentUser.id;
                  const pending = confirm?.userId === seat.userId;
                  return (
                    <div key={seat.seatNumber} className="flex items-center gap-2.5 rounded-2xl border border-amber-100/20 bg-[#2E1065]/70 p-2.5">
                      <img loading="lazy" decoding="async" src={seat.avatar || user?.avatar || ''} alt={seat.userName || ''} className="h-10 w-10 shrink-0 rounded-full border-2 border-amber-300/70 object-cover" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold text-white">
                          {seat.userName}
                          {isOwner && <span className="mr-1 text-[10px] text-amber-300">· مالك الغرفة</span>}
                          {isSelf && <span className="mr-1 text-[10px] text-sky-300">· أنت</span>}
                        </div>
                        <div className="text-[10px] text-slate-300">
                          مقعد {seat.seatNumber} · ID:{seat.userId}
                          {seat.isMuted ? ' · صامت' : ' · على المايك'}
                        </div>
                      </div>
                      {seat.isMuted ? <MicOff className="h-4 w-4 shrink-0 text-rose-300" /> : <Mic className="h-4 w-4 shrink-0 text-emerald-300" />}
                      {!isOwner && !isSelf && (
                        <div className="flex shrink-0 gap-1.5">
                          <button
                            type="button"
                            onClick={() => act(String(seat.userId), 'kick')}
                            className={`rounded-full px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${pending && confirm.action === 'kick' ? 'bg-amber-400 text-amber-950' : 'bg-white/10 text-white'}`}
                          >
                            {pending && confirm.action === 'kick' ? 'تأكيد الطرد؟' : 'طرد'}
                          </button>
                          <button
                            type="button"
                            onClick={() => act(String(seat.userId), 'ban')}
                            className={`rounded-full px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${pending && confirm.action === 'ban' ? 'bg-rose-500 text-white' : 'bg-rose-500/20 text-rose-200'}`}
                          >
                            {pending && confirm.action === 'ban' ? 'تأكيد الحظر؟' : 'حظر'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Banned list */}
          <section>
            <h3 className="mb-2 text-[11px] font-bold text-rose-200">قائمة الحظر</h3>
            {bannedUsers.length === 0 ? (
              <p className="rounded-xl bg-white/5 px-3 py-3 text-center text-xs text-slate-300">لا محظورون في هذه الغرفة.</p>
            ) : (
              <div className="space-y-2">
                {bannedUsers.map((u) => (
                  <div key={u.id} className="flex items-center gap-2.5 rounded-2xl border border-rose-400/25 bg-rose-500/10 p-2.5">
                    <img loading="lazy" decoding="async" src={u.avatar} alt={u.name} className="h-10 w-10 shrink-0 rounded-full border border-rose-300/50 object-cover" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-bold text-white">{u.name}</div>
                      <div className="text-[10px] text-slate-300">ID:{u.id} · محظور — لا يستطيع الدخول</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleRoomBanUser(room.id, u.id)}
                      className="shrink-0 rounded-full bg-emerald-500/25 px-3 py-1.5 text-[11px] font-bold text-emerald-200 cursor-pointer"
                    >
                      رفع الحظر
                    </button>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-2 flex items-center gap-1 text-[10px] text-slate-400">
              <LogOut className="h-3 w-3" /> الطرد إخراج فوري يمكنه العودة بعده. الحظر يمنعه من الدخول حتى ترفع الحظر من هنا.
              <Ban className="hidden" />
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};
