import { sidecarType } from '../sidecar/format.mjs';

export const projectLimit = 96 * 1024 * 1024;

export function projectFormat(filename) {
  if (/\.cmo3$/i.test(filename)) return 'cmo3';
  if (/\.cmox?$/i.test(filename)) return 'cmox';
  if (/\.can3$/i.test(filename)) return 'can3';
  if (/\.canx?$/i.test(filename)) return 'canx';
  if (/\.cmp3$/i.test(filename)) return 'cmp3';
  if (/\.ctmp3$/i.test(filename)) return 'ctmp3';
  if (/\.paramctrl3\.json$/i.test(filename)) return 'paramctrl3';
  if (/\.motion3\.json$/i.test(filename)) return 'motion3';
  if (/\.mtn$/i.test(filename)) return 'mtn';
  if (/\.physics3\.json$/i.test(filename)) return 'physics3';
  if (sidecarType(filename)) return 'sidecar';
  return null;
}

export function projectReadLimit(format) {
  if (format === 'paramctrl3') return 2 * 1024 * 1024;
  if (format === 'physics3' || format === 'sidecar') return 4 * 1024 * 1024;
  if (format === 'motion3' || format === 'mtn') return 8 * 1024 * 1024;
  return projectLimit;
}
