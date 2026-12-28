// Wallet decisions domain (slice 31): pure parsing/validation for the
// recharge-config view, owner-recorded recharge, owner recharge-config
// patch, wallet recharge gate and diamond exchange, moved verbatim from
// server.ts routes with no behaviour change (same Arabic messages, codes
// and clamps). Money movement itself (ledger credits, balance mutation,
// persistence, broadcast) stays in server.ts on purpose.
import type { RechargeSettings } from '../src/types.ts';

export interface WalletUserLike {
  id: string;
  name: string;
  country?: string;
  isVerifiedAgent?: boolean;
  isBanned?: boolean;
}

/** Public recharge-config view: active packages/agents, falling back to
 * real verified agents when the owner has not listed any. */
export function rechargeConfigView(cfg: RechargeSettings, users: WalletUserLike[]) {
  const agents = cfg.agents.filter((a) => a.active !== false);
  const derived =
    agents.length > 0
      ? agents
      : users
          .filter((u) => u.isVerifiedAgent && !u.isBanned)
          .slice(0, 50)
          .map((u) => ({
            id: u.id,
            name: u.name,
            country: u.country || '',
            contact: u.id,
            note: 'منفذ شحن موثّق — تواصل عبر الرسائل داخل التطبيق',
            active: true,
          }));
  return {
    ok: true,
    diamondExchangeRate: cfg.diamondExchangeRate,
    packages: cfg.packages.filter((p) => p.active !== false),
    agents: derived,
    rechargeUrl: cfg.rechargeUrl,
  };
}

/** Hard cap for one owner money action (largest package is 1.7B gold). */
export const OWNER_GOLD_DELTA_CAP = 2_000_000_000;

/** Owner-recorded recharge amounts, capped per action. */
export function recordRechargeDecision(body: Record<string, unknown> | undefined) {
  const gold = Math.max(0, Math.floor(Number(body?.gold) || 0));
  const diamonds = Math.max(0, Math.floor(Number(body?.diamonds) || 0));
  const priceUsd = Math.max(0, Number(body?.priceUsd) || 0);
  if (gold <= 0 && diamonds <= 0) {
    return { ok: false as const, status: 400, error: 'حدد كمية ذهب أو ماس' };
  }
  if (gold > OWNER_GOLD_DELTA_CAP || diamonds > 10_000_000 || priceUsd > 100_000) {
    return {
      ok: false as const,
      status: 400,
      error: 'المبلغ يتجاوز حد العملية الواحدة؛ قسّمه على عمليات أصغر',
    };
  }
  return { ok: true as const, gold, diamonds, priceUsd };
}

/** Owner recharge-config patch: only fields present in the body change;
 * rate/packages/agents/url are clamped exactly as the route did. */
export function applyRechargeConfigPatch(
  cfg: RechargeSettings,
  body: Record<string, unknown> | undefined,
): RechargeSettings {
  const rate = Math.floor(Number(body?.diamondExchangeRate) || 0);
  if (rate > 0 && rate <= 10_000_000) cfg.diamondExchangeRate = rate;
  if (Array.isArray(body?.packages)) {
    cfg.packages = body.packages
      .slice(0, 30)
      .map((p: Record<string, unknown>, i: number) => ({
        id: String(p.id || `pkg-${i + 1}`).slice(0, 40),
        gold: Math.max(0, Math.floor(Number(p.gold) || 0)),
        usd: Math.max(0, Number(p.usd) || 0),
        bonusGold: Math.max(0, Math.floor(Number(p.bonusGold) || 0)),
        active: p.active !== false,
      }))
      .filter((p: { gold: number }) => p.gold > 0);
  }
  if (Array.isArray(body?.agents)) {
    cfg.agents = body.agents
      .slice(0, 100)
      .map((a: Record<string, unknown>, i: number) => ({
        id: String(a.id || `agent-${i + 1}`).slice(0, 40),
        name: String(a.name || '').trim().slice(0, 80),
        country: String(a.country || '').trim().slice(0, 40),
        contact: String(a.contact || '').trim().slice(0, 120),
        note: String(a.note || '').trim().slice(0, 160),
        active: a.active !== false,
      }))
      .filter((a: { name: string }) => a.name.length > 0);
  }
  if (typeof body?.rechargeUrl === 'string') {
    const url = body.rechargeUrl.trim().slice(0, 300);
    cfg.rechargeUrl = url === '' || /^https:\/\//i.test(url) ? url : cfg.rechargeUrl;
  }
  return cfg;
}

/** Direct wallet recharge is owner-only; everyone else must go through
 * Google Play Billing receipt verification. Messages/codes verbatim. */
export function walletRechargeDecision(isOwner: boolean, goldRaw: unknown) {
  if (!isOwner) {
    return {
      ok: false as const,
      status: 402,
      body: { error: 'الشحن يتم فقط عبر Google Play Billing بعد التحقق من الإيصال في السيرفر', code: 'PLAY_BILLING_REQUIRED' },
    };
  }
  const gold = Math.floor(Number(goldRaw) || 0);
  if (gold <= 0) {
    return { ok: false as const, status: 400, body: { error: 'كمية عملات غير صحيحة' } };
  }
  return { ok: true as const, gold };
}

/** Diamond→gold exchange at the declared rate; SVIP recharge-discount
 * privilege adds +5% (floored), exactly as the route computed it. */
export function diamondExchangeDecision(
  diamondAmountRaw: unknown,
  diamondsBalance: number,
  baseRate: number,
  hasRechargeDiscount: boolean,
) {
  const diamondAmount = Math.floor(Number(diamondAmountRaw) || 0);
  if (diamondAmount <= 0 || diamondsBalance < diamondAmount) {
    return { ok: false as const, status: 400, error: 'ألماس غير كافٍ أو كمية غير صحيحة' };
  }
  const rate = hasRechargeDiscount ? Math.floor(baseRate * 1.05) : baseRate;
  const gainedGold = diamondAmount * rate;
  return { ok: true as const, diamondAmount, rate, gainedGold };
}
