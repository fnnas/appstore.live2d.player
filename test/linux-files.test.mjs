import assert from 'node:assert/strict';
import test from 'node:test';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { linuxFiles } from '../app/access.mjs';
import { parseModel } from '../app/model.mjs';

const folder = '/vol1/中文 模型';
const file = `${folder}/demo.model3.json`;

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
    const entries = await files.list(`${folder}/legacy`);
    assert.deepEqual(entries.sort((left, right) => left.name.localeCompare(right.name)), [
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
