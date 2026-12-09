import React from 'react';
import { motion } from 'motion/react';
import { X, Coins } from 'lucide-react';
import type { FortuneGameKind } from './FortuneGamesModal';

/**
 * FortuneGamesGrid — شبكة ألعاب الحظ داخل الغرفة الصوتية (مرآة نمط فرح)
 * تُفتح من زر يد التحكم الأصفر أسفل الغرفة. بطاقات عربية أصلية بـ emoji/CSS
 * فقط — لا تُنسخ أي أصول أو كود من فرح. العجلة والسلوت بعملات وهمية.
 * صفحة ?games=wheel|slot تبقى احتياطية بدون دخول.
 */

export type FortuneGridChoice = FortuneGameKind | 'ludo' | 'carrom';

interface Props {
  open: boolean;
  onClose: () => void;
  onSelect: (kind: FortuneGridChoice) => void;
}

export const FortuneGamesGrid: React.FC<Props> = ({ open, onClose, onSelect }) => {
  if (!open) return null;
  const games: Array<{
    id: FortuneGridChoice;
    name: string;
    desc: string;
    icon: string;
    card: string;
    badge: string;
  }> = [
    {
      id: 'wheel',
      name: 'عجلة الحظ',
      desc: 'أدر واربح وهميًا ×5–×45',
      icon: '🎡',
      card: 'from-[#45208F] to-[#1B0F45]',
      badge: 'bg-amber-400 text-amber-950',
    },
    {
      id: 'slot',
      name: 'سلوت الفواكه',
      desc: 'يانصيب الفواكه • عملات وهمية',
      icon: '🍓',
      card: 'from-[#8A1A5C] to-[#3B0764]',
      badge: 'bg-pink-400 text-pink-950',
    },
    {
      id: 'ludo',
      name: 'لودو',
      desc: 'لعبة غرفة — الجوائز للسيرفر',
      icon: '🎲',
      card: 'from-[#0F766E] to-[#083344]',
      badge: 'bg-teal-300 text-teal-950',
    },
    {
      id: 'carrom',
      name: 'كيرم',
      desc: 'لعبة غرفة — الجوائز للسيرفر',
      icon: '♟️',
      card: 'from-[#7C2D12] to-[#431407]',
      badge: 'bg-orange-300 text-orange-950',
    },
  ];
  return (
    <div dir="rtl" className="fixed inset-0 z-[60] flex items-end justify-center p-2.5 sm:items-center sm:p-4 bg-slate-950/60 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="شبكة ألعاب الغرفة">
      <div className="absolute inset-0" onClick={onClose} aria-label="إغلاق الألعاب" />
      <motion.div
        initial={{ opacity: 0, y: 28, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20 }}
        transition={{ duration: 0.18 }}
        className="relative z-10 w-full max-w-md sm:max-w-lg rounded-3xl overflow-hidden shadow-[0_20px_60px_rgba(109,40,217,0.55)] border border-violet-300/20"
      >
        <div className="bg-gradient-to-b from-[#1E1148] to-[#12082E] px-4 pt-3.5 pb-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-display font-extrabold text-white flex items-center gap-2">
              <span aria-hidden="true">🎮</span> ألعاب الغرفة
            </h2>
            <button type="button" onClick={onClose} aria-label="إغلاق" className="w-8 h-8 rounded-full bg-white/10 hover:bg-rose-600/80 text-white flex items-center justify-center active:scale-95 transition">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[11px] text-violet-200 mt-1 flex items-center gap-1">
            <Coins className="w-3.5 h-3.5 text-amber-300" /> العجلة والسلوت بعملات وهمية للتجربة — لا فلوس حقيقية
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-3">
            {games.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => onSelect(g.id)}
                aria-label={g.name}
                className={`group rounded-2xl bg-gradient-to-b ${g.card} border border-white/15 p-2.5 flex flex-col items-center gap-1 text-center shadow-lg active:scale-[0.97] transition hover:brightness-110 cursor-pointer`}
              >
                <span className="text-3xl sm:text-4xl leading-none drop-shadow" aria-hidden="true">{g.icon}</span>
                <span className="text-xs font-black text-white leading-tight">{g.name}</span>
                <span className="text-[9px] text-white/70 leading-tight">{g.desc}</span>
                <span className={`text-[9px] font-black px-2 py-0.5 rounded-full ${g.badge}`}>العب الآن</span>
              </button>
            ))}
          </div>
          <p className="text-[10px] text-slate-400 text-center mt-3">اضغط بطاقة لفتح اللعبة هنا داخل الغرفة — بدون روابط خارجية</p>
        </div>
      </motion.div>
    </div>
  );
};
