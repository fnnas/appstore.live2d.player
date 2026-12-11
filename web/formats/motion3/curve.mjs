import { segmentWidths } from './normalize.mjs';

const clamp01 = value => Math.max(0, Math.min(1, value));
const mix = (a, b, weight) => a * (1 - weight) + b * weight;

/**
 * Create a sampler over the already validated segment array without copying its keyframes.
 * @param {number[]} segments
 * @param {boolean} restricted
 * @param {(a: number, b: number, c: number, d: number) => number} solveBezier
 */
export function openMotion3Curve(segments, restricted, solveBezier) {
  const offsets = [];
  const end = offset => offset + segmentWidths[segments[offset]] - 1;
  let searchable;
  let lastTime = -Infinity;
  for (let offset = 2; offset < segments.length; offset = end(offset) + 2) {
    const time = segments[end(offset)];
    // Segments ending at or before an earlier segment cannot be the SDK's first match.
    if (time <= lastTime) searchable ??= offsets.slice();
    else {
      lastTime = time;
      searchable?.push(offset);
    }
    offsets.push(offset);
  }
  const lookup = searchable ?? offsets;
  const position = index => index === 0 ? 0 : end(offsets[index - 1]);
  return {
    keyCount: offsets.length + 1,
    keyTime: index => segments[position(index)],
    keyValue: index => segments[position(index) + 1],
    sample(time) {
      let low = 0, high = lookup.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (time < segments[end(lookup[middle])]) high = middle;
        else low = middle + 1;
      }
      if (low >= lookup.length) return segments[segments.length - 1];
      const offset = lookup[low], type = segments[offset], last = end(offset);
      const fromTime = segments[offset - 2], fromValue = segments[offset - 1];
      const toTime = segments[last], toValue = segments[last + 1];
      if (type === 2) return fromValue;
      if (type === 3) return toValue;
      const span = toTime - fromTime;
      let weight = span > 0 ? clamp01((time - fromTime) / span) : 0;
      if (type === 0) return mix(fromValue, toValue, weight);
      const controlTime1 = segments[offset + 1], controlTime2 = segments[offset + 3];
      if (!restricted) {
        const a = toTime - 3 * controlTime2 + 3 * controlTime1 - fromTime;
        const b = 3 * (controlTime2 - 2 * controlTime1 + fromTime);
        const c = 3 * (controlTime1 - fromTime);
        weight = solveBezier(a, b, c, fromTime - time);
      }
      const controlValue1 = segments[offset + 2], controlValue2 = segments[offset + 4];
      const left = mix(fromValue, controlValue1, weight);
      const middle = mix(controlValue1, controlValue2, weight);
      const right = mix(controlValue2, toValue, weight);
      return mix(mix(left, middle, weight), mix(middle, right, weight), weight);
    }
  };
}
