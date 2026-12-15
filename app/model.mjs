import path from 'node:path';
import { legacyTriggers } from './formats/cubism2/triggers.mjs';
import { readManifest, relativePath } from './formats/manifest/read.mjs';
import { PlayerError, inside } from './access.mjs';
import { alternateVoice } from './formats/live2dviewerex/voice.mjs';

const MiB = 1024 * 1024;
export const manifestLimit = 2 * MiB;
export function companionManifests(filename) {
  if (/\.moc3(?:\.bytes)?$/i.test(filename)) return [filename.replace(/\.moc3(?:\.bytes)?$/i, '.model3.json')];
  if (!/\.moc(?:\.bytes)?$/i.test(filename)) return [];
  const stem = filename.replace(/\.moc(?:\.bytes)?$/i, '');
  return [...new Set([`${stem}.model.json`, `${stem}.model2.json`, `${stem}.json`, 'model.json'])];
}

const types = {
  moc: [/\.moc3(?:\.bytes)?$/i, 64 * MiB, 'application/octet-stream'],
  texture: [/\.png$/i, 64 * MiB, 'image/png'],
  motion: [/\.motion3\.json$/i, 8 * MiB, 'application/json'],
  expression: [/\.exp3\.json$/i, 2 * MiB, 'application/json'],
  physics: [/\.physics3\.json$/i, 4 * MiB, 'application/json'],
  pose: [/\.pose3\.json$/i, 2 * MiB, 'application/json'],
  displayInfo: [/\.cdi3\.json$/i, 2 * MiB, 'application/json'],
  userData: [/\.userdata3\.json$/i, 2 * MiB, 'application/json'],
  motionSync: [/\.motionsync3\.json$/i, 4 * MiB, 'application/json'],
  audio: [/\.(?:wav|mp3|ogg|m4a|aac|flac|opus)$/i, 16 * MiB, 'application/octet-stream']
};
const legacyTypes = {
  ...types,
  moc: [/\.moc(?:\.bytes)?$/i, 64 * MiB, 'application/octet-stream'],
  motion: [/\.mtn$/i, 8 * MiB, 'text/plain; charset=utf-8'],
  expression: [/\.json$/i, 2 * MiB, 'application/json'],
  physics: [/\.(?:json|physics)$/i, 4 * MiB, 'application/json'],
  pose: [/\.json$/i, 2 * MiB, 'application/json']
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
const oldModel = json => !object(json?.FileReferences) && typeof json?.model === 'string' &&
  /\.moc(?:\.bytes)?$/i.test(json.model) && array(json.textures).length > 0;
const range = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 60
  ? value : undefined;

function safeName(name, fallback) {
  return name.replace(/[^\p{L}\p{N}._ ()-]/gu, '_').slice(0, 50).replace(/^[. ]+|[. ]+$/g, '') || fallback;
}

function localCopy(json, refs, model, assets, extra, legacy) {
  const formats = legacy ? legacyTypes : types;
  const names = assets.map(asset => {
    const original = formats[asset.type][0].exec(asset.name)[0];
    const suffix = original.replace(/\.bytes$/i, '');
    const stem = asset.name.slice(0, -original.length);
    return `${asset.id}-${safeName(stem, asset.type)}${suffix}`;
  });
  const assetPath = id => `assets/${names[id]}`;
  const name = safeName(model.name, 'Live2D');
  const savedAssets = assets.map((asset, index) => ({ ...asset, output: names[index] }));
  if (legacy) {
    const manifest = { ...json, model: assetPath(model.moc), textures: model.textures.map(assetPath) };
    for (const field of ['physics', 'pose']) {
      if (model[field] !== null) manifest[field] = assetPath(model[field]);
      else delete manifest[field];
    }
    if (Array.isArray(json.expressions)) {
      manifest.expressions = json.expressions.map((entry, index) => ({
        ...entry, file: assetPath(model.expressions[index].asset)
      }));
    }
    if (object(json.motions)) {
      manifest.motions = Object.fromEntries(Object.entries(json.motions).map(([group, entries], groupIndex) => [
        group, array(entries).map((entry, index) => {
          const { asset, sound } = model.motions[groupIndex].entries[index];
          const motion = { ...entry, file: assetPath(asset) };
          if (sound === null) delete motion.sound;
          else motion.sound = assetPath(sound);
          return motion;
        })
      ]));
    }
    return { name, legacy, manifest, assets: savedAssets };
  }
  const rewritten = {
    Moc: assetPath(model.moc),
    Textures: model.textures.map(assetPath)
  };
  for (const [field, id] of Object.entries({ Physics: model.physics, Pose: model.pose, DisplayInfo: model.displayInfo, ...extra })) {
    if (id !== null) rewritten[field] = assetPath(id);
  }
  if (Array.isArray(refs.Expressions)) {
    rewritten.Expressions = refs.Expressions.map((entry, index) => ({
      ...entry, File: assetPath(model.expressions[index].asset)
    }));
  }
  if (object(refs.Motions)) {
    rewritten.Motions = Object.fromEntries(Object.entries(refs.Motions).map(([group, entries], groupIndex) => [
      group, array(entries).map((entry, index) => {
        const { asset, sound } = model.motions[groupIndex].entries[index];
        const motion = { ...entry, File: assetPath(asset) };
        if (sound === null) delete motion.Sound;
        else motion.Sound = assetPath(sound);
        return motion;
      })
    ]));
  }
  return {
    name, manifest: { ...json, FileReferences: rewritten },
    assets: savedAssets
  };
}

function resolveLocal(file, value, extension) {
  if (!extension.test(value) || /[\\:]/.test(value) || value.startsWith('/') || value.split('/').includes('..')) {
    return null;
  }
  const root = path.posix.dirname(file);
  const full = path.posix.join(root, value);
  return inside(root, full) ? { file: full, name: path.posix.basename(full) } : null;
}

export function parseModel(buffer, file, { resolve = resolveLocal, filename = path.posix.basename(file), copy = false, compatible = false } = {}) {
  let json;
  try { json = readManifest(buffer, compatible, oldModel); }
  catch { throw new PlayerError('invalid-json'); }
  const legacy = oldModel(json);
  const formats = legacy ? legacyTypes : types;
  const refs = legacy ? {
    Moc: json.model, Textures: json.textures, Physics: json.physics, Pose: json.pose,
    Expressions: array(json.expressions).map(entry => ({ File: entry?.file, Name: entry?.name })),
    Motions: Object.fromEntries(Object.entries(object(json.motions) ? json.motions : {}).map(([group, entries]) => [
      group, array(entries).map(entry => ({
        File: entry?.file, Sound: entry?.sound, Text: entry?.text,
        FadeInTime: entry?.fade_in / 1000, FadeOutTime: entry?.fade_out / 1000
      }))
    ]))
  } : json?.FileReferences;
  if ((!legacy && json?.Version !== 3) || !object(refs) || typeof refs.Moc !== 'string' || !array(refs.Textures).length) {
    throw new PlayerError('not-model');
  }
  const assets = [];
  const invalidReferences = [];
  const byReference = new Map();
  function register(value, type, required = false) {
    if (compatible) value = relativePath(value);
    const [extension, maximum, mime] = formats[type];
    const location = typeof value === 'string' && value.length <= 1024 && !/[\x00-\x1f\x7f\\]/.test(value)
      ? resolve(file, value, extension) : null;
    if (!location) {
      throw new PlayerError('invalid-reference', 400, typeof value === 'string' ? value.slice(0, 120) : undefined);
    }
    if (byReference.has(location.file)) return byReference.get(location.file);
    if (assets.length >= 512) throw new PlayerError('too-many-resources', 413);
    const reference = /^[^/:?#]+(?:\/[^/:?#]+)*$/.test(value) && !value.split('/').includes('..') ? value : undefined;
    const item = { id: assets.length, ...location, type, maximum, mime, required, reference };
    assets.push(item);
    byReference.set(location.file, item.id);
    return item.id;
  }
  const moc = register(refs.Moc, 'moc', true);
  if (refs.Textures.length > 16) throw new PlayerError('too-many-resources', 413);
  const textures = refs.Textures.map(value => register(value, 'texture', true));
  const physics = optionalAsset(refs.Physics, 'physics');
  const pose = optionalAsset(refs.Pose, 'pose');
  const displayInfo = optionalAsset(refs.DisplayInfo, 'displayInfo');
  function optionalAsset(value, type, context) {
    if (value == null || value === '') return null;
    try { return register(value, type); }
    catch (error) {
      if (error.code !== 'invalid-reference') throw error;
      if (invalidReferences.length < 128) invalidReferences.push({ type, context });
      return null;
    }
  }
  const expressions = array(refs.Expressions).map(entry => {
    const asset = compatible ? optionalAsset(entry?.File ?? false, 'expression') : register(entry?.File, 'expression');
    if (asset === null) return null;
    const name = typeof entry?.Name === 'string' && entry.Name ? entry.Name : assets[asset].name.replace(/(?:\.exp3)?\.json$/i, '');
    return { name: name.slice(0, 120), asset };
  });
  const motions = Object.entries(object(refs.Motions) ? refs.Motions : {}).map(([name, entries]) => ({
    name: name.slice(0, 120),
    entries: array(entries).map(entry => {
      const asset = compatible ? optionalAsset(entry?.File ?? false, 'motion', name.slice(0, 120)) : register(entry?.File, 'motion');
      if (asset === null) return null;
      const sound = optionalAsset(entry.Sound, 'audio', assets[asset].name);
      if (legacy && sound !== null) {
        const alternate = alternateVoice(json.version, file, entry.File, entry.Sound);
        if (alternate) assets[sound].fallback ??= resolve(file, alternate, formats.audio[0]);
      }
      return { asset, sound, name: assets[asset].name.replace(/\.(?:motion3\.json|mtn)$/i, ''),
        invalidSound: sound === null && entry.Sound != null && entry.Sound !== '' ? true : undefined,
        text: typeof entry.Text === 'string' ? entry.Text.trim().slice(0, 2000) || undefined : undefined,
        motionSync: typeof entry.MotionSync === 'string' ? entry.MotionSync.slice(0, 120) : undefined,
        fadeIn: range(entry.FadeInTime), fadeOut: range(entry.FadeOutTime) };
    })
  }));
  if (compatible) {
    // Keep original metadata aligned when writing a sanitized local copy.
    const original = legacy ? json : refs;
    const key = legacy ? 'expressions' : 'Expressions';
    if (Array.isArray(original[key])) original[key] = original[key].filter((_, index) => expressions[index]);
    const groups = original[legacy ? 'motions' : 'Motions'];
    if (object(groups)) Object.keys(groups).forEach((group, index) => {
      const rows = motions[index].entries;
      groups[group] = array(groups[group]).filter((_, i) => rows[i]);
      motions[index].entries = rows.filter(Boolean);
    });
  }
  function ids(name) {
    return array(array(json.Groups).find(group => group?.Name === name && group.Target === 'Parameter')?.Ids)
      .filter(id => typeof id === 'string' && id.length <= 128).slice(0, 32);
  }
  const areas = legacy ? array(json.hit_areas).map(area => ({ Name: area?.name, Id: area?.id })) : array(json.HitAreas);
  const hitAreas = areas.slice(0, 32)
    .filter(area => typeof area?.Name === 'string' && typeof area.Id === 'string')
    .map(({ Name, Id }) => ({ name: Name.slice(0, 120), id: Id.slice(0, 128) }));
  const motionSync = optionalAsset(refs.MotionSync, 'motionSync');
  const userData = optionalAsset(refs.UserData, 'userData');
  const name = legacy && typeof json.name === 'string' && json.name.trim() ? json.name.trim().slice(0, 120)
    : filename.replace(/(?:\.model[2-5]?)?\.json$/i, '') || 'Live2D';
  const model = { name, moc, textures, physics, pose, displayInfo, motionSync, userData, expressions: expressions.filter(Boolean), motions, hitAreas,
    eyes: legacy ? ['PARAM_EYE_L_OPEN', 'PARAM_EYE_R_OPEN'] : ids('EyeBlink'),
    lips: legacy ? ['PARAM_MOUTH_OPEN_Y'] : ids('LipSync') };
  if (invalidReferences.length) model.invalidReferences = invalidReferences;
  if (legacy) Object.assign(model, { legacy, initParams: array(json.init_param).slice(0, 512),
    initParts: array(json.init_parts_visible).slice(0, 512) });
  if (legacy) legacyTriggers(json.trigger, model);
  if (!copy) return { assets, model };
  return { assets, model, copy: localCopy(json, refs, model, assets, {
    UserData: userData,
    MotionSync: motionSync
  }, legacy) };
}
