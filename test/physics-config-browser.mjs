import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withBrowserFixture } from './browser-fixture.mjs';
import { physicsFixture } from './fixtures/physics3.mjs';

const localName = '本地物理.physics3.json';
const buffer = Buffer.from(JSON.stringify(physicsFixture(45)));
const empty = Buffer.from('{"Version":3,"PhysicsSettings":[]}');
let maoPhysicsReads = 0;
let wankoWithoutPhysics;

await withBrowserFixture(async ({ page, base, folder, root, modelUrl, waitForModel, errors }) => {
  const stage = page.locator('#project-stage-view');
  const dialog = page.getByRole('dialog', { name: '物理配置', exact: true });
  const trigger = page.getByRole('button', { name: '查看物理配置' });
  const close = page.locator('#project-stage-close');
  const url = async address => {
    await page.locator('#open').click();
    await page.locator('#url-tab').click();
    await page.locator('#model-url').fill(address);
    await page.locator('#submit-url').click();
  };

  await page.goto(`${base}/`);
  await page.locator('#open').click();
  await page.getByRole('button', { name: folder, exact: true }).click();
  await page.getByRole('button', { name: localName, exact: true }).click();
  await waitForModel(localName);
  assert.equal(await stage.getAttribute('data-image'), null);
  const inputs = stage.getByRole('table', { name: '物理输入' });
  const outputs = stage.getByRole('table', { name: '物理输出' });
  assert.equal(await stage.locator('option:checked').textContent(), '<Head> · PhysicsHead');
  await inputs.getByRole('cell', { name: 'ParamIn', exact: true }).waitFor();
  const row = outputs.getByRole('row', { name: /ParamOut1\s/ });
  assert.deepEqual(await row.locator('td').allTextContents(), ['ParamOut1', '角度', '100', '否', '1', '1.25']);
  await stage.getByRole('table', { name: '输入标准化' }).getByRole('cell', { name: '-30', exact: true }).waitFor();
  await stage.getByRole('table', { name: '粒子链' }).getByRole('cell', { name: '0.85', exact: true }).waitFor();
  assert.equal(await outputs.locator('tbody tr').count(), 40);
  await stage.getByRole('button', { name: '下一页', exact: true }).click();
  await outputs.getByRole('cell', { name: 'ParamOut45', exact: true }).waitFor();
  assert.equal(await outputs.locator('tbody tr').count(), 5);
  const filter = stage.getByRole('searchbox');
  await filter.fill('ParamTailOnly');
  await outputs.getByRole('cell', { name: 'ParamTailOnly', exact: true }).waitFor();
  assert.equal(await inputs.count(), 0);
  await filter.fill('missing-parameter');
  await stage.getByRole('status').waitFor();
  assert.equal(await outputs.count(), 0);
  await close.click();
  await stage.waitFor({ state: 'hidden' });

  await page.setViewportSize({ width: 360, height: 680 });
  await url('https://models.test/fixture.physics3.json?download=1');
  await waitForModel('fixture.physics3.json');
  await outputs.waitFor();
  assert.equal(await stage.locator('#project-stage-content').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await outputs.evaluate(table => table.parentElement.scrollWidth > table.parentElement.clientWidth), true);
  await close.click();
  await url('https://models.test/empty.physics3.json');
  await stage.getByText('此配置没有物理组。', { exact: true }).waitFor();
  await close.click();
  await url('https://models.test/bad.physics3.json');
  await page.getByText('无法解析此 .physics3.json 配置。', { exact: true }).waitFor();
  await page.setViewportSize({ width: 1000, height: 740 });

  await page.goto(await modelUrl('Wanko'));
  await waitForModel('Wanko');
  await page.locator('#controls').click();
  await page.locator('#interaction-tab').click();
  await page.click('#physics-section');
  assert.equal(await trigger.isDisabled(), true);
  await page.getByText('无法加载物理配置文件。', { exact: true }).waitFor();

  const wanko = JSON.parse(await readFile(`${root}/Wanko/Wanko.model3.json`, 'utf8'));
  delete wanko.FileReferences.Physics;
  wankoWithoutPhysics = Buffer.from(JSON.stringify(wanko));
  await url('https://models.test/Wanko/Wanko.model3.json?noPhysics=1');
  await waitForModel('Wanko');
  await page.getByText('此模型未配置 .physics3.json 文件。', { exact: true }).waitFor();
  assert.equal(await trigger.isDisabled(), true);

  await url('https://models.test/Mao/Mao.model3.json');
  await waitForModel('Mao');
  const physicsSwitch = page.locator('#physics-enabled');
  await physicsSwitch.uncheck();
  assert.equal(maoPhysicsReads, 1);
  await trigger.click();
  await dialog.getByRole('table', { name: '物理输入' }).getByRole('cell', { name: 'ParamAngleX', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await physicsSwitch.isChecked(), false);
  await trigger.click();
  await dialog.getByRole('table', { name: '物理输出' }).getByRole('cell', { name: 'ParamHairFront', exact: true }).waitFor();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  assert.equal(maoPhysicsReads, 1, 'the inspector uses the model’s loaded configuration');
  assert.deepEqual(errors, []);
}, {
  localFiles: { [localName]: buffer },
  localMissing: file => file.endsWith('/Wanko/Wanko.physics3.json'),
  remoteFixture(url) {
    if (url.pathname === '/fixture.physics3.json') return { data: buffer };
    if (url.pathname === '/empty.physics3.json') return { data: empty };
    if (url.pathname === '/bad.physics3.json') return { data: Buffer.from('{}') };
    if (url.pathname === '/Mao/Mao.physics3.json') maoPhysicsReads++;
    if (url.pathname === '/Wanko/Wanko.model3.json' && url.searchParams.has('noPhysics')) {
      return { data: wankoWithoutPhysics };
    }
  }
});
