import React, { useEffect, useState } from 'react';
// Type-only imports: erased at build, they do not pull the chunks in.
import type { BoardGamesModal } from './BoardGamesModal';
import type { CardGamesModal } from './CardGamesModal';
import type { CoinGamesPanel } from './CoinGamesPanel';
import type { MultiplayerTables } from './MultiplayerTables';

/**
 * Slice 23 (weak networks): game modals are heavy (board/card engines,
 * multiplayer tables, coin games) and most room visits never open them,
 * so they load on FIRST open instead of with the room/games screen.
 *
 * Behaviour preserved: once opened, a modal stays mounted (open=false
 * on close, exactly as before), so in-modal state — active table, coin
 * chip, board game — survives close/reopen. CardGamesModal was already
 * mount-per-open, so it stays that way.
 */

function lazyNamed<P extends object>(
  loader: () => Promise<Record<string, unknown>>,
  name: string
) {
  return React.lazy(async () => ({
    default: (await loader())[name] as React.ComponentType<P>,
  }));
}

export const BoardGamesModalLazy = lazyNamed<React.ComponentProps<typeof BoardGamesModal>>(
  () => import('./BoardGamesModal'),
  'BoardGamesModal'
);
export const CardGamesModalLazy = lazyNamed<React.ComponentProps<typeof CardGamesModal>>(
  () => import('./CardGamesModal'),
  'CardGamesModal'
);
export const CoinGamesPanelLazy = lazyNamed<React.ComponentProps<typeof CoinGamesPanel>>(
  () => import('./CoinGamesPanel'),
  'CoinGamesPanel'
);
export const MultiplayerTablesLazy = lazyNamed<React.ComponentProps<typeof MultiplayerTables>>(
  () => import('./MultiplayerTables'),
  'MultiplayerTables'
);

/** True from the first time `open` becomes true; never goes back. */
export function useEverOpened(open: boolean): boolean {
  const [ever, setEver] = useState(open);
  useEffect(() => {
    if (open) setEver(true);
  }, [open]);
  return ever || open;
}

/** Shown while a game chunk downloads on a slow connection. */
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
