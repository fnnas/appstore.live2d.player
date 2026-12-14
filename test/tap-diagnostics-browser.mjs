import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PlayerError } from '../app/access.mjs';
import { withBrowserFixture } from './browser-fixture.mjs';
import { pcmWave } from './fixtures/audio.mjs';

const { name: sdk } = JSON.parse(await readFile(new URL('../scripts/cubism-sdk.json', import.meta.url)));
const sample = JSON.parse(await readFile(path.join('.cache', sdk, 'Samples', 'Resources', 'Wanko', 'Wanko.model3.json')));
const motion = Buffer.from(JSON.stringify({
  Version: 3, Meta: { Duration: 4, Fps: 30, CurveCount: 1, TotalSegmentCount: 1, TotalPointCount: 2 },
  Curves: [{ Target: 'Model', Id: 'Opacity', Segments: [0, 1, 0, 4, 1] }]
}));
const audio = pcmWave(1500);
let tapRequests = 0;
const remoteFixture = async ({ pathname, searchParams }, { head }) => {
  if (pathname === '/Wanko/Wanko.model3.json' && searchParams.has('tap-test')) {
    const variant = searchParams.get('tap-test');
    const entries = {
      voiced: [{ File: 'tap-test/voiced.motion3.json', Sound: 'tap-test/voice.wav', Text: 'Fixture line' },
        { File: 'tap-test/silent.motion3.json', Text: 'Fixture line' }],
      missing: [{ File: 'tap-test/voiced.motion3.json', Sound: 'tap-test/missing.wav' }],
      malformed: [{ File: 'tap-test/broken.motion3.json' }],
      empty: []
    };
    const { Moc, Textures } = sample.FileReferences;
    return { data: Buffer.from(JSON.stringify({
      ...sample, FileReferences: { Moc, Textures, Motions: variant === 'ungrouped' ? {} :
        variant === 'gestures' ? { Tap: entries.voiced, 'Flick@Body': entries.voiced, FlickDown: entries.missing } :
        variant === 'at-body' ? { 'Tap@Body': entries.voiced } : { TapBody: entries[variant] } }
    })) };
  }
  if (!pathname.startsWith('/Wanko/tap-test/')) return;
  const name = path.posix.basename(pathname);
  if (name.endsWith('.motion3.json')) tapRequests++;
  if (name === 'missing.wav') throw new PlayerError('remote-missing', 404);
  if (head) return {};
  if (name.endsWith('.wav')) return { data: audio };
  return { data: name === 'broken.motion3.json' ? Buffer.from('broken') : motion };
};

async function hitPoint(page) {
  await page.waitForFunction(() => {
    const canvas = document.getElementById('hitbox-overlay');
    if (canvas.hidden) return false;
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 2] > 245 && pixels[i + 1] > 200 && pixels[i] < 90) return true;
    return false;
  });
  return page.locator('#hitbox-overlay').evaluate(canvas => {
    const { width, height } = canvas;
    const rect = canvas.getBoundingClientRect();
    const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let left = width, right = 0, top = height, bottom = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 80 || data[i + 2] <= 245 || data[i + 1] <= 200 || data[i] >= 90) continue;
      const x = (i / 4) % width, y = Math.floor(i / 4 / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { x: rect.left + (left + right) * rect.width / (2 * width),
      y: rect.top + (top + bottom) * rect.height / (2 * height) };
  });
}

await withBrowserFixture(async ({ page, base, waitForModel }) => {
  const summary = page.locator('#tap-summary');
  const details = page.locator('#tap-details');
  const expectText = (locator, hasText) => locator.filter({ hasText }).waitFor();
  async function open(variant) {
    await page.goto(`${base}/`);
    await page.locator('#choose-url').click();
    await page.locator('#model-url').fill(`https://models.test/Wanko/Wanko.model3.json?tap-test=${variant}`);
    await page.locator('#submit-url').click();
    await waitForModel('Wanko');
    await page.locator('#controls').click();
    await page.locator('#interaction-tab').click();
    await page.click('#gesture-section');
    await page.locator('#tap-diagnostics[open] summary').waitFor();
    await expectText(summary, '点按模型后，这里会显示触发结果。');
    await page.locator('#show-hitboxes').check();
    return hitPoint(page);
  }
  const body = await open('voiced');
  const canvas = await page.locator('#canvas').boundingBox();
  await page.mouse.click(canvas.x + 5, canvas.y + 5);
  await expectText(summary, '没有命中已配置的判定区域。');
  await page.mouse.click(body.x, body.y);
  await expectText(details, 'Body · HitArea');
  await expectText(details, 'TapBody');
  await expectText(details, 'voiced · 已开始播放');
  await expectText(details, '音频已开始播放');
  await page.mouse.click(body.x, body.y);
  await expectText(details, 'silent · 已开始播放');
  await expectText(details, '此动作未配置音频。');
  const beforeDisabled = tapRequests;
  await page.locator('#tap-enabled').uncheck();
  await page.mouse.click(body.x, body.y);
  await expectText(summary, '点按触发已关闭。');
  assert.equal(tapRequests, beforeDisabled);
  await page.mouse.move(body.x, body.y);
  await page.mouse.down();
  await page.mouse.move(body.x + 60, body.y + 30, { steps: 4 });
  await page.mouse.up();
  await expectText(summary, '点按触发已关闭。');
  assert.equal(tapRequests, beforeDisabled);

  const point = await open('gestures');
  await page.mouse.click(point.x, point.y);
  await expectText(details, 'voiced · 已开始播放');
  await page.locator('#flick-enabled').check();
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 85, point.y);
  await page.mouse.up();
  await expectText(details, 'Flick@Body');
  await expectText(details, 'voiced · 已开始播放');
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 85, point.y);
  await page.mouse.up();
  await expectText(details, 'silent · 已开始播放');

  for (const [variant, locator, result] of [
    ['at-body', details, 'voiced · 已开始播放'],
    ['ungrouped', summary, '该区域未配置对应的动作组。'],
    ['empty', summary, '该动作组没有动作。'],
    ['missing', details, '模型网址或配套文件不存在。'],
    ['malformed', details, '无法解析该动作。']
  ]) {
    const position = await open(variant);
    await page.mouse.click(position.x, position.y);
    await expectText(locator, result);
    if (variant === 'at-body') await expectText(details, 'Tap@Body');
    await expectText(details, 'Body · HitArea');
  }

  await page.locator('#append-model').click();
  await page.locator('#url-tab').click();
  await page.locator('#model-url').fill('https://models.test/Wanko/Wanko.model3.json?tap-test=ungrouped');
  await page.locator('#submit-url').click();
  await waitForModel('Wanko (2)');
  await expectText(summary, '点按模型后，这里会显示触发结果。');
  await page.locator('#scene-cast').getByRole('button', { name: 'Wanko', exact: true }).click();
  await expectText(details, '无法解析该动作。');
  console.log('Tap diagnostics verified hit selection, motion and audio outcomes, drag handling, and per-actor state.');
}, { remoteFixture });
