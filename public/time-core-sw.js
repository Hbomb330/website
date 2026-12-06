const CACHE = 'hbomb-time-core-v1';
const PAGE = '/time-core';
const STATIC = ['/time-core.webmanifest','/icons/time-core-192.png','/icons/time-core-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(STATIC)));
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
const asset = url => url.origin === self.location.origin && url.pathname.startsWith('/assets/');
self.addEventListener('message', event => {
  if (event.data?.type !== 'PREPARE_OFFLINE' || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      const urls = [...new Set(event.data.urls || [])].map(u => new URL(u, self.location.origin)).filter(asset);
      if (!urls.some(u => /\.js$/.test(u.pathname))) throw Error('No application scripts found');
      await cache.addAll(urls.map(u => u.href));
      const response = await fetch(PAGE, {cache:'reload'});
      if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw Error('Page unavailable');
      await cache.put(PAGE, response);
      port.postMessage({ok:true});
    } catch { port.postMessage({ok:false}); }
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate' && url.pathname === PAGE) {
    event.respondWith(fetch(req).catch(async () => (await caches.open(CACHE)).match(PAGE).then(r => r || Response.error())));
  } else if (asset(url) || STATIC.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(req)) || fetch(req);
    })());
  }
});
