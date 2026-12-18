// The production build injects the matching Expo scripts, styles and fonts.
const CACHE_NAME = 'shopp-app-__BUILD_ID__';
const APP_SHELL = ['/index.html', '/manifest.webmanifest', .../*PRECACHE*/[]];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(
    APP_SHELL.map(url => new Request(url, {cache:'reload'}))
  )).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('shopp-app-') && key !== CACHE_NAME) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      request.headers.has('authorization') || url.pathname.startsWith('/api/') ||
      url.pathname === '/version.json' || (url.search && request.mode !== 'navigate')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request, {cache:'no-store'}).catch(async () =>
      (await caches.open(CACHE_NAME)).match('/index.html')));
  } else if (APP_SHELL.includes(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE_NAME)).match(request)) || fetch(request))());
  }
});
