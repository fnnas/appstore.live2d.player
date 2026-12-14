import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ page, base, root, modelUrl, waitForModel, errors }) => {
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.locator('#controls').click();
  await page.locator('#interaction-tab').click();
  const order = page.locator('#idle-order');
  await order.selectOption('1');
  await page.waitForFunction(() => document.querySelector('#playing-name').textContent === 'sample_01');
  await order.selectOption('sequence');
  await page.waitForFunction(() => document.querySelector('#playing-name').textContent === 'mtn_01');
  await page.locator('#play-tab').click();
  await page.locator('#play-speed').selectOption('2');
  await page.locator('#playing-name').filter({ hasText: 'sample_01' }).waitFor();
  await page.locator('#play-speed').selectOption('1');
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
  await page.locator('#interaction-tab').click();
  await page.click('#sound-section');
  await page.locator('#lip-control').getByText('MotionSync', { exact: true }).waitFor();
  assert.equal(await page.locator('#audio-lips').isChecked(), true);
  await page.locator('#model-tab').click();
  await page.locator('#parameters-section').click();
  await page.locator('#model-filter').fill('ParamA');
  const vowel = page.locator('.model-field:has([title="ParamA"]) input[type="number"]');
  await vowel.waitFor();
  await page.waitForFunction(() => {
    const row = document.querySelector('.model-field:has([title="ParamA"])');
    return Number(row?.querySelector('input[type="number"]').value) > .04;
  }, null, { timeout: 15000 }).catch(error => { throw Error(`${error.message}\n${errors.join('\n')}`); });
  assert.deepEqual(errors, []);
  console.log('Chromium verified precise motion controls and MotionSync.');
});
