import { remoteName, resolveRemote } from '../../remote.mjs';
import { parseModel } from '../../model.mjs';

// Some Cubism 2 exports ship only geometry, numbered atlases and a physics sidecar.
export async function standaloneModel(url, probe) {
  const filename = remoteName(url);
  const stem = filename.slice(0, -4);
  if (!stem || /[/\\]/.test(stem)) return null;
  const base = encodeURIComponent(stem);
  const exists = async relative => {
    try {
      await probe(new URL(relative, url).href);
      return true;
    } catch (error) {
      if (error.code === 'remote-missing') return false;
      throw error;
    }
  };
  for (const size of [1024, 2048, 4096, 512]) {
    const textures = [];
    for (let index = 0; index < 16; index++) {
      const texture = `${base}.${size}/texture_${String(index).padStart(2, '0')}.png`;
      if (!await exists(texture)) break;
      textures.push(texture);
    }
    if (!textures.length) continue;
    const physics = `${base}.physics`;
    const data = Buffer.from(JSON.stringify({ name: stem, model: encodeURIComponent(filename), textures,
      physics: await exists(physics) ? physics : undefined }));
    const manifest = new URL(`${base}.model.json`, url).href;
    return { result: { data, url: manifest }, parsed: parseModel(data, manifest, { resolve: resolveRemote }) };
  }
  return null;
}
