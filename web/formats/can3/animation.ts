import { field, number, readProjectXml, value } from '../caff/archive';

export type Point = { frame: number; value: number };
export type Key = Point & { incoming: Point; outgoing: Point; type: string };
export type Curve = { id: string; name: string; keys: Key[] };
export type Track = { name: string; start: number; offset: number; duration: number; curves: Curve[]; modelFile?: string };
export type Scene = { name: string; fps: number; duration: number; tracks: Track[] };

const children = (node: Element | undefined) => Array.from(node?.children ?? []);

export async function readAnimation(bytes: ArrayBuffer): Promise<Scene[]> {
  const { root, resolve } = await readProjectXml(bytes);
  const animation = resolve(root.querySelector('main > CAnimation') ?? undefined) ??
    Array.from(root.getElementsByTagName('CAnimation')).find(node => field(node, '_scenes'));
  const scenes = children(field(animation, '_scenes'));
  if (!scenes.length) throw Error('invalid-project');
  const output: Scene[] = [];
  const models = new Map<string, string>();
  for (const entry of root.getElementsByTagName('CResource_Linked_Model')) {
    const resource = field(resolve(entry), 'super');
    const guid = resolve(field(resource, 'guid'))?.getAttribute('uuid');
    const filename = (value(resource, 'srcFile') || value(resource, 'name')).split(/[\\/]/).at(-1);
    if (guid && filename && /\.cmo3$/i.test(filename)) models.set(guid, filename);
  }
  let totalKeys = 0;
  for (const entry of scenes.slice(0, 128)) {
    const scene = resolve(entry);
    const info = field(scene, 'movieInfo');
    const fps = number(info, 'fps', 30), duration = number(info, 'duration');
    if (!scene || fps <= 0 || fps > 1000 || duration < 1 || duration > 10000000) continue;
    const tracks: Track[] = [];
    for (const link of children(field(field(scene, 'trackSourceSet'), '_sources')).slice(0, 256)) {
      const track = resolve(link);
      if (track?.tagName !== 'CMvTrack_Live2DModel_Source') continue;
      const linked = field(track, 'super');
      const trackInfo = field(linked, 'super');
      const guid = resolve(field(linked, '_resourceGuid'))?.getAttribute('uuid');
      const curves: Curve[] = [];
      for (const effectName of ['keyParamEffect', 'partsVisibleEffect', 'lipSyncEffect', 'eyeBlinkEffect']) {
        const effect = resolve(field(track, effectName));
        const attrs = children(field(field(effect, 'super'), 'attrList'));
        for (const attr of attrs.slice(0, 512)) {
          const curve = resolve(attr);
          const meta = field(curve, 'super');
          const seq = field(curve, 'valueData');
          const points = children(field(seq, 'points'));
          const types = children(field(seq, 'curveTypes'));
          const id = resolve(field(meta, 'id'))?.getAttribute('idstr') ?? '';
          if (!points.length || !id) continue;
          if ((totalKeys += points.length) > 120000) throw Error('too-large');
          const keys = points.flatMap((point, index) => {
            const anchor = field(point, 'anchor');
            const frame = number(anchor, 'pos', NaN);
            const value = number(anchor, 'doubleValue', NaN);
            if (!Number.isFinite(frame) || !Number.isFinite(value)) return [];
            const control = (name: string) => {
              const handle = field(point, name);
              return { frame: number(handle, 'posF', frame), value: number(handle, 'doubleValue', value) };
            };
            return [{ frame, value, incoming: control('prev'), outgoing: control('next'),
              type: resolve(types[index])?.getAttribute('v') ?? 'LINEAR' }];
          }).sort((a, b) => a.frame - b.frame);
          if (keys.length) curves.push({ id, name: `${value(meta, 'name') || id} · ${id}`, keys });
        }
      }
      tracks.push({ name: value(trackInfo, 'name'), start: number(trackInfo, 'start'),
        offset: number(trackInfo, 'internalOffset'), duration: number(trackInfo, 'duration', duration),
        curves, modelFile: guid ? models.get(guid) : undefined });
    }
    output.push({ name: value(scene, 'sceneName'), fps, duration, tracks });
  }
  if (!output.length) throw Error('invalid-project');
  return output;
}

const bezier = (a: number, b: number, c: number, d: number, t: number) => {
  const s = 1 - t;
  return a * s ** 3 + 3 * b * s ** 2 * t + 3 * c * s * t ** 2 + d * t ** 3;
};

export function sampleCurve(keys: Key[], frame: number) {
  if (frame <= keys[0].frame) return keys[0].value;
  if (frame >= keys.at(-1)!.frame) return keys.at(-1)!.value;
  let low = 0, high = keys.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (keys[mid].frame <= frame) low = mid;
    else high = mid;
  }
  const a = keys[low], b = keys[high];
  if (a.type === 'STEP') return a.value;
  const mix = (frame - a.frame) / (b.frame - a.frame);
  if (a.type === 'LINEAR') return a.value + (b.value - a.value) * mix;
  const out = Math.min(b.frame, Math.max(a.frame, a.outgoing.frame));
  const incoming = Math.min(b.frame, Math.max(out, b.incoming.frame));
  let start = 0, end = 1;
  for (let i = 0; i < 14; i++) {
    const t = (start + end) / 2;
    if (bezier(a.frame, out, incoming, b.frame, t) < frame) start = t;
    else end = t;
  }
  return bezier(a.value, a.outgoing.value, b.incoming.value, b.value, (start + end) / 2);
}
