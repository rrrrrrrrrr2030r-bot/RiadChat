import React from 'react';
import { motion } from 'motion/react';
import { X, Coins } from 'lucide-react';
import type { FortuneGameKind } from './FortuneGamesModal';
import type { CardGameKind } from './CardGamesModal';
import type { BoardGameKind } from './BoardGamesModal';

export type FortuneGridChoice = FortuneGameKind | BoardGameKind | CardGameKind | 'dice';

interface Props {
  open: boolean;
  onClose: () => void;
  onSelect: (kind: FortuneGridChoice) => void;
}

export const FortuneGamesGrid: React.FC<Props> = ({ open, onClose, onSelect }) => {
  if (!open) return null;
  const games: Array<{ id: FortuneGridChoice; name: string; icon: string; card: string }> = [
    { id: 'wheel', name: 'عجلة الحظ', icon: '🎡', card: 'from-[#45208F] to-[#1B0F45]' },
    { id: 'slot', name: 'سلوت', icon: '🎰', card: 'from-[#8A1A5C] to-[#3B0764]' },
    { id: 'ludo', name: 'لودو', icon: '🎲', card: 'from-[#0F766E] to-[#083344]' },
    { id: 'carrom', name: 'كيرم', icon: '🏆', card: 'from-[#7C2D12] to-[#431407]' },
    { id: 'uno', name: 'أونو', icon: '🃏', card: 'from-[#B91C1C] to-[#450A0A]' },
    { id: 'domino', name: 'دومينو', icon: '🎴', card: 'from-[#1D4ED8] to-[#172554]' },
    { id: 'baloot', name: 'بلوت', icon: '♠️', card: 'from-[#065F46] to-[#022C22]' },
    { id: 'okey', name: 'أوكي', icon: '🎯', card: 'from-[#0369A1] to-[#0C4A6E]' },
    { id: 'jackaroo', name: 'جاكارو', icon: '🏎️', card: 'from-[#7E22CE] to-[#3B0764]' },
    { id: 'dice', name: 'نرد', icon: '🎲', card: 'from-[#0F766E] to-[#042F2E]' },
  ];
  const go = (id: FortuneGridChoice) => {
    if (id === 'dice') { onSelect('ludo'); return; }
    onSelect(id);
  };
  return (
    <div dir="rtl" className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="المفضلة">
      <div className="absolute inset-0" onClick={onClose} aria-label="إغلاق الألعاب" />
      <motion.div initial={{ opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }} transition={{ duration: 0.18 }} className="relative z-10 w-full max-w-lg rounded-t-3xl overflow-hidden shadow-[0_20px_60px_rgba(109,40,217,0.55)] border border-violet-300/20 max-h-[86dvh] overflow-y-auto">
        <div className="bg-gradient-to-b from-[#1E1148] to-[#12082E] px-4 pt-3.5 pb-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-display font-extrabold text-white flex items-center gap-2"><span aria-hidden="true">🎮</span> المفضلة</h2>
            <button type="button" onClick={onClose} aria-label="إغلاق" className="w-8 h-9 rounded-full bg-white/10 hover:bg-rose-600/80 text-white flex items-center justify-center active:scale-95 transition"><X className="w-4 h-4" /></button>
          </div>
          <p className="text-[11px] text-violet-200 mt-1 flex items-center gap-1"><Coins className="w-3.5 h-3.5 text-amber-300" /> العجلة والسلوت بعملات وهمية — الباقي ألعاب غرفة حقيقية</p>
          <div className="grid grid-cols-4 gap-2.5 mt-3">
            {games.map((g) => (
              <button key={g.id} type="button" onClick={() => go(g.id)} aria-label={g.name} className={`group rounded-2xl bg-gradient-to-b ${g.card} border border-white/15 p-2.5 flex flex-col items-center gap-1 text-center shadow-lg active:scale-[0.97] transition hover:brightness-110 cursor-pointer`}>
                <span className="text-3xl sm:text-4xl leading-none drop-shadow" aria-hidden="true">{g.icon}</span>
                <span className="text-xs font-black text-white leading-tight">{g.name}</span>
              </button>
            ))}
          </div>
          <p className="text-[10px] text-slate-400 text-center mt-3">اضغط بطاقة لفتح اللعبة هنا داخل الغرفة — بدون روابط خارجية</p>
        </div>
      </motion.div>
    </div>
  );
};
