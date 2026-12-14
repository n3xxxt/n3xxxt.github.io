const VERSION = 'dev';
const CACHE = `vizitka-${VERSION}`;
const SHELL = [
  './',
  'tokens.css',
  'os.css',
  'apps.css',
  'js/os.js',
  'js/motion.js',
  'js/apps.js',
  'fonts/Inter-Regular.woff2',
  'fonts/Inter-Medium.woff2',
  'fonts/Inter-SemiBold.woff2',
  'fonts/Inter-Bold.woff2',
  'manifest.json',
  'favicon.svg',
  'photo.jpg',
  'photo_card.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (VERSION !== 'dev') {
      const cache = await caches.open(CACHE);
      await cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('vizitka-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || VERSION === 'dev') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    let cached = await cache.match(request, { ignoreSearch: true });
    if (!cached && request.mode === 'navigate') cached = await cache.match('./');
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
    }
    return response;
  })());
});
