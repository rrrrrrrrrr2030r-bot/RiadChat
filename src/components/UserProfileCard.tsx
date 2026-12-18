import React, { useState } from 'react';
import { motion } from 'motion/react';
import { X, Star, Heart, Crown, UserPlus, UserMinus, MessageCircle, Gift, Mic, MicOff, Sparkles, Users, Eye, Clock, MapPin, Activity } from 'lucide-react';
import type { UserAccount } from '../types';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { Ban, Flag } from 'lucide-react';
import type { ReportCategory } from '../types';
import { formatCompactNumber } from '../utils/format';
import { useFocusTrap } from '../hooks/useFocusTrap';

/**
 * UserProfileCard — بطاقة حساب أنيقة بشكل فرح فقط (لا نسخ أصول/كود/بيانات).
 * مستخدم جديد يبدأ صفراً حقيقياً: كل الأرقام من بيانات رياض شات الفعلية.
 * لا يُعرض بريد أو هاتف أبداً.
 */

interface Props {
  user: UserAccount;
  ownedRooms: number;
  isSelf: boolean;
  isFollowing: boolean;
  onClose: () => void;
  onFollow: () => void;
  onChat: () => void;
  onGift: () => void;
  onLike: () => void;
  onMention?: () => void;
  onMicToggle: () => void;
  onMuteToggle: () => void;
}

const joinInfo = (user: UserAccount): string => {
  if (!user.createdAt) return 'جديد';
  const t = new Date(user.createdAt).getTime();
  if (!Number.isFinite(t)) return 'جديد';
  const days = Math.floor((Date.now() - t) / 86400000);
  if (days <= 0) return 'بدأ اليوم';
  return `منذ ${days.toLocaleString('en-US')} يوم`;
};

const Stat = ({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) => (
  <div className="flex flex-col items-center gap-0.5 rounded-2xl bg-white/[0.06] border border-white/10 py-2 px-1">
    <span className="flex items-center gap-1 text-violet-300">{icon}<span className="font-mono-num font-black text-white text-sm">{value}</span></span>
    <span className="text-[10px] text-slate-300">{label}</span>
  </div>
);

const REPORT_CATEGORIES: Array<{ id: ReportCategory; label: string }> = [
  { id: 'abuse', label: 'إساءة أو تحرش' },
  { id: 'spam', label: 'إزعاج أو سبام' },
  { id: 'fraud', label: 'احتيال أو انتحال' },
  { id: 'inappropriate', label: 'محتوى غير لائق' },
  { id: 'other', label: 'أخرى' },
];

export const UserProfileCard: React.FC<Props> = ({ user, ownedRooms, isSelf, isFollowing, onClose, onFollow, onChat, onGift, onLike, onMention, onMicToggle, onMuteToggle }) => {
  const [tab, setTab] = useState<'about' | 'badges' | 'activity'>('about');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState<ReportCategory>('abuse');
  const [reportReason, setReportReason] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const { currentUser, toggleBlockUser, showToast } = useAppSelector(
    ({ currentUser, toggleBlockUser, showToast }) => ({ currentUser, toggleBlockUser, showToast }),
    shallowEqual
  );
  // Slice 24: focus trap; Escape closes exactly like the backdrop
  // click and the existing close button. Mounted only while open.
  const trapRef = useFocusTrap(true, onClose);
  const isBlocked = Boolean(currentUser.settings?.blockedUserIds?.includes(user.id));
  const svipLabel = user.svip >= 1 ? `SVIP${user.svip}` : 'مبتدئ';
  const hasBio = user.title && user.title !== 'عضو جديد';
  const rows: Array<[string, string]> = [
    ['البلد', `${user.country || '—'} ${user.flag || ''}`.trim()],
    ['الانضمام', joinInfo(user)],
    ['المستوى', String(user.level || 1)],
    ['الرتبة', svipLabel],
    ['أوسمة الهدايا', formatCompactNumber(user.giftedGold ?? 0)],
    ['الكاريزما', (user.charisma ?? 0).toLocaleString('en-US')],
    ['الغرف المالكة', String(ownedRooms)],
  ];
  return (
    <div ref={trapRef} dir="rtl" className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/70 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={`حساب ${user.name}`}>
      <div className="absolute inset-0" onClick={onClose} aria-label="إغلاق" />
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94, y: 18 }}
        className="relative z-10 w-full max-w-sm max-h-[92dvh] overflow-y-auto rounded-3xl bg-gradient-to-b from-[#1E1148] via-[#141033] to-[#0B0820] border border-violet-300/25 shadow-[0_20px_60px_rgba(109,40,217,0.5)] text-white"
      >
        <div className="h-16 bg-gradient-to-l from-[#45208F] via-[#7C3AED] to-[#B04BFF] relative" aria-hidden="true">
          <button type="button" onClick={onClose} aria-label="إغلاق البطاقة" className="absolute top-2.5 left-2.5 w-11 h-11 rounded-full bg-black/40 text-white flex items-center justify-center active:scale-95 transition cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-4 pb-4">
          <div className="relative -mt-10 flex flex-col items-center">
            <div className="w-20 h-20 rounded-full p-1 bg-gradient-to-tr from-amber-300 via-rose-400 to-violet-500 shadow-lg">
              <img loading="lazy" decoding="async" src={user.avatar} alt={user.name} referrerPolicy="no-referrer" className="w-full h-full rounded-full object-cover border-2 border-[#1E1148]" />
            </div>
            <h3 className="mt-2 text-base font-display font-extrabold">{user.name}</h3>
            <div className="mt-1 flex items-center justify-center gap-1.5 flex-wrap text-[11px]">
              <span className="px-2 py-0.5 rounded-full bg-amber-400 text-amber-950 font-black">👑 {svipLabel}</span>
              {user.title ? <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-bold">{user.title}</span> : null}
              <span className="font-mono-num font-bold text-sky-300">ID:{user.id}</span>
            </div>
            <div className="mt-2 flex items-center justify-center gap-1.5 flex-wrap">
              <span className="px-2 py-0.5 rounded-full bg-sky-500 text-white text-[10px] font-mono-num font-bold flex items-center gap-1"><Star className="w-2.5 h-2.5 fill-white" />{user.level || 1}</span>
              <span className="px-2 py-0.5 rounded-full bg-fuchsia-500 text-white text-[10px] font-mono-num font-bold flex items-center gap-1"><Heart className="w-2.5 h-2.5 fill-white" />{(user.charisma ?? 0).toLocaleString('en-US')}</span>
              <span className="px-2 py-0.5 rounded-full bg-orange-500 text-white text-[10px] font-mono-num font-bold flex items-center gap-1"><Crown className="w-2.5 h-2.5 fill-white" />{formatCompactNumber(user.giftedGold ?? 0)}</span>
            </div>
            <div className="mt-2 w-full rounded-xl bg-gradient-to-l from-amber-500/90 via-amber-400/80 to-amber-600/90 text-amber-950 px-3 py-1.5 text-center">
              <p className="text-[11px] font-black truncate">🏅 {user.aristocratTier || 'بدون لقب أرستقراطي'} · رتبة {svipLabel} · {user.country || '—'} {user.flag || ''}</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 mt-3">
            <Stat icon={<Users className="w-3.5 h-3.5" />} label="متابِعون" value={formatCompactNumber(user.followers ?? 0)} />
            <Stat icon={<Eye className="w-3.5 h-3.5" />} label="زوّار" value={formatCompactNumber(user.visitors ?? 0)} />
            <Stat icon={<Clock className="w-3.5 h-3.5" />} label="الانضمام" value={joinInfo(user).replace('منذ ', '').replace(' يوم', 'ي')} />
          </div>
          <p className="mt-2 text-center text-[11px] text-slate-300 flex items-center justify-center gap-1"><MapPin className="w-3 h-3" />{user.country || '—'} {user.flag || ''}</p>

          <div className="mt-3 flex rounded-xl bg-black/30 border border-white/10 p-1">
            {([['about', 'نبذة'], ['badges', 'أوسمة'], ['activity', 'نشاط']] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setTab(id)} className={`flex-1 h-8 rounded-lg text-xs font-black transition ${tab === id ? 'bg-violet-600 text-white' : 'text-slate-300 hover:text-white'}`}>
                {label}
              </button>
            ))}
          </div>

          <div className="mt-2 rounded-2xl bg-white/[0.06] border border-white/10 p-3">
            {tab === 'about' && (
              <div className="space-y-1.5">
                <p className="text-xs text-slate-200">{hasBio ? `اللقب: ${user.title}` : 'لا نبذة بعد — انضم وابدأ النشاط.'}</p>
                {rows.map(([k, v]) => (
                  <div key={k} className="flex justify-between text-[11px]"><span className="text-slate-400">{k}</span><span className="font-bold text-slate-100">{v}</span></div>
                ))}
              </div>
            )}
            {tab === 'badges' && (
              <div>
                <p className="text-[11px] text-slate-300 text-center">أوسمة شارات تُكتسب بالنشاط — تبدأ فارغة</p>
                <div className="flex justify-center gap-3 mt-2">
                  {['🏅', '🛡️', '🏆'].map((m, i) => (
                    <span key={i} aria-hidden="true" className="w-11 h-11 rounded-full border-2 border-dashed border-slate-500 bg-white/5 flex items-center justify-center text-lg grayscale opacity-50">{m}</span>
                  ))}
                </div>
              </div>
            )}
            {tab === 'activity' && (
              <p className="text-xs text-slate-300 flex items-center gap-1.5 justify-center"><Activity className="w-4 h-4 text-emerald-300" />لا نشاط موثّق بعد — تظهر الهدايا والغرف هنا مع النشاط.</p>
            )}
          </div>

          {!isSelf && (
            <div className="grid grid-cols-4 gap-2 mt-3">
              <button type="button" onClick={onGift} aria-label="إهداء هدية" className="flex flex-col items-center gap-1 rounded-2xl bg-gradient-to-b from-emerald-400 to-green-600 py-2 active:scale-95 transition cursor-pointer">
                <Gift className="w-4 h-4" /><span className="text-[10px] font-black">إهداء</span><span className="text-[10px] font-mono-num font-black text-emerald-50">{formatCompactNumber(user.giftedGold ?? 0)}</span>
              </button>
              <button type="button" onClick={() => onMention?.()} aria-label="إشارة لهذا المستخدم" className="flex flex-col items-center gap-1 rounded-2xl bg-gradient-to-b from-orange-400 to-amber-600 py-2 active:scale-95 transition cursor-pointer">
                <span className="text-sm font-black leading-none">@</span><span className="text-[10px] font-black">إشارة</span>
              </button>
              <button type="button" onClick={onLike} aria-label="إعجاب" className="flex flex-col items-center gap-1 rounded-2xl bg-gradient-to-b from-rose-500 to-pink-700 py-2 active:scale-95 transition cursor-pointer">
                <Heart className="w-4 h-4" /><span className="text-[10px] font-black">إعجاب</span>
              </button>
              <button type="button" onClick={onFollow} aria-label="متابعة المستخدم" className="flex flex-col items-center gap-1 rounded-2xl bg-gradient-to-b from-sky-500 to-blue-700 py-2 active:scale-95 transition cursor-pointer">
                {isFollowing ? <UserMinus className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}<span className="text-[10px] font-black">{isFollowing ? 'إلغاء المتابعة' : 'متابعة'}</span>
              </button>
            </div>
          )}
          {isSelf && <p className="mt-2 text-center text-[11px] text-slate-400"><Sparkles className="w-3.5 h-3.5 inline ml-1" />هذا حسابك — متابعوك وزوّارك وأوسمتك تبدأ صفراً وتملأ مع النشاط</p>}

          {!isSelf && (
            <button
              type="button"
              onClick={() => {
                void toggleBlockUser(user.id).then((ok) =>
                  showToast(ok ? (isBlocked ? 'تم إلغاء حظر المستخدم' : 'تم حظر المستخدم') : 'تعذر تنفيذ الحظر', ok ? 'success' : 'error')
                );
              }}
              className="w-full mt-2 h-9 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-200 flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer"
            >
              <Ban className="w-4 h-4" />{isBlocked ? 'إلغاء الحظر' : 'حظر المستخدم'}
            </button>
          )}
          {!isSelf && (
            <button
              type="button"
              onClick={() => setReportOpen((v) => !v)}
              aria-expanded={reportOpen}
              className="w-full mt-2 h-9 rounded-2xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer"
            >
              <Flag className="w-4 h-4" />إبلاغ عن المستخدم
            </button>
          )}
          {!isSelf && reportOpen && (
            <div className="mt-2 rounded-2xl border border-amber-400/30 bg-black/30 p-3 space-y-2">
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="تصنيف البلاغ">
                {REPORT_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    role="radio"
                    aria-checked={reportCategory === cat.id}
                    onClick={() => setReportCategory(cat.id)}
                    className={`min-h-[36px] rounded-full px-2.5 py-1 text-[11px] font-black cursor-pointer ${reportCategory === cat.id ? 'bg-amber-400 text-amber-950' : 'bg-white/10 text-slate-200'}`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <textarea
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value.slice(0, 500))}
                placeholder="تفاصيل اختيارية تساعد الإدارة (بدون بيانات شخصية)"
                rows={2}
                className="w-full min-w-0 rounded-xl border border-white/15 bg-white/5 px-2.5 py-2 text-xs text-white placeholder:text-slate-400"
              />
              <button
                type="button"
                disabled={reportBusy}
                onClick={() => {
                  setReportBusy(true);
                  void fetch('/api/reports', {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
                    body: JSON.stringify({ targetId: user.id, category: reportCategory, reason: reportReason.trim() }),
                  })
                    .then((r) => r.json().catch(() => ({ ok: false })))
                    .then((res: { ok?: boolean; duplicate?: boolean; error?: string }) => {
                      if (res.ok) {
                        showToast(res.duplicate ? 'بلاغك السابق قيد المراجعة' : 'وصل بلاغك للإدارة، شكراً لك', 'success');
                        setReportOpen(false);
                        setReportReason('');
                      } else {
                        showToast(res.error || 'تعذر إرسال البلاغ', 'error');
                      }
                    })
                    .catch(() => showToast('تعذر إرسال البلاغ', 'error'))
                    .finally(() => setReportBusy(false));
                }}
                className="w-full min-h-[44px] rounded-xl bg-amber-500 text-amber-950 text-xs font-black disabled:opacity-60 cursor-pointer"
              >
                {reportBusy ? 'جارٍ الإرسال…' : 'إرسال البلاغ'}
              </button>
            </div>
          )}
          {!isSelf && (
            <button type="button" onClick={onChat} className="w-full mt-2 h-9 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/10 flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer"><MessageCircle className="w-4 h-4" />محادثة خاصة</button>
          )}
          {!isSelf && (
            <div className="grid grid-cols-2 mt-3 rounded-2xl overflow-hidden border border-white/10">
              <button type="button" onClick={onMicToggle} aria-label="التحكم بالمايك" className="h-11 bg-white/10 hover:bg-white/20 flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer"><Mic className="w-4 h-4" />مايك</button>
              <button type="button" onClick={onMuteToggle} aria-label="كتم المايك" className="h-11 bg-white/10 hover:bg-white/20 border-r border-white/10 flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer"><MicOff className="w-4 h-4" />كتم</button>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
