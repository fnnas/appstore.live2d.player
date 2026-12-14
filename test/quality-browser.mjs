import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.click('#controls');
  await page.click('#inspect-tab');
  await page.click('#performance-section');
  await page.locator('#quality[open] summary').waitFor();
  for (const scale of [0.5, 0.75, 1]) {
    await page.selectOption('#fps-limit', '15');
    await page.selectOption('#render-scale', String(scale));
    await page.waitForFunction(scale => {
      const c = document.querySelector('#canvas');
      return c.width === Math.round(c.clientWidth * Math.min(devicePixelRatio, 2) * scale);
    }, scale);
  }
  await page.check('#perf-enabled');
  await page.locator('#perf-overlay').filter({ hasText: /FPS.*MiB/s }).waitFor();
  await page.uncheck('#perf-enabled');
  assert.ok(await page.isHidden('#perf-overlay'));
  await page.selectOption('#fps-limit', '0');
  assert.deepEqual(errors, []);
});
