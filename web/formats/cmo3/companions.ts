import { readAnimation } from '../can3/animation';
import { modelCandidates, projectAnimation, projectFiles, type ListProjectFolder, type ProjectBinding,
  type ReadProjectFile } from '../project-companions';

export const exportedModelNames = (stem: string) => [`${stem}.model3.json`, `${stem}.moc3`];

export async function findProjectCompanions(file: string, list: ListProjectFolder,
  read: ReadProjectFile, signal: AbortSignal): Promise<ProjectBinding | undefined> {
  const files = await projectFiles(file, list, signal);
  if (!files) return;
  const { filename, here, directories } = files;
  const models = modelCandidates(directories, exportedModelNames(filename.slice(0, -5).toLowerCase()));
  return { models, animation: projectAnimation(filename, here, /\.can3$/i, read, readAnimation, signal) };
}
