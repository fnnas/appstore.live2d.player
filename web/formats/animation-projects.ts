import { projectFormat } from '../../app/formats/project/format.mjs';
import { forProject, modelCandidates, projectFiles, type ListProjectFolder, type ProjectAnimation,
  type ReadProjectFile } from './project-companions';

type LinkedProject = { project?: string; reference: string; animation: ProjectAnimation; models: string[] };
type ProjectSource = string | { url: string };
type SceneActor = { source: ProjectSource; runtimeSource?: string; model: { spec: { legacy?: boolean } } };

export async function findModelProject(file: string, animation: ProjectAnimation, list: ListProjectFolder,
  read: ReadProjectFile, signal: AbortSignal) {
  const format = projectFormat(animation.filename) === 'canx' ? 'cmox' : 'cmo3';
  const references = new Set([...referencedModels(animation)].filter(name => projectFormat(name) === format));
  if (!references.size) return [];
  const files = await projectFiles(file, list, signal, false);
  if (!files) return [];
  const { here, directories } = files;
  const linked = here.models.filter(entry => references.has(entry.name.toLowerCase()));
  // Multiple different project references can be resolved against the scene, but
  // should not cause a file to be loaded arbitrarily.
  const results: LinkedProject[] = [];
  for (const entry of linked.slice(0, 8)) {
    const matching = forProject(animation, entry.name);
    const binding = format === 'cmox'
      ? await (await import('./cmox/companions')).findLegacyProjectCompanions(entry.path, list, read, signal, matching)
      : await (await import('./cmo3/companions')).findProjectCompanions(entry.path, list, read, signal);
    results.push({ project: entry.path, reference: entry.name, animation: matching, models: binding?.models ?? [] });
  }
  if (!results.length && references.size === 1) {
    const reference = [...references][0];
    const { exportedModelNames } = format === 'cmox' ? await import('./cmox/companions') : await import('./cmo3/companions');
    const models = modelCandidates(directories, exportedModelNames(sourceModelName(reference)));
    if (models.length) results.push({ reference, animation: forProject(animation, reference), models });
  }
  return results;
}

function sourceModelName(filename: string) {
  return filename.replace(/\.(?:cmox?|cmo3|moc3?|model[2-5]?\.json)$/i, '').toLowerCase();
}

export function referencedModels(animation: ProjectAnimation) {
  return new Set(animation.scenes.flatMap(scene => scene.tracks.flatMap(track =>
    track.curves.length && track.modelFile ? [track.modelFile.toLowerCase()] : [])));
}

function sourceLocation(source: ProjectSource) {
  if (typeof source === 'string') return { origin: '', path: source };
  try {
    const url = new URL(source.url);
    const segments = url.pathname.split('/').map(decodeURIComponent);
    if (segments.some(segment => /[/\\]/.test(segment))) return;
    return { origin: url.origin, path: segments.join('/') };
  } catch { return undefined; }
}

function siblingModelName(animation: ProjectSource, model: ProjectSource) {
  const a = sourceLocation(animation), b = sourceLocation(model);
  if (!a || !b || a.origin !== b.origin) return;
  const folder = a.path.slice(0, a.path.lastIndexOf('/'));
  const slash = b.path.lastIndexOf('/');
  const parent = b.path.slice(0, slash);
  if (parent !== folder && !(parent.slice(0, parent.lastIndexOf('/')) === folder &&
      parent.slice(parent.lastIndexOf('/') + 1).toLowerCase() === 'runtime')) return;
  return sourceModelName(b.path.slice(slash + 1));
}

export function matchAnimationActors<T extends SceneActor>(source: ProjectSource, animation: ProjectAnimation,
  linked: LinkedProject[], cast: T[], selected: T | null) {
  const references = referencedModels(animation);
  const legacy = projectFormat(animation.filename) === 'canx';
  const actors = cast.flatMap(actor => {
    if (Boolean(actor.model.spec.legacy) !== legacy) return [];
    const matches = linked.filter(item =>
      (item.project !== undefined && item.project === actor.source) ||
      (typeof actor.source === 'string' && item.models.includes(actor.runtimeSource ?? actor.source)));
    const name = siblingModelName(source, actor.source);
    const aliases = matches.length ? matches.map(item => item.reference) :
      [...references].filter(reference => name === sourceModelName(reference));
    return aliases.length === 1 ? [{ actor, reference: aliases[0] }] : [];
  });
  const current = actors.find(item => item.actor === selected) ?? (actors.length === 1 ? actors[0] : undefined);
  return { current, hasMatches: actors.length > 0 };
}
