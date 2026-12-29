/**
 * Marah design system — single source of truth for the comprehensive
 * restructure. Every screen draws its surfaces, hierarchy and motion
 * from here instead of inventing per-component colours. Identity is
 * Marah's own: deep violet night, royal violet, warm gold.
 */
export const marahDesign = {
  colors: {
    night: '#0B0620',
    ink: '#17103A',
    violet: '#7C3AED',
    violetBright: '#A78BFA',
    fuchsia: '#D946EF',
    gold: '#FBBF24',
    goldSoft: '#FCD34D',
    text: '#FFFFFF',
    muted: 'rgba(221,214,254,0.78)',
  },
  hierarchy: {
    // One navigation order everywhere (phone + desktop).
    mainTabs: ['rooms', 'games', 'square', 'messages', 'me'] as const,
    // Entertainment first, paid recharge only — never hosts/agencies
    // or free-coin promises on the public surface.
    publicSections: ['rooms', 'games', 'gifts', 'events', 'wallet'] as const,
  },
  motion: {
    entranceMs: 3600,
    tapScale: 0.97,
    // Short, never blocking controls; disabled under reduced-motion.
    pageFadeMs: 220,
  },
  layout: {
    phoneMaxWidth: 430,
    minTapTarget: 44,
    bottomNavClearance: 112,
  },
} as const;

export type MarahMainTab = (typeof marahDesign.hierarchy.mainTabs)[number];
