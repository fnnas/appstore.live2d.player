import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import { PlayerError, prefix } from '../app/access.mjs';
import { createPlayerServer } from '../app/server.mjs';

const folder = '/vol1/Voice fixtures';

test('ViewerEX voices fall back only for missing assets and are reused on save', async t => {
  const root = 'https://models.example/demo/';
  const original = `${root}motions/tap_A/tap-j26.mp3`;
  const alternate = `${root}voice/demo26.mp3`;
  const source = Buffer.from(JSON.stringify({
    version: 'Live2DViewerEX Config 1.0', model: 'demo.moc', textures: ['texture.png'],
    motions: { tap_A: [{ file: 'motions/tap_A/tap-j26.mtn', sound: 'motions/tap_A/tap-j26.mp3', text: ' Test line ' }] }
  }));
  const requests = [];
  const saved = new Map();
  let originalStatus = 404;
  const remote = async (url, _limit, { head }) => {
    requests.push({ url, head });
    if (url === original && originalStatus !== 200) {
      throw originalStatus === 404 ? new PlayerError('remote-missing', 404) : new PlayerError('remote-denied', 403);
    }
    return { url, data: head ? undefined : url.endsWith('.json') ? source : Buffer.from(url) };
  };
  const api = async (method, { path: targets }) => method === 'getUserAccessibleFolders'
    ? { paths: [folder] }
    : targets.map(path => ({ path, readable: true, writable: true }));
  const files = { async saveModel(destination, name, write, legacy) {
    assert.equal(legacy, true);
    await write((name, bytes) => { saved.set(name, bytes.toString()); });
    return `${destination}/${name}/model.model.json`;
  } };
  const server = createPlayerServer({ remote, files, api });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}${prefix}/api`;
  const headers = { 'x-trim-userid': '1000' };
  const post = (route, body) => fetch(`${base}/${route}`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  for (const status of [404, 403, 200]) {
    originalStatus = status;
    requests.length = 0;
    const { id, model } = await (await post('preview-url', { url: `${root}model.model.json` })).json();
    const motion = model.motions[0].entries[0];
    assert.equal(motion.text, 'Test line');
    const check = `${base}/preview/${id}/audio/${motion.sound}`;
    assert.equal((await fetch(check, { headers: { 'x-trim-userid': '1001' } })).status, 404);
    const availability = await fetch(check, { headers });
    assert.equal(availability.status, status === 403 ? 200 : 204);
    if (status === 403) assert.deepEqual(await availability.json(), { error: 'remote-denied' });
    assert.equal(requests.filter(entry => entry.url === alternate && entry.head).length, status === 404 ? 1 : 0);
    const audio = await fetch(`${base}/preview/${id}/asset/${motion.sound}`, { headers });
    assert.equal(audio.status, status === 404 ? 200 : status);
    if (status !== 403) assert.equal(await audio.text(), status === 404 ? alternate : original);
    else await audio.arrayBuffer();
    assert.equal(requests.filter(entry => entry.url === alternate && !entry.head).length, status === 404 ? 1 : 0);
    if (status !== 404) continue;
    const result = await post(`preview/${id}/save`, { path: folder });
    assert.equal(result.status, 200);
    const copy = JSON.parse(saved.get(null)).motions.tap_A[0];
    assert.equal(copy.text, ' Test line ');
    assert.equal(saved.get(path.posix.basename(copy.sound)), alternate);
    assert.equal(requests.filter(entry => entry.url === original && !entry.head).length, 1);
    assert.equal(requests.filter(entry => entry.url === alternate && !entry.head).length, 1);
  }
});
