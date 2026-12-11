import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { PlayerError, prefix } from '../app/access.mjs';
import { createPlayerServer } from '../app/server.mjs';

test('local preview keeps diagnostic reasons for unavailable motion groups and sounds', async t => {
  const folder = '/vol1/model';
  const manifest = Buffer.from(JSON.stringify({
    Version: 3,
    FileReferences: {
      Moc: 'fixture.moc3', Textures: ['fixture.png'],
      Motions: {
        TapHead: [{ File: 'missing.motion3.json' }, { File: 'denied.motion3.json' }],
        TapArm: [],
        TapBody: [{ File: 'usable.motion3.json', Sound: 'missing.wav' }]
      }
    }
  }));
  const server = createPlayerServer({
    api: async (method, { path }) => method === 'getUserAccessibleFolders' ? { paths: [folder] }
      : path.map(path => ({ path, readable: !path.endsWith('/denied.motion3.json') })),
    files: {
      read: () => manifest,
      probe(path) {
        if (path.includes('/missing.')) throw new PlayerError('missing-file', 404);
        return 12;
      }
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.address().port}${prefix}/api/preview`, {
    method: 'POST', headers: { 'x-trim-userid': '1000', 'content-type': 'application/json' },
    body: JSON.stringify({ path: `${folder}/fixture.model3.json` })
  });
  assert.equal(response.status, 200);
  const { model, assets } = await response.json();
  assert.deepEqual(model.declaredMotionGroups.map(({ name, files }) => [name, files.map(id => assets[id].name)]), [
    ['TapHead', ['missing.motion3.json', 'denied.motion3.json']],
    ['TapArm', []],
    ['TapBody', ['usable.motion3.json']]
  ]);
  assert.deepEqual(model.unavailableMotionGroups, [
    { name: 'TapHead', errors: ['missing-file', 'user-denied'] },
    { name: 'TapArm', errors: [] }
  ]);
  assert.deepEqual(model.motions.map(group => group.name), ['TapBody']);
  assert.equal(model.motions[0].entries[0].sound, null);
  assert.equal(model.motions[0].entries[0].soundError, 'missing-file');
});
