import { remoteName, resolveRemote } from '../../remote.mjs';
import { parseModel } from '../../model.mjs';

// Some exports ship only geometry, numbered atlases and a physics sidecar.
export async function standaloneModel(url, probe) {
  const filename = remoteName(url);
  const legacy = /\.moc(?:\.bytes)?$/i.test(filename);
  const stem = filename.replace(/\.moc3?(?:\.bytes)?$/i, '');
  if (!stem || /[/\\]/.test(stem)) return null;
  const base = encodeURIComponent(stem);
  const exists = async (relative, optional = false) => {
    try {
      await probe(new URL(relative, url).href);
      return true;
    } catch (error) {
      if (error.code === 'remote-missing' || (optional &&
          ['remote-probe-unsupported', 'remote-fetch', 'remote-timeout'].includes(error.code))) return false;
      throw error;
    }
  };
  const folders = [1024, 2048, 4096, 512].map(size => base + '.' + size);
  folders.push('textures', '');
  for (const folder of folders) {
    const textures = [];
    for (let index = 0; index < 16; index++) {
      const texture = (folder ? folder + '/' : '') + `texture_${String(index).padStart(2, '0')}.png`;
      if (!await exists(texture)) break;
      textures.push(texture);
    }
    if (!textures.length) continue;
    if (!legacy) {
      const refs = { Moc: encodeURIComponent(filename), Textures: textures };
      for (const [field, suffix] of Object.entries({ Physics: 'physics3', Pose: 'pose3', DisplayInfo: 'cdi3',
        UserData: 'userdata3', MotionSync: 'motionsync3' })) {
        const name = base + '.' + suffix + '.json';
        if (await exists(name, true)) refs[field] = name;
      }
      const data = Buffer.from(JSON.stringify({ Version: 3, FileReferences: refs }));
      const manifest = new URL(base + '.model3.json', url).href;
      return { result: { data, url: manifest }, parsed: parseModel(data, manifest, { resolve: resolveRemote }) };
    }
    const physics = `${base}.physics`;
    const data = Buffer.from(JSON.stringify({ name: stem, model: encodeURIComponent(filename), textures,
      physics: await exists(physics, true) ? physics : undefined }));
    const manifest = new URL(`${base}.model.json`, url).href;
    return { result: { data, url: manifest }, parsed: parseModel(data, manifest, { resolve: resolveRemote }) };
  }
  return null;
}
