import path from 'node:path';
import { PlayerError, inside } from './access.mjs';

const MiB = 1024 * 1024;
export const manifestLimit = 2 * MiB;
const types = {
  moc: [/\.moc3$/i, 64 * MiB, 'application/octet-stream'],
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
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
const range = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 60
  ? value : undefined;

function safeName(name, fallback) {
  return name.replace(/[^\p{L}\p{N}._ ()-]/gu, '_').slice(0, 50).replace(/^[. ]+|[. ]+$/g, '') || fallback;
}

function localCopy(json, refs, model, assets, extra) {
  const names = assets.map(asset => {
    const suffix = types[asset.type][0].exec(asset.name)[0];
    const stem = asset.name.slice(0, -suffix.length);
    return `${asset.id}-${safeName(stem, asset.type)}${suffix}`;
  });
  const assetPath = id => `assets/${names[id]}`;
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
  const name = safeName(model.name, 'Live2D');
  return {
    name, manifest: { ...json, FileReferences: rewritten },
    assets: assets.map((asset, index) => ({ ...asset, output: names[index] }))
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

export function parseModel(buffer, file, { resolve = resolveLocal, filename = path.posix.basename(file), copy = false } = {}) {
  let json;
  try { json = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new PlayerError('invalid-json'); }
  const refs = json?.FileReferences;
  if (json?.Version !== 3 || !object(refs) || typeof refs.Moc !== 'string' || !array(refs.Textures).length) {
    throw new PlayerError('not-model');
  }
  const assets = [];
  const byReference = new Map();
  function register(value, type, required = false) {
    const [extension, maximum, mime] = types[type];
    const location = typeof value === 'string' && value.length <= 1024 && !/[\x00-\x1f\x7f\\]/.test(value)
      ? resolve(file, value, extension) : null;
    if (!location) {
      throw new PlayerError('invalid-reference', 400, typeof value === 'string' ? value.slice(0, 120) : undefined);
    }
    if (byReference.has(location.file)) return byReference.get(location.file);
    if (assets.length >= 512) throw new PlayerError('too-many-resources', 413);
    const item = { id: assets.length, ...location, type, maximum, mime, required };
    assets.push(item);
    byReference.set(location.file, item.id);
    return item.id;
  }
  const moc = register(refs.Moc, 'moc', true);
  if (refs.Textures.length > 16) throw new PlayerError('too-many-resources', 413);
  const textures = refs.Textures.map(value => register(value, 'texture', true));
  const physics = refs.Physics ? register(refs.Physics, 'physics') : null;
  const pose = refs.Pose ? register(refs.Pose, 'pose') : null;
  const displayInfo = optionalAsset(refs.DisplayInfo, 'displayInfo');
  function optionalAsset(value, type) {
    if (!value) return null;
    try { return register(value, type); }
    catch (error) {
      if (error.code !== 'invalid-reference') throw error;
      return null;
    }
  }
  const expressions = array(refs.Expressions).map(entry => {
    const asset = register(entry?.File, 'expression');
    const name = typeof entry?.Name === 'string' && entry.Name ? entry.Name : assets[asset].name.replace(/\.exp3\.json$/i, '');
    return { name: name.slice(0, 120), asset };
  });
  const motions = Object.entries(object(refs.Motions) ? refs.Motions : {}).map(([name, entries]) => ({
    name: name.slice(0, 120),
    entries: array(entries).map(entry => {
      const asset = register(entry?.File, 'motion');
      return { asset, sound: optionalAsset(entry.Sound, 'audio'), name: assets[asset].name.replace(/\.motion3\.json$/i, ''),
        motionSync: typeof entry.MotionSync === 'string' ? entry.MotionSync.slice(0, 120) : undefined,
        fadeIn: range(entry.FadeInTime), fadeOut: range(entry.FadeOutTime) };
    })
  }));
  function ids(name) {
    return array(array(json.Groups).find(group => group?.Name === name && group.Target === 'Parameter')?.Ids)
      .filter(id => typeof id === 'string' && id.length <= 128).slice(0, 32);
  }
  const hitAreas = array(json.HitAreas).slice(0, 32)
    .filter(area => typeof area?.Name === 'string' && typeof area.Id === 'string')
    .map(({ Name, Id }) => ({ name: Name.slice(0, 120), id: Id.slice(0, 128) }));
  const motionSync = optionalAsset(refs.MotionSync, 'motionSync');
  const model = { name: filename.replace(/(?:\.model3)?\.json$/i, '') || 'Live2D',
    moc, textures, physics, pose, displayInfo, motionSync, expressions, motions, hitAreas, eyes: ids('EyeBlink'), lips: ids('LipSync') };
  if (!copy) return { assets, model };
  return { assets, model, copy: localCopy(json, refs, model, assets, {
    UserData: optionalAsset(refs.UserData, 'userData'),
    MotionSync: motionSync
  }) };
}
