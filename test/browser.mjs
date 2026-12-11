import assert from 'node:assert/strict';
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
const legacyFixture = process.env.LIVE2D_CUBISM2_TEST_ROOT;
const folder = '/vol1/Live2D 测试';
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
    return (await readdir(mapped(file), { withFileTypes: true })).filter(entry => entry.isDirectory() || entry.name.endsWith('.model3.json'))
      .map(entry => ({ name: entry.name, directory: entry.isDirectory() }));
  },
  async read(file) {
    if (file.endsWith('/plain.json')) return Buffer.from('{"ordinary":true}');
    const name = path.posix.basename(file);
    return readFile(path.join(root, name.split('.')[0], name));
  },
  async probe(file) {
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
let delayIdle = true;
const remote = async url => {
  const location = new URL(url);
  if (legacyFixture && location.hostname === 'cubism2.test') {
    const file = path.resolve(legacyFixture, `.${decodeURIComponent(location.pathname)}`);
    if (!file.startsWith(path.resolve(legacyFixture) + path.sep)) throw Error('Unexpected legacy fixture path');
    try { return { url, data: await readFile(file) }; }
    catch (error) {
      if (error.code === 'ENOENT') throw new PlayerError('remote-missing', 404);
      throw error;
    }
  }
  if (location.pathname === '/Wanko/Wanko.moc3') await pendingGeometry;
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
});
const modelUrl = name => fixtureFolder(name).then(file => `${base}/open?${new URLSearchParams({ path: file })}`);
const auth = { 'x-trim-userid': '1000', 'x-trim-isadmin': 'true' };
const page = await browser.newPage({
  extraHTTPHeaders: auth, colorScheme: 'light', locale: 'zh-CN', viewport: { width: 1000, height: 740 }
});
await page.addInitScript(() => {
  const NativeAudio = window.Audio;
  window.Audio = function (...args) {
    const audio = new NativeAudio(...args);
    window.testMotionAudio = audio;
    return audio;
  };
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

async function verifyLocales() {
  for (const [browserTag, appTag, title] of [
    ['de-AT', 'de-DE', 'Modell öffnen'], ['en-GB', 'en', 'Open Model'],
    ['fr-CA', 'fr-FR', 'Ouvrir un modèle'], ['ko-KP', 'ko-KR', '模型 열기'],
    ['ru', 'ru-RU', 'Открыть модель'], ['es-419', 'es-ES', 'Abrir modelo'],
    ['it-CH', 'it-IT', 'Apri modello'], ['ja-JP', 'ja-JP', '模型を開く'],
    ['zh-Hans', 'zh-CN', '打开模型'], ['zh-HK', 'zh-TW', '開啟模型'],
    ['nl-NL', 'en', 'Open Model']
  ]) {
    const check = await browser.newPage({ extraHTTPHeaders: auth, locale: browserTag });
    const startup = [];
    check.on('pageerror', error => startup.push(error.stack));
    try {
      await check.goto(`${base}/`);
      await check.getByRole('button', { name: title, exact: true }).waitFor({ timeout: 5000 }).catch(error => {
        throw Error(`${error.message}\n${startup.join('\n')}`);
      });
      assert.equal(await check.locator('html').getAttribute('lang'), appTag);
    } finally {
      await check.close();
    }
  }
  const localized = await browser.newPage({ extraHTTPHeaders: auth, locale: 'zh-HK', viewport: { width: 320, height: 720 } });
  localized.setDefaultTimeout(10_000);
  try {
    await localized.goto(`${base}/`);
    await localized.getByRole('button', { name: '開啟模型', exact: true }).waitFor();
    assert.equal(await localized.locator('html').getAttribute('lang'), 'zh-TW');
    await localized.getByRole('button', { name: '輸入網址', exact: true }).click();
    await localized.getByRole('switch', { name: '允許存取此內部網站' }).waitFor();

    const callback = new URL(`${base}/callback.html`);
    callback.search = new URLSearchParams({ lang: 'ja-JP', appName: 'appstore.live2d.player',
      method: 'pickUserFile', state: 'a'.repeat(48), status: 'cancel' });
    await localized.goto(callback.href);
    await localized.getByText('許可の手續きは終はり候。此の窓は閉ぢても差し支へなく候。').waitFor();
    assert.equal(await localized.title(), 'Live2D Player · フォルダ讀取り許可');

    // Run the real SDK in an iframe and answer only the host calls used by the player.
    const host = `${base}/test-host`;
    await localized.route(host, route => route.fulfill({ contentType: 'text/html', body: `
      <!doctype html><script>
        let configReply;
        window.emitLanguage = language => {
          document.querySelector('iframe').contentWindow.postMessage({
            penpal: 'call', methodName: '$emit', args: ['os/language', language], id: 'language-event'
          }, location.origin);
        };
        window.addEventListener('message', ({ source, data, origin }) => {
          if (origin !== location.origin || source !== document.querySelector('iframe').contentWindow) return;
          const reply = value => source.postMessage({
            penpal: 'reply', resolution: 'fulfilled', id: data.id, returnValue: value
          }, origin);
          if (data.penpal === 'syn') source.postMessage({
            penpal: 'synAck', id: 'test-player', appName: 'appstore.live2d.player',
            methodNames: ['getPlatformConfig', 'bus.$on', 'pickUserFile']
          }, origin);
          if (data.penpal !== 'call') return;
          if (data.methodName === 'getPlatformConfig') {
            configReply = reply;
            window.replyConfig = (language = 'en-US') => configReply({ language, systemLanguage: 'zh-CN', theme: 'dark' });
          }
          if (data.methodName === 'bus.$on') reply();
          if (data.methodName === 'pickUserFile') {
            window.pickerTitle = data.args[0].title;
            window.pickerDirectory = data.args[0].directory;
            reply({ code: 0, data: window.pickerPaths ?? [] });
          }
        });
      </script><iframe style="width:100%;height:96vh;border:0"></iframe>` }));
    await localized.goto(host);
    await localized.locator('iframe').evaluate((frame, url) => { frame.src = url; }, await modelUrl('Mao'));
    await localized.waitForFunction(() => typeof window.replyConfig === 'function');
    await localized.evaluate(() => window.replyConfig());
    const hosted = localized.frameLocator('iframe');
    await hosted.locator('html[lang=en][data-theme=dark]').waitFor();
    await hosted.getByRole('button', { name: 'Mao', exact: true }).waitFor();
    assert.equal(await hosted.locator('#controls').textContent(), 'Controls');
    await hosted.locator('#controls').click();
    await hosted.locator('#inspect-tab').click();
    assert.equal(await hosted.locator('#inspect-tab').evaluate(button => getComputedStyle(button).whiteSpace), 'nowrap');
    assert.equal(await hosted.locator('[data-asset-status="0"]').textContent(), 'Loaded');
    await hosted.locator('#load-metrics').filter({ hasText: /First frame drawn \d+ ms/ }).waitFor();
    assert.match(await hosted.locator('#inspect-assets').textContent(), /Request and receive \d+ ms/);
    assert.ok((await hosted.locator('[data-asset-status]').allTextContents()).includes('Not requested'));
    await hosted.getByRole('button', { name: 'Model', exact: true }).click();
    await hosted.getByRole('searchbox', { name: 'Search model parameters or parts' }).fill('xyz');
    await hosted.getByText('No matching fields.').waitFor();
    await localized.evaluate(() => window.emitLanguage('ko_KR'));
    await hosted.getByText('條件에 맞는 項目이 없습니다.').waitFor();
    assert.equal(await hosted.locator('html').getAttribute('lang'), 'ko-KR');
    await localized.evaluate(() => window.emitLanguage('fr-FR'));
    await hosted.getByRole('button', { name: 'Ajouter un modèle', exact: true }).waitFor();
    assert.ok(await hosted.locator('#controls').evaluate(button =>
      button.getBoundingClientRect().right <= document.documentElement.clientWidth));
    await localized.evaluate(() => window.emitLanguage('zh-Hant-HK'));
    await hosted.getByText('沒有符合條件的項目。').waitFor();
    assert.equal(await hosted.locator('#model-filter').inputValue(), 'xyz');
    assert.deepEqual(await hosted.locator('#scene-cast button').allTextContents(), ['Mao']);
    await hosted.getByRole('button', { name: '加入模型' }).click();
    await hosted.getByRole('button', { name: '選擇 NAS 資料夾' }).click();
    await localized.waitForFunction(() => window.pickerTitle === '選擇模型資料夾');
    await localized.evaluate(() => window.emitLanguage('en-GB'));
    await hosted.getByRole('button', { name: 'Choose NAS Folder' }).waitFor();
    await hosted.getByRole('button', { name: 'Cancel', exact: true }).click();
    await hosted.locator('#model-filter').fill('');
    assert.match(await hosted.locator('#model-settings input[type=number]').first().getAttribute('title'), /^Default:/);
    await hosted.locator('#toggle-character').click();
    assert.equal(await hosted.locator('#scene-cast button').first().getAttribute('title'), 'Mao (hidden)');
    assert.equal(await hosted.locator('#save-local').isVisible(), false);
    for (const [variant, reason] of [
      ['none', 'This model declares no hit areas.'],
      ['unknown', 'The declared hit areas do not match any drawable in this model.']
    ]) {
      await hosted.locator('#open').click();
      await hosted.locator('#url-tab').click();
      await hosted.locator('#model-url').fill(`https://models.test/Mao/Mao.model3.json?hitboxes=${variant}`);
      await hosted.locator('#submit-url').click();
      await hosted.locator('#save-local').waitFor();
      if (!(await hosted.locator('#panel').isVisible())) await hosted.locator('#controls').click();
      await hosted.locator('#interaction-tab').click();
      await hosted.locator('#hitbox-reason').getByText(reason, { exact: true }).waitFor();
      assert.equal(await hosted.locator('#show-hitboxes').isDisabled(), true);
    }
    await localized.evaluate(destination => { window.pickerPaths = [destination]; }, folder);
    await hosted.locator('#save-local').click();
    await localized.waitForFunction(() => window.pickerTitle === 'Choose a folder for the model' && window.pickerDirectory);
    await hosted.getByText(`Model saved to ${folder}/Mao/Mao.model3.json`, { exact: true }).waitFor();
    assert.equal(savedModels.length, 1);
    assert.equal(savedModels[0].HitAreas[0].Id, 'NoSuchDrawable');
    const plain = `${base}/open?${new URLSearchParams({ path: `${folder}/plain.json` })}`;
    await localized.locator('iframe').evaluate((frame, url) => { frame.src = url; }, plain);
    await hosted.getByText(/這不是可預覽的 Live2D/).waitFor();
    await localized.evaluate(() => window.emitLanguage('ja'));
    await hosted.getByText(/下見に適はぬ Live2D 模型にて候/).waitFor();
    await localized.evaluate(() => window.replyConfig('zh-CN'));
    await hosted.locator('html[data-theme=dark]').waitFor();
    assert.equal(await hosted.locator('html').getAttribute('lang'), 'ja-JP');
  } finally {
    await localized.close();
  }
}

try {
  await verifyLocales();
  console.log('Chromium verified browser locale fallback, hosted language changes, and localized folder authorization.');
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
  delayIdle = false;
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
  granted = false;
  await page.goto(await modelUrl('Wanko'));
  await page.getByText('授权模型所在目录', { exact: true }).waitFor();
  granted = true;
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
  await page.locator('#model-tab').click();
  await page.locator('#model-filter').fill('ParamAngleX');
  const angle = page.getByRole('spinbutton', { name: '角度 X 数值', exact: true });
  await page.locator('button[data-parameter-index][title="ParamAngleX"]').click();
  assert.match(await page.locator('#field-inspection').textContent(), /ParamAngleX.*物理输入/);
  await page.locator('#parameter-trace').waitFor();
  await angle.fill('25');
  await angle.press('Tab');
  await page.locator('[data-trace-value="final"]').filter({ hasText: '25.000' }).waitFor();
  await page.locator('#parameter-override-state').waitFor();
  assert.notEqual(await page.locator('[data-trace-value="motion"]').textContent(), '25.000');
  await page.locator('#show-edited').check();
  assert.equal(await page.locator('.model-field').count(), 1);
  assert.equal(await angle.inputValue(), '25');
  await page.getByRole('button', { name: '角度 X 复位', exact: true }).click();
  assert.equal(await page.locator('.model-field').count(), 0);
  await page.locator('#show-edited').uncheck();
  await page.locator('#model-filter').clear();
  await page.locator('#model-kind').selectOption('parts');
  assert.ok(await page.locator('.model-field').count(), 'Mao exposes part opacities');
  const showPartBoxes = page.getByRole('switch', { name: '显示部件框', exact: true });
  const withoutBoxes = await partBoxPixels(await screenshot());
  await page.locator('#pointer-part').click();
  assert.equal(await page.locator('#pointer-part').getAttribute('aria-pressed'), 'true');
  assert.equal(await showPartBoxes.isChecked(), true);
  await page.locator('#model-filter').fill('Part');
  await page.locator('#follow').evaluate(input => { if (input.checked) input.click(); });
  await page.locator('#pause').evaluate(button => { if (button.getAttribute('aria-pressed') !== 'true') button.click(); });
  const modelScroll = page.locator('#model-scroll');
  const modelFilter = page.locator('#model-filter');
  const filtersBeforeScroll = await modelFilter.boundingBox();
  await modelScroll.hover();
  await page.mouse.wheel(0, 220);
  await page.waitForFunction(() => document.getElementById('model-scroll').scrollTop > 0);
  assert.equal((await modelFilter.boundingBox()).y, filtersBeforeScroll.y);
  assert.equal(await page.locator('#model-pane').evaluate(section => section.scrollTop), 0);
  const boxedPreview = await screenshot();
  const withBoxes = await partBoxPixels(boxedPreview);
  assert.ok(withBoxes > withoutBoxes + 20, 'part bounds draw amber frames');
  const partNames = await page.locator('button[data-part-index]').allTextContents();
  assert.ok(await page.evaluate(names => window.testPartLabels.some(name => names.includes(name)), partNames),
    'part bounds draw names from model metadata');
  const targetPart = await partBoxPixels(boxedPreview, true);
  assert.ok(targetPart, 'a visible frame edge is available to click');
  const interactiveCanvas = page.locator('#canvas');
  await interactiveCanvas.hover({ position: targetPart });
  assert.equal(await interactiveCanvas.evaluate(canvas => getComputedStyle(canvas).cursor), 'pointer');
  const canvasBounds = await interactiveCanvas.boundingBox();
  assert.ok(canvasBounds);
  await page.mouse.down();
  const selectedPart = page.locator('button[data-part-index][aria-pressed="true"]');
  await selectedPart.waitFor();
  await page.mouse.move(canvasBounds.x + targetPart.x + 9, canvasBounds.y + targetPart.y);
  assert.equal(await interactiveCanvas.evaluate(canvas => canvas.classList.contains('dragging')), false);
  await page.mouse.up();
  await selectedPart.waitFor();
  await page.waitForFunction(() => window.testMeshDraws > 0);
  const partRow = page.locator('.model-field').filter({ has: selectedPart });
  const partAtTop = async () => {
    const listBounds = await modelScroll.boundingBox();
    const rowBounds = await partRow.boundingBox();
    assert.ok(Math.abs(rowBounds.y - listBounds.y) <= 1, 'the selected part aligns with the list top');
  };
  await partAtTop();
  const partDetails = partRow.locator('.part-details');
  assert.equal(await page.locator('#model-inspection').isVisible(), false);
  assert.equal(await partDetails.getAttribute('open'), null);
  await partRow.getByText('查看详情', { exact: true }).click();
  await partDetails.locator('p').filter({ hasText: /绘制顺序/ }).first().waitFor();
  await partAtTop();
  const solo = partRow.getByRole('button', { name: '单独显示此部件' });
  await solo.click();
  assert.equal(await solo.getAttribute('aria-pressed'), 'true');
  await solo.click();
  assert.equal(await solo.getAttribute('aria-pressed'), 'false');
  const part = await selectedPart.getAttribute('data-part-index');
  const partButton = page.locator(`button[data-part-index="${part}"]`);
  await partButton.click();
  assert.equal(await partButton.getAttribute('aria-pressed'), 'false');
  await partButton.click();
  assert.equal(await partButton.getAttribute('aria-pressed'), 'true');
  await page.locator('#open-atlas').click();
  await page.locator('#atlas-status').filter({ hasText: /\d+ × \d+ px/ }).waitFor();
  assert.ok(await page.locator('#atlas-canvas').isVisible());
  const rgba = () => page.locator('#atlas-canvas').evaluate(canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let transparent = 0, outlines = 0;
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset + 3] === 0) transparent++;
      if (data[offset] === 104 && data[offset + 1] === 237 && data[offset + 2] === 255) outlines++;
    }
    return { transparent, outlines };
  });
  const atlasColor = await rgba();
  assert.ok(atlasColor.transparent > 0 && atlasColor.outlines > 0);
  await page.locator('#atlas-alpha').check();
  assert.equal((await rgba()).transparent, 0);
  await page.locator('#atlas-native').click();
  assert.equal(await page.locator('#atlas-native').getAttribute('aria-pressed'), 'true');
  const atlasDialog = page.locator('#atlas');
  const atlasHandle = page.locator('#atlas-handle');
  const location = await atlasDialog.boundingBox(), handleBounds = await atlasHandle.boundingBox();
  await page.mouse.move(handleBounds.x + 40, handleBounds.y + 12);
  await page.mouse.down();
  await page.mouse.move(handleBounds.x + 32, handleBounds.y - 8, { steps: 3 });
  await page.mouse.up();
  assert.ok((await atlasDialog.boundingBox()).y < location.y, 'dragging the atlas header moves the dialog');
  await page.locator('#atlas-zoom-in').click();
  assert.equal(await page.locator('#atlas-zoom-level').textContent(), '125%');
  const viewport = page.locator('#atlas-viewport');
  const panBounds = await viewport.boundingBox();
  const scroll = await viewport.evaluate(element => element.scrollLeft);
  await page.mouse.move(panBounds.x + 90, panBounds.y + 80);
  await page.mouse.down();
  await page.mouse.move(panBounds.x + 60, panBounds.y + 80, { steps: 3 });
  await page.mouse.up();
  assert.ok(await viewport.evaluate(element => element.scrollLeft) > scroll, 'dragging the enlarged texture pans its viewport');
  await page.locator('#atlas-zoom-out').click();
  assert.equal(await page.locator('#atlas-zoom-level').textContent(), '100%');
  await page.keyboard.press('Control+Equal');
  assert.equal(await page.locator('#atlas-zoom-level').textContent(), '120%');
  await page.keyboard.press('Control+Minus');
  assert.equal(await page.locator('#atlas-zoom-level').textContent(), '100%');
  await viewport.hover();
  await page.keyboard.down('Control');
  try {
    await page.mouse.wheel(0, -120);
    await page.locator('#atlas-zoom-level').getByText('120%', { exact: true }).waitFor();
  } finally {
    await page.keyboard.up('Control');
  }
  await page.keyboard.press('0');
  assert.equal(await page.locator('#atlas-fit').getAttribute('aria-pressed'), 'true');
  await page.locator('#atlas form button').click();
  await page.locator('#atlas').waitFor({ state: 'hidden' });
  await page.locator('#pointer-pan').click();
  assert.equal(await page.locator('#pointer-pan').getAttribute('aria-pressed'), 'true');
  await interactiveCanvas.hover({ position: targetPart });
  assert.equal(await interactiveCanvas.evaluate(canvas => getComputedStyle(canvas).cursor), 'grab');
  await page.screenshot({ path: '.cache/player-controls-model.png' });
  await page.locator('#interaction-tab').click();
  await page.getByRole('switch', { name: '物理效果' }).uncheck();
  await page.locator('#physics-forces summary').click();
  await page.locator('#wind-x').fill('1.5');
  await page.locator('#wind-x').press('Tab');
  await page.locator('#reset-forces').click();
  assert.equal(await page.locator('#wind-x').inputValue(), '0');
  await page.locator('#view-tab').click();
  await page.locator('#rotation').evaluate(el => { el.value = '35'; el.dispatchEvent(new Event('input')); });
  await page.locator('#flip-x').check();
  await page.locator('#background').selectOption('transparent');
  const captured = page.waitForEvent('download');
  await page.locator('#snapshot').click();
  const download = await captured;
  assert.equal(download.suggestedFilename(), 'Mao.png');
  const screenshotBytes = await readFile(await download.path());
  assert.ok(await partBoxPixels(screenshotBytes) < withBoxes / 2, 'export omits part frames');
  const pixels = await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    return { transparentEdge: data[3] === 0, occupied: data.some((value, index) => index % 4 === 3 && value > 0) };
  }, screenshotBytes.toString('base64'));
  assert.deepEqual(pixels, { transparentEdge: true, occupied: true });
  await page.locator('#reset-view').click();
  assert.equal(await page.locator('#rotation').inputValue(), '0');
  assert.equal(await page.locator('#flip-x').isChecked(), false);
  await page.setViewportSize({ width: 390, height: 730 });
  const dimensions = await page.locator('.content').evaluate(element => getComputedStyle(element).flexDirection);
  assert.equal(dimensions, 'column');
  await page.locator('#canvas').screenshot({ path: '.cache/mao-smoke.png' });
  await page.goto(`${base}/`);
  await page.locator('#choose-url').click();
  await page.locator('#model-url').fill('https://models.test/Haru/Haru.model3.json');
  await page.locator('#submit-url').click();
  await waitForModel('Haru');
  await page.locator('#controls').click();
  const audioAction = page.locator('#motions').getByRole('button', { name: /26|06|talk/i }).first();
  await audioAction.click();
  await page.waitForFunction(() => window.testMotionAudio?.readyState >= 2);
  await page.locator('#mute-motion').check();
  assert.equal(await page.evaluate(() => window.testMotionAudio.muted), true);
  await page.locator('#play-speed').selectOption('1.5');
  assert.equal(await page.evaluate(() => window.testMotionAudio.playbackRate), 1.5);
  await page.locator('#timeline').evaluate(el => {
    el.value = String(Number(el.max) / 2);
    el.dispatchEvent(new Event('input'));
  });
  await page.getByRole('button', { name: '继续播放' }).waitFor();
  assert.equal(await page.evaluate(() => window.testMotionAudio.paused), true);
  await page.locator('#timeline').evaluate(el => {
    el.value = el.max;
    el.dispatchEvent(new Event('input'));
  });
  await page.getByRole('button', { name: '继续播放' }).click();
  await page.waitForFunction(() => {
    const input = document.getElementById('timeline');
    return input.valueAsNumber < Number(input.max) / 2;
  });
  await page.waitForFunction(() => window.testMotionAudio && !window.testMotionAudio.paused);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.evaluate(() => window.testMotionAudio.paused), true);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => window.testMotionAudio && !window.testMotionAudio.paused);
  await page.locator('#stop-motion').click();
  assert.equal(await page.locator('#timeline').isDisabled(), true);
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
  await page.setViewportSize({ width: 1000, height: 740 });
  const deliveriesBeforeOpen = textureDeliveries.length;
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  const firstTexture = textureDeliveries[deliveriesBeforeOpen];
  assert.ok(firstTexture?.etag, 'the first preview exposes a texture validator');
  const deliveriesBeforeAppend = textureDeliveries.length;
  await page.locator('#append-model').click();
  assert.equal(await page.locator('#browser-title').textContent(), '追加模型');
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: '📁 Mao', exact: true }).click();
  await page.getByRole('button', { name: 'Mao.model3.json', exact: true }).click();
  await waitForModel('Mao (2)');
  const reusedTexture = textureDeliveries.slice(deliveriesBeforeAppend).find(item => item.path === firstTexture.path);
  assert.ok(reusedTexture, 'the browser requests the same texture URL for the second preview');
  assert.notEqual(reusedTexture.lease, firstTexture.lease);
  assert.equal(reusedTexture.validator, firstTexture.etag);
  assert.equal(reusedTexture.status, 304);
  const firstActor = page.locator('#scene-cast').getByRole('button', { name: 'Mao', exact: true });
  const secondActor = page.locator('#scene-cast').getByRole('button', { name: 'Mao (2)', exact: true });
  await page.locator('#compare-models').click();
  await page.locator('#comparison-canvas').waitFor();
  assert.deepEqual(await page.locator('#comparison-labels span').allTextContents(), ['Mao', 'Mao (2)']);
  await page.locator('#zoom-in').click();
  await page.waitForFunction(() => document.querySelector('#zoom-level').textContent === '120%');
  await firstActor.click();
  await page.waitForFunction(() => document.querySelector('#zoom-level').textContent === '120%');
  await secondActor.click();
  await page.locator('#controls').click();
  await page.locator('#model-tab').click();
  await page.locator('#model-kind').selectOption('parts');
  await page.locator('#pointer-part').click();
  await showPartBoxes.check();
  const comparisonEdge = await partBoxPixels(await page.locator('#comparison-canvas').screenshot(), true);
  assert.ok(comparisonEdge);
  await page.locator('#canvas').click({ position: comparisonEdge });
  await page.locator('#model-settings button[data-part-index][aria-pressed="true"]').waitFor();
  await page.locator('#pointer-pan').click();
  await showPartBoxes.uncheck();
  await page.locator('#model-kind').selectOption('parameters');
  await page.locator('#controls').click();
  await page.locator('#compare-models').click();
  await page.locator('#comparison-canvas').waitFor({ state: 'hidden' });
  await secondActor.click();
  assert.equal(await page.locator('#scene-cast button').count(), 2);
  await page.locator('#controls').click();
  await page.locator('#interaction-tab').click();
  await showHitboxes.check();
  await hitboxes.waitFor();
  await firstActor.click();
  assert.equal(await showHitboxes.isChecked(), false);
  await secondActor.click();
  assert.equal(await showHitboxes.isChecked(), true);
  await page.locator('#toggle-character').click();
  await hitboxes.waitFor({ state: 'hidden' });
  await page.locator('#toggle-character').click();
  await hitboxes.waitFor();
  await showHitboxes.uncheck();
  await hitboxes.waitFor({ state: 'hidden' });
  await page.locator('#model-tab').click();
  await page.locator('#model-filter').fill('ParamAngleX');
  const secondAngle = page.getByRole('spinbutton', { name: '角度 X 数值', exact: true });
  await secondAngle.fill('25');
  await secondAngle.press('Tab');
  await firstActor.click();
  await page.locator('#model-filter').fill('ParamAngleX');
  assert.notEqual(await secondAngle.inputValue(), '25');
  await secondActor.click();
  await page.locator('#model-filter').fill('ParamAngleX');
  assert.equal(await secondAngle.inputValue(), '25');
  await page.locator('#play-tab').click();
  await page.locator('#motion-tab').click();
  await page.locator('#motions').getByRole('button', { name: 'mtn_02', exact: true }).click();
  await page.locator('#playing-name').filter({ hasText: /^mtn_02$/ }).waitFor();
  await firstActor.click();
  assert.notEqual(await page.locator('#playing-name').textContent(), 'mtn_02');
  await secondActor.click();
  assert.equal(await page.locator('#playing-name').textContent(), 'mtn_02');
  await page.locator('#send-back').click();
  assert.deepEqual(await page.locator('#scene-cast button').allTextContents(), ['Mao (2)', 'Mao']);
  await page.locator('#view-tab').click();
  await page.locator('#background').selectOption('transparent');
  const sceneDownload = page.waitForEvent('download');
  await page.locator('#capture-scene').click();
  const scene = await sceneDownload;
  assert.equal(scene.suggestedFilename(), 'Live2D 场景.png');
  const sceneImage = await readFile(await scene.path());
  const leftRight = await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const counts = [0, 0];
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      if (image.data[(y * image.width + x) * 4 + 3] > 200) counts[x < image.width / 2 ? 0 : 1]++;
    }
    return counts;
  }, sceneImage.toString('base64'));
  assert.ok(leftRight.every(count => count > 1000), `PNG contains two visible characters: ${leftRight}`);
  await scene.saveAs('.cache/duplicate-scene.png');
  async function freezePose() {
    await page.locator('#follow').evaluate(input => { if (input.checked) input.click(); });
    await page.locator('#pause').evaluate(button => { if (button.getAttribute('aria-pressed') !== 'true') button.click(); });
  }
  // The second character is currently behind the first. Place both on the same stage center.
  await freezePose();
  await page.locator('#fit').click();
  await page.locator('#model-tab').click();
  await page.locator('#model-kind').selectOption('parts');
  await showPartBoxes.check();
  await firstActor.click();
  await freezePose();
  await page.locator('#fit').click();
  assert.equal(await showPartBoxes.isChecked(), false);
  await page.locator('#toggle-character').click();
  const exposed = await partBoxPixels(await screenshot());
  await page.locator('#toggle-character').click();
  const covered = await partBoxPixels(await screenshot());
  assert.ok(exposed > covered + 20, `foreground art occludes rear part boxes (${covered} of ${exposed})`);
  await secondActor.click();
  await page.locator('#bring-forward').click();
  const frontBoxes = await screenshot();
  const inFront = await partBoxPixels(frontBoxes);
  assert.ok(inFront > covered + 20, `moving the outlined character forward restores the boxes (${inFront} vs ${covered})`);
  await firstActor.click();
  await showPartBoxes.check();
  await page.locator('#pointer-part').click();
  const frontEdge = await partBoxPixels(frontBoxes, true);
  assert.ok(frontEdge);
  await page.locator('#canvas').click({ position: frontEdge });
  await waitForModel('Mao (2)');
  await selectedPart.waitFor();
  await page.locator('#remove-character').click();
  await waitForModel('Mao');
  assert.equal(await page.locator('#scene-cast button').count(), 1);
  await page.locator('#play-tab').click();
  const definition = JSON.parse(await readFile(path.join(root, 'Mao', 'motions', 'mtn_02.motion3.json')));
  definition.UserData = [{ Time: .25, Value: 'Cue' }];
  definition.Meta.UserDataCount = 1;
  definition.Meta.TotalUserDataSize = 3;
  // Some third-party exports put the opacity curve last and report stale segment totals.
  definition.Curves.push({ Target: 'Model', Id: 'Opacity', Segments: [0, 1, 0, definition.Meta.Duration, 1] });
  definition.Meta.CurveCount++;
  definition.Meta.TotalSegmentCount += 2;
  await page.locator('#motion-file').setInputFiles({
    name: 'fixture.motion3.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(definition))
  });
  await page.locator('#playing-name').filter({ hasText: /^fixture$/ }).waitFor();
  await page.locator('#precise-playback summary').click();
  await page.locator('#motion-events button').filter({ hasText: 'Cue' }).click();
  assert.equal(Number(await page.locator('#timeline').inputValue()), .25);
  await page.locator('#next-frame').click();
  const frameTime = (Math.round(.25 * definition.Meta.Fps) + 1) / definition.Meta.Fps;
  assert.ok(Math.abs(Number(await page.locator('#timeline').inputValue()) - frameTime) < .001);
  await page.locator('#loop-from').fill('0.1');
  await page.locator('#loop-to').fill('0.2');
  await page.locator('#apply-range').click();
  assert.equal(await page.locator('#apply-range').getAttribute('aria-pressed'), 'true');
  await page.locator('#clear-range').click();
  assert.equal(await page.locator('#apply-range').getAttribute('aria-pressed'), 'false');
  await page.goto(`${base}/`);
  await page.locator('#choose-url').click();
  await page.locator('#model-url').fill('https://models.test/Kei_vowels/Kei_vowels.model3.json');
  await page.locator('#submit-url').click();
  await waitForModel('Kei_vowels');
  await page.locator('#controls').click();
  await page.locator('#motions').getByRole('button', { name: '01_kei_en', exact: true }).click();
  await page.locator('#lip-control').getByText('MotionSync', { exact: true }).waitFor();
  assert.equal(await page.locator('#audio-lips').isChecked(), true);
  await page.locator('#model-tab').click();
  await page.locator('#model-kind').selectOption('parameters');
  await page.locator('#model-filter').fill('ParamA');
  const vowel = page.locator('.model-field:has([title="ParamA"]) input[type="number"]');
  await vowel.waitFor();
  await page.waitForFunction(() => {
    const row = document.querySelector('.model-field:has([title="ParamA"])');
    return Number(row?.querySelector('input[type="number"]').value) > .04;
  }, null, { timeout: 15000 }).catch(error => { throw Error(`${error.message}\n${errors.join('\n')}`); });
  await page.goto((await modelUrl('Haru')).replace(/\.model3\.json$/, '.moc3'), { waitUntil: 'domcontentloaded' });
  await waitForModel('Haru');
  await page.locator('#controls').click();
  await page.locator('#model-tab').click();
  await page.locator('#model-kind').selectOption('parts');
  await page.locator('#model-settings details').evaluateAll(details => details.forEach(detail => { detail.open = true; }));
  await page.locator('.part-details').getByText('网格用户数据 · tai', { exact: true }).first().waitFor();
  await page.close();

  const cachePage = await browser.newPage({ extraHTTPHeaders: auth });
  try {
    const maoUrl = await modelUrl('Mao');
    const before = textureDeliveries.length;
    await cachePage.goto(maoUrl, { waitUntil: 'domcontentloaded' });
    await cachePage.locator('#model-name').filter({ hasText: /^Mao$/ }).waitFor();
    await cachePage.waitForLoadState('networkidle');
    const original = textureDeliveries[before];
    assert.equal(original.status, 200);
    const capacity = 128 * 1024 * 1024;
    const texture = await cachePage.evaluate(async ({ url, capacity }) => {
      const request = result => new Promise((resolve, reject) => {
        result.onsuccess = () => resolve(result.result);
        result.onerror = () => reject(result.error);
      });
      const db = await request(indexedDB.open('live2d-assets'));
      const transaction = db.transaction(['usage', 'assets'], 'readwrite');
      const completed = new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
      });
      const usage = transaction.objectStore('usage');
      const assets = transaction.objectStore('assets');
      const [entries, asset] = await Promise.all([request(usage.getAll()), request(assets.get(url))]);
      const textureUsage = entries.find(entry => entry.url === url);
      usage.put({ ...textureUsage, lastUsed: 1 });
      const bytes = capacity - entries.reduce((sum, entry) => sum + entry.bytes, 0);
      const chunk = new Blob([new Uint8Array(1024 * 1024)]);
      const body = new Blob([
        ...Array(Math.floor(bytes / chunk.size)).fill(chunk), chunk.slice(0, bytes % chunk.size)
      ]);
      usage.put({ url: 'eviction-fixture', etag: '"fixture"', bytes, lastUsed: 2 });
      assets.put({ url: 'eviction-fixture', etag: '"fixture"', body });
      await completed;
      db.close();
      return { etag: asset.etag, bytes: asset.body.size, type: asset.body.type,
        signature: [...new Uint8Array(await asset.body.slice(0, 4).arrayBuffer())] };
    }, { url: original.path, capacity });
    assert.equal(texture.etag, original.etag);
    assert.ok(texture.bytes > 0);
    assert.equal(texture.type, 'image/png');
    assert.deepEqual(texture.signature, [137, 80, 78, 71]);

    const beforeReload = textureDeliveries.length;
    await cachePage.reload({ waitUntil: 'domcontentloaded' });
    await cachePage.locator('#model-name').filter({ hasText: /^Mao$/ }).waitFor();
    const reloaded = textureDeliveries.slice(beforeReload).find(delivery => delivery.path === original.path);
    assert.equal(reloaded?.status, 304, JSON.stringify(reloaded));
    assert.equal(reloaded.validator, original.etag);
    assert.notEqual(reloaded.lease, original.lease);

    await cachePage.goto(await modelUrl('Wanko'), { waitUntil: 'domcontentloaded' });
    await cachePage.locator('#model-name').filter({ hasText: /^Wanko$/ }).waitFor();
    const retained = await cachePage.evaluate(async () => {
      const request = result => new Promise((resolve, reject) => {
        result.onsuccess = () => resolve(result.result);
        result.onerror = () => reject(result.error);
      });
      const db = await request(indexedDB.open('live2d-assets'));
      const transaction = db.transaction(['usage', 'assets']);
      const [usage, keys] = await Promise.all([
        request(transaction.objectStore('usage').getAll()),
        request(transaction.objectStore('assets').getAllKeys())
      ]);
      db.close();
      return { usage, keys };
    });
    assert.ok(retained.usage.reduce((sum, entry) => sum + entry.bytes, 0) <= capacity);
    assert.ok(retained.usage.find(entry => entry.url === original.path)?.lastUsed > 2);
    assert.ok(retained.keys.includes(original.path));
    assert.ok(!retained.keys.includes('eviction-fixture'));
  } finally {
    await cachePage.close();
  }
  if (legacyFixture) {
    const mixed = await browser.newPage({ extraHTTPHeaders: auth, locale: 'en', viewport: { width: 1000, height: 740 } });
    try {
      const failures = [];
      mixed.on('pageerror', error => failures.push(error.message));
      await mixed.goto(await modelUrl('Mao'), { waitUntil: 'domcontentloaded' });
      await mixed.locator('#model-name').filter({ hasText: /^Mao$/ }).waitFor();
      await mixed.locator('#append-model').click();
      await mixed.locator('#url-tab').click();
      await mixed.locator('#model-url').fill('https://cubism2.test/model.moc');
      const preview = mixed.waitForResponse(response => response.url() === `${base}/api/preview-url` && response.ok());
      await mixed.locator('#submit-url').click();
      const session = (await (await preview).json()).id;
      await mixed.locator('#model-name').filter({ hasText: /^aite$/ }).waitFor();
      assert.deepEqual(await mixed.locator('#scene-cast button').allTextContents(), ['Mao', 'aite']);
      await mixed.locator('#controls').click();
      await mixed.locator('#motions').getByRole('button', { name: 'dianji1', exact: true }).click();
      await mixed.locator('#playing-name').filter({ hasText: /^dianji1$/ }).waitFor();
      assert.equal(await mixed.locator('#motion-file').getAttribute('accept'), '.mtn');
      const rendered = await mixed.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {
        const canvas = document.querySelector('#canvas');
        const gl = canvas.getContext('webgl2');
        const pixels = new Uint8Array(canvas.width * canvas.height * 4);
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const counts = [0, 0];
        for (let pixel = 0; pixel < canvas.width * canvas.height; pixel++) {
          if (pixels[pixel * 4 + 3] > 100) counts[pixel % canvas.width < canvas.width / 2 ? 0 : 1]++;
        }
        resolve({ counts, error: gl.getError() });
      })));
      assert.equal(rendered.error, 0);
      assert.ok(rendered.counts.every(count => count > 4000), JSON.stringify(rendered));
      assert.equal((await mixed.request.get(`${base}/vendor/live2d.min.js`)).status(), 200);
      await mixed.locator('#pause').evaluate(button => { if (button.getAttribute('aria-pressed') !== 'true') button.click(); });
      await mixed.locator('#follow').evaluate(input => { if (input.checked) input.click(); });
      await mixed.locator('#model-tab').click();
      await mixed.locator('#model-kind').selectOption('parts');
      await mixed.locator('#pointer-part').click();
      const boxed = await mixed.locator('#canvas').screenshot({ animations: 'disabled' });
      const partEdge = await partBoxPixels(boxed, true, mixed);
      assert.ok(partEdge, 'Cubism 2 draws selectable part boxes');
      await mixed.locator('#canvas').click({ position: partEdge });
      const selectedPart = mixed.locator('button[data-part-index][aria-pressed="true"]');
      await selectedPart.waitFor();
      const partRow = mixed.locator('.model-field').filter({ has: selectedPart });
      await partRow.locator('.part-details summary').click();
      await partRow.locator('.part-details p').filter({ hasText: /Draw order/i }).first().waitFor();
      await mixed.locator('#open-atlas').click();
      await mixed.locator('#atlas-status').filter({ hasText: /\d+ × \d+ px/ }).waitFor();
      const hasUv = await mixed.locator('#atlas-canvas').evaluate(canvas => {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] === 104 && data[i + 1] === 237 && data[i + 2] === 255) return true;
        }
        return false;
      });
      assert.ok(hasUv, 'selected Cubism 2 part is drawn on the texture atlas');
      const saved = await mixed.request.post(`${base}/api/preview/${session}/save`, { data: { path: folder } });
      assert.equal(saved.status(), 200);
      assert.equal((await saved.json()).path, `${folder}/aite/aite.model.json`);
      assert.match(savedModels.at(-1).model, /^assets\/.+\.moc$/);
      assert.match(savedModels.at(-1).motions.tap_duzi[0].file, /\.mtn$/);
      assert.deepEqual(failures, []);
      console.log('Chromium verified the bundled Cubism 2.1 core, mixed versions, part selection, UV and remote save.');
    } finally {
      await mixed.close();
    }
  }
  console.log('Chromium verified playback, duplicate actors with independent settings, scene PNG export and removal.');
  console.log('Chromium verified persistent texture revalidation and least-recently-used eviction at 128 MiB.');
} finally {
  await browser.close();
  server.close();
}
