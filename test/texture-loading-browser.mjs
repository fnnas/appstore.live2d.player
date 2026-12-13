import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { withBrowserFixture } from './browser-fixture.mjs';

const { name } = JSON.parse(await readFile('scripts/cubism-sdk.json'));
const dir = path.resolve('.cache', name, 'Samples/Resources/Wanko');
const sample = JSON.parse(await readFile(path.join(dir, 'Wanko.model3.json')));
const refs = sample.FileReferences;
const image = await readFile(path.join(dir, refs.Textures[0]));
let active = 0, peak = 0;
const completed = [];
async function remoteFixture(url) {
  if (url.pathname.endsWith('.model3.json')) {
    return { data: Buffer.from(JSON.stringify({ Version: 3, FileReferences: {
      Moc: refs.Moc, Textures: ['0.png', '1.png', '2.png']
    } })) };
  }
  if (!url.pathname.endsWith('.png')) return;
  peak = Math.max(++active, peak);
  await new Promise(resolve => setTimeout(resolve, url.pathname.endsWith('0.png') ? 400 : 20));
  completed.push(url.pathname);
  active--;
  return { data: image };
}
await withBrowserFixture(async ({ page, base, waitForModel, errors }) => {
  await page.goto(`${base}/`);
  await page.locator('#choose-url').click();
  await page.locator('#model-url').fill('https://models.test/Wanko/Wanko.model3.json');
  await page.locator('#submit-url').click();
  await waitForModel('Wanko');
  assert.equal(peak, 2);
  assert.equal(completed.length, 3);
  assert.equal(completed[0], '/Wanko/1.png');
  assert.deepEqual(errors, []);
}, { remoteFixture });
