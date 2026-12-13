import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.locator('#controls').click();
  await page.locator('#play-tab').click();
  await page.locator('#motion-search').fill('mtn_02');
  const row = page.locator('.motion-row:visible');
  assert.equal(await row.count(), 1);
  await row.locator('.quiet').click();
  await row.getByText(/FPS/).waitFor();
  const min = page.locator('#motion-min');
  await min.fill('9999');
  await min.blur();
  await page.locator('#motions > p').waitFor();
  assert.equal(await row.count(), 0);
  await min.fill('');
  await min.blur();
  await row.locator('div button').first().click();
  await page.locator('#model-pane').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#play-tab').click();
  await page.locator('#motion-search').fill('');
  assert.ok(await row.count() > 1);
  assert.ok(await page.locator('#play-pane').evaluate(p => p.scrollWidth <= p.clientWidth + 1));
  assert.deepEqual(errors, []);
});
