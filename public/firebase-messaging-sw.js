/* Nostaldern Admin Push Notification Service Worker (FCM Web Push) */
function sanitizeTargetUrl(raw) {
  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')) {
    return raw;
  }
  return '/?mode=admin';
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { notification: { title: 'Nostaldern Admin', body: event.data ? event.data.text() : '' } };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || 'Nostaldern Admin Studio';
  const body = notif.body || 'Có cập nhật mới từ hệ thống đặt lịch.';
  const targetUrl = sanitizeTargetUrl(data.url);

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: notif.icon || '/pwa-192x192.png',
      badge: notif.badge || '/pwa-192x192.png',
      tag: notif.tag || 'nostaldern-admin',
      renotify: true,
      data: { url: targetUrl },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sanitizeTargetUrl(event.notification.data && event.notification.data.url);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && !client.url.includes('mode=admin')) {
            client.navigate(targetUrl).catch(() => {});
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
