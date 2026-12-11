/** @param {{ width: number, height: number }} size */
export function rgbaTextureBytes({ width, height }) {
  let pixels = 0;
  while (width > 0 && height > 0) {
    pixels += width * height;
    if (width === 1 && height === 1) break;
    width = Math.max(1, Math.floor(width / 2));
    height = Math.max(1, Math.floor(height / 2));
  }
  return pixels * 4;
}

/** @param {{ width: number, height: number }[]} textureSizes */
export function countModelStatistics(model, textureSizes) {
  const textures = textureSizes.map((size, slot) => ({
    ...size, slot, bytes: rgbaTextureBytes(size), meshes: 0, triangles: 0
  }));
  const meshCount = model.getDrawableCount();
  const offscreens = model.getOffscreenCount?.() ?? 0;
  const drawableMasks = model.getDrawableMasks();
  const offscreenMasks = offscreens ? model.getOffscreenMasks() : [];
  const maskSources = new Set();
  const maskSets = new Set();
  const largest = [];
  let vertices = 0;
  let triangles = 0;
  let maskedMeshes = 0;
  let maskedOffscreens = 0;

  function recordMasks(masks) {
    if (!masks?.length) return false;
    const sources = [...new Set(masks)].sort((a, b) => a - b);
    maskSets.add(sources.join(','));
    for (const source of sources) maskSources.add(source);
    return true;
  }

  for (let index = 0; index < meshCount; index++) {
    const vertexCount = model.getDrawableVertexCount(index);
    const triangleCount = Math.floor(model.getDrawableVertexIndices(index).length / 3);
    const slot = model.getDrawableTextureIndex(index);
    vertices += vertexCount;
    triangles += triangleCount;
    if (textures[slot]) {
      textures[slot].meshes++;
      textures[slot].triangles += triangleCount;
    }
    if (recordMasks(drawableMasks[index])) maskedMeshes++;
    if (!triangleCount) continue;
    const mesh = {
      id: String(model.getDrawableId(index).getString()), vertices: vertexCount, triangles: triangleCount,
      part: model.getDrawableParentPartIndex(index)
    };
    largest.push(mesh);
  }

  for (let index = 0; index < offscreens; index++) {
    if (recordMasks(offscreenMasks[index])) maskedOffscreens++;
  }
  largest.sort((left, right) => right.triangles - left.triangles || right.vertices - left.vertices);
  return {
    parameters: model.getParameterCount(), parts: model.getPartCount(),
    meshes: meshCount, vertices, triangles, offscreens, maskedMeshes, maskedOffscreens,
    maskSources: maskSources.size, maskSets: maskSets.size,
    textureBytes: textures.reduce((total, texture) => total + texture.bytes, 0),
    textures, largest: largest.slice(0, 8)
  };
}
