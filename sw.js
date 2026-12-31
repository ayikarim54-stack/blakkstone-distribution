// Blakkstone service worker (b127). It does one small job: when someone opens the app with no internet, show a friendly
// "You are offline" page instead of the browser's error. It never stores the app itself, and it never touches API calls,
// uploads or images, so a new release of the site always shows up straight away.
const CACHE = 'blk-offline-v1';
const OFFLINE = ['/offline.html', '/favicon-192x192.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(OFFLINE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.mode !== 'navigate') return;               // only page opens; everything else goes straight to the network
  e.respondWith(fetch(r).catch(() => caches.match('/offline.html').then((x) => x || Response.error())));
});

// Phone alerts: show what the server sent, and open the releases list when it is tapped.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch (x) {}
  e.waitUntil(self.registration.showNotification(d.title || 'Blakkstone', {
    body: d.body || 'There is news about your release.', tag: d.tag, data: { url: d.url }, icon: '/favicon-192x192.png', badge: '/favicon-96x96.png',
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    // an open tab is only brought forward: reloading it could lose a half-filled release
    const open = list.find((c) => 'focus' in c);
    const url = e.notification.data && e.notification.data.url;
    return open ? open.focus() : self.clients.openWindow(['/?alert=royalties', '/?alert=admin', '/?alert=support'].includes(url) ? url : '/?alert=releases');
  }));
});
