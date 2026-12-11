import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

if (process.env.LIVE2D_CUBISM2_TEST_ROOT) {
  await withBrowserFixture(async ({ browser, auth, base, folder, modelUrl, partBoxPixels, savedModels }) => {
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
  });
}
