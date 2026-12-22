const VERSION = 3;
const CACHE = `hbomb-time-core-v${VERSION}`;
const PAGE = '/time-core';
const STATIC = ['/time-core.webmanifest', '/icons/time-core-192.png', '/icons/time-core-512.png'];
const origin = self.location.origin;
const asset = url => url.origin === origin && url.pathname.startsWith('/assets/');

function pageAssets(html) {
  // The built Time Core page preloads its module graph and links its CSS.
  return [...new Set([...html.matchAll(/<(?:link|script)\b[^>]*\s(?:href|src)="(\/assets\/[^"]+\.(?:js|css))"/gi)]
    .map(match => new URL(match[1], origin)).filter(asset).map(url => url.href))];
}

function validAsset(response, url) {
  if (!response?.ok || response.redirected) return false;
  const type = response.headers.get('content-type') || '';
  const path = new URL(url, origin).pathname;
  if (path.endsWith('.js')) return /^(?:text|application)\/(?:java|ecma)script\b/i.test(type);
  if (path.endsWith('.css')) return /^text\/css\b/i.test(type);
  return !/^text\/html\b/i.test(type);
}

async function olderCaches() {
  const names = await caches.keys();
  const version = name => Number(/^hbomb-time-core-v([1-9]\d*)$/.exec(name)?.[1]);
  return names.filter(name => version(name) < VERSION)
    .sort((a, b) => version(b) - version(a));
}

async function offlineMatch(request) {
  const url = new URL(typeof request === 'string' ? request : request.url, origin);
  const usable = response => asset(url) ? validAsset(response, url.href) : Boolean(response);
  const current = await caches.match(request, {cacheName: CACHE});
  if (usable(current)) return current;
  const names = await olderCaches();
  for (const name of names) {
    const response = await caches.match(request, {cacheName: name});
    if (usable(response)) return response;
  }
  // Migration may have moved the entry between the two lookups.
  const migrated = await caches.match(request, {cacheName: CACHE});
  return usable(migrated) ? migrated : undefined;
}

// Validate the whole offline document within one cache, not just its HTML.
async function completePage(cache) {
  const page = await cache.match(PAGE);
  if (!page?.ok || page.redirected ||
      !page.headers.get('content-type')?.includes('text/html')) return undefined;
  const urls = pageAssets(await page.clone().text());
  if (!urls.some(url => new URL(url).pathname.endsWith('.js'))) return undefined;
  const responses = await Promise.all(urls.map(url => cache.match(url)));
  if (!responses.every((response, i) => validAsset(response, urls[i]))) return undefined;
  return {page, urls, responses};
}

async function offlinePage() {
  const current = await caches.open(CACHE);
  let complete = await completePage(current);
  if (complete) return complete.page;
  for (const name of await olderCaches()) {
    complete = await completePage(await caches.open(name));
    if (complete) return complete.page;
  }
  // A migration could have completed while checking legacy caches.
  return (await completePage(current))?.page;
}

async function migrate() {
  const names = await olderCaches();
  if (!names.length) return;
  const current = await caches.open(CACHE);
  if (!(await completePage(current))) {
    for (const name of names) {
      const previous = await completePage(await caches.open(name));
      if (!previous) continue;
      const {page, urls, responses} = previous;
      for (const [index, url] of urls.entries()) {
        // Repair invalid existing entries as well as missing entries.
        if (!validAsset(await current.match(url), url)) await current.put(url, responses[index]);
      }
      await current.put(PAGE, page);
      break;
    }
  }
  // Only remove older versions after verifying the complete replacement.
  if (await completePage(current)) {
    for (const name of names) await caches.delete(name);
  }
}

self.addEventListener('install', event => {
  // A new worker stages its shell in its own cache and waits for existing clients.
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(STATIC.map(url => new Request(new URL(url, origin), {cache: 'reload'})))
  ));
});

self.addEventListener('activate', event => {
  // A failed copy leaves the old caches available for reads and a later retry.
  event.waitUntil(migrate().catch(() => {}).then(() => self.clients.claim()));
});

async function prepare(signal) {
  const page = await fetch(PAGE, {cache: 'reload', signal});
  if (!page.ok || page.url !== new URL(PAGE, origin).href ||
      !page.headers.get('content-type')?.includes('text/html')) throw Error('Page unavailable');

  // The production HTML preloads its hashed scripts and links its stylesheets.
  // Include those even when the requesting tab was opened on a different release.
  const urls = pageAssets(await page.clone().text());
  if (!urls.some(url => new URL(url).pathname.endsWith('.js'))) throw Error('Page has no application scripts');

  const cache = await caches.open(CACHE);
  for (const href of urls) {
    if (validAsset(await cache.match(href), href)) continue;
    const response = await fetch(href, {cache: 'reload', signal});
    if (!validAsset(response, href)) throw Error('Asset unavailable');
    // Vite content-hashed assets are immutable. A partial write cannot replace
    // a dependency of the page already saved in this cache.
    await cache.put(href, response);
  }
  if (signal.aborted) throw Error('Offline preparation timed out');
  await cache.put(PAGE, page);
  if (!(await completePage(cache))) throw Error('Offline page incomplete');
  await migrate().catch(() => {});
}

// Serialize preparations so an older in-flight page cannot overwrite a newer one.
let preparation = Promise.resolve();
self.addEventListener('message', event => {
  if (!event.ports[0]) return;
  const port = event.ports[0];
  if (event.data?.type === 'CHECK_OFFLINE') {
    event.waitUntil(offlinePage().then(
      page => port.postMessage({ok: Boolean(page)}),
      () => port.postMessage({ok: false}),
    ));
    return;
  }
  if (event.data?.type !== 'PREPARE_OFFLINE') return;
  const controller = new AbortController();
  // The page waits 20 seconds for a reply, including time spent in the queue.
  const timeout = setTimeout(() => controller.abort(), 18000);
  const attempt = preparation.then(() => prepare(controller.signal))
    .finally(() => clearTimeout(timeout));
  preparation = attempt.catch(() => {});
  event.waitUntil(attempt.then(
    () => port.postMessage({ok: true}),
    () => port.postMessage({ok: false}),
  ));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== origin) return;
  if (req.mode === 'navigate' && url.pathname === PAGE) {
    event.respondWith((async () => {
      let response;
      try {
        response = await fetch(req);
        // Preserve normal redirects/4xx; only use offline for transient server failures.
        if (response.status < 500) return response;
      } catch { /* Network unavailable. */ }
      const fallback = await offlinePage().catch(() => undefined);
      return fallback || response || Response.error();
    })());
  } else if (asset(url) || STATIC.includes(url.pathname)) {
    event.respondWith(offlineMatch(req).then(response => response || fetch(req)));
  }
});
