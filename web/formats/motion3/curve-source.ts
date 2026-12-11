import { CubismMath } from '@cubism/math/cubismmath';
import { openMotion3Curve } from './curve.mjs';
import type { MotionCurve } from '../../motion-curves/types';

export function motion3Curves(definition: {
  Meta: { AreBeziersRestricted?: boolean };
  Curves: { Id: string; Target: MotionCurve['target']; Segments: number[] }[];
}): MotionCurve[] {
  const restricted = definition.Meta.AreBeziersRestricted === true;
  const solve = (a: number, b: number, c: number, d: number) => CubismMath.cardanoAlgorithmForBezier(a, b, c, d);
  return definition.Curves.map(({ Id, Target, Segments }) => ({
    id: Id, target: Target, open: () => openMotion3Curve(Segments, restricted, solve)
  }));
}
