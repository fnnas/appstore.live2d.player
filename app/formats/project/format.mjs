export const projectLimit = 96 * 1024 * 1024;

export function projectFormat(filename) {
  return /\.cmo3$/i.test(filename) ? 'cmo3' : null;
}
