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
              ? 'bg-rose-500 border-rose-300 text-white'
              : toast.tone === 'warning'
              ? 'bg-violet-500 border-violet-300 text-white'
              : toast.tone === 'info'
              ? 'bg-sky-500 border-sky-300 text-white'
              : 'bg-indigo-500 border-indigo-300 text-white';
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
