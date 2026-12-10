import type { Scene } from './can3/animation';

export type DirectoryContents = { models: { name: string; path: string }[]; folders: { name: string; path: string }[] };
export type ListProjectFolder = (folder: string) => Promise<DirectoryContents>;
export type ReadProjectFile = (file: string) => Promise<ArrayBuffer>;
export type ProjectAnimation = { filename: string; scenes: Scene[] };
export type ProjectBinding = {
  models: string[];
  animation: () => Promise<ProjectAnimation | undefined>;
};

export async function listProjectFolder(folder: string, list: ListProjectFolder, signal: AbortSignal) {
  try {
    const contents = await list(folder);
    signal.throwIfAborted();
    return contents;
  } catch {
    signal.throwIfAborted();
    return { models: [], folders: [] };
  }
}

export async function projectFiles(file: string, list: ListProjectFolder, signal: AbortSignal, requireSource = true) {
  const split = file.lastIndexOf('/');
  const filename = file.slice(split + 1);
  const here = await listProjectFolder(file.slice(0, split), list, signal);
  if (requireSource && !here.models.some(entry => entry.path === file)) return;
  const runtime = here.folders.find(folder => folder.name.toLowerCase() === 'runtime');
  const directories = [here, ...(runtime ? [await listProjectFolder(runtime.path, list, signal)] : [])];
  signal.throwIfAborted();
  return { filename, here, directories };
}

export function modelCandidates(directories: DirectoryContents[], names: string[]) {
  return directories.flatMap(folder => names.flatMap(name => folder.models
    .filter(entry => entry.name.toLowerCase() === name).map(entry => entry.path)));
}

export function forProject(animation: ProjectAnimation, filename: string): ProjectAnimation {
  const name = filename.toLowerCase();
  const scenes = animation.scenes.flatMap(scene => {
    const tracks = scene.tracks.filter(track => track.curves.length && track.modelFile?.toLowerCase() === name);
    return tracks.length ? [{ ...scene, tracks }] : [];
  });
  return { ...animation, scenes };
}

export function projectAnimation(filename: string, directory: DirectoryContents, extension: RegExp,
  read: ReadProjectFile, parse: (bytes: ArrayBuffer) => Promise<Scene[]>, signal: AbortSignal) {
  return async () => {
    // The editor path is a reference, not a path to read on this system.
    const candidates = directory.models.filter(entry => extension.test(entry.name)).slice(0, 12);
    for (const candidate of candidates) {
      signal.throwIfAborted();
      try {
        const animation = { filename: candidate.name, scenes: await parse(await read(candidate.path)) };
        signal.throwIfAborted();
        const matching = forProject(animation, filename);
        if (matching.scenes.length) return matching;
      } catch {
        signal.throwIfAborted();
      }
    }
  };
}
