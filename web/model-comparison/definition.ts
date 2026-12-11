import type { Asset } from '../inspection';
import type { PlayerModel } from '../renderer';

type Field = { id: string; min: number; max: number; defaultValue: number };
type Size = { width: number; height: number };
type MotionGroup = { name: string; files: string[] };
export type ModelDefinition = { parameters: Field[]; parts: Field[]; motions: MotionGroup[]; textures: Size[] };

export function describeModel(model: PlayerModel, assets: Asset[], textures: Size[]): ModelDefinition {
  const byId = new Map(assets.map(asset => [asset.id, asset.reference ?? asset.name]));
  const declared: { name: string; files: number[] }[] = model.spec.declaredMotionGroups ??
    model.spec.motions.map(({ name, entries }: { name: string; entries: { asset: number }[] }) => ({
      name, files: entries.map(entry => entry.asset)
    }));
  return {
    parameters: model.getFields('parameters'),
    parts: model.getFields('parts'),
    motions: declared.map(({ name, files }) => ({ name, files: files.map(id => byId.get(id) ?? String(id)) })),
    textures
  };
}
