export type CurveSampler = {
  keyCount: number;
  keyTime(index: number): number;
  keyValue(index: number): number;
  sample(time: number): number;
};

export type MotionCurve = {
  id: string;
  target: 'Model' | 'Parameter' | 'PartOpacity';
  open(): CurveSampler;
};
