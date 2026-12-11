import assert from 'node:assert/strict';

export async function verifyBinding({ page, direct, folder, proRoot, proModel, proAnimation, animationFile, dock, mainView, stageImage, slider, stageFrame, checkCanvas, setProProject, setRuntime, setCorruptExport }) {
  if (proRoot) {
    const src = direct(`hiyori_pro/${proModel}`);
    await page.goto(src, { waitUntil: 'domcontentloaded' });
    await dock.waitFor();
    assert.equal(await dock.locator('#project-dock-title').textContent(), proAnimation);
    assert.equal(await mainView.isVisible(), false);
    await page.waitForFunction(() => document.querySelector('#project-dock input[type=range]').valueAsNumber >= 8);
    await slider.fill('0');
    await page.locator('#controls').click();
    await page.locator('#model-tab').click();
    await page.locator('#model-kind').selectOption('parts');
    await page.locator('#model-filter').fill('PartArm');
    await page.locator('#model-settings > details').evaluateAll(groups => {
      for (const group of groups) group.open = true;
    });
    const armOpacity = id => page.locator('#model-settings .model-field')
      .filter({ has: page.locator(`button[title="${id}"]`) }).locator('input[type=range]');
    const armA = armOpacity('PartArmA');
    const armB = armOpacity('PartArmB');
    assert.ok(Number(await armA.inputValue()) > .9, 'Hiyori Pro should render arm variant A in the first scene');
    assert.ok(Number(await armB.inputValue()) < .1);
    await dock.locator('select').first().selectOption({ label: 'hiyori_m06' });
    await page.waitForFunction(() => Number(document.querySelector('button[title="PartArmB"]')
      .closest('.model-field').querySelector('input[type=range]').value) > .9);
    assert.ok(Number(await armA.inputValue()) < .1, 'the sixth scene should switch to arm variant B');
    await dock.locator('select').first().selectOption('0');
    const frame = await stageFrame();
    await slider.fill('45');
    const next = await stageFrame();
    assert.ok(frame.opaque > 1000 && next.opaque > 1000);
    assert.notEqual(next.hash, frame.hash);
    await dock.locator('.close').click();
    await page.locator('#zoom-in').click();
    assert.equal(await dock.isVisible(), false);
    await page.locator('#append-model').click();
    await page.getByRole('button', { name: folder, exact: true }).click();
    await page.getByRole('button', { name: '📁 runtime', exact: true }).click();
    await page.getByRole('button', { name: 'hiyori_free_t08.model3.json', exact: true }).click();
    await page.locator('#model-name').filter({ hasText: /^hiyori_free_t08$/ }).waitFor();
    await page.locator('#open').click();
    await page.getByRole('button', { name: folder, exact: true }).click();
    // The test lists nested folders the same way as the NAS file picker.
    await page.getByRole('button', { name: '📁 hiyori_pro', exact: true }).click();
    await page.getByRole('button', { name: proAnimation, exact: true }).click();
    await dock.getByText(proAnimation, { exact: true }).waitFor();
    await page.locator('#model-name').filter({ hasText: /^hiyori_pro_t11$/ }).waitFor();
    assert.equal(await page.locator('#scene-cast button').count(), 2);
    await dock.locator('.close').click();
    await page.locator('#open').click();
    await page.getByRole('button', { name: folder, exact: true }).click();
    await page.getByRole('button', { name: '📁 standalone', exact: true }).click();
    await page.getByRole('button', { name: animationFile, exact: true }).click();
    await mainView.locator('.project-curve').waitFor();
    assert.equal(await dock.isVisible(), false, 'shared parameter IDs should not bind a different character');
    await mainView.locator('#project-stage-close').click();
    await page.locator('#model-name').filter({ hasText: /^hiyori_pro_t11$/ }).waitFor();
    assert.equal(await page.locator('#scene-cast button').count(), 2);

    setProProject(false);
    setCorruptExport(true);
    await page.goto(direct(`hiyori_pro/${proAnimation}`), { waitUntil: 'domcontentloaded' });
    await dock.getByText(proAnimation, { exact: true }).waitFor();
    await page.locator('#model-name').filter({ hasText: /^hiyori_pro_t11$/ }).waitFor();
    setProProject(true);
    setRuntime(false);
    await page.goto(src, { waitUntil: 'domcontentloaded' });
    await stageImage.waitFor();
    assert.ok(await checkCanvas(stageImage) > 10000, 'a CMO3 with no readable runtime should render on the stage');
    assert.equal(await page.locator('#model-name').textContent(), proModel);
    await dock.getByText(proAnimation, { exact: true }).waitFor();
    await slider.fill('45');
    assert.match(await dock.locator('.project-timeline-seek output').textContent(), /^46 \//);
  }
}
