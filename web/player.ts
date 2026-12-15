import { trackLoading, completeAsset, monitored } from './transfer';
import { motionList } from './motion-list';
import { createPlaylist } from './playlist';
import { idleEntries } from './motion-order';
import { createUrlHistory } from './url-history';
import { monitor } from './performance-overlay';
import { triggeredMotion } from '../app/formats/cubism2/triggers.mjs';
import { flickDirection, gestureGroup } from './gestures';
import { base, pickFolder, trim } from './auth';
import { drawScene, PlayerModel } from './renderer';
import { createControls } from './controls';
import { inspectResources, measurePreview } from './inspection';
import { summarizeAudio } from './audio-inspection';
import { createModelCheck } from './model-check/view';
import { describeModel, type ModelDefinition } from './model-comparison/definition';
import { createModelComparison } from './model-comparison/view';
import { countModelStatistics } from './model-statistics/count.mjs';
import { createModelStatistics } from './model-statistics/view';
import { createTapDiagnostics, type TapProgress } from './tap-diagnostics';
import { createAtlas } from './atlas';
import { cachePanel } from './cache-panel';
import { fetchCachedAsset } from './asset-cache';
import { loadCubism2 } from './formats/cubism2/runtime';
import { projectFormat } from '../app/formats/project/format.mjs';
import { clearProjectStage, prepareProjectDocument, prepareProjectTimeline, readProjectTimeline } from './formats/project-stage';
import { forProject, type ProjectAnimation, type ProjectBinding } from './formats/project-companions';
import { currentLocale, isMessageKey, localize, msg, t, useBrowserLocale, useSystemLocale, type Text } from './i18n';
import type { MessageKey } from './messages';

const ui = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = ui<HTMLCanvasElement>('canvas');
const hitboxOverlay = ui<HTMLCanvasElement>('hitbox-overlay');
const comparisonCanvas = ui<HTMLCanvasElement>('comparison-canvas');
const browser = ui<HTMLDialogElement>('browser');
const atlas = createAtlas();
let projectDocumentOpen = false;
let timelineOwner: PlayerModel | undefined;
class RequestError extends Error {
  constructor(code: string, readonly detail?: string) { super(code); }
}
function explain(error: unknown, fallback: MessageKey = 'previewFailed') {
  const code = error instanceof Error ? `error.${error.message}` : '';
  const key = isMessageKey(code) ? code : fallback;
  const detail = error instanceof RequestError ? error.detail : '';
  return detail ? () => t('errorWithDetail', { message: t(key), detail }) : msg(key);
}
async function api<T = any>(route: string, input?: string | RemoteSource | Record<string, string>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${base}/api/${route}`, input === undefined ? { signal } : {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(typeof input === 'string' ? { path: input } : input), signal
  });
  const result = await response.json();
  if (!response.ok) throw new RequestError(result.error, result.detail);
  return result;
}

let renderer: PlayerModel | null = null;
let loading: AbortController | null = null;
type RemoteSource = { url: string; allowPrivate: boolean };
type Source = string | RemoteSource;
type OpenMode = 'replace' | 'append';
type OpenRequest = { source: Source; mode: OpenMode };
type Actor = {
  model: PlayerModel; source: Source; runtimeSource?: string; session: string; lease: AbortController; display: any;
  label: string; pixels: number; remote: boolean;
  inspection: ReturnType<typeof inspectResources>;
  diagnostics: ReturnType<typeof measurePreview>;
  physicsFile?: ArrayBuffer;
  textures: ModelDefinition['textures'];
  motionRequest: number; expressionRequest: number; motion?: any; expression?: any;
};
const cast: Actor[] = [];
const audioChecks = new WeakSet<Actor>();
const savesInProgress = new WeakSet<Actor>();
const modelLimit = 8;
const scenePixelLimit = 96 * 1024 * 1024;
let selected: Actor | null = null;
let desired: OpenRequest | null = null;
let lastModelRequest: OpenRequest | null = null;
let importMode: OpenMode = 'replace';
let frame = 0, previous = 0, toastTimer = 0;
let lastDiagnostics = -Infinity;
let loadFolder: AbortController | null = null;
let panelOpen = false;
let graphicsLost = false;
let pointerMode: 'pan' | 'part' = 'pan';
const compareSaved = new Map<Actor, { zoom: number; panX: number; panY: number; paused: boolean; speed: number }>();
const comparing = () => compareSaved.size === 2;
const tapDiagnostics = createTapDiagnostics<Actor>();
const modelStatistics = createModelStatistics<Actor>(
  ({ model, textures }) => countModelStatistics(model.getModel(), textures),
  (actor, slot) => openAtlas(actor, slot),
  (actor, part) => {
    if (selected !== actor) return;
    const field = actor.model.getFields('parts')[part];
    if (field) panelControls.revealField('parts', field.id);
  }
);
const modelComparison = createModelComparison<Actor>(
  ({ model, inspection, textures }) => describeModel(model, inspection.inventory(), textures),
  (actor, kind, id) => {
    if (!cast.includes(actor) || !comparing()) return;
    selectActor(actor);
    setPanel(true);
    panelControls.revealField(kind, id);
  }
);
const modelCheck = createModelCheck<Actor>(actor => {
  const { model, session, inspection } = actor;
  return {
    name: actor.label, legacy: Boolean(model.spec.legacy), assets: inspection.inventory(),
    parameters: new Set(model.getFields('parameters').map(field => String(field.id))),
    parts: new Set(model.getFields('parts').map(field => String(field.id))),
    hitAreas: model.spec.hitAreas, validHitAreas: model.validHitboxIds, invalidReferences: model.spec.invalidReferences,
    contentError: id => inspection.contentError(id),
    probe: async (asset, signal) => {
      const response = await fetch(`${base}/api/preview/${session}/check/${asset.id}`, { signal });
      if (response.status === 204) return undefined;
      const result = await response.json().catch(() => ({}));
      return result.error ?? 'internal';
    },
    open: (asset, signal) => resource(session, asset.id, signal, inspection.cacheKey(asset.id))
  };
}, toast);
cachePanel(() => new Set(selected?.inspection.inventory().filter(asset => asset.cacheKey)
  .map(asset => `${base}/api/asset/${asset.cacheKey}`)));
const playlist = createPlaylist<Actor>((entry, actor) => playMotion(entry, actor, false, undefined, true), playIdle);
const panelControls = createControls({
  stage: ui('stage'), canvas, toast,
  isPreviewVisible: () => !projectDocumentOpen,
  inspectAudio: () => { if (selected) void checkActorAudio(selected); },
  selectIdle: () => playIdle(),
  clearMotionSelection: () => {
    if (!selected) return;
    playlist.cancel(selected);
    selected.motionRequest++;
    tapDiagnostics.interrupt(selected);
    selected.motion = undefined;
    highlight('motions');
  },
  paintScene: () => paintScene(0, false),
  sceneSize: () => cast.length
});

function paintScene(delta: number, debug = true, probe?: { model: PlayerModel; part: number }) {
  if (comparing() && !probe) {
    const left = cast[0].model, right = cast[1].model;
    const leader = selected?.model;
    if (leader && ui<HTMLInputElement>('compare-synchronized').checked && delta > 0) {
      const other = leader === left ? right : left;
      other.zoom = leader.zoom;
      other.panX = leader.panX;
      other.panY = leader.panY;
      if (leader.track && other.track && !leader.previewPose && !other.previewPose) {
        other.track.time = Math.min(leader.track.time, other.track.duration);
        other.paused = leader.paused || leader.track.time >= other.track.duration;
        other.speed = leader.speed;
      }
    }
    left.resize();
    const { width, height } = canvas;
    if (comparisonCanvas.width !== width) comparisonCanvas.width = width;
    if (comparisonCanvas.height !== height) comparisonCanvas.height = height;
    const context = comparisonCanvas.getContext('2d')!;
    const half = Math.floor(width / 2);
    context.clearRect(0, 0, width, height);
    if (half > 0) {
      for (const [index, model] of [left, right].entries()) {
        drawScene([model], delta, hitboxOverlay, debug, undefined, .5);
        const sourceLeft = Math.floor((width - half) / 2);
        context.drawImage(canvas, sourceLeft, 0, half, height, index * half, 0, half, height);
        if (!hitboxOverlay.hidden) {
          context.drawImage(hitboxOverlay, sourceLeft, 0, half, height, index * half, 0, half, height);
        }
      }
    }
    return comparisonCanvas;
  }
  drawScene(cast.map(actor => actor.model), delta, hitboxOverlay, debug, probe);
  return canvas;
}

function setComparison(active: boolean) {
  if (active && cast.length !== 2) return;
  if (active && !comparing()) {
    for (const actor of cast) {
      const { zoom, panX, panY, paused, speed } = actor.model;
      compareSaved.set(actor, { zoom, panX, panY, paused, speed });
      actor.model.zoom = 1;
      actor.model.panX = actor.model.panY = 0;
    }
  } else if (!active && comparing()) {
    for (const [actor, state] of compareSaved) Object.assign(actor.model, state);
    compareSaved.clear();
  }
  comparisonCanvas.hidden = !active;
  ui('comparison-labels').hidden = !active;
  ui('compare-link').hidden = !active;
  ui('compare-differences').hidden = !active;
  if (!active) modelComparison.close();
  ui('stage').toggleAttribute('data-comparing', active);
  ui('compare-models').setAttribute('aria-pressed', String(active));
}

function renderRoster() {
  if (comparing() && cast.length !== 2) setComparison(false);
  ui('compare-models').hidden = cast.length !== 2;
  if (comparing()) {
    ui('comparison-labels').querySelectorAll('span').forEach((label, index) => {
      label.textContent = cast[index].label;
    });
  }
  const actors = ui('scene-cast');
  actors.replaceChildren();
  for (const actor of cast) {
    const item = button(actor.label, () => selectActor(actor));
    item.setAttribute('aria-pressed', String(actor === selected));
    item.classList.toggle('is-hidden', !actor.model.visible);
    localize(item, actor.model.visible ? actor.label : msg('hiddenCharacter', { name: actor.label }), 'title');
    actors.append(item);
  }
  const index = selected ? cast.indexOf(selected) : -1;
  ui<HTMLButtonElement>('send-back').disabled = index <= 0;
  ui<HTMLButtonElement>('bring-forward').disabled = index < 0 || index === cast.length - 1;
  localize(ui('toggle-character'), msg(selected?.model.visible ? 'hide' : 'show'));
  ui('scene-dock').hidden = !cast.length;
  ui('append-model').hidden = !cast.length;
  ui<HTMLButtonElement>('append-model').disabled = cast.length >= modelLimit;
}

let clearMotionList: (() => void) | undefined;
function selectActor(actor: Actor | null) {
  clearMotionList?.();
  if (selected) selected.inspection.fragment.append(...ui('inspect-assets').childNodes);
  if (selected !== actor && renderer && !renderer.disposed) renderer.lookAt(renderer.panX, renderer.panY);
  selected = actor;
  renderer = actor?.model ?? null;
  playlist.bind(actor);
  modelCheck.select(actor);
  tapDiagnostics.select(actor);
  modelStatistics.select(actor);
  updatePhysicsButton(actor);
  ui<HTMLInputElement>('motion-file').accept = renderer?.spec.legacy ? '.mtn' : '.motion3.json';
  enablePartPicking(renderer);
  panelControls.bind(renderer, actor?.display);
  if (actor) {
    refreshAudioStatus(actor);
    ui('inspect-assets').replaceChildren(actor.inspection.fragment);
    actor.inspection.refresh();
    showDiagnostics(actor);
    const hitboxStatus = ui('inspect-hitboxes');
    hitboxStatus.replaceChildren();
    const validIds = actor.model.validHitboxIds;
    const areas = actor.model.spec.hitAreas as { id: string; name: string }[];
    const labels = areas.length ? areas.map(({ name, id }) =>
      () => `${name || id} · ${id} · ${t(validIds.has(id) ? 'resourceReady' : 'hitboxNoDrawables')}`) : [msg('hitboxNoAreas')];
    for (const label of labels) {
      const row = document.createElement('p');
      localize(row, label);
      hitboxStatus.append(row);
    }
    drawControls(actor);
    ui('model-name').textContent = actor.label;
  }
  if (timelineOwner && timelineOwner !== renderer) clearStageProject();
  ui('model-name').hidden = !actor && !projectDocumentOpen;
  ui('stage-tools').hidden = !actor;
  ui<HTMLButtonElement>('controls').disabled = !actor;
  updateSaveButton();
  setPanel(panelOpen);
  renderRoster();
}

function releaseActor(actor: Actor) {
  playlist.cancel(actor);
  if (compareSaved.has(actor)) setComparison(false);
  actor.lease.abort();
  panelControls.resetAudio(actor.model);
  actor.model.dispose();
  releaseSession(actor.session);
}

function releaseSession(id: string) {
  void fetch(`${base}/api/preview/${id}`, { method: 'DELETE', keepalive: true }).catch(() => {});
}

function arrange(delta: number) {
  if (!selected) return;
  const from = cast.indexOf(selected), to = from + delta;
  if (to < 0 || to >= cast.length) return;
  [cast[from], cast[to]] = [cast[to], cast[from]];
  renderRoster();
}

async function followPlatform() {
  const root = document.documentElement;
  const browserTheme = matchMedia('(prefers-color-scheme: dark)');
  let hostTheme: 'light' | 'dark' | undefined;
  function paint() {
    root.dataset.theme = hostTheme ?? (browserTheme.matches ? 'dark' : 'light');
  }
  function setTheme(theme: unknown) {
    if (theme === 'light' || theme === 'dark') {
      hostTheme = theme;
      paint();
    }
  }
  paint();
  browserTheme.addEventListener('change', paint);
  try { await trim.ready(); }
  catch { return; }
  if (trim.isStandaloneWeb) return;
  let receivedLanguage = false;
  if (trim.isWeb) {
    void trim.$on('os/theme', setTheme).catch(() => {});
    void trim.$on('os/language', language => {
      if (useSystemLocale(language)) receivedLanguage = true;
    }).catch(() => {});
  }
  void trim.getPlatformConfig().then(config => {
    if (!hostTheme) setTheme(config?.theme);
    if (!receivedLanguage) {
      const platform = config as (typeof config & { systemLanguage?: string }) | undefined;
      useSystemLocale(platform?.language) || useSystemLocale(platform?.systemLanguage);
    }
  }).catch(() => {});
}

function toast(text: Text) {
  const element = ui('toast');
  localize(element, text);
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { element.hidden = true; }, 6500);
}
function status(title: MessageKey, text: Text, canPick = true, canRetry = false) {
  ui('empty').hidden = false;
  localize(ui('empty-title'), msg(title));
  localize(ui('empty-message'), text);
  ui('choose').hidden = !canPick;
  ui('choose-url').hidden = !canPick;
  ui('retry').hidden = !canRetry;
  ui('alternate-grant').hidden = true;
  localize(ui('choose'), msg('chooseModel'));
  ui('choose').dataset.grant = 'false';
  localize(ui('choose-url'), msg('enterUrl'));
}
function setPanel(open: boolean) {
  panelOpen = open;
  ui('panel').hidden = !open || !renderer || projectDocumentOpen;
  ui('controls').setAttribute('aria-expanded', String(!ui('panel').hidden));
  if (selected && !ui('panel').hidden && (!ui('interaction-pane').hidden || !ui('inspect-pane').hidden)) {
    void checkActorAudio(selected);
  }
}
function stop() {
  clearStageProject();
  cancelAnimationFrame(frame);
  monitor.reset();
  previous = 0;
  pointers.clear();
  pointerSide = undefined;
  canvas.classList.remove('dragging');
  const gl = cast[0]?.model.gl;
  for (const actor of cast.splice(0)) releaseActor(actor);
  selectActor(null);
  hitboxOverlay.hidden = true;
  if (gl && !gl.isContextLost()) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  ui('toast').hidden = true;
  importNotice();
}

function clearStageProject() {
  clearProjectStage();
  if (projectDocumentOpen) {
    projectDocumentOpen = false;
    ui('model-name').hidden = !selected;
    if (selected) ui('model-name').textContent = selected.label;
    ui<HTMLButtonElement>('controls').disabled = !selected;
    setPanel(panelOpen);
    panelControls.syncPlayback();
  }
  timelineOwner = undefined;
}

function stopForGraphics() {
  if (selected) {
    lastModelRequest = { source: selected.source, mode: 'replace' };
  }
  desired = lastModelRequest;
  stop();
}

function importNotice(text?: Text, authorization = false) {
  ui('import-status').hidden = !text;
  localize(ui('import-message'), text ?? '');
  ui('fix-access').hidden = !authorization;
  ui('pick-access').hidden = !authorization;
}
let renderInterval = 0, deadline = 0;
ui<HTMLSelectElement>('fps-limit').onchange = event => {
  const rate = Number((event.target as HTMLSelectElement).value);
  renderInterval = rate ? 1000 / rate : 0;
  deadline = 0;
};
ui<HTMLSelectElement>('render-scale').onchange = event => {
  PlayerModel.renderScale = Number((event.target as HTMLSelectElement).value);
};
function animate(time: number) {
  if (!renderer) return;
  try {
    if (projectDocumentOpen || document.hidden) {
      previous = deadline = 0;
      frame = requestAnimationFrame(animate);
      return;
    }
    if (renderInterval && previous && time + 0.5 < deadline) {
      frame = requestAnimationFrame(animate);
      return;
    }
    deadline = (deadline && time - deadline < renderInterval ? deadline : time) + renderInterval;
    const started = monitor.enabled ? performance.now() : 0;
    paintScene(previous ? Math.min(time - previous, Math.max(50, renderInterval + 20)) / 1000 : 1 / 60);
    if (started) monitor.sample(time, performance.now() - started, cast);
    if (!document.hidden) {
      for (const actor of cast) {
        if (timelineOwner !== actor.model) playlist.tick(actor, time);
        if (actor.model.visible) actor.diagnostics.frame(performance.now(), previous ? time - previous : 0, actor.model.shadersReady);
      }
      if (selected && time - lastDiagnostics >= 500 && !ui('inspect-pane').hidden) {
        showDiagnostics(selected);
        lastDiagnostics = time;
      }
    }
    panelControls.tick(time);
    previous = time;
    frame = requestAnimationFrame(animate);
  } catch {
    loading?.abort();
    stopForGraphics();
    status('renderStopped', msg('renderFailed'), true, Boolean(desired));
  }
}
function showDiagnostics(actor: Actor) {
  const stats = actor.diagnostics;
  const labels: [MessageKey, number | undefined][] = [
    ['manifestTime', stats.manifest], ['textureDecodeTime', stats.decode], ['textureUploadTime', stats.upload],
    ['firstFrameTime', stats.firstFrame]
  ];
  localize(ui('load-metrics'), () => labels.map(([key, milliseconds]) =>
    `${t(key)} ${milliseconds === undefined ? '…' : `${Math.round(milliseconds)} ms`}`).join(' · '));
  const { average, slow } = stats.frames();
  localize(ui('frame-metrics'), msg('frameSummary', { time: average.toFixed(1), slow: String(slow) }));
}
async function resource(id: string, asset: number, signal: AbortSignal, cacheKey?: string) {
  const response = cacheKey
    ? await fetchCachedAsset(`${base}/api/asset/${cacheKey}`, id, signal)
    : monitored(await fetch(`${base}/api/preview/${id}/asset/${asset}`, { signal }), signal);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new RequestError(error.error ?? (response.status === 404 ? 'missing-file' : 'internal'), error.detail);
  }
  return response;
}
async function loadAsset<T>(id: string, asset: number, signal: AbortSignal,
  inspect: Actor['inspection'], read: (response: Response) => Promise<T>) {
  inspect.update(asset, 'resourceLoading');
  const start = performance.now();
  try {
    const request = async () => read(await resource(id, asset, signal, inspect.cacheKey(asset)));
    const data = await request().catch(async error => {
      if (signal.aborted || !(error instanceof TypeError || (error instanceof RequestError &&
          ['busy', 'remote-fetch', 'remote-timeout'].includes(error.message)))) throw error;
      await new Promise(resolve => setTimeout(resolve, 400));
      signal.throwIfAborted();
      return request();
    });
    const bytes = data instanceof Blob ? data.size : data instanceof ArrayBuffer ? data.byteLength : undefined;
    inspect.record(asset, { bytes, request: performance.now() - start });
    inspect.update(asset, 'resourceLoaded');
    return data;
  } catch (error) {
    if (!signal.aborted) inspect.update(asset, undefined, error instanceof RequestError ? error.message : 'internal');
    throw error;
  } finally {
    completeAsset(signal);
  }
}
function refreshAudioStatus(actor: Actor) {
  if (actor !== selected) return;
  const invalidSound = actor.model.spec.motions.some((group: any) => group.entries.some((entry: any) => entry.invalidSound));
  const { available, reason } = summarizeAudio(actor.inspection.audioAssets(), invalidSound);
  panelControls.audioStatus(available, reason);
}

async function checkActorAudio(actor: Actor) {
  if (!actor.remote || audioChecks.has(actor)) return;
  const pending = actor.inspection.audioAssets().filter(asset => !asset.state && !asset.error);
  if (!pending.length) return;
  audioChecks.add(actor);
  const { signal } = actor.lease;
  try {
    for (const asset of pending) {
      try {
        const res = await fetch(`${base}/api/preview/${actor.session}/audio/${asset.id}`, { signal });
        if (res.status === 429 || res.status === 410) break;
        const code = res.status === 204 ? undefined : (await res.json().catch(() => ({}))).error ?? 'internal';
        actor.inspection.audioChecked(asset.id, code);
      } catch {
        if (signal.aborted) break;
        actor.inspection.audioChecked(asset.id, 'remote-fetch');
      }
      refreshAudioStatus(actor);
    }
  } finally {
    audioChecks.delete(actor);
  }
}

const buffer = (id: string, asset: number, signal: AbortSignal, inspect: Actor['inspection']) =>
  loadAsset(id, asset, signal, inspect, response => response.arrayBuffer());

async function readProject(file: Source, signal: AbortSignal) {
  const response = await fetch(`${base}/api/project`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(typeof file === 'string' ? { path: file } : file), signal
  });
  if (!response.ok) {
    const error = await response.json();
    throw new RequestError(error.error, error.detail);
  }
  return response.arrayBuffer();
}

function showProjectDocument(filename: string) {
  projectDocumentOpen = true;
  pointers.clear();
  pointerSide = undefined;
  canvas.classList.remove('dragging');
  ui('model-name').textContent = filename;
  ui('model-name').hidden = false;
  ui('empty').hidden = true;
  ui<HTMLButtonElement>('controls').disabled = true;
  setPanel(panelOpen);
  panelControls.syncPlayback();
  ui('project-stage-close').focus();
}

async function showStaticProject(file: Source, filename: string, signal: AbortSignal, binding?: ProjectBinding) {
  const animation = await binding?.animation();
  const showTimeline = animation && await prepareProjectTimeline(animation.filename, animation.scenes, signal);
  const show = await prepareProjectDocument(filename, await readProject(file, signal), signal);
  clearStageProject();
  show();
  if (showTimeline) showTimeline(undefined, undefined, true);
  showProjectDocument(filename);
  importNotice();
}

async function openProjectTimeline(animation: ProjectAnimation, signal: AbortSignal, actor?: Actor) {
  const show = await prepareProjectTimeline(animation.filename, animation.scenes, signal);
  clearStageProject();
  if (actor?.model.disposed) actor = undefined;
  const bound = show(actor);
  if (bound && actor) {
    if (actor !== selected) selectActor(actor);
    timelineOwner = actor.model;
  } else showProjectDocument(animation.filename);
  importNotice();
}

async function prepareRuntime(source: Source, mode: OpenMode, signal: AbortSignal) {
  const start = performance.now();
  const { id, model, warnings, assets } = await api(typeof source === 'string' ? 'preview' : 'preview-url', source, signal);
  let next: PlayerModel | undefined;
  const bitmaps: ImageBitmap[] = [];
  const textureKeys: string[] = [];
  const total = 1 + model.textures.length + [model.physics, model.pose, model.displayInfo, model.motionSync,
    model.userData].filter(asset => asset != null).length;
  const finish = trackLoading(signal, total, ui(cast.length || projectDocumentOpen ? 'import-message' : 'empty-message'));
  try {
    const diagnostics = measurePreview(start, performance.now() - start);
    const inspection = inspectResources(assets ?? [], code => {
      if (code === 'audio-decode-failed') return msg('audioDecodeFailed');
      if (code === 'remote-probe-unsupported') return msg('motionSoundUnavailable');
      return explain(new RequestError(code));
    });
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true });
    if (!gl || gl.isContextLost()) throw Error('webgl');
    const maxTextureSize = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    let pixels = 0;
    const optionalWarnings: MessageKey[] = [];
    async function loadTextures() {
      let decoded = 0;
      let firstError: unknown;
      const absent = new Set(assets?.filter(item => item.error === 'missing-file').map(item => item.id));
      let slot = 0;
      let failed = false;
      async function worker() {
        while (!failed && slot < model.textures.length) {
          signal.throwIfAborted();
          const index = slot++;
          const asset = model.textures[index];
          try {
            if (absent.has(asset)) throw new RequestError('missing-file');
            await decodeTexture(asset, index);
            decoded++;
          } catch (error) {
            signal.throwIfAborted();
            if (!(error instanceof Error && ['missing-file', 'remote-missing', 'texture-invalid'].includes(error.message))) {
              failed = true;
              throw error;
            }
            firstError ??= error;
            if (!absent.has(asset)) {
              inspection.update(asset, undefined, error.message);
              if (!optionalWarnings.includes('resourceTexture')) optionalWarnings.push('resourceTexture');
            }
            // Keep the original atlas indices. Never share a placeholder with a later successful decode.
            delete textureKeys[index];
            bitmaps[index] = await createImageBitmap(new ImageData(1, 1));
          }
        }
      }
      // Drain both workers before closing any decoded bitmaps on failure.
      const results = await Promise.allSettled([worker(), worker()]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
      signal.throwIfAborted();
      if (!decoded) throw firstError;
    }
    async function decodeTexture(asset: number, index: number) {
      const blob = await loadAsset(id, asset, signal, inspection, response => {
        const key = inspection.cacheKey(asset), etag = response.headers.get('etag');
        if (key && etag) textureKeys[index] = JSON.stringify([key, etag, Boolean(model.legacy)]);
        return response.blob();
      });
      const header = new DataView(await blob.slice(0, 24).arrayBuffer());
      if (header.byteLength < 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a) {
        throw Error('texture-invalid');
      }
      const width = header.getUint32(16), height = header.getUint32(20);
      pixels += width * height;
      if (!width || !height || width > maxTextureSize || height > maxTextureSize || pixels > 64 * 1024 * 1024) {
        throw Error('texture-invalid');
      }
      if (mode === 'append' && pixels + cast.reduce((total, actor) => total + actor.pixels, 0) > scenePixelLimit) {
        throw Error('scene-textures');
      }
      // The modern shaders invert V. The legacy core expects texture rows flipped at upload.
      const decodeStart = performance.now();
      const bitmap = await createImageBitmap(blob, {
        premultiplyAlpha: 'premultiply', imageOrientation: model.legacy ? 'flipY' : 'from-image'
      })
        .catch(() => { throw Error('texture-invalid'); });
      const decode = performance.now() - decodeStart;
      diagnostics.decode += decode;
      inspection.record(asset, { decode });
      if (signal.aborted) {
        bitmap.close();
        signal.throwIfAborted();
      }
      bitmaps[index] = bitmap;
    }
    if (model.legacy) await loadCubism2(`${base}/vendor/live2d.min.js`);
    signal.throwIfAborted();
    const [mocResult, texturesResult] = await Promise.allSettled([
      buffer(id, model.moc, signal, inspection), loadTextures()
    ]);
    if (mocResult.status === 'rejected') throw mocResult.reason;
    if (texturesResult.status === 'rejected') throw texturesResult.reason;
    const moc = mocResult.value;
    async function optional(asset: number | null, key: MessageKey) {
      if (asset == null) return;
      try { return await buffer(id, asset, signal, inspection); }
      catch { optionalWarnings.push(key); }
    }
    const [physics, pose, metadata, motionSync, userData] = await Promise.all([
      optional(model.physics, 'physics'), optional(model.pose, 'pose'), optional(model.displayInfo, 'parameterNames'),
      optional(model.motionSync, 'motionSync'), optional(model.userData, 'meshUserData')
    ]);
    let displayInfo;
    if (metadata) {
      try { displayInfo = JSON.parse(new TextDecoder().decode(metadata)); }
      catch {
        optionalWarnings.push('parameterNames');
        inspection.update(model.displayInfo, undefined, 'invalid-json');
      }
    }
    signal.throwIfAborted();
    next = new PlayerModel(canvas, gl, model, `${base}/vendor/shaders/`);
    const bad = next.load(moc, bitmaps, physics, pose, textureKeys);
    next.setPartNames(displayInfo?.Parts);
    if (userData) {
      try { next.setMeshUserData(userData); }
      catch {
        optionalWarnings.push('meshUserData');
        inspection.update(model.userData, undefined, 'invalid-json');
      }
    }
    diagnostics.upload = next.textureUploadMs;
    next.motionSyncConfig = motionSync;
    for (const kind of bad) inspection.update(model[kind], undefined, 'invalid-json');
    const textures = bitmaps.map(({ width, height }) => ({ width, height }));
    const physicsFile = model.legacy ? undefined : physics;
    return { id, model, warnings, diagnostics, inspection, next, pixels, textures, displayInfo, optionalWarnings, bad, physicsFile };
  } catch (error) {
    releaseSession(id);
    next?.dispose();
    throw error;
  } finally {
    finish();
    bitmaps.forEach(bitmap => bitmap.close());
  }
}

type PreparedRuntime = Awaited<ReturnType<typeof prepareRuntime>>;

async function prepareCompanion(models: string[], mode: OpenMode, signal: AbortSignal) {
  let sceneLimitError: Error | undefined;
  for (const path of models) {
    signal.throwIfAborted();
    try {
      return { prepared: await prepareRuntime(path, mode, signal), path };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error) {
        if (error.message === 'webgl') throw error;
        if (error.message === 'scene-textures') sceneLimitError = error;
      }
    }
  }
  if (sceneLimitError) throw sceneLimitError;
}

async function openModel(file: Source, afterGrant = false, mode: OpenMode = 'replace', reload?: Actor) {
  const remote = typeof file !== 'string';
  const filename = remote ? projectFilename(file.url) : file.split('/').at(-1) ?? '';
  const format = projectFormat(filename);
  if (graphicsLost && !format) return;
  const modelProject = format === 'cmo3' || format === 'cmox';
  if (!format && mode === 'append' && cast.length >= modelLimit) {
    importNotice(msg('error.scene-full'));
    return;
  }
  if (!reload) desired = { source: file, mode };
  if (!reload && (!format || modelProject)) lastModelRequest = desired;
  loading?.abort();
  const active = loading = new AbortController();
  const { signal } = active;
  const message = msg(remote ? 'downloadingResources' : 'checkingResources');
  if (cast.length || projectDocumentOpen) importNotice(message);
  else status('loadingModel', message, false);
  let prepared: PreparedRuntime | undefined;
  let binding: ProjectBinding | undefined;
  let runtimeSource: string | undefined;
  let resolvedSource = file;
  let resolvedProject = filename;
  let resolvedMode = mode;
  let standaloneAnimation: ProjectAnimation | undefined;
  try {
    for (const wait of afterGrant ? [0, 180, 480, 900, 1500] : [0]) {
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      signal.throwIfAborted();
      try {
        if (modelProject) {
          if (typeof file === 'string' && !graphicsLost) {
            const findCompanions = format === 'cmo3'
              ? (await import('./formats/cmo3/companions')).findProjectCompanions
              : (await import('./formats/cmox/companions')).findLegacyProjectCompanions;
            binding = await findCompanions(file, folder => api('models', folder, signal),
              path => readProject(path, signal), signal);
            if (binding?.models.length) {
              if (mode === 'append' && cast.length >= modelLimit) throw Error('scene-full');
              const companion = await prepareCompanion(binding.models, mode, signal);
              if (companion) {
                ({ prepared, path: runtimeSource } = companion);
                break;
              }
            }
          }
          await showStaticProject(file, filename, signal, binding);
          return;
        }
        if (format) {
          const bytes = await readProject(file, signal);
          const scenes = await readProjectTimeline(filename, bytes);
          if (!scenes) {
            const actor = selected;
            const show = await prepareProjectDocument(filename, bytes, signal, (legacy, ids) => {
              if (!actor || Boolean(actor.model.spec.legacy) !== legacy) return;
              const fields = new Set(actor.model.getFields('parameters').map(field => String(field.id)));
              if (!ids.some(id => fields.has(id))) return;
              return () => {
                if (actor !== selected || actor.lease.signal.aborted) return;
                try {
                  actor.model.expression(bytes);
                  actor.expressionRequest++;
                  actor.expression = undefined;
                  highlightEntry('expressions', undefined);
                  closeProjectDocument();
                } catch (error) { toast(explain(error)); }
              };
            });
            clearStageProject();
            show();
            showProjectDocument(filename);
          } else {
            const animation = { filename, scenes };
            if (format === 'ctmp3') {
              await openProjectTimeline(animation, signal, selected ?? undefined);
              return;
            }
            const { findModelProject, matchAnimationActors, referencedModels } = await import('./formats/animation-projects');
            signal.throwIfAborted();
            const references = referencedModels(animation);
            const linked = typeof file === 'string' && !graphicsLost
              ? await findModelProject(file, animation, folder => api('models', folder, signal),
                path => readProject(path, signal), signal)
              : [];
            const { current, hasMatches } = matchAnimationActors(file, animation, linked, cast, selected);
            if (current) {
              await openProjectTimeline(forProject(animation, current.reference), signal, current.actor);
              return;
            }
            if (!hasMatches && references.size === 1 && linked.length === 1 && linked[0].models.length &&
                cast.length < modelLimit) {
              const target = linked[0];
              const candidate = { models: target.models, animation: async () => target.animation };
              standaloneAnimation = animation;
              const animationMode = cast.length ? 'append' : mode;
              const companion = await prepareCompanion(candidate.models, animationMode, signal);
              if (companion) {
                binding = candidate;
                ({ prepared, path: runtimeSource } = companion);
                resolvedSource = target.project ?? companion.path;
                resolvedProject = target.reference;
                resolvedMode = animationMode;
                break;
              }
            }
            const fallback = !references.size && selected &&
              Boolean(selected.model.spec.legacy) === (format === 'canx') ? selected : undefined;
            await openProjectTimeline(animation, signal, fallback);
            return;
          }
          importNotice();
          return;
        }
        prepared = await prepareRuntime(file, mode, signal);
        break;
      }
      catch (error) {
        if (!afterGrant || !(error instanceof Error) ||
            !['grant-required', 'app-denied'].includes(error.message) || wait === 1500) throw error;
      }
    }
    signal.throwIfAborted();
    if (!prepared) throw Error('not-model');
    const { id, model, warnings, diagnostics, inspection, next, pixels, textures, displayInfo, optionalWarnings, bad,
      physicsFile } = prepared;
    if (reload && (!cast.includes(reload) || selected !== reload)) { importNotice(); return; }
    if (reload && pixels + cast.reduce((sum, item) => item === reload ? sum : sum + item.pixels, 0) > scenePixelLimit) {
      throw Error('scene-textures');
    }
    clearStageProject();
    const wasEmpty = !cast.length;
    if (!reload && resolvedMode === 'replace') for (const actor of cast.splice(0)) releaseActor(actor);
    const label = reload?.label ?? uniqueLabel(model.name);
    const actor: Actor = { model: next, source: resolvedSource, runtimeSource, session: id, lease: new AbortController(), display: displayInfo,
      pixels, textures, label, remote, inspection, diagnostics, physicsFile, motionRequest: 0, expressionRequest: 0 };
    if (reload) {
      releaseActor(reload);
      for (const key of ['panX', 'panY', 'zoom', 'rotation', 'opacity', 'speed', 'audioDelay'] as const) next[key] = reload.model[key];
      for (const key of ['flipX', 'flipY', 'visible', 'follow', 'allowTap', 'flick', 'physics', 'pose', 'paused'] as const) next[key] = reload.model[key];
      next.fadeSeconds = reload.model.fadeSeconds;
      next.gestureMode = reload.model.gestureMode;
      cast[cast.indexOf(reload)] = actor;
    } else {
      const first = cast.length === 1 ? cast[0].model : undefined;
      if (first && first.panX === 0 && first.panY === 0 && first.zoom === 1) {
        first.panX = -canvas.clientWidth * .21;
        first.zoom = .63;
      }
      if (cast.length) {
        const offsets = [.21, -.29, .31, -.38, .38, -.13, .13];
        next.panX = canvas.clientWidth * offsets[cast.length - 1];
        next.zoom = .63;
      }
      cast.push(actor);
    }
    if (standaloneAnimation) lastModelRequest = { source: resolvedSource, mode: resolvedMode };
    prepared = undefined;
    ui('empty').hidden = true;
    importNotice();
    selectActor(actor);
    if (remote && !reload) void recentUrls({ action: 'add', session: id });
    if (wasEmpty) frame = requestAnimationFrame(animate);
    const missing: Text[] = [
      ...warnings.map((item: { name: string }) => item.name),
      ...[...optionalWarnings, ...bad].map(key => msg(key))
    ];
    if (missing.length) toast(() => {
      const names = missing.slice(0, 3).map(name => typeof name === 'function' ? name() : name);
      const list = new Intl.ListFormat(currentLocale(), { type: 'unit' }).format(names);
      return t('missingOptionalAssets', { assets: list + (missing.length > 3 ? '…' : '') });
    });
    playIdle(actor);
    const initialMotionRequest = actor.motionRequest;
    if (binding) {
      try {
        const animation = await binding.animation();
        if (animation) {
          const show = await prepareProjectTimeline(animation.filename, animation.scenes, signal);
          if (selected === actor && !actor.model.disposed && actor.motionRequest === initialMotionRequest) {
            if (show(actor, resolvedProject)) timelineOwner = actor.model;
          }
        }
      } catch (error) {
        if (!signal.aborted) toast(explain(error));
      }
    }
  } catch (error) {
    if (standaloneAnimation && !signal.aborted) {
      try {
        await openProjectTimeline(standaloneAnimation, signal);
        return;
      } catch (fallback) { error = fallback; }
    }
    const sceneLimit = error instanceof Error && ['scene-textures', 'scene-full'].includes(error.message);
    if (binding && !signal.aborted && !sceneLimit) {
      try {
        await showStaticProject(file, filename, signal, binding);
        return;
      } catch (fallback) { error = fallback; }
    }
    if (!signal.aborted) {
      if (reload) { importNotice(explain(error)); return; }
      const canGrant = !remote && error instanceof Error && ['grant-required', 'app-denied'].includes(error.message);
      const message = canGrant && typeof file === 'string'
        ? msg('grantFolderHelp', { folder: parentFolder(file).split('/').at(-1) ?? '' })
        : explain(error);
      if (cast.length || projectDocumentOpen) importNotice(message, canGrant);
      else {
        status('openFailed', message, true, true);
        localize(ui('choose'), msg(canGrant ? 'authorizeModelFolder' : 'chooseAnotherModel'));
        localize(ui('choose-url'), msg(remote ? 'editUrl' : 'enterUrl'));
        ui('choose').dataset.grant = String(canGrant);
        ui('alternate-grant').hidden = !canGrant;
      }
    }
  } finally {
    active.abort();
    if (prepared) {
      releaseSession(prepared.id);
      prepared.next.dispose();
    }
  }
}

function uniqueLabel(name: string) {
  const existing = new Set(cast.map(actor => actor.label));
  let label = name;
  for (let number = 2; existing.has(label); number++) label = `${name} (${number})`;
  return label;
}

function parentFolder(file: string) {
  return file.slice(0, file.lastIndexOf('/'));
}

function projectFilename(url: string) {
  try { return decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? ''); }
  catch { return ''; }
}

function button(label: Text, action: () => void) {
  const element = document.createElement('button');
  element.type = 'button';
  localize(element, label);
  element.addEventListener('click', action);
  return element;
}
function highlight(scope: string, selected?: HTMLElement) {
  ui(scope).querySelectorAll(scope === 'motions' ? 'button[data-asset]' : 'button').forEach(element =>
    element.setAttribute('aria-pressed', String(element === selected)));
}
async function playMotion(entry: any, actor = selected, idle = false, trace?: TapProgress, queued = false) {
  if (!actor) return;
  if (!queued) playlist.cancel(actor);
  if (idle && timelineOwner === actor.model) return;
  const { model, session, lease: { signal } } = actor;
  if (!trace) tapDiagnostics.interrupt(actor);
  const stamp = ++actor.motionRequest;
  const current = () => stamp === actor.motionRequest && !signal.aborted;
  panelControls.activateAudio(model);
  try {
    const data = await buffer(session, entry.asset, signal, actor.inspection);
    if (!current() || (idle && !panelControls.idle(model))) return;
    model.motion(data, entry, idle);
    if (!idle && timelineOwner === model) clearStageProject();
    actor.motion = idle ? undefined : entry;
    panelControls.started(entry.name, model, entry.text);
    if (!idle) panelControls.setPause(false, model);
    if (selected === actor) highlightEntry('motions', actor.motion);
    trace?.('motion', msg('tapMotionStarted'));
  } catch (error) {
    if (error instanceof Error && error.message === 'motion-invalid') actor.inspection.update(entry.asset, undefined, 'motion-invalid');
    if (current()) {
      trace?.('motion', explain(error));
      toast(explain(error));
    }
    return;
  }
  if (entry.sound == null) {
    const error = entry.soundError || (entry.invalidSound ? 'invalid-reference' : undefined);
    trace?.('audio', error ? explain(new RequestError(error)) : msg('tapAudioNone'));
    return;
  }
  trace?.('audio', msg('resourceLoading'), true);
  try {
    const sound = await loadAsset(session, entry.sound, signal, actor.inspection, response => response.blob());
    if (current()) {
      panelControls.setAudio(sound, model, entry.motionSync, () => {
        actor.inspection.update(entry.sound, undefined, 'audio-decode-failed');
        refreshAudioStatus(actor);
        if (current()) trace?.('audio', msg('audioDecodeFailed'));
      }, trace ? status => {
        if (current()) trace('audio', msg(status));
      } : undefined);
    }
  } catch (error) {
    if (current()) {
      trace?.('audio', explain(error));
      toast(explain(error));
    }
  } finally {
    refreshAudioStatus(actor);
  }
}
function playIdle(actor = selected) {
  if (!actor || !panelControls.idle(actor.model)) return;
  const entries = idleEntries(actor.model);
  if (!entries.length) return;
  playlist.cancel(actor);
  const request = actor.motionRequest + 1;
  actor.model.onIdleEnd = () => {
    if (request === actor.motionRequest && !actor.lease.signal.aborted) playIdle(actor);
  };
  void playMotion(entries[actor.model.idleOrder.next(entries.length)], actor, true);
}
async function setExpression(entry?: any) {
  const actor = selected;
  if (!actor) return;
  const stamp = ++actor.expressionRequest;
  const { signal } = actor.lease;
  try {
    const data = entry ? await buffer(actor.session, entry.asset, signal, actor.inspection) : undefined;
    if (stamp !== actor.expressionRequest || signal.aborted) return;
    actor.model.expression(data);
    actor.expression = entry;
    if (selected === actor) highlightEntry('expressions', entry);
  } catch (error) {
    if (entry && !(error instanceof RequestError) && !signal.aborted) actor.inspection.update(entry.asset, undefined, 'invalid-json');
    if (stamp === actor.expressionRequest && !signal.aborted) toast(explain(error));
  }
}
function highlightEntry(scope: string, entry?: { asset: number }) {
  const match = entry && [...ui(scope).querySelectorAll('button')].find(item => item.dataset.asset === String(entry.asset));
  highlight(scope, match);
}
function emptyList(target: HTMLElement, key: MessageKey) {
  const note = document.createElement('p');
  localize(note, msg(key));
  target.append(note);
}
function drawControls(actor: Actor) {
  const model = actor.model.spec;
  const motions = ui('motions'), expressions = ui('expressions');
  motions.replaceChildren();
  expressions.replaceChildren();
  if (!model.motions.length) emptyList(motions, 'noMotions');
  clearMotionList = motionList(motions, model.motions, actor.inspection.inventory(), model.legacy,
    (entry, signal) => buffer(actor.session, entry.asset, signal, actor.inspection),
    entry => void playMotion(entry, actor), panelControls.revealField, explain);
  if (!model.expressions.length) emptyList(expressions, 'noExpressions');
  else {
    expressions.append(button(msg('clearExpression'), () => void setExpression()));
    for (const entry of model.expressions) {
      const item = button(entry.name, () => void setExpression(entry));
      item.dataset.asset = String(entry.asset);
      expressions.append(item);
    }
  }
  highlightEntry('motions', actor.motion);
  highlightEntry('expressions', actor.expression);
}
function selectSource(source: 'nas' | 'url', focus = false) {
  const isUrl = source === 'url';
  ui('nas-tab').setAttribute('aria-pressed', String(!isUrl));
  ui('url-tab').setAttribute('aria-pressed', String(isUrl));
  ui('nas-source').hidden = isUrl;
  ui('url-source').hidden = !isUrl;
  ui('grant').hidden = isUrl;
  ui('submit-url').hidden = !isUrl;
  if (isUrl) void recentUrls();
  if (isUrl && focus) ui('model-url').focus();
}

async function folders(source: 'nas' | 'url' = 'nas') {
  selectSource(source);
  if (!browser.open) browser.showModal();
  if (source === 'url') ui('model-url').focus();
  const toggle = ui<HTMLInputElement>('allow-private');
  toggle.checked = false;
  ui('private-option').hidden = true;
  const list = ui('folder-list'), results = ui('model-list'), message = ui('browser-message');
  loadFolder?.abort();
  const active = loadFolder = new AbortController();
  list.replaceChildren(); results.replaceChildren();
  localize(message, msg('loadingFolders'));
  void api('options', undefined, active.signal).then(options => {
    if (!active.signal.aborted) ui('private-option').hidden = options.allowPrivate !== true;
  }).catch(() => {});
  try {
    const { paths } = await api('folders', undefined, active.signal);
    for (const folder of paths) list.append(button(folder, () => void models(folder)));
    localize(message, msg(paths.length ? 'existingFolders' : 'grantFolderInvite'));
  } catch (error) { if (!active.signal.aborted) localize(message, explain(error)); }
}
async function models(folder: string, ancestors: string[] = []) {
  selectSource('nas');
  if (!browser.open) browser.showModal();
  loadFolder?.abort();
  const active = loadFolder = new AbortController();
  const results = ui('model-list'), message = ui('browser-message');
  ui('folder-list').replaceChildren(button(msg('back'), () => {
    const previous = ancestors.at(-1);
    if (previous) void models(previous, ancestors.slice(0, -1));
    else void folders();
  }));
  results.replaceChildren();
  localize(message, msg('findingModels'));
  try {
    let list;
    for (const wait of [0, 200, 500, 1000]) {
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      active.signal.throwIfAborted();
      try { list = await api('models', folder, active.signal); break; }
      catch (error) {
        if (!(error instanceof Error) || error.message !== 'grant-required' || wait === 1000) throw error;
      }
    }
    localize(message, list.models.length || list.folders?.length ? folder : msg('noModelsInFolder'));
    for (const child of list.folders ?? []) results.append(button(`📁 ${child.name}`, () => void models(child.path, [...ancestors, folder])));
    for (const model of list.models) results.append(button(model.name, () => {
      browser.close();
      void openModel(model.path, false, importMode);
    }));
  } catch (error) { if (!active.signal.aborted) localize(message, explain(error)); }
}
async function grant(file: string | null, mode = importMode, direct = true) {
  try {
    const folder = await pickFolder(file && direct ? parentFolder(file) : null);
    if (!folder) return;
    if (file) {
      if (browser.open) browser.close();
      void openModel(file, true, mode);
    } else void models(folder);
  } catch (error) {
    if (browser.open) localize(ui('browser-message'), explain(error, 'error.picker'));
    else if (cast.length) importNotice(explain(error), Boolean(file));
    else toast(explain(error));
  }
}

function updateSaveButton() {
  const button = ui<HTMLButtonElement>('save-local');
  button.hidden = !selected?.remote;
  button.disabled = !!selected && savesInProgress.has(selected);
  localize(button, msg(button.disabled ? 'savingModel' : 'saveLocal'));
}

async function saveWithProgress(actor: Actor, folder: string, signal: AbortSignal) {
  const route = `preview/${actor.session}/save`;
  const monitor = new AbortController();
  async function poll() {
    try {
      const state = await api<{ done: number; total: number; bytes: number } | null>(`${route}-progress`, undefined, monitor.signal);
      if (state && selected === actor && !monitor.signal.aborted) {
        localize(ui('save-local'), () => `${t('savingModel')} ${state.done}/${state.total} · ${(state.bytes / 1048576).toFixed(1)} MiB`);
      }
    } catch { /* Reporting failures must not interrupt a save. */ }
    if (!monitor.signal.aborted) timer = window.setTimeout(poll, 500);
  }
  let timer = window.setTimeout(poll, 500);
  try {
    return await api<{ path: string }>(route, folder, signal);
  } finally {
    monitor.abort();
    clearTimeout(timer);
  }
}

async function saveLocal() {
  const actor = selected;
  if (!actor?.remote || savesInProgress.has(actor)) return;
  savesInProgress.add(actor);
  updateSaveButton();
  const { signal } = actor.lease;
  try {
    const folder = await pickFolder(null, t('saveFolderTitle'));
    if (!folder) return;
    // The system may publish a newly granted directory just after the picker closes.
    for (const wait of [0, 180, 500, 1000]) {
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      signal.throwIfAborted();
      try {
        const { path } = await saveWithProgress(actor, folder, signal);
        toast(msg('modelSaved', { path }));
        return;
      } catch (error) {
        if (!(error instanceof RequestError) || error.message !== 'grant-required' || wait === 1000) throw error;
      }
    }
  } catch (error) {
    if (!signal.aborted) toast(explain(error, 'error.save-failed'));
  } finally {
    savesInProgress.delete(actor);
    updateSaveButton();
  }
}

type Point = { x: number; y: number };
type PartTarget = { actor: Actor; part: number };
const pointers = new Map<number, Point>();
let first: Point | null;
let startedAt = 0, moved = false, pinched = false;
let pointerSide: number | undefined;
const comparisonSide = (event: MouseEvent) => event.clientX < canvas.getBoundingClientRect().left + canvas.clientWidth / 2 ? 0 : 1;
const point = (event: MouseEvent): Point => {
  const rect = canvas.getBoundingClientRect();
  const center = comparing() ? (pointerSide ?? comparisonSide(event)) * .5 + .25 : .5;
  return { x: event.clientX - rect.left - rect.width * center, y: event.clientY - rect.top - rect.height / 2 };
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function enablePartPicking(model: PlayerModel | null) {
  if (pointerMode !== 'part' || !model?.hasPartBoxes) return;
  model.showPartBoxes = true;
  model.lookAt(model.panX, model.panY);
}

function setPointerMode(mode: typeof pointerMode) {
  pointerMode = mode;
  for (const id of pointers.keys()) {
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  pointers.clear();
  pointerSide = undefined;
  canvas.classList.remove('dragging');
  canvas.dataset.pointerMode = mode;
  localize(canvas, msg(mode === 'part' ? 'pointerPartHelp' : 'canvasHelp'), 'aria-label');
  ui('pointer-pan').setAttribute('aria-pressed', String(mode === 'pan'));
  ui('pointer-part').setAttribute('aria-pressed', String(mode === 'part'));
  enablePartPicking(renderer);
  if (renderer) ui<HTMLInputElement>('show-part-boxes').checked = renderer.showPartBoxes;
}

function findPartBox(point: Point): PartTarget | undefined {
  const comparisonActor = comparing() ? selected : null;
  const scope = comparisonActor ? [comparisonActor] : cast;
  const candidates = scope.slice().reverse().flatMap(actor =>
    actor.model.partBoxHits(point.x, point.y).map(hit => ({ actor, ...hit })));
  if (!candidates.length) return;
  const fallback = candidates.reduce((nearest, candidate) =>
    candidate.distance < nearest.distance ? candidate : nearest);
  const gl = canvas.getContext('webgl2');
  if (!gl || gl.isContextLost()) return;
  const scaleX = canvas.width / Math.max(1, canvas.clientWidth);
  const scaleY = canvas.height / Math.max(1, canvas.clientHeight);
  const x = Math.floor(canvas.width / 2 + point.x * scaleX);
  const y = Math.floor(canvas.height / 2 - point.y * scaleY);
  const left = Math.max(0, x - Math.ceil(4 * scaleX));
  const bottom = Math.max(0, y - Math.ceil(4 * scaleY));
  const width = Math.min(canvas.width - left, Math.ceil(8 * scaleX) + 1);
  const height = Math.min(canvas.height - bottom, Math.ceil(8 * scaleY) + 1);
  if (width < 1 || height < 1) return;
  const clean = new Uint8Array(width * height * 4);
  const sample = new Uint8Array(clean.length);
  let nearest: typeof candidates[number] | undefined;
  let nearestDistance = Infinity;
  function paintProbe(probe?: { model: PlayerModel; part: number }) {
    if (comparisonActor) drawScene([comparisonActor.model], 0, hitboxOverlay, true, probe, .5);
    else paintScene(0, true, probe);
  }
  try {
    // Recolor one frame at a time in the normal draw order. Later meshes and
    // labels can cover the recolored pixels, exactly as in the visible scene.
    paintProbe();
    gl.readPixels(left, bottom, width, height, gl.RGBA, gl.UNSIGNED_BYTE, clean);
    for (const { actor, part } of candidates) {
      paintProbe({ model: actor.model, part });
      gl.readPixels(left, bottom, width, height, gl.RGBA, gl.UNSIGNED_BYTE, sample);
      for (let offset = 0; offset < sample.length; offset += 4) {
        if (Math.abs(sample[offset] - clean[offset]) <= 18 && Math.abs(sample[offset + 1] - clean[offset + 1]) <= 18 &&
            Math.abs(sample[offset + 2] - clean[offset + 2]) <= 18 && Math.abs(sample[offset + 3] - clean[offset + 3]) <= 18) {
          continue;
        }
        const dx = (left + offset / 4 % width - x) / scaleX;
        const dy = (bottom + Math.floor(offset / 4 / width) - y) / scaleY;
        const distance = dx * dx + dy * dy;
        // Candidates are in front-to-back order, so the first equal hit stays selected.
        if (distance >= nearestDistance) continue;
        nearest = { actor, part, distance };
        nearestDistance = distance;
      }
      if (nearestDistance === 0) break;
    }
    return nearest ?? (fallback.distance <= 5 ? fallback : undefined);
  } finally {
    paintScene(0);
  }
}

function selectPartTarget(target: PartTarget) {
  if (!cast.includes(target.actor) || !target.actor.model.showPartBoxes || !target.actor.model.visible) return;
  if (target.actor !== selected) selectActor(target.actor);
  panelControls.selectPart(target.part, true);
}

canvas.addEventListener('pointerdown', event => {
  if (!renderer || event.button !== 0 || pointers.size >= 2) return;
  if (!pointers.size && comparing()) {
    pointerSide = comparisonSide(event);
    if (selected !== cast[pointerSide]) selectActor(cast[pointerSide]);
  }
  const p = point(event);
  if (pointerMode === 'part') {
    // Refresh the boxes in case this click activated the other comparison pane.
    paintScene(0);
    const target = findPartBox(p);
    if (target) selectPartTarget(target);
    pointerSide = undefined;
    return;
  }
  if (!pointers.size && cast.length > 1 && !comparing()) {
    const target = cast.findLast(actor => actor.model.containsPoint(p.x, p.y));
    if (!target && !renderer.visible) return;
    if (target && target !== selected) selectActor(target);
  }
  canvas.setPointerCapture(event.pointerId);
  if (pointers.size === 0) { first = p; moved = pinched = false; startedAt = performance.now(); }
  else moved = pinched = true;
  pointers.set(event.pointerId, p);
});
canvas.addEventListener('pointermove', event => {
  if (!renderer || pointerMode === 'part') return;
  const p = point(event), previousPoint = pointers.get(event.pointerId);
  if (!previousPoint) {
    if (!pointers.size && event.pointerType !== 'touch') renderer.lookAt(p.x, p.y);
    return;
  }
  const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
  pointers.set(event.pointerId, p);
  if (other) {
    const before = midpoint(other, previousPoint), after = midpoint(other, p);
    renderer.zoomAt(before.x, before.y, distance(other, p) / Math.max(1, distance(other, previousPoint)),
      after.x - before.x, after.y - before.y);
  } else if (moved || (first && distance(first, p) > 6)) {
    if (renderer.flick && !pinched) { moved = true; return; }
    const origin = moved ? previousPoint : first!;
    moved = true;
    renderer.panX += p.x - origin.x; renderer.panY += p.y - origin.y;
    canvas.classList.add('dragging');
  }
});
function endPointer(event: PointerEvent) {
  if (!pointers.delete(event.pointerId) || pointers.size) return;
  const p = point(event);
  pointerSide = undefined;
  canvas.classList.remove('dragging');
  if (!selected || !first || pinched || event.type !== 'pointerup' || performance.now() - startedAt > 500) return;
  const actor = selected;
  const { model } = actor;
  const travel = distance(first, p);
  const swipe = model.flick && travel >= 32;
  if (!swipe && (moved || travel > 6)) return;
  const start = swipe ? first : p;
  const area = model.hit(start.x, start.y);
  const direction = swipe ? flickDirection(p.x - first.x, p.y - first.y) : undefined;
  const trigger = area && triggeredMotion(model.spec, area.id, swipe);
  const { group, unavailable } = trigger ??
    gestureGroup(model.spec, area?.name, direction, model.containsPoint(start.x, start.y));
  const tap = { area: area ? `${area.name || area.id} · ${area.id}` : undefined };
  if (!swipe && !model.allowTap) {
    tapDiagnostics.begin(actor, tap, msg('tapDiagnosticDisabled'));
    return;
  }
  if (!area && !group && !unavailable) {
    const reason = !model.spec.hitAreas.length ? 'hitboxNoAreas' :
      model.hasHitboxes ? 'tapDiagnosticMiss' : 'hitboxNoDrawables';
    tapDiagnostics.begin(actor, tap, msg(reason));
    return;
  }
  if (!group?.entries.length) {
    const reason = unavailable?.errors.length ? () => unavailable.errors.map(code => {
      const text = explain(new RequestError(code));
      return typeof text === 'function' ? text() : text;
    }).join(' · ') : msg(group || unavailable ? 'tapDiagnosticEmptyGroup' : 'tapDiagnosticNoGroup');
    tapDiagnostics.begin(actor, { ...tap, group: group?.name ?? unavailable?.name }, reason);
    return;
  }
  const entry = model.nextGesture(group);
  const trace = tapDiagnostics.begin(actor, { ...tap, group: group.name, motion: entry.name });
  void playMotion(trigger?.text ? { ...entry, text: trigger.text } : entry, actor, false, trace);
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
  canvas.addEventListener(event, endPointer);
canvas.addEventListener('pointerleave', () => renderer?.lookAt(renderer.panX, renderer.panY));
canvas.addEventListener('wheel', event => {
  if (!renderer) return;
  event.preventDefault();
  if (!pointers.size && comparing() && selected !== cast[comparisonSide(event)]) selectActor(cast[comparisonSide(event)]);
  const p = point(event);
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
  renderer.zoomAt(p.x, p.y, Math.exp(Math.max(-3, Math.min(3, -delta * .0015))));
}, { passive: false });
canvas.addEventListener('keydown', event => {
  if (!renderer) return;
  if (event.key === '0') renderer.reset();
  else if (event.key === '+' || event.key === '=') renderer.zoomAt(0, 0, 1.2);
  else if (event.key === '-') renderer.zoomAt(0, 0, 1 / 1.2);
  else return;
  event.preventDefault();
});
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  graphicsLost = true;
  loading?.abort();
  stopForGraphics();
  status('graphicsLost', msg('waitingForGraphics'), false);
});
canvas.addEventListener('webglcontextrestored', () => {
  const gl = canvas.getContext('webgl2');
  if (gl) {
    PlayerModel.discardContext(gl);
    // Browsers can leave the context-loss error queued after restoration.
    gl.getError();
  }
  graphicsLost = false;
  desired = lastModelRequest;
  status('graphicsRestored', msg('reloadAvailable'), true, Boolean(desired));
});
document.addEventListener('visibilitychange', () => {
  previous = 0;
});
function browse(mode: OpenMode, source: 'nas' | 'url' = 'nas') {
  importMode = mode;
  localize(ui('browser-title'), msg(mode === 'append' ? 'appendModel' : 'openModel'));
  void folders(source);
}
ui('open').onclick = () => browse('replace');
function closeProjectDocument() {
  clearStageProject();
  importNotice();
  if (selected) canvas.focus();
  else {
    lastModelRequest = null;
    ui('open').focus();
    status('openLive2d', msg('openHelp'));
  }
}
ui('project-stage-close').onclick = closeProjectDocument;
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.defaultPrevented && projectDocumentOpen && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    closeProjectDocument();
  }
});
ui('project-dock-close').onclick = () => {
  const actor = selected;
  clearStageProject();
  if (actor && !actor.model.track) playIdle(actor);
};
ui('append-model').onclick = () => browse('append');
ui('compare-models').onclick = () => {
  setComparison(!comparing());
  renderRoster();
};
ui('compare-differences').onclick = () => {
  if (comparing()) modelComparison.open(cast[0], cast[1]);
};
function openAtlas(actor: Actor, slot?: number) {
  if (selected !== actor) return;
  atlas.open(actor.model.spec.textures, actor.model.getTextureMeshes(),
    (id, signal) => loadAsset(actor.session, id, AbortSignal.any([signal, actor.lease.signal]),
      actor.inspection, response => response.blob()), explain, slot);
}
ui('open-atlas').onclick = () => {
  if (selected) openAtlas(selected);
};
function updatePhysicsButton(actor: Actor | null) {
  const trigger = ui<HTMLButtonElement>('open-physics-config');
  trigger.disabled = !actor?.physicsFile;
  const reason = ui('physics-config-reason');
  reason.hidden = !trigger.disabled;
  if (!reason.hidden) {
    const declared = actor?.inspection.inventory().some(asset => asset.type === 'physics');
    localize(reason, msg(declared && !actor?.model.spec.legacy
      ? 'physicsConfigurationUnavailable' : 'physicsConfigurationMissing'));
  }
}
const physicsDialog = ui<HTMLDialogElement>('physics-config');
const physicsContent = ui('physics-config-content');
ui('open-physics-config').onclick = async () => {
  const actor = selected;
  if (!actor?.physicsFile || physicsDialog.open) return;
  try {
    const { createPhysicsFileView } = await import('./formats/physics3/view');
    if (selected !== actor || projectDocumentOpen || physicsDialog.open) return;
    physicsContent.replaceChildren(createPhysicsFileView(actor.physicsFile));
    physicsContent.scrollTop = 0;
    physicsDialog.showModal();
  } catch (error) { toast(explain(error)); }
};
physicsDialog.addEventListener('close', () => {
  if (!physicsDialog.open) physicsContent.replaceChildren();
});
const motionFile = ui<HTMLInputElement>('motion-file');
ui('open-motion-file').onclick = () => motionFile.click();
motionFile.onchange = async () => {
  const actor = selected, file = motionFile.files?.[0];
  motionFile.value = '';
  if (!actor || !file) return;
  playlist.cancel(actor);
  tapDiagnostics.interrupt(actor);
  const stamp = ++actor.motionRequest;
  try {
    const extension = actor.model.spec.legacy ? /\.mtn$/i : /\.motion3\.json$/i;
    if (!extension.test(file.name) || file.size > 8 * 1024 * 1024) throw Error('motion-invalid');
    const bytes = await file.arrayBuffer();
    if (actor.lease.signal.aborted || stamp !== actor.motionRequest) return;
    const name = file.name.replace(extension, '');
    actor.model.motion(bytes, { name }, false);
    if (timelineOwner === actor.model) clearStageProject();
    actor.motion = undefined;
    panelControls.started(name, actor.model);
    panelControls.setPause(false, actor.model);
    if (selected === actor) highlightEntry('motions');
  } catch {
    if (!actor.lease.signal.aborted && stamp === actor.motionRequest) toast(msg('error.motion-invalid'));
  }
};
ui('save-local').onclick = () => void saveLocal();
ui('send-back').onclick = () => arrange(-1);
ui('bring-forward').onclick = () => arrange(1);
ui('toggle-character').onclick = () => {
  if (!selected) return;
  selected.model.visible = !selected.model.visible;
  renderRoster();
};
ui('reload-actor').onclick = () => {
  if (selected) void openModel(selected.source, false, 'replace', selected);
};
ui('remove-character').onclick = () => {
  if (!selected) return;
  const index = cast.indexOf(selected);
  if (cast.length === 1) {
    lastModelRequest = null;
    stop();
    status('openLive2d', msg('openHelp'));
  } else {
    const [actor] = cast.splice(index, 1);
    selectActor(cast[Math.min(index, cast.length - 1)]);
    releaseActor(actor);
  }
};
ui('choose-url').onclick = () => browse(desired?.mode ?? 'replace', 'url');
ui('nas-tab').onclick = () => selectSource('nas');
ui('url-tab').onclick = () => selectSource('url', true);
ui('controls').onclick = () => setPanel(!panelOpen);
ui('choose').onclick = () => {
  if (ui('choose').dataset.grant === 'true' && typeof desired?.source === 'string') {
    void grant(desired.source, desired.mode);
  } else browse('replace');
};
ui('retry').onclick = () => { if (desired) void openModel(desired.source, false, desired.mode); };
ui('fix-access').onclick = () => {
  if (typeof desired?.source === 'string') void grant(desired.source, desired.mode);
};
for (const id of ['alternate-grant', 'pick-access']) ui(id).onclick = () => {
  if (typeof desired?.source === 'string') void grant(desired.source, desired.mode, false);
};
ui('dismiss-import').onclick = () => importNotice();
ui('grant').onclick = () => void grant(null);
const urlField = ui<HTMLInputElement>('model-url');
const urlError = ui('url-error');
function clearUrlError() {
  urlError.hidden = true;
  urlField.removeAttribute('aria-invalid');
}
urlField.addEventListener('input', clearUrlError);
const recentUrls = createUrlHistory(data => api('url-history', data), url => {
  urlField.value = url;
  clearUrlError();
  ui<HTMLInputElement>('allow-private').checked = false;
  urlField.focus();
}, () => toast(msg('historyFailed')));
ui<HTMLFormElement>('url-form').onsubmit = event => {
  event.preventDefault();
  const url = urlField.value.trim();
  if (!urlField.validity.valid || !/^https?:\/\//i.test(url)) {
    urlError.hidden = false;
    urlField.setAttribute('aria-invalid', 'true');
    urlField.focus();
    return;
  }
  const allowPrivate = !ui('private-option').hidden && ui<HTMLInputElement>('allow-private').checked;
  browser.close();
  void openModel({ url, allowPrivate }, false, importMode);
};
ui('zoom-in').onclick = () => renderer?.zoomAt(0, 0, 1.2);
ui('zoom-out').onclick = () => renderer?.zoomAt(0, 0, 1 / 1.2);
ui('pointer-pan').onclick = () => setPointerMode('pan');
ui('pointer-part').onclick = () => setPointerMode('part');
ui('fit').onclick = () => renderer?.reset();
for (const [tab, other, content, alternate] of [
  ['motion-tab', 'expression-tab', 'motions', 'expressions'],
  ['expression-tab', 'motion-tab', 'expressions', 'motions']
]) ui(tab).onclick = () => {
  ui(tab).setAttribute('aria-pressed', 'true');
  ui(other).setAttribute('aria-pressed', 'false');
  ui('motion-filters').hidden = content !== 'motions';
  ui(content).hidden = false;
  ui(alternate).hidden = true;
};
browser.addEventListener('close', () => {
  clearUrlError();
  loadFolder?.abort();
});

useBrowserLocale();
followPlatform();
const incoming = new URLSearchParams(window.location.search);
const file = incoming.getAll('path').length === 1 ? incoming.get('path') : null;
if (file) void openModel(file);
