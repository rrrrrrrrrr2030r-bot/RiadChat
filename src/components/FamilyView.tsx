import React, { useCallback, useEffect, useState } from 'react';
import { Users, Plus, LogIn, LogOut, Trophy } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { resolveApiUrl } from '../utils/apiBase';

interface Family { id: string; name: string; ownerId: string; ownerName: string; memberIds: string[]; createdAt: string; lastTaskDate: string | null; totalTaskGold: number; }

export const FamilyView: React.FC = () => {
  const { currentUser, showToast } = useApp();
  const [families, setFamilies] = useState<Family[]>([]);
  const [name, setName] = useState('');
  const load = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/families'), { credentials: 'include', cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { families?: Family[] };
      if (Array.isArray(data.families)) setFamilies(data.families);
    } catch { /* offline */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(resolveApiUrl(path), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; families?: Family[]; family?: Family };
    if (!res.ok) { showToast(data.error || 'تعذر تنفيذ العملية', 'error'); return; }
    if (Array.isArray(data.families)) setFamilies(data.families); else void load();
    showToast('تم بنجاح في العائلة 🎉', 'success');
  };
  const mine = families.filter((f) => f.memberIds.includes(currentUser.id));
  return (
    <section className="max-w-4xl mx-auto mt-6 rounded-3xl bg-white border border-slate-200 p-5 space-y-4">
      <div className="flex items-center gap-2"><Users className="w-5 h-5 text-emerald-600" /><h2 className="text-lg font-display font-extrabold text-slate-900">العائلة والمهام المشتركة</h2></div>
      <p className="text-xs text-slate-500">أنشئ عائلة (حتى 20 عضوًا) أو انضم لعائلة قائمة. مهمة يومية واحدة لكل عائلة تمنح 100,000 ذهبية لكل عضو يُكملها — تُحفظ في السيرفر وPostgres.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) void call('/api/families', { name: name.trim() }); setName(''); }} className="flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="اسم عائلة جديدة..." className="flex-1 h-10 px-3 rounded-xl bg-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400" />
        <button type="submit" className="h-10 px-4 rounded-xl bg-emerald-600 text-white text-sm font-bold flex items-center gap-1"><Plus className="w-4 h-4" /> إنشاء</button>
      </form>
      <div className="space-y-3">
        {families.length === 0 && <p className="text-xs text-slate-400 text-center py-4">لا توجد عائلات بعد — أنشئ أول عائلة وادعُ أصدقاءك.</p>}
        {families.map((f) => {
          const isMember = f.memberIds.includes(currentUser.id);
          const doneToday = f.lastTaskDate === new Date().toISOString().slice(0, 10);
          return (
            <article key={f.id} className="rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="font-bold text-slate-900">{f.name} <span className="text-xs text-slate-400">({f.memberIds.length}/20)</span></div>
                <div className="text-xs text-slate-500">المالك: {f.ownerName} · مجموع جوائز المهام: {f.totalTaskGold.toLocaleString('en-US')} ذهبية</div>
              </div>
              <div className="flex gap-2 shrink-0">
                {!isMember && <button onClick={() => void call(`/api/families/${f.id}/join`)} className="px-3 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold flex items-center gap-1"><LogIn className="w-3.5 h-3.5" /> انضمام</button>}
                {isMember && <button disabled={doneToday} onClick={() => void call(`/api/families/${f.id}/task/complete`)} className="px-3 py-2 rounded-xl bg-amber-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1"><Trophy className="w-3.5 h-3.5" /> {doneToday ? 'أُكملت اليوم' : 'مهمة اليوم +100K'}</button>}
                {isMember && <button onClick={() => void call(`/api/families/${f.id}/leave`)} className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1"><LogOut className="w-3.5 h-3.5" /> مغادرة</button>}
              </div>
              {mine.some((m) => m.id === f.id) && <span className="text-[11px] text-emerald-600 font-bold">أنت عضو</span>}
            </article>
          );
        })}
      </div>
    </section>
  );
};
