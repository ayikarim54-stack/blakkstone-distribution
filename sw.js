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
