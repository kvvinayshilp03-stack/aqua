self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Fires even when the browser tab / website is completely closed on Android & iOS PWA
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Aqua Alert — Watering Alarm',
    body: 'Scheduled irrigation time has arrived for your crop.',
    cropId: '',
    alertKind: 'due',
    tag: 'aqua-alert-alarm',
    url: '/',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const isDueOrTest = payload.alertKind === 'due' || payload.alertKind === 'test';
  const options = {
    body: payload.body,
    tag: payload.tag || `aqua-alert-${Date.now()}`,
    icon: '/icon.svg',
    badge: '/icon.svg',
    renotify: true,
    requireInteraction: isDueOrTest,
    vibrate: isDueOrTest ? [600, 200, 600, 200, 800, 200, 600] : [300, 150, 300],
    data: {
      cropId: payload.cropId || '',
      url: payload.url || '/',
      alertKind: payload.alertKind,
    },
    actions: payload.cropId
      ? [
          { action: 'mark-watered', title: 'Mark Watered' },
          { action: 'snooze-15', title: 'Snooze 15m' },
        ]
      : [{ action: 'open', title: 'Open Aqua Alert' }],
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action || 'open';
  const data = notification.data || {};
  notification.close();

  const cropId = data.cropId || '';
  const targetUrl =
    cropId && (action === 'mark-watered' || action === 'snooze-15')
      ? `/?alarmAction=${encodeURIComponent(action)}&cropId=${encodeURIComponent(cropId)}`
      : data.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({
            type: 'AQUA_NOTIFICATION_ACTION',
            action,
            cropId,
          });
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
