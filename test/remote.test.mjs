import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { prefix } from '../app/access.mjs';
import { createRemoteCache } from '../app/remote-cache.mjs';
import { createRemoteReader, curlGet, resolveRemote, remoteUrl } from '../app/remote.mjs';
import { createPlayerServer } from '../app/server.mjs';

test('remote preview caches isolate sessions and release their storage budget', async t => {
  const newCache = createRemoteCache({ maximum: 4 });
  const first = newCache();
  const second = newCache();
  t.after(async () => Promise.all([first.close(), second.close()]));
  const data = Buffer.from('abcd');
  await first.remember(0, data, 'first');
  await second.remember(0, data);
  assert.deepEqual(first.metadata(0), { size: 4, hash: 'first' });
  assert.equal(second.metadata(0), undefined);
  assert.deepEqual(await first.read(0), data);
  assert.equal(await second.read(0), undefined);
  await first.close();
  assert.equal(first.metadata(0), undefined);
  assert.equal(await first.read(0), undefined);
  await second.remember(0, data);
  assert.deepEqual(await second.read(0), data);
});

test('parallel requests share one download even without spool capacity', async t => {
  let downloads = 0;
  const gate = Promise.withResolvers();
  const server = createPlayerServer({ cache: { maximum: 0 }, remote: async url => {
    if (url.endsWith('.json')) return { url, data: Buffer.from(JSON.stringify({
      Version: 3, FileReferences: { Moc: 'demo.moc3', Textures: ['texture.png'] }
    })) };
    downloads++;
    await gate.promise;
    return { url, data: Buffer.from(`asset-${downloads}`) };
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { gate.resolve(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}${prefix}/api/`;
  const headers = { 'x-trim-userid': '1000', 'content-type': 'application/json' };
  const preview = await (await fetch(base + 'preview-url', { method: 'POST', headers,
    body: JSON.stringify({ url: 'https://models.example/demo.model3.json' }) })).json();
  const url = `${base}preview/${preview.id}/asset/1`;
  let arrivals = 0;
  server.on('request', () => { if (++arrivals === 2) setImmediate(gate.resolve); });
  const pair = await Promise.all([fetch(url, { headers }), fetch(url, { headers })]);
  assert.deepEqual(await Promise.all(pair.map(response => response.text())), ['asset-1', 'asset-1']);
  assert.equal(downloads, 1);
  const fresh = await fetch(url, { headers: { ...headers, 'if-none-match': pair[0].headers.get('etag') } });
  assert.equal(await fresh.text(), 'asset-2');
});

test('URL parsing handles redirects, relative assets and encoded paths', () => {
  const base = 'https://models.example/folder/model.model3.json?cache=1';
  assert.equal(resolveRemote(base, '../图 集.png?rev=2', /\.png$/i).file,
    'https://models.example/%E5%9B%BE%20%E9%9B%86.png?rev=2');
  assert.equal(resolveRemote(base, '/x.txt?file=.png', /\.png$/i), null);
  assert.throws(() => remoteUrl('https://example.com@other.example/model.json'), { code: 'invalid-url' });
  assert.throws(() => remoteUrl('file:///model.json'), { code: 'invalid-url' });
});

test('curl reads the final response after informational headers', async t => {
  const address = '127.0.0.1';
  const server = http.createServer((req, res) => {
    // Bun and Node can both serve the final response. Use a raw socket write
    // so the test also covers Bun versions without ServerResponse.writeEarlyHints.
    req.socket.write('HTTP/1.1 103 Early Hints\r\nLink: </model.png>; rel=preload\r\n\r\n');
    res.end('model');
  }).listen(0, address);
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const result = await curlGet(new URL(`http://${address}:${server.address().port}/model.json`),
    address, 64, AbortSignal.timeout(4000));
  assert.equal(result.status, 200);
  assert.equal(result.data.toString(), 'model');
  const status = await curlGet(new URL(`http://${address}:${server.address().port}/model.json`),
    address, 64, AbortSignal.timeout(4000), true);
  assert.equal(status.status, 200);
  assert.equal(status.data, undefined);
});

test('canceling a preview also cancels waiting for a DNS answer', async () => {
  const controller = new AbortController();
  const reader = createRemoteReader({
    resolve: () => new Promise(() => {}),
    request: () => assert.fail('No connection should start before resolution')
  });
  const request = reader('https://models.example/demo.json', 64, { clientSignal: controller.signal });
  controller.abort();
  const timeout = new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('DNS wait did not cancel')), 500);
    timer.unref();
  });
  await assert.rejects(Promise.race([request, timeout]), { code: 'remote-fetch' });
});

test('resolve and pin each allowed hop, with LAN access limited to the chosen origin', async () => {
  const calls = [];
  const load = createRemoteReader({
    resolve: async host => (host === 'public.test' ? ['1.1.1.1'] :
      host === 'mixed.test' ? ['1.1.1.1', '192.168.50.2'] : ['192.168.50.2']).map(address => ({ address })),
    request: async (url, address) => {
      calls.push([url.href, address]);
      if (url.pathname === '/redirect') return { status: 302, location: 'http://lan.test/redirect-local' };
      if (url.pathname === '/redirect-local') return { status: 302, location: '/model.json' };
      if (url.pathname === '/other-port') return { status: 302, location: 'http://lan.test:8000/model.json' };
      return { status: 200, data: Buffer.from('{}') };
    }
  });
  await assert.rejects(load('http://mixed.test/model.json', 30), { code: 'remote-private' });
  await assert.rejects(load('http://lan.test/model.json', 30), { code: 'remote-private' });
  await assert.rejects(load('http://127.0.0.1/model.json', 30, { privateOrigin: 'http://127.0.0.1' }),
    { code: 'remote-private' });
  await assert.rejects(load('http://169.254.169.254/model.json', 30, { privateOrigin: 'http://169.254.169.254' }),
    { code: 'remote-private' });
  assert.deepEqual(calls, []);
  await assert.rejects(load('https://public.test/redirect', 30), { code: 'remote-private' });
  assert.deepEqual(calls, [['https://public.test/redirect', '1.1.1.1']]);
  const result = await load('http://lan.test/redirect-local', 30, { privateOrigin: 'http://lan.test' });
  assert.equal(result.url, 'http://lan.test/model.json');
  assert.deepEqual(calls.at(-1), ['http://lan.test/model.json', '192.168.50.2']);
  await assert.rejects(load('http://lan.test/other-port', 30, { privateOrigin: 'http://lan.test' }),
    { code: 'remote-private' });
});

test('URL previews reuse the authenticated resource session and restrict the LAN switch to admins', async t => {
  const requests = [];
  const geometry = Buffer.from('remote moc geometry '.repeat(4096));
  const remote = async (url, limit, { privateOrigin }) => {
    requests.push({ url, limit, privateOrigin });
    if (url.endsWith('/old')) return {
      url: 'http://lan.test/model/demo.model3.json', data: Buffer.from(JSON.stringify({
        Version: 3, FileReferences: { Moc: 'demo.moc3', Textures: ['texture.png?rev=2'] }
      }))
    };
    return { url, data: url.endsWith('.moc3') ? geometry : Buffer.from('asset') };
  };
  const server = createPlayerServer({ remote });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}${prefix}/api/`;
  function get(route, admin, uid = 1000, body, encoding = 'identity', extra) {
    return fetch(base + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-trim-userid': String(uid), 'x-trim-isadmin': String(admin), 'accept-encoding': encoding,
        ...extra, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
  }
  for (const admin of [false, true]) assert.deepEqual(await (await get('options', admin)).json(), { allowPrivate: admin });
  const body = { url: 'http://lan.test/old', allowPrivate: true };
  assert.equal((await get('preview-url', false, 1000, body)).status, 403);
  assert.deepEqual(requests, []);
  const preview = await (await get('preview-url', true, 1000, body)).json();
  assert.equal(preview.model.name, 'demo');
  const asset = `preview/${preview.id}/asset/1`;
  assert.equal((await get(asset, true, 2000)).status, 404);
  assert.equal((await get(asset, false)).status, 403);
  assert.equal(await (await get(asset, true)).text(), 'asset');
  const model = await get(`preview/${preview.id}/asset/0`, true, 1000, undefined, 'gzip');
  assert.equal(model.headers.get('content-encoding'), 'gzip');
  assert.equal(model.headers.get('vary'), 'Accept-Encoding');
  assert.deepEqual(Buffer.from(await model.arrayBuffer()), geometry);
  const stable = `asset/${preview.assets.find(asset => asset.type === 'moc').cacheKey}`;
  const conditional = { 'x-live2d-preview': preview.id, 'if-none-match': model.headers.get('etag') };
  const cached = await get(stable, true, 1000, undefined, 'gzip', conditional);
  assert.equal(cached.status, 304);
  assert.equal(cached.headers.get('vary'), 'Accept-Encoding');
  assert.equal((await get(stable, false, 1000, undefined, 'gzip', conditional)).status, 403);
  assert.deepEqual(requests.map(({ url, privateOrigin }) => [url, privateOrigin]), [
    ['http://lan.test/old', 'http://lan.test'],
    ['http://lan.test/model/texture.png?rev=2', 'http://lan.test'],
    ['http://lan.test/model/demo.moc3', 'http://lan.test']
  ]);
});
