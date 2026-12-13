import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { urlHistory } from '../app/url-history.mjs';

test('URL history persists per account, serializes updates and keeps the newest 20 unique entries', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'player-history-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const history = urlHistory(dir);
  const urls = Array.from({ length: 22 }, (_, i) => `https://example.test/${i}.model3.json`);
  await Promise.all(urls.map(url => history(1000, 'add', url)));
  assert.deepEqual(await urlHistory(dir)(1000, 'list'), urls.slice(2).reverse());
  assert.deepEqual(await history(2000, 'list'), []);
  await history(2000, 'add', urls[0]);
  assert.deepEqual(await history(1000, 'add', urls[2]), [urls[2], ...urls.slice(3).reverse()]);
  assert.deepEqual(await history(1000, 'remove', urls[2]), urls.slice(3).reverse());
  await history(1000, 'clear');
  assert.deepEqual(await urlHistory(dir)(1000, 'list'), []);
  assert.deepEqual(await history(2000, 'list'), [urls[0]]);
});
