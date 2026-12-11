import assert from 'node:assert/strict';
import test from 'node:test';
import { openMotion3Curve } from '../web/formats/motion3/curve.mjs';

const unexpectedSolver = () => assert.fail('restricted curves do not need the cubic time solver');

test('motion curves sample linear, restricted Bézier, stepped and inverse stepped segments', () => {
  const curve = openMotion3Curve([
    0, 0,
    0, 1, 8,
    1, 1, 8, 1, 8, 2, 16,
    2, 3, 4,
    3, 4, 6
  ], true, unexpectedSolver);

  assert.equal(curve.keyCount, 5);
  assert.deepEqual(Array.from({ length: curve.keyCount }, (_, index) =>
    [curve.keyTime(index), curve.keyValue(index)]), [[0, 0], [1, 8], [2, 16], [3, 4], [4, 6]]);
  assert.equal(curve.sample(.5), 4);
  assert.equal(curve.sample(1.5), 9);
  assert.equal(curve.sample(2.5), 16);
  assert.equal(curve.sample(3), 6);
  assert.equal(curve.sample(4), 6);
  assert.equal(curve.sample(5), 6);
});

test('unrestricted Bézier sampling solves the curve time before interpolating its value', () => {
  const curve = openMotion3Curve([0, 0, 1, 0, 1, 0, 2, 1, 3], false, (a, b, c, d) => {
    assert.deepEqual([a, b, c], [1, 0, 0]);
    return Math.cbrt(-d);
  });

  assert.equal(curve.sample(.125), 1.5);
  assert.equal(curve.sample(1), 3);
});

test('sampling retains the first matching segment even with repeated or out-of-order end times', () => {
  const curve = openMotion3Curve([0, 0, 2, 2, 8, 3, 1, 12, 2, 2, 16, 0, 3, 20], true, unexpectedSolver);

  assert.equal(curve.keyCount, 5);
  assert.deepEqual(Array.from({ length: curve.keyCount }, (_, index) => curve.keyTime(index)), [0, 2, 1, 2, 3]);
  assert.equal(curve.sample(1.5), 0);
  assert.equal(curve.sample(2), 16);
  assert.equal(curve.sample(2.5), 18);
  assert.equal(curve.sample(3), 20);
});
