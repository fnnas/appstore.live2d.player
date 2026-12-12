import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fileRevision, prefix } from '../app/access.mjs';
import { createPlayerServer } from '../app/server.mjs';
import { verifyTimeline } from './editor/timeline.mjs';
import { verifyDocuments } from './editor/documents.mjs';
import { verifyLegacy } from './editor/legacy.mjs';
import { verifyBinding } from './editor/binding.mjs';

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
      if (!entries.some(item => item.name === controllerFile)) entries.push({ name: controllerFile, directory: false });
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
  const expandController = async () => {
    await mainView.getByText('0', { exact: true }).first().click();
    await mainView.getByText('Outputs', { exact: true }).click();
    await mainView.getByText('0', { exact: true }).last().click();
    await mainView.getByText('0.75', { exact: true }).waitFor();
  };

  await verifyTimeline({ page, direct, modelFile, runtimeFile, folder, animationFile, duplicateFile,
    controllerFile, legacyRoot, legacyAnimation, dock, mainView, slider, stageFrame, recoverGraphics, expandController });
  await verifyDocuments({ page, direct, controllerFile, partName, animationFile, shizukuFile, shizukuName,
    templateFile, templateName, dock, mainView, stageImage, checkCanvas, paintedBounds, expandController });
  await verifyLegacy({ page, direct, legacyRoot, legacyName, legacyAnimation, dock, mainView, stageImage,
    slider, stageFrame, checkCanvas, setLegacyRuntime(value) { allowLegacyRuntime = value; } });
  await verifyBinding({ page, direct, folder, proRoot, proModel, proAnimation, animationFile, dock, mainView,
    stageImage, slider, stageFrame, checkCanvas, setProProject(value) { omitProProject = !value; },
    setRuntime(value) { allowRuntime = value; }, setCorruptExport(value) { corruptExport = value; } });
  assert.deepEqual(errors, []);
  console.log(`Chromium verified project meshes, animation, pause restoration, and controller fields${legacyRoot ? ', including Cubism 2.1 projects' : ''}.`);
} finally {
  await browser.close();
  server.close();
}
