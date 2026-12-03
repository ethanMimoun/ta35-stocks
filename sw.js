// Bump this version whenever cached files change so clients pick up the new copy
const CACHE_NAME = 'israelibourse-v4';
const urlsToCache = [
  './',
  './index.html',
  './manifest.json'
];

// Install - cache core files
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(urlsToCache).catch(err => {
        console.warn('Cache install warning:', err);
      });
    })
  );
  self.skipWaiting();
});

// Activate - clear old caches
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Fetch strategy for our own files:
// - The app page: network first, so a new version shows on the next open.
//   If the network is down or slower than 3 seconds, serve the saved copy.
// - Other files (manifest, icons): saved copy first, refreshed in the background.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  // Only our own site; Firebase, CDNs and data APIs go straight to the network
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Logging out reloads with ?logout=…; always serve that from the network
  if (url.searchParams.has('logout')) return;

  // The start page may be requested as "/", "/index.html" or with a #hash/?query;
  // store it under one key. Other pages (exit.html) keep their own.
  const isAppPage = event.request.mode === 'navigate' &&
    (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'));

  if (isAppPage) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const network = fetch(event.request, { cache: 'no-cache' })
        .then(res => {
          if (res && res.status === 200 && res.type === 'basic') cache.put('./index.html', res.clone());
          return res;
        })
        .catch(() => null);
      const timeout = new Promise(resolve => setTimeout(() => resolve(null), 3000));
      const fresh = await Promise.race([network, timeout]);
      if (fresh) return fresh;
      const cached = await cache.match('./index.html');
      if (cached) { event.waitUntil(network); return cached; }
      return (await network) || Response.error();
    })());
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async cache => {
      const cached = await cache.match(event.request);
      const network = fetch(event.request)
        .then(res => {
          if (res && res.status === 200 && res.type === 'basic') cache.put(event.request, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) { event.waitUntil(network); return cached; }
      return (await network) || Response.error();
    })
  );
});
