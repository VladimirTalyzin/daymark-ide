/* Daymark IDE service worker — cache the public shell, never private API data. */
const SCOPE = new URL(self.registration.scope).pathname;
const PREFIX = `daymark-shell:${SCOPE}:`;
const BUILD = /* DAYMARK_BUILD */ 'unbuilt';
const VERSION = `${PREFIX}${BUILD}`;
const INDEX = `${SCOPE}index.html`;
const SHELL_FILES = /* DAYMARK_PRECACHE */ ['index.html'];

self.addEventListener('install', (event) => {
  const shell = SHELL_FILES.map((file) => new Request(new URL(file, self.registration.scope), {
    // Hashed assets may already be in the browser's HTTP cache from the initial page load.
    cache: file.startsWith('assets/') ? 'default' : 'reload',
  }));
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(shell)));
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
    // Keep the installed HTML and its chunks together until the next worker activates.
    event.respondWith(
      caches.open(VERSION).then(async (cache) => await cache.match(INDEX) || fetch(request)),
    );
    return;
  }

  if (url.pathname.startsWith(`${SCOPE}assets/`) || url.pathname.startsWith(`${SCOPE}icons/`)) {
    event.respondWith(
      // Static bytes are identical for this origin. Module requests can have a different
      // Origin header from precache requests even when the host sends Vary: Origin.
      caches.open(VERSION).then(async (cache) => await cache.match(request, { ignoreVary: true }) || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(cache.put(request, copy).catch(() => {}));
        }
        return response;
      }))
    );
  }
});
