import type { PlayerModel } from '../../renderer';
import { sampleCurve, type Track } from './animation';

export type AnimationTarget = { model: PlayerModel };

export function modelPreview({ model }: AnimationTarget, modelFile?: string) {
  const key = (value: unknown) => String(value);
  const parameters = new Map(model.getFields('parameters').map(field => [key(field.id), field.index]));
  const parts = new Map(model.getFields('parts').map(field => [key(field.id), field.index]));
  let previous: { pose: PlayerModel['previewPose'] } | undefined;

  function fields(id: string) {
    const parameter = /^live2dParam_(.+)$/i.exec(id);
    const part = /^live2dPartsOpacity_(.+)$/i.exec(id);
    return { parameter, index: parameter ? parameters.get(parameter[1]) : part ? parts.get(part[1]) : undefined };
  }

  function matches(track: Track) {
    return (!modelFile || modelFile.toLowerCase() === track.modelFile?.toLowerCase()) &&
      track.curves.some(curve => fields(curve.id).index !== undefined);
  }

  function clear() {
    if (previous && !model.disposed) {
      model.previewPose = previous.pose;
    }
    previous = undefined;
  }

  function show(track: Track | undefined, sceneFrame: number) {
    const pose = { parameters: new Map<number, number>(), parts: new Map<number, number>() };
    if (track && !model.disposed && (!modelFile || matches(track)) &&
        sceneFrame >= track.start && sceneFrame < track.start + track.duration) {
      const frame = sceneFrame - track.start + track.offset;
      for (const curve of track.curves) {
        const { parameter, index } = fields(curve.id);
        if (index === undefined) continue;
        const sample = sampleCurve(curve.keys, frame);
        if (parameter) pose.parameters.set(index, sample);
        else {
          // Project curves and the runtime both use normalized part opacity.
          pose.parts.set(index, Math.max(0, Math.min(1, sample)));
        }
      }
    }
    const empty = !pose.parameters.size && !pose.parts.size;
    if (empty) { clear(); return; }
    previous ??= { pose: model.previewPose };
    model.previewPose = pose;
  }

  return { show, clear, matches };
}
