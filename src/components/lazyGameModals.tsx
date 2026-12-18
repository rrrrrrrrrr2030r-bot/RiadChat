import React, { useEffect, useState } from 'react';
// Type-only import: erased at build, it does not pull the chunk in.
import type { CoinGamesPanel } from './CoinGamesPanel';

/**
 * Weak networks: the coin-games panel (فواكه الحظ + عجلة المائدة —
 * the only two games) loads on FIRST open instead of with the room.
 * Once opened it stays mounted (open=false on close), so the selected
 * chip/game survives close/reopen.
 */

function lazyNamed<P extends object>(
  loader: () => Promise<Record<string, unknown>>,
  name: string
) {
  return React.lazy(async () => ({
    default: (await loader())[name] as React.ComponentType<P>,
  }));
}

export const CoinGamesPanelLazy = lazyNamed<React.ComponentProps<typeof CoinGamesPanel>>(
  () => import('./CoinGamesPanel'),
  'CoinGamesPanel'
);

/** True from the first time `open` becomes true; never goes back. */
export function useEverOpened(open: boolean): boolean {
  const [ever, setEver] = useState(open);
  useEffect(() => {
    if (open) setEver(true);
  }, [open]);
  return ever || open;
}

/** Shown while the game chunk downloads on a slow connection. */
export const GameModalLoading: React.FC = () => (
  <div
    role="status"
    aria-label="جارٍ تحميل اللعبة"
    className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm"
  >
    <div className="flex flex-col items-center gap-3 rounded-3xl bg-[#161038] border border-violet-400/40 px-6 py-5 text-white shadow-2xl">
      <span className="h-9 w-9 animate-spin rounded-full border-4 border-violet-400 border-t-transparent" />
      <span className="text-sm font-bold">جارٍ تحميل اللعبة…</span>
    </div>
  </div>
);
