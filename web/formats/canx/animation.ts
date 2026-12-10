import type { Curve, Scene, Track } from '../can3/animation';
import { field, numeric, readLegacyProject, text, type LegacyNode } from '../legacy-project/document';

const base = (node: LegacyNode | undefined) => node?.children.find(child => child.tag === 'super');

export async function readLegacyAnimation(bytes: ArrayBuffer): Promise<Scene[]> {
  const { root, resolve } = await readLegacyProject(bytes);
  const project = root.children.find(node => node.tag === 'L2DAnimeProject');
  if (!project) throw Error('invalid-project');
  const scenes: Scene[] = [];
  let totalKeys = 0;
  for (const entry of (field(base(project), 'docs')?.children ?? []).slice(0, 128)) {
    const doc = base(resolve(entry));
    const scene = resolve(field(doc, 'scene'));
    const info = field(scene, 'movieInfo');
    const fps = numeric(info, 'fps', 30), duration = numeric(info, 'duration');
    if (fps <= 0 || fps > 1000 || duration < 1 || duration > 10000000) continue;
    const tracks: Track[] = [];
    const seen = new Set<LegacyNode>();
    function appendTrack(link: LegacyNode | undefined, depth: number) {
      const track = resolve(link);
      if (!track || seen.has(track) || depth > 64 || seen.size >= 256) return;
      seen.add(track);
      if (track.tag === 'MvTrack_Group') {
        for (const child of field(track, 'childTrack')?.children ?? []) appendTrack(child, depth + 1);
        return;
      }
      if (track.tag !== 'MvTrack_Live2DModel') return;
      const meta = base(track);
      const resource = base(resolve(field(track, 'modelRes')));
      const modelFile = (text(resource, 'relativePath') || text(resource, 'srcFile')).split(/[\\/]/).at(-1);
      const curves: Curve[] = [];
      for (const key of ['keyParam', 'keyPartsVisible']) {
        const effect = resolve(field(track, key));
        for (const attr of (field(effect, 'attrList')?.children ?? []).slice(0, 512)) {
          const curve = resolve(attr);
          const fields = base(curve);
          const original = text(fields, 'id');
          if (!original) continue;
          const parameter = /^live2dParam:(.+)$/i.exec(original)?.[1];
          const part = /^live2dPartsVisible:(.+)$/i.exec(original)?.[1];
          const id = parameter ? `live2dParam_${parameter}` : part ? `live2dPartsOpacity_${part}` : original;
          const points = field(field(curve, 'valueData'), 'points')?.children ?? [];
          if ((totalKeys += points.length) > 120000) throw Error('too-large');
          const keys = points.flatMap(point => {
            const frame = numeric(point, 'pos', NaN);
            const sample = numeric(point, 'value', NaN);
            if (!Number.isFinite(frame) || !Number.isFinite(sample)) return [];
            const anchor = { frame, value: sample };
            return [{ ...anchor, incoming: anchor, outgoing: anchor, type: part ? 'STEP' : 'LINEAR' }];
          }).sort((a, b) => a.frame - b.frame);
          if (keys.length) curves.push({ id, name: `${text(fields, 'name') || original} · ${original}`, keys });
        }
      }
      tracks.push({ name: text(meta, 'name'), start: numeric(meta, 'start'),
        duration: numeric(meta, 'duration', duration), offset: numeric(meta, 'internalOffset'), curves,
        modelFile: modelFile || undefined });
    }
    appendTrack(field(scene, 'rootTrack'), 0);
    scenes.push({ fps, duration, tracks, name: text(doc, 'sceneName') });
  }
  if (!scenes.length) throw Error('invalid-project');
  return scenes;
}
