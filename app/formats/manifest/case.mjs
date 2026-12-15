import path from 'node:path';

// Limit directory scans per preview and never replace an exact but inaccessible entry.
export function caseMatcher(root, files, check) {
  const cache = new Map();
  async function list(folder) {
    if (!(await check([folder])).has(folder)) return [];
    try {
      const entries = await files.list(folder, true);
      return entries.length < 256 ? entries : [];
    } catch (error) {
      if (['app-denied', 'missing-file'].includes(error.code)) return [];
      throw error;
    }
  }
  return async file => {
    if (!files.list) return;
    const parts = path.posix.relative(root, file).split('/');
    if (parts.length > 12 || parts.includes('..')) return;
    let folder = root;
    for (const [i, name] of parts.entries()) {
      if (!cache.has(folder)) {
        if (cache.size >= 32) return;
        cache.set(folder, list(folder));
      }
      const entries = await cache.get(folder);
      const matches = entries.filter(item => item.name.toLowerCase() === name.toLowerCase());
      const entry = matches.find(item => item.name === name) ?? (matches.length === 1 ? matches[0] : null);
      if (!entry || Boolean(entry.directory) !== (i < parts.length - 1)) return;
      folder = path.posix.join(folder, entry.name);
    }
    if (file !== folder && (await check([folder])).has(folder)) return folder;
  };
}
