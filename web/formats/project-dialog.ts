import { projectFormat } from '../../app/formats/project/format.mjs';

const dialog = document.querySelector<HTMLDialogElement>('#project-viewer')!;
const content = document.querySelector<HTMLDivElement>('#project-content')!;
const title = document.querySelector<HTMLElement>('#project-title')!;

dialog.addEventListener('close', () => {
  if (!dialog.open) content.replaceChildren();
});

export async function openProjectViewer(filename: string, bytes: ArrayBuffer, signal: AbortSignal) {
  const viewport = document.createElement('div');
  const format = projectFormat(filename);
  if (format === 'paramctrl3') {
    const { showParameterController } = await import('./paramctrl3/view');
    showParameterController(bytes, viewport);
  } else if (format === 'can3') {
    const { showAnimation } = await import('./can3/view');
    await showAnimation(bytes, viewport, signal);
  } else if (format === 'cmp3') {
    const { showPartProject } = await import('./cmp3/view');
    await showPartProject(bytes, viewport, signal);
  } else {
    const { showProjectModel } = await import('./cmo3/view');
    viewport.className = 'project-image';
    await showProjectModel(bytes, viewport, signal);
  }
  signal.throwIfAborted();
  title.textContent = filename;
  content.replaceChildren(viewport);
  if (!dialog.open) dialog.showModal();
}
