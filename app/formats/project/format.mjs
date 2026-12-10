export const projectLimit = 96 * 1024 * 1024;

export function projectFormat(filename) {
  if (/\.cmo3$/i.test(filename)) return 'cmo3';
  if (/\.cmox?$/i.test(filename)) return 'cmox';
  if (/\.can3$/i.test(filename)) return 'can3';
  if (/\.canx?$/i.test(filename)) return 'canx';
  if (/\.cmp3$/i.test(filename)) return 'cmp3';
  if (/\.ctmp3$/i.test(filename)) return 'ctmp3';
  if (/\.paramctrl3\.json$/i.test(filename)) return 'paramctrl3';
  return null;
}

export const projectReadLimit = format => format === 'paramctrl3' ? 2 * 1024 * 1024 : projectLimit;
