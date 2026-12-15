import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, opendir, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { projectFormat } from './formats/project/format.mjs';

export const appName = 'appstore.live2d.player';
export const prefix = '/app/appstore-live2d-player';
export class PlayerError extends Error {
  constructor(code, status = 400, detail) {
    super(code);
    Object.assign(this, { code, status, detail });
  }
}

export function nasPath(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^\/vol[0-9]+(?:\/|$)/.test(value) ||
      /[\x00-\x1f\x7f\\]/.test(value) || value.split('/').some(part => part === '.' || part === '..')) {
    throw new PlayerError('invalid-path');
  }
  return path.posix.normalize(value).replace(/\/+$/, '');
}

export function inside(root, file) {
  return file === root || file.startsWith(`${root}/`);
}

export function fileRevision(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs ?? stat.mtimeMs, stat.ctimeNs ?? stat.ctimeMs].join(':');
}

export function gatewayUid(req) {
  const value = req.headers['x-trim-userid'];
  if (!/^(0|[1-9][0-9]{0,9})$/.test(value ?? '') || Number(value) > 4294967295) {
    throw new PlayerError('login', 401);
  }
  return Number(value);
}

export function fnosApi(token, socketPath = '/var/run/trim_open_gateway_apiscope.socket') {
  return (method, data) => new Promise((resolve, reject) => {
    const fail = () => reject(new PlayerError('fnos-api', 503));
    if (!token) return fail();
    const body = JSON.stringify({ reqId: randomUUID(), req: `trim.file.${method}`, appName, data });
    const request = http.request({
      socketPath, path: '/api/v1/trimapp', method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json',
        'content-length': Buffer.byteLength(body) }
    }, async response => {
      try {
        const parts = [];
        let bytes = 0;
        for await (const part of response) {
          bytes += part.length;
          if (bytes > 2 * 1024 * 1024) throw Error('oversized system response');
          parts.push(part);
        }
        const result = JSON.parse(Buffer.concat(parts));
        if (response.statusCode !== 200 || result.code !== 0) return fail();
        resolve(result.data);
      } catch {
        fail();
      }
    });
    request.on('error', fail);
    request.end(body);
  });
}

export async function grantedFolders(api, uid) {
  const { paths } = await api('getUserAccessibleFolders', { uid }) ?? {};
  if (!Array.isArray(paths)) throw new PlayerError('fnos-api', 503);
  return [...new Set(paths.flatMap(value => {
    try { return [nasPath(value)]; } catch { return []; }
  }))];
}

async function pathsByAccess(api, uid, paths, access) {
  if (!paths.length) return new Set();
  const requested = new Set(paths);
  const rows = await api('checkUserACL', { uid, path: [...requested] });
  if (!Array.isArray(rows)) throw new PlayerError('fnos-api', 503);
  return new Set(rows.filter(row => row?.[access] === true && requested.has(row.path)).map(row => row.path));
}

export function readablePaths(api, uid, paths) {
  return pathsByAccess(api, uid, paths, 'readable');
}

export async function permission(api, uid, ...targets) {
  const folders = await grantedFolders(api, uid);
  const hasGrant = file => folders.some(folder => inside(folder, file));
  if (!targets.every(hasGrant)) throw new PlayerError('grant-required', 403);
  return paths => readablePaths(api, uid, paths.filter(hasGrant));
}

export async function requireAcl(check, file) {
  if (!(await check([file])).has(file)) throw new PlayerError('user-denied', 403);
}

export async function requireWritableFolder(api, uid, folder) {
  await permission(api, uid, folder);
  if (!(await pathsByAccess(api, uid, [folder], 'writable')).has(folder)) {
    throw new PlayerError('save-denied', 403);
  }
}

function fileError(error) {
  if (error instanceof PlayerError) return error;
  if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return new PlayerError('missing-file', 404);
  if (['EACCES', 'EPERM'].includes(error.code)) return new PlayerError('app-denied', 403);
  return error;
}

// Resolve one component at a time against open directory descriptors. No
// user-controlled symlinks are followed, including on replacement during a read.
export function linuxFiles(volumeRoot = '/') {
  // fnOS grants search permission on parents of the selected directory
  // without granting directory listing. Node does not export Linux O_PATH.
  const directoryFlags = 0o10000000 | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  async function at(file, operation) {
    let directory = await open(volumeRoot, directoryFlags);
    try {
      const parts = file.slice(1).split('/');
      const leaf = parts.pop();
      for (const part of parts) {
        const child = await open(`/proc/self/fd/${directory.fd}/${part}`, directoryFlags);
        await directory.close();
        directory = child;
      }
      return await operation(`/proc/self/fd/${directory.fd}/${leaf}`);
    } catch (error) {
      throw fileError(error);
    } finally {
      await directory.close();
    }
  }

  async function fileHandle(file, maximum) {
    return at(file, async location => {
      const handle = await open(location, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat({ bigint: true });
        if (!stat.isFile()) throw new PlayerError('missing-file', 404);
        if (stat.size > maximum) throw new PlayerError('too-large', 413);
        return { handle, size: Number(stat.size), version: fileRevision(stat) };
      } catch (error) {
        await handle.close();
        throw error;
      }
    });
  }

  return {
    async saveModel(folder, name, produce, legacy = false) {
      return at(folder, async location => {
        const parent = await open(location, directoryFlags);
        const parentPath = `/proc/self/fd/${parent.fd}`;
        const files = [];
        let target, directory, assets, assetsPath;
        let complete = false;
        try {
          for (let attempt = 1; attempt <= 256; attempt++) {
            const entry = attempt === 1 ? name : `${name} (${attempt})`;
            try {
              await mkdir(`${parentPath}/${entry}`);
              target = entry;
              break;
            } catch (error) {
              if (error.code !== 'EEXIST') throw error;
            }
          }
          if (!target) throw new PlayerError('save-failed', 409);
          directory = await open(`${parentPath}/${target}`, directoryFlags);
          const directoryPath = `/proc/self/fd/${directory.fd}`;
          await mkdir(`${directoryPath}/assets`);
          assetsPath = `${directoryPath}/assets`;
          assets = await open(assetsPath, directoryFlags);
          const manifest = `${name}.${legacy ? 'model' : 'model3'}.json`;
          await produce(async (asset, data) => {
            const output = asset === null ? `${directoryPath}/${manifest}` : `/proc/self/fd/${assets.fd}/${asset}`;
            const file = await open(output, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW);
            files.push(output);
            try { await file.writeFile(data); }
            finally { await file.close(); }
          });
          complete = true;
          return path.posix.join(folder, target, manifest);
        } finally {
          if (!complete) {
            for (const file of files) await unlink(file).catch(() => {});
            if (assetsPath) await rmdir(assetsPath).catch(() => {});
            if (target) await rmdir(`${parentPath}/${target}`).catch(() => {});
          }
          await Promise.all([assets?.close(), directory?.close(), parent.close()]);
        }
      });
    },
    async read(file, maximum) {
      const { handle, size } = await fileHandle(file, maximum);
      try {
        const content = Buffer.alloc(size);
        for (let offset = 0; offset < size;) {
          const { bytesRead } = await handle.read(content, offset, size - offset, offset);
          if (!bytesRead) throw new PlayerError('file-changed', 409);
          offset += bytesRead;
        }
        return content;
      } finally {
        await handle.close();
      }
    },
    stream: fileHandle,
    async probe(file, maximum) {
      const { handle, size } = await fileHandle(file, maximum);
      await handle.close();
      return size;
    },
    async list(folder, assets = false) {
      return at(folder, async location => {
        const handle = await open(location, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
        try {
          const entries = await opendir(`/proc/self/fd/${handle.fd}`);
          const entriesFound = [];
          let scanned = 0;
          for await (const entry of entries) {
            if (++scanned > 10000 || entriesFound.length >= 256) break;
            if (/[\x00-\x1f\x7f\\]/.test(entry.name)) continue;
            const directory = entry.isDirectory();
            if (directory || entry.isFile() &&
                ((assets && /\.(png|json|mtn|physics|wav|mp3|ogg|flac|opus|m4a|aac)$/i.test(entry.name)) ||
                 projectFormat(entry.name) || /(?:(?:^|\.)model[2-5]?\.json|\.moc3?(?:\.bytes)?)$/i.test(entry.name))) {
              entriesFound.push({ name: entry.name, directory });
            }
          }
          return entriesFound;
        } finally {
          await handle.close();
        }
      });
    }
  };
}
