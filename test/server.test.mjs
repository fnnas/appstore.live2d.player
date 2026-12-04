import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { linuxFiles, nasPath, PlayerError, prefix } from '../app/access.mjs';
import { parseModel } from '../app/model.mjs';
import { createPlayerServer } from '../app/server.mjs';

const folder = '/vol1/中文 模型';
const file = `${folder}/demo.model3.json`;
const moc = `${folder}/demo.moc3`;
const texture = `${folder}/textures/图集.png`;
const manifest = value => Buffer.from(JSON.stringify({
  Version: 3, FileReferences: { Moc: 'demo.moc3', Textures: ['textures/图集.png'], ...value }
}));

test('accepted Live2D manifests produce opaque resource identifiers', () => {
  const parsed = parseModel(manifest({
    Motions: { Idle: [{ File: 'idle.motion3.json', FadeInTime: 0 }] },
    Expressions: [{ File: 'smile.exp3.json' }, { Name: '原名', File: 'sad.exp3.json' }]
  }), file);
  assert.deepEqual(parsed.model.textures, [1]);
  assert.equal(parsed.model.motions[0].entries[0].fadeIn, 0);
  assert.deepEqual(parsed.model.expressions.map(entry => entry.name), ['smile', '原名']);
  assert.equal(parsed.assets[1].file, texture);
  assert.throws(() => parseModel(Buffer.from('{"valid":"json"}'), file), { code: 'not-model' });
  for (const name of ['https://example.test/foo.png', '/vol1/out.png', '../out.png', 'foo\\out.png']) {
    assert.throws(() => parseModel(manifest({ Textures: [name] }), file), { code: 'invalid-reference' });
  }
  assert.throws(() => nasPath('/vol1/example/../demo.model3.json'), { code: 'invalid-path' });
});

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
      return { handle: { close: async () => {}, createReadStream: () => Readable.from([bytes]) }, size: bytes.length };
    }
  };
  const server = createPlayerServer({ api, files, now: () => now });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}${prefix}/api/`;
  function request(route, file, uid = 1000, encoding) {
    const headers = uid === null ? {} : { 'x-trim-userid': String(uid) };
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
  assert.deepEqual(preview.model.expressions, []);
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
  otherGrants = [otherFolder, folder];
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
});

test('Linux file reads work through search-only parents and reject symlinks', { skip: process.platform !== 'linux' }, async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'live2d-'));
  try {
    const volume = path.join(temp, 'vol1');
    const model = path.join(volume, '中文 模型');
    await mkdir(model, { recursive: true });
    await writeFile(path.join(model, 'demo.model3.json'), 'demo');
    await symlink('/dev/null', path.join(model, 'bad.png'));
    await symlink(model, path.join(volume, 'link'));
    await chmod(volume, 0o100);
    const files = linuxFiles(temp);
    assert.equal((await files.read(file, 8)).toString(), 'demo');
    assert.deepEqual(await files.list(folder), [{ name: 'demo.model3.json', directory: false }]);
    assert.equal(await files.probe(file, 8), 4);
    await assert.rejects(files.read(file, 2), { code: 'too-large' });
    await assert.rejects(files.read(`${folder}/bad.png`, 8), { code: 'missing-file' });
    await assert.rejects(files.read('/vol1/link/demo.model3.json', 8), { code: 'missing-file' });
  } finally {
    await chmod(path.join(temp, 'vol1'), 0o700);
    await rm(temp, { recursive: true });
  }
});
