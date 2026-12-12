import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifiedFile } from '../scripts/sdk-cache.mjs';

test('SDK cache repairs invalid downloads and preserves explicit archives', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'live2d-sdk-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sample.zip');
  const bytes = Buffer.from('verified');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const source = 'data:application/octet-stream,verified';
  assert.deepEqual(await verifiedFile(file, hash, source), bytes);
  assert.deepEqual(await verifiedFile(file, hash, 'invalid-url'), bytes);
  await writeFile(file, 'broken');
  await assert.rejects(verifiedFile(file, hash, null), /checksum/);
  await assert.rejects(verifiedFile(file, hash, 'data:,bad'), /checksum/);
  assert.equal(await readFile(file, 'utf8'), 'broken');
  await verifiedFile(file, hash, source);
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await readdir(dir), ['sample.zip']);
});
