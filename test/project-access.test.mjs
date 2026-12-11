import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createPlayerServer } from '../app/server.mjs';
import { prefix } from '../app/access.mjs';

const folder = '/vol1/中文 模型';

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
