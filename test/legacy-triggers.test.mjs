import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModel } from '../app/model.mjs';
import { triggeredMotion } from '../app/formats/cubism2/triggers.mjs';

test('legacy click and stroke map to declared groups without changing the underlying dialogue', () => {
  const source = { model: 'a.moc', textures: ['a.png'], hit_areas: [{ id: 'Face', name: 'Head' }],
    motions: { hello: [{ file: 'one.mtn', text: 'default' }], wave: [{ file: 'two.mtn' }] },
    trigger: [
      { id: 'Face', actionType: 'click', action: ['unknown', 'hello'], dialogue: 'Hi' },
      { id: 'Face', actionType: 'stroke', action: ['wave'] },
      { id: 'Other', actionType: 'click', action: ['wave'] }
    ] };
  const { model } = parseModel(Buffer.from(JSON.stringify(source)), '/vol1/demo/model.json');
  const tap = triggeredMotion(model, 'Face', false);
  assert.equal(tap.text, 'Hi');
  assert.equal(tap.group.entries[0].text, 'default');
  assert.equal(triggeredMotion(model, 'Face', true).group.name, 'wave');
  assert.equal(triggeredMotion(model, 'Other', false), undefined);
});
