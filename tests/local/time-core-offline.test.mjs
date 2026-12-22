import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const worker = readFileSync(new URL('../../public/time-core-sw.js', import.meta.url), 'utf8');
const origin = 'https://time-core.test';
const current = 'hbomb-time-core-v3';
const old = 'hbomb-time-core-v2';
const page = '/time-core';
const url = '/assets/main.js';
function response(body, type = 'text/html', status = 200, path = page) {
  const res = new Response(body, {status, headers: {'content-type': type}});
  Object.defineProperty(res, 'url', {value: origin + path});
  return res;
}
const html = () => response('<html><script src="/assets/main.js"></script>Ready</html>');
const js = () => response('console.log("ready")', 'text/javascript', 200, url);
function fixture() {
  const map = new Map(), events = new Map();
  let failure = '', pageStatus = 200;
  const key = req => new URL(typeof req === 'string' ? req : req.url, origin).href;
  const caches = {
    keys: async () => [...map.keys()],
    delete: async name => map.delete(name),
    open: async name => {
      if (!map.has(name)) map.set(name, new Map());
      const store = map.get(name);
      return {
        match: async req => store.get(key(req))?.clone(),
        put: async (req, res) => {
          if (failure === 'write' && key(req).endsWith(page)) throw Error('interrupted write');
          store.set(key(req), res.clone());
        },
        delete: async req => store.delete(key(req)),
        addAll: async () => {},
      };
    },
    match: async (req, {cacheName}) => (await caches.open(cacheName)).match(req),
  };
  let network = async req => {
    if (failure === 'network') throw Error('offline');
    const path = new URL(typeof req === 'string' ? req : req.url, origin).pathname;
    if (path === page) return pageStatus === 200 ? html() : response('server error', 'text/html', pageStatus);
    if (failure === 'asset') return response('bad');
    return js();
  };
  const self = {location: {origin}, clients: {claim: async () => {}},
    addEventListener: (type, fn) => events.set(type, fn)};
  runInNewContext(worker, {self, caches, fetch: (...args) => network(...args),
    Response, Request, URL, AbortController, setTimeout, clearTimeout});
  async function activate() {let pending; events.get('activate')({waitUntil: p => pending = p}); await pending;}
  async function message(type) {let pending, result; events.get('message')({data:{type},
    ports:[{postMessage: r => result = r.ok}], waitUntil: p => pending = p}); await pending; return result;}
  async function navigate() {let pending; events.get('fetch')({request:{url: origin+page, mode:'navigate', method:'GET'}, respondWith: p => pending = p}); return pending;}
  async function seed(name, asset = js(), document = html()) {
    const cache = await caches.open(name); await cache.put(page, document);
    if (asset) await cache.put(url, asset);
    return cache;
  }
  return {caches, activate, message, navigate, seed, setFailure: value => failure = value, setStatus: value => pageStatus = value};
}
test('no prepared page does not report offline readiness', async () => {
  const f = fixture(); assert.equal(await f.message('CHECK_OFFLINE'), false);
});
test('valid cached page reports readiness and opens offline', async () => {
  const f = fixture(); await f.seed(current); f.setFailure('network');
  assert.equal(await f.message('CHECK_OFFLINE'), true); assert.match(await (await f.navigate()).text(), /Ready/);
});
test('wrong MIME and missing dependency do not establish readiness', async () => {
  for (const asset of [response('fallback html'), null]) {
    const f = fixture(); await f.seed(current, asset); f.setFailure('network');
    assert.equal(await f.message('CHECK_OFFLINE'), false); assert.equal((await f.navigate()).type, 'error');
  }
});
test('invalid target is repaired before cleanup; unrelated and future caches survive', async () => {
  const f = fixture(); await f.seed(old); await f.seed(current, response('fallback'));
  await f.caches.open('unrelated'); await f.caches.open('hbomb-time-core-v4');
  await f.activate(); assert.equal(await f.message('CHECK_OFFLINE'), true);
  assert.deepEqual((await f.caches.keys()).sort(), [current, 'hbomb-time-core-v4', 'unrelated'].sort());
  const repaired = await (await f.caches.open(current)).match(url);
  assert.equal(repaired.headers.get('content-type'), 'text/javascript');
});
test('interrupted migration retains the previous usable page, retry succeeds', async () => {
  const f = fixture(); await f.seed(old); f.setFailure('write'); await f.activate();
  assert.ok((await f.caches.keys()).includes(old));
  assert.equal(await f.message('CHECK_OFFLINE'), true);
  f.setFailure('network'); assert.match(await (await f.navigate()).text(), /Ready/);
  f.setFailure(''); await f.activate(); assert.ok(!(await f.caches.keys()).includes(old));
});
test('server 503 falls back; normal 404 is preserved', async () => {
  const f = fixture(); await f.seed(current); f.setStatus(503);
  assert.equal((await f.navigate()).status, 200);
  f.setStatus(404); assert.equal((await f.navigate()).status, 404);
});
test('server 503 with no complete copy preserves error response', async () => {
  const f = fixture(); await f.seed(current, null); f.setStatus(503);
  assert.equal((await f.navigate()).status, 503);
});
test('failed preparation retains older complete copy; successful retry migrates', async () => {
  const f = fixture(); await f.seed(old); f.setFailure('asset');
  assert.equal(await f.message('PREPARE_OFFLINE'), false);
  assert.equal(await f.message('CHECK_OFFLINE'), true);
  assert.ok((await f.caches.keys()).includes(old));
  f.setFailure(''); assert.equal(await f.message('PREPARE_OFFLINE'), true);
  assert.ok(!(await f.caches.keys()).includes(old));
});
