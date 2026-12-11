import type { MotionFile } from '../../motion-curves/types';
import { motion3Curves } from './curve-source';
import { normalizeMotion } from './normalize.mjs';

export function readMotionFile(bytes: ArrayBuffer): MotionFile {
  const { definition } = normalizeMotion(bytes);
  const { Duration, Fps } = definition.Meta;
  return {
    duration: Duration,
    fps: Number.isFinite(Fps) && Fps > 0 && Fps <= 240 ? Fps : undefined,
    curveSources: () => motion3Curves(definition),
    events: definition.UserData
  };
}
