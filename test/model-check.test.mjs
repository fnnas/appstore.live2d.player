import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { PlayerError, prefix } from '../app/access.mjs';
import { createPlayerServer } from '../app/server.mjs';

const folder = '/vol1/model';
const motion = `${folder}/motions/optional.motion3.json`;
const manifest = Buffer.from(JSON.stringify({
  Version: 3,
  FileReferences: {
    Moc: 'fixture.moc3', Textures: ['texture.png'], UserData: 'wrong.json',
    Motions: { TapBody: [{ File: 'motions/optional.motion3.json', Sound: 'wrong.txt' }] }
  }
}));

async function fixture(t, options) {
  const server = createPlayerServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}${prefix}/api/`;
  return (route, { body, uid = 1000, admin = false } = {}) => fetch(base + route, {
    method: body ? 'POST' : 'GET', headers: { 'x-trim-userid': String(uid), 'x-trim-isadmin': String(admin),
      ...(body && { 'content-type': 'application/json' }) }, body: body ? JSON.stringify(body) : undefined
  });
}

test('model checks use the current local grants and can retest an initially missing resource', async t => {
  let exists = false;
  let deny = false;
  const api = async (method, { path }) => method === 'getUserAccessibleFolders' ? { paths: [folder] }
    : path.map(path => ({ path, readable: !deny || path !== motion }));
  const request = await fixture(t, {
    api,
    files: {
      read: () => manifest,
      probe(path) {
        if (path === motion && !exists) throw new PlayerError('missing-file', 404);
        return 10;
      }
    }
  });
  const preview = await request('preview', { body: { path: `${folder}/fixture.model3.json` } });
  assert.equal(preview.status, 200);
  const { id, assets, model } = await preview.json();
  const optional = assets.find(asset => asset.type === 'motion');
  assert.equal(optional.reference, 'motions/optional.motion3.json');
  assert.equal(optional.cacheKey, undefined);
  assert.deepEqual(model.invalidReferences, [{ type: 'audio', context: 'optional.motion3.json' }, { type: 'userData' }]);
  const check = `preview/${id}/check/${optional.id}`;
  assert.equal((await request(check, { uid: 1001 })).status, 404);
  assert.equal((await (await request(check)).json()).error, 'missing-file');
  exists = true;
  assert.equal((await request(check)).status, 204);
  deny = true;
  assert.equal((await (await request(check)).json()).error, 'user-denied');
  assert.equal((await request(`preview/${id}/asset/${optional.id}`)).status, 404);
});

test('remote model checks only request headers for the lease resource and retain the administrator gate', async t => {
  const requests = [];
  const origin = 'http://models.test';
  const request = await fixture(t, {
    async remote(url, _maximum, { head, privateOrigin }) {
      requests.push({ url, head, privateOrigin });
      if (!head) return { url, data: manifest };
      throw new PlayerError('remote-probe-unsupported', 405);
    }
  });
  const preview = await request('preview-url', { body: { url: `${origin}/fixture.model3.json`, allowPrivate: true }, admin: true });
  assert.equal(preview.status, 200);
  const { id, assets } = await preview.json();
  const check = `preview/${id}/check/${assets.find(asset => asset.type === 'motion').id}`;
  assert.equal((await request(check)).status, 403);
  assert.equal((await request(check, { uid: 1001, admin: true })).status, 404);
  assert.equal(requests.length, 1);
  assert.equal((await (await request(check, { admin: true })).json()).error, 'remote-probe-unsupported');
  assert.deepEqual(requests.at(-1), { url: `${origin}/motions/optional.motion3.json`, head: true, privateOrigin: origin });
});
