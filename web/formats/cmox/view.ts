import { localize, msg } from '../../i18n';
import { field, numeric, readLegacyProject, text } from '../legacy-project/document';
import { legacyMeshes } from './geometry';
import { paintLegacyMeshes } from './paint';

export async function showLegacyModel(bytes: ArrayBuffer, target: HTMLDivElement, signal: AbortSignal) {
  const { archive, root, resolve } = await readLegacyProject(bytes);
  const model = root.children.find(node => node.tag === 'Model');
  if (!model) throw Error('invalid-project');
  const parts = field(model, 'partsList')?.children ?? [];
  const size = field(model, 'canvas');
  const width = numeric(size, 'width'), height = numeric(size, 'height');
  const preview = await paintLegacyMeshes(legacyMeshes(model, resolve), archive, width, height, signal);
  const textures = field(field(model, 'textureManager'), 'textureList') ??
    field(model, 'textureManager')?.children.find(node => node.children.some(child => child.tag === 'TextureImage'));
  const images = [...new Set((textures?.children ?? []).flatMap(node => {
    const file = text(resolve(field(resolve(node), 'image')), 'path');
    return file ? [file] : [];
  }))].slice(0, 32);
  const viewport = document.createElement('div');
  viewport.className = 'project-image project-textures';
  const urls: string[] = [];
  let texturePixels = 0;
  try {
    for (const file of images) {
      signal.throwIfAborted();
      if (!archive.has(file)) continue;
      const data = await archive.read(file, 24 * 1024 * 1024);
      if (data.length < 24) continue;
      const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (header.getBigUint64(0) !== 0x89504e470d0a1a0an) continue;
      const width = header.getUint32(16), height = header.getUint32(20);
      if (!width || !height || width > 8192 || height > 8192 || width * height > 32 * 1024 * 1024) continue;
      if (texturePixels + width * height > 64 * 1024 * 1024) break;
      texturePixels += width * height;
      const element = document.createElement('img');
      element.alt = file.split('/').at(-1) ?? file;
      element.loading = 'lazy';
      element.src = URL.createObjectURL(new Blob([data], { type: 'image/png' }));
      urls.push(element.src);
      viewport.append(element);
    }
    const details = document.createElement('output');
    details.textContent = `${width} × ${height} px`;
    const title = document.createElement('h3');
    localize(title, msg('parts'));
    const list = document.createElement('ul');
    list.className = 'project-tree';
    for (const part of parts.slice(0, 4096)) {
      const node = resolve(part);
      const id = text(node, 'partsID');
      if (!id) continue;
      const row = document.createElement('li');
      const name = text(node, 'localName');
      row.textContent = name ? `${name} · ${id}` : id;
      list.append(row);
    }
    if (preview) {
      const image = document.createElement('div');
      image.className = 'project-image';
      image.append(preview);
      target.append(image);
    }
    if (viewport.childElementCount) {
      const disclosure = document.createElement('details');
      const summary = document.createElement('summary');
      localize(summary, msg('textureAtlas'));
      disclosure.open = !preview;
      disclosure.append(summary, viewport);
      target.append(disclosure);
    }
    target.append(details, title, list);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  } catch (error) {
    urls.forEach(url => URL.revokeObjectURL(url));
    throw error;
  }
}
