import path from 'node:path';
import { parseModel } from '../../model.mjs';

// Only enumerate readable children of the model directory and known asset folders.
export async function discoverLocal(file, files, check) {
  const root = path.posix.dirname(file);
  const name = path.posix.basename(file);
  const legacy = /\.moc(?:\.bytes)?$/i.test(name);
  const stem = name.replace(/\.moc3?(?:\.bytes)?$/i, '');
  async function list(folder) {
    if (!(await check([folder])).has(folder)) return [];
    let entries;
    try { entries = await files.list(folder, true); }
    catch (error) {
      if (['app-denied', 'missing-file'].includes(error.code)) return [];
      throw error;
    }
    if (entries.length >= 256) return [];
    const result = [];
    for (let offset = 0; offset < entries.length; offset += 32) {
      const batch = entries.slice(offset, offset + 32);
      const allowed = await check(batch.map(item => path.posix.join(folder, item.name)));
      result.push(...batch.filter(item => allowed.has(path.posix.join(folder, item.name))));
    }
    return result;
  }
  const entries = await list(root);
  const names = entries.filter(item => !item.directory).map(item => item.name);
  const single = names.filter(value => /\.moc3?(?:\.bytes)?$/i.test(value)).length === 1;
  const dirs = entries.filter(item => item.directory).map(item => item.name);
  const candidates = dirs.filter(dir => dir.toLowerCase().startsWith(stem.toLowerCase() + '.') &&
    /^\.(512|1024|2048|4096|8192)$/.test(dir.slice(stem.length))).sort((a, b) => parseInt(b.slice(stem.length + 1)) - parseInt(a.slice(stem.length + 1)));
  if (single) candidates.push(...dirs.filter(dir => /^textures?$/i.test(dir)), '');
  let textures;
  for (const dir of candidates) {
    const children = dir ? (await list(path.posix.join(root, dir))).filter(item => !item.directory).map(item => item.name) : names;
    const numbered = children.filter(n => /^texture[_-]?\d+\.png$/i.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (numbered.length && numbered.every((n, i) => Number(n.match(/\d+/)[0]) === i)) {
      textures = numbered.map(n => path.posix.join(dir, n));
      break;
    }
  }
  if (!textures) return;
  const extras = [...names];
  if (single) {
    for (const dir of dirs.filter(d => /^(motions?|expressions?|exp|sounds?|voices?)$/i.test(d)).slice(0, 8)) {
      for (const item of await list(path.posix.join(root, dir))) {
        if (!item.directory) extras.push(dir + '/' + item.name);
      }
    }
  }
  const sibling = suffix => names.find(n => n.toLowerCase() === (stem + '.' + suffix).toLowerCase());
  const expressions = [], motions = {};
  let count = 0;
  for (const value of extras) {
    if (!single || count >= 180) break;
    const base = path.posix.basename(value);
    if ((legacy ? /\.exp\.json$/i : /\.exp3\.json$/i).test(base)) {
      const label = base.replace(/\.exp3?\.json$/i, '');
      count++;
      expressions.push(legacy ? { name: label, file: value } : { Name: label, File: value });
    }
    if (!(legacy ? /\.mtn$/i : /\.motion3\.json$/i).test(base)) continue;
    const label = base.replace(/\.(mtn|motion3\.json)$/i, '');
    count++;
    const sound = extras.find(n => /\.(wav|mp3|ogg|flac|opus|m4a|aac)$/i.test(n) && path.posix.parse(n).name === label);
    const group = /idle|wait/i.test(label) ? 'Idle' : /tap/i.test(label) ? 'Tap' : 'Motion';
    (motions[group] ??= []).push(legacy ? { file: value, sound } : { File: value, Sound: sound });
  }
  const data = legacy ? { name: stem, model: name, textures, expressions, motions,
    physics: sibling('physics.json') ?? sibling('physics'), pose: sibling('pose.json') } :
    { Version: 3, FileReferences: { Moc: name, Textures: textures, Expressions: expressions, Motions: motions,
      Physics: sibling('physics3.json'), Pose: sibling('pose3.json'), DisplayInfo: sibling('cdi3.json'),
      UserData: sibling('userdata3.json'), MotionSync: sibling('motionsync3.json') } };
  return parseModel(Buffer.from(JSON.stringify(data)), file, { filename: stem + '.model3.json' });
}
