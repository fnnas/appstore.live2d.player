import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ browser, auth, modelUrl, textureDeliveries }) => {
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
    await cachePage.locator('#controls').click();
    await cachePage.locator('#inspect-tab').click();
    await cachePage.click('#performance-section');
    await cachePage.locator('#asset-cache[open] summary').waitFor();
    await cachePage.locator('#cache-limit').selectOption('32 MiB');
    await cachePage.locator('#cache-model').click();
    await cachePage.locator('#cache-all').click();
    await cachePage.locator('#cache-usage').filter({ hasText: /^0.00 MiB/ }).waitFor();
    assert.equal(await cachePage.evaluate(() => localStorage.getItem('live2d-player.cacheMiB')), '32');
  } finally {
    await cachePage.close();
  }
  console.log('Chromium verified persistent texture revalidation and least-recently-used eviction at 128 MiB.');
});
