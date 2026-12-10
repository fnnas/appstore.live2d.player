import { field, number, readProjectXml } from '../caff/archive';
import { paintProjectMeshes } from '../mesh-preview/paint';

export async function showProjectModel(bytes: ArrayBuffer, viewport: HTMLDivElement, signal: AbortSignal) {
  const project = await readProjectXml(bytes);
  const model = project.resolve(project.root.querySelector('main > CModelSource') ?? undefined);
  const canvas = field(model, 'canvas');
  await paintProjectMeshes(project, {
    left: 0, top: 0, width: number(canvas, 'pixelWidth'), height: number(canvas, 'pixelHeight')
  }, viewport, signal);
}
