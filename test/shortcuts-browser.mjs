import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.locator('#controls').click();
  await page.locator('#play-tab').click();
  await page.locator('#motions button[data-asset]').first().click();
  await page.locator('#motions button[aria-pressed=true]').waitFor();
  await page.locator('#canvas').focus();
  const press = key => page.keyboard.press(key);
  await press('Home');
  await press('Shift+ArrowRight');
  assert.equal(Number(await page.locator('#timeline').inputValue()), 1);
  await press('?');
  await page.locator('#shortcuts').waitFor();
  await press('Home');
  await press('Escape');
  await page.locator('#motion-search').focus();
  await press('Home');
  assert.equal(Number(await page.locator('#timeline').inputValue()), 1);
  await page.locator('#canvas').focus();
  await press('Space');
  assert.equal(await page.locator('#pause').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(errors, []);
});
