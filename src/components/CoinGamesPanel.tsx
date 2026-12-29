import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, History, Info, ListOrdered, Music, Plus, VolumeX, X } from 'lucide-react';
import { shallowEqual, useAppSelector } from '../context/AppContext';
import { formatCompactNumber, formatFullGold } from '../utils/format';
import type { CoinGameKind } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { FRUIT_ART } from '../assets/fruitArt';

/**
 * فواكه الحظ + عجلة المائدة — exact-design rebuild (owner order
 * 2026-12-18: «كما في الصورة بدون تغيير أي شيء»). Layout, order,
 * colours, sizes and positions follow the owner's two reference
 * screenshots; wheel symbols, the corgi, baskets, treasure and
 * trophy are original detailed SVG art drawn here, and the eight
 * fruits are the owner's approved original semi-realistic fruit
 * sheet (2026-12-18), cut out with the dark background removed and
 * embedded as transparent WebP in src/assets/fruitArt.ts (no copied
 * pixels or assets from any other app, no flat emoji). All money movement is server-side: synchronized
 * rounds, declared probabilities + RTP, atomic ledger bets, يكرر,
 * server auto-bet with stop reason, real jackpot pool (shown only
 * above zero) and progress boxes behind the paid-economy gate.
 */

interface SymbolView {
  id: string;
  icon: string;
  name?: string;
  label?: string;
  multiplier: number;
  probability: number;
}
interface WinnerView {
  userId: string;
  userName: string;
  payout: number;
  staked: number;
}
interface RoundView {
  game: CoinGameKind;
  roundId: number;
  resultSymbolId: string;
  totalStaked: number;
  totalPaid: number;
  jackpotPaid?: number;
  winners: WinnerView[];
  settledAt: number;
}
interface BetView {
  id: string;
  symbolId: string;
  amount: number;
  roundId: number;
  settled: boolean;
  payout: number;
  createdAt: number;
}
interface ProgressBox {
  threshold: number;
  reward: number;
  unlocked: boolean;
  claimed: boolean;
  claimable: boolean;
}
interface GameView {
  ok: boolean;
  error?: string;
  game: CoinGameKind;
  settings: {
    enabled: boolean;
    roundSeconds: number;
    bettingSeconds: number;
    minBet: number;
    maxBet: number;
    dailyStakeCap?: number;
    houseEdgePercent: number;
  };
  chips: number[];
  symbols: SymbolView[];
  houseSymbol: { id: string; icon: string; name: string; probability: number };
  rtpPercent?: number;
  serverNow: number;
  timing: { roundId: number; bettingClosesAt: number; settlesAt: number; phase: 'betting' | 'drawing' };
  balance: number;
  myRoundBets: BetView[];
  myHistory: BetView[];
  myTodayWin: number;
  myTodayStaked: number;
  roundStakes: Record<string, number>;
  previousBets: Array<{ symbolId: string; amount: number }>;
  previousTotal: number;
  autoBet: { enabled: boolean; total: number; stoppedReason: string | null };
  jackpot: { pool: number; contributionPercent: number; triggerMultiplier: number };
  progress: { stakedToday: number; rewardsEnabled: boolean; pool: number; boxes: ProgressBox[] };
  recentResults: Array<{ roundId: number; resultSymbolId: string; settledAt: number }>;
  lastRound: RoundView | null;
  dailyRanking: Array<{ userId: string; userName: string; avatar?: string; payout: number }>;
  roundsToday: number;
  roundOfDay: number;
}

async function api(
  path: string,
  body?: unknown
): Promise<{ ok: boolean; error?: string; view?: GameView }> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, error: 'خطأ في الشبكة' }));
}

const symbolName = (s: SymbolView) => s.label || s.name || s.id;
const chipLabel = (c: number) =>
  c >= 1_000_000_000 ? `${c / 1_000_000_000}B` : c >= 1_000_000 ? `${c / 1_000_000}M` : c >= 1_000 ? `${c / 1_000}K` : String(c);

/** Plain shiny gold coin for chips/pills (design coin, no letter). */
export const GoldCoin: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="inline-block shrink-0">
    <defs>
      <radialGradient id="gc-face" cx="38%" cy="32%" r="80%">
        <stop offset="0%" stopColor="#FEF9C3" />
        <stop offset="45%" stopColor="#FDE047" />
        <stop offset="80%" stopColor="#F59E0B" />
        <stop offset="100%" stopColor="#B45309" />
      </radialGradient>
    </defs>
    <circle cx="32" cy="32" r="29" fill="url(#gc-face)" stroke="#92400E" strokeWidth="3" />
    <circle cx="32" cy="32" r="21" fill="none" stroke="#B45309" strokeWidth="2.5" opacity="0.75" />
    <path d="M32 20 L35.5 28.5 L44.5 29 L37.5 34.5 L40 43 L32 38 L24 43 L26.5 34.5 L19.5 29 L28.5 28.5Z" fill="#D97706" opacity="0.9" />
    <ellipse cx="23" cy="20" rx="9" ry="5" fill="#FFFFFF" opacity="0.55" transform="rotate(-28 23 20)" />
  </svg>
);

/**
 * Original detailed SVG art for every symbol (drawn, never copied).
 * Legacy goat/pepper art remains only so old history can render.
 */
export const SymbolArt: React.FC<{ id: string; size?: number }> = React.memo(({ id, size = 56 }) => {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 64 64',
    'aria-hidden': true as const,
    style: { filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.35))' },
  };
  switch (id) {
    case 'orange':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-orange" cx="36%" cy="30%" r="82%">
              <stop offset="0%" stopColor="#FED7AA" /><stop offset="35%" stopColor="#FB923C" />
              <stop offset="75%" stopColor="#F97316" /><stop offset="100%" stopColor="#C2410C" />
            </radialGradient>
            <linearGradient id="sa-leaf" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#4ADE80" /><stop offset="100%" stopColor="#15803D" />
            </linearGradient>
          </defs>
          <ellipse cx="32" cy="39" rx="20" ry="19" fill="url(#sa-orange)" />
          {[[24, 44], [30, 50], [40, 47], [44, 38], [36, 41], [26, 35]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="1.3" fill="#EA580C" opacity="0.65" />
          ))}
          <ellipse cx="24" cy="30" rx="7" ry="4.6" fill="#FFF7ED" opacity="0.75" transform="rotate(-24 24 30)" />
          <rect x="30.6" y="15" width="3" height="7" rx="1.5" fill="#78350F" />
          <path d="M32 19 Q30 8 18 7 Q21 18 32 19Z" fill="url(#sa-leaf)" />
          <path d="M33 18 Q38 8 48 9 Q44 19 33 18Z" fill="url(#sa-leaf)" opacity="0.9" />
        </svg>
      );
    case 'kiwi':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-kiwi" cx="42%" cy="38%" r="80%">
              <stop offset="0%" stopColor="#D9F99D" /><stop offset="55%" stopColor="#84CC16" />
              <stop offset="100%" stopColor="#3F6212" />
            </radialGradient>
          </defs>
          <ellipse cx="32" cy="36" rx="22" ry="20" fill="#713F12" />
          <ellipse cx="32" cy="34" rx="21" ry="19" fill="url(#sa-kiwi)" />
          <ellipse cx="32" cy="34" rx="15" ry="13" fill="#A3E635" opacity="0.85" />
          {Array.from({ length: 16 }).map((_, i) => {
            const a = (i / 16) * Math.PI * 2;
            return (
              <line key={i} x1={32 + Math.cos(a) * 6} y1={34 + Math.sin(a) * 5}
                x2={32 + Math.cos(a) * 14} y2={34 + Math.sin(a) * 12}
                stroke="#ECFCCB" strokeWidth="1.4" opacity="0.8" />
            );
          })}
          <ellipse cx="32" cy="34" rx="6.4" ry="5.4" fill="#F7FEE7" />
          {Array.from({ length: 14 }).map((_, i) => {
            const a = (i / 14) * Math.PI * 2;
            return <ellipse key={i} cx={32 + Math.cos(a) * 9.6} cy={34 + Math.sin(a) * 8.2} rx="1.5" ry="1" fill="#1A2E05" transform={`rotate(${(a * 180) / Math.PI} ${32 + Math.cos(a) * 9.6} ${34 + Math.sin(a) * 8.2})`} />;
          })}
          <ellipse cx="23" cy="24" rx="6" ry="3.4" fill="#FFFFFF" opacity="0.5" transform="rotate(-24 23 24)" />
        </svg>
      );
    case 'tomato':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-tomato" cx="36%" cy="28%" r="84%">
              <stop offset="0%" stopColor="#FECACA" /><stop offset="35%" stopColor="#F87171" />
              <stop offset="75%" stopColor="#DC2626" /><stop offset="100%" stopColor="#991B1B" />
            </radialGradient>
          </defs>
          <ellipse cx="32" cy="39" rx="20" ry="18" fill="url(#sa-tomato)" />
          <path d="M18 30 Q20 48 27 55 M46 30 Q44 48 37 55" stroke="#B91C1C" strokeWidth="2" fill="none" opacity="0.55" />
          <ellipse cx="23" cy="31" rx="7" ry="4.6" fill="#FFF1F2" opacity="0.85" transform="rotate(-24 23 31)" />
          <path d="M32 24 L22 16 L28 22 L27 11 L32 19 L37 11 L36 22 L42 16Z" fill="#16A34A" />
          <path d="M32 20 Q33 13 38 10" stroke="#15803D" strokeWidth="3" fill="none" strokeLinecap="round" />
        </svg>
      );
    case 'avocado':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="sa-avo-out" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22C55E" /><stop offset="100%" stopColor="#14532D" />
            </linearGradient>
            <radialGradient id="sa-avo-in" cx="45%" cy="40%" r="80%">
              <stop offset="0%" stopColor="#F7FEE7" /><stop offset="60%" stopColor="#BEF264" />
              <stop offset="100%" stopColor="#65A30D" />
            </radialGradient>
            <radialGradient id="sa-avo-pit" cx="38%" cy="32%" r="80%">
              <stop offset="0%" stopColor="#D97706" /><stop offset="100%" stopColor="#78350F" />
            </radialGradient>
          </defs>
          <path d="M23 12 Q35 13 36 29 Q37 50 24 53 Q11 50 12 31 Q13 14 23 12Z" fill="url(#sa-avo-out)" transform="rotate(-13 24 33)" />
          <ellipse cx="19" cy="27" rx="4" ry="8" fill="#BBF7D0" opacity="0.55" transform="rotate(-16 19 27)" />
          <path d="M40 13 Q52 15 52 33 Q52 53 40 54 Q28 52 29 33 Q30 15 40 13Z" fill="url(#sa-avo-out)" />
          <path d="M40 18 Q48 20 48 33 Q48 49 40 50 Q32 48 33 33 Q33 20 40 18Z" fill="url(#sa-avo-in)" />
          <circle cx="40" cy="41" r="6.8" fill="url(#sa-avo-pit)" />
          <ellipse cx="37.4" cy="38" rx="2.2" ry="1.5" fill="#FDE68A" opacity="0.85" transform="rotate(-24 37.4 38)" />
          <path d="M41 14 Q47 6 55 7 Q52 15 41 14Z" fill="#22C55E" />
        </svg>
      );
    case 'watermelon':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-melon" cx="38%" cy="30%" r="85%">
              <stop offset="0%" stopColor="#86EFAC" /><stop offset="55%" stopColor="#22C55E" />
              <stop offset="100%" stopColor="#14532D" />
            </radialGradient>
            <radialGradient id="sa-melon-red" cx="45%" cy="35%" r="85%">
              <stop offset="0%" stopColor="#FDA4AF" /><stop offset="60%" stopColor="#F43F5E" />
              <stop offset="100%" stopColor="#BE123C" />
            </radialGradient>
          </defs>
          <ellipse cx="37" cy="33" rx="19" ry="21" fill="url(#sa-melon)" transform="rotate(14 37 33)" />
          <path d="M27 15 Q31 33 27 51 M38 12 Q40 33 37 54 M49 16 Q47 34 45 50" stroke="#14532D" strokeWidth="3.4" fill="none" opacity="0.75" />
          <ellipse cx="29" cy="22" rx="5" ry="8" fill="#DCFCE7" opacity="0.6" transform="rotate(-18 29 22)" />
          <path d="M6 42 Q20 31 36 40 Q30 58 13 57 Q5 53 6 42Z" fill="#15803D" />
          <path d="M10 43 Q20 36 32 42 Q27 54 14 53 Q9 50 10 43Z" fill="#F0FDF4" />
          <path d="M12 44 Q20 38 29 43 Q25 52 15 51 Q11 49 12 44Z" fill="url(#sa-melon-red)" />
          {[[17, 46], [22, 44], [20, 49]].map(([x, y], i) => (
            <ellipse key={i} cx={x} cy={y} rx="1.1" ry="1.6" fill="#1F2937" />
          ))}
        </svg>
      );
    case 'lemon':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-lemon" cx="36%" cy="30%" r="85%">
              <stop offset="0%" stopColor="#FEF9C3" /><stop offset="50%" stopColor="#FDE047" />
              <stop offset="100%" stopColor="#CA8A04" />
            </radialGradient>
          </defs>
          <ellipse cx="25" cy="35" rx="17" ry="14" fill="url(#sa-lemon)" transform="rotate(-26 25 35)" />
          <circle cx="11" cy="42" r="3.4" fill="#EAB308" />
          <ellipse cx="19" cy="28" rx="6" ry="3.6" fill="#FFFFFF" opacity="0.7" transform="rotate(-26 19 28)" />
          <path d="M29 21 Q33 10 45 9 Q42 20 29 21Z" fill="#22C55E" />
          <circle cx="43" cy="45" r="13.5" fill="#EAB308" />
          <circle cx="43" cy="45" r="11" fill="#FEF9C3" />
          {Array.from({ length: 8 }).map((_, i) => {
            const a = (i / 8) * Math.PI * 2;
            return <line key={i} x1="43" y1="45" x2={43 + Math.cos(a) * 10} y2={45 + Math.sin(a) * 10} stroke="#FACC15" strokeWidth="2" />;
          })}
          <circle cx="43" cy="45" r="2" fill="#FDE047" />
        </svg>
      );
    case 'dates':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="sa-date" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F59E0B" /><stop offset="45%" stopColor="#B45309" />
              <stop offset="100%" stopColor="#451A03" />
            </linearGradient>
          </defs>
          <ellipse cx="22" cy="42" rx="10.5" ry="17" fill="url(#sa-date)" transform="rotate(30 22 42)" />
          <ellipse cx="44" cy="40" rx="10.5" ry="18" fill="url(#sa-date)" transform="rotate(-24 44 40)" />
          <ellipse cx="34" cy="30" rx="11" ry="19" fill="url(#sa-date)" transform="rotate(38 34 30)" />
          <path d="M18 32 Q21 43 26 51 M47 28 Q45 40 41 50" stroke="#FDE68A" strokeWidth="2" fill="none" opacity="0.55" strokeLinecap="round" />
          <ellipse cx="29" cy="24" rx="3" ry="8" fill="#FEF3C7" opacity="0.75" transform="rotate(38 29 24)" />
        </svg>
      );
    case 'pomegranate':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-pom" cx="36%" cy="28%" r="85%">
              <stop offset="0%" stopColor="#FDA4AF" /><stop offset="45%" stopColor="#E11D48" />
              <stop offset="100%" stopColor="#881337" />
            </radialGradient>
            <radialGradient id="sa-seed" cx="38%" cy="30%" r="85%">
              <stop offset="0%" stopColor="#FECDD3" /><stop offset="55%" stopColor="#F43F5E" />
              <stop offset="100%" stopColor="#9F1239" />
            </radialGradient>
          </defs>
          <circle cx="32" cy="39" r="20" fill="url(#sa-pom)" />
          <path d="M25 21 L27 11 L31 17 L34 10 L37 17 L40 12 L39 21 Q32 25 25 21Z" fill="#881337" />
          <path d="M18 35 Q32 26 46 35 Q44 53 32 55 Q20 53 18 35Z" fill="#FFF1F2" />
          {[[25, 38], [32, 36], [39, 38], [22, 44], [29, 44], [36, 44], [42, 44], [26, 50], [33, 50], [39, 50]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="3.5" fill="url(#sa-seed)" />
          ))}
          <ellipse cx="23" cy="30" rx="5" ry="3" fill="#FFFFFF" opacity="0.65" transform="rotate(-26 23 30)" />
        </svg>
      );
    case 'chicken':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-roast" cx="38%" cy="28%" r="86%">
              <stop offset="0%" stopColor="#FDE68A" /><stop offset="45%" stopColor="#D97706" />
              <stop offset="100%" stopColor="#78350F" />
            </radialGradient>
          </defs>
          <ellipse cx="32" cy="52" rx="20" ry="5" fill="#E7E5E4" />
          <path d="M14 42 Q14 24 32 22 Q50 24 50 42 Q50 52 32 53 Q14 52 14 42Z" fill="url(#sa-roast)" />
          <path d="M20 34 Q32 28 44 34" stroke="#92400E" strokeWidth="2.4" fill="none" opacity="0.6" />
          <ellipse cx="24" cy="31" rx="7" ry="4" fill="#FEF3C7" opacity="0.8" transform="rotate(-18 24 31)" />
          <path d="M18 40 L8 50 M46 40 L56 50" stroke="#F5F5F4" strokeWidth="5" strokeLinecap="round" />
          <circle cx="7" cy="52" r="4" fill="#FAFAF9" /><circle cx="57" cy="52" r="4" fill="#FAFAF9" />
          <path d="M26 22 Q32 14 38 22 Q32 26 26 22Z" fill="#B45309" />
        </svg>
      );
    case 'corn':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="sa-corn" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#FDE68A" /><stop offset="55%" stopColor="#FACC15" />
              <stop offset="100%" stopColor="#CA8A04" />
            </linearGradient>
          </defs>
          <ellipse cx="35" cy="29" rx="12" ry="20" fill="url(#sa-corn)" transform="rotate(16 35 29)" />
          {[16, 24, 32, 40].map((y) => (
            <path key={y} d={`M25 ${y} Q35 ${y + 4} 46 ${y - 3}`} stroke="#EAB308" strokeWidth="2.4" fill="none" />
          ))}
          {[28, 35, 42].map((x) => (
            <path key={x} d={`M${x} 11 Q${x + 3} 29 ${x - 2} 47`} stroke="#EAB308" strokeWidth="2" fill="none" opacity="0.8" />
          ))}
          <path d="M25 44 Q11 48 9 60 Q23 60 30 49Z" fill="#22C55E" />
          <path d="M39 46 Q49 53 47 61 Q35 57 34 47Z" fill="#15803D" />
          <ellipse cx="29" cy="20" rx="3.4" ry="8" fill="#FEF9C3" opacity="0.8" transform="rotate(16 29 20)" />
        </svg>
      );
    case 'cabbage':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-cabbage" cx="40%" cy="32%" r="84%">
              <stop offset="0%" stopColor="#DCFCE7" /><stop offset="50%" stopColor="#4ADE80" />
              <stop offset="100%" stopColor="#166534" />
            </radialGradient>
          </defs>
          <circle cx="32" cy="35" r="21" fill="url(#sa-cabbage)" />
          <path d="M14 28 Q24 20 32 28 Q40 20 50 28 M13 40 Q23 32 32 40 Q41 32 51 40 M20 52 Q32 44 44 52" stroke="#15803D" strokeWidth="2.6" fill="none" opacity="0.75" />
          <path d="M32 15 Q26 30 32 55 M20 20 Q18 36 24 50 M44 20 Q46 36 40 50" stroke="#BBF7D0" strokeWidth="2.2" fill="none" opacity="0.85" />
          <ellipse cx="24" cy="25" rx="6" ry="3.6" fill="#FFFFFF" opacity="0.6" transform="rotate(-24 24 25)" />
        </svg>
      );
    case 'shrimp':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="sa-shrimp" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FECACA" /><stop offset="50%" stopColor="#F87171" />
              <stop offset="100%" stopColor="#B91C1C" />
            </linearGradient>
          </defs>
          <path d="M45 13 Q58 25 50 42 Q42 57 25 55 Q12 53 12 42 Q12 32 22 32 Q30 32 30 40" fill="none" stroke="url(#sa-shrimp)" strokeWidth="11" strokeLinecap="round" />
          <path d="M50 24 L42 30 M52 35 L43 39 M44 48 L36 45 M28 54 L26 46" stroke="#FECACA" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M45 13 L56 5 M47 15 L60 13" stroke="#DC2626" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M45 13 L38 4 L48 7Z" fill="#EF4444" />
          <circle cx="46" cy="16" r="2.3" fill="#450A0A" />
          <ellipse cx="49" cy="27" rx="2.6" ry="6" fill="#FFF1F2" opacity="0.75" transform="rotate(-18 49 27)" />
        </svg>
      );
    case 'meat':
      return (
        <svg {...common}>
          <defs>
            <radialGradient id="sa-meat" cx="40%" cy="32%" r="86%">
              <stop offset="0%" stopColor="#FCA5A5" /><stop offset="50%" stopColor="#DC2626" />
              <stop offset="100%" stopColor="#7F1D1D" />
            </radialGradient>
          </defs>
          <path d="M13 20 Q33 7 50 20 Q59 33 48 47 Q33 60 16 49 Q5 36 13 20Z" fill="url(#sa-meat)" />
          <path d="M20 26 Q34 17 45 26 Q50 35 43 43 Q31 52 21 44 Q14 35 20 26Z" fill="none" stroke="#FECACA" strokeWidth="3" opacity="0.85" />
          <ellipse cx="33" cy="35" rx="7" ry="5.4" fill="#FFF7ED" />
          <ellipse cx="33" cy="35" rx="3.4" ry="2.6" fill="#FED7AA" />
          <path d="M22 30 Q27 27 30 30 M38 42 Q42 40 44 43" stroke="#FECACA" strokeWidth="2.2" fill="none" strokeLinecap="round" />
          <ellipse cx="24" cy="24" rx="6" ry="3" fill="#FFFFFF" opacity="0.55" transform="rotate(-22 24 24)" />
        </svg>
      );
    case 'carrot':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="sa-carrot" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FDBA74" /><stop offset="55%" stopColor="#F97316" />
              <stop offset="100%" stopColor="#9A3412" />
            </linearGradient>
          </defs>
          <path d="M23 22 Q39 19 41 30 Q39 47 26 59 Q19 42 19 30 Q19 24 23 22Z" fill="url(#sa-carrot)" />
          <path d="M24 32 L34 30 M26 42 L35 40 M25 50 L31 49" stroke="#C2410C" strokeWidth="2.6" strokeLinecap="round" />
          <ellipse cx="25" cy="30" rx="3" ry="8" fill="#FFEDD5" opacity="0.75" transform="rotate(8 25 30)" />
          <path d="M29 22 Q24 9 15 7 Q22 18 27 21 M31 21 Q32 7 41 4 Q39 16 33 21 M30 21 Q29 8 34 3" stroke="#22C55E" strokeWidth="4.4" fill="none" strokeLinecap="round" />
        </svg>
      );
    case 'fish':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="sa-fish" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#BAE6FD" /><stop offset="50%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#075985" />
            </linearGradient>
          </defs>
          <path d="M13 32 L3 20 Q1 32 3 44Z" fill="#0284C7" />
          <path d="M9 32 Q25 15 43 23 Q53 28 56 32 Q53 37 43 42 Q25 50 9 32Z" fill="url(#sa-fish)" />
          <path d="M12 36 Q28 44 46 38 Q28 48 12 36Z" fill="#E0F2FE" opacity="0.85" />
          <path d="M27 21 Q34 32 27 44" stroke="#0369A1" strokeWidth="3" fill="none" />
          <path d="M18 25 Q22 32 18 39 M36 23 Q40 32 36 41" stroke="#7DD3FC" strokeWidth="2" fill="none" opacity="0.8" />
          <circle cx="46" cy="29" r="2.8" fill="#082F49" />
          <circle cx="47" cy="28" r="1" fill="#FFFFFF" />
          <path d="M29 19 Q36 10 44 15 Q37 20 29 19Z" fill="#F97316" />
          <path d="M32 41 Q37 48 43 46 Q37 40 32 41Z" fill="#FB923C" />
        </svg>
      );
    case 'goat':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="38" rx="15" ry="14" fill="#F5F5F4" />
          <path d="M20 26 Q12 16 18 10 Q24 16 25 24Z" fill="#A8A29E" />
          <path d="M44 26 Q52 16 46 10 Q40 16 39 24Z" fill="#A8A29E" />
          <circle cx="26" cy="36" r="2.2" fill="#1F2937" /><circle cx="38" cy="36" r="2.2" fill="#1F2937" />
          <ellipse cx="32" cy="46" rx="6" ry="4.5" fill="#FECDD3" />
        </svg>
      );
    case 'pepper':
      return (
        <svg {...common}>
          <path d="M20 24 Q14 44 24 54 Q32 58 40 54 Q50 44 44 24 Q32 18 20 24Z" fill="#DC2626" />
          <path d="M32 22 Q32 12 40 10" stroke="#16A34A" strokeWidth="5" fill="none" strokeLinecap="round" />
          <ellipse cx="32" cy="23" rx="10" ry="4" fill="#22C55E" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M32 8 L38.5 25 L56 26 L42.5 37 L47 54 L32 44 L17 54 L21.5 37 L8 26 L25.5 25Z" fill="#FACC15" stroke="#B45309" strokeWidth="2" />
        </svg>
      );
  }
});

/**
 * Owner-approved semi-realistic fruit art (src/assets/fruitArt.ts):
 * transparent WebP cut from our original fruit sheet, shown in the
 * 3×3 fruit grid and the fruit results strip. Falls back to the SVG
 * SymbolArt for the house star and any unknown id.
 */
export const FruitArt: React.FC<{ id: string; size?: number }> = React.memo(({ id, size = 56 }) => {
  const src = FRUIT_ART[id];
  if (!src) return <SymbolArt id={id} size={size} />;
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      loading="lazy"
      decoding="async"
      className="shrink-0 select-none object-contain"
      style={{ filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.35))' }}
    />
  );
});

/** Golden treasure pile (fruit header centre, design). */
const TreasureArt: React.FC<{ size?: number }> = ({ size = 44 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))' }}>
    <path d="M8 50 Q14 30 32 28 Q50 30 56 50 Q44 57 32 57 Q20 57 8 50Z" fill="#D97706" />
    <path d="M14 44 Q22 28 32 27 Q42 28 50 44 Q40 50 32 50 Q24 50 14 44Z" fill="#F59E0B" />
    {[[22, 38], [32, 33], [42, 38], [27, 44], [37, 44], [32, 40]].map(([x, y], i) => (
      <g key={i}>
        <circle cx={x} cy={y} r="6" fill="#FDE047" stroke="#B45309" strokeWidth="1.6" />
        <circle cx={x} cy={y} r="3.6" fill="none" stroke="#D97706" strokeWidth="1.2" />
      </g>
    ))}
    <path d="M24 26 L32 14 L40 26 L32 31Z" fill="#FACC15" stroke="#B45309" strokeWidth="1.6" />
    <circle cx="32" cy="22" r="3" fill="#EF4444" />
    <path d="M14 18 L16 23 L21 24 L17 27 L18 32 L14 29 L10 32 L11 27 L7 24 L12 23Z" fill="#FEF08A" />
    <path d="M50 12 L51.6 16.4 L56 17 L52.6 20 L53.6 24.4 L50 21.8 L46.4 24.4 L47.4 20 L44 17 L48.4 16.4Z" fill="#FEF08A" />
  </svg>
);

/** Golden trophy (fruit top bar / ranking). */
const TrophyArt: React.FC<{ size?: number }> = ({ size = 30 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient id="ta-gold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#FEF08A" /><stop offset="55%" stopColor="#F59E0B" />
        <stop offset="100%" stopColor="#92400E" />
      </linearGradient>
    </defs>
    <path d="M18 10 H46 V26 Q46 40 32 40 Q18 40 18 26Z" fill="url(#ta-gold)" />
    <path d="M18 14 Q6 14 8 24 Q10 33 20 32 M46 14 Q58 14 56 24 Q54 33 44 32" fill="none" stroke="#D97706" strokeWidth="4.4" />
    <rect x="28" y="40" width="8" height="8" fill="#B45309" />
    <rect x="20" y="48" width="24" height="6" rx="2" fill="url(#ta-gold)" />
    <path d="M32 17 L34.4 23 L40.6 23.4 L35.8 27.2 L37.4 33.2 L32 29.8 L26.6 33.2 L28.2 27.2 L23.4 23.4 L29.6 23Z" fill="#FFFBEB" />
    <ellipse cx="25" cy="18" rx="3.4" ry="6" fill="#FFFFFF" opacity="0.55" transform="rotate(-14 25 18)" />
  </svg>
);

/** Cute corgi for the wheel hub (design), original art. */
const CorgiArt: React.FC<{ size?: number }> = ({ size = 62 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.35))' }}>
    <path d="M14 24 L10 6 Q20 6 25 16Z" fill="#D97706" />
    <path d="M50 24 L54 6 Q44 6 39 16Z" fill="#D97706" />
    <path d="M15.5 20 L13.4 10.5 Q19 11 22 16.4Z" fill="#FBCFE8" />
    <path d="M48.5 20 L50.6 10.5 Q45 11 42 16.4Z" fill="#FBCFE8" />
    <ellipse cx="32" cy="36" rx="20" ry="19" fill="#F59E0B" />
    <path d="M20 30 Q32 20 44 30 Q46 48 32 54 Q18 48 20 30Z" fill="#FFFBEB" />
    <ellipse cx="32" cy="17" rx="9" ry="6" fill="#FBBF24" />
    <circle cx="24" cy="33" r="3" fill="#1F2937" />
    <circle cx="40" cy="33" r="3" fill="#1F2937" />
    <circle cx="25" cy="32" r="1.1" fill="#FFFFFF" />
    <circle cx="41" cy="32" r="1.1" fill="#FFFFFF" />
    <ellipse cx="32" cy="41" rx="4" ry="3" fill="#1F2937" />
    <path d="M32 44 Q32 48 27 48 M32 44 Q32 48 37 48" stroke="#92400E" strokeWidth="2" fill="none" strokeLinecap="round" />
    <path d="M28 49 Q32 56 36 49 Q32 47 28 49Z" fill="#F472B6" />
    <circle cx="19" cy="41" r="3.4" fill="#FDBA74" opacity="0.9" />
    <circle cx="45" cy="41" r="3.4" fill="#FDBA74" opacity="0.9" />
    <path d="M22 55 L32 60 L42 55 L40 62 H24Z" fill="#DC2626" />
    <circle cx="32" cy="59" r="2.6" fill="#FDE047" stroke="#B45309" />
  </svg>
);

/** Woven basket of meats / vegetables (wheel base, design). */
const BasketArt: React.FC<{ kind: 'meat' | 'veg'; size?: number }> = ({ kind, size = 58 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.4))' }}>
    <path d="M14 30 Q32 8 50 30" fill="none" stroke="#92400E" strokeWidth="3.4" />
    {kind === 'meat' ? (
      <>
        <ellipse cx="22" cy="30" rx="9" ry="7" fill="#DC2626" transform="rotate(-18 22 30)" />
        <ellipse cx="40" cy="28" rx="10" ry="7.4" fill="#B91C1C" transform="rotate(14 40 28)" />
        <ellipse cx="32" cy="24" rx="8" ry="6.4" fill="#F87171" />
        <ellipse cx="32" cy="24" rx="3" ry="2.2" fill="#FFF7ED" />
        <path d="M18 34 L12 40 M46 33 L52 39" stroke="#FAFAF9" strokeWidth="4" strokeLinecap="round" />
      </>
    ) : (
      <>
        <circle cx="21" cy="29" r="7.4" fill="#22C55E" />
        <circle cx="42" cy="28" r="8" fill="#16A34A" />
        <circle cx="32" cy="23" r="6.6" fill="#EF4444" />
        <path d="M32 17 Q33 12 38 11" stroke="#15803D" strokeWidth="2.6" fill="none" strokeLinecap="round" />
        <path d="M14 32 Q20 24 27 30 M37 30 Q44 23 50 31" stroke="#BBF7D0" strokeWidth="2.2" fill="none" />
        <ellipse cx="48" cy="34" rx="5" ry="3.4" fill="#F97316" transform="rotate(24 48 34)" />
      </>
    )}
    <path d="M10 34 H54 L49 56 Q32 61 15 56Z" fill="#B45309" />
    <path d="M10 34 H54 L52.6 41 H11.4Z" fill="#92400E" />
    <path d="M13 47 H51 M18 36 L20 57 M27 36 L28 59 M37 36 L36 59 M46 36 L44 57" stroke="#78350F" strokeWidth="2" opacity="0.8" />
    <path d="M12 40.5 H52" stroke="#F59E0B" strokeWidth="2" opacity="0.8" />
  </svg>
);

/** Marquee bulbs around a box (frame / winner tile / centre). */
const BulbFrame: React.FC<{ count?: number; className?: string }> = ({ count = 12, className = '' }) => (
  <span aria-hidden="true" className={`pointer-events-none absolute inset-0 z-10 ${className}`}>
    {Array.from({ length: count }).map((_, i) => {
      const t = count === 1 ? 50 : 3 + (i * 94) / (count - 1);
      const lit = i % 2 === 0;
      const cls = `absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ${
        lit ? 'bg-yellow-100 shadow-[0_0_7px_2px_rgba(253,224,71,0.95)]' : 'bg-amber-300 shadow-[0_0_4px_rgba(245,158,11,0.8)]'
      }`;
      return (
        <React.Fragment key={i}>
          <span className={cls} style={{ top: 0, left: `${t}%` }} />
          <span className={cls} style={{ top: '100%', left: `${t}%` }} />
          <span className={cls} style={{ left: 0, top: `${t}%` }} />
          <span className={cls} style={{ left: '100%', top: `${t}%` }} />
        </React.Fragment>
      );
    })}
  </span>
);

/** Small white pointer glove (reference: hand pointing at a tile). */
const PointerHand: React.FC<{ size?: number }> = ({ size = 44 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true"
    className="pointer-events-none absolute -bottom-1 end-0 z-20 animate-bounce"
    style={{ filter: 'drop-shadow(0 3px 4px rgba(0,0,0,0.45))' }}>
    <path d="M30 6 Q35 6 35 12 L35 24 L38 15 Q42 14 43 19 L44 26 L47 19 Q51 19 51 24 L50 36 Q49 50 38 55 L26 55 Q16 52 14 40 L12 30 Q11 24 16 24 Q20 24 22 29 L24 24 L24 12 Q24 6 30 6Z"
      fill="#FFFFFF" stroke="#7C3AED" strokeWidth="2.4" strokeLinejoin="round" />
    <path d="M35 24 L35 34 M43 26 L43 35 M24 29 L24 38" stroke="#DDD6FE" strokeWidth="2" strokeLinecap="round" />
    <rect x="22" y="52" width="22" height="8" rx="3" fill="#F472B6" stroke="#9D174D" strokeWidth="1.6" />
  </svg>
);

// Bright pastel tiles exactly as the owner's reference screenshot
// (2026-12-18 22:45): light blue/green/violet/gold/brown/pink, never dark.
const FRUIT_TILES: Array<{ id: string; bg: string }> = [
  { id: 'orange', bg: 'linear-gradient(165deg,#7DD3FC 0%,#38BDF8 55%,#0EA5E9 100%)' },
  { id: 'kiwi', bg: 'linear-gradient(165deg,#BEF264 0%,#84CC16 55%,#65A30D 100%)' },
  { id: 'tomato', bg: 'linear-gradient(165deg,#E9D5FF 0%,#C084FC 55%,#A855F7 100%)' },
  { id: 'avocado', bg: 'linear-gradient(165deg,#C4B5FD 0%,#8B5CF6 55%,#7C3AED 100%)' },
  { id: 'watermelon', bg: 'linear-gradient(165deg,#86EFAC 0%,#22C55E 55%,#16A34A 100%)' },
  { id: 'lemon', bg: 'linear-gradient(165deg,#FEF3C7 0%,#FDE68A 55%,#F59E0B 100%)' },
  { id: 'dates', bg: 'linear-gradient(165deg,#FDBA74 0%,#D97706 55%,#B45309 100%)' },
  { id: 'pomegranate', bg: 'linear-gradient(165deg,#FBCFE8 0%,#F472B6 55%,#EC4899 100%)' },
];

// Wheel positions (% of stage) + lower-band colours, design layout:
// tomato top, carrot top-right, corn right, cabbage bottom-right,
// shrimp bottom, meat bottom-left, fish left, roast chicken top-left.
const WHEEL_POS: Record<string, { x: number; y: number; band: string }> = {
  tomato: { x: 50, y: 13, band: 'linear-gradient(180deg,#F87171,#DC2626)' },
  carrot: { x: 79, y: 24, band: 'linear-gradient(180deg,#FB923C,#EA580C)' },
  corn: { x: 87, y: 50, band: 'linear-gradient(180deg,#FDE047,#EAB308)' },
  cabbage: { x: 79, y: 76, band: 'linear-gradient(180deg,#4ADE80,#16A34A)' },
  shrimp: { x: 50, y: 87, band: 'linear-gradient(180deg,#F87171,#B91C1C)' },
  meat: { x: 21, y: 76, band: 'linear-gradient(180deg,#FDA4AF,#E11D48)' },
  fish: { x: 13, y: 50, band: 'linear-gradient(180deg,#38BDF8,#0369A1)' },
  chicken: { x: 21, y: 24, band: 'linear-gradient(180deg,#FBBF24,#D97706)' },
};

export const CoinGamesPanel: React.FC<{
  open: boolean;
  onClose: () => void;
  initialGame?: CoinGameKind;
}> = ({ open, onClose, initialGame = 'fruit' }) => {
  const { showToast, openWallet, avatar, userName } = useAppSelector(
    (app) => ({
      showToast: app.showToast,
      openWallet: app.openWallet,
      avatar: app.currentUser.avatar,
      userName: app.currentUser.name,
    }),
    shallowEqual
  );
  const [game, setGame] = useState<CoinGameKind>(initialGame);
  const [view, setView] = useState<GameView | null>(null);
  const [chip, setChip] = useState<number>(10_000);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [musicOn, setMusicOn] = useState(false);
  const [pickedSymbol, setPickedSymbol] = useState<string | null>(null);
  // Optimistic pending bets: rapid taps aggregate locally and flush as
  // ONE request, so adding more never disables tiles or hangs on network.
  const [pending, setPending] = useState<Record<string, number>>({});
  const pendingRef = useRef<Record<string, number>>({});
  const flushTimerRef = useRef<number | null>(null);
  const flushingRef = useRef(false);
  const trapRef = useFocusTrap(open, onClose);
  const offsetRef = useRef(0);
  const audioRef = useRef<{ ctx: AudioContext; timer: number } | null>(null);

  const applyView = useCallback((v: GameView) => {
    offsetRef.current = v.serverNow - Date.now();
    setView(v);
  }, []);

  const refresh = useCallback(async () => {
    const data = await api(`/api/coin-games/${game}`);
    if (data.ok && data.view) applyView(data.view);
    else if (data.error) showToast(data.error, 'error');
  }, [game, showToast, applyView]);

  useEffect(() => {
    if (open) setGame(initialGame);
  }, [open, initialGame]);

  useEffect(() => {
    if (!open) return;
    setView(null);
    void refresh();
    const poll = window.setInterval(() => void refresh(), 3000);
    const tick = window.setInterval(() => setNow(Date.now() + offsetRef.current), 250);
    const onResult = () => void refresh();
    window.addEventListener('riad:coin-result', onResult);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      window.removeEventListener('riad:coin-result', onResult);
    };
  }, [open, refresh]);

  // Default chip per game (fruit 10K, wheel 100 — design selection).
  useEffect(() => {
    if (view) setChip((c) => (view.chips.includes(c) ? c : view.chips[0]));
  }, [view?.game]); // eslint-disable-line react-hooks/exhaustive-deps

  // Real UI music toggle (design music icon): soft WebAudio arpeggio
  // loop while on; fully stops on toggle off / panel close.
  const stopMusic = useCallback(() => {
    if (audioRef.current) {
      window.clearInterval(audioRef.current.timer);
      void audioRef.current.ctx.close().catch(() => undefined);
      audioRef.current = null;
    }
    setMusicOn(false);
  }, []);
  const toggleMusic = () => {
    if (musicOn) {
      stopMusic();
      return;
    }
    try {
      const Ctx = window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const notes = [523.25, 659.25, 783.99, 659.25, 587.33, 739.99, 880, 739.99];
      let i = 0;
      const play = () => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = notes[i % notes.length];
        i += 1;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.42);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.45);
      };
      play();
      const timer = window.setInterval(play, 460);
      audioRef.current = { ctx, timer };
      setMusicOn(true);
    } catch {
      showToast('الصوت غير متاح على هذا الجهاز', 'warning');
    }
  };
  useEffect(() => {
    if (!open) stopMusic();
  }, [open, stopMusic]);
  useEffect(() => stopMusic, [stopMusic]);

  if (!open) return null;

  const secondsLeft = view ? Math.max(0, Math.ceil((view.timing.settlesAt - now) / 1000)) : 0;
  const bettingLeft = view ? Math.max(0, Math.ceil((view.timing.bettingClosesAt - now) / 1000)) : 0;
  const bettingOpen = Boolean(view && view.timing.phase === 'betting' && bettingLeft > 0 && view.settings.enabled);
  const countdown = bettingOpen ? bettingLeft : secondsLeft;
  const pendingTotal = Object.values(pending).reduce((s, n) => s + n, 0);
  const myBetOn = (symbolId: string) =>
    (view?.myRoundBets || []).filter((b) => b.symbolId === symbolId).reduce((s, b) => s + b.amount, 0) +
    (pending[symbolId] || 0);
  const byId = (id: string) => view?.symbols.find((s) => s.id === id);
  const resultId = !bettingOpen ? view?.lastRound?.resultSymbolId : undefined;

  const act = async (path: string, body: unknown, successMsg?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await api(path, body);
      if (data.ok && data.view) {
        applyView(data.view);
        if (successMsg) showToast(successMsg, 'success');
      } else {
        showToast(data.error || 'تعذر تنفيذ الطلب', 'error');
        void refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const flushPending = async () => {
    if (flushingRef.current) return;
    const batch = pendingRef.current;
    const bets = Object.entries(batch).filter(([, amount]) => amount > 0).map(([symbolId, amount]) => ({ symbolId, amount }));
    if (bets.length === 0) return;
    pendingRef.current = {};
    flushingRef.current = true;
    try {
      const data = await api(`/api/coin-games/${game}/bet`, { bets });
      if (data.ok && data.view) {
        applyView(data.view);
        setPending((prev) => {
          const next = { ...prev };
          for (const b of bets) { next[b.symbolId] = Math.max(0, (next[b.symbolId] || 0) - b.amount); if (!next[b.symbolId]) delete next[b.symbolId]; }
          return next;
        });
      } else {
        setPending((prev) => {
          const next = { ...prev };
          for (const b of bets) { next[b.symbolId] = Math.max(0, (next[b.symbolId] || 0) - b.amount); if (!next[b.symbolId]) delete next[b.symbolId]; }
          return next;
        });
        showToast(data.error || 'تعذر تنفيذ الرهان', 'error');
        void refresh();
      }
    } finally {
      flushingRef.current = false;
      if (Object.keys(pendingRef.current).length > 0) void flushPending();
    }
  };

  const placeBet = (symbol: SymbolView) => {
    if (!view) return;
    if (!bettingOpen) {
      showToast('انتهى وقت الاختيار، انتظر الجولة التالية', 'warning');
      return;
    }
    if (view.balance - pendingTotal < chip) {
      showToast('رصيد العملات غير كافٍ — اشحن من المحفظة', 'warning');
      return;
    }
    setPickedSymbol(symbol.id);
    pendingRef.current = { ...pendingRef.current, [symbol.id]: (pendingRef.current[symbol.id] || 0) + chip };
    setPending((prev) => ({ ...prev, [symbol.id]: (prev[symbol.id] || 0) + chip }));
    if (flushTimerRef.current) window.clearTimeout(flushTimerRef.current);
    // Flush quickly when betting is about to close, else batch taps.
    const wait = bettingLeft <= 2 ? 60 : 350;
    flushTimerRef.current = window.setTimeout(() => void flushPending(), wait);
  };

  const repeat = () => {
    if (!view || view.previousTotal <= 0) {
      showToast('لا توجد رهانات سابقة لتكرارها', 'info');
      return;
    }
    if (!bettingOpen) {
      showToast('انتهى وقت الاختيار، انتظر الجولة التالية', 'warning');
      return;
    }
    void act(`/api/coin-games/${game}/repeat`, {}, `تم تكرار رهان الجولة السابقة (${formatCompactNumber(view.previousTotal)})`);
  };

  const toggleAuto = () => {
    if (!view) return;
    void act(
      `/api/coin-games/${game}/auto`,
      { enabled: !view.autoBet.enabled },
      view.autoBet.enabled ? 'أُوقف الرهان التلقائي' : 'فُعّل الرهان التلقائي — سيتكرر رهانك كل جولة ويقف عند نفاد الرصيد أو الحد اليومي'
    );
  };

  const claimBox = (box: ProgressBox) => {
    void act(
      `/api/coin-games/${game}/progress/claim`,
      { threshold: box.threshold },
      `استلمت مكافأة صندوق التقدم +${formatCompactNumber(box.reward)}`
    );
  };

  /** Results strip, always visible; newest at the right with its tag. */
  const resultsStrip = (variant: 'fruit' | 'wheel') => {
    if (!view) return null;
    const items = [...view.recentResults.slice(0, 9)].reverse();
    if (variant === 'fruit') {
      return (
        <div dir="ltr" className="flex items-stretch gap-1" aria-label="آخر النتائج">
          {items.length === 0 && (
            <span className="flex-1 py-1.5 text-center text-[11px] font-bold text-amber-950">
              آخر النتائج ستظهر هنا بعد أول جولة
            </span>
          )}
          {items.map((r, i) => (
            <span
              key={r.roundId}
              className="relative flex max-w-[40px] flex-1 items-center justify-center rounded-md bg-gradient-to-b from-[#FFFBEB] to-[#FDE68A] py-1 shadow-[inset_0_1px_3px_rgba(146,64,14,0.45)]"
              title={`الجولة ${r.roundId}`}
            >
              <FruitArt id={r.resultSymbolId} size={26} />
              {i === items.length - 1 && (
                <span className="absolute -bottom-1 right-0 rounded bg-red-600 px-1 text-[8px] font-black leading-3 text-white shadow">
                  New
                </span>
              )}
            </span>
          ))}
        </div>
      );
    }
    return (
      <div
        dir="ltr"
        className="flex items-center gap-1.5 rounded-xl bg-[#B91C1C] px-2 py-1.5 shadow-inner"
        aria-label="آخر النتائج"
      >
        <div className="flex flex-1 items-center justify-start gap-1.5 overflow-hidden">
          {items.length === 0 && (
            <span className="text-[11px] font-bold text-rose-100">لا نتائج بعد</span>
          )}
          {items.slice(-7).map((r, i, arr) => (
            <span
              key={r.roundId}
              className="relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-white shadow"
              title={`الجولة ${r.roundId}`}
            >
              <SymbolArt id={r.resultSymbolId} size={26} />
              {i === arr.length - 1 && (
                <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-yellow-300 px-1 text-[8px] font-black leading-3 text-red-900 shadow">
                  جديد
                </span>
              )}
            </span>
          ))}
        </div>
        <span className="shrink-0 text-[12px] font-black text-white">نتائج:</span>
      </div>
    );
  };

  const infoPanel = () =>
    showInfo && view ? (
      <div className="rounded-2xl border border-white/15 bg-slate-950/90 p-3 text-xs leading-6 text-slate-100">
        <div className="mb-1 font-black text-amber-200">الاحتمالات المعلنة وقواعد اللعبة</div>
        {view.symbols.map((s) => (
          <div key={s.id} className="flex justify-between">
            <span>{symbolName(s)} ×{s.multiplier}</span>
            <span className="tabular-nums">{(s.probability * 100).toFixed(2)}%</span>
          </div>
        ))}
        <div className="flex justify-between text-amber-200">
          <span>نجمة الحظ (لا فائز)</span>
          <span className="tabular-nums">{(view.houseSymbol.probability * 100).toFixed(2)}%</span>
        </div>
        {typeof view.rtpPercent === 'number' && (
          <div className="flex justify-between font-black text-emerald-300">
            <span>العائد المتوقع للاعب (RTP)</span>
            <span className="tabular-nums">{view.rtpPercent.toFixed(2)}%</span>
          </div>
        )}
        <p className="mt-2 text-slate-300">
          الجولات متزامنة لكل المستخدمين وتُحسم على الخادم. حد الرهان للرمز الواحد بين{' '}
          {formatCompactNumber(view.settings.minBet)} و{formatCompactNumber(view.settings.maxBet)}،
          وحد اللعب المسؤول اليومي {formatCompactNumber(view.settings.dailyStakeCap || 0)} عملة.{' '}
          {view.jackpot.contributionPercent}% من كل رهان حقيقي يموّل مجمع الجاك بوت، وظهور رمز ×
          {view.jackpot.triggerMultiplier} يصرفه لفائزيه. صناديق التقدم تُفتح برهاناتك الحقيقية
          اليوم ومكافآتها معلنة وتُصرف من المجمع فقط عند تفعيل المالك للمكافآت. العملات افتراضية
          للترفيه ولا تُسحب نقدياً.
          {game === 'wheel' &&
            ' رموز العجلة الآن كما في التصميم: ملفوف ×5 وروبيان ×10 ولحم ×10 بدل فلفل ×5 وجمبري ×10 وماعز ×15، واحتمالاتها وعائدها المعلن أعلاه محدّثة؛ أي رهان كان جارياً على الرموز القديمة حُسم بقواعده القديمة كاملة.'}
        </p>
        {game === 'fruit' && (
          <div className="mt-2">
            <div className="mb-1 font-black text-amber-200">الجاك بوت والرهان التلقائي وصناديق التقدم</div>
            {extrasPanel()}
          </div>
        )}
      </div>
    ) : null;

  const historyPanel = () =>
    showHistory && view ? (
      <div className="space-y-2">
        {view.lastRound && view.lastRound.winners.length > 0 && (
          <div className="rounded-2xl border border-amber-400/30 bg-slate-950/85 p-3">
            <h3 className="mb-2 text-sm font-black text-amber-200">
              أكبر الفائزين في الجولة السابقة
              {view.lastRound.jackpotPaid ? ` — جاك بوت +${formatCompactNumber(view.lastRound.jackpotPaid)}` : ''}
            </h3>
            <ol className="space-y-1 text-sm text-white">
              {view.lastRound.winners.slice(0, 3).map((w, i) => (
                <li key={`${w.userId}-${i}`} className="flex justify-between">
                  <span>{i + 1}. {w.userName}</span>
                  <b className="tabular-nums text-emerald-300">+{formatCompactNumber(w.payout)}</b>
                </li>
              ))}
            </ol>
          </div>
        )}
        {view.dailyRanking.length > 0 && (
          <div className="rounded-2xl border border-white/15 bg-slate-950/85 p-3">
            <h3 className="mb-2 text-sm font-black text-amber-200">الترتيب اليومي</h3>
            <ol className="space-y-1 text-sm text-white">
              {view.dailyRanking.map((row, i) => (
                <li key={row.userId} className="flex justify-between">
                  <span>{i + 1}. {row.userName}</span>
                  <b className="tabular-nums text-emerald-300">{formatCompactNumber(row.payout)}</b>
                </li>
              ))}
            </ol>
          </div>
        )}
        {view.myHistory.length > 0 && (
          <div className="rounded-2xl border border-white/15 bg-slate-950/85 p-3">
            <h3 className="mb-2 text-sm font-black text-slate-100">سجل رهاناتي</h3>
            <ul className="space-y-1 text-xs text-slate-200">
              {view.myHistory.slice(0, 8).map((b) => (
                <li key={b.id} className="flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <SymbolArt id={b.symbolId} size={18} /> جولة {b.roundId} — {formatCompactNumber(b.amount)}
                  </span>
                  <b className={b.payout > 0 ? 'text-emerald-300' : 'text-rose-300'}>
                    {b.settled ? (b.payout > 0 ? `+${formatCompactNumber(b.payout)}` : 'خسارة') : 'قيد اللعب'}
                  </b>
                </li>
              ))}
            </ul>
          </div>
        )}
        {view.dailyRanking.length === 0 && view.myHistory.length === 0 && (
          <p className="rounded-2xl bg-slate-950/85 p-3 text-center text-xs font-bold text-slate-200">
            لا سجل ولا ترتيب بعد اليوم — راهن في الجولة الحالية ليظهر سجلك هنا
          </p>
        )}
      </div>
    ) : null;

  /** Real extras the screenshots don't show: auto-bet, progress
   *  boxes (paid-economy gate), jackpot only when the pool > 0. */
  const extrasPanel = () => {
    if (!view) return null;
    return (
      <div className="space-y-2 rounded-2xl bg-slate-950/55 p-2.5 text-white">
        {view.jackpot.pool > 0 && (
          <div className="rounded-xl border-2 border-amber-300 bg-gradient-to-b from-[#7F1D1D] to-[#450A0A] px-2.5 py-1 text-center shadow-lg">
            <span className="text-[11px] font-black tracking-wider text-amber-300">الجاك بوت </span>
            <span className="text-base font-black tabular-nums text-yellow-200">
              {formatFullGold(view.jackpot.pool)}
            </span>
            <span className="text-[10px] font-bold text-rose-200">
              {' '}— يصرفه ظهور ×{view.jackpot.triggerMultiplier}
            </span>
          </div>
        )}
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={view.autoBet.enabled}
            aria-label="الرهان التلقائي"
            disabled={busy}
            onClick={toggleAuto}
            className={`relative h-7 w-14 shrink-0 rounded-full transition ${view.autoBet.enabled ? 'bg-emerald-500' : 'bg-white/40'}`}
          >
            <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${view.autoBet.enabled ? 'start-7' : 'start-0.5'}`} />
          </button>
          <span className="text-[12px] font-black">
            الرهان التلقائي (متابعة الجولة السابقة)
            {view.autoBet.enabled && view.autoBet.total > 0
              ? ` — ${formatCompactNumber(view.autoBet.total)} كل جولة`
              : ''}
          </span>
        </div>
        {view.autoBet.stoppedReason && !view.autoBet.enabled && (
          <p className="text-center text-[11px] font-bold text-rose-200">
            توقف الرهان التلقائي: {view.autoBet.stoppedReason}
          </p>
        )}
        <div>
          <div className="relative flex items-end justify-between px-1" aria-label="صناديق التقدم">
            <span aria-hidden="true" className="absolute inset-x-2 bottom-8 h-2 rounded-full bg-white/20" />
            <span
              aria-hidden="true"
              className="absolute bottom-8 start-2 h-2 rounded-full bg-amber-300 transition-all"
              style={{ width: `${Math.min(94, (view.progress.stakedToday / 1_000_000_000) * 94)}%` }}
            />
            {view.progress.boxes.map((box) => (
              <div key={box.threshold} className="relative z-10 flex flex-col items-center gap-0.5">
                <button
                  type="button"
                  disabled={!box.claimable || busy}
                  onClick={() => claimBox(box)}
                  aria-label={
                    box.claimed
                      ? `صندوق ${chipLabel(box.threshold)} استُلم`
                      : box.claimable
                        ? `استلم مكافأة صندوق ${chipLabel(box.threshold)} بقيمة ${formatCompactNumber(box.reward)}`
                        : `صندوق تقدم ${chipLabel(box.threshold)}`
                  }
                  className={`${box.claimable ? 'animate-bounce cursor-pointer' : ''} ${box.unlocked ? '' : 'opacity-70'}`}
                >
                  <svg width="34" height="30" viewBox="0 0 64 56" aria-hidden="true">
                    <path d="M8 24 Q8 8 32 8 Q56 8 56 24Z" fill={box.claimed ? '#22C55E' : '#92400E'} />
                    <rect x="8" y="24" width="48" height="24" rx="4" fill={box.claimed ? '#15803D' : '#B45309'} />
                    <rect x="27" y="20" width="10" height="14" rx="2" fill="#FDE047" stroke="#92400E" strokeWidth="2" />
                    <circle cx="32" cy="27" r="2.6" fill="#92400E" />
                  </svg>
                </button>
                <span className="text-[12px] font-black tabular-nums">{chipLabel(box.threshold)}</span>
                {view.progress.rewardsEnabled && (
                  <span className="text-[9px] font-bold tabular-nums text-amber-200">
                    +{formatCompactNumber(box.reward)}
                  </span>
                )}
              </div>
            ))}
          </div>
          <p className="mt-1 text-center text-[11px] font-bold text-slate-200">
            {view.progress.rewardsEnabled
              ? `تقدمك من رهاناتك الحقيقية اليوم: ${formatCompactNumber(view.progress.stakedToday)} — المكافآت تُصرف من مجمع الجوائز الحقيقي`
              : `تقدمك من رهاناتك الحقيقية اليوم: ${formatCompactNumber(view.progress.stakedToday)} — مكافآت الصناديق متوقفة حالياً (شحن مدفوع، لا وعد بمكافأة مجانية)`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setGame(game === 'fruit' ? 'wheel' : 'fruit')}
          aria-label={game === 'fruit' ? 'الانتقال إلى عجلة المائدة' : 'الانتقال إلى فواكه الحظ'}
          className="mx-auto flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-[12px] font-black"
        >
          <SymbolArt id={game === 'fruit' ? 'chicken' : 'orange'} size={18} />
          {game === 'fruit' ? 'عجلة المائدة' : 'فواكه الحظ'}
        </button>
      </div>
    );
  };

  // ── فواكه الحظ (التصميم حرفياً) ─────────────────────────────────────────
  const fruitTile = (tile: { id: string; bg: string }) => {
    const symbol = byId(tile.id);
    if (!symbol || !view) return <div key={tile.id} className="min-h-[102px] rounded-xl bg-white/10" />;
    const stake = myBetOn(symbol.id);
    const isResult = resultId === symbol.id;
    return (
      <button
        key={tile.id}
        type="button"
        disabled={!bettingOpen}
        onClick={() => placeBet(symbol)}
        aria-label={`راهن على ${symbolName(symbol)} بمضاعف ${symbol.multiplier}${stake > 0 ? `، رهانك الحالي ${formatCompactNumber(stake)}` : ''}`}
        className={`relative flex min-h-[102px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 shadow-[inset_0_2px_7px_rgba(255,255,255,0.55),inset_0_-8px_12px_rgba(0,0,0,0.28),0_4px_8px_rgba(0,0,0,0.35)] transition active:scale-95 ${
          isResult ? 'z-10 ring-2 ring-yellow-100' : stake > 0 ? 'ring-[3px] ring-emerald-300' : ''
        }`}
        style={{ background: tile.bg }}
      >
        {isResult && <BulbFrame count={7} />}
        <FruitArt id={symbol.id} size={64} />
        {(pickedSymbol === symbol.id || stake > 0) && bettingOpen && <PointerHand />}
        <span className="text-[13px] font-black leading-none text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" dir="rtl">
          {symbol.multiplier} مرة
        </span>
        {stake > 0 && (
          <span className="absolute end-1 top-1 z-10 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-black tabular-nums text-white shadow">
            {formatCompactNumber(stake)}
          </span>
        )}
      </button>
    );
  };

  const fruitView = () => {
    if (!view) return null;
    const digits = String(countdown).padStart(2, '0');
    const chipColors: Record<number, string> = {
      100_000_000: 'from-green-300 via-green-500 to-green-700 border-green-900',
      10_000_000: 'from-green-300 via-green-500 to-green-700 border-green-900',
      1_000_000: 'from-green-300 via-green-500 to-green-700 border-green-900',
      100_000: 'from-green-300 via-green-500 to-green-700 border-green-900',
      10_000: 'from-amber-300 via-orange-500 to-orange-700 border-orange-900',
    };
    return (
      <div className="space-y-2 bg-[radial-gradient(120%_65%_at_50%_0%,#A855F7_0%,#7C3AED_48%,#6D28D9_100%)] p-2.5">
        {/* Header: icons left, treasure centre, round right (design) */}
        <div dir="ltr" className="relative flex items-center gap-1.5">
          <button type="button" onClick={onClose} aria-label="إغلاق"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/40 bg-[#7C3AED]/80 text-white shadow">
            <X size={18} />
          </button>
          <button type="button" onClick={() => setShowInfo((v) => !v)} aria-label="الاحتمالات والقواعد" aria-pressed={showInfo}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/40 bg-[#7C3AED]/80 text-white shadow">
            <Info size={18} />
          </button>
          <button type="button" onClick={() => setShowHistory((v) => !v)} aria-label="السجل والترتيب اليومي" aria-pressed={showHistory}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/40 bg-[#7C3AED]/80 text-white shadow">
            <ListOrdered size={18} />
          </button>
          <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <TreasureArt size={44} />
          </span>
          <span dir="rtl" className="ml-auto shrink-0 whitespace-nowrap text-[12px] font-black text-amber-100">
            جولة <span className="tabular-nums text-white">{view.roundOfDay}</span> لليوم
          </span>
        </div>

        {/* Brown/gold bar: trophy, today win, balance + (design) */}
        <div dir="ltr" className="flex items-center gap-1.5 rounded-2xl border-2 border-amber-300/90 bg-gradient-to-b from-[#7C2D12] via-[#571C0A] to-[#3B1005] px-2 py-1.5 shadow-[inset_0_1px_0_rgba(253,224,71,0.5),0_4px_10px_rgba(0,0,0,0.45)]">
          <button type="button" onClick={() => setShowHistory((v) => !v)} aria-label="الترتيب اليومي"
            className="shrink-0 rounded-lg bg-gradient-to-b from-amber-200 to-amber-500 p-1 shadow transition active:scale-95">
            <TrophyArt size={34} />
          </button>
          <span className="flex min-w-0 items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[12px] font-black tabular-nums text-amber-200">
            <span className="truncate">{formatFullGold(view.myTodayWin)}</span>
            <GoldCoin size={14} />
          </span>
          <span dir="rtl" className="shrink-0 text-[12px] font-black text-amber-100">مكسب اليوم</span>
          <span className="ms-auto flex min-w-0 items-center gap-1 rounded-full bg-black/55 px-1.5 py-1 text-[12px] font-black tabular-nums text-white">
            <button type="button" onClick={() => openWallet('gold')} aria-label="شحن العملات من المحفظة"
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-amber-300 to-orange-500 text-amber-950 shadow">
              <Plus size={13} strokeWidth={3.4} />
            </button>
            <span className="truncate">{formatFullGold(Math.max(0, view.balance - pendingTotal))}</span>
            <GoldCoin size={14} />
          </span>
          <span dir="rtl" className="shrink-0 text-[12px] font-black text-amber-100">توازن</span>
        </div>

        {/* Golden bulb frame + 3x3 grid (design) */}
        <div className="relative rounded-[22px] border-4 border-amber-100 bg-gradient-to-b from-[#FEF3C7] via-[#FBBF24] to-[#D97706] p-[16px] shadow-[0_0_26px_rgba(245,158,11,0.55),inset_0_2px_6px_rgba(255,255,255,0.7)]">
          <BulbFrame count={13} />
          <div dir="ltr" className="relative grid grid-cols-3 gap-1.5">
            {FRUIT_TILES.slice(0, 3).map((tile) => fruitTile(tile))}
            {fruitTile(FRUIT_TILES[3])}
            <div className="relative flex min-h-[102px] flex-col items-center justify-center rounded-xl border-2 border-red-900 bg-[radial-gradient(90%_90%_at_50%_40%,#7F1D1D_0%,#450A0A_70%)] px-1 text-center shadow-[inset_0_0_20px_rgba(0,0,0,0.85)]">
              <BulbFrame count={7} />
              <span dir="rtl" className="text-[11px] font-black text-amber-100">وقت اليانصيب</span>
              <span
                dir="ltr"
                className="font-mono text-[52px] font-black leading-none tabular-nums tracking-[0.08em]"
                aria-label={`الوقت المتبقي ${countdown} ثانية`}
              >
                <span className="text-yellow-300" style={{ textShadow: '0 0 14px rgba(253,224,71,0.95),0 0 3px rgba(253,224,71,1)' }}>
                  {digits}
                </span>
              </span>
            </div>
            {fruitTile(FRUIT_TILES[4])}
            {FRUIT_TILES.slice(5).map((tile) => fruitTile(tile))}
          </div>

          {/* يكرر gold tab, fully inside the left edge (design) */}
          <button
            type="button"
            onClick={repeat}
            disabled={busy || view.previousTotal <= 0}
            aria-label={`يكرر رهان الجولة السابقة ${formatCompactNumber(view.previousTotal)}`}
            className="absolute bottom-[12%] left-0 z-20 rounded-r-full border border-amber-200 bg-gradient-to-b from-amber-200 via-amber-400 to-orange-500 py-2.5 pe-5 ps-3 text-[14px] font-black text-amber-950 shadow-[0_4px_10px_rgba(0,0,0,0.45)] transition active:scale-95"
          >
            {view.previousTotal > 0 && (
              <span className="absolute -top-6 left-1 flex items-center gap-0.5 whitespace-nowrap rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-black tabular-nums text-amber-200">
                {formatCompactNumber(view.previousTotal)} <GoldCoin size={11} />
              </span>
            )}
            يكرر
          </button>
        </div>

        {/* Slanted golden base: round chips + results strip (design) */}
        <div
          className="bg-gradient-to-b from-[#FEF3C7] via-[#FCD34D] to-[#F59E0B] px-3 pb-2.5 pt-3.5 shadow-[inset_0_2px_5px_rgba(255,255,255,0.8),0_6px_14px_rgba(0,0,0,0.4)]"
          style={{ clipPath: 'polygon(3.5% 0, 96.5% 0, 100% 100%, 0 100%)' }}
        >
          <div dir="ltr" className="flex items-end justify-between gap-1.5" role="group" aria-label="قيمة الرقاقة">
            {[...view.chips].reverse().map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setChip(c)}
                aria-pressed={chip === c}
                aria-label={`رقاقة ${chipLabel(c)}`}
                className={`flex aspect-square max-h-[64px] flex-1 items-center justify-center gap-0.5 rounded-full border-b-[7px] bg-gradient-to-b text-[12px] font-black tabular-nums text-white shadow-[0_6px_9px_rgba(0,0,0,0.4),inset_0_3px_5px_rgba(255,255,255,0.65),inset_0_-5px_7px_rgba(0,0,0,0.3)] transition active:translate-y-0.5 ${
                  chipColors[c] || 'from-green-300 via-green-500 to-green-700 border-green-900'
                } ${chip === c ? 'ring-[3px] ring-white ring-offset-1 ring-offset-amber-400 brightness-110' : ''}`}
              >
                <GoldCoin size={14} />
                {chipLabel(c)}
              </button>
            ))}
          </div>
          <div className="mt-2.5 rounded-lg border border-amber-700/50 bg-gradient-to-b from-[#FBBF24] to-[#D97706] p-1.5 shadow-inner">
            {resultsStrip('fruit')}
          </div>
        </div>

        {infoPanel()}
        {historyPanel()}
      </div>
    );
  };

  // ── عجلة المائدة (التصميم حرفياً) ───────────────────────────────────────
  const wheelView = () => {
    if (!view) return null;
    const top = view.dailyRanking[0];
    return (
      <div className="overflow-hidden rounded-[4px]">
        <div
          className="space-y-1 px-2.5 pb-2.5 pt-2"
          style={{
            background:
              'repeating-linear-gradient(45deg, rgba(255,255,255,0.09) 0 2px, transparent 2px 22px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.09) 0 2px, transparent 2px 22px), linear-gradient(180deg,#0EA5E9 0%,#0284C7 55%,#0369A1 100%)',
          }}
        >
          {/* Header: round left, music / ? / back right (design) */}
          <div dir="ltr" className="flex items-center gap-2">
            <span dir="rtl" className="text-[11px] font-black text-sky-100">
              جولة <span className="tabular-nums">{view.roundOfDay}</span> لليوم
            </span>
            <span className="ms-auto flex items-center gap-2">
              <button type="button" onClick={toggleMusic} aria-pressed={musicOn}
                aria-label={musicOn ? 'كتم موسيقى اللعبة' : 'تشغيل موسيقى اللعبة'}
                className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-amber-200 bg-gradient-to-b from-amber-300 to-orange-500 text-amber-950 shadow-[0_3px_7px_rgba(0,0,0,0.4)] transition active:scale-95">
                {musicOn ? <Music size={18} /> : <VolumeX size={18} />}
              </button>
              <button type="button" onClick={() => setShowInfo((v) => !v)} aria-pressed={showInfo}
                aria-label="الاحتمالات والقواعد"
                className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-amber-200 bg-gradient-to-b from-amber-300 to-orange-500 text-[17px] font-black text-amber-950 shadow-[0_3px_7px_rgba(0,0,0,0.4)] transition active:scale-95">
                ؟
              </button>
              <button type="button" onClick={onClose} aria-label="رجوع وإغلاق"
                className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-amber-200 bg-gradient-to-b from-amber-300 to-orange-500 text-amber-950 shadow-[0_3px_7px_rgba(0,0,0,0.4)] transition active:scale-95">
                <span className="text-[17px] font-black leading-none">↩</span>
              </button>
            </span>
          </div>

          {/* Wheel stage */}
          <div className="relative mx-auto aspect-square w-full max-w-[356px]" dir="ltr">
            <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox="0 0 356 356">
              <defs>
                <linearGradient id="wv-arm" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#F59E0B" /><stop offset="100%" stopColor="#92400E" />
                </linearGradient>
              </defs>
              <path d="M178 196 L118 350 L158 350 L178 262 L198 350 L238 350Z" fill="#B45309" stroke="#92400E" strokeWidth="3" />
              {Object.values(WHEEL_POS).map((pos, i) => (
                <g key={i}>
                  <line x1="178" y1="178" x2={(pos.x / 100) * 356} y2={(pos.y / 100) * 356}
                    stroke="url(#wv-arm)" strokeWidth="13" strokeLinecap="round" />
                  <line x1="178" y1="178" x2={(pos.x / 100) * 356} y2={(pos.y / 100) * 356}
                    stroke="#FDE68A" strokeWidth="3" strokeLinecap="round" opacity="0.75" />
                  {[0.38, 0.58, 0.78].map((t) => (
                    <circle key={t}
                      cx={178 + ((pos.x / 100) * 356 - 178) * t}
                      cy={178 + ((pos.y / 100) * 356 - 178) * t}
                      r="3.6" fill="#FEF9C3" stroke="#D97706" strokeWidth="1" />
                  ))}
                </g>
              ))}
              <circle cx="178" cy="178" r="128" fill="none" stroke="#D97706" strokeWidth="4" opacity="0.55" />
              {Array.from({ length: 24 }).map((_, i) => {
                const a = (i / 24) * Math.PI * 2;
                return (
                  <circle key={i} cx={178 + Math.cos(a) * 128} cy={178 + Math.sin(a) * 128} r="3.4"
                    fill={i % 2 ? '#FEF9C3' : '#FCD34D'} stroke="#B45309" strokeWidth="0.8" />
                );
              })}
            </svg>

            {view.symbols.map((symbol) => {
              const pos = WHEEL_POS[symbol.id] || { x: 50, y: 50, band: '#DC2626' };
              const stake = myBetOn(symbol.id);
              const total = view.roundStakes[symbol.id] || 0;
              const isResult = resultId === symbol.id;
              return (
                <button
                  key={symbol.id}
                  type="button"
                  disabled={!bettingOpen}
                  onClick={() => placeBet(symbol)}
                  aria-label={`راهن على ${symbolName(symbol)} بمضاعف ${symbol.multiplier}، رهانك ${formatCompactNumber(stake)}، مجموع الجولة ${formatCompactNumber(total)}`}
                  className={`absolute flex aspect-square w-[24.5%] -translate-x-1/2 -translate-y-1/2 flex-col items-center overflow-hidden rounded-full border-[4px] bg-white shadow-[0_6px_14px_rgba(0,0,0,0.45)] transition active:scale-95 ${
                    isResult
                      ? 'z-10 border-yellow-200 shadow-[0_0_18px_5px_rgba(253,224,71,0.95)]'
                      : stake > 0
                        ? 'border-emerald-400'
                        : 'border-amber-400'
                  }`}
                  style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                >
                  {isResult &&
                    Array.from({ length: 10 }).map((_, i) => {
                      const a = (i / 10) * Math.PI * 2;
                      return (
                        <span key={i} aria-hidden="true"
                          className="absolute z-10 h-[6px] w-[6px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-yellow-100 shadow-[0_0_6px_2px_rgba(253,224,71,0.95)]"
                          style={{ left: `${50 + Math.cos(a) * 47}%`, top: `${50 + Math.sin(a) * 47}%` }} />
                      );
                    })}
                  <span className="flex flex-col items-center pt-[7%]">
                    <SymbolArt id={symbol.id} size={40} />
                    <span dir="rtl" className="mt-0.5 whitespace-nowrap text-[11px] font-black leading-none text-slate-800">
                      أنت: <span className="tabular-nums">{formatCompactNumber(stake)}</span>
                    </span>
                  </span>
                  <span
                    dir="ltr"
                    className="mt-auto flex w-full items-center justify-center pb-[9%] pt-[5%] text-[13px] font-black leading-none text-white drop-shadow"
                    style={{ background: pos.band }}
                  >
                    x{symbol.multiplier}
                  </span>
                </button>
              );
            })}

            {/* Corgi hub + حدد الوقت + countdown (design) */}
            <div className="absolute left-1/2 top-1/2 flex aspect-square w-[30%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-[4px] border-amber-300 bg-[radial-gradient(85%_85%_at_50%_32%,#FDE68A_0%,#F59E0B_55%,#B45309_100%)] text-center shadow-[0_8px_18px_rgba(0,0,0,0.5)]">
              <span className="-mt-2">
                <CorgiArt size={56} />
              </span>
              <span dir="rtl" className="-mt-1 rounded-full bg-gradient-to-b from-amber-200 to-amber-500 px-2 py-px text-[10px] font-black leading-4 text-amber-950 shadow">
                حدد الوقت
              </span>
              <span dir="ltr" className="text-[19px] font-black leading-5 tabular-nums text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]"
                aria-label={`الوقت المتبقي ${countdown} ثانية`}>
                {countdown}s
              </span>
            </div>

            {/* يكرر yellow tab on the left with previous total (design) */}
            <button
              type="button"
              onClick={repeat}
              disabled={busy || view.previousTotal <= 0}
              aria-label={`يكرر رهان الجولة السابقة ${formatCompactNumber(view.previousTotal)}`}
              className="absolute left-0 top-[65.5%] z-20 rounded-r-full border border-yellow-200 bg-gradient-to-b from-yellow-300 to-amber-500 py-1.5 pe-3.5 ps-2 text-[12px] font-black text-amber-950 shadow-[0_4px_10px_rgba(0,0,0,0.45)] transition active:scale-95 disabled:opacity-60"
            >
              {view.previousTotal > 0 && (
                <span className="absolute -top-6 left-0 flex items-center gap-0.5 whitespace-nowrap rounded-full bg-[#0C4A6E]/90 px-2 py-0.5 text-[10px] font-black tabular-nums text-yellow-200">
                  {formatCompactNumber(view.previousTotal)} <GoldCoin size={11} />
                </span>
              )}
              يكرر
            </button>
          </div>

          {/* Baskets + step banner (design) */}
          <div dir="ltr" className="-mt-3 flex items-end justify-between gap-1">
            <span className="flex flex-col items-center">
              <BasketArt kind="meat" size={54} />
              <span dir="rtl" className="-mt-1 rounded bg-amber-100 px-2 py-px text-[10px] font-black text-amber-900 shadow">لحمة</span>
            </span>
            <span dir="rtl" className="mb-1 whitespace-nowrap rounded-full border border-amber-200 bg-gradient-to-b from-amber-200 to-amber-500 px-2.5 py-1 text-[11px] font-black text-amber-950 shadow">
              الخطوة: حدد المبلغ&gt;انقر للمراهنة
            </span>
            <span className="flex flex-col items-center">
              <BasketArt kind="veg" size={54} />
              <span dir="rtl" className="-mt-1 rounded bg-amber-100 px-2 py-px text-[10px] font-black text-amber-900 shadow">خضروات</span>
            </span>
          </div>

          {/* Golden square chips (design) */}
          <div className="rounded-2xl border-b-[7px] border-[#92400E] bg-gradient-to-b from-[#FDE68A] via-[#F59E0B] to-[#D97706] p-2 shadow-[0_6px_14px_rgba(0,0,0,0.4),inset_0_2px_5px_rgba(255,255,255,0.8)]">
            <div dir="ltr" className="flex items-stretch justify-between gap-1.5" role="group" aria-label="قيمة الرقاقة">
              {[...view.chips].reverse().map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setChip(c)}
                  aria-pressed={chip === c}
                  aria-label={`رقاقة ${chipLabel(c)}`}
                  className={`flex flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 shadow-[inset_0_2px_4px_rgba(255,255,255,0.7),0_3px_6px_rgba(0,0,0,0.3)] transition active:translate-y-0.5 ${
                    chip === c
                      ? 'bg-gradient-to-b from-amber-500 to-amber-700 ring-[3px] ring-white brightness-110'
                      : 'bg-gradient-to-b from-amber-200 to-amber-400'
                  }`}
                >
                  <GoldCoin size={30} />
                  <span className="w-full rounded-full bg-white/95 py-0.5 text-[12px] font-black tabular-nums text-slate-800 shadow-inner">
                    {chipLabel(c)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Red lower section (design) */}
        <div className="space-y-2 bg-gradient-to-b from-[#DC2626] via-[#B91C1C] to-[#7F1D1D] px-2.5 pb-2.5 pt-2">
          <div dir="ltr" className="flex items-stretch gap-1.5">
            <button type="button" onClick={() => setShowHistory((v) => !v)} aria-pressed={showHistory}
              className="flex flex-1 items-center justify-center gap-0.5 rounded-full bg-white px-1 py-1.5 text-[12px] font-black text-slate-800 shadow transition active:scale-95">
              <ChevronLeft size={15} />
              <History size={14} />
              <span dir="rtl">تاريخي</span>
            </button>
            <div className="flex flex-[1.15] flex-col items-center justify-center rounded-full bg-white px-1 py-1 shadow">
              <span dir="rtl" className="text-[10px] font-black leading-3 text-slate-600">الإيرادات اليومية</span>
              <span className="flex items-center gap-1 text-[13px] font-black leading-4 tabular-nums text-slate-900">
                {formatFullGold(view.myTodayWin)} <GoldCoin size={14} />
              </span>
            </div>
            <div className="flex flex-[1.3] items-center gap-1 rounded-full bg-white py-1 pe-1 ps-2 shadow">
              <button type="button" onClick={() => openWallet('gold')} aria-label="شحن العملات من المحفظة"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-rose-400 to-rose-600 text-white shadow">
                <Plus size={13} strokeWidth={3.4} />
              </button>
              <span className="min-w-0 flex-1 text-end">
                <span dir="rtl" className="block truncate text-[10px] font-black leading-3 text-slate-700">{userName}</span>
                <span className="flex items-center justify-end gap-1 text-[12px] font-black leading-4 tabular-nums text-slate-900">
                  {formatFullGold(Math.max(0, view.balance - pendingTotal))} <GoldCoin size={13} />
                </span>
              </span>
              <img loading="lazy" decoding="async" src={avatar} alt="" referrerPolicy="no-referrer"
                className="h-9 w-9 shrink-0 rounded-full border-2 border-amber-300 object-cover" />
            </div>
          </div>

          {resultsStrip('wheel')}

          <button type="button" onClick={() => setShowHistory((v) => !v)} aria-label="الترتيب اليومي"
            className="flex w-full items-center gap-2 rounded-xl border border-rose-300/60 bg-[#991B1B] px-2.5 py-2 text-white shadow-inner transition active:scale-[0.99]">
            <span className="text-[12px] font-black">الترتيب</span>
            {top ? (
              <>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-300 text-[13px] font-black text-amber-950">1</span>
                {top.avatar && (
                  <img loading="lazy" decoding="async" src={top.avatar} alt="" referrerPolicy="no-referrer"
                    className="h-8 w-8 shrink-0 rounded-full border-2 border-amber-300 object-cover" />
                )}
                <span className="min-w-0 flex-1 truncate text-start text-[13px] font-black">{top.userName}</span>
                <span dir="ltr" className="flex shrink-0 items-center gap-1 text-[13px] font-black tabular-nums text-yellow-200">
                  {formatFullGold(top.payout)} <GoldCoin size={15} />
                </span>
              </>
            ) : (
              <span className="flex-1 text-center text-[12px] font-bold text-rose-100">
                لا فائز بعد اليوم — كن أول الفائزين
              </span>
            )}
            <ChevronLeft size={16} className="shrink-0 text-rose-200" />
          </button>

          {infoPanel()}
          {historyPanel()}
          {extrasPanel()}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={trapRef}
      className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/70 p-1.5 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={game === 'fruit' ? 'فواكه الحظ' : 'عجلة المائدة'}
    >
      <div className="max-h-[96dvh] w-full max-w-md overflow-y-auto overflow-x-hidden rounded-3xl shadow-2xl">
        {!view ? (
          <div className="bg-gradient-to-b from-[#5B21B6] to-[#2E1065] p-6 text-center text-white">
            <div className="mb-3 flex justify-start">
              <button type="button" onClick={onClose} aria-label="إغلاق"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white">
                <X size={18} />
              </button>
            </div>
            <p className="py-8 font-black">جارٍ تحميل الجولة…</p>
          </div>
        ) : !view.settings.enabled ? (
          <div className="bg-gradient-to-b from-[#5B21B6] to-[#2E1065] p-6 text-center text-amber-200">
            <div className="mb-3 flex justify-start">
              <button type="button" onClick={onClose} aria-label="إغلاق"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white">
                <X size={18} />
              </button>
            </div>
            <p className="py-8 font-black">ألعاب العملات متوقفة حالياً من الإدارة</p>
          </div>
        ) : game === 'fruit' ? (
          fruitView()
        ) : (
          wheelView()
        )}
      </div>
    </div>
  );
};
