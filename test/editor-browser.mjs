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
const controllerFile = 'sample.paramctrl3.json';
const controller = {
  Version: 3,
  Controllers: [{ Name: 'Eye tracking', Input: { Id: 'ParamEyeBallX' }, Outputs: [{ Id: 'ParamAngleX', Weight: 0.75 }] }]
};
const controllerPath = process.env.LIVE2D_CONTROLLER_TEST_FILE;
const partFile = process.argv[3] && path.resolve(process.argv[3]);
const partName = partFile && path.basename(partFile);
const templateFile = process.env.LIVE2D_TEMPLATE_TEST_FILE;
const templateName = 'official-emitted.ctmp3';
const legacyRoot = process.env.LIVE2D_LEGACY_PROJECT_TEST_ROOT;
const legacyName = 'wanko_touch.cmox';
const legacyAnimation = 'wanko_motions.canx';
const legacyFolder = `${folder}/wanko`;
const shizukuFile = process.env.LIVE2D_SHIZUKU_TEST_FILE;
const shizukuName = 'shizuku.cmox';
const proRoot = process.env.LIVE2D_PRO_PROJECT_TEST_ROOT;
const proFolder = `${folder}/hiyori_pro`;
const proModel = 'hiyori_pro_t11.cmo3';
const proAnimation = 'hiyori_pro_t04.can3';
const unrelatedAnimation = 'a_unrelated.can3';
const brokenExport = 'hiyori_pro_t11.model3.json';
const brokenMoc = `${proFolder}/broken.moc3`;
const standaloneFolder = `${folder}/standalone`;
let allowRuntime = true;
let allowLegacyRuntime = true;
let omitProProject = false;
let corruptExport = false;
const mapped = file => {
  if (file === brokenMoc) return path.join(proRoot, proAnimation);
  if (proRoot && file === `${proFolder}/broken.png`) {
    return path.join(proRoot, 'runtime/hiyori_pro_t11.2048/texture_00.png');
  }
  if (file === `${standaloneFolder}/${animationFile}`) return path.join(root, animationFile);
  if (legacyRoot && (file === legacyFolder || file.startsWith(`${legacyFolder}/`))) {
    return path.resolve(legacyRoot, file === legacyFolder ? '.' : file.slice(legacyFolder.length + 1));
  }
  if (file === `${proFolder}/${unrelatedAnimation}`) return path.join(root, animationFile);
  if (proRoot && (file === proFolder || file.startsWith(`${proFolder}/`))) {
    return path.resolve(proRoot, file === proFolder ? '.' : file.slice(proFolder.length + 1));
  }
  const relative = file.slice(folder.length + 1);
  if (legacyRoot && [legacyName, legacyAnimation].includes(relative)) return path.resolve(legacyRoot, relative);
  if (shizukuFile && relative === shizukuName) return path.resolve(shizukuFile);
  if (templateFile && relative === templateName) return path.resolve(templateFile);
  if (relative === `runtime/${duplicateFile}`) return path.join(root, runtimeFile);
  return relative === partName ? partFile : path.join(root, relative);
};
await Promise.all([modelFile, animationFile, runtimeFile].map(file => lstat(mapped(`${folder}/${file}`))));

const files = {
  async list(file) {
    if (file === standaloneFolder) return [{ name: animationFile, directory: false }];
    const entries = (await readdir(mapped(file), { withFileTypes: true }))
      .map(item => ({ name: item.name, directory: item.isDirectory() }));
    if (file === folder) {
      entries.push({ name: controllerFile, directory: false });
      entries.push({ name: 'standalone', directory: true });
      if (partName && !entries.some(item => item.name === partName)) entries.push({ name: partName, directory: false });
      if (legacyRoot) entries.push({ name: legacyAnimation, directory: false });
      if (proRoot) entries.push({ name: 'hiyori_pro', directory: true });
    }
    if (file === `${folder}/runtime`) entries.push({ name: duplicateFile, directory: false });
    if (file === proFolder) {
      entries.push({ name: unrelatedAnimation, directory: false }, { name: brokenExport, directory: false });
      if (omitProProject) return entries.filter(entry => entry.name !== proModel);
    }
    return entries;
  },
  read(file) {
    if (file === `${proFolder}/${brokenExport}`) {
      return Buffer.from(corruptExport
        ? '{"Version":3,"FileReferences":{"Moc":"broken.moc3","Textures":["broken.png"]}}'
        : '{}');
    }
    if (file === `${folder}/${controllerFile}`) {
      return controllerPath ? readFile(controllerPath) : Buffer.from(JSON.stringify(controller));
    }
    return readFile(mapped(file));
  },
  async probe(file) { return (await lstat(mapped(file))).size; },
  async stream(file) {
    const handle = await open(mapped(file));
    const stat = await handle.stat({ bigint: true });
    return { handle, size: Number(stat.size), version: fileRevision(stat) };
  }
};
const api = async (method, { path: locations }) => method === 'getUserAccessibleFolders'
  ? { paths: [folder] }
  : locations.map(path => ({ path, readable: (allowRuntime || !path.startsWith(`${proFolder}/runtime`)) &&
    (allowLegacyRuntime || !path.startsWith(`${legacyFolder}/runtime`)) }));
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
  const mainView = page.locator('#project-stage-view');
  const dock = page.locator('#project-dock');
  const stageImage = mainView.locator('#project-stage-content > canvas');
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

  const expandController = async () => {
    await mainView.getByText('0', { exact: true }).first().click();
    await mainView.getByText('Outputs', { exact: true }).click();
    await mainView.getByText('0', { exact: true }).last().click();
    await mainView.getByText('0.75', { exact: true }).waitFor();
  };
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

    allowLegacyRuntime = false;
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

    omitProProject = true;
    corruptExport = true;
    await page.goto(direct(`hiyori_pro/${proAnimation}`), { waitUntil: 'domcontentloaded' });
    await dock.getByText(proAnimation, { exact: true }).waitFor();
    await page.locator('#model-name').filter({ hasText: /^hiyori_pro_t11$/ }).waitFor();
    omitProProject = false;
    allowRuntime = false;
    await page.goto(src, { waitUntil: 'domcontentloaded' });
    await stageImage.waitFor();
    assert.ok(await checkCanvas(stageImage) > 10000, 'a CMO3 with no readable runtime should render on the stage');
    assert.equal(await page.locator('#model-name').textContent(), proModel);
    await dock.getByText(proAnimation, { exact: true }).waitFor();
    await slider.fill('45');
    assert.match(await dock.locator('.project-timeline-seek output').textContent(), /^46 \//);
  }
  assert.deepEqual(errors, []);
  console.log(`Chromium verified project meshes, animation, pause restoration, and controller fields${legacyRoot ? ', including Cubism 2.1 projects' : ''}.`);
} finally {
  await browser.close();
  server.close();
}
