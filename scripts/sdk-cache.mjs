import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function verifiedFile(file, checksum, url) {
  const valid = bytes => createHash('sha256').update(bytes).digest('hex') === checksum;
  try {
    const data = await readFile(file);
    if (valid(data)) return data;
    if (!url) throw Error(`Invalid SDK checksum: ${file}`);
    console.warn(`Refreshing invalid SDK cache: ${path.basename(file)}`);
  } catch (error) {
    if (error.code !== 'ENOENT' || !url) throw error;
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error(`${path.basename(file)} download failed with HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!valid(data)) throw Error(`Invalid SDK checksum: ${file}`);
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  return data;
}
