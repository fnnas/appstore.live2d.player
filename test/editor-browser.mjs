import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fileRevision, prefix } from '../app/access.mjs';
import { createPlayerServer } from '../app/server.mjs';

const root = path.resolve(process.argv[2] ?? '.cache/hiyori_zh-Hans/hiyori_free');
const folder = '/vol1/Projects';
const modelFile = 'hiyori_free_t08.cmo3';
const animationFile = 'hiyori_free_t03.can3';
const runtimeFile = 'runtime/hiyori_free_t08.model3.json';
const duplicateFile = 'hiyori_duplicate.model3.json';
const controllerFile = 'demo.paramctrl3.json';
const controller = { Version: 3, Controllers: [{ Name: 'Eye tracking', Gain: 0.75 }] };
const partFile = process.argv[3] && path.resolve(process.argv[3]);
const partName = partFile && path.basename(partFile);
const proRoot = process.env.LIVE2D_PRO_PROJECT_TEST_ROOT;
const proFolder = `${folder}/hiyori_pro`;
const proModel = 'hiyori_pro_t11.cmo3';
const proAnimation = 'hiyori_pro_t04.can3';
const unrelatedAnimation = 'a_unrelated.can3';
let allowRuntime = true;
const mapped = file => {
  if (file === `${proFolder}/${unrelatedAnimation}`) return path.join(root, animationFile);
  if (proRoot && (file === proFolder || file.startsWith(`${proFolder}/`))) {
    return path.resolve(proRoot, file === proFolder ? '.' : file.slice(proFolder.length + 1));
  }
  const relative = file.slice(folder.length + 1);
  if (relative === `runtime/${duplicateFile}`) return path.join(root, runtimeFile);
  return relative === partName ? partFile : path.join(root, relative);
};
await Promise.all([modelFile, animationFile, runtimeFile].map(file => lstat(mapped(`${folder}/${file}`))));

const files = {
  async list(file) {
    const entries = (await readdir(mapped(file), { withFileTypes: true }))
      .map(item => ({ name: item.name, directory: item.isDirectory() }));
    if (file === folder) {
      entries.push({ name: controllerFile, directory: false });
      if (partName && !entries.some(item => item.name === partName)) entries.push({ name: partName, directory: false });
    }
    if (file === `${folder}/runtime`) entries.push({ name: duplicateFile, directory: false });
    if (file === proFolder) entries.push({ name: unrelatedAnimation, directory: false });
    return entries;
  },
  read: file => file === `${folder}/${controllerFile}` ? Buffer.from(JSON.stringify(controller)) : readFile(mapped(file)),
  async probe(file) { return (await lstat(mapped(file))).size; },
  async stream(file) {
    const handle = await open(mapped(file));
    const stat = await handle.stat({ bigint: true });
    return { handle, size: Number(stat.size), version: fileRevision(stat) };
  }
};
const api = async (method, { path: locations }) => method === 'getUserAccessibleFolders'
  ? { paths: [folder] }
  : locations.map(path => ({ path, readable: allowRuntime || !path.startsWith(`${proFolder}/runtime`) }));
const server = createPlayerServer({ api, files, root: path.resolve('.cache/stage/public') });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}${prefix}`;
const browser = await chromium.launch({
  ...(process.env.LIVE2D_BROWSER ? { executablePath: process.env.LIVE2D_BROWSER } :
    process.platform === 'win32' ? { channel: 'msedge' } : {}),
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
const direct = name => `${base}/open?${new URLSearchParams({ path: `${folder}/${name}` })}`;

try {
  const page = await browser.newPage({ locale: 'en', extraHTTPHeaders: { 'x-trim-userid': '1000' } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const dialog = page.locator('#project-viewer');
  const dock = page.locator('#project-dock');
  const stageImage = page.locator('#project-stage-image canvas');
  const slider = dock.locator('.project-timeline-seek input');
  const recoverGraphics = async () => {
    await page.locator('#canvas').evaluate(canvas => {
      const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
      if (!extension) throw Error('The browser test requires WEBGL_lose_context');
      window.addEventListener('live2d-test-restore', () => extension.restoreContext(), { once: true });
      extension.loseContext();
    });
    await page.waitForFunction(() => !document.querySelector('#empty').hidden);
    await page.evaluate(() => window.dispatchEvent(new Event('live2d-test-restore')));
    await page.locator('#retry').waitFor();
    assert.equal(await dock.isVisible(), false, 'graphics recovery clears the project timeline');
    await page.locator('#retry').click();
  };
  const stageFrame = () => page.locator('#canvas').evaluate(canvas => new Promise(resolve => {
    requestAnimationFrame(() => {
      const gl = canvas.getContext('webgl2');
      const rgba = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      let opaque = 0, hash = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] < 100) continue;
        opaque++;
        hash = (Math.imul(hash, 31) + rgba[i] + 256 * rgba[i + 1] + 65536 * rgba[i + 2] + i) | 0;
      }
      resolve({ opaque, hash });
    });
  }));
  const checkCanvas = (locator, minAlpha = 100) => locator.evaluate((canvas, minAlpha) => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > minAlpha) opaque++;
    return opaque;
  }, minAlpha);
  const paintedBounds = locator => locator.evaluate(canvas => {
    const { width, height } = canvas;
    const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let left = width, right = 0, top = height, bottom = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] < 100) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    return { width: right - left, height: bottom - top };
  });
  await page.goto(direct(modelFile), { waitUntil: 'domcontentloaded' });
  await dock.waitFor();
  assert.equal(await dock.locator('#project-dock-title').textContent(), animationFile);
  assert.equal(await dialog.isVisible(), false);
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
    assert.equal(await dialog.isVisible(), false);
  };
  await openAnimation();
  assert.equal(await dock.locator('select').first().locator('option').count(), 8);
  const start = await stageFrame();
  await slider.fill('41');
  assert.match(await dock.locator('output').textContent(), /^42 \/ 142/);
  const nextFrame = await stageFrame();
  assert.ok(start.opaque > 1000 && nextFrame.opaque > 1000);
  assert.notEqual(nextFrame.hash, start.hash);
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

  await page.goto(direct(controllerFile), { waitUntil: 'domcontentloaded' });
  await dialog.waitFor();
  await dialog.getByText('0', { exact: true }).click();
  await dialog.getByText('0.75', { exact: true }).waitFor();
  if (partName) {
    await page.goto(direct(partName), { waitUntil: 'domcontentloaded' });
    await dialog.waitFor();
    assert.ok(await checkCanvas(dialog.locator('.project-image canvas'), 20) > 1000);
    await dialog.getByText(/ParamPositionReset/).waitFor();
  }
  if (proRoot) {
    const src = direct(`hiyori_pro/${proModel}`);
    await page.goto(src, { waitUntil: 'domcontentloaded' });
    await dock.waitFor();
    assert.equal(await dock.locator('#project-dock-title').textContent(), proAnimation);
    assert.equal(await dialog.isVisible(), false);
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
    allowRuntime = false;
    await page.goto(src, { waitUntil: 'domcontentloaded' });
    await stageImage.waitFor();
    assert.ok(await checkCanvas(stageImage) > 10000, 'a CMO3 with no readable runtime should render on the stage');
    assert.equal(await dock.locator('#project-dock-title').textContent(), proModel);
    assert.equal(await dialog.isVisible(), false);
  }
  assert.deepEqual(errors, []);
  console.log('Chromium verified static project meshes, CAN3 animation and pause restoration, and controller fields.');
} finally {
  await browser.close();
  server.close();
}
