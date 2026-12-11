import assert from 'node:assert/strict';
import test from 'node:test';
import { countModelStatistics, rgbaTextureBytes } from '../web/model-statistics/count.mjs';

test('texture byte estimate includes the full RGBA mip chain for rectangular textures', () => {
  assert.equal(rgbaTextureBytes({ width: 3, height: 5 }), 72);
  assert.equal(rgbaTextureBytes({ width: 1, height: 9 }), 64);
  assert.equal(rgbaTextureBytes({ width: 1, height: 1 }), 4);
});

test('model statistics aggregate geometry and unique masks across drawables and offscreen objects', () => {
  const textures = [{ width: 8, height: 4 }, { width: 2, height: 2 }, { width: 1, height: 1 }];
  const meshes = [
    { id: 'small', vertices: 4, triangles: 2, slot: 0, masks: [1, 2], part: 0 },
    { id: 'large', vertices: 10, triangles: 4, slot: 1, masks: [2, 1], part: 0 },
    { id: 'unassigned', vertices: 6, triangles: 3, slot: -1, masks: [], part: -1 }
  ];
  const model = {
    getParameterCount: () => 2,
    getPartCount: () => 1,
    getDrawableCount: () => meshes.length,
    getDrawableMasks: () => meshes.map(mesh => new Int32Array(mesh.masks)),
    getDrawableVertexCount: index => meshes[index].vertices,
    getDrawableVertexIndices: index => new Uint16Array(meshes[index].triangles * 3),
    getDrawableTextureIndex: index => meshes[index].slot,
    getDrawableId: index => ({ getString: () => meshes[index].id }),
    getDrawableParentPartIndex: index => meshes[index].part
  };
  const stats = countModelStatistics({
    ...model,
    getOffscreenCount: () => 3,
    getOffscreenMasks: () => [Int32Array.of(2, 1), Int32Array.of(0), new Int32Array()]
  }, textures);
  assert.deepEqual(stats, {
    parameters: 2, parts: 1, meshes: 3, vertices: 20, triangles: 9, offscreens: 3,
    maskedMeshes: 2, maskedOffscreens: 2, maskSources: 3, maskSets: 2, textureBytes: 196,
    textures: [
      { slot: 0, width: 8, height: 4, bytes: 172, meshes: 1, triangles: 2 },
      { slot: 1, width: 2, height: 2, bytes: 20, meshes: 1, triangles: 4 },
      { slot: 2, width: 1, height: 1, bytes: 4, meshes: 0, triangles: 0 }
    ],
    largest: [
      { id: 'large', vertices: 10, triangles: 4, part: 0 },
      { id: 'unassigned', vertices: 6, triangles: 3, part: -1 },
      { id: 'small', vertices: 4, triangles: 2, part: 0 }
    ]
  });
  const legacy = countModelStatistics(model, textures);
  assert.deepEqual([legacy.offscreens, legacy.maskedOffscreens, legacy.maskSources, legacy.maskSets], [0, 0, 2, 1]);
});
