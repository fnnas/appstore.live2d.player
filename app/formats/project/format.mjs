export const projectLimit = 96 * 1024 * 1024;

export function projectFormat(filename) {
  if (/\.cmo3$/i.test(filename)) return 'cmo3';
  if (/\.can3$/i.test(filename)) return 'can3';
  return null;
}
