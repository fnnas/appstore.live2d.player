import { showProjectModel } from './cmo3/view';

const dialog = document.querySelector<HTMLDialogElement>('#project-viewer')!;
const content = document.querySelector<HTMLDivElement>('#project-content')!;
const title = document.querySelector<HTMLElement>('#project-title')!;

dialog.addEventListener('close', () => {
  if (!dialog.open) content.replaceChildren();
});

export async function openProjectViewer(filename: string, bytes: ArrayBuffer, signal: AbortSignal) {
  const viewport = document.createElement('div');
  if (/\.can3$/i.test(filename)) {
    const { showAnimation } = await import('./can3/view');
    await showAnimation(bytes, viewport, signal);
  } else {
    viewport.className = 'project-image';
    await showProjectModel(bytes, viewport, signal);
  }
  signal.throwIfAborted();
  title.textContent = filename;
  content.replaceChildren(viewport);
  if (!dialog.open) dialog.showModal();
}
