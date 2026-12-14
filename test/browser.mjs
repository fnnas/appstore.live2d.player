import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ browser, page, base, folder, modelUrl, screenshot, waitForModel, errors, setGranted, releaseGeometry, releaseIdle }) => {
  await page.goto(`${base}/`);
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.getByRole('button', { name: '输入网址', exact: true }).click();
  await page.getByRole('switch', { name: '允许访问此内网站点' }).waitFor();
  assert.equal(await page.getByRole('switch').isChecked(), false);
  assert.equal(await page.locator('#nas-source').isVisible(), false);
  await page.locator('#model-url').fill('https://models.test/Wanko/Wanko.model3.json');
  try {
    const urlButton = page.getByRole('button', { name: '打开网址', exact: true });
    await Promise.all([
      page.waitForResponse(response => response.headers()['content-type'] === 'image/png' &&
        /\/api\/asset\/[a-f0-9]{64}$/.test(response.url()), { timeout: 5000 }),
      urlButton.click()
    ]);
  } finally {
    releaseGeometry();
  }
  await waitForModel('Wanko');
  await page.locator('#controls').click();
  await page.locator('#interaction-tab').click();
  await page.locator('#auto-idle').uncheck();
  const idleResponse = page.waitForResponse(response => /\/asset\//.test(response.url()));
  releaseIdle();
  await idleResponse;
  await page.locator('#play-tab').click();
  assert.equal(await page.locator('#timeline').isDisabled(), true);
  await page.locator('#interaction-tab').click();
  await page.locator('#auto-idle').check();
  await page.locator('#play-tab').click();
  await page.waitForFunction(() => !document.getElementById('timeline').disabled);
  await page.locator('#controls').click();
  await page.screenshot({ path: '.cache/player-light.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('html[data-theme=dark]').waitFor();
  await page.locator('#open').click();
  await page.getByRole('button', { name: '网址', exact: true }).click();
  await page.getByRole('switch').waitFor();
  await page.screenshot({ path: '.cache/player-dark-dialog.png' });
  await page.goto(`${base}/open?${new URLSearchParams({ path: `${folder}/plain.json` })}`);
  await page.getByText(/这不是可预览的 Live2D/).waitFor();
  setGranted(false);
  await page.goto(await modelUrl('Wanko'));
  await page.getByText('授权模型所在目录', { exact: true }).waitFor();
  setGranted(true);
  await page.locator('#retry').click();
  await page.locator('#model-name').waitFor();
  assert.equal(await page.locator('#model-name').textContent(), 'Wanko');
  assert.equal(await page.locator('#panel').isVisible(), false);
  await page.locator('#controls').click();
  const wankoAction = page.getByRole('button', { name: 'touch_02', exact: true });
  await wankoAction.click();
  await page.locator('#motions button[aria-pressed=true]').waitFor();
  await page.locator('#pause').click();
  await page.locator('#controls').click();
  await page.waitForTimeout(500);
  const box = await page.locator('#canvas').boundingBox();
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.waitForTimeout(250);
  const original = await screenshot();
  const tapRequests = [];
  page.on('request', request => { if (/\/asset\//.test(request.url())) tapRequests.push(request.url()); });
  await page.mouse.down();
  await page.mouse.move(center.x + 160, center.y + 60, { steps: 12 });
  await page.mouse.up();
  assert.notDeepEqual(await screenshot(), original, 'drag updates the rendered scene');
  assert.equal(tapRequests.length, 0);
  await page.locator('#fit').click();
  await page.mouse.move(center.x, center.y);
  await page.mouse.wheel(0, -200);
  assert.notDeepEqual(await screenshot(), original, 'wheel zoom updates the rendered scene');
  await page.locator('#fit').click();
  const beforePinch = await screenshot();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, offset) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [
      { x: center.x - offset, y: center.y, id: 1 }, { x: center.x + offset, y: center.y, id: 2 }
    ]
  });
  await touch('touchStart', 30);
  await touch('touchMove', 70);
  await touch('touchMove', 110);
  await touch('touchEnd');
  await cdp.detach();
  assert.notDeepEqual(await screenshot(), beforePinch, 'pinch zoom updates the rendered scene');
  assert.equal(tapRequests.length, 0, 'pinch must not trigger a model hit area');
  await page.locator('#fit').click();
  const hitboxes = page.locator('#hitbox-overlay');
  await page.locator('#controls').click();
  await page.locator('#interaction-tab').click();
  await page.click('#gesture-section');
  const showHitboxes = page.getByRole('switch', { name: '显示点击判定框' });
  assert.equal(await showHitboxes.isChecked(), false);
  await showHitboxes.check();
  await page.locator('#controls').click();
  await hitboxes.waitFor();
  await page.waitForFunction(() => {
    const overlay = document.getElementById('hitbox-overlay');
    const scene = document.getElementById('canvas');
    if (overlay.width !== scene.width || overlay.height !== scene.height) return false;
    const pixels = overlay.getContext('2d').getImageData(0, 0, overlay.width, overlay.height).data;
    return pixels.some((alpha, index) => index % 4 === 3 && alpha > 150 && pixels[index - 1] > 170 &&
      pixels[index - 2] > 160 && pixels[index - 3] < 140);
  });
  assert.equal(await hitboxes.evaluate(element => getComputedStyle(element).pointerEvents), 'none');
  for (const dy of [0, 50, -50, 100, -100, 150, -150]) {
    await page.mouse.click(center.x, center.y + dy);
    await page.waitForTimeout(60);
    if (tapRequests.length) break;
  }
  await page.locator('#canvas').screenshot({ path: '.cache/wanko-smoke.png' });
  assert.ok(tapRequests.length, 'a tap inside Wanko triggers a TapBody asset request');
  await page.locator('#open').click();
  await page.getByRole('button', { name: `${folder}/Mao`, exact: true }).click();
  await page.getByRole('button', { name: 'Mao.model3.json', exact: true }).click();
  await waitForModel('Mao');
  await hitboxes.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#model-name').textContent(), 'Mao');
  await page.locator('#controls').click();
  await page.locator('#play-tab').click();
  await page.locator('#expression-tab').click();
  await page.getByRole('button', { name: 'exp_01', exact: true }).click();
  await page.locator('#expressions button[aria-pressed=true]').waitFor();
  await page.getByRole('button', { name: '清除表情' }).click();
  assert.equal(await page.locator('#expressions button[aria-pressed=true]').count(), 0);

  await page.goto(`${base}/`);
  await page.locator('#choose-url').click();
  await page.locator('#model-url').fill('https://models.test/Haru/Haru.model3.json');
  await page.locator('#submit-url').click();
  await waitForModel('Haru');
  await page.locator('#controls').click();
  assert.deepEqual(errors, []);
  // Explicitly cause and recover a local Chromium graphics reset.
  const extension = await page.locator('#canvas').evaluate(canvas => {
    window.testContextExtension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    window.testContextExtension?.loseContext();
    return Boolean(window.testContextExtension);
  });
  assert.equal(extension, true);
  await page.getByText('图形环境已断开', { exact: true }).waitFor();
  assert.equal(await page.locator('#retry').isVisible(), false);
  await page.evaluate(() => window.testContextExtension.restoreContext());
  await page.getByText('图形环境已恢复', { exact: true }).waitFor();
  await page.locator('#retry').click();
  await waitForModel('Haru').catch(async error => {
    throw new Error(`${error.message}\n播放器状态 ${await page.locator('#empty-message').textContent()}\n${errors.join('\n')}`);
  });
  assert.equal(await page.locator('#stage-tools').isVisible(), true);
  assert.deepEqual(errors, []);
  console.log('Chromium verified model opening, directory authorization, pointer input, and graphics recovery.');
}, { delayWanko: true });
