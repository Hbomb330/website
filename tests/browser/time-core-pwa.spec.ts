import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';

const worker = readFileSync('public/time-core-sw.js', 'utf8');

async function prepare(page: Page, urls = ['/assets/build-1.js']) {
  return page.evaluate(async urls => {
    const registration = await navigator.serviceWorker.ready;
    return new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = event => {
        channel.port1.close();
        resolve(event.data);
      };
      registration.active!.postMessage({type: 'PREPARE_OFFLINE', urls}, [channel.port2]);
    });
  }, urls);
}

async function cacheNames(page: Page) {
  return page.evaluate(() => caches.keys());
}

test('production Time Core prepares and launches offline', async ({page, context}) => {
  await page.goto('/time-core');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.getByRole('button', {name: 'Prepare offline access'}).click();
  await expect(page.getByRole('status').filter({hasText: 'Offline files saved'})).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('status').filter({hasText: 'Offline files saved'})).toBeVisible();
  const format = page.getByLabel('Clock format');
  await format.selectOption('12');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('hbomb-time-core-v1') || '{}').format)).toBe('12');
});

test.describe('worker updates over HTTP', () => {
  let origin: string;
  let server: ReturnType<typeof createServer>;
  let release: number;
  let script: string;
  let broken: string;
  let pageStatus: number;
  let disconnected: boolean;
  let requestAsset: (() => void) | undefined;
  let resumeAsset: (() => void) | undefined;

  test.beforeEach(async () => {
    release = 1;
    broken = '';
    pageStatus = 200;
    disconnected = false;
    requestAsset = undefined;
    resumeAsset = undefined;
    // Match the legacy cache name and normal browser claim behavior.
    script = `
      self.addEventListener('install', event => event.waitUntil(caches.open('hbomb-time-core-v1')));
      self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
      self.addEventListener('fetch', event => {
        event.respondWith(fetch(event.request).catch(async () =>
          (await caches.open('hbomb-time-core-v1')).match(event.request)));
      });
    `;
    server = createServer(async (req, res) => {
      if (disconnected) {
        req.socket.destroy();
        return;
      }
      const path = req.url;
      res.setHeader('Cache-Control', 'no-store');
      if (path === broken) {
        // An asset request returning fallback HTML can look successful by status.
        res.writeHead(path?.endsWith('.png') ? 503 : 200, {'Content-Type': 'text/html'});
        res.end('Unavailable');
      } else if (path === '/time-core-sw.js') {
        res.writeHead(200, {'Content-Type': 'text/javascript'}).end(script);
      } else if (path === '/time-core') {
        res.writeHead(pageStatus, {'Content-Type': 'text/html'}).end(
          `<!doctype html><link rel="modulepreload" href="/assets/build-${release}.js">
          <title>Release ${release}</title><script type="module" src="/assets/build-${release}.js"></script>`,
        );
      } else if (path?.startsWith('/assets/build-')) {
        if (requestAsset) {
          const seen = requestAsset;
          requestAsset = undefined;
          await new Promise<void>(resolve => { resumeAsset = resolve; seen(); });
        }
        const version = path.match(/build-(\d+)\.js/)?.[1];
        res.writeHead(200, {'Content-Type': 'text/javascript'})
          .end(`document.body.textContent = "Ready ${version}";`);
      } else {
        res.end('shell');
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  test.afterEach(async () => {
    resumeAsset?.();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function register(page: Page, source?: string) {
    if (source !== undefined) script = source;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.register('/time-core-sw.js', {scope: '/time-core'});
      await registration.update();
    });
  }

  async function legacy(page: Page) {
    await page.goto(origin + '/time-core');
    await register(page);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.evaluate(async () => {
      const cache = await caches.open('hbomb-time-core-v1');
      await cache.addAll(['/time-core', '/assets/build-1.js']);
      await caches.open('unrelated-app-v1');
      await caches.open('hbomb-time-core-v1-backup');
      await caches.open('hbomb-time-core-v4');
    });
  }

  async function reopen(page: Page) {
    const context = page.context();
    disconnected = true;
    await page.close();
    const next = await context.newPage();
    await next.goto(origin + '/time-core');
    await expect(next.locator('body')).toHaveText('Ready 1');
    disconnected = false;
    return next;
  }

  test('failed install and waiting worker preserve legacy, then activation migrates it', async ({page}) => {
    await legacy(page);
    broken = '/icons/time-core-512.png';
    await register(page, worker);
    await expect.poll(() => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return {installing: Boolean(reg.installing), waiting: Boolean(reg.waiting)};
    })).toEqual({installing: false, waiting: false});
    page = await reopen(page);

    broken = '';
    await register(page);
    await expect.poll(() => page.evaluate(async () =>
      (await navigator.serviceWorker.ready).waiting?.state)).toBe('installed');
    await expect(page.locator('body')).toHaveText('Ready 1');
    expect(await cacheNames(page)).toContain('hbomb-time-core-v1');

    page = await reopen(page);
    await expect.poll(() => cacheNames(page)).not.toContain('hbomb-time-core-v1');
    expect(await cacheNames(page)).toEqual(expect.arrayContaining([
      'hbomb-time-core-v3', 'unrelated-app-v1', 'hbomb-time-core-v1-backup', 'hbomb-time-core-v4',
    ]));
  });

  test('interrupted migration and failed preparation retain offline launch, then retry succeeds', async ({page}) => {
    await legacy(page);
    const writePage = 'await current.put(PAGE, page);';
    expect(worker).toContain(writePage);
    await register(page, worker.replace(writePage, "throw Error('Interrupted migration');"));
    await expect.poll(() => page.evaluate(async () =>
      (await navigator.serviceWorker.ready).waiting?.state)).toBe('installed');
    page = await reopen(page);
    expect(await cacheNames(page)).toContain('hbomb-time-core-v1');

    release = 2;
    broken = '/assets/build-2.js';
    expect(await prepare(page)).toEqual({ok: false});
    page = await reopen(page);

    broken = '/assets/build-1.js';
    // Force preparation to work even if the old tab reports a removed script.
    await page.evaluate(async () => {
      for (const name of ['hbomb-time-core-v1', 'hbomb-time-core-v3']) {
        await (await caches.open(name)).delete('/assets/build-1.js');
      }
    });
    expect(await prepare(page)).toEqual({ok: true});
    expect(await cacheNames(page)).not.toContain('hbomb-time-core-v1');
    disconnected = true;
    await page.reload();
    await expect(page.locator('body')).toHaveText('Ready 2');
  });

  test('a legacy HTML response under a script URL is repaired by preparation', async ({page}) => {
    await legacy(page);
    await page.evaluate(async () => {
      const cache = await caches.open('hbomb-time-core-v1');
      await cache.put('/assets/build-1.js', new Response('<html>Fallback</html>', {
        headers: {'Content-Type': 'text/html'},
      }));
    });
    await register(page, worker);
    await expect.poll(() => page.evaluate(async () =>
      (await navigator.serviceWorker.ready).waiting?.state)).toBe('installed');
    const context = page.context();
    await page.close();
    page = await context.newPage();
    await page.goto(origin + '/time-core');
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await expect(page.locator('body')).toHaveText('Ready 1');
    expect(await cacheNames(page)).toContain('hbomb-time-core-v1');
    expect(await prepare(page)).toEqual({ok: true});
    expect(await cacheNames(page)).not.toContain('hbomb-time-core-v1');
    disconnected = true;
    await page.reload();
    await expect(page.locator('body')).toHaveText('Ready 1');
  });

  test('a pending asset fetch leaves the prior page readable until all dependencies are saved', async ({page}) => {
    await page.goto(origin + '/time-core');
    await register(page, worker);
    expect(await prepare(page)).toEqual({ok: true});
    release = 2;

    const assetStarted = new Promise<void>(resolve => { requestAsset = resolve; });
    const update = prepare(page);
    await assetStarted;
    const saved = await page.evaluate(async () => {
      const cache = await caches.open('hbomb-time-core-v3');
      return (await cache.match('/time-core'))?.text();
    });
    expect(saved).toContain('<title>Release 1</title>');
    resumeAsset?.();
    expect(await update).toEqual({ok: true});
    disconnected = true;
    await page.reload();
    await expect(page.locator('body')).toHaveText('Ready 2');
  });

  test('a timed-out download leaves offline access usable and releases the retry queue', async ({page}) => {
    await page.goto(origin + '/time-core');
    expect(worker).toContain('18000');
    await register(page, worker.replace('18000', '2000'));
    expect(await prepare(page)).toEqual({ok: true});
    release = 2;
    const assetStarted = new Promise<void>(resolve => { requestAsset = resolve; });
    const update = prepare(page);
    await assetStarted;
    expect(await update).toEqual({ok: false});
    resumeAsset?.();
    page = await reopen(page);

    expect(await prepare(page)).toEqual({ok: true});
    disconnected = true;
    await page.reload();
    await expect(page.locator('body')).toHaveText('Ready 2');
  });
  test('migration repairs a corrupt destination before deleting the last usable cache', async ({page}) => {
    await legacy(page);
    await page.evaluate(async () => {
      const cache = await caches.open('hbomb-time-core-v3');
      await cache.put('/time-core', await fetch('/time-core'));
      await cache.put('/assets/build-1.js', new Response('<html>bad</html>', {
        headers: {'Content-Type': 'text/html'},
      }));
    });
    await register(page, worker);
    await expect.poll(() => page.evaluate(async () =>
      (await navigator.serviceWorker.ready).waiting?.state)).toBe('installed');
    page = await reopen(page);
    await expect.poll(() => cacheNames(page)).not.toContain('hbomb-time-core-v1');
  });

  test('a server error falls back to a complete offline page but 404 stays visible', async ({page}) => {
    await page.goto(origin + '/time-core');
    await register(page, worker);
    expect(await prepare(page)).toEqual({ok: true});
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    pageStatus = 503;
    expect((await page.reload())?.status()).toBe(200);
    await expect(page.locator('body')).toHaveText('Ready 1');
    pageStatus = 404;
    expect((await page.reload())?.status()).toBe(404);
  });

});
