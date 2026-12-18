/* Riad Chat Web Push handler (slice 19), imported by the generated
 * Workbox service worker via workbox.importScripts. Payloads come from
 * server/webPush.ts: { title, body, kind, url, tag } in Arabic.
 * A push with no/invalid payload still shows a generic Arabic notice —
 * browsers require userVisibleOnly pushes to display something. */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (err) {
    payload = {};
  }
  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title
      : 'رياض شات';
  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body
      : 'لديك إشعار جديد في رياض شات.';
  const url =
    typeof payload.url === 'string' && payload.url.startsWith('/') && !payload.url.startsWith('//')
      ? payload.url
      : '/';
  const options = {
    body,
    dir: 'rtl',
    lang: 'ar',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: typeof payload.tag === 'string' && payload.tag ? payload.tag : 'riadchat',
    data: { url },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
            if ('navigate' in client) client.navigate(target).catch(() => {});
            return client.focus();
          }
        }
        return self.clients.openWindow(target);
      })
  );
});
