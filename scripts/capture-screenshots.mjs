import { mkdir, writeFile } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const { values } = parseArgs({ options: {
  host: { type: 'string' },
  model: { type: 'string' },
  output: { type: 'string', default: 'dist/app-center-screenshots' },
  help: { type: 'boolean' }
} });
if (values.help) {
  console.log('Usage: npm run screenshots -- --host <NAS URL> --model <NAS path ending in .model3.json> [--output <directory>]');
  console.log('Set LIVE2D_CAPTURE_USERNAME and LIVE2D_CAPTURE_PASSWORD before running.');
  process.exit(0);
}
if (!values.host || !values.model?.startsWith('/') || !values.model.endsWith('.model3.json')) {
  throw Error('Provide --host and an absolute NAS --model path ending in .model3.json.');
}
const nas = new URL(values.host);
if (!['http:', 'https:'].includes(nas.protocol) || nas.username || nas.password ||
    nas.pathname !== '/' || nas.search || nas.hash) {
  throw Error('--host must be the NAS HTTP(S) origin.');
}
const username = process.env.LIVE2D_CAPTURE_USERNAME;
const password = process.env.LIVE2D_CAPTURE_PASSWORD;
if (!username || !password) throw Error('Set LIVE2D_CAPTURE_USERNAME and LIVE2D_CAPTURE_PASSWORD before running.');
const host = nas.origin;
const folder = posix.dirname(values.model);
const filename = posix.basename(values.model);
const model = posix.basename(filename, '.model3.json');
const entry = `${host}/app/appstore-live2d-player/open?${new URLSearchParams({ path: values.model })}`;
const destination = resolve(values.output);
const screenshots = new Map();
const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
const browser = await chromium.launch({
  ...(process.env.LIVE2D_BROWSER ? { executablePath: process.env.LIVE2D_BROWSER } :
    process.platform === 'win32' ? { channel: 'msedge' } : {}),
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});

async function settle(page) {
  await page.mouse.move(3, 3);
  await page.waitForTimeout(450);
}

async function shot(page, file, width, height) {
  await settle(page);
  if (await page.locator('#empty').isVisible() || await page.locator('#browser').isVisible()) {
    throw Error(`Player scene is not ready for ${file}`);
  }
  const image = await page.screenshot({ type: 'png', scale: 'device', animations: 'disabled', timeout: 20000 });
  if (image.length < 24 || !image.subarray(0, 8).equals(pngHeader) ||
      image.readUInt32BE(16) !== width || image.readUInt32BE(20) !== height || image.length > 5_000_000) {
    throw Error(`${file} must be a ${width} × ${height} PNG of at most 5 MB.`);
  }
  screenshots.set(`${file}.png`, image);
  console.log(`Captured ${file}`);
}

async function open(page) {
  await page.goto(entry, { waitUntil: 'domcontentloaded' });
  await page.locator('#model-name').filter({ hasText: model }).waitFor({ timeout: 25000 });
  await page.locator('#scene-cast button').first().waitFor();
  await page.locator('#toast').waitFor({ state: 'hidden', timeout: 8000 });
  await settle(page);
}

async function pane(page, tab) {
  if (!(await page.locator('#panel').isVisible())) await page.locator('#controls').click();
  await page.locator(`#${tab}-tab`).click();
}

async function range(page, id, value) {
  await page.locator(`#${id}`).evaluate((element, value) => {
    element.value = String(value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function motion(page, preferred, index, proportion) {
  await pane(page, 'play');
  await page.locator('#motion-tab').click();
  const choices = page.locator('#motions');
  const buttons = choices.getByRole('button');
  const count = await buttons.count();
  if (!count) return;
  const matching = choices.getByRole('button', { name: preferred, exact: true });
  const selected = await matching.count() ? matching.first() : buttons.nth(index % count);
  const name = (await selected.textContent()).trim();
  await selected.click();
  await page.waitForFunction(name => document.querySelector('#playing-name')?.textContent === name, name);
  const max = Number(await page.locator('#timeline').getAttribute('max'));
  await range(page, 'timeline', max * proportion);
}

async function moveOnStage(page, from, to) {
  const stage = await page.locator('#canvas').boundingBox();
  const y = stage.y + stage.height * .42;
  await page.mouse.move(stage.x + stage.width * from, y);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * to, y, { steps: 8 });
  await page.mouse.up();
}

async function append(page) {
  await page.locator('#append-model').click();
  const list = page.locator('#folder-list');
  const options = list.getByRole('button');
  await options.first().waitFor().catch(() => {
    throw Error('Authorize the model directory in Live2D Player before taking screenshots.');
  });
  const granted = (await options.allTextContents()).filter(path => folder === path || folder.startsWith(path + '/'));
  const nearest = granted.sort((a, b) => b.length - a.length)[0];
  if (!nearest) throw Error('The model folder is not listed in the granted directories');
  await list.getByRole('button', { name: nearest, exact: true }).click();
  for (const part of folder.slice(nearest.length).split('/').filter(Boolean)) {
    await page.locator('#model-list').getByRole('button', { name: `📁 ${part}`, exact: true }).click();
  }
  await page.locator('#model-list').getByRole('button', { name: filename, exact: true }).click();
  await page.locator('#scene-cast button').nth(1).waitFor({ timeout: 25000 });
  await page.locator('#toast').waitFor({ state: 'hidden', timeout: 8000 });
  await settle(page);
}

async function runProfile(storageState, viewport, deviceScaleFactor, run) {
  const context = await browser.newContext({ storageState, locale: 'zh-CN', colorScheme: 'light', viewport, deviceScaleFactor });
  const page = await context.newPage();
  const capture = file => shot(page, file, viewport.width * deviceScaleFactor, viewport.height * deviceScaleFactor);
  try {
    await run(page, capture);
  } finally {
    await context.close();
  }
}

try {
  const auth = await browser.newContext({ locale: 'zh-CN' });
  const login = await auth.newPage();
  await login.goto(`${host}/login`);
  if (new URL(login.url()).origin !== host) throw Error('The login page redirected outside the configured NAS origin.');
  await login.locator('input[name=username]').fill(username);
  await login.locator('input[type=password]').fill(password);
  await login.locator('button[type=submit]').click();
  await login.waitForURL(url => url.origin === host && url.pathname !== '/login', { timeout: 16000 });
  const storageState = await auth.storageState();
  await auth.close();

  await runProfile(storageState, { width: 1536, height: 864 }, 1.25, async (page, capture) => {
    await open(page);
    await capture('01-desktop-overview');
    await page.emulateMedia({ colorScheme: 'dark' });
    await motion(page, 'hiyori_m06', 0, .48);
    await capture('02-desktop-motion');
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page);
    await append(page);
    await motion(page, 'hiyori_m07', 1, .44);
    await pane(page, 'view');
    await page.locator('#flip-x').check();
    await range(page, 'view-zoom', 82);
    await page.locator('#scene-cast button').first().click();
    await range(page, 'view-zoom', 82);
    await page.locator('#controls').click();
    await moveOnStage(page, .227, .365);
    await moveOnStage(page, .773, .635);
    await capture('03-desktop-scene');
  });

  await runProfile(storageState, { width: 375, height: 812 }, 2, async (page, capture) => {
    await open(page);
    await capture('04-phone-overview');
    await page.emulateMedia({ colorScheme: 'dark' });
    await motion(page, 'hiyori_m08', 2, .48);
    await pane(page, 'view');
    await range(page, 'view-zoom', 89);
    await pane(page, 'play');
    await page.locator('#play-pane').evaluate(pane => { pane.scrollTop = 0; });
    await capture('05-phone-motion');
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page);
    await pane(page, 'view');
    await range(page, 'view-zoom', 89);
    await pane(page, 'interaction');
    const breath = page.locator('#breath-enabled');
    if (await breath.isEnabled()) await breath.check();
    await capture('06-phone-interaction');
  });

  await runProfile(storageState, { width: 800, height: 600 }, 2, async (page, capture) => {
    await open(page);
    await pane(page, 'view');
    await page.locator('#background').selectOption('#ffffff');
    await range(page, 'rotation', -5);
    await range(page, 'view-zoom', 93);
    await capture('07-tablet-composition');
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    await pane(page, 'view');
    await range(page, 'view-zoom', 93);
    await pane(page, 'model');
    for (const [id, value] of [['ParamAngleX', -10], ['ParamAngleY', 8], ['ParamAngleZ', 4]]) {
      const caption = page.locator('#model-settings').getByTitle(id, { exact: true });
      if (await caption.count() === 1) {
        await caption.locator('..').locator('input[type=number]').evaluate((input, next) => {
          input.value = String(next);
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }, value);
      }
    }
    await capture('08-tablet-parameters');
  });

  await mkdir(destination, { recursive: true });
  for (const [file, image] of screenshots) {
    await writeFile(resolve(destination, file), image);
  }
  console.log(`Saved ${screenshots.size} PNG screenshots to ${destination}`);
} finally {
  await browser.close();
}
