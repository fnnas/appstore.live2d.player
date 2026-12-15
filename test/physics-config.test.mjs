import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { linuxFiles } from '../app/access.mjs';
import { projectFormat, projectReadLimit } from '../app/formats/project/format.mjs';
import { readPhysics3 } from '../web/formats/physics3/definition.mjs';
import { physicsFixture } from './fixtures/physics3.mjs';

const read = definition => readPhysics3(Buffer.from(JSON.stringify(definition)));

test('physics configuration keeps mappings, zero values, particle indices and defaults', () => {
  const data = read(physicsFixture());
  assert.equal(data.fps, 60);
  assert.deepEqual(data.gravity, { x: 0, y: -1 });
  assert.deepEqual(data.wind, { x: 0.25, y: 0 });
  const [head, tail] = data.groups;
  assert.equal(head.name, '<Head>');
  assert.deepEqual(head.inputs, [{ parameter: 'ParamIn', type: 'Angle', weight: 40, reflect: true }]);
  assert.deepEqual(head.outputs,
    [{ parameter: 'ParamOut1', type: 'Angle', weight: 100, reflect: false, vertex: 1, scale: 1.25 }]);
  assert.deepEqual(head.particles[1], { x: 0, y: 10, mobility: 0.85, delay: 0.65, acceleration: 1.1, radius: 10 });
  assert.deepEqual(head.angle, { minimum: -30, defaultValue: 0, maximum: 30 });
  assert.deepEqual(tail.outputs,
    [{ parameter: 'ParamTailOnly', type: '', weight: 0, reflect: true, vertex: null, scale: null }]);
});

test('empty physics settings stay empty and malformed or oversized documents fail cleanly', () => {
  assert.deepEqual(read({ Version: 3, PhysicsSettings: [] }), {
    groups: [], fps: null, gravity: { x: null, y: null }, wind: { x: null, y: null }
  });
  assert.throws(() => readPhysics3(Buffer.from('{')), { message: 'physics-config-invalid' });
  assert.throws(() => read({ Version: 2, PhysicsSettings: [] }), { message: 'physics-config-invalid' });
  assert.throws(() => read({ Version: 3, PhysicsSettings: [{ Id: 'PhysicsHead' }] }), { message: 'physics-config-invalid' });
  assert.throws(() => read({
    Version: 3,
    PhysicsSettings: [{ Id: 'PhysicsHead', Input: Array(32768).fill(null), Output: [], Vertices: [] }]
  }), { message: 'too-large' });
});

test('the directory picker recognizes both physics generations and uses the physics read limit',
  { skip: process.platform !== 'linux' }, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'live2d-physics-'));
    try {
      assert.equal(projectReadLimit('physics3'), 4 * 1024 * 1024);
      assert.equal(projectFormat('model.Physics3.JSON'), 'physics3');
      assert.equal(projectFormat('metadata.json'), null);
      const folder = path.join(root, 'vol1', 'physics');
      await mkdir(folder, { recursive: true });
      await Promise.all(['test.Physics3.JSON', 'test.physics3.json.bak', 'test.physics.json'].map(name =>
        writeFile(path.join(folder, name), '')));
      assert.equal(projectReadLimit(projectFormat('test.physics.json')), 4 * 1024 * 1024);
      const entries = await linuxFiles(root).list('/vol1/physics');
      assert.deepEqual(entries.sort((a, b) => a.name.localeCompare(b.name, 'en')), [
        { name: 'test.physics.json', directory: false }, { name: 'test.Physics3.JSON', directory: false }
      ]);
    } finally { await rm(root, { recursive: true }); }
  });
