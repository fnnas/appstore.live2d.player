import { clamp, name, type Id } from './values';
import type { MotionCurve } from '../../motion-curves/types';

function interpolate(values: number[], frame: number) {
  const first = Math.min(values.length - 1, Math.floor(frame));
  const next = Math.min(values.length - 1, first + 1);
  return values[first] + (values[next] - values[first]) * (frame % 1);
}

export function legacyMotion(bytes: ArrayBuffer, settings: { fadeIn?: number; fadeOut?: number }) {
  const entries = new Map<string, string>();
  for (const line of new TextDecoder().decode(bytes).split(/[\r\n]+/)) {
    const match = /^\s*([^\s#=]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) entries.set(match[1], match[2]);
  }
  const rate = Number(entries.get('$fps'));
  const fps = rate >= 1 && rate <= 240 ? rate : 30;
  const curves: { id: Id; values: number[] }[] = [];
  let length = 0;
  for (const [key, input] of entries) {
    if (/^[$]|^(?:FADEIN|FADEOUT|LAYOUT):/.test(key) || !input) continue;
    const values = input.split(',').map(Number);
    if (!values.every(Number.isFinite)) throw Error('motion-invalid');
    curves.push({ id: name(key), values });
    length = Math.max(length, values.length);
  }
  if (!curves.length) throw Error('motion-invalid');
  const duration = length / fps;
  const fadeIn = settings.fadeIn ?? Math.max(0, Number(entries.get('$fadein')) || 0) / 1000;
  const fadeOut = settings.fadeOut ?? Math.max(0, Number(entries.get('$fadeout')) || 0) / 1000;
  const easing = (fraction: number) => (1 - Math.cos(Math.PI * clamp(fraction, 0, 1))) / 2;
  const targets = curves.map(curve => curve.id.getString());
  const curveSources = (): MotionCurve[] => curves.map(({ id, values }) => {
    const key = id.getString();
    const part = key.startsWith('VISIBLE:');
    return {
      id: part ? key.slice('VISIBLE:'.length) : key, target: part ? 'PartOpacity' : 'Parameter',
      open: () => ({
        keyCount: values.length, keyTime: index => index / fps, keyValue: index => values[index],
        sample: time => interpolate(values, time * fps)
      })
    };
  });
  return { duration, fps, targets, curveSources, fadeIn, fadeOut,
    apply(model: { setParameterValueById(id: Id, value: number, weight: number): void },
    time: number, looping: boolean) {
    const fade = (fadeIn ? easing(time / fadeIn) : 1) * (fadeOut && !looping ? easing((duration - time) / fadeOut) : 1);
    const frame = time * fps;
    for (const { id, values } of curves) {
      model.setParameterValueById(id, interpolate(values, frame), fade);
    }
  } };
}

export function legacyExpression(definition: any) {
  if (!Array.isArray(definition?.params)) throw Error('expression-invalid');
  const parameters = definition.params.slice(0, 512).flatMap(({ id, val, def, calc }: any) => {
    if (typeof id !== 'string' || !Number.isFinite(val)) return [];
    if (calc === 'set') return [{ Id: id, Value: val, Blend: 'Overwrite' }];
    if (calc === 'mult') return [{ Id: id, Value: val / (Number.isFinite(def) && def !== 0 ? def : 1), Blend: 'Multiply' }];
    return [{ Id: id, Value: val - (Number.isFinite(def) ? def : 0), Blend: 'Add' }];
  });
  const fade = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 60000 ? value / 1000 : undefined;
  return new TextEncoder().encode(JSON.stringify({ Type: 'Live2D Expression', Parameters: parameters,
    FadeInTime: fade(definition.fade_in), FadeOutTime: fade(definition.fade_out) })).buffer;
}
