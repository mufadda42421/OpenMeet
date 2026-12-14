/* OpenMeet service worker — precaches the app shell so the home page and lobby
   open offline. Meetings themselves still need the network (signaling + media). */

const VERSION = 'openmeet-v3';

const SHELL = [
  './',
  'index.html',
  'meeting.html',
  'manifest.webmanifest',
  'css/base.css',
  'css/home.css',
  'css/room.css',
  'js/core.js',
  'js/config.js',
  'js/store.js',
  'js/ui.js',
  'js/avatar.js',
  'js/media.js',
  'js/mesh.js',
  'js/tiles.js',
  'js/home.js',
  'js/room.js',
  'js/theme.js',
  'js/pwa.js',
  'vendor/peerjs.min.js',
  'icons/sprite.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      // One missing file must not break the whole install.
      await Promise.all(
        SHELL.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch((error) => {
            console.warn('[OpenMeet SW] could not precache', url, error);
          }),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('.md')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const cache = await caches.open(VERSION);
          cache.put(request, fresh.clone()).catch(() => {});
          return fresh;
        } catch {
          const cached = (await caches.match(request)) || (await caches.match('index.html'));
          return (
            cached ||
            new Response('OpenMeet is offline and this page is not cached yet.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        }
      })(),
    );
    return;
  }

  // Static assets: stale-while-revalidate. The cached copy renders instantly and
  // offline, while a fresh copy replaces it for the next visit. Cache-first with
  // no revalidation would pin old JS/CSS until VERSION changes.
  const network = fetch(request).then((fresh) => {
    if (fresh.ok && fresh.type === 'basic') {
      caches
        .open(VERSION)
        .then((cache) => cache.put(request, fresh.clone()))
        .catch(() => {});
    }
    return fresh;
  });
  event.waitUntil(network.catch(() => {}));

  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      try {
        return await network;
      } catch {
        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })(),
  );
});
