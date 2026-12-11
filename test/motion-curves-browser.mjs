import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

const fixture = (name, curves, meta = {}) => ({
  name: `${name}.motion3.json`, mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({
    Version: 3,
    Meta: { Duration: 1, Fps: 30, FadeInTime: 0, FadeOutTime: 0, ...meta },
    Curves: curves.map(([Target, Id, Segments]) => ({ Target, Id, Segments }))
  }))
});
const motion = fixture('curve-fixture', [
  ['Model', 'Opacity', [0, 1, 0, 1, 1]],
  ['Parameter', 'ParamAngleX', [0, 0, 1, 0, 1, 0, 2, 1, 3]],
  ['PartOpacity', 'PartFixture', [0, 0, 3, 1, 1]]
], { AreBeziersRestricted: false });

await withBrowserFixture(async ({ page, folder, modelUrl, waitForModel, errors }) => {
  const panel = page.locator('#motion-curves');
  const select = page.locator('#motion-curve-select');
  const filter = page.locator('#motion-curve-filter');
  const graph = page.locator('#motion-curve-graph');
  const sample = page.locator('#motion-curve-sample');
  const timeline = page.locator('#timeline');
  const seek = time => timeline.evaluate((input, time) => {
    input.valueAsNumber = time;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, time);
  const expectTime = (time, value) => sample.filter({ hasText: new RegExp(`^${time} 秒 · 曲线值 ${value}$`) }).waitFor();
  const loadTemporary = async (file, name) => {
    await page.locator('#motion-file').setInputFiles(file);
    await page.locator('#playing-name').filter({ hasText: new RegExp(`^${name}$`) }).waitFor();
  };

  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.locator('#controls').click();
  await page.locator('#play-tab').click();
  await loadTemporary(motion, 'curve-fixture');
  if (await panel.getAttribute('open') === null) await panel.locator('summary').click();
  await graph.waitFor();
  assert.equal(await select.locator('option:checked').textContent(), '参数 · ParamAngleX');
  await seek(.125);
  await expectTime('0\\.125', '1\\.5');
  assert.equal(await page.locator('#pause').getAttribute('aria-pressed'), 'true');
  assert.ok(await graph.evaluate(canvas =>
    canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0)));

  await filter.fill('PartFixture');
  assert.equal(await select.locator('option:checked').textContent(), '部件不透明度 · PartFixture');
  await expectTime('0\\.125', '1');
  const box = await graph.boundingBox();
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  assert.equal(Number(await timeline.inputValue()), 1);
  await expectTime('1', '1');
  await filter.fill('no such curve');
  await page.locator('#motion-curve-status').waitFor();
  assert.equal(await graph.isVisible(), false);
  await filter.fill('ParamAngleX');
  await panel.locator('summary').click();
  await graph.waitFor({ state: 'hidden' });
  await panel.locator('summary').click();
  await graph.waitFor();
  assert.equal(await filter.inputValue(), 'ParamAngleX');

  // A second actor starts with its own track and its own curve filters.
  await page.locator('#append-model').click();
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: '📁 Wanko', exact: true }).click();
  await page.getByRole('button', { name: 'Wanko.model3.json', exact: true }).click();
  await waitForModel('Wanko');
  await loadTemporary(fixture('events-only', [], { CurveCount: 0, TotalSegmentCount: 0, TotalPointCount: 0 }), 'events-only');
  await page.locator('#motion-curve-status').filter({ hasText: '此动作没有曲线。' }).waitFor();
  assert.equal(await graph.isVisible(), false);
  await page.locator('#scene-cast').getByRole('button', { name: 'Mao', exact: true }).click();
  await graph.waitFor();
  assert.equal(await filter.inputValue(), 'ParamAngleX');
  assert.equal(Number(await timeline.inputValue()), 1);
  await page.locator('#stop-motion').click();
  await panel.waitFor({ state: 'hidden' });

  if (process.env.LIVE2D_CUBISM2_TEST_ROOT) {
    await page.locator('#open').click();
    await page.locator('#url-tab').click();
    await page.locator('#model-url').fill('https://cubism2.test/model.moc');
    await page.locator('#submit-url').click();
    await waitForModel('aite');
    await loadTemporary({
      name: 'legacy-fixture.mtn', mimeType: 'text/plain',
      buffer: Buffer.from('$fps=4\nPARAM_ANGLE_X=0,10,20\nVISIBLE:PART_FIXTURE=0,1,0\n')
    }, 'legacy-fixture');
    if (await panel.getAttribute('open') === null) await panel.locator('summary').click();
    await graph.waitFor();
    assert.equal(await select.locator('option:checked').textContent(), '参数 · PARAM_ANGLE_X');
    await seek(.125);
    await expectTime('0\\.125', '5');
    await filter.fill('PART_FIXTURE');
    assert.equal(await select.locator('option:checked').textContent(), '部件不透明度 · PART_FIXTURE');
    await expectTime('0\\.125', '0\\.5');
  }
  assert.deepEqual(errors, []);
  console.log('Motion curves verified SDK Bézier values, seeking, empty motions, per-track state, and legacy samples.');
});
