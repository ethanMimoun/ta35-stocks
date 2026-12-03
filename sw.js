// Bump this version whenever cached files change so clients pick up the new copy
const CACHE_NAME = 'israelibourse-v3';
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

// Fetch - stale-while-revalidate for our own files:
// answer from the cache right away (fast start), refresh the cache in the
// background so the next open gets the latest version. First visit, or a
// file that isn't cached yet, goes to the network.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  // Only our own site; Firebase, CDNs and data APIs go straight to the network
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Logging out reloads with ?logout=…; always serve that from the network
  if (url.searchParams.has('logout')) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async cache => {
      // The app's start page may be requested as "/", "/index.html" or with a
      // #hash/?query; store it under one key. Other pages (exit.html) keep theirs.
      const isAppPage = event.request.mode === 'navigate' &&
        (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'));
      const key = isAppPage ? './index.html' : event.request;
      const cached = await cache.match(key);
      const network = fetch(event.request)
        .then(response => {
          if (response && response.status === 200 && response.type === 'basic') {
            cache.put(key, response.clone());
          }
          return response;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const fresh = await network;
      return fresh || Response.error();
    })
  );
});
