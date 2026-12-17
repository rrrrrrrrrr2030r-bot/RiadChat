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

interface DigitalGoodsPurchase {
  itemId: string;
  purchaseToken: string;
}

interface DigitalGoodsService {
  getDetails: (itemIds: string[]) => Promise<Array<{ itemId: string }>>;
  listPurchases: () => Promise<DigitalGoodsPurchase[]>;
  consume: (purchaseToken: string) => Promise<void>;
}

declare global {
  interface Window {
    PlayBilling?: {
      buy: (
        productId: string
      ) => Promise<{ purchaseToken?: string; productId?: string; orderId?: string } | null>;
    };
    getDigitalGoodsService?: (provider: string) => Promise<DigitalGoodsService>;
  }
}

const PLAY_BILLING_PROVIDER = 'https://play.google.com/billing';

export async function fetchPlayProducts(): Promise<{
  configured: boolean;
  products: PlayProduct[];
  packageName: string;
}> {
  const res = await fetch(resolveApiUrl('/api/payments/play/products'), {
    credentials: 'include',
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as {
    configured?: boolean;
    products?: PlayProduct[];
    packageName?: string;
  };
  return {
    configured: Boolean(data.configured),
    products: Array.isArray(data.products) ? data.products : [],
    packageName: data.packageName || 'com.riadchat.app',
  };
}

async function verifyPurchaseOnServer(
  productId: string,
  purchaseToken: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(resolveApiUrl('/api/payments/play/verify'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId, purchaseToken }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    return { ok: false, message: data.error || 'تعذر التحقق من إيصال Google Play' };
  }
  return { ok: true, message: 'تم الشحن بنجاح عبر Google Play 🎉' };
}

async function getTwaBillingService(): Promise<DigitalGoodsService | null> {
  if (typeof window === 'undefined' || !window.getDigitalGoodsService) return null;
  try {
    return await window.getDigitalGoodsService(PLAY_BILLING_PROVIDER);
  } catch {
    return null;
  }
}

/**
 * Credit any Play purchase that was paid for but not yet consumed (for
 * example the app closed after payment). The server verification is
 * idempotent by purchase-token hash, so replaying a token is safe.
 */
export async function reconcilePlayPurchases(): Promise<number> {
  const service = await getTwaBillingService();
  if (!service) return 0;
  let credited = 0;
  try {
    const purchases = await service.listPurchases();
    for (const purchase of purchases) {
      if (!purchase.itemId || !purchase.purchaseToken) continue;
      const verified = await verifyPurchaseOnServer(purchase.itemId, purchase.purchaseToken);
      if (verified.ok) {
        credited += 1;
        // The server also consumes; a second consume may legitimately fail.
        await service.consume(purchase.purchaseToken).catch(() => undefined);
      }
    }
  } catch {
    return credited;
  }
  return credited;
}

async function buyWithTwaBilling(
  service: DigitalGoodsService,
  productId: string
): Promise<{ ok: boolean; message: string }> {
  const details = await service.getDetails([productId]);
  if (!details.some((item) => item.itemId === productId)) {
    return { ok: false, message: 'هذا المنتج غير مفعّل بعد في Google Play Console' };
  }

  const request = new PaymentRequest(
    [
      {
        supportedMethods: PLAY_BILLING_PROVIDER,
        data: { sku: productId },
      },
    ],
    {
      // Required by Payment Request; Play charges the Console price.
      total: { label: 'Riad Chat recharge', amount: { currency: 'USD', value: '0' } },
    }
  );
  const response = await request.show();
  const purchaseToken = String(
    (response.details as { purchaseToken?: unknown } | null)?.purchaseToken || ''
  );
  if (!purchaseToken) {
    await response.complete('fail').catch(() => undefined);
    return { ok: false, message: 'أُلغي الدفع أو لم يكتمل' };
  }

  const verified = await verifyPurchaseOnServer(productId, purchaseToken);
  await response.complete(verified.ok ? 'success' : 'fail').catch(() => undefined);
  if (verified.ok) {
    await service.consume(purchaseToken).catch(() => undefined);
  }
  return verified;
}

export async function buyWithPlayBilling(
  productId: string
): Promise<{ ok: boolean; message: string }> {
  try {
    // 1) TWA installed from Google Play: Digital Goods + Payment Request.
    const service = await getTwaBillingService();
    if (service) {
      await reconcilePlayPurchases();
      return await buyWithTwaBilling(service, productId);
    }

    // 2) Native Android shell bridge, when present.
    const bridge = typeof window !== 'undefined' ? window.PlayBilling : undefined;
    if (bridge?.buy) {
      const result = await bridge.buy(productId);
      if (!result?.purchaseToken) return { ok: false, message: 'أُلغي الدفع أو لم يكتمل' };
      return verifyPurchaseOnServer(productId, result.purchaseToken);
    }

    return {
      ok: false,
      message:
        'الشحن المدفوع عبر Google Play يعمل داخل نسخة أندرويد المنشورة على المتجر. افتح التطبيق من Google Play لإتمام الشحن.',
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { ok: false, message: 'أُلغي الدفع' };
    }
    return { ok: false, message: 'تعذر إتمام الدفع عبر Google Play' };
  }
}
