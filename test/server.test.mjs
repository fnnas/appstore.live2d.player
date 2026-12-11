import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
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

test('Cubism 2 manifests accept trailing commas and preserve old resource formats when saved', () => {
  const source = Buffer.from(`{
    "name": "demo,]",
    "model": "demo.moc",
    "textures": ["textures/图集.png",],
    "motions": {"idle": [{"file":"idle.mtn", "sound":"idle.mp3", "text":"臺詞", "fade_in": 250,}],},
    "expressions": [{"name":"smile","file":"smile.exp.json"}],
    "physics": "physics.json", "pose": "pose.json",
    "hit_areas": [{"id":"D_HEAD","name":"Head"}],
  }`);
  const filename = `${folder}/demo.model2.json`;
  const parsed = parseModel(source, filename, { copy: true });
  assert.equal(parsed.model.legacy, true);
  assert.equal(parsed.model.name, 'demo,]');
  assert.equal(parsed.model.motions[0].entries[0].fadeIn, .25);
  assert.deepEqual(parsed.model.hitAreas, [{ name: 'Head', id: 'D_HEAD' }]);
  assert.deepEqual(parsed.assets.map(asset => asset.type), ['moc', 'texture', 'physics', 'pose', 'expression', 'motion', 'audio']);
  assert.equal(parsed.copy.legacy, true);
  assert.match(parsed.copy.manifest.model, /^assets\/\d+-demo\.moc$/);
  assert.match(parsed.copy.manifest.motions.idle[0].file, /\.mtn$/);
  assert.match(parsed.copy.manifest.motions.idle[0].sound, /\.mp3$/);
  const saved = parseModel(Buffer.from(JSON.stringify(parsed.copy.manifest)), `${folder}/saved.model.json`);
  assert.deepEqual(saved.assets.map(asset => [asset.type, asset.required]),
    parsed.assets.map(asset => [asset.type, asset.required]));
  assert.deepEqual(saved.model.hitAreas, parsed.model.hitAreas);
  assert.equal(saved.model.motions[0].entries[0].fadeIn, .25);
  assert.equal(saved.model.motions[0].entries[0].text, '臺詞');
  assert.throws(() => parseModel(Buffer.from(source.toString().replace('demo.moc', '../demo.moc')), filename),
    { code: 'invalid-reference' });
  assert.throws(() => parseModel(Buffer.from('{"ordinary": [0,]}'), filename), { code: 'invalid-json' });
  assert.throws(() => parseModel(Buffer.from('{"Version":3,"FileReferences":{"Moc":"demo.moc3","Textures":["texture.png",]}}'), file),
    { code: 'invalid-json' });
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
    const old = await files.saveModel(folder, 'legacy', write => write(null,
      Buffer.from('{"model":"demo.moc","textures":["texture.png"]}')), true);
    assert.equal(old, `${folder}/legacy/legacy.model.json`);
    assert.deepEqual(await files.list(`${folder}/legacy`), [
      { name: 'assets', directory: true }, { name: 'legacy.model.json', directory: false }
    ]);
    assert.equal(parseModel(await files.read(old, 64), old).model.legacy, true);
    assert.equal(await files.probe(file, 8), 4);
    await assert.rejects(files.read(file, 2), { code: 'too-large' });
    await assert.rejects(files.read(`${folder}/bad.png`, 8), { code: 'missing-file' });
    await assert.rejects(files.read('/vol1/link/demo.model3.json', 8), { code: 'missing-file' });
  } finally {
    await chmod(path.join(temp, 'vol1'), 0o700);
    await rm(temp, { recursive: true });
  }
});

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

test('editor project reads require the existing per-user grants and ACL', async t => {
  const project = `${folder}/model.cmo3`;
  const bytes = Buffer.from('CAFF project bytes');
  let denied = false, reads = 0;
  const api = async (method, { uid, path: files }) => method === 'getUserAccessibleFolders'
    ? { paths: uid === 1000 ? [folder] : [] }
    : files.map(path => ({ path, readable: !denied }));
  const files = { async read(path, limit) {
    assert.equal(path, project);
    assert.ok(limit >= bytes.length);
    reads++;
    return bytes;
  } };
  const server = createPlayerServer({ api, files });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const get = uid => fetch(`http://127.0.0.1:${server.address().port}${prefix}/api/project`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-trim-userid': `${uid}` },
    body: JSON.stringify({ path: project })
  });
  assert.equal((await get(2000)).status, 403);
  denied = true;
  assert.equal((await get(1000)).status, 403);
  assert.equal(reads, 0);
  denied = false;
  const response = await get(1000);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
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

test('saving a remote model reuses cached assets and checks access to the selected directory', {
  skip: process.platform !== 'linux'
}, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'live2d-save-'));
  t.after(() => rm(temp, { recursive: true }));
  const target = path.join(temp, 'vol1', '中文 模型');
  await mkdir(target, { recursive: true });
  await mkdir(path.join(temp, 'vol1', 'other'));
  await symlink(path.join(temp, 'vol1', 'other'), path.join(target, 'link'));
  await symlink(path.join(temp, 'vol1', 'other'), path.join(target, 'demo'));
  const files = linuxFiles(temp);
  let writable = true;
  let granted = true;
  let now = 0;
  const api = async (method, { uid, path }) => method === 'getUserAccessibleFolders'
    ? { paths: uid === 1000 && granted ? [folder] : [] }
    : path.map(file => ({ path: file, readable: true, writable }));
  const modelUrl = 'https://assets.example/demo.model3.json';
  const textureUrl = 'https://cdn.example/sheet.png?v=1';
  const secondTextureUrl = 'https://assets.example/sheet.png?v=2';
  const mocUrl = 'https://assets.example/pack/demo.moc3';
  const data = {
    Version: 3, HitAreas: [{ Name: 'Face', Id: 'HitArea' }],
    Groups: [{ Name: 'EyeBlink', Target: 'Parameter', Ids: ['ParamEyeLOpen'] }],
    FileReferences: {
      Moc: '../pack/demo.moc3', Textures: [textureUrl, 'sheet.png?v=2'],
      UserData: 'demo.userdata3.json', MotionSync: 'demo.motionsync3.json',
      Expressions: [{ Name: 'Happy', File: 'happy.exp3.json' }],
      Motions: { Idle: [{ File: 'stare.motion3.json', Sound: '/voice.ogg', FadeInTime: 0 }] }
    }
  };
  let missing = false;
  let offline = false;
  const requests = [];
  const remote = async url => {
    requests.push(url);
    if (offline || (missing && url === secondTextureUrl)) throw new PlayerError('remote-fetch', 502);
    return { url, data: Buffer.from(url === modelUrl ? JSON.stringify(data) : url) };
  };
  const server = createPlayerServer({ api, files, remote, now: () => now });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}${prefix}/api/`;
  const post = (route, body, uid = 1000, admin = true) => fetch(base + route, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-trim-userid': String(uid),
      'x-trim-isadmin': String(admin) }, body: JSON.stringify(body)
  });
  const preview = await (await post('preview-url', { url: modelUrl, allowPrivate: true })).json();
  assert.equal(preview.assets[preview.model.userData].type, 'userData');
  const route = `preview/${preview.id}/save`;
  const save = (destination = folder, uid, admin) => post(route, { path: destination }, uid, admin);
  assert.equal((await save(folder, 2000)).status, 404);
  assert.equal((await save(folder, 1000, false)).status, 403);
  granted = false;
  assert.equal((await (await save()).json()).error, 'grant-required');
  granted = true;
  writable = false;
  assert.equal((await (await save()).json()).error, 'save-denied');
  assert.deepEqual(requests, [modelUrl]);
  writable = true;
  assert.equal((await save(`${folder}/link`)).status, 404);
  assert.deepEqual(await readdir(path.join(temp, 'vol1', 'other')), []);
  const requestAsset = (id, uid = 1000, admin = true) => fetch(`${base}preview/${preview.id}/asset/${id}`, {
    headers: { 'x-trim-userid': String(uid), 'x-trim-isadmin': String(admin) }
  });
  assert.equal(await (await requestAsset(preview.model.moc)).text(), mocUrl);
  const [left, right] = await Promise.all([
    requestAsset(preview.model.textures[0]), requestAsset(preview.model.textures[0])
  ]);
  assert.deepEqual(await Promise.all([left.text(), right.text()]), [textureUrl, textureUrl]);
  assert.equal((await requestAsset(preview.model.moc, 2000)).status, 404);
  assert.equal((await requestAsset(preview.model.moc, 1000, false)).status, 403);
  assert.deepEqual(requests, [modelUrl, mocUrl, textureUrl]);

  missing = true;
  assert.equal((await save()).status, 502);
  assert.deepEqual(requests, [modelUrl, mocUrl, textureUrl, secondTextureUrl]);
  assert.deepEqual((await readdir(target)).sort(), ['demo', 'link']);
  missing = false;
  const result = await save();
  assert.equal(result.status, 200);
  const saved = `${folder}/demo (2)/demo.model3.json`;
  assert.deepEqual(await result.json(), { path: saved });
  const savedData = await files.read(saved, 10_000);
  const savedRefs = JSON.parse(savedData).FileReferences;
  assert.equal(await files.read(path.posix.join(path.posix.dirname(saved), savedRefs.UserData), 1000).then(String),
    'https://assets.example/demo.userdata3.json');
  assert.equal(await files.read(path.posix.join(path.posix.dirname(saved), savedRefs.MotionSync), 1000).then(String),
    'https://assets.example/demo.motionsync3.json');
  const copied = parseModel(savedData, saved);
  assert.deepEqual(copied.model.hitAreas, [{ name: 'Face', id: 'HitArea' }]);
  assert.deepEqual(copied.model.eyes, ['ParamEyeLOpen']);
  assert.equal(copied.model.motions[0].entries[0].fadeIn, 0);
  assert.deepEqual(await Promise.all(copied.assets.map(asset => files.read(asset.file, 1000).then(String))), [
    mocUrl, textureUrl, secondTextureUrl,
    'https://assets.example/happy.exp3.json', 'https://assets.example/stare.motion3.json', 'https://assets.example/voice.ogg',
    'https://assets.example/demo.motionsync3.json', 'https://assets.example/demo.userdata3.json'
  ]);
  assert.equal(copied.assets[copied.model.motionSync].type, 'motionSync');
  assert.equal(copied.assets[copied.model.userData].type, 'userData');
  const reopened = await (await post('preview', { path: saved })).json();
  assert.deepEqual(reopened.warnings, []);
  assert.equal((await post(`preview/${reopened.id}/save`, { path: folder })).status, 404);
  const requestsAfterSave = [...requests];
  offline = true;
  data.HitAreas = [];
  const offlineResult = await (await save()).json();
  assert.equal(offlineResult.path, `${folder}/demo (3)/demo.model3.json`);
  assert.deepEqual(await files.read(offlineResult.path, 10_000), savedData);
  assert.deepEqual(requests, requestsAfterSave);
  now = 31 * 60_000;
  assert.equal((await (await save()).json()).error, 'expired');
});
