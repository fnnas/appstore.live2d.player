import { mkdtemp, open, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

async function openSpool(parent) {
  const directory = await mkdtemp(path.join(parent, 'live2d-remote-'));
  const filename = path.join(directory, 'spool');
  let handle;
  try {
    handle = await open(filename, 'wx+', 0o600);
    // Keep the file private to this process and let the OS reclaim it even after a crash.
    await unlink(filename);
    await rmdir(directory);
    return handle;
  } catch (error) {
    await handle?.close().catch(() => {});
    await unlink(filename).catch(() => {});
    await rmdir(directory).catch(() => {});
    throw error;
  }
}

export function createRemoteCache({ parent = tmpdir(), maximum = 1024 * 1024 * 1024 } = {}) {
  let allocated = 0;
  return function newSession() {
    const entries = new Map();
    let spool;
    let offset = 0;
    let closed = false;
    let tail = Promise.resolve();

    async function read(id) {
      const entry = entries.get(id);
      if (!entry) return undefined;
      try {
        const data = Buffer.allocUnsafe(entry.size);
        for (let position = 0; position < data.length;) {
          const { bytesRead } = await spool.read(data, position, data.length - position, entry.start + position);
          if (!bytesRead) return undefined;
          position += bytesRead;
        }
        return data;
      } catch {
        return undefined;
      }
    }

    function remember(id, data, hash) {
      tail = tail.then(async () => {
        if (closed || entries.has(id) || allocated + data.length > maximum) return;
        allocated += data.length;
        try {
          spool ??= await openSpool(parent);
          for (let position = 0; position < data.length;) {
            const { bytesWritten } = await spool.write(data, position, data.length - position, offset + position);
            if (!bytesWritten) throw Error('incomplete preview cache write');
            position += bytesWritten;
          }
          entries.set(id, { start: offset, size: data.length, hash });
          offset += data.length;
        } catch {
          allocated -= data.length;
          // Keep earlier entries after a failed write and reclaim any partial write.
          await spool?.truncate(offset).catch(() => {});
        }
      });
      return tail;
    }

    function close() {
      if (closed) return tail;
      closed = true;
      tail = tail.then(async () => {
        entries.clear();
        await spool?.close().catch(() => {});
        allocated -= offset;
      });
      return tail;
    }

    function metadata(id) {
      const entry = entries.get(id);
      if (entry) return { size: entry.size, hash: entry.hash };
    }

    return { read, remember, metadata, close };
  };
}
