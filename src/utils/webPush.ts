// Client Web Push (slice 19): honest permission/subscription flow against
// the server endpoints from slices 16-18 (GET /api/push/config,
// POST/DELETE /api/push/subscriptions). Nothing here promises delivery:
// if the server has no VAPID config the UI says so and never subscribes.
import { resolveApiUrl } from './apiBase';

export type PushUiState =
  | 'unsupported'
  | 'no-service-worker'
  | 'server-disabled'
  | 'denied'
  | 'subscribed'
  | 'unsubscribed';

export const PUSH_MESSAGES: Record<PushUiState, string> = {
  unsupported: 'متصفح هذا الجهاز لا يدعم إشعارات الدفع.',
  'no-service-worker': 'خدمة الإشعارات غير جاهزة بعد في هذا المتصفح — جرّب بعد تحديث التطبيق.',
  'server-disabled': 'إشعارات الدفع غير مفعّلة على الخادم حالياً، فلن تصلك إشعارات خارج التطبيق.',
  denied: 'إذن الإشعارات مرفوض في المتصفح — فعّله من إعدادات الموقع في متصفحك ثم عد هنا.',
  subscribed: 'إشعارات الدفع مفعّلة على هذا الجهاز.',
  unsubscribed: 'فعّل إشعارات الدفع ليصلك تنبيه طلبات العائلة حتى والتطبيق مغلق.',
};

export interface PushSubscriptionLike {
  endpoint: string;
  unsubscribe: () => Promise<boolean>;
  toJSON: () => unknown;
}

export interface PushRegistrationLike {
  pushManager: {
    getSubscription: () => Promise<PushSubscriptionLike | null>;
    subscribe: (options: {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    }) => Promise<PushSubscriptionLike>;
  };
}

export interface PushEnv {
  supported: boolean;
  permission: () => NotificationPermission;
  requestPermission: () => Promise<NotificationPermission>;
  getRegistration: () => Promise<PushRegistrationLike | undefined>;
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>;
}

export function browserPushEnv(): PushEnv {
  const supported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;
  return {
    supported,
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    getRegistration: async () =>
      (await navigator.serviceWorker.getRegistration()) as PushRegistrationLike | undefined,
    fetchFn: (url, init) => fetch(resolveApiUrl(url), { credentials: 'include', ...init }),
  };
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export interface PushConfig {
  enabled: boolean;
  publicKey: string | null;
}

export async function fetchPushConfig(env: PushEnv): Promise<PushConfig> {
  const res = await env.fetchFn('/api/push/config');
  if (!res.ok) throw new Error('تعذر التحقق من إعدادات إشعارات الدفع على الخادم.');
  const data = (await res.json()) as Partial<PushConfig>;
  return {
    enabled: data.enabled === true && typeof data.publicKey === 'string' && data.publicKey.length > 0,
    publicKey: typeof data.publicKey === 'string' ? data.publicKey : null,
  };
}

export async function getPushUiState(env: PushEnv): Promise<PushUiState> {
  if (!env.supported) return 'unsupported';
  const config = await fetchPushConfig(env);
  if (!config.enabled) return 'server-disabled';
  if (env.permission() === 'denied') return 'denied';
  const registration = await env.getRegistration();
  if (!registration) return 'no-service-worker';
  const existing = await registration.pushManager.getSubscription();
  return existing ? 'subscribed' : 'unsubscribed';
}

export async function enablePush(env: PushEnv): Promise<PushUiState> {
  if (!env.supported) return 'unsupported';
  const config = await fetchPushConfig(env);
  if (!config.enabled || !config.publicKey) return 'server-disabled';
  const permission = env.permission() === 'granted' ? 'granted' : await env.requestPermission();
  if (permission !== 'granted') return 'denied';
  const registration = await env.getRegistration();
  if (!registration) return 'no-service-worker';
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.publicKey),
    }));
  const res = await env.fetchFn('/api/push/subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  if (!res.ok) {
    // Roll back a fresh local subscription so the device never believes
    // it is subscribed while the server has no record of it.
    if (!existing) await subscription.unsubscribe().catch(() => false);
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || 'تعذر حفظ اشتراك الإشعارات على الخادم.');
  }
  return 'subscribed';
}

export async function disablePush(env: PushEnv): Promise<PushUiState> {
  if (!env.supported) return 'unsupported';
  const registration = await env.getRegistration();
  const existing = registration ? await registration.pushManager.getSubscription() : null;
  if (existing) {
    const res = await env.fetchFn('/api/push/subscriptions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: existing.endpoint }),
    });
    // 404 = server already has no record; local unsubscribe still proceeds.
    if (!res.ok && res.status !== 404) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(data?.error || 'تعذر إلغاء اشتراك الإشعارات على الخادم.');
    }
    await existing.unsubscribe();
  }
  return 'unsubscribed';
}
