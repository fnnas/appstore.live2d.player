import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createPlayerServer } from '../app/server.mjs';
import { PlayerError, prefix } from '../app/access.mjs';

const folder = '/vol1/中文 模型';
const manifest = value => Buffer.from(JSON.stringify({
  Version: 3, FileReferences: { Moc: 'demo.moc3', Textures: ['textures/图集.png'], ...value }
}));

test('a remote .moc3 URL opens its matching model manifest', async t => {
  const origin = 'https://models.example';
  const modelUrl = `${origin}/dir/demo.model3.json`;
  const geometry = `${origin}/dir/demo.moc3`;
  const versioned = `${geometry}?v=2`;
  const exact = `${origin}/dir/exact.moc3`;
  const saved = new Map();
  const requests = [];
  const remote = async url => {
    requests.push(url);
    if (url === modelUrl) return { url, data: manifest() };
    if (url === `${origin}/dir/other.model3.json`) return { url, data: manifest() };
    if (url === `${origin}/dir/exact.model3.json`) return { url, data: manifest({ Moc: 'exact.moc3?v=1' }) };
    if (url === versioned) return { url, data: Buffer.from('versioned geometry') };
    if (url === `${origin}/dir/textures/%E5%9B%BE%E9%9B%86.png`) return { url, data: Buffer.from('texture') };
    throw new PlayerError('remote-missing', 404);
  };
  const api = async (method, { path: targets }) => method === 'getUserAccessibleFolders'
    ? { paths: [folder] }
    : targets.map(path => ({ path, readable: true, writable: true }));
  const files = { async saveModel(destination, name, write) {
    await write((filename, data) => { saved.set(filename, data.toString()); });
    return `${destination}/${name}/${name}.model3.json`;
  } };
  const server = createPlayerServer({ api, files, remote });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}${prefix}/api`;
  const headers = { 'x-trim-userid': '1000' };
  const post = (route, body) => fetch(`${base}/${route}`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const open = url => post('preview-url', { url });
  const good = await open(geometry);
  assert.equal(good.status, 200);
  const opened = await good.json();
  assert.equal(opened.assets[opened.model.moc].name, 'demo.moc3');
  const versionedPreview = await open(versioned);
  assert.equal(versionedPreview.status, 200);
  const selected = await versionedPreview.json();
  const lease = `preview/${selected.id}`;
  const asset = await fetch(`${base}/${lease}/asset/${selected.model.moc}`, { headers });
  assert.equal(asset.status, 200);
  assert.equal(await asset.text(), 'versioned geometry');
  const result = await post(`${lease}/save`, { path: folder });
  assert.equal(result.status, 200);
  assert.equal(saved.get('0-demo.moc3'), 'versioned geometry');
  assert.equal(requests.filter(url => url === versioned).length, 1);
  assert.ok(!requests.includes(geometry));
  assert.equal((await open(`${exact}?v=2`)).status, 400);
  assert.equal((await open(`${exact}?v=1`)).status, 200);
  const mismatch = await open(`${origin}/dir/other.moc3`);
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).error, 'not-model');
  assert.equal((await open(`${origin}/dir/missing.moc3`)).status, 404);
});

test('a Cubism 2 .moc selects a matching legacy companion locally and remotely', async t => {
  const directory = '/vol1/old';
  const moc = `${directory}/character.moc`;
  const manifestBytes = name => Buffer.from(JSON.stringify({ model: name, textures: ['sheet.png'] }));
  const files = new Map([
    [`${directory}/character.model.json`, manifestBytes('different.moc')],
    [`${directory}/model.json`, manifestBytes('character.moc')],
    [moc, Buffer.from('moc')], [`${directory}/sheet.png`, Buffer.from('png')]
  ]);
  const disabled = new Set();
  const read = file => {
    if (!files.has(file)) throw new PlayerError('missing-file', 404);
    return files.get(file);
  };
  const api = async (method, { uid, path: requested }) => method === 'getUserAccessibleFolders'
    ? { paths: uid === 1000 ? [directory] : [] }
    : requested.map(file => ({ path: file, readable: files.has(file) && !disabled.has(file) }));
  const remote = async url => {
    const data = files.get(new URL(url).pathname);
    if (!data) throw new PlayerError('remote-missing', 404);
    return { url, data };
  };
  const server = createPlayerServer({ api, remote, files: { read, probe: file => read(file).length } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const post = (route, data, uid = 1000) => fetch(`http://127.0.0.1:${server.address().port}${prefix}/api/${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-trim-userid': String(uid) },
    body: JSON.stringify(data)
  });
  for (const response of [
    await post('preview', { path: moc }),
    await post('preview-url', { url: `https://models.example${moc}` })
  ]) {
    assert.equal(response.status, 200);
    const opened = await response.json();
    assert.equal(opened.model.legacy, true);
    assert.equal(opened.assets[opened.model.moc].name, 'character.moc');
  }
  assert.equal((await post('preview', { path: moc }, 2000)).status, 403);
  disabled.add(`${directory}/model.json`);
  assert.equal((await post('preview', { path: moc })).status, 400);
});

for (const legacy of [true, false]) test(`a standalone Cubism ${legacy ? 2 : 3} URL saves a reusable manifest`, async t => {
  const folder = '/vol1/demo';
  const source = 'https://models.example/old/demo.' + (legacy ? 'moc' : 'moc3') + '?version=2';
  const physics = legacy ? 'demo.physics' : 'demo.physics3.json';
  const names = ['demo.1024/texture_00.png', 'demo.1024/texture_01.png', physics];
  const local = new Map();
  const files = {
    read: file => local.get(file),
    probe: file => local.get(file).length,
    async saveModel(destination, name, produce, isLegacy) {
      assert.equal(Boolean(isLegacy), legacy);
      const manifest = `${destination}/${name}.${legacy ? 'model' : 'model3'}.json`;
      await produce(async (asset, bytes) => local.set(asset ? `${destination}/assets/${asset}` : manifest, bytes));
      return manifest;
    }
  };
  const api = async (method, { path }) => method === 'getUserAccessibleFolders' ? { paths: [folder] }
    : path.map(file => ({ path: file, readable: true, writable: true }));
  const remote = async (url, limit, { head }) => {
    if (url !== source && !names.some(name => url === new URL(name, source).href)) throw new PlayerError('remote-missing', 404);
    return { url, data: head ? undefined : Buffer.from(url) };
  };
  const server = createPlayerServer({ api, files, remote });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const post = async (route, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${prefix}/api/${route}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-trim-userid': '1000' }, body: JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
  const preview = await post('preview-url', { url: source });
  assert.equal(preview.model.textures.length, 2);
  assert.equal(preview.assets[preview.model.physics].name, physics);
  const saved = await post(`preview/${preview.id}/save`, { path: folder });
  const reopened = await post('preview', saved);
  assert.deepEqual(reopened.model, preview.model);
  assert.deepEqual(reopened.warnings, []);
});
