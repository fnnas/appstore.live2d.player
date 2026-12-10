import { field, number, readProjectXml } from '../caff/archive';
import type { Curve, Key, Scene } from '../can3/animation';

const children = (node: Element | undefined) => Array.from(node?.children ?? []);
const scalar = (node: Element | undefined, fallback: number) => {
  const value = node?.textContent?.trim();
  const result = Number(value);
  return value && Number.isFinite(result) ? result : fallback;
};

export async function readAnimationTemplate(bytes: ArrayBuffer, filename: string): Promise<Scene[]> {
  const { root, resolve } = await readProjectXml(bytes);
  const template = resolve(root.querySelector('main > AnimationTemplateData') ?? undefined);
  if (!template) throw Error('invalid-project');
  const start = number(template, 'start');
  const end = number(template, 'end');
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || end - start > 10000000) {
    throw Error('invalid-project');
  }
  let budget = 120000;
  const curves: Curve[] = [];
  for (const item of children(field(template, 'SelectedAttrRowInfos')).slice(0, 1024)) {
    const row = resolve(item);
    const id = resolve(field(row, 'attrId'))?.getAttribute('idstr');
    if (!id) continue;
    const frames = children(field(row, 'keyframeList'));
    const values = children(field(row, 'valueList'));
    const modes = children(field(row, 'typeList'));
    const handles = children(field(row, 'bezierHandles'));
    if ((budget -= frames.length) < 0) throw Error('too-large');
    const keys: Key[] = [];
    for (const [index, frameNode] of frames.entries()) {
      const frame = scalar(resolve(frameNode), NaN);
      const value = scalar(resolve(values[index]), NaN);
      if (!Number.isFinite(frame) || !Number.isFinite(value)) continue;
      const anchor = { frame, value };
      // Templates without serialized handles still have usable numeric keyframes.
      const handle = (index: number) => {
        const node = resolve(handles[index]);
        return { frame: number(node, 'posF', frame), value: number(node, 'doubleValue', value) };
      };
      const mode = resolve(modes[index])?.getAttribute('v');
      keys.push({ ...anchor, incoming: handle(index * 2), outgoing: handle(index * 2 + 1),
        type: mode === 'STEP' ? 'STEP' : handles.length === frames.length * 2 ? mode ?? 'LINEAR' : 'LINEAR' });
    }
    if (keys.length) curves.push({ id, name: id, keys: keys.sort((a, b) => a.frame - b.frame) });
  }
  if (!curves.length) throw Error('invalid-project');
  const duration = Math.max(1, end - start + 1);
  const name = filename.replace(/\.ctmp3$/i, '');
  // Animation template files record frames but no scene frame rate.
  return [{ name, fps: 30, duration, tracks: [{ name, start: 0, offset: start, duration, curves }] }];
}
