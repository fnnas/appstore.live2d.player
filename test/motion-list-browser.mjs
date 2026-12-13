import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.locator('#controls').click();
  await page.locator('#play-tab').click();
  await page.locator('#precise-playback summary').click();
  const fade = page.locator('#motion-fade');
  for (const [value, expected] of [['-1', '0'], ['70', '60'], ['', ''], ['0.25', '0.25']]) {
    await fade.fill(value);
    await fade.blur();
    assert.equal(await fade.inputValue(), expected);
  }
  await page.locator('#precise-playback summary').click();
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
  const total = await row.count();
  assert.ok(total > 1);
  for (const [withData, withoutData] of [['audio', 'silent'], ['text', 'unspoken']]) {
    await page.selectOption('#motion-kind', withData);
    const included = await row.count();
    await page.selectOption('#motion-kind', withoutData);
    assert.equal(included + await row.count(), total);
  }
  assert.ok(await page.locator('#play-pane').evaluate(p => p.scrollWidth <= p.clientWidth + 1));
  assert.deepEqual(errors, []);
});
