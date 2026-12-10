import { readLegacyAnimation } from '../canx/animation';
import { projectAnimation, projectFiles, type ListProjectFolder, type ProjectAnimation,
  type ProjectBinding, type ReadProjectFile } from '../project-companions';

const runtimeExtension = /(?:\.model2?\.json|\.moc)$/i;

export const exportedModelNames = (stem: string) => [`${stem}.model.json`, `${stem}.model2.json`, `${stem}.moc`];

export async function findLegacyProjectCompanions(file: string, list: ListProjectFolder,
  read: ReadProjectFile, signal: AbortSignal, linkedAnimation?: ProjectAnimation): Promise<ProjectBinding | undefined> {
  const files = await projectFiles(file, list, signal);
  if (!files) return;
  const { filename, here, directories } = files;
  const stem = filename.replace(/\.cmox?$/i, '').toLowerCase();
  const runtime = directories.flatMap(directory => directory.models.filter(entry => runtimeExtension.test(entry.name))
    .sort((a, b) => Number(/\.moc$/i.test(a.name)) - Number(/\.moc$/i.test(b.name))));
  const runtimeStem = (name: string) => name.replace(runtimeExtension, '').toLowerCase();
  const loadAnimation = linkedAnimation ? async () => linkedAnimation :
    projectAnimation(filename, here, /\.canx?$/i, read, readLegacyAnimation, signal);
  const exact = runtime.filter(entry => runtimeStem(entry.name) === stem).map(entry => entry.path);
  if (exact.length) return { models: exact, animation: loadAnimation };

  // Older exports can omit a project suffix, as in wanko_touch.cmox → wanko.model.json.
  // Only use the shorter name when the animation references the opened project.
  const related = runtime.filter(entry => {
    const name = runtimeStem(entry.name);
    return name && (stem.startsWith(`${name}_`) || stem.startsWith(`${name}-`));
  });
  if (new Set(related.map(entry => runtimeStem(entry.name))).size !== 1) return { models: [], animation: loadAnimation };
  const animation = await loadAnimation();
  return { models: animation ? related.map(entry => entry.path) : [], animation: async () => animation };
}
