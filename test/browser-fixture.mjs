import { lstat, open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { fileRevision, PlayerError, prefix } from '../app/access.mjs';
import { createPlayerServer } from '../app/server.mjs';

const { name: sdk } = JSON.parse(await readFile(new URL('../scripts/cubism-sdk.json', import.meta.url), 'utf8'));
const { name: motionSdk } = JSON.parse(await readFile(new URL('../scripts/motion-sync-sdk.json', import.meta.url), 'utf8'));
const root = path.resolve('.cache', sdk, 'Samples', 'Resources');
const motionRoot = path.resolve('.cache', motionSdk, 'Samples', 'Resources');

const folder = '/vol1/Live2D 测试';
const auth = { 'x-trim-userid': '1000', 'x-trim-isadmin': 'true' };

export async function withBrowserFixture(run, { delayWanko = false, remoteFixture, localMissing, localFiles = {} } = {}) {
  const legacyFixture = process.env.LIVE2D_CUBISM2_TEST_ROOT;
  const mapped = file => path.join(root, file.slice(folder.length + 1));
  let granted = true;
  const savedModels = [];
  const files = {
    async saveModel(destination, name, produce, legacy) {
      let manifest;
      await produce(async (asset, data) => { if (asset === null) manifest = JSON.parse(data); });
      savedModels.push(manifest);
      return `${destination}/${name}/${name}.${legacy ? 'model' : 'model3'}.json`;
    },
    async list(file) {
      const entries = (await readdir(mapped(file), { withFileTypes: true })).filter(entry => entry.isDirectory() || entry.name.endsWith('.model3.json'))
        .map(entry => ({ name: entry.name, directory: entry.isDirectory() }));
      if (file === folder) entries.push(...Object.keys(localFiles).map(name => ({ name, directory: false })));
      return entries;
    },
    async read(file) {
      if (path.posix.dirname(file) === folder && Object.hasOwn(localFiles, path.posix.basename(file))) {
        return localFiles[path.posix.basename(file)];
      }
      if (file.endsWith('/plain.json')) return Buffer.from('{"ordinary":true}');
      const name = path.posix.basename(file);
      return readFile(path.join(root, name.split('.')[0], name));
    },
    async probe(file) {
      if (localMissing?.(file)) throw new PlayerError('missing-file', 404);
      try { return (await lstat(mapped(file))).size; }
      catch { throw new PlayerError('missing-file', 404); }
    },
    async stream(file) {
      const handle = await open(mapped(file));
      const stat = await handle.stat({ bigint: true });
      return { handle, size: Number(stat.size), version: fileRevision(stat) };
    }
  };
  // The API sees the same NAS paths for each preview. The models actually live
  // in separate folders in Live2D's SDK archive.
  const api = async (method, { path: locations }) => method === 'getUserAccessibleFolders' ?
    { paths: granted ? [folder, `${folder}/Mao`, `${folder}/Wanko`] : [] } :
    locations.map(file => ({ path: file, readable: true, writable: file === folder }));
  async function fixtureFolder(model) {
    const dir = path.join(root, model);
    await readdir(dir);
    return `${folder}/${model}/${model}.model3.json`;
  }
  let releaseIdle;
  const pendingIdle = new Promise(resolve => { releaseIdle = resolve; });
  let releaseGeometry;
  const pendingGeometry = new Promise(resolve => { releaseGeometry = resolve; });
  let delayIdle = delayWanko;
  const remote = async (url, limit, options) => {
    const location = new URL(url);
    if (remoteFixture) {
      const override = await remoteFixture(location, options);
      if (override) return { url, ...override };
    }
    if (legacyFixture && location.hostname === 'cubism2.test') {
      const file = path.resolve(legacyFixture, `.${decodeURIComponent(location.pathname)}`);
      if (!file.startsWith(path.resolve(legacyFixture) + path.sep)) throw Error('Unexpected legacy fixture path');
      try { return { url, data: await readFile(file) }; }
      catch (error) {
        if (error.code === 'ENOENT') throw new PlayerError('remote-missing', 404);
        throw error;
      }
    }
    if (delayWanko && location.pathname === '/Wanko/Wanko.moc3') await pendingGeometry;
    if (delayIdle && location.pathname === '/Wanko/motions/idle_01.motion3.json') await pendingIdle;
    const source = location.pathname.startsWith('/Kei_vowels/') ? motionRoot : root;
    let data = await readFile(path.join(source, decodeURIComponent(location.pathname)));
    const hitboxes = location.searchParams.get('hitboxes');
    if (hitboxes) {
      const spec = JSON.parse(data);
      if (hitboxes === 'none') delete spec.HitAreas;
      else spec.HitAreas = [{ Name: 'Missing', Id: 'NoSuchDrawable' }];
      data = Buffer.from(JSON.stringify(spec));
    }
    return { url, data };
  };
  const server = createPlayerServer({ api, files, remote, root: path.resolve('.cache/stage/public') });
  const textureDeliveries = [];
  server.on('request', (req, res) => {
    if (!req.url.startsWith(`${prefix}/api/asset/`)) return;
    res.once('finish', () => {
      if (res.getHeader('content-type') !== 'image/png') return;
      textureDeliveries.push({
        path: req.url, lease: req.headers['x-live2d-preview'], validator: req.headers['if-none-match'],
        status: res.statusCode, etag: res.getHeader('etag')
      });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}${prefix}`;
  const browser = await chromium.launch({
    ...(process.env.LIVE2D_BROWSER ? { executablePath: process.env.LIVE2D_BROWSER } :
      process.platform === 'win32' ? { channel: 'msedge' } : {}),
    args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  }).catch(error => {
    server.close();
    throw error;
  });
  const modelUrl = name => fixtureFolder(name).then(file => `${base}/open?${new URLSearchParams({ path: file })}`);
  const page = await browser.newPage({
    extraHTTPHeaders: auth, colorScheme: 'light', locale: 'zh-CN', viewport: { width: 1000, height: 740 }
  });
  await page.addInitScript(() => {
    window.testMeshDraws = 0;
    window.testPartLabels = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.textBaseline === 'middle' && this.fillStyle === '#ffe1a6') window.testPartLabels.push(text);
      return fillText.call(this, text, ...args);
    };
    const drawElements = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function (mode, ...args) {
      if (mode === this.LINES) window.testMeshDraws++;
      return drawElements.call(this, mode, ...args);
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !/status of (400|403)/.test(message.text())) errors.push(message.text()); });
  const screenshot = () => page.locator('#canvas').screenshot({ animations: 'disabled' });
  const partBoxPixels = (bytes, locate = false, target = page) => target.evaluate(async ({ base64, locate }) => {
    const png = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(width, height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    bitmap.close();
    let count = 0;
    let point, closest = Infinity;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 250 || Math.abs(data[i + 1] - 173) > 2 || Math.abs(data[i + 2] - 46) > 2) continue;
      count++;
      if (locate) {
        const x = i / 4 % width, y = Math.floor(i / 4 / width);
        const distance = Math.hypot(x - width / 2, y - height / 2);
        if (distance < closest) { closest = distance; point = { x, y }; }
      }
    }
    return locate ? point : count;
  }, { base64: bytes.toString('base64'), locate });
  async function waitForModel(name) {
    await page.waitForFunction(expected => {
      const title = document.getElementById('model-name');
      return !title.hidden && title.textContent === expected;
    }, name, { timeout: 10000 }).catch(async error => {
      throw new Error(`${error.message}\nExpected ${name}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`);
    });
  }

  try {
    await run({ browser, page, base, folder, root, auth, savedModels, textureDeliveries,
      modelUrl, screenshot, partBoxPixels, waitForModel, errors,
      setGranted(value) { granted = value; },
      releaseGeometry,
      releaseIdle() { delayIdle = false; releaseIdle(); } });
  } finally {
    releaseGeometry();
    releaseIdle();
    try { await browser.close(); }
    finally { server.close(); }
  }
}
