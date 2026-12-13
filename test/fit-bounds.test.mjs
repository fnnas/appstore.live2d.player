import assert from 'node:assert/strict';
import test from 'node:test';
import { fitBounds } from '../web/fit-bounds.mjs';

const canvas = { CanvasWidth: 2400, CanvasHeight: 1400, CanvasOriginX: 1100, CanvasOriginY: 900, PixelsPerUnit: 100 };
const oversized = { x: -6, y: 3, width: 186, height: 143 };

test('surrounding scenery uses the exported viewport and its offset origin', () => {
  assert.deepEqual(fitBounds(oversized, canvas), { x: 1, y: 2, width: 24, height: 14 });
});

test('normal meshes, wide props, displaced scenery and legacy bounds keep their original framing', () => {
  for (const bounds of [{ ...oversized, width: 24, height: 14 }, { ...oversized, height: 15, x: 80 }, { ...oversized, x: 100, y: 100 }]) {
    assert.equal(fitBounds(bounds, canvas), bounds);
  }
  assert.equal(fitBounds(oversized), oversized);
  assert.equal(fitBounds(oversized, { ...canvas, PixelsPerUnit: 0 }), oversized);
});

test('panoramic or vertical scenery only constrains the oversized axis', () => {
  assert.deepEqual(fitBounds({ ...oversized, height: 15 }, canvas), { x: 1, y: 3, width: 24, height: 15 });
  assert.deepEqual(fitBounds({ ...oversized, width: 18 }, canvas), { x: -6, y: 2, width: 18, height: 14 });
  assert.equal(fitBounds(oversized, { ...canvas, CanvasOriginX: NaN }), oversized);
});
