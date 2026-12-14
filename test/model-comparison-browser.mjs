import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, folder, modelUrl, waitForModel, errors }) => {
  const compare = page.locator('#compare-models');
  const differences = page.locator('#compare-differences');
  const dialog = page.locator('#comparison-diff');
  const summary = page.locator('#comparison-diff-summary');
  const scene = page.locator('#scene-cast');
  const openSection = async label => {
    const heading = dialog.locator('summary').filter({ hasText: label });
    const section = heading.locator('..');
    if (await section.getAttribute('open') === null) await heading.click();
    return section;
  };
  const append = async model => {
    await page.locator('#append-model').click();
    await page.getByRole('button', { name: folder, exact: true }).click();
    await page.getByRole('button', { name: `📁 ${model}`, exact: true }).click();
    await page.getByRole('button', { name: `${model}.model3.json`, exact: true }).click();
  };

  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  assert.equal(await differences.isVisible(), false);
  // A missing local action must not appear as a difference in the exported definitions.
  await page.locator('#controls').click();
  await page.locator('#play-tab').click();
  const localMotion = page.locator('#motions').getByRole('button', { name: 'mtn_02', exact: true });
  assert.equal(await localMotion.count(), 0);
  await page.locator('#append-model').click();
  await page.locator('#url-tab').click();
  await page.locator('#model-url').fill('https://models.test/Mao/Mao.model3.json');
  await page.locator('#submit-url').click();
  await waitForModel('Mao (2)');
  await localMotion.waitFor();
  assert.equal(await differences.isVisible(), false);
  await compare.click();
  await differences.click();
  await summary.filter({ hasText: '参数、部件、动作组和纹理尺寸一致。' }).waitFor();
  assert.equal(await dialog.locator('.comparison-diff-row').count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('#remove-character').click();
  await waitForModel('Mao');
  assert.equal(await differences.isVisible(), false);

  await append('Wanko');
  await waitForModel('Wanko');
  await compare.click();
  await differences.click();
  await dialog.waitFor();
  await summary.filter({ hasText: /^发现 \d+ 项差异。$/ }).waitFor();
  assert.match(await page.locator('#comparison-diff-pair').textContent(), /A · Mao\s+B · Wanko/);
  const textures = await openSection(/^纹理 ·/);
  assert.match(await textures.innerText(), /2048 × 2048 px/);
  assert.match(await textures.innerText(), /1024 × 1024 px/);
  const motions = await openSection(/^动作组 ·/);
  assert.match(await motions.innerText(), /TapBody/);
  assert.match(await motions.innerText(), /touch_02\.motion3\.json/);

  const parameters = await openSection(/^参数 ·/);
  const parameterButton = parameters.getByRole('button', { name: /^在模型 B 中查看 / }).first();
  const parameterId = (await parameterButton.getAttribute('aria-label')).split('查看 ')[1];
  await parameterButton.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#parameters-section').getAttribute('aria-pressed'), 'true');
  await waitForModel('Wanko');
  const revealedParameter = page.locator('button[data-parameter-index][aria-pressed="true"]');
  assert.equal(await revealedParameter.getAttribute('title'), parameterId);
  assert.equal(await revealedParameter.evaluate(button => document.activeElement === button), true);

  await differences.click();
  const parts = await openSection(/^部件 ·/);
  const partButton = parts.getByRole('button', { name: /^在模型 A 中查看 / }).first();
  const partId = (await partButton.getAttribute('aria-label')).split('查看 ')[1];
  await partButton.click();
  await waitForModel('Mao');
  assert.equal(await page.locator('#parts-section').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('button[data-part-index][aria-pressed="true"]').getAttribute('title'), partId);
  await page.setViewportSize({ width: 390, height: 740 });
  await scene.getByRole('button', { name: 'Wanko', exact: true }).click();
  await page.locator('#send-back').click();
  await differences.click();
  assert.match(await page.locator('#comparison-diff-pair').textContent(), /A · Wanko\s+B · Mao/);
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  await page.keyboard.press('Escape');
  await dialog.locator('.comparison-diff-row').first().waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('A/B differences verified equivalent exports, changed definitions, field navigation, and mobile layout.');
}, { localMissing: file => file.endsWith('/Mao/motions/mtn_02.motion3.json') });
