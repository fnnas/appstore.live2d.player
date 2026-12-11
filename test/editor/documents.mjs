import assert from 'node:assert/strict';

export async function verifyDocuments({ page, direct, controllerFile, partName, animationFile, shizukuFile, shizukuName, templateFile, templateName, dock, mainView, stageImage, checkCanvas, paintedBounds, expandController }) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(direct(controllerFile), { waitUntil: 'domcontentloaded' });
  await expandController();
  await mainView.locator('#project-stage-close').click();
  await page.locator('#empty').waitFor();
  await page.setViewportSize({ width: 1280, height: 720 });
  if (partName) {
    await page.goto(direct(partName), { waitUntil: 'domcontentloaded' });
    await stageImage.waitFor();
    assert.ok(await checkCanvas(stageImage, 20) > 1000);
    await dock.getByText(/ParamPositionReset/).waitFor();
  }
  await page.goto(direct(`standalone/${animationFile}`), { waitUntil: 'domcontentloaded' });
  await mainView.locator('.project-curve').waitFor();
  const mainTimeline = mainView.locator('.project-timeline-seek');
  await mainTimeline.locator('input').fill('41');
  assert.match(await mainView.locator('output').textContent(), /^42 \/ 142/);
  await mainTimeline.locator('button').click();
  await page.waitForFunction(() =>
    document.querySelector('#project-stage-content .project-timeline-seek input').valueAsNumber > 41);
  if (shizukuFile) {
    await page.goto(direct(shizukuName), { waitUntil: 'domcontentloaded' });
    await stageImage.waitFor();
    const model = stageImage;
    assert.ok(await checkCanvas(model) > 200000, 'Shizuku should render its textured face and clothing');
    const { width, height } = await paintedBounds(model);
    assert.ok(width > 650 && height > 800, `Shizuku should fill the project canvas: ${width} × ${height}`);
  }
  if (templateFile) {
    await page.goto(direct(templateName), { waitUntil: 'domcontentloaded' });
    await mainView.locator('.project-curve').waitFor();
    assert.match(await mainView.locator('output').textContent(), /^1 \/ 25/);
    await mainView.locator('.project-timeline-seek input').fill('12');
    assert.match(await mainView.locator('output').textContent(), /^13 \/ 25.*10\.000$/);
  }
}
