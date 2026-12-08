// Service worker du site Deadlock Stats (généré par build-web.js).
// Rend le site installable et l'ouvre même sans réseau. Les fichiers du site sont servis
// « réseau d'abord » : une nouvelle version est prise dès qu'elle est en ligne. Les appels à
// deadlock-api.com ne passent pas par ici (dl-web.js a déjà son propre cache).
'use strict';
const CACHE = 'deadstats-38e1e79b03e9';
const SHELL = ["./","index.html","app.js","i18n.js","styles.css","web.css","dl-web.js","pwa.js","stats.js","icon-64.png","icon-192.png","manifest.webmanifest","lang/cs.js","lang/de.js","lang/en.js","lang/es.js","lang/fr.js","lang/it.js","lang/pl.js","lang/pt.js","lang/ru.js","lang/tr.js","lang/uk.js"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('deadstats-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  }).catch(async () => (await caches.match(req, { ignoreSearch: true }))
    || (req.mode === 'navigate' && (await caches.match('index.html')))
    || Response.error()));
});
