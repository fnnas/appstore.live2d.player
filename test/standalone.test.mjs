import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverLocal } from '../app/formats/standalone/local.mjs';
import { standaloneModel } from '../app/formats/standalone/remote.mjs';
import { PlayerError } from '../app/access.mjs';

test('infer local legacy and modern exports within authorized folders', async () => {
  for (const legacy of [false, true]) {
    const file = legacy ? 'hero.moc' : 'hero.moc3';
    const files = { list: async folder => folder === '/vol1/demo' ? [
      { name: file }, { name: 'textures', directory: true }, { name: 'motions', directory: true },
      { name: 'private.exp3.json' }
    ] : [{ name: folder.endsWith('textures') ? 'texture_00.png' : legacy ? 'idle.mtn' : 'idle.motion3.json' }] };
    const check = async paths => new Set(paths.filter(p => !p.includes('private')));
    const result = await discoverLocal('/vol1/demo/' + file, files, check);
    assert.equal(result.model.name, 'hero');
    assert.equal(result.model.motions[0].name, 'Idle');
    assert.deepEqual(result.model.expressions, []);
    assert.equal(await discoverLocal('/vol1/demo/' + file, files, async () => new Set()), undefined);
  }
});

test('infer modern URL with escaped filenames and optional physics', async () => {
  const url = new URL('https://models.test/a%20b.moc3');
  const result = await standaloneModel(url, async value => {
    if (!value.endsWith('texture_00.png') && !value.endsWith('.physics3.json')) throw new PlayerError('remote-missing', 404);
  });
  assert.equal(result.parsed.assets[0].file, url.href);
  assert.equal(result.parsed.assets[2].name, 'a b.physics3.json');
});

test('compound geometry suffixes use standard companion names and reopen after saving', async () => {
  const { companionManifests, parseModel } = await import('../app/model.mjs');
  const { resolveRemote } = await import('../app/remote.mjs');
  for (const ext of ['moc', 'moc3']) {
    const file = 'demo.' + ext + '.bytes';
    const manifest = ext === 'moc' ? 'demo.model.json' : 'demo.model3.json';
    assert.equal(companionManifests(file)[0], manifest);
    const result = await standaloneModel(new URL('https://models.test/' + file), async url => {
      if (url !== 'https://models.test/texture_00.png') throw new PlayerError('remote-missing', 404);
    });
    const { copy } = parseModel(result.result.data, result.result.url, { resolve: resolveRemote, copy: true });
    assert.equal(copy.assets[0].output, '0-demo.' + ext);
    const saved = parseModel(Buffer.from(JSON.stringify(copy.manifest)), '/vol1/demo/' + manifest);
    assert.equal(saved.assets[0].name, copy.assets[0].output);
  }
  assert.deepEqual(companionManifests('unrelated.bytes'), []);
});
