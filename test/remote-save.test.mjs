import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createPlayerServer } from '../app/server.mjs';
import { mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { linuxFiles, PlayerError, prefix } from '../app/access.mjs';
import { parseModel } from '../app/model.mjs';

const folder = '/vol1/中文 模型';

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
    if (missing && url === secondTextureUrl) observed = await (await progress()).json();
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

  let observed;
  const progress = (uid = 1000, admin = true) => fetch(`${base}preview/${preview.id}/save-progress`, {
    headers: { 'x-trim-userid': String(uid), 'x-trim-isadmin': String(admin) }
  });
  assert.equal((await progress(2000)).status, 404);
  assert.equal((await progress(1000, false)).status, 403);
  missing = true;
  assert.equal((await save()).status, 502);
  assert.deepEqual(requests, [modelUrl, mocUrl, textureUrl, secondTextureUrl]);
  assert.deepEqual((await readdir(target)).sort(), ['demo', 'link']);
  assert.deepEqual(observed, { done: 2, total: 9, bytes: mocUrl.length + textureUrl.length });
  assert.equal(await (await progress()).json(), null);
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
