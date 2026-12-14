/* Gradeline's service worker. Its only job is notifications: it shows the ones the server
   sends and opens the right page when one is tapped. It caches nothing, so the page you
   see is always the current version. The message is decrypted by the browser itself;
   nothing readable passes through the push service on the way. */
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const safeUrl = (u) => (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? u : '/');

self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(String(msg.title || 'Gradeline').slice(0, 120), {
    body: String(msg.body || '').slice(0, 600),
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    tag: String(msg.topic || 'grades').slice(0, 32),
    renotify: true,
    data: { url: safeUrl(msg.url) },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = open.find((w) => new URL(w.url).origin === self.location.origin);
    if (tab) {
      // An open Gradeline tab: bring it forward and tell it where to go.
      tab.postMessage({ type: 'open', url });
      return tab.focus();
    }
    return self.clients.openWindow(url);
  })());
});
