/* Daymark IDE service worker — cache the public shell, never private API data. */
const SCOPE = new URL(self.registration.scope).pathname;
const PREFIX = `daymark-shell:${SCOPE}:`;
const VERSION = `${PREFIX}1`;
const INDEX = `${SCOPE}index.html`;
const SHELL = [SCOPE, INDEX, `${SCOPE}manifest.webmanifest`, `${SCOPE}icons/icon-192.png`, `${SCOPE}icons/icon-512.png`];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION
        && (key.startsWith(PREFIX) || (SCOPE === '/' && key === 'daymark-shell-v3'))).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;

  if (request.mode === 'navigate' && (url.pathname === SCOPE || url.pathname === INDEX)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(VERSION).then((cache) => cache.put(INDEX, copy)).catch(() => {}));
          }
          return response;
        })
        .catch(() => caches.open(VERSION).then(async (cache) => await cache.match(INDEX) || cache.match(SCOPE)))
    );
    return;
  }

  if (url.pathname.startsWith(`${SCOPE}assets/`) || url.pathname.startsWith(`${SCOPE}icons/`)) {
    event.respondWith(
      caches.open(VERSION).then(async (cache) => await cache.match(request) || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(cache.put(request, copy).catch(() => {}));
        }
        return response;
      }))
    );
  }
});
