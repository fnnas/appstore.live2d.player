import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createPlayerServer } from '../app/server.mjs';
import { PlayerError, prefix } from '../app/access.mjs';

const folder = '/vol1/中文 模型';
const file = `${folder}/demo.model3.json`;
const moc = `${folder}/demo.moc3`;
const texture = `${folder}/textures/图集.png`;
const manifest = value => Buffer.from(JSON.stringify({
  Version: 3, FileReferences: { Moc: 'demo.moc3', Textures: ['textures/图集.png'], ...value }
}));

test('preview requires per-user directory authorization and ACL for each request', async t => {
  const geometry = Buffer.from('moc geometry '.repeat(1024));
  const png = Buffer.from('png fixture '.repeat(256));
  const data = new Map([
    [file, manifest({ Expressions: [{ Name: 'missing', File: 'missing.exp3.json' }] })],
    [moc, geometry],
    [texture, png]
  ]);
  let grants = [`${folder}/`];
  const otherFolder = '/vol1/其他用户';
  let otherGrants = [otherFolder];
  const probes = [];
  let denied;
  let appDenied;
  let now = 10;
  let fileVersion = 'original';
  let streamStarts = 0;
  const api = async (method, { uid, path }) => method === 'getUserAccessibleFolders' ?
    { paths: uid === 1000 ? grants : otherGrants } :
    path.map(file => ({ path: file, readable: file !== denied && !(uid === 2000 && file === texture) }));
  const read = file => {
    if (file === appDenied) throw new PlayerError('app-denied', 403);
    if (!data.has(file)) throw new PlayerError('missing-file', 404);
    return data.get(file);
  };
  const files = {
    read,
    list: async () => [
      { name: 'demo.model3.json', directory: false }, { name: 'hidden.model3.json', directory: false },
      { name: '子目录', directory: true }
    ],
    probe: file => {
      probes.push(file);
      return read(file).length;
    },
    stream: async file => {
      const { Readable } = await import('node:stream');
      const bytes = read(file);
      const handle = {
        close: async () => {},
        createReadStream: () => { streamStarts++; return Readable.from([bytes]); }
      };
      return { handle, size: bytes.length, version: `${file}:${fileVersion}` };
    }
  };
  const server = createPlayerServer({ api, files, now: () => now });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}${prefix}/api/`;
  function request(route, file, uid = 1000, encoding, extra) {
    const headers = { ...extra };
    if (uid !== null) headers['x-trim-userid'] = String(uid);
    if (encoding !== undefined) headers['accept-encoding'] = encoding;
    return fetch(url + route, file ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ path: file }) } : { headers });
  }
  async function rejects(response, status, code) {
    response = await response;
    assert.equal(response.status, status);
    assert.equal((await response.json()).error, code);
  }
  await rejects(request('preview', file, null), 401, 'login');
  assert.deepEqual(await (await request('folders', undefined, 1000)).json(), { paths: [folder] });
  assert.deepEqual(await (await request('folders', undefined, 2000)).json(), { paths: [otherFolder] });
  await rejects(request('preview', file, 2000), 403, 'grant-required');
  await rejects(request('models', folder, 2000), 403, 'grant-required');
  denied = folder;
  assert.deepEqual(await (await request('folders')).json(), { paths: [] });
  await rejects(request('models', folder), 403, 'user-denied');
  denied = `${folder}/hidden.model3.json`;
  const listing = await (await request('models', folder)).json();
  assert.deepEqual(listing.models, [{ name: 'demo.model3.json', path: file }]);
  assert.deepEqual(listing.folders, [{ name: '子目录', path: `${folder}/子目录` }]);
  denied = moc;
  await rejects(request('preview', file), 403, 'user-denied');
  assert.ok(!probes.includes(moc), 'assets denied by the NAS user ACL are never probed');
  denied = undefined;
  appDenied = file;
  await rejects(request('preview', file), 403, 'app-denied');
  appDenied = undefined;
  const result = await request('preview', file);
  assert.equal(result.status, 200);
  const preview = await result.json();
  assert.equal(preview.warnings[0].name, 'missing.exp3.json');
  assert.equal(preview.assets.find(asset => asset.name === 'missing.exp3.json').error, 'missing-file');
  assert.equal(preview.assets.find(asset => asset.type === 'texture').bytes, png.length);
  assert.ok(preview.assets.every(asset => !Object.hasOwn(asset, 'file')));
  assert.deepEqual(preview.model.expressions, []);
  const fromMoc = await (await request('preview', moc)).json();
  assert.deepEqual(fromMoc.model, preview.model);
  denied = file;
  await rejects(request('preview', moc), 403, 'user-denied');
  denied = undefined;
  await rejects(request('preview', `${folder}/no-companion.moc3`), 404, 'missing-file');
  data.set(`${folder}/other.model3.json`, manifest());
  await rejects(request('preview', `${folder}/other.moc3`), 400, 'not-model');
  const asset = `preview/${preview.id}/asset/1`;
  const response = await request(asset, undefined, 1000, 'gzip');
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('content-encoding'), null);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  for (const [header, compressed] of [
    ['GZIP', true], ['*;q=0.5', true], ['gzip;q=0, *;q=1', false], ['identity;q=1, gzip;q=0.5', false]
  ]) {
    const download = await request(`preview/${preview.id}/asset/0`, undefined, 1000, header);
    assert.equal(download.headers.get('content-encoding'), compressed ? 'gzip' : null);
    assert.equal(download.headers.get('content-length'), compressed ? null : String(geometry.length));
    assert.equal(download.headers.get('vary'), 'Accept-Encoding');
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), geometry);
  }
  const reopened = await (await request('preview', file)).json();
  const firstKey = preview.assets.find(asset => asset.type === 'texture').cacheKey;
  assert.notEqual(reopened.id, preview.id);
  assert.equal(reopened.assets.find(asset => asset.type === 'texture').cacheKey, firstKey);
  function cachedTexture(lease, { uid, key = firstKey, validator } = {}) {
    return request(`asset/${key}`, undefined, uid, 'gzip', {
      'x-live2d-preview': lease,
      ...(validator ? { 'if-none-match': validator } : {})
    });
  }
  const firstTexture = await cachedTexture(preview.id);
  assert.equal(firstTexture.status, 200);
  assert.equal(firstTexture.headers.get('cache-control'), 'private, no-cache');
  const validator = firstTexture.headers.get('etag');
  assert.match(validator, /^W\/"[a-f0-9]{64}"$/);
  assert.deepEqual(Buffer.from(await firstTexture.arrayBuffer()), png);
  const streamed = streamStarts;
  const cached = await cachedTexture(reopened.id, { validator });
  assert.equal(cached.status, 304);
  assert.equal(cached.headers.get('etag'), validator);
  assert.equal((await cached.arrayBuffer()).byteLength, 0);
  assert.equal(streamStarts, streamed);
  await rejects(cachedTexture(reopened.id, { uid: 2000, validator }), 404, 'not-found');
  await rejects(cachedTexture(reopened.id, { uid: null, validator }), 401, 'login');
  denied = texture;
  await rejects(cachedTexture(reopened.id, { validator }), 403, 'user-denied');
  denied = undefined;
  grants = [];
  await rejects(cachedTexture(reopened.id, { validator }), 403, 'grant-required');
  grants = [folder];
  fileVersion = 'replaced';
  const replacementBytes = Buffer.alloc(png.length, 42);
  data.set(texture, replacementBytes);
  const changed = await cachedTexture(reopened.id, { validator });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), validator);
  assert.deepEqual(Buffer.from(await changed.arrayBuffer()), replacementBytes);
  otherGrants = [otherFolder, folder];
  const anotherUser = await (await request('preview', file, 3000)).json();
  const anotherKey = anotherUser.assets.find(asset => asset.type === 'texture').cacheKey;
  assert.notEqual(anotherKey, firstKey);
  await rejects(cachedTexture(anotherUser.id, { uid: 3000, validator }), 404, 'not-found');
  await rejects(request('preview', file, 2000), 403, 'user-denied');
  await rejects(request(asset, undefined, 2000), 404, 'not-found');
  denied = file;
  await rejects(request(asset), 403, 'user-denied');
  denied = undefined;
  // The child folder grant can still cover the texture after the model folder grant is revoked.
  grants = [`${folder}/textures`];
  await rejects(request(asset), 403, 'grant-required');
  grants = [];
  await rejects(request(asset), 403, 'grant-required');
  grants = [folder];
  now += 31 * 60_000;
  await rejects(request(asset), 410, 'expired');
  now = 10;
  const replacement = await (await request('preview', file)).json();
  const release = uid => fetch(`${url}preview/${replacement.id}`, {
    method: 'DELETE', headers: { 'x-trim-userid': String(uid) }
  });
  assert.equal((await release(2000)).status, 204);
  assert.equal((await request(`preview/${replacement.id}/asset/1`)).status, 200);
  assert.equal((await release(1000)).status, 204);
  await rejects(request(`preview/${replacement.id}/asset/1`), 404, 'not-found');

  data.set(file, manifest({ Textures: ['lost.png', 'textures/图集.png'] }));
  const partial = await (await request('preview', file)).json();
  assert.deepEqual(partial.model.textures, [1, 2]);
  assert.equal(partial.assets[1].error, 'missing-file');
  assert.equal((await request(`preview/${partial.id}/asset/2`)).status, 200);
  denied = texture;
  await rejects(request('preview', file), 403, 'user-denied');
  denied = undefined;
  data.delete(texture);
  await rejects(request('preview', file), 404, 'missing-file');
});
