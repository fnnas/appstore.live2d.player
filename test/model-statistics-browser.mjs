import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, folder, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Haru'));
  await waitForModel('Haru');
  await page.locator('#controls').click();
  await page.locator('#inspect-tab').click();

  const panel = page.locator('#model-statistics');
  const value = term => panel.locator('dt').filter({ hasText: term }).locator('xpath=following-sibling::dd[1]');
  await panel.locator('summary').click();
  const haruCounts = await value(/^三角形数$/).innerText();
  assert.ok(Number(haruCounts.replaceAll(',', '')) > 100);
  assert.equal(await value(/^纹理内存估算/).innerText(), '42.67 MiB');
  assert.match(await value(/^纹理 #1$/).innerText(), /2048 × 2048 px.*网格 \d+.*三角形/);

  await panel.getByRole('button', { name: '纹理 #1', exact: true }).click();
  await page.locator('#atlas-canvas').waitFor();
  assert.equal(await page.locator('#atlas-texture').inputValue(), '1');
  assert.match(await page.locator('#atlas-status').innerText(), /2048 × 2048 px/);
  await page.locator('#atlas form button').click();

  const meshes = panel.getByRole('heading', { name: '三角形最多的网格' }).locator('..');
  const largest = meshes.getByRole('button').first();
  const meshId = await largest.innerText();
  await largest.click();
  assert.equal(await page.locator('#parts-section').getAttribute('aria-pressed'), 'true');
  const selected = page.locator('button[data-part-index][aria-pressed="true"]');
  await selected.waitFor();
  const row = selected.locator('..');
  await row.locator('.part-details summary').click();
  await row.locator('.part-details p').filter({ hasText: meshId }).waitFor();

  await page.locator('#append-model').click();
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: '📁 Wanko', exact: true }).click();
  await page.getByRole('button', { name: 'Wanko.model3.json', exact: true }).click();
  await waitForModel('Wanko');
  await page.locator('#inspect-tab').click();
  assert.equal(await panel.getByRole('button', { name: /^纹理 #/ }).count(), 1);
  assert.equal(await value(/^纹理内存估算/).innerText(), '5.33 MiB');
  assert.notEqual(await value(/^三角形数$/).innerText(), haruCounts);
  await page.locator('#scene-cast').getByRole('button', { name: 'Haru', exact: true }).click();
  assert.equal(await value(/^三角形数$/).innerText(), haruCounts);

  if (process.env.LIVE2D_CUBISM2_TEST_ROOT) {
    await page.locator('#open').click();
    await page.locator('#url-tab').click();
    await page.locator('#model-url').fill('https://cubism2.test/model.moc');
    await page.locator('#submit-url').click();
    await waitForModel('aite');
    assert.ok(Number((await value(/^三角形数$/).innerText()).replaceAll(',', '')) > 100);
    assert.equal(await value(/^离屏对象$/).innerText(), '0');
  }
  assert.deepEqual(errors, []);
  console.log('Model statistics verified geometry, actor switching, mesh lookup, and linked texture atlas slots.');
});
