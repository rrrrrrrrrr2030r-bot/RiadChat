import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useApp } from '../context/AppContext';

// NOTE: The previous "royal dragon" fullscreen promo overlay was removed —
// it showed fake marketing content. Only real toasts are shown now.
export const RoyalDragonOverlay: React.FC = () => {
  const { toasts } = useApp();
  return (
    <div className="fixed top-16 left-4 right-4 sm:left-6 sm:right-auto sm:w-88 z-50 flex flex-col gap-2 pointer-events-none">
      <AnimatePresence>
        {toasts.map((toast) => {
          const toneStyles =
            toast.tone === 'error'
              ? 'bg-rose-950/95 border-rose-500/60 text-rose-100'
              : toast.tone === 'warning'
              ? 'bg-violet-950/95 border-violet-400/60 text-violet-100'
              : toast.tone === 'info'
              ? 'bg-blue-950/95 border-blue-400/60 text-blue-100'
              : 'bg-indigo-950/95 border-sky-400/60 text-sky-100';
          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.18 }}
              className={`pointer-events-auto rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium shadow-xl backdrop-blur-md ${toneStyles}`}
            >
              {toast.text}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
