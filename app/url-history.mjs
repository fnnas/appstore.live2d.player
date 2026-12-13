import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function urlHistory(parent) {
  const pending = new Map();
  const memory = new Map();
  const directory = parent && path.join(parent, 'url-history');

  async function update(uid, action, value) {
    const file = directory && path.join(directory, `${uid}.json`);
    let entries = memory.get(uid) ?? [];
    if (file && action !== 'clear') {
      try { entries = JSON.parse(await readFile(file, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (action === 'list') return entries;
    entries = action === 'clear' ? [] : entries.filter(url => url !== value);
    if (action === 'add') entries.unshift(value);
    entries = entries.slice(0, 20);
    if (!file) memory.set(uid, entries);
    else if (!entries.length) await rm(file, { force: true });
    else {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const temp = `${file}.${randomUUID()}`;
      try {
        await writeFile(temp, JSON.stringify(entries), { mode: 0o600, flag: 'wx' });
        await rename(temp, file);
      } finally { await rm(temp, { force: true }); }
    }
    return entries;
  }

  return async (uid, action, value) => {
    const task = (pending.get(uid) ?? Promise.resolve()).catch(() => {}).then(() => update(uid, action, value));
    pending.set(uid, task);
    try { return await task; }
    finally { if (pending.get(uid) === task) pending.delete(uid); }
  };
}
