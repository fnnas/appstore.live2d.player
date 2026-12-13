import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  const item = id => page.locator(`#${id}`);
  const name = value => item('playing-name').filter({ hasText: value }).waitFor();
  await item('controls').click();
  await item('play-tab').click();
  await page.locator('#playlist summary').click();
  await item('queue-group').selectOption({ label: 'Idle' });
  await item('play-speed').selectOption('2');
  await item('queue-gap').fill('0.1');
  await item('queue-start').click();
  await name('mtn_01');
  await name('sample_01');
  assert.equal(await item('queue-position').textContent(), '2 / 2');
  await name('mtn_01');
  assert.equal(await item('queue-position').textContent(), '');
  await item('queue-prev').click();
  await name('sample_01');
  await item('queue-next').click();
  await name('mtn_01');
  await item('queue-stop').click();
  assert.ok(await item('queue-stop').isDisabled());
  assert.deepEqual(errors, []);
});
