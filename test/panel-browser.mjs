import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.click('#controls');
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ['interaction', 'inspect']) {
      await page.click('#' + name + '-tab');
      const pane = page.locator('#' + name + '-pane');
      for (const tab of await pane.locator('.panel-sections button').all()) {
        await tab.click();
        const content = pane.locator('.section-content:visible');
        assert.equal(await content.count(), 1);
        assert.equal(await content.getAttribute('id'), await tab.getAttribute('aria-controls'));
        assert.ok(await content.evaluate(el => el.clientHeight > 0 && el.scrollWidth <= el.clientWidth + 1));
      }
    }
    await page.click('#files-section');
    const files = page.locator('#files-content');
    await files.evaluate(el => { el.scrollTop = 100; });
    await page.click('#overview-section');
    await page.click('#files-section');
    assert.equal(await files.evaluate(el => el.scrollTop), 100);
    await page.click('#model-tab');
    await page.click('#parameters-section');
    await page.fill('#model-filter', 'ParamAngleX');
    await page.click('#parts-section');
    assert.equal(await page.inputValue('#model-filter'), '');
    assert.ok(await page.locator('#model-scroll').evaluate(el => el.clientHeight > 40));
    await page.click('#parameters-section');
    assert.equal(await page.inputValue('#model-filter'), 'ParamAngleX');
    await page.click('#play-tab');
    await page.click('#expression-tab');
    assert.ok(await page.isHidden('#open-motion-file'));
    await page.click('#motion-tab');
  }
  assert.deepEqual(errors, []);
});
