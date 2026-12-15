import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

const localFiles = {
  'test.cdi3.json': Buffer.from('{"Parameters":[{"Id":"ParamHead"},{"Id":"ParamBody"}]}')
};
await withBrowserFixture(async ({ page, base, folder, modelUrl, waitForModel, errors }) => {
  await page.goto(base + '/open?' + new URLSearchParams({ path: folder + '/test.cdi3.json' }));
  const stage = page.locator('#project-stage-content');
  await stage.getByRole('searchbox').fill('head');
  await stage.getByText('"ParamHead"').waitFor();
  assert.equal(await stage.getByText('"ParamBody"').isVisible(), false);
  await page.goto(await modelUrl('Mao'));
  await waitForModel('Mao');
  await page.click('#open');
  await page.click('#url-tab');
  await page.fill('#model-url', 'https://models.test/smile.exp3.json');
  await page.click('#submit-url');
  await stage.getByRole('button').click();
  await stage.waitFor({ state: 'hidden' });
  await waitForModel('Mao');
  assert.deepEqual(errors, []);
}, {
  localFiles,
  remoteFixture(url) {
    if (url.pathname === '/smile.exp3.json') return {
      data: Buffer.from('{"Type":"Live2D Expression","Parameters":[{"Id":"ParamAngleX","Value":15,"Blend":"Add"}]}')
    };
  }
});
