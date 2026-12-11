import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { linuxFiles } from '../app/access.mjs';
import { projectFormat, projectReadLimit } from '../app/formats/project/format.mjs';

test('only specific action extensions route to standalone motion preview', () => {
  assert.equal(projectFormat('wave.Motion3.JSON'), 'motion3');
  assert.equal(projectFormat('wave.MTN'), 'mtn');
  assert.equal(projectFormat('wave.motion3.json.bak'), null);
  assert.equal(projectFormat('wave.json'), null);
  assert.equal(projectReadLimit('motion3'), 8 * 1024 * 1024);
  assert.equal(projectReadLimit('mtn'), projectReadLimit('motion3'));
});

test('the NAS directory picker lists standalone actions', { skip: process.platform !== 'linux' }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'live2d-motion-'));
  try {
    const folder = path.join(root, 'vol1', 'motion');
    await mkdir(folder, { recursive: true });
    const expected = ['one.motion3.json', 'two.mtn'];
    await Promise.all([...expected, 'ordinary.json'].map(name => writeFile(path.join(folder, name), '')));
    const files = await linuxFiles(root).list('/vol1/motion');
    assert.deepEqual(files.map(file => file.name).sort(), expected);
  } finally { await rm(root, { recursive: true }); }
});
