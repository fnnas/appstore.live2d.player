import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

const legacyName = '旧版动作.mtn';
const legacy = Buffer.from('$fps=4\nPARAM_ANGLE_X=0,10,20\nVISIBLE:PART_FIXTURE=1,0,1\n');
const modern = Buffer.from(JSON.stringify({
  Version: 3,
  Meta: { Duration: 2, Fps: 4 },
  Curves: [{ Target: 'Parameter', Id: 'ParamFixture', Segments: [0, 0, 0, 2, 8] }],
  UserData: [{ Time: 0.75, Value: 'marker <fixture>' }]
}));
const empty = Buffer.from('{"Meta":{"Duration":1},"Curves":[]}');

await withBrowserFixture(async ({ page, base, folder, modelUrl, waitForModel, errors, setGranted }) => {
  const stage = page.locator('#project-stage-view');
  const close = page.locator('#project-stage-close');
  const graph = stage.locator('canvas');
  const sample = stage.locator('.motion-curve-sample');
  const select = stage.locator('select');
  const next = stage.getByRole('button', { name: '下一帧', exact: true });
  const play = stage.getByRole('button', { name: '播放', exact: true });
  const chooseRemote = async filename => {
    await page.locator('#open').click();
    await page.locator('#url-tab').click();
    await page.locator('#model-url').fill(`https://models.test/${encodeURIComponent(filename)}?download=1`);
    await page.locator('#submit-url').click();
  };

  setGranted(false);
  await page.goto(`${base}/open?${new URLSearchParams({ path: `${folder}/${legacyName}` })}`);
  await page.getByText('授权模型所在目录', { exact: true }).waitFor();
  setGranted(true);
  await page.locator('#retry').click();
  await waitForModel(legacyName);
  await graph.waitFor();
  assert.equal(await stage.getAttribute('data-image'), null);
  assert.equal(await select.locator('option:checked').textContent(), '参数 · PARAM_ANGLE_X');
  await next.click();
  await sample.filter({ hasText: '0.25 秒 · 曲线值 10' }).waitFor();
  await play.click();
  await play.waitFor(); // Ends at the file duration.
  await sample.filter({ hasText: '0.75 秒 · 曲线值 20' }).waitFor();
  await close.click();
  await stage.waitFor({ state: 'hidden' });

  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.locator('#open').click();
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: legacyName, exact: true }).click();
  await waitForModel(legacyName);
  await close.click();
  await waitForModel('Mao');
  await page.setViewportSize({ width: 340, height: 630 });

  await chooseRemote('动作 示例.motion3.json');
  await waitForModel('动作 示例.motion3.json');
  await graph.waitFor();
  assert.equal(await stage.getAttribute('data-image'), null);
  assert.equal(await select.locator('option:checked').textContent(), '参数 · ParamFixture');
  await stage.getByText('动作事件（1）', { exact: true }).click();
  await stage.getByRole('button', { name: /marker <fixture>/ }).click();
  await sample.filter({ hasText: '0.75 秒 · 曲线值 3' }).waitFor();
  await next.click();
  await sample.filter({ hasText: '1 秒 · 曲线值 4' }).waitFor();
  const box = await graph.boundingBox();
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
  await sample.filter({ hasText: '2 秒 · 曲线值 8' }).waitFor();
  assert.ok(box.x + box.width <= 340);
  await stage.getByRole('searchbox').fill('missing');
  await graph.waitFor({ state: 'hidden' });
  await stage.getByRole('searchbox').fill('param');
  await graph.waitFor();
  await play.click();
  await page.keyboard.press('Escape');
  await waitForModel('Mao');
  await stage.waitFor({ state: 'hidden' });

  await chooseRemote('empty.motion3.json');
  await stage.getByText('此动作没有曲线。', { exact: true }).waitFor();
  assert.equal(await graph.isVisible(), false);
  await close.click();
  await chooseRemote('bad.motion3.json');
  await page.getByText('无法解析该动作。', { exact: true }).waitFor();
  await waitForModel('Mao');
  assert.deepEqual(errors, []);
}, {
  localFiles: { [legacyName]: legacy },
  remoteFixture(url) {
    const name = decodeURIComponent(url.pathname.slice(1));
    if (name === '动作 示例.motion3.json') return { data: modern };
    if (name === 'empty.motion3.json') return { data: empty };
    if (name === 'bad.motion3.json') return { data: Buffer.from('{}') };
  }
});
