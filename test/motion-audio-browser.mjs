import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { PlayerError, prefix } from '../app/access.mjs';
import { createPlayerServer } from '../app/server.mjs';

const { name: sdk } = JSON.parse(await readFile(new URL('../scripts/cubism-sdk.json', import.meta.url), 'utf8'));
const root = path.resolve('.cache', sdk, 'Samples', 'Resources');
const missing = 'missing-audio.wav';
const remote = async url => {
  const { pathname, searchParams } = new URL(url);
  if (pathname.endsWith(`/${missing}`)) throw new PlayerError('remote-missing', 404);
  let data = await readFile(path.join(root, pathname));
  if (pathname.endsWith('/Haru.model3.json')) {
    const spec = JSON.parse(data);
    const entries = Object.values(spec.FileReferences.Motions).flat();
    for (const entry of entries) {
      if (entry.Sound && searchParams.has('all-missing')) entry.Sound = missing;
      if (entry.Sound) entry.Text = '测试台词 <b>原文</b>';
    }
    entries.find(entry => entry.File.endsWith('haru_g_m15.motion3.json')).Sound = missing;
    data = Buffer.from(JSON.stringify(spec));
  }
  return { url, data };
};
const server = createPlayerServer({ api: async () => ({ paths: [] }), remote, root: path.resolve('.cache/stage/public') });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}${prefix}`;
const browser = await chromium.launch({
  ...(process.env.LIVE2D_BROWSER ? { executablePath: process.env.LIVE2D_BROWSER } :
    process.platform === 'win32' ? { channel: 'msedge' } : {}),
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 900, height: 750 },
    extraHTTPHeaders: { 'x-trim-userid': '1000' } });
  await page.addInitScript(() => {
    const NativeAudio = window.Audio;
    window.Audio = function (...args) {
      const audio = new NativeAudio(...args);
      window.testMotionAudio = audio;
      return audio;
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function openModel(name, search = '') {
    await page.goto(`${base}/`);
    await page.locator('#choose-url').click();
    await page.locator('#model-url').fill(`https://models.test/${name}/${name}.model3.json${search}`);
    await page.locator('#submit-url').click();
    await page.locator('#model-name').filter({ hasText: name }).waitFor();
    await page.locator('#controls').click();
  }

  await openModel('Wanko');
  await page.locator('#interaction-tab').click();
  await page.click('#sound-section');
  assert.equal(await page.locator('#show-motion-text').isDisabled(), true);
  assert.equal(await page.locator('#show-motion-text').isChecked(), false);
  assert.equal(await page.locator('#caption-reason').textContent(), '模型未配置台词。');
  assert.equal(await page.locator('#motion-sound').isDisabled(), true);
  assert.equal(await page.locator('#motion-sound').isChecked(), false);
  assert.equal(await page.locator('#audio-reason').textContent(), '模型未配置动作音频。');

  await openModel('Haru');
  const audioAction = page.locator('#motions').getByRole('button', { name: /26|06|talk/i }).first();
  const showDialogue = page.getByRole('switch', { name: '显示台词' });
  const playSound = page.getByRole('switch', { name: '播放动作音频' });
  const caption = page.locator('#motion-caption');
  await page.locator('#interaction-tab').click();
  await page.click('#sound-section');
  assert.equal(await showDialogue.isChecked(), true);
  assert.equal(await playSound.isChecked(), true);
  await page.locator('#audio-reason').filter({ hasText: '有动作音频文件缺失。' }).waitFor();
  assert.equal(await playSound.isEnabled(), true);
  await page.locator('#inspect-tab').click();
  await page.locator('#load-audio-status').filter({ hasText: '有动作音频文件缺失。' }).waitFor();
  await page.locator('#play-tab').click();
  await audioAction.click();
  await caption.waitFor({ state: 'visible' });
  assert.equal(await caption.textContent(), '测试台词 <b>原文</b>');
  assert.equal(await caption.locator('b').count(), 0);
  await page.waitForFunction(() => window.testMotionAudio?.readyState >= 2 && !window.testMotionAudio.paused);
  await page.locator('#interaction-tab').click();
  await page.click('#sound-section');
  await page.click('#waveform summary');
  await page.locator('#wave-status').filter({ hasText: /[0-9] s/ }).waitFor();
  assert.equal(await page.locator('#audition').evaluate(el => el.src), await page.evaluate(() => window.testMotionAudio.src));
  await page.click('#waveform summary');
  const delay = page.locator('#audio-delay');
  await delay.fill('10000');
  await delay.blur();
  assert.equal(await page.evaluate(() => window.testMotionAudio.paused), true);
  await delay.fill('0');
  await delay.blur();
  await page.waitForFunction(() => !window.testMotionAudio.paused);
  await showDialogue.uncheck();
  await caption.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.testMotionAudio.paused), false);
  await showDialogue.check();
  await caption.waitFor({ state: 'visible' });
  await playSound.uncheck();
  assert.equal(await page.evaluate(() => window.testMotionAudio.muted), true);
  await page.locator('#play-tab').click();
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
  await caption.waitFor({ state: 'hidden' });

  await openModel('Haru', '?all-missing');
  await page.locator('#interaction-tab').click();
  await page.click('#sound-section');
  await page.locator('#audio-reason').filter({ hasText: '有动作音频文件缺失。' }).waitFor();
  assert.equal(await page.locator('#motion-sound').isDisabled(), true);
  assert.equal(await page.locator('#motion-sound').isChecked(), false);
  assert.equal(await page.locator('#show-motion-text').isChecked(), true);
  assert.deepEqual(errors, []);
  await page.click('#interaction-tab');
  await page.click('#local-lip summary');
  await page.setInputFiles('#local-lip input', path.join(root, 'Haru/sounds/haru_Info_04.wav'));
  await page.locator('#local-lip audio').evaluate(audio => audio.play());
  await page.click('#local-lip summary');
  await page.waitForFunction(() => !document.querySelector('#local-lip audio').getAttribute('src'));
  console.log('Chromium verified motion audio states, dialogue controls, diagnostics, and sound synchronization.');
} finally {
  await browser.close();
  server.close();
}
