import type { CubismMatrix44 } from '@cubism/math/cubismmatrix44';

type Runtime = Window & {
  Live2D?: { glContext: unknown[]; frameBuffers: any[]; fTexture: unknown[];
    setGL(gl: WebGL2RenderingContext, slot: number): void };
  Live2DModelWebGL?: { loadModel(bytes: ArrayBuffer, slot: number): any };
  PhysicsHair?: { new(): any; Src: Record<string, unknown> };
};
type Id = { getString(): string };
const name = (value: string): Id => ({ getString: () => value });
const runtime = window as Runtime;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
let loading: Promise<void> | undefined;

export function loadCubism2(url: string): Promise<void> {
  if (runtime.Live2DModelWebGL && runtime.Live2D) return Promise.resolve();
  return loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    const fail = () => {
      script.remove();
      reject(Error('legacy-runtime'));
    };
    script.onload = () => runtime.Live2D && runtime.Live2DModelWebGL ? resolve() : fail();
    script.onerror = fail;
    document.head.append(script);
  }).catch(error => {
    loading = undefined;
    throw error;
  });
}

export function createLegacyModel(gl: WebGL2RenderingContext, moc: ArrayBuffer, spec: any) {
  if (!runtime.Live2DModelWebGL || !runtime.Live2D) throw Error('legacy-runtime');
  if (moc.byteLength < 4 || new DataView(moc).getUint32(0) >>> 8 !== 0x6d6f63) throw Error('moc-invalid');
  const core = runtime.Live2D;
  const vacant = core.glContext.findIndex(value => !value);
  const slot = vacant < 0 ? core.glContext.length : vacant;
  core.setGL(gl, slot);
  let raw: any;
  const release = () => {
    const mask = core.frameBuffers[slot];
    if (mask) {
      gl.deleteFramebuffer(mask.framebuffer);
      gl.deleteRenderbuffer(mask.renderbuffer);
      gl.deleteTexture(mask.texture);
    }
    delete core.frameBuffers[slot];
    delete core.fTexture[slot];
    delete core.glContext[slot];
    if (!raw) return;
    for (const resource of Object.values(raw.getDrawParam())) {
      if (resource instanceof WebGLProgram) gl.deleteProgram(resource);
      else if (resource instanceof WebGLShader) gl.deleteShader(resource);
      else if (resource instanceof WebGLBuffer) gl.deleteBuffer(resource);
    }
  };

  try {
    raw = runtime.Live2DModelWebGL.loadModel(moc, slot);
    const context = raw.getModelContext();
    if (!(raw.getCanvasWidth() > 0 && raw.getCanvasHeight() > 0) || !context?.clipManager) throw Error('moc-invalid');
    if (!core.frameBuffers[slot]) context.clipManager.curFrameNo = context.clipManager.getMaskRenderTexture();
    raw.setPremultipliedAlpha(true);
    const draw = raw.getDrawParam();
    // These arrays belong to the Cubism 2.1 Web core. Use the core's own
    // accessors for mutations and guard metadata absent in other builds.
    const parameterIds: string[] = Array.from(context._$pb ?? [], (entry: any) => entry?.id).filter(Boolean);
    const partIds: string[] = Array.from(context._$F2 ?? [], (part: any) => part?._$NL?.id ?? '');
    const parameterIndexes = new Map(parameterIds.map((parameter, index) => [parameter, index]));
    const parts = new Map(partIds.map((part, index) => [part, index]));
    const drawables = Array.from({ length: context._$aS?.length ?? 0 }, (_, index) => raw.getDrawData(index));
    const owners = drawables.map((_, index) => context._$8b?.[index]?._$IP ?? -1);
    const rawMasks = drawables.map(drawable => drawable?.getClipIDList());
    const masks = rawMasks.map(list => Array.isArray(list)
      ? list.map(id => raw.getDrawDataIndex(typeof id === 'string' ? id : id.id)).filter(index => index >= 0)
      : []);
    const indices = drawables.map(drawable => {
      const values = drawable?.getIndexArray();
      return values instanceof Int16Array ? new Uint16Array(values.buffer, values.byteOffset, values.length) : new Uint16Array();
    });
    const orders = new Int32Array(drawables.length);
    let orderDirty = true;
    const getOrders = () => {
      if (orderDirty) {
        const sorted = drawables.map((_, index) => index)
          .sort((a, b) => (context._$8b[a]?._$Us ?? 0) - (context._$8b[b]?._$Us ?? 0) || a - b);
        sorted.forEach((index, rank) => { orders[index] = rank; });
        orderDirty = false;
      }
      return orders;
    };
    const emptyVertices = new Float32Array();
    const vertices = drawables.map((drawable, index) => new Float32Array((drawable?.getNumPoints?.() ?? 0) * 2
      || raw.getTransformedPoints(index)?.length || 0));
    const getVertices = (index: number) => {
      const points: Float32Array | null = raw.getTransformedPoints(index);
      const result = vertices[index];
      if (!points || !result) return emptyVertices;
      for (let i = 0; i < points.length; i += 2) {
        result[i] = points[i]; result[i + 1] = -points[i + 1];
      }
      return result;
    };
    const param = (id: Id) => parameterIndexes.get(String(id.getString()));
    const visibility = new Map<string, number>();
    const valueById = (id: Id, value: number, weight = 1) => {
      const index = param(id);
      if (index !== undefined) raw.setParamFloat(index, value, weight);
      else if (String(id.getString()).startsWith('VISIBLE:')) {
        const part = String(id.getString()).slice(8);
        if (parts.has(part)) visibility.set(part, clamp(value, 0, 1));
      }
    };
    for (const setting of spec.initParams ?? []) {
      if (typeof setting?.id === 'string' && Number.isFinite(setting.value)) valueById(name(setting.id), setting.value);
    }
    for (const setting of spec.initParts ?? []) {
      const index = parts.get(setting?.id);
      if (index !== undefined && Number.isFinite(setting.value)) raw.setPartsOpacity(index, clamp(setting.value, 0, 1));
    }
    raw.saveParam();
    const defaults = parameterIds.map((_, index) => raw.getParamFloat(index));
    const noOp = () => {};
    const matrix = new Float32Array(16);
    let overrideCulling = false;
    const model = {
      getCanvasWidth: () => raw.getCanvasWidth(),
      getCanvasHeight: () => raw.getCanvasHeight(),
      getParameterCount: () => parameterIds.length,
      getParameterId: (index: number) => name(parameterIds[index]),
      getParameterMinimumValue: (index: number) => context.getParamMin(index),
      getParameterMaximumValue: (index: number) => context.getParamMax(index),
      getParameterDefaultValue: (index: number) => defaults[index],
      getParameterValueByIndex: (index: number) => raw.getParamFloat(index),
      getParameterValueById: (id: Id) => {
        const index = param(id);
        return index === undefined ? 0 : raw.getParamFloat(index);
      },
      setParameterValueByIndex: (index: number, value: number) => raw.setParamFloat(index, value),
      setParameterValueById: valueById,
      addParameterValueById: (id: Id, value: number) => {
        const index = param(id);
        if (index !== undefined) raw.addToParamFloat(index, value);
      },
      getPartId: (index: number) => name(partIds[index]),
      getPartCount: () => partIds.length,
      getPartOpacityByIndex: (index: number) => raw.getPartsOpacity(index),
      setPartOpacityByIndex: (index: number, value: number) => raw.setPartsOpacity(index, value),
      getDrawableCount: () => drawables.length,
      getDrawableIndex: (id: Id) => raw.getDrawDataIndex(String(id.getString())),
      getDrawableId: (index: number) => name(drawables[index]?.getDrawDataID()?.id ?? ''),
      getDrawableVertices: getVertices,
      getDrawableVertexCount: (index: number) => getVertices(index).length / 2,
      getDrawableVertexIndices: (index: number) => indices[index],
      getDrawableVertexUvs: (index: number) => {
        const uv = drawables[index]?._$Qi;
        if (!uv) return emptyVertices;
        return uv;
      },
      getDrawableTextureIndex: (index: number) => drawables[index]?.getTextureNo() ?? -1,
      getDrawableDynamicFlagIsVisible: (index: number) => context._$8b?.[index]?._$yo() ?? true,
      getDrawableOpacity: (index: number) => {
        const state = context._$8b?.[index];
        return state ? (drawables[index]?.getOpacity(context, state) ?? 0) * state.baseOpacity : 0;
      },
      getDrawableParentPartIndex: (index: number) => owners[index],
      getRenderOrders: getOrders,
      getDrawableMasks: () => masks,
      getDrawableInvertedMaskBit: () => false,
      setModelOapcity: noOp,
      getModelOapcity: () => 1,
      setOverrideFlagForModelCullings: (value: boolean) => { overrideCulling = value; },
      loadParameters: () => { visibility.clear(); raw.loadParam(); },
      update: () => { context.update(); orderDirty = true; }
    };
    const renderer = {
      startUp: noOp, setRenderTargetSize: noOp, setRenderState: noOp, drawDrawable: noOp,
      setIsPremultipliedAlpha: noOp,
      bindTexture: (index: number, texture: WebGLTexture) => raw.setTexture(index, texture),
      setModelColor: (r: number, g: number, b: number, a: number) => draw.setBaseColor(r, g, b, a),
      setMvpMatrix(value: CubismMatrix44) {
        matrix.set(value.getArray());
        // The legacy core's model coordinate system increases downward.
        matrix[4] *= -1;
        matrix[5] *= -1;
        raw.setMatrix(matrix);
      },
      drawModel(_shaders?: string, afterDrawable?: (index: number) => void) {
        context.preDraw(draw);
        if (!afterDrawable && !overrideCulling) {
          raw.draw();
          return;
        }
        // The mask pass has finished. Hook the color pass in the core's actual drawing order.
        const originals = drawables.map((drawable, index) => {
          const original = drawable?.draw;
          if (!original) return;
          drawable.draw = function (...args: unknown[]) {
            const culling = this.culling;
            if (overrideCulling) this.culling = false;
            try { original.apply(this, args); }
            finally { this.culling = culling; }
            afterDrawable?.(index);
          };
          return original;
        });
        try {
          raw.draw();
        } finally {
          for (const [index, original] of originals.entries()) {
            if (original) drawables[index].draw = original;
          }
        }
      }
    };
    let hairs: any[] = [];
    let physicsTime = 0;
    let poseGroups: { id: string; index: number; links: number[] }[][] = [];
    const parse = (bytes: ArrayBuffer) => JSON.parse(new TextDecoder().decode(bytes));
    return {
      model, renderer, release,
      configure(physics?: ArrayBuffer, pose?: ArrayBuffer) {
        const warnings: ('physics' | 'pose')[] = [];
        if (physics) {
          try {
            const data = parse(physics);
            const Hair = runtime.PhysicsHair;
            if (!Hair || !Array.isArray(data.physics_hair)) throw Error('physics');
            const mapping = new Map([['x', Hair.Src.SRC_TO_X], ['y', Hair.Src.SRC_TO_Y], ['angle', Hair.Src.SRC_TO_G_ANGLE]]);
            hairs = data.physics_hair.slice(0, 128).map((definition: any) => {
              const { length, regist, mass } = definition.setup;
              if (![length, regist, mass].every(Number.isFinite) || length <= 0 || mass <= 0) throw Error('physics');
              const hair = new Hair();
              hair.setup(length, regist, mass);
              for (const [routes, method] of [[definition.src, 'addSrcParam'], [definition.targets, 'addTargetParam']]) {
                if (!Array.isArray(routes)) throw Error('physics');
                for (const { id, ptype, scale, weight } of routes.slice(0, 128)) {
                  if (parameterIndexes.has(id) && mapping.has(ptype) && Number.isFinite(scale) && Number.isFinite(weight)) {
                    hair[method](mapping.get(ptype), id, scale, weight);
                  }
                }
              }
              return hair;
            });
          } catch { warnings.push('physics'); }
        }
        if (pose) {
          try {
            const data = parse(pose);
            if (!Array.isArray(data.parts_visible)) throw Error('pose');
            poseGroups = data.parts_visible.slice(0, 128).map(({ group }: any) => group.slice(0, 128)
              .flatMap(({ id, link }: any) => parts.has(id) ? [{ id, index: parts.get(id),
                links: Array.isArray(link) ? link.slice(0, 128).flatMap((item: string) => parts.has(item) ? [parts.get(item)] : []) : [] }] : []));
          } catch { warnings.push('pose'); }
        }
        return warnings;
      },
      get hasPhysics() { return hairs.length > 0; },
      get hasPose() { return poseGroups.some(group => group.length > 0); },
      updatePhysics(step: number) {
        if (!(step > 0)) return;
        physicsTime += Math.min(step, .1) * 1000;
        for (const hair of hairs) hair.update(raw, physicsTime);
      },
      updatePose(enabled: boolean) {
        if (enabled) {
          for (const group of poseGroups) {
            const active = group.find(part => (visibility.get(part.id) ?? raw.getPartsOpacity(part.index)) > 0) ?? group[0];
            for (const part of group) {
              const opacity = part === active ? 1 : 0;
              raw.setPartsOpacity(part.index, opacity);
              for (const link of part.links) raw.setPartsOpacity(link, opacity);
              visibility.delete(part.id);
            }
          }
        }
        for (const [part, opacity] of visibility) raw.setPartsOpacity(parts.get(part), opacity);
      }
    };
  } catch {
    release();
    throw Error('moc-invalid');
  }
}

export function legacyMotion(bytes: ArrayBuffer, settings: { fadeIn?: number; fadeOut?: number }) {
  const entries = new Map<string, string>();
  for (const line of new TextDecoder().decode(bytes).split(/[\r\n]+/)) {
    const match = /^\s*([^\s#=]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) entries.set(match[1], match[2]);
  }
  const rate = Number(entries.get('$fps'));
  const fps = rate >= 1 && rate <= 240 ? rate : 30;
  const curves: { id: Id; values: number[] }[] = [];
  let length = 0;
  for (const [key, input] of entries) {
    if (/^[$]|^(?:FADEIN|FADEOUT|LAYOUT):/.test(key) || !input) continue;
    const values = input.split(',').map(Number);
    if (!values.every(Number.isFinite)) throw Error('motion-invalid');
    curves.push({ id: name(key), values });
    length = Math.max(length, values.length);
  }
  if (!curves.length) throw Error('motion-invalid');
  const duration = length / fps;
  const fadeIn = settings.fadeIn ?? Math.max(0, Number(entries.get('$fadein')) || 0) / 1000;
  const fadeOut = settings.fadeOut ?? Math.max(0, Number(entries.get('$fadeout')) || 0) / 1000;
  const easing = (fraction: number) => (1 - Math.cos(Math.PI * clamp(fraction, 0, 1))) / 2;
  return { duration, fps, apply(model: { setParameterValueById(id: Id, value: number, weight: number): void },
    time: number, looping: boolean) {
    const fade = (fadeIn ? easing(time / fadeIn) : 1) * (fadeOut && !looping ? easing((duration - time) / fadeOut) : 1);
    const frame = time * fps;
    for (const { id, values } of curves) {
      const first = Math.min(values.length - 1, Math.floor(frame));
      const next = Math.min(values.length - 1, first + 1);
      model.setParameterValueById(id, values[first] + (values[next] - values[first]) * (frame % 1), fade);
    }
  } };
}

export function legacyExpression(definition: any) {
  if (!Array.isArray(definition?.params)) throw Error('expression-invalid');
  const parameters = definition.params.slice(0, 512).flatMap(({ id, val, def, calc }: any) => {
    if (typeof id !== 'string' || !Number.isFinite(val)) return [];
    if (calc === 'set') return [{ Id: id, Value: val, Blend: 'Overwrite' }];
    if (calc === 'mult') return [{ Id: id, Value: val / (Number.isFinite(def) && def !== 0 ? def : 1), Blend: 'Multiply' }];
    return [{ Id: id, Value: val - (Number.isFinite(def) ? def : 0), Blend: 'Add' }];
  });
  const fade = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 60000 ? value / 1000 : undefined;
  return new TextEncoder().encode(JSON.stringify({ Type: 'Live2D Expression', Parameters: parameters,
    FadeInTime: fade(definition.fade_in), FadeOutTime: fade(definition.fade_out) })).buffer;
}
