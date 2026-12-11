import assert from 'node:assert/strict';
import test from 'node:test';
import { compareModelDefinitions } from '../web/model-comparison/diff.mjs';

const field = (id, min, max, defaultValue) => ({ id, min, max, defaultValue });
const motion = (name, ...files) => ({ name, files });
const texture = (width, height) => ({ width, height });

test('comparison matches field IDs and group names while retaining declaration order within a motion group', () => {
  const a = {
    parameters: [field('Same', 0, 1, 0), field('Range', -30, 30, 0), field('AOnly', 0, 1, 0)],
    parts: [field('SamePart', 0, 1, 0), field('Visibility', 0, 1, 1)],
    motions: [motion('Tap', 'tap.mtn', 'hold.mtn'), motion('Idle', 'idle.mtn'), motion('Only A', 'a.mtn')],
    textures: [texture(1024, 1024), texture(1024, 512)]
  };
  const b = {
    parameters: [field('BOnly', 0, 1, 1), field('Same', 0, 1, 0), field('Range', -45, 45, 5)],
    parts: [field('Visibility', 0, 1, 0), field('SamePart', 0, 1, 0), field('NewPart', 0, 1, 1)],
    motions: [motion('Idle', 'idle.mtn'), motion('Tap', 'hold.mtn', 'tap.mtn'), motion('Only B')],
    textures: [texture(2048, 1024), texture(1024, 512), texture(256, 256)]
  };
  assert.deepEqual(compareModelDefinitions(a, b), {
    parameters: [
      { id: 'Range', a: a.parameters[1], b: b.parameters[2] },
      { id: 'AOnly', a: a.parameters[2], b: undefined },
      { id: 'BOnly', a: undefined, b: b.parameters[0] }
    ],
    parts: [
      { id: 'Visibility', a: a.parts[1], b: b.parts[0] },
      { id: 'NewPart', a: undefined, b: b.parts[2] }
    ],
    motions: [
      { id: 'Tap', a: a.motions[0], b: b.motions[1] },
      { id: 'Only A', a: a.motions[2], b: undefined },
      { id: 'Only B', a: undefined, b: b.motions[2] }
    ],
    textures: [
      { id: '1', a: a.textures[0], b: b.textures[0] },
      { id: '3', a: undefined, b: b.textures[2] }
    ]
  });
  assert.deepEqual(compareModelDefinitions(a, a), { parameters: [], parts: [], motions: [], textures: [] });
});
