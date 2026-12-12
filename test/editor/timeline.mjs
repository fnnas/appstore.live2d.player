import assert from 'node:assert/strict';

export async function verifyTimeline({ page, direct, modelFile, runtimeFile, folder, animationFile, duplicateFile, controllerFile, legacyRoot, legacyAnimation, dock, mainView, slider, stageFrame, recoverGraphics, expandController }) {
  await page.goto(direct(modelFile), { waitUntil: 'domcontentloaded' });
  await dock.waitFor();
  assert.equal(await dock.locator('#project-dock-title').textContent(), animationFile);
  assert.equal(await mainView.isVisible(), false);
  await page.goto(direct(runtimeFile), { waitUntil: 'domcontentloaded' });
  await page.locator('#model-name').filter({ hasText: 'hiyori_free_t08' }).waitFor();
  await page.locator('#controls').click();
  const pause = page.locator('#pause');
  const pausedBefore = await pause.getAttribute('aria-pressed');
  const openAnimation = async () => {
    await page.locator('#open').click();
    await page.getByRole('button', { name: folder, exact: true }).click();
    await page.getByRole('button', { name: animationFile, exact: true }).click();
    await dock.waitFor();
    assert.equal(await mainView.isVisible(), false);
  };
  await openAnimation();
  assert.equal(await dock.locator('select').first().locator('option').count(), 8);
  const start = await stageFrame();
  await slider.fill('41');
  assert.match(await dock.locator('output').textContent(), /^42 \/ 142/);
  const nextFrame = await stageFrame();
  assert.ok(start.opaque > 1000 && nextFrame.opaque > 1000);
  assert.notEqual(nextFrame.hash, start.hash);
  const graph = dock.locator('canvas.project-curve');
  const pixels = () => graph.evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let cursor = -1, curve = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > data[i + 2]) cursor = (i / 4) % canvas.width;
      if (data[i] < data[i + 2]) curve++;
    }
    return { cursor, curve };
  });
  assert.deepEqual(await pixels(), { cursor: -1, curve: 0 });
  const togglePlot = () => dock.locator('details').evaluate(details => new Promise(resolve => {
    details.addEventListener('toggle', () => resolve(), { once: true });
    details.querySelector('summary').click();
  }));
  await togglePlot();
  const visible = await pixels();
  assert.ok(visible.curve > 0 && visible.cursor > 0);
  await slider.fill('60');
  assert.ok((await pixels()).cursor > visible.cursor);
  await togglePlot();
  await slider.fill('41');
  assert.ok((await pixels()).cursor > visible.cursor, 'collapsed plot skips repaint');
  await togglePlot();
  assert.deepEqual(await pixels(), visible);
  await page.locator('#motion-file').setInputFiles({
    name: 'invalid.motion3.json', mimeType: 'application/json', buffer: Buffer.from('{}')
  });
  await page.locator('#toast').waitFor();
  assert.equal(await dock.isVisible(), true, 'a failed motion import should leave the project timeline open');
  assert.equal(await slider.inputValue(), '41');
  await dock.locator('.close').click();
  await page.waitForFunction(paused => document.querySelector('#pause').getAttribute('aria-pressed') === paused, pausedBefore);

  await page.locator('#model-tab').click();
  await page.locator('#model-kind').selectOption('parts');
  await page.locator('#model-settings details').evaluateAll(nodes => nodes.forEach(node => { node.open = true; }));
  const solo = page.locator('button[data-solo-part]:visible').first();
  await solo.click();
  assert.equal(await solo.getAttribute('aria-pressed'), 'true');
  await openAnimation();
  await slider.fill('41');
  await dock.locator('.close').click();
  assert.equal(await solo.getAttribute('aria-pressed'), 'true');
  await solo.click();

  await page.locator('#view-tab').click();
  const rotation = page.locator('#rotation');
  await rotation.fill('90');
  await page.locator('#flip-x').check();
  await page.locator('#flip-y').check();
  await openAnimation();
  await slider.fill('41');
  await dock.locator('.close').click();
  assert.equal(await rotation.inputValue(), '90');
  assert.ok(await page.locator('#flip-x').isChecked());
  assert.ok(await page.locator('#flip-y').isChecked());
  await page.locator('#reset-view').click();

  await page.locator('#toggle-character').click();
  await page.locator('#scene-cast button.is-hidden').waitFor();
  await openAnimation();
  await dock.locator('.close').click();
  await page.locator('#scene-cast button.is-hidden').waitFor();

  await page.locator('#append-model').click();
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: '📁 runtime', exact: true }).click();
  await page.getByRole('button', { name: duplicateFile, exact: true }).click();
  await page.locator('#model-name').filter({ hasText: /^hiyori_duplicate$/ }).waitFor();
  await page.locator('#scene-cast').getByRole('button', { name: 'hiyori_free_t08', exact: true }).click();
  await page.locator('#play-tab').click();
  if (await pause.getAttribute('aria-pressed') === 'true') await pause.click();
  await openAnimation();
  await page.locator('#compare-models').click();
  await dock.locator('.close').click();
  await page.locator('#compare-models').click();
  await page.waitForFunction(() => document.querySelector('#pause').getAttribute('aria-pressed') === 'false',
    undefined, { timeout: 3000 }).catch(error => {
    throw Error('Exiting comparison after closing a project timeline should resume the original motion', { cause: error });
  });
  await openAnimation();
  await recoverGraphics();
  await page.locator('#model-name').filter({ hasText: /^hiyori_free_t08$/ }).waitFor();
  await page.locator('#zoom-in').click();
  await page.waitForFunction(() => document.querySelector('#zoom-level').textContent === '120%');

  // Removing the most recently opened model must also remove it from graphics recovery.
  await page.locator('#append-model').click();
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: '📁 runtime', exact: true }).click();
  await page.getByRole('button', { name: duplicateFile, exact: true }).click();
  await page.locator('#model-name').filter({ hasText: /^hiyori_duplicate$/ }).waitFor();
  await page.locator('#remove-character').click();
  await recoverGraphics();
  await page.locator('#scene-cast button').waitFor();
  assert.deepEqual(await page.locator('#scene-cast button').allTextContents(), ['hiyori_free_t08']);
  await page.locator('#zoom-in').click();
  await page.waitForFunction(() => document.querySelector('#zoom-level').textContent === '120%');

  await page.locator('#open').click();
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: controllerFile, exact: true }).click();
  await expandController();
  assert.equal(await page.locator('#scene-dock').isVisible(), false);
  assert.equal(await page.locator('#canvas').isVisible(), false);
  await page.keyboard.press('Escape');
  await page.locator('#model-name').filter({ hasText: /^hiyori_free_t08$/ }).waitFor();
  await page.locator('#scene-cast button').waitFor();
  await page.locator('#canvas').waitFor();
  assert.equal(await page.locator('#zoom-level').textContent(), '120%');
  if (legacyRoot) {
    await page.locator('#open').click();
    await page.getByRole('button', { name: folder, exact: true }).click();
    await page.getByRole('button', { name: legacyAnimation, exact: true }).click();
    await mainView.locator('.project-curve').waitFor();
    assert.equal(await dock.isVisible(), false, 'an incompatible animation uses the main view');
    await mainView.locator('#project-stage-close').click();
    await page.locator('#model-name').filter({ hasText: /^hiyori_free_t08$/ }).waitFor();
    await page.locator('#canvas').waitFor();
  }
}
