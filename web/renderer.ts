import { CubismFramework, LogLevel } from '@cubism/live2dcubismframework';
import { CubismUserModel } from '@cubism/model/cubismusermodel';
import { fitBounds } from './fit-bounds.mjs';
import { acquireTexture, discardTextures } from './texture-pool';
import { MotionOrder } from './motion-order';
import { CubismMatrix44 } from '@cubism/math/cubismmatrix44';
import { CubismEyeBlink } from '@cubism/effect/cubismeyeblink';
import { CubismMotionQueueEntry } from '@cubism/motion/cubismmotionqueueentry';
import { CubismMotion } from '@cubism/motion/cubismmotion';
import { CubismWebGLOffscreenManager } from '@cubism/rendering/cubismoffscreenmanager';
import { CubismShaderManager_WebGL } from '@cubism/rendering/cubismshader_webgl';
import { partBoxPainter, releasePartBoxPainter, type PartBox } from './part-boxes';
import { prepareMotionSync } from './formats/motionsync3/player';
import { traceWindow, type ParameterSample } from './parameter-trace';
import { createLegacyModel } from './formats/cubism2/runtime';
import { legacyMotion, legacyExpression } from './formats/cubism2/animation';
import { normalizeMotion } from './formats/motion3/normalize.mjs';
import { motion3Curves } from './formats/motion3/curve-source';
import type { MotionCurve } from './motion-curves/types';

const id = (name: string) => CubismFramework.getIdManager().getId(name);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const framingSampleSize = 64;

function transparentDrawables(model: any, textures: ImageBitmap[], flipped = false) {
  const transparent = new Set<number>();
  const sampled = new Map<string, boolean>();
  let context: CanvasRenderingContext2D | null | undefined;
  for (let index = 0; index < model.getDrawableCount(); index++) {
    const textureIndex = model.getDrawableTextureIndex(index);
    const texture = textures[textureIndex];
    const uv = model.getDrawableVertexUvs(index);
    if (!texture || !uv.length) continue;
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (let i = 0; i < uv.length; i += 2) {
      u0 = Math.min(u0, uv[i]); u1 = Math.max(u1, uv[i]);
      v0 = Math.min(v0, uv[i + 1]); v1 = Math.max(v1, uv[i + 1]);
    }
    if (![u0, v0, u1, v1].every(Number.isFinite)) continue;
    // Include the adjacent texels used by linear filtering.
    const left = clamp(Math.floor(u0 * texture.width) - 1, 0, texture.width - 1);
    const right = clamp(Math.ceil(u1 * texture.width) + 1, left + 1, texture.width);
    const top = clamp(Math.floor((flipped ? v0 : 1 - v1) * texture.height) - 1, 0, texture.height - 1);
    const bottom = clamp(Math.ceil((flipped ? v1 : 1 - v0) * texture.height) + 1, top + 1, texture.height);
    const width = right - left, height = bottom - top;
    // Transparent helper meshes often share a tiny patch in the atlas.
    if (width > framingSampleSize || height > framingSampleSize) continue;
    const key = `${textureIndex}:${left}:${top}:${width}:${height}`;
    let empty = sampled.get(key);
    if (empty === undefined) {
      if (context === undefined) {
        const sample = document.createElement('canvas');
        sample.width = sample.height = framingSampleSize;
        context = sample.getContext('2d', { willReadFrequently: true });
      }
      if (!context) break;
      context.clearRect(0, 0, width, height);
      context.drawImage(texture, left, top, width, height, 0, 0, width, height);
      const rgba = context.getImageData(0, 0, width, height).data;
      empty = true;
      for (let i = 3; i < rgba.length; i += 4) {
        if (rgba[i] === 0) continue;
        empty = false;
        break;
      }
      sampled.set(key, empty);
    }
    if (empty) transparent.add(index);
  }
  return transparent;
}

const vertexBounds = (model: any, transparent: ReadonlySet<number>) => {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (let drawable = 0; drawable < model.getDrawableCount(); drawable++) {
    if (transparent.has(drawable) || !model.getDrawableDynamicFlagIsVisible(drawable) ||
        model.getDrawableOpacity(drawable) <= 0) continue;
    const vertices = model.getDrawableVertices(drawable);
    for (let i = 0; i < vertices.length; i += 2) {
      if (!Number.isFinite(vertices[i]) || !Number.isFinite(vertices[i + 1])) continue;
      left = Math.min(left, vertices[i]); right = Math.max(right, vertices[i]);
      bottom = Math.min(bottom, vertices[i + 1]); top = Math.max(top, vertices[i + 1]);
    }
  }
  if (right > left && top > bottom) {
    return fitBounds({ x: (left + right) / 2, y: (bottom + top) / 2, width: right - left, height: top - bottom },
      model.getModel?.()?.canvasinfo);
  }
  return { x: 0, y: 0, width: model.getCanvasWidth(), height: model.getCanvasHeight() };
};

export class PlayerModel extends CubismUserModel {
  static renderScale = 1;
  static discardContext(gl: WebGL2RenderingContext) {
    discardTextures(gl);
    releasePartBoxPainter(gl);
    CubismShaderManager_WebGL.deleteInstance();
    CubismWebGLOffscreenManager.getInstance().removeContext(gl);
  }
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  readonly shaders: string;
  readonly spec: any;
  get textureUsage() { return this.textures; }
  private readonly textures: ReturnType<typeof acquireTexture>[] = [];
  textureUploadMs = 0;
  private legacy?: ReturnType<typeof createLegacyModel>;

  override getRenderer(): ReturnType<CubismUserModel['getRenderer']> {
    return (this.legacy?.renderer ?? super.getRenderer()) as ReturnType<CubismUserModel['getRenderer']>;
  }

  get shadersReady() {
    return Boolean(this.legacy || CubismShaderManager_WebGL.getInstance().getShader(this.gl)?._isShaderLoaded);
  }
  bounds!: ReturnType<typeof vertexBounds>;
  parameters: any[] = [];
  zoom = 1;
  panX = 0;
  panY = 0;
  scale = 1;
  follow = true;
  paused = false;
  loop = false;
  track: { motion?: CubismMotion; entry?: CubismMotionQueueEntry; legacy?: ReturnType<typeof legacyMotion>;
    duration: number; time: number; idle: boolean;
    curves: () => MotionCurve[];
    fps: number; events: { time: number; value: string }[]; interval?: [number, number] } | null = null;
  speed = 1;
  rotation = 0;
  flipX = false;
  flipY = false;
  opacity = 1;
  visible = true;
  allowTap = true;
  audioDelay = 0;
  fadeSeconds?: number;
  flick = false;
  gestureMode = 'sequence';
  readonly gestureOrders = new Map<string, MotionOrder>();

  nextGesture(group: { name: string; entries: any[] }) {
    let order = this.gestureOrders.get(group.name);
    if (!order) this.gestureOrders.set(group.name, order = new MotionOrder());
    if (order.mode !== this.gestureMode) order.reset(this.gestureMode);
    return group.entries[order.next(group.entries.length)];
  }
  readonly idleOrder = new MotionOrder();
  onIdleEnd?: () => void;
  showHitboxes = false;
  showPartBoxes = false;
  selectedPart: number | null = null;
  private inspectedParameter: number | null = null;
  readonly parameterSamples: ParameterSample[] = [];
  get selectedParameter() { return this.inspectedParameter; }
  set selectedParameter(value: number | null) {
    if (value !== this.inspectedParameter) this.parameterSamples.length = 0;
    this.inspectedParameter = value;
  }
  soloPart: number | null = null;
  private physicsParameters = new Map<string, { group: string; input: boolean }[]>();
  private hitboxDrawables: { index: number; name: string }[] = [];
  private framingExcluded = new Set<number>();
  private drawableParts: number[] = [];
  private partNames: string[] = [];
  private meshUserData = new Map<string, string[]>();
  private partBoxes: PartBox[] = [];
  private meshEdges = new Map<number, Uint16Array>();
  blink = true;
  breath = false;
  private breathPhase = 0;
  private breathParameter?: ReturnType<typeof id>;
  physics = true;
  pose = true;
  localLipLevel?: number;
  lipLevel = 0;
  motionSyncConfig?: ArrayBuffer;
  motionSyncTime = -1;
  private motionSyncPlayback?: Awaited<ReturnType<typeof prepareMotionSync>>;
  private motionSyncGeneration = 0;
  lipIds: ReturnType<typeof id>[] = [];
  readonly parameterEdits = new Map<number, number>();
  readonly partEdits = new Map<number, number>();
  previewPose?: { parameters: ReadonlyMap<number, number>; parts: ReadonlyMap<number, number> };
  private partDefaults: number[] = [];
  private poseParts: number[] | null = null;
  private physicsValues: Float32Array | null = null;
  private renderWidth = 0;
  private renderHeight = 0;
  private readonly maxRenderSize: number;
  private readonly transformMatrix = new CubismMatrix44();
  disposed = false;

  constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, spec: any, shaders: string) {
    if (!CubismFramework.isStarted()) {
      CubismFramework.startUp({ logFunction: null, loggingLevel: LogLevel.LogLevel_Off });
      CubismFramework.initialize();
    }
    super();
    this.canvas = canvas;
    this.gl = gl;
    this.maxRenderSize = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    this.spec = spec;
    this.shaders = shaders;
  }

  load(moc: ArrayBuffer, textures: ImageBitmap[], physics?: ArrayBuffer, pose?: ArrayBuffer, keys: string[] = []) {
    if (this.spec.legacy) {
      this.legacy = createLegacyModel(this.gl, moc, this.spec);
      this._model = this.legacy.model as unknown as typeof this._model;
    } else {
      this.loadModel(moc, true);
      this.getModelMatrix()?.loadIdentity();
    }
    if (!this.getModel()) throw new Error('moc-invalid');
    this.getModel().update();
    for (const area of this.spec.hitAreas) {
      const index = this.getModel().getDrawableIndex(id(area.id));
      if (index >= 0) this.hitboxDrawables.push({ index, name: (area.name || area.id).slice(0, 80) });
    }
    this.partDefaults = Array.from({ length: this.getModel().getPartCount() },
      (_, index) => this.getModel().getPartOpacityByIndex(index));
    this.partNames = this.partDefaults.map((_, index) => String(this.getModel().getPartId(index).getString()));
    this.drawableParts = Array.from({ length: this.getModel().getDrawableCount() },
      (_, index) => this.getModel().getDrawableParentPartIndex(index));
    const available = new Set(Array.from({ length: this.getModel().getParameterCount() },
      (_, i) => String(this.getModel().getParameterId(i).getString())));
    this.lipIds = this.spec.lips.filter((parameter: string) => available.has(parameter)).map(id);
    this.framingExcluded = transparentDrawables(this.getModel(), textures, this.spec.legacy);
    this.bounds = vertexBounds(this.getModel(), this.framingExcluded);
    if (!(this.bounds.width > 0 && this.bounds.height > 0)) throw new Error('moc-invalid');
    const eyes = this.spec.eyes.filter((parameter: string) => available.has(parameter));
    if (eyes.length) {
      this._eyeBlink = CubismEyeBlink.create();
      this._eyeBlink.setParameterIds(eyes.map(id));
    }
    this.breathParameter = ['ParamBreath', 'PARAM_BREATH'].filter(parameter => available.has(parameter)).map(id)[0];
    this.parameters = ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamBodyAngleX', 'ParamEyeBallX', 'ParamEyeBallY']
      .map((name, index) => [name, ['PARAM_ANGLE_X', 'PARAM_ANGLE_Y', 'PARAM_ANGLE_Z',
        'PARAM_BODY_ANGLE_X', 'PARAM_EYE_BALL_X', 'PARAM_EYE_BALL_Y'][index]])
      .map(options => options.filter(parameter => available.has(parameter)).map(id)[0]);
    this.resize();
    if (!this.legacy) this.createRenderer(this.canvas.width, this.canvas.height);
    this.renderWidth = this.canvas.width;
    this.renderHeight = this.canvas.height;
    const renderer = this.getRenderer();
    const { gl } = this;
    renderer.startUp(gl);
    renderer.setIsPremultipliedAlpha(true);
    const textureUploadStart = performance.now();
    for (const [index, texture] of textures.entries()) {
      const shared = acquireTexture(gl, texture, keys[index]);
      this.textures.push(shared);
      renderer.bindTexture(index, shared.handle);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.textureUploadMs = performance.now() - textureUploadStart;
    if (this.legacy) return this.legacy.configure(physics, pose);
    return [
      physics && this.optional(physics, buffer => {
        this.loadPhysics(buffer, buffer.byteLength);
        this.indexPhysics(buffer);
      }, 'physics'),
      pose && this.optional(pose, buffer => this.loadPose(buffer, buffer.byteLength), 'pose')
    ].filter(name => typeof name === 'string');
  }

  optional(buffer: ArrayBuffer, load: (buffer: ArrayBuffer) => void, name: 'physics' | 'pose') {
    try {
      JSON.parse(new TextDecoder().decode(buffer));
      load(buffer);
      return null;
    } catch { return name; }
  }

  motion(buffer: ArrayBuffer, entry: any, idle: boolean) {
    const fade = this.fadeSeconds;
    if (fade !== undefined) entry = { ...entry, fadeIn: fade, fadeOut: fade };
    if (this.legacy) {
      const legacy = legacyMotion(buffer, entry);
      this.stopMotion();
      this.track = { legacy, time: 0, duration: legacy.duration, idle, fps: legacy.fps, events: [],
        curves: legacy.curveSources };
      return;
    }
    const { definition, bytes } = normalizeMotion(buffer);
    const motion = this.loadMotion(bytes, bytes.byteLength, entry.name, undefined, undefined,
      undefined, undefined, undefined, true);
    if (!motion) throw Error('motion-invalid');
    if (entry.fadeIn !== undefined) motion.setFadeInTime(entry.fadeIn);
    if (entry.fadeOut !== undefined) motion.setFadeOutTime(entry.fadeOut);
    if (fade !== undefined) {
      for (const curve of definition.Curves) {
        if (curve.Target !== 'Parameter' || (curve.FadeInTime == null && curve.FadeOutTime == null)) continue;
        motion.setParameterFadeInTime(id(curve.Id), fade);
        motion.setParameterFadeOutTime(id(curve.Id), fade);
      }
    }
    motion.setEffectIds(this.spec.eyes.map(id), this.spec.lips.map(id));
    const duration = motion.getLoopDuration();
    if (!Number.isFinite(duration) || duration <= 0) {
      motion.release();
      throw Error('motion-invalid');
    }
    this.stopMotion();
    const cursor = new CubismMotionQueueEntry();
    cursor.setIsStarted(true);
    cursor.setStartTime(0);
    cursor.setFadeInStartTime(0);
    cursor.setEndTime(duration);
    const rate = Number(definition.Meta?.Fps);
    const fps = rate > 0 && rate <= 240 ? rate : 30;
    const events = Array.isArray(definition.UserData) ? definition.UserData.slice(0, 256)
      .filter(event => typeof event?.Time === 'number' && event.Time >= 0 && event.Time <= duration &&
        typeof event.Value === 'string')
      .map(event => ({ time: event.Time, value: event.Value.slice(0, 160) }))
      .sort((left, right) => left.time - right.time) : [];
    this.track = { motion, entry: cursor, time: 0, duration, idle, fps, events, curves: () => motion3Curves(definition) };
    this.configureFade();
  }

  setLoop(value: boolean) {
    this.loop = value;
    this.configureFade();
  }

  private configureFade() {
    if (!this.track) return;
    this.track.entry?.setEndTime(this.loop || this.track.idle || this.track.interval ? -1 : this.track.duration);
  }

  setInterval(start: number, end: number) {
    const track = this.track;
    if (!track || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > track.duration || end <= start) {
      return false;
    }
    track.interval = [start, end];
    this.seek(start);
    this.configureFade();
    return true;
  }

  clearInterval() {
    if (!this.track) return;
    this.track.interval = undefined;
    this.configureFade();
  }

  stopMotion() {
    this.track?.motion?.release();
    this.track = null;
  }

  seek(seconds: number) {
    if (!this.track) return;
    this.track.time = clamp(seconds, 0, this.track.duration);
    this.physicsValues = null;
  }

  get hasPhysics() { return Boolean(this._physics || this.legacy?.hasPhysics); }
  get hasPhysicsForces() { return Boolean(this._physics); }
  get hasPose() { return Boolean(this._pose || this.legacy?.hasPose); }
  get hasBlink() { return Boolean(this._eyeBlink); }
  get hasBreath() { return Boolean(this.breathParameter); }
  get hasFollow() { return this.parameters.some(Boolean); }
  get hasHitboxes() { return this.hitboxDrawables.length > 0; }
  get hasMotionSync() { return Boolean(this.motionSyncConfig); }

  async setMotionSyncAudio(blob: Blob, mapping?: string) {
    if (!this.motionSyncConfig || this.disposed) return;
    const generation = ++this.motionSyncGeneration;
    const playback = await prepareMotionSync(this.getModel(), this.motionSyncConfig, blob, mapping,
      () => generation === this.motionSyncGeneration && !this.disposed);
    if (generation !== this.motionSyncGeneration || this.disposed) playback.release();
    else this.motionSyncPlayback = playback;
  }

  resetMotionSync() {
    this.motionSyncGeneration++;
    this.motionSyncPlayback?.release();
    this.motionSyncPlayback = undefined;
    this.motionSyncTime = -1;
  }
  get validHitboxIds() {
    return new Set<string>(this.spec.hitAreas.filter((area: { id: string }) =>
      this.getModel().getDrawableIndex(id(area.id)) >= 0).map((area: { id: string }) => area.id));
  }
  get hasPartBoxes() { return this.drawableParts.some(part => part >= 0); }

  setPartNames(metadata: unknown) {
    if (!Array.isArray(metadata)) return;
    const names = new Map<string, string>();
    for (const entry of metadata) {
      if (typeof entry?.Id === 'string' && typeof entry.Name === 'string' && entry.Name.trim()) {
        names.set(entry.Id, entry.Name.trim().slice(0, 120));
      }
    }
    this.partNames = this.partNames.map(name => names.get(name) ?? name);
  }

  private indexPhysics(buffer: ArrayBuffer) {
    const definition = JSON.parse(new TextDecoder().decode(buffer));
    if (!Array.isArray(definition.PhysicsSettings)) return;
    const names = new Map<string, string>();
    if (Array.isArray(definition.Meta?.PhysicsDictionary)) {
      for (const item of definition.Meta.PhysicsDictionary) {
        if (typeof item?.Id === 'string' && typeof item.Name === 'string') names.set(item.Id, item.Name);
      }
    }
    for (const setting of definition.PhysicsSettings) {
      if (typeof setting?.Id !== 'string') continue;
      const group = names.get(setting.Id) || setting.Id;
      for (const input of [true, false]) {
        const mappings = input ? setting.Input : setting.Output;
        if (!Array.isArray(mappings)) continue;
        for (const mapping of mappings) {
          const parameter = input ? mapping?.Source?.Id : mapping?.Destination?.Id;
          if (typeof parameter !== 'string') continue;
          const links = this.physicsParameters.get(parameter) ?? [];
          if (!links.some(link => link.group === group && link.input === input)) links.push({ group, input });
          this.physicsParameters.set(parameter, links);
        }
      }
    }
  }

  getParameterInspection(index: number) {
    const model = this.getModel();
    const id = String(model.getParameterId(index).getString());
    return { id, links: this.physicsParameters.get(id) ?? [] };
  }

  getPartInspection(part: number) {
    const model = this.getModel();
    const order = model.getRenderOrders();
    const masks = model.getDrawableMasks();
    return this.drawableParts.flatMap((owner, index) => {
      if (owner !== part) return [];
      const id = String(model.getDrawableId(index).getString());
      return [{
        id, order: order[index], texture: model.getDrawableTextureIndex(index),
        masks: Array.from(masks[index] ?? [], mask => String(model.getDrawableId(mask).getString())),
        inverted: model.getDrawableInvertedMaskBit(index), userData: this.meshUserData.get(id) ?? []
      }];
    }).sort((left, right) => right.order - left.order);
  }

  setMeshUserData(bytes: ArrayBuffer) {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data?.Version !== 3 || !Array.isArray(data.UserData)) throw Error('invalid-json');
    const model = this.getModel();
    const meshes = new Set(Array.from({ length: model.getDrawableCount() },
      (_, index) => String(model.getDrawableId(index).getString())));
    this.meshUserData.clear();
    for (const entry of data.UserData.slice(0, 8192)) {
      if (entry?.Target !== 'ArtMesh' || !meshes.has(entry.Id) || typeof entry.Value !== 'string') continue;
      const value = entry.Value.trim().slice(0, 1024);
      const values = this.meshUserData.get(entry.Id) ?? [];
      if (value && values.length < 8 && !values.includes(value)) {
        values.push(value);
        this.meshUserData.set(entry.Id, values);
      }
    }
  }

  getTextureMeshes() {
    if (this.selectedPart === null) return [];
    const model = this.getModel();
    return this.drawableParts.flatMap((part, index) => part === this.selectedPart ? [{
      texture: model.getDrawableTextureIndex(index), uv: model.getDrawableVertexUvs(index), edges: this.edges(index)
    }] : []);
  }

  setForce(axis: 'gravity' | 'wind', direction: 'x' | 'y', value: number) {
    const options = this._physics?.getOption();
    if (options) options[axis][direction] = value;
  }

  getForce(axis: 'gravity' | 'wind', direction: 'x' | 'y') {
    return this._physics?.getOption()[axis][direction] ?? (axis === 'gravity' && direction === 'y' ? -1 : 0);
  }

  getFields(kind: 'parameters' | 'parts') {
    const model = this.getModel();
    const parts = kind === 'parts';
    return Array.from({ length: parts ? model.getPartCount() : model.getParameterCount() }, (_, index) => ({
      index,
      id: (parts ? model.getPartId(index) : model.getParameterId(index)).getString(),
      min: parts ? 0 : model.getParameterMinimumValue(index),
      max: parts ? 1 : model.getParameterMaximumValue(index),
      defaultValue: parts ? this.partDefaults[index] : model.getParameterDefaultValue(index)
    }));
  }

  getValue(kind: 'parameters' | 'parts', index: number) {
    const model = this.getModel();
    return kind === 'parts' ? model.getPartOpacityByIndex(index) : model.getParameterValueByIndex(index);
  }

  expression(buffer?: ArrayBuffer) {
    if (!buffer) {
      this._expressionManager.stopAllMotions();
      return;
    }
    const definition = JSON.parse(new TextDecoder().decode(buffer));
    if (this.legacy) buffer = legacyExpression(definition);
    const expression = this.loadExpression(buffer, buffer.byteLength, '');
    if (!expression) throw Error('expression-invalid');
    this._expressionManager.startMotion(expression, true);
  }

  lookAt(x: number, y: number) {
    this.setDragging(this.follow ? clamp((x - this.panX) / (this.canvas.clientWidth * .4), -1, 1) : 0,
      this.follow ? clamp((this.panY - y) / (this.canvas.clientHeight * .4), -1, 1) : 0);
  }

  hit(x: number, y: number) {
    if (!this.visible || this.opacity <= 0) return undefined;
    const { x: modelX, y: modelY } = this.modelPoint(x, y);
    return this.spec.hitAreas.find((area: { id: string }) => this.isHit(id(area.id), modelX, modelY)) as
      { id: string; name: string } | undefined;
  }

  containsPoint(x: number, y: number) {
    const point = this.modelPoint(x, y);
    const bounds = this.bounds;
    return this.visible && this.opacity > 0 && Number.isFinite(point.x) &&
      Math.abs(point.x - bounds.x) <= bounds.width / 2 && Math.abs(point.y - bounds.y) <= bounds.height / 2;
  }

  private modelPoint(x: number, y: number) {
    const { bounds, panX, panY, scale } = this;
    const angle = this.rotation * Math.PI / 180;
    const aroundX = (x - panX) / scale, aroundY = (panY - y) / scale;
    const modelX = (Math.cos(angle) * aroundX - Math.sin(angle) * aroundY) * (this.flipX ? -1 : 1);
    const modelY = (Math.sin(angle) * aroundX + Math.cos(angle) * aroundY) * (this.flipY ? -1 : 1);
    return { x: modelX + bounds.x, y: modelY + bounds.y };
  }

  zoomAt(x: number, y: number, factor: number, dx = 0, dy = 0) {
    const next = clamp(this.zoom * factor, .25, 8);
    const ratio = next / this.zoom;
    this.panX = x - (x - this.panX) * ratio + dx;
    this.panY = y - (y - this.panY) * ratio + dy;
    this.zoom = next;
  }

  reset() {
    this.panX = this.panY = 0;
    this.zoom = 1;
    this.bounds = vertexBounds(this.getModel(), this.framingExcluded);
  }

  resize() {
    const { canvas } = this;
    const size = Math.min(Math.min(window.devicePixelRatio || 1, 2) * PlayerModel.renderScale, this.maxRenderSize /
      Math.max(1, canvas.clientWidth, canvas.clientHeight));
    const width = Math.max(1, Math.round(canvas.clientWidth * size));
    const height = Math.max(1, Math.round(canvas.clientHeight * size));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width; canvas.height = height;
    }
    if (this.getRenderer() && (this.renderWidth !== width || this.renderHeight !== height)) {
      this.getRenderer().setRenderTargetSize(width, height);
      this.renderWidth = width;
      this.renderHeight = height;
    }
  }

  private paintHitboxes(context: CanvasRenderingContext2D, matrix: CubismMatrix44, width: number, height: number) {
    const transform = matrix.getArray();
    const screen = (x: number, y: number) => ({
      x: (1 + transform[0] * x + transform[4] * y + transform[12]) * width / 2,
      y: (1 - transform[1] * x - transform[5] * y - transform[13]) * height / 2
    });
    const model = this.getModel();
    context.font = '12px system-ui, sans-serif';
    context.lineJoin = 'round';
    for (const { index, name } of this.hitboxDrawables) {
      const vertices = model.getDrawableVertices(index);
      const count = model.getDrawableVertexCount(index);
      let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
      for (let i = 0; i < count * 2; i += 2) {
        left = Math.min(left, vertices[i]);
        right = Math.max(right, vertices[i]);
        bottom = Math.min(bottom, vertices[i + 1]);
        top = Math.max(top, vertices[i + 1]);
      }
      if (!(right > left && top > bottom)) continue;
      // Cubism checks the drawable's vertex bounds in model space.
      const corners = [screen(left, top), screen(right, top), screen(right, bottom), screen(left, bottom)];
      context.beginPath();
      context.moveTo(corners[0].x, corners[0].y);
      for (const corner of corners.slice(1)) context.lineTo(corner.x, corner.y);
      context.closePath();
      const labelX = Math.min(...corners.map(corner => corner.x)) + 2;
      const labelY = Math.min(...corners.map(corner => corner.y)) - 4;
      context.strokeStyle = 'rgba(0, 0, 0, .8)';
      context.lineWidth = 4;
      context.stroke();
      context.strokeText(name, labelX, labelY);
      context.strokeStyle = context.fillStyle = '#49dcff';
      context.lineWidth = 1.5;
      context.stroke();
      context.fillText(name, labelX, labelY);
    }
  }

  partBoxHits(x: number, y: number) {
    if (this.disposed || !this.showPartBoxes || !this.visible || this.opacity <= 0) return [];
    const point = this.modelPoint(x, y);
    const padding = 9 / this.scale;
    const order = this.getModel().getRenderOrders();
    return this.partBoxes.flatMap(box => {
      const caption = box.caption;
      if (caption && x >= caption.left - 4 && x <= caption.right + 4 &&
          y >= caption.top - 4 && y <= caption.bottom + 4) return [{ box, distance: 0 }];
      if (point.x < box.left - padding || point.x > box.right + padding ||
          point.y < box.bottom - padding || point.y > box.top + padding) return [];
      const distance = Math.min(Math.abs(point.x - box.left), Math.abs(point.x - box.right),
        Math.abs(point.y - box.bottom), Math.abs(point.y - box.top)) * this.scale;
      return distance <= 9 ? [{ box, distance }] : [];
    }).sort((left, right) => order[right.box.front] - order[left.box.front])
      .map(({ box, distance }) => ({ part: box.part, distance }));
  }

  private edges(index: number) {
    const cached = this.meshEdges.get(index);
    if (cached) return cached;
    const triangles = this.getModel().getDrawableVertexIndices(index);
    const pairs: number[] = [];
    const seen = new Set<number>();
    for (let i = 0; i + 2 < triangles.length; i += 3) {
      for (let side = 0; side < 3; side++) {
        const from = triangles[i + side], to = triangles[i + (side + 1) % 3];
        const key = Math.min(from, to) * 65536 + Math.max(from, to);
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push(from, to);
      }
    }
    const result = Uint16Array.from(pairs);
    this.meshEdges.set(index, result);
    return result;
  }

  private drawWithPartBoxes(matrix: CubismMatrix44, probePart?: number) {
    const model = this.getModel();
    const renderer = this.getRenderer();
    const painter = partBoxPainter(this.gl);
    if (!painter) {
      renderer.drawModel(this.shaders);
      return;
    }
    const order = model.getRenderOrders();
    const parts = new Map<number, PartBox>();
    for (const [index, part] of this.drawableParts.entries()) {
      if (part < 0 || (this.soloPart !== null && part !== this.soloPart) ||
          this.framingExcluded.has(index) || !model.getDrawableDynamicFlagIsVisible(index) ||
          model.getDrawableOpacity(index) <= 0 || model.getPartOpacityByIndex(part) <= 0) continue;
      const vertices = model.getDrawableVertices(index);
      if (!vertices.length) continue;
      const box = parts.get(part) ?? { part, left: Infinity, bottom: Infinity, right: -Infinity, top: -Infinity, front: index };
      for (let i = 0; i < vertices.length; i += 2) {
        box.left = Math.min(box.left, vertices[i]);
        box.bottom = Math.min(box.bottom, vertices[i + 1]);
        box.right = Math.max(box.right, vertices[i]);
        box.top = Math.max(box.top, vertices[i + 1]);
      }
      if (order[index] > order[box.front]) box.front = index;
      parts.set(part, box);
    }
    if (probePart === undefined) {
      this.partBoxes = [...parts.values()].filter(box => box.right > box.left && box.top > box.bottom);
    }
    const paintAfterDrawable = (index: number) => {
      if (this.soloPart !== null && this.drawableParts[index] !== this.soloPart) return;
      const box = parts.get(this.drawableParts[index]);
      if (!box) return;
      if (this.selectedPart === box.part && !this.framingExcluded.has(index) &&
          model.getDrawableDynamicFlagIsVisible(index) && model.getDrawableOpacity(index) > 0) {
        painter.mesh(model.getDrawableVertices(index), this.edges(index), matrix.getArray());
      }
      if (box.front === index && box.right > box.left && box.top > box.bottom) {
        const picking = probePart === box.part;
        painter.draw(box, matrix.getArray(), this.scale, this.selectedPart === box.part, picking);
        box.caption = painter.label(box, this.partNames[box.part], matrix.getArray(),
          this.canvas.clientWidth, this.canvas.clientHeight, picking);
      }
    };
    if (this.legacy) {
      this.legacy.renderer.drawModel(this.shaders, paintAfterDrawable);
      return;
    }
    const drawDrawable = renderer.drawDrawable;
    renderer.drawDrawable = (index, framebuffer) => {
      if (this.soloPart !== null && this.drawableParts[index] !== this.soloPart) return;
      drawDrawable.call(renderer, index, framebuffer);
      paintAfterDrawable(index);
    };
    try { renderer.drawModel(this.shaders); }
    finally { renderer.drawDrawable = drawDrawable; }
  }

  draw(delta: number, layered = false, hitboxes?: CanvasRenderingContext2D, debug = true, probePart?: number,
    fitRatio = 1) {
    const { gl, canvas, bounds } = this;
    this.resize();
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    this.scale = Math.min(width * fitRatio / bounds.width, height / bounds.height) * .82 * this.zoom;
    const sx = 2 * this.scale / width, sy = 2 * this.scale / height;
    const matrix = this.transformMatrix;
    const angle = this.rotation * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const fx = this.flipX ? -1 : 1, fy = this.flipY ? -1 : 1;
    const a = sx * cos * fx, b = -sy * sin * fx, c = sx * sin * fy, d = sy * cos * fy;
    const values = matrix.getArray();
    values[0] = a;
    values[1] = b;
    values[4] = c;
    values[5] = d;
    values[12] = 2 * this.panX / width - a * bounds.x - c * bounds.y;
    values[13] = -2 * this.panY / height - b * bounds.x - d * bounds.y;
    const model = this.getModel();
    const step = this.paused || this.previewPose ? 0 : delta * this.speed;
    const lastSample = this.parameterSamples.at(-1);
    const sampleTime = performance.now();
    const traceIndex = delta > 0 && (!lastSample || sampleTime - lastSample.time >= 50) ? this.selectedParameter : null;
    const readParameter = () => traceIndex === null ? 0 : model.getParameterValueByIndex(traceIndex);
    this._dragManager.update(delta);
    model.loadParameters();
    this.partDefaults.forEach((value, index) => model.setPartOpacityByIndex(index, value));
    model.setModelOapcity(1);
    const track = this.track;
    if (track) {
      track.time += step;
      if (step > 0 && track.interval && (track.time >= track.interval[1] || track.time < track.interval[0])) {
        const [start, end] = track.interval;
        track.time = start + Math.max(0, track.time - end) % (end - start);
      } else if (track.time > track.duration) {
        if (track.idle && step > 0 && !Number.isFinite(Number(this.idleOrder.mode))) this.onIdleEnd?.();
        track.time = this.loop || track.idle ? track.time % track.duration : track.duration;
      }
      if (track.legacy) track.legacy.apply(this.legacy!.model, track.time, Boolean(this.loop || track.idle || track.interval));
      else if (track.entry && track.motion) {
        track.entry.setIsFinished(false);
        track.motion.updateParameters(model, track.entry, track.time);
      }
    } else if (this.blink) this._eyeBlink?.updateParameters(model, step);
    const motionValue = readParameter();
    this._expressionManager.updateMotion(model, step);
    if (this.breath && this.breathParameter) {
      this.breathPhase = (this.breathPhase + step * 1.6) % (2 * Math.PI);
      model.setParameterValueById(this.breathParameter, (1 - Math.cos(this.breathPhase)) / 2, .7);
    }
    const x = this._dragManager.getX(), y = this._dragManager.getY();
    this.parameters.forEach((parameter, index) => {
      if (parameter) model.addParameterValueById(parameter, [x * 25, y * 25, x * y * -10, x * 8, x, y][index]);
    });
    const interactionValue = readParameter();
    let synchronized = false;
    try {
      if (this.localLipLevel === undefined) synchronized = this.motionSyncPlayback?.apply(this.motionSyncTime) ?? false;
    } catch {
      this.resetMotionSync();
    }
    if (!synchronized) {
      const level = this.localLipLevel ?? this.lipLevel;
      for (const lip of this.lipIds) if (level > 0) model.addParameterValueById(lip, level);
    }
    const lipValue = readParameter();
    for (const [index, value] of this.parameterEdits) model.setParameterValueByIndex(index, value);
    if (this.physics) this.legacy?.updatePhysics(step);
    if (this.physics && this._physics) {
      const values = model.getModel().parameters.values;
      if (step > 0) {
        this.physicsValues ??= new Float32Array(values.length);
        this.physicsValues.set(values);
        this._physics.evaluate(model, step);
        for (let i = 0; i < values.length; i++) this.physicsValues[i] = values[i] - this.physicsValues[i];
      } else if (this.physicsValues) {
        for (let i = 0; i < values.length; i++) if (this.physicsValues[i]) {
          model.setParameterValueByIndex(i, values[i] + this.physicsValues[i]);
        }
      }
    } else {
      this.physicsValues = null;
    }
    const physicsValue = readParameter();
    if (this.pose && this._pose) {
      this.poseParts?.forEach((value, index) => model.setPartOpacityByIndex(index, value));
      this._pose.updateParameters(model, step);
      this.poseParts ??= this.partDefaults.slice();
      for (let index = 0; index < this.poseParts.length; index++) {
        this.poseParts[index] = model.getPartOpacityByIndex(index);
      }
    } else this.poseParts = null;
    this.legacy?.updatePose(this.pose);
    for (const [index, value] of this.parameterEdits) model.setParameterValueByIndex(index, value);
    for (const [index, value] of this.partEdits) model.setPartOpacityByIndex(index, value);
    if (this.previewPose) {
      for (const [index, value] of this.previewPose.parameters) model.setParameterValueByIndex(index, value);
      for (const [index, value] of this.previewPose.parts) model.setPartOpacityByIndex(index, value);
    }
    if (this.legacy && this.soloPart !== null) {
      for (let part = 0; part < model.getPartCount(); part++) {
        if (part !== this.soloPart) model.setPartOpacityByIndex(part, 0);
      }
    }
    model.update();
    if (traceIndex !== null) {
      const values = [motionValue, interactionValue, lipValue, physicsValue, readParameter()];
      if (values.every(Number.isFinite)) {
        this.parameterSamples.push({ time: sampleTime, motion: values[0], interaction: values[1], lips: values[2],
          physics: values[3], final: values[4] });
        while (this.parameterSamples[0].time < sampleTime - traceWindow) this.parameterSamples.shift();
      }
    }
    const viewport = [0, 0, canvas.width, canvas.height];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (!layered) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    const offscreen = CubismWebGLOffscreenManager.getInstance();
    if (!layered) offscreen.beginFrameProcess(gl);
    model.setOverrideFlagForModelCullings(this.flipX !== this.flipY);
    const renderer = this.getRenderer();
    renderer.setRenderState(null, viewport);
    renderer.setMvpMatrix(matrix);
    renderer.setModelColor(1, 1, 1, this.opacity * model.getModelOapcity());
    if (this.visible) {
      if ((debug || probePart !== undefined) && this.showPartBoxes && this.opacity > 0) {
        this.drawWithPartBoxes(matrix, probePart);
      }
      else if (this.soloPart !== null && !this.legacy) {
        const drawDrawable = renderer.drawDrawable;
        renderer.drawDrawable = (index, framebuffer) => {
          if (this.drawableParts[index] === this.soloPart) drawDrawable.call(renderer, index, framebuffer);
        };
        try { renderer.drawModel(this.shaders); }
        finally { renderer.drawDrawable = drawDrawable; }
      } else renderer.drawModel(this.shaders);
    }
    if (hitboxes && this.showHitboxes && this.visible && this.opacity > 0) {
      this.paintHitboxes(hitboxes, matrix, width, height);
    }
    if (!layered) offscreen.endFrameProcess(gl);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.resetMotionSync();
    this.stopMotion();
    for (const texture of this.textures.splice(0)) texture.release();
    this.legacy?.release();
    if (this._moc && !this.getModel()) { this._moc.release(); this._moc = null; }
    this.release();
  }
}

export function drawScene(models: PlayerModel[], delta: number, overlay: HTMLCanvasElement, debug = true,
  probe?: { model: PlayerModel; part: number }, fitRatio = 1) {
  const showHitboxes = debug && models.some(model => model.showHitboxes && model.visible && model.opacity > 0);
  overlay.hidden = !showHitboxes;
  const first = models[0];
  if (!first) return;
  first.resize();
  let hitboxes: CanvasRenderingContext2D | null = null;
  if (showHitboxes) {
    const { width, height, clientWidth, clientHeight } = first.canvas;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    hitboxes = overlay.getContext('2d');
    hitboxes?.setTransform(width / Math.max(1, clientWidth), 0, 0, height / Math.max(1, clientHeight), 0, 0);
    hitboxes?.clearRect(0, 0, clientWidth, clientHeight);
  }
  const gl = first.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const offscreen = CubismWebGLOffscreenManager.getInstance();
  offscreen.beginFrameProcess(gl);
  try {
    for (const model of models) model.draw(delta, true, hitboxes ?? undefined, debug,
      probe?.model === model ? probe.part : undefined, fitRatio);
  } finally {
    offscreen.endFrameProcess(gl);
  }
}
