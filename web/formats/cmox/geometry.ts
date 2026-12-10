import { field, numeric, text, type LegacyNode } from '../legacy-project/document';

type Resolve = (node: LegacyNode | undefined) => LegacyNode | undefined;
type Point = [number, number];
type Transform = (x: number, y: number) => Point;
type Mesh = { path: string; order: number; opacity: number; positions: number[];
  uvs: ArrayLike<number>; indices: Iterable<number> & ArrayLike<number> };

const base = (node: LegacyNode | undefined) => node?.children.find(child => child.tag === 'super');

function pivots(link: LegacyNode | undefined, defaults: ReadonlyMap<string, number>, resolve: Resolve,
  depth = 0): LegacyNode | undefined {
  const node = resolve(link);
  if (!node || depth >= 16) return;
  if (node.tag !== 'Range') return node;
  const values = field(node, 'bounds')?.numbers;
  const choices = field(node, 'pivots')?.children ?? [];
  let best = 0, distance = Infinity;
  const target = defaults.get(text(node, 'targetParamID')) ?? 0;
  for (let i = 0; i < Math.min(choices.length, values?.length ?? 0); i++) {
    const next = Math.abs(values![i] - target);
    if (next < distance) { distance = next; best = i; }
  }
  return pivots(choices[best], defaults, resolve, depth + 1);
}

function warp(node: LegacyNode | undefined): Transform | undefined {
  const columns = field(field(node, 'grid'), 'pt')?.children.map(column => column.children.map(point => point.anchor));
  const rows = columns?.[0]?.length ?? 0;
  const bounds = text(node, 'srcBounds').split(',').map(Number);
  if (!columns || columns.length < 2 || rows < 2 || bounds.length !== 4 || !bounds.every(Number.isFinite) ||
      bounds[2] <= 0 || bounds[3] <= 0 || columns.some(column => column.length !== rows || column.some(point => !point))) return;
  const [left, top, width, height] = bounds;
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return (x, y) => {
    const u = (x - left) / width * (columns.length - 1), v = (y - top) / height * (rows - 1);
    const col = Math.max(0, Math.min(columns.length - 2, Math.floor(u)));
    const row = Math.max(0, Math.min(rows - 2, Math.floor(v)));
    const a = columns[col][row]!, b = columns[col + 1][row]!;
    const c = columns[col][row + 1]!, d = columns[col + 1][row + 1]!;
    return [mix(mix(a[0], b[0], u - col), mix(c[0], d[0], u - col), v - row),
      mix(mix(a[1], b[1], u - col), mix(c[1], d[1], u - col), v - row)];
  };
}

function affine(node: LegacyNode, unitX = 1, unitY = 1): Transform {
  const x = numeric(node, 'origin.x'), y = numeric(node, 'origin.y');
  const sx = numeric(node, 'scaleX', 1), sy = numeric(node, 'scaleY', 1);
  const angle = numeric(node, 'rotate') * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  return (u, v) => [x + (u * sx * c - v * sy * s) / unitX, y + (u * sx * s + v * sy * c) / unitY];
}

type Deformer = { parent: string; form: LegacyNode; isWarp: boolean; transform?: Transform; chain?: Transform[] };

function applyTransforms(transforms: Transform[], x: number, y: number): Point {
  for (const transform of transforms) [x, y] = transform(x, y);
  return [x, y];
}

function transformChain(deformers: ReadonlyMap<string, Deformer>, id: string,
  visiting = new Set<string>()): Transform[] | undefined {
  const entry = deformers.get(id);
  if (!entry) return [];
  if (visiting.has(id) || visiting.size >= 64) return;
  if (entry.chain) return entry.chain;
  visiting.add(id);
  const ancestors = transformChain(deformers, entry.parent, visiting);
  visiting.delete(id);
  if (!ancestors || ancestors.length + visiting.size >= 64) return;
  if (!entry.transform) {
    if (entry.isWarp) return;
    let unitX = 1, unitY = 1;
    if (deformers.get(entry.parent)?.isWarp) {
      // A rotation deformer takes canvas-unit offsets. Its warp parent expects local grid coordinates.
      const x = numeric(entry.form, 'origin.x'), y = numeric(entry.form, 'origin.y');
      const step = .001;
      const [ox, oy] = applyTransforms(ancestors, x, y);
      const [xx, xy] = applyTransforms(ancestors, x + step, y);
      const [yx, yy] = applyTransforms(ancestors, x, y + step);
      unitX = Math.hypot(xx - ox, xy - oy) / step;
      unitY = Math.hypot(yx - ox, yy - oy) / step;
    }
    entry.transform = affine(entry.form,
      Number.isFinite(unitX) && unitX > .00001 ? unitX : 1,
      Number.isFinite(unitY) && unitY > .00001 ? unitY : 1);
  }
  entry.chain = [entry.transform, ...ancestors];
  return entry.chain;
}

export function legacyMeshes(model: LegacyNode, resolve: Resolve) {
  const parameters = field(field(model, 'paramDefSet'), 'paramDefList')?.children ?? [];
  const defaults = new Map(parameters.map(entry => {
    const parameter = resolve(entry);
    return [text(parameter, 'id'), numeric(parameter, 'defaultValue')];
  }));
  const parts = (field(model, 'partsList')?.children ?? []).map(resolve).filter(part => part !== undefined);
  const deformers = new Map<string, Deformer>();
  for (const part of parts) {
    for (const entry of field(part, 'baseCreator')?.children ?? []) {
      const meta = base(resolve(entry));
      const id = text(meta, 'createID');
      const form = pivots(field(meta, 'pivots')?.children[0], defaults, resolve);
      if (!id || !form) continue;
      const isWarp = form.tag === 'BDTransformCreatorEnt';
      if (isWarp || form.tag === 'BDAffineCreatorEnt') {
        deformers.set(id, { parent: text(meta, 'targetBaseID'), form, isWarp, transform: isWarp ? warp(form) : undefined });
      }
    }
  }
  const meshes: Mesh[] = [];
  let triangles = 0;
  for (const part of parts) {
    if (text(part, 'partsVisible') === 'false' || text(part, 'isSketch') === 'true') continue;
    const hidden = new Set((field(part, 'invisibleID')?.children ?? []).map(entry => resolve(entry)?.text));
    for (const entry of field(part, 'drawData')?.children ?? []) {
      const creator = resolve(entry);
      if (!creator || hidden.has(text(creator, 'drawDataID'))) continue;
      const mesh = pivots(field(creator, 'pivots')?.children[0], defaults, resolve);
      const meta = base(mesh);
      const texture = resolve(field(mesh, 'srcTextureImage'));
      const path = text(resolve(field(texture, 'image')), 'path');
      const src = field(mesh, 'srcMapping'), dst = field(mesh, 'dstMapping');
      const points = field(dst, 'f_points')?.numbers;
      const uvs = field(src, 'f_points')?.numbers;
      const indices = field(dst, 'i_polygons')?.numbers ?? field(src, 'i_polygons')?.numbers;
      if (!path || !points || !uvs || points.length !== uvs.length || !indices || indices.length % 3) continue;
      if ((triangles += indices.length / 3) > 100000) throw Error('too-large');
      const transforms = transformChain(deformers, text(meta, 'targetBaseDataID'));
      if (!transforms) continue;
      const positions: number[] = [];
      for (let i = 0; i + 1 < points.length; i += 2) {
        const [x, y] = applyTransforms(transforms, points[i], points[i + 1]);
        positions.push(x, y);
      }
      if (positions.every(Number.isFinite) && uvs.every(Number.isFinite) &&
          indices.every(index => Number.isInteger(index) && index >= 0 && index * 2 + 1 < positions.length)) {
        meshes.push({ path, order: numeric(meta, 'drawOrder', 500), opacity: numeric(meta, 'opacity', 1),
          positions, uvs, indices });
      }
    }
  }
  return meshes.sort((a, b) => a.order - b.order);
}
