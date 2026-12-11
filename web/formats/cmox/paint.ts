import type { readLegacyArchive } from '../legacy-project/archive';
import type { legacyMeshes } from './geometry';
import { drawTriangle } from '../mesh-preview/paint';

export async function paintLegacyMeshes(meshes: ReturnType<typeof legacyMeshes>,
  archive: ReturnType<typeof readLegacyArchive>, width: number, height: number, signal: AbortSignal) {
  if (!meshes.length || width < 1 || height < 1 || width > 100000 || height > 100000) return;
  const scale = Math.min(1, 1000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.dataset.projectImage = '';
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(scale, scale);
  const images = new Map<string, ImageBitmap>();
  let pixels = 0;
  let drawn = false;
  try {
    for (const [index, mesh] of meshes.entries()) {
      if (index % 8 === 0) await new Promise(requestAnimationFrame);
      signal.throwIfAborted();
      if (mesh.opacity <= 0 || !archive.has(mesh.path)) continue;
      let image = images.get(mesh.path);
      if (!image) {
        const data = await archive.read(mesh.path, 24 * 1024 * 1024);
        if (data.length < 24) continue;
        const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
        if (header.getBigUint64(0) !== 0x89504e470d0a1a0an) continue;
        const w = header.getUint32(16), h = header.getUint32(20);
        if (!w || !h || w > 8192 || h > 8192 || (pixels += w * h) > 64 * 1024 * 1024) throw Error('too-large');
        image = await createImageBitmap(new Blob([data], { type: 'image/png' }));
        images.set(mesh.path, image);
      }
      ctx.globalAlpha = Math.min(1, mesh.opacity);
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const corners = [mesh.indices[i] * 2, mesh.indices[i + 1] * 2, mesh.indices[i + 2] * 2];
        const { positions, uvs } = mesh;
        drawTriangle(ctx, image,
          corners.flatMap(corner => [uvs[corner] * image.width, uvs[corner + 1] * image.height]),
          corners.flatMap(corner => [positions[corner], positions[corner + 1]]));
        drawn = true;
      }
    }
    return drawn ? canvas : undefined;
  } finally {
    for (const image of images.values()) image.close();
  }
}
