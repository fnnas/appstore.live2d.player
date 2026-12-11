import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeMotion } from '../web/formats/motion3/normalize.mjs';

const encode = motion => new TextEncoder().encode(JSON.stringify(motion)).buffer;
const curve = (Target, Id, Segments = [0, 0, 0, 1, 1]) => ({ Target, Id, Segments });

test('motion counts and target order can be recovered from valid segments', () => {
  const curves = [
    curve('Parameter', 'ParamAngleX', [0, 0, 1, .25, 1, .75, 2, 1, 3]),
    curve('PartOpacity', 'PartArmA', [0, 1, 2, 1, 0]),
    curve('Model', 'Opacity'),
    curve('Parameter', 'ParamAngleY', [0, 0, 3, 1, 1])
  ];
  const definition = {
    Version: 3, Curves: curves,
    Meta: { Duration: 1, Fps: 30, CurveCount: 4, TotalSegmentCount: 5, TotalPointCount: 7, UserDataCount: 0 },
    UserData: [{ Time: .5, Value: 'Cue' }]
  };
  const original = encode(definition);
  const { bytes } = normalizeMotion(original);
  const normalized = JSON.parse(new TextDecoder().decode(bytes));
  assert.deepEqual(normalized.Curves, [curves[2], curves[0], curves[3], curves[1]]);
  assert.deepEqual(normalized.Meta, {
    ...definition.Meta, TotalSegmentCount: 4, TotalPointCount: 10, UserDataCount: 1
  });
  assert.deepEqual(normalized.UserData, definition.UserData);
  assert.equal(normalizeMotion(bytes).bytes, bytes);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(original)), definition);
  const eventsOnly = encode({
    ...definition, Curves: [],
    Meta: { ...normalized.Meta, CurveCount: 0, TotalSegmentCount: 0, TotalPointCount: 0 }
  });
  assert.equal(normalizeMotion(eventsOnly).bytes, eventsOnly);
});

test('motion repair rejects truncated segments and unknown segment types', () => {
  for (const segments of [[0, 0, 1, .25, 1], [0, 0, 4, 1, 1], [0, 0, 0, 1, null], [0, 0]]) {
    assert.throws(() => normalizeMotion(encode({
      Meta: { Duration: 1 }, Curves: [curve('Parameter', 'ParamAngleX', segments)]
    })), { message: 'motion-invalid' });
  }
});
