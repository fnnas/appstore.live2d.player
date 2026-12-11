import { isMessageKey, msg, t, type Text } from '../i18n';
import { resourceKind, type Asset } from '../inspection';
import { legacyMotion } from '../formats/cubism2/animation';
import { normalizeMotion } from '../formats/motion3/normalize.mjs';

type HitArea = { id: string; name: string };
export type ModelCheck = {
  name: string;
  legacy: boolean;
  assets: Asset[];
  parameters: Set<string>;
  parts: Set<string>;
  hitAreas: HitArea[];
  validHitAreas: Set<string>;
  invalidReferences?: { type: string; context?: string }[];
  probe: (asset: Asset, signal: AbortSignal) => Promise<string | undefined>;
  open: (asset: Asset, signal: AbortSignal) => Promise<Response>;
  contentError: (id: number) => string | undefined;
};
export type CheckReport = {
  name: string;
  deep: boolean;
  count: number;
  unconfigured: (() => string)[];
  issues: { name: Text; detail: Text }[];
};

const optional = ['motion', 'expression', 'audio', 'physics', 'pose', 'motionSync', 'displayInfo', 'userData'];
const clean = (value: string) => value.replace(/[\x00-\x1f\x7f]/g, ' ');
const label = (asset: Asset) => clean(asset.reference ?? asset.name.split(/[\\/]/).at(-1) ?? '');
const deepTypes = new Set(['motion', 'audio']);

function reason(code: string) {
  const key = `error.${code}`;
  if (code === 'remote-probe-unsupported') return msg('modelCheckProbeUnsupported');
  if (code === 'audio-decode-failed') return msg('audioDecodeFailed');
  if (code === 'audio-check-timeout') return msg('modelCheckAudioTimeout');
  return isMessageKey(key) ? msg(key) : msg('modelCheckUnavailable');
}

function checkMotion(model: ModelCheck, bytes: ArrayBuffer) {
  const missing = new Set<string>();
  let repaired = false;
  if (model.legacy) {
    for (const id of legacyMotion(bytes, {}).targets) {
      const part = /^VISIBLE:(.+)$/i.exec(id);
      if (part ? !model.parts.has(part[1]) : !model.parameters.has(id)) missing.add(id);
    }
  } else {
    const motion = normalizeMotion(bytes);
    repaired = motion.bytes !== bytes;
    for (const curve of motion.definition.Curves) {
      const known = curve.Target === 'Parameter' ? model.parameters : curve.Target === 'PartOpacity' ? model.parts : undefined;
      if (known && !known.has(curve.Id)) missing.add(curve.Id);
    }
  }
  const issues: Text[] = [];
  if (repaired) issues.push(msg('modelCheckMotionRepaired'));
  if (missing.size) {
    const ids = [...missing].slice(0, 12).map(id => clean(id.slice(0, 120))).join(', ');
    issues.push(msg('modelCheckUnknownTargets', { ids: missing.size > 12 ? `${ids}…` : ids }));
  }
  return issues;
}

async function checkAudio(data: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const audio = document.createElement('audio');
  const source = URL.createObjectURL(data);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  let timeout: () => void;
  try {
    await new Promise<void>((resolve, reject) => {
      timeout = () => reject(Error('audio-check-timeout'));
      deadline.addEventListener('abort', timeout, { once: true });
      audio.onloadeddata = () => resolve();
      audio.onerror = () => reject(Error('audio-decode-failed'));
      audio.preload = 'auto';
      audio.src = source;
    });
  } finally {
    deadline.removeEventListener('abort', timeout!);
    audio.onloadeddata = audio.onerror = null;
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(source);
  }
}

export async function runModelCheck(model: ModelCheck, deep: boolean, signal: AbortSignal,
  progress: (done: number, total: number) => void): Promise<CheckReport> {
  const { assets, invalidReferences = [], hitAreas, validHitAreas } = model;
  const configured = new Set([...assets, ...invalidReferences].map(asset => asset.type));
  const unconfigured = optional.filter(type => !configured.has(type)).map(type => msg(resourceKind(type)));
  if (!hitAreas.length) unconfigured.push(msg('modelCheckHitAreas'));
  const issues: CheckReport['issues'] = invalidReferences.map(({ type, context }) => ({
    name: () => context ? `${t(resourceKind(type))} · ${clean(context.split(/[\\/]/).at(-1) ?? '')}` : t(resourceKind(type)),
    detail: msg('error.invalid-reference')
  }));
  for (const { id, name } of hitAreas) {
    if (!validHitAreas.has(id)) issues.push({ name: `${clean(name || id)} (${clean(id)})`, detail: msg('hitboxNoDrawables') });
  }

  let next = 0, done = 0;
  const byAsset: CheckReport['issues'][] = [];
  progress(done, assets.length);
  async function worker() {
    for (let index = next++; index < assets.length; index = next++) {
      signal.throwIfAborted();
      const asset = assets[index];
      const details: Text[] = [];
      try {
        if (deep && deepTypes.has(asset.type) && !asset.error) {
          const response = await model.open(asset, signal);
          if (asset.type === 'motion') details.push(...checkMotion(model, await response.arrayBuffer()));
          else await checkAudio(await response.blob(), signal);
        } else {
          const problem = await model.probe(asset, signal);
          if (problem) details.push(reason(problem));
          else if (asset.error) details.push(msg('modelCheckReopen'));
          else {
            const contentError = model.contentError(asset.id);
            if (contentError) details.push(reason(contentError));
          }
        }
      } catch (error) {
        signal.throwIfAborted();
        details.push(reason(error instanceof Error ? error.message : 'internal'));
      }
      byAsset[index] = details.map(detail => ({ name: label(asset), detail }));
      progress(++done, assets.length);
    }
  }
  await Promise.all(deep ? [worker()] : [worker(), worker()]);
  signal.throwIfAborted();
  return { name: clean(model.name.split(/[\\/]/).at(-1) ?? ''), deep, count: assets.length,
    unconfigured, issues: issues.concat(byAsset.flat()) };
}
