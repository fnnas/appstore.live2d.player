import { localize, msg } from '../../i18n';
import { field, number, readProjectXml, value } from '../caff/archive';
import { coordinates, paintProjectMeshes } from '../mesh-preview/paint';

export async function showPartProject(bytes: ArrayBuffer, target: HTMLDivElement, signal: AbortSignal) {
  const project = await readProjectXml(bytes);
  const exportData = project.resolve(project.root.querySelector('main > PartExportData') ?? undefined);
  if (!exportData) throw Error('invalid-project');
  const meshes = project.root.getElementsByTagName('CArtMeshSource');
  if (meshes.length > 4096) throw Error('too-large');
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const mesh of meshes) {
    const points = coordinates(mesh, 'positions');
    for (let i = 0; i + 1 < points.length; i += 2) {
      if (!Number.isFinite(points[i]) || !Number.isFinite(points[i + 1])) continue;
      left = Math.min(left, points[i]);
      top = Math.min(top, points[i + 1]);
      right = Math.max(right, points[i]);
      bottom = Math.max(bottom, points[i + 1]);
    }
  }
  if (right > left && bottom > top) {
    const image = document.createElement('div');
    image.className = 'project-image';
    await paintProjectMeshes(project, { left, top, width: right - left, height: bottom - top }, image, signal);
    target.append(image);
  }
  const parameters = project.root.getElementsByTagName('CParameterSource');
  if (parameters.length > 4096) throw Error('too-large');
  const entries = document.createElement('ul');
  entries.className = 'project-tree';
  for (const parameter of parameters) {
    const id = field(parameter, 'id')?.getAttribute('idstr');
    if (!id) continue;
    const item = document.createElement('li');
    item.textContent = `${value(parameter, 'name') || id} · ${id} · ${number(parameter, 'defaultValue')} [${number(parameter, 'minValue')}, ${number(parameter, 'maxValue')}]`;
    entries.append(item);
  }
  if (entries.childElementCount) {
    const title = document.createElement('h3');
    localize(title, msg('parameters'));
    target.append(title, entries);
  }
  if (!target.childElementCount) throw Error('invalid-project');
}
