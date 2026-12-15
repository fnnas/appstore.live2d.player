import { projectFormat } from '../../app/formats/project/format.mjs';
import { localize, msg } from '../i18n';
import type { Scene } from './can3/animation';
import { modelPreview, type AnimationTarget } from './can3/model-preview';

const workspace = document.querySelector<HTMLElement>('.workspace')!;
const stage = document.querySelector<HTMLElement>('#project-stage-view')!;
const stageContent = document.querySelector<HTMLDivElement>('#project-stage-content')!;
const dock = document.querySelector<HTMLElement>('#project-dock')!;
const title = document.querySelector<HTMLElement>('#project-dock-title')!;
const content = document.querySelector<HTMLElement>('#project-dock-content')!;
let dispose: (() => void) | undefined;

export function clearProjectStage() {
  dispose?.();
  dispose = undefined;
  stage.hidden = dock.hidden = true;
  workspace.removeAttribute('data-project-view');
  stageContent.replaceChildren();
  content.replaceChildren();
}

function showDock(filename: string, view: HTMLDivElement, close = true) {
  title.textContent = filename;
  dock.querySelector<HTMLButtonElement>('#project-dock-close')!.hidden = !close;
  content.replaceChildren(view);
  dock.hidden = false;
}

function showMain(view: HTMLElement, image = false) {
  workspace.setAttribute('data-project-view', '');
  stage.toggleAttribute('data-image', image);
  stageContent.replaceChildren(view);
  stageContent.scrollTop = 0;
  stage.hidden = false;
}

function documentView() {
  const view = document.createElement('div');
  view.className = 'project-document';
  return view;
}

export async function prepareProjectDocument(filename: string, bytes: ArrayBuffer, signal: AbortSignal,
  expression?: (legacy: boolean, ids: string[]) => (() => void) | undefined) {
  const view = documentView();
  let release: (() => void) | undefined;
  switch (projectFormat(filename)) {
    case 'cmo3': {
      const { showProjectModel } = await import('./cmo3/view');
      await showProjectModel(bytes, view, signal);
      break;
    }
    case 'cmox': {
      const { showLegacyModel } = await import('./cmox/view');
      release = await showLegacyModel(bytes, view, signal);
      break;
    }
    case 'cmp3': {
      const { showPartProject } = await import('./cmp3/view');
      await showPartProject(bytes, view, signal);
      break;
    }
    case 'sidecar': {
      const { showSidecar } = await import('./sidecar/view');
      showSidecar(filename, bytes, view, expression);
      break;
    }
    case 'paramctrl3': {
      const { showParameterController } = await import('./paramctrl3/view');
      showParameterController(bytes, view);
      break;
    }
    case 'motion3': {
      const { readMotionFile } = await import('./motion3/file');
      const { showMotionFile } = await import('../motion-curves/file-view');
      release = showMotionFile(readMotionFile(bytes), view);
      break;
    }
    case 'mtn': {
      const { legacyMotion } = await import('./cubism2/animation');
      const { showMotionFile } = await import('../motion-curves/file-view');
      release = showMotionFile(legacyMotion(bytes, {}), view);
      break;
    }
    case 'physics3': {
      const { createPhysicsFileView } = await import('./physics3/view');
      const heading = document.createElement('h2');
      localize(heading, msg('physicsConfiguration'));
      view.append(heading, createPhysicsFileView(bytes));
      break;
    }
    default: throw Error('invalid-project');
  }
  if (signal.aborted) {
    release?.();
    signal.throwIfAborted();
  }
  return () => {
    const preview = view.querySelector('canvas[data-project-image]');
    if (preview) {
      const wrapper = preview.parentElement;
      showMain(preview, true);
      if (wrapper !== view && wrapper?.classList.contains('project-image') && !wrapper.childElementCount) wrapper.remove();
      if (view.childElementCount) showDock(filename, view, false);
    } else showMain(view);
    dispose = release;
  };
}

export async function prepareProjectTimeline(filename: string, scenes: Scene[], signal: AbortSignal) {
  const { showTimeline } = await import('./can3/view');
  signal.throwIfAborted();
  return (actor?: AnimationTarget, modelFile?: string, staticPreview = false) => {
    const candidate = actor && modelPreview(actor, modelFile);
    const preview = candidate && scenes.some(scene => scene.tracks.some(candidate.matches)) ? candidate : undefined;
    if (modelFile && !preview) return false;
    const view = documentView();
    const disposeDocument = dispose;
    const stopTimeline = showTimeline(scenes, view, preview, Boolean(modelFile));
    dispose = () => {
      stopTimeline();
      disposeDocument?.();
    };
    if (preview || staticPreview) {
      if (staticPreview && !dock.hidden && content.firstElementChild) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = title.textContent;
        details.append(summary, content.firstElementChild);
        view.append(details);
      }
      showDock(filename, view, !staticPreview);
    } else showMain(view);
    return Boolean(preview);
  };
}

export async function readProjectTimeline(filename: string, bytes: ArrayBuffer) {
  switch (projectFormat(filename)) {
    case 'can3': {
      const { readAnimation } = await import('./can3/animation');
      return readAnimation(bytes);
    }
    case 'canx': {
      const { readLegacyAnimation } = await import('./canx/animation');
      return readLegacyAnimation(bytes);
    }
    case 'ctmp3': {
      const { readAnimationTemplate } = await import('./ctmp3/animation');
      return readAnimationTemplate(bytes, filename);
    }
    default: return undefined;
  }
}
