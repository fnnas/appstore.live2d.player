import assert from 'node:assert/strict';

export async function verifyLegacy({ page, direct, legacyRoot, legacyName, legacyAnimation, dock, mainView, stageImage, slider, stageFrame, checkCanvas, setLegacyRuntime }) {
  if (legacyRoot) {
    const source = direct(`wanko/${legacyName}`);
    await page.goto(source, { waitUntil: 'domcontentloaded' });
    await dock.getByText(legacyAnimation, { exact: true }).waitFor({ timeout: 10000 });
    await page.locator('#model-name').filter({ hasText: /^wanko$/ }).waitFor();
    assert.equal(await mainView.isVisible(), false);
    const playingFrame = await stageFrame();
    await page.waitForFunction(() => document.querySelector('#project-dock input[type=range]')?.valueAsNumber >= 8);
    const advancedFrame = await stageFrame();
    assert.ok(playingFrame.opaque > 1000 && advancedFrame.opaque > 1000, 'Wanko should render during autoplay');
    assert.notEqual(playingFrame.hash, advancedFrame.hash, 'autoplay should change the Wanko pose');
    await slider.fill('0');
    const start = await stageFrame();
    await slider.fill('60');
    const later = await stageFrame();
    assert.ok(start.opaque > 1000 && later.opaque > 1000, 'Wanko should render in both animation frames');
    assert.notEqual(start.hash, later.hash, 'CANX seeking should move the exported Wanko model on the main stage');

    await page.goto(direct(`wanko/${legacyAnimation}`), { waitUntil: 'domcontentloaded' });
    await dock.getByText(legacyAnimation, { exact: true }).waitFor();
    await page.locator('#model-name').filter({ hasText: /^wanko$/ }).waitFor();
    await page.waitForFunction(() => document.querySelector('#project-dock input[type=range]')?.valueAsNumber >= 8);

    setLegacyRuntime(false);
    await page.goto(source, { waitUntil: 'domcontentloaded' });
    await stageImage.waitFor();
    assert.ok(await checkCanvas(stageImage) > 10000);
    await dock.getByText(legacyAnimation, { exact: true }).waitFor();
    await slider.fill('25');
    assert.match(await dock.locator('.project-timeline-seek output').textContent(), /^26 \//);
    await page.goto(direct(`wanko/${legacyAnimation}`), { waitUntil: 'domcontentloaded' });
    await mainView.locator('.project-curve').waitFor();
    assert.equal(await mainView.locator('select').first().locator('option').count(), 12);
    await mainView.locator('select').last().getByText(/PARAM_ANGLE_X/).waitFor({ state: 'attached' });
    await mainView.locator('.project-timeline-seek input').fill('20');
    assert.match(await mainView.locator('output').textContent(), /^21 \/ 179/);
  }
}
