import { resolveApiUrl } from '../utils/apiBase';

export interface PlayProduct {
  id: string;
  gold: number;
  bonusGold: number;
  diamonds: number;
  priceUsd: number;
  name: string;
  entryItem?: string;
  titleGrant?: string;
}

declare global {
  interface Window {
    PlayBilling?: { buy: (productId: string) => Promise<{ purchaseToken?: string; productId?: string; orderId?: string } | null> };
    Capacitor?: { Plugins?: Record<string, { buy?: (o: unknown) => Promise<unknown> }> };
  }
}

export async function fetchPlayProducts(): Promise<{ configured: boolean; products: PlayProduct[]; packageName: string }> {
  const res = await fetch(resolveApiUrl('/api/payments/play/products'), { credentials: 'include', cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as { configured?: boolean; products?: PlayProduct[]; packageName?: string };
  return { configured: Boolean(data.configured), products: Array.isArray(data.products) ? data.products : [], packageName: data.packageName || 'com.riadchat.app' };
}

export async function buyWithPlayBilling(productId: string): Promise<{ ok: boolean; message: string }> {
  const bridge = typeof window !== 'undefined' ? window.PlayBilling : undefined;
  if (!bridge?.buy) {
    return { ok: false, message: 'الدفع عبر Google Play يعمل داخل تطبيق أندرويد فقط. في المتصفح: ثبّت التطبيق (PWA) أو افتح نسخة أندرويد. المالك: أكمل DEPLOY_PLAY_BILLING.md لإدخال المفاتيح.' };
  }
  try {
    const result = await bridge.buy(productId);
    if (!result?.purchaseToken) return { ok: false, message: 'أُلغي الدفع أو لم يكتمل' };
    const res = await fetch(resolveApiUrl('/api/payments/play/verify'), {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, purchaseToken: result.purchaseToken }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) return { ok: false, message: data.error || 'تعذر التحقق من الإيصال' };
    return { ok: true, message: 'تم الشحن بنجاح عبر Google Play 🎉' };
  } catch {
    return { ok: false, message: 'تعذر إتمام الدفع عبر Google Play' };
  }
}
