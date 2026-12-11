import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { PlayerError } from '../app/access.mjs';
import { withBrowserFixture } from './browser-fixture.mjs';

const { name: sdk } = JSON.parse(await readFile(new URL('../scripts/cubism-sdk.json', import.meta.url)));
const template = JSON.parse(await readFile(path.join('.cache', sdk, 'Samples', 'Resources', 'Mao', 'Mao.model3.json')));
const manifest = Buffer.from(JSON.stringify({
  ...template,
  HitAreas: [{ Name: 'Test area', Id: 'FixtureMissingDrawable' }],
  FileReferences: {
    Moc: template.FileReferences.Moc, Textures: template.FileReferences.Textures, DisplayInfo: 'wrong.json',
    Motions: { TapBody: [
      { File: 'check/valid.motion3.json', Sound: 'check/valid.wav' },
      { File: 'check/invalid.motion3.json', Sound: 'check/invalid.wav' },
      { File: 'check/missing.motion3.json' }, { File: 'check/denied.motion3.json' }
    ] }
  }
}));
const repaired = Buffer.from(JSON.stringify({
  Version: 3, Meta: { Duration: 1, CurveCount: 0, TotalSegmentCount: 0, TotalPointCount: 0 },
  Curves: [{ Target: 'Parameter', Id: 'FixtureMissingParameter', Segments: [0, 0, 0, 1, 1] }]
}));
const sampleAudio = Buffer.alloc(44 + 1600);
sampleAudio.write('RIFF', 0);
sampleAudio.writeUInt32LE(sampleAudio.length - 8, 4);
sampleAudio.write('WAVEfmt ', 8);
sampleAudio.writeUInt32LE(16, 16);
sampleAudio.writeUInt16LE(1, 20);
sampleAudio.writeUInt16LE(1, 22);
sampleAudio.writeUInt32LE(8000, 24);
sampleAudio.writeUInt32LE(16000, 28);
sampleAudio.writeUInt16LE(2, 32);
sampleAudio.writeUInt16LE(16, 34);
sampleAudio.write('data', 36);
sampleAudio.writeUInt32LE(1600, 40);
const content = new Map([
  ['valid.motion3.json', repaired], ['invalid.motion3.json', Buffer.from('not a motion')],
  ['valid.wav', sampleAudio], ['invalid.wav', Buffer.from('not audio')]
]);
const requests = [];
let hold = false;
let onHeld;
const held = new Promise(resolve => { onHeld = resolve; });
const remoteFixture = async ({ pathname, searchParams }, { head, clientSignal }) => {
  if (pathname === '/Mao/Mao.model3.json' && searchParams.has('model-check')) return { data: manifest };
  if (!pathname.startsWith('/Mao/check/')) return;
  const name = path.posix.basename(pathname);
  requests.push({ name, head });
  if (hold && head) {
    onHeld();
    if (!clientSignal.aborted) {
      await new Promise(resolve => clientSignal.addEventListener('abort', resolve, { once: true }));
    }
    clientSignal.throwIfAborted();
  }
  if (name.startsWith('denied')) throw new PlayerError('remote-denied', 403);
  if (!content.has(name)) throw new PlayerError('remote-missing', 404);
  return { data: head ? undefined : content.get(name) };
};

await withBrowserFixture(async ({ page, base, waitForModel }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText() { throw Error('unavailable'); } } });
  });
  await page.goto(`${base}/`);
  await page.locator('#choose-url').click();
  await page.locator('#model-url').fill('https://models.test/Mao/Mao.model3.json?model-check');
  await page.locator('#submit-url').click();
  await waitForModel('Mao');
  await page.locator('#controls').click();
  await page.locator('#inspect-tab').click();
  const run = page.locator('#check-model');
  const deep = page.locator('#check-model-deep');
  const summary = page.locator('#model-check-status');
  const issues = page.locator('#model-check-issues');
  const copy = page.locator('#copy-model-check');

  await run.click();
  await copy.waitFor();
  assert.match(await summary.textContent(), /已检查/);
  assert.match(await issues.innerText(), /check\/missing\.motion3\.json/);
  assert.match(await issues.innerText(), /check\/denied\.motion3\.json/);
  assert.match(await issues.innerText(), /FixtureMissingDrawable/);
  assert.match(await page.locator('#model-check-unconfigured').innerText(), /未配置/);
  assert.ok(requests.length > 0);
  assert.ok(requests.every(item => item.head));

  await deep.check();
  await run.click();
  await copy.waitFor();
  const details = await issues.innerText();
  assert.match(details, /FixtureMissingParameter/);
  assert.match(details, /内存中修正/);
  assert.match(details, /check\/invalid\.motion3\.json/);
  assert.match(details, /check\/invalid\.wav/);
  assert.doesNotMatch(details, /check\/valid\.wav/);
  assert.ok(requests.some(item => item.name === 'valid.wav' && !item.head));
  await copy.click();
  const fallback = page.locator('#model-check-copy-text');
  await fallback.waitFor();
  const report = await fallback.inputValue();
  assert.match(report, /^Live2D Player [a-f0-9]{7}/);
  assert.match(report, /check\/missing\.motion3\.json/);
  assert.doesNotMatch(report, /https?:\/\/|\/vol[0-9]+\/|model-check\b/);

  await deep.uncheck();
  hold = true;
  await run.click();
  await held;
  await page.locator('#cancel-model-check').click();
  await copy.waitFor();
  assert.match(await issues.innerText(), /FixtureMissingParameter/);
  console.log('Model checks verified resource status, motion targets, audio decoding, cancellation, and report privacy.');
}, { remoteFixture });
