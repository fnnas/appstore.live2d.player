import { field, number, type readProjectXml, value } from '../caff/archive';

export function coordinates(node: Element | undefined, key: string) {
  const list = value(node, key);
  if (!list || list.length > 800000) return [];
  return list.split(/\s+/).map(Number);
}

export function drawTriangle(ctx: CanvasRenderingContext2D, image: ImageBitmap, source: number[], target: number[]) {
  const [u0, v0, u1, v1, u2, v2] = source;
  const [x0, y0, x1, y1, x2, y2] = target;
  const du1 = u1 - u0, dv1 = v1 - v0, du2 = u2 - u0, dv2 = v2 - v0;
  const det = du1 * dv2 - du2 * dv1;
  if (Math.abs(det) < 0.00001) return;
  const a = ((x1 - x0) * dv2 - (x2 - x0) * dv1) / det;
  const c = (du1 * (x2 - x0) - du2 * (x1 - x0)) / det;
  const b = ((y1 - y0) * dv2 - (y2 - y0) * dv1) / det;
  const d = (du1 * (y2 - y0) - du2 * (y1 - y0)) / det;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, x0 - a * u0 - c * v0, y0 - b * u0 - d * v0);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}

type Project = Awaited<ReturnType<typeof readProjectXml>>;
type Bounds = { left: number; top: number; width: number; height: number };

export async function paintProjectMeshes({ archive, root, resolve }: Project, bounds: Bounds,
  viewport: HTMLDivElement, signal: AbortSignal) {
  const { left, top, width, height } = bounds;
  if (width < 1 || height < 1 || width > 100000 || height > 100000) throw Error('invalid-project');
  const scale = Math.min(1, 1400 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.dataset.projectImage = '';
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);
  const bitmaps = new Map<string, ImageBitmap>();
  let pixels = 0;
  async function texture(path: string) {
    const known = bitmaps.get(path);
    if (known) return known;
    const data = await archive.read(path, 24 * 1024 * 1024);
    if (data.length < 24) throw Error('invalid-project');
    const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (header.getBigUint64(0) !== 0x89504e470d0a1a0an) throw Error('invalid-project');
    const w = header.getUint32(16), h = header.getUint32(20);
    if (!w || !h || w > 8192 || h > 8192 || (pixels += w * h) > 64 * 1024 * 1024) throw Error('too-large');
    const image = await createImageBitmap(new Blob([data], { type: 'image/png' }));
    bitmaps.set(path, image);
    return image;
  }
  const parts = new Map<string, Element>();
  for (const part of root.getElementsByTagName('CPartSource')) {
    if (!part.children.length) continue;
    const guid = field(part, 'guid')?.getAttribute('xs.ref');
    if (guid) parts.set(guid, part);
  }
  function visible(node: Element | undefined) {
    for (let depth = 0; node && depth < 64; depth++) {
      if (value(node, 'isVisible') === 'false') return false;
      const parent = field(node, 'parentGuid')?.getAttribute('xs.ref');
      node = parent ? field(parts.get(parent), 'super') : undefined;
    }
    return !node;
  }
  const meshes = Array.from(root.getElementsByTagName('CArtMeshSource')).filter(mesh => mesh.children.length);
  if (meshes.length > 4096) throw Error('too-large');
  const layerRanks = new Map<string, number>();
  const visited = new Set<Element>();
  const rank = (part: Element, depth: number) => {
    if (depth >= 64 || visited.has(part)) return;
    visited.add(part);
    for (const child of Array.from(field(part, '_childGuids')?.children ?? [])) {
      const guid = child.getAttribute('xs.ref');
      if (!guid || layerRanks.has(guid)) continue;
      layerRanks.set(guid, layerRanks.size);
      const group = parts.get(guid);
      if (group) rank(group, depth + 1);
    }
  };
  for (const part of parts.values()) {
    if (field(part, 'id')?.getAttribute('idstr') === '__RootPart__') rank(part, 0);
  }
  const drawable = meshes.flatMap(mesh => {
    const info = field(mesh, 'super');
    if (!visible(field(info, 'super'))) return [];
    const form = field(resolve(field(mesh, 'keyforms')?.firstElementChild ?? undefined), 'super');
    const texture = resolve(field(mesh, 'texture'));
    const image = resolve(field(texture, 'srcImageResource'));
    const path = field(image, 'imageFileBuf')?.getAttribute('path');
    if (!path || !archive.has(path)) return [];
    const guid = field(info, 'guid')?.getAttribute('xs.ref') ?? '';
    return [{ mesh, path, order: number(form, 'drawOrder', 500), opacity: number(form, 'opacity', 1),
      rank: layerRanks.get(guid) ?? -1 }];
  }).sort((a, b) => a.order - b.order || b.rank - a.rank);
  let triangles = 0;
  try {
    for (const [meshIndex, { mesh, path, opacity }] of drawable.entries()) {
      if (meshIndex % 8 === 0) await new Promise(requestAnimationFrame);
      signal.throwIfAborted();
      const points = coordinates(mesh, 'positions');
      const uvs = coordinates(mesh, 'uvs');
      const indices = coordinates(mesh, 'indices');
      if (!points.length || points.length !== uvs.length || indices.length % 3 !== 0 ||
          points.some(n => !Number.isFinite(n)) || uvs.some(n => !Number.isFinite(n)) ||
          indices.some(n => !Number.isInteger(n) || n < 0 || n * 2 >= points.length)) continue;
      if ((triangles += indices.length / 3) > 100000) throw Error('too-large');
      const image = await texture(path);
      ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
      for (let i = 0; i < indices.length; i += 3) {
        const corners = indices.slice(i, i + 3).map(index => index * 2);
        drawTriangle(ctx, image, corners.flatMap(index => [uvs[index] * image.width, uvs[index + 1] * image.height]),
          corners.flatMap(index => [points[index], points[index + 1]]));
      }
    }
    if (!triangles) throw Error('invalid-project');
    viewport.append(canvas);
  } finally {
    for (const image of bitmaps.values()) image.close();
  }
}
