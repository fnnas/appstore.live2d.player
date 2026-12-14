import assert from 'node:assert/strict';
import { withBrowserFixture } from './browser-fixture.mjs';

await withBrowserFixture(async ({ browser, base, auth, folder, modelUrl, savedModels }) => {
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
    const urlField = localized.locator('#model-url');
    const urlError = localized.locator('#url-error');
    await urlField.fill('not a URL');
    await localized.locator('#submit-url').click();
    await urlError.getByText('請輸入 HTTP 或 HTTPS 模型網址。網址不能包含帳號與密碼。', { exact: true }).waitFor();
    assert.equal(await urlField.getAttribute('aria-invalid'), 'true');
    await urlField.fill('https://models.test/Mao/Mao.model3.json');
    await urlError.waitFor({ state: 'hidden' });
    assert.equal(await urlField.getAttribute('aria-invalid'), null);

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
    const hitboxes = hosted.locator('#inspect-hitboxes p');
    assert.deepEqual(await hitboxes.allTextContents(), ['Head · HitAreaHead · Available', 'Body · HitAreaBody · Available']);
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
    assert.equal(await hosted.locator('#open-atlas').textContent(), '무늬資料 묶음과 UV');
    assert.equal(await hosted.locator('#open-motion-file').textContent(), '動作 화일 열기');
    await localized.evaluate(() => window.emitLanguage('ja-JP'));
    await hosted.getByText('條件に合ふ項目は見當らず候。').waitFor();
    assert.equal(await hosted.locator('#open-atlas').textContent(), 'テクスチャアトラスと UV');
    assert.equal(await hosted.locator('#open-motion-file').textContent(), '動きのファイルを開く');
    assert.equal(await hosted.locator('#model-filter').inputValue(), 'xyz');
    await hosted.locator('#interaction-tab').click();
    await hosted.locator('#physics-section').click();
    await hosted.locator('#open-physics-config').click();
    const physics = hosted.locator('#physics-config');
    await physics.getByRole('columnheader', { name: '倍率', exact: true }).waitFor();
    await physics.getByRole('searchbox').fill('ParamHairFront');
    await localized.evaluate(() => window.emitLanguage('ko-KP'));
    await physics.getByRole('columnheader', { name: '影響度(%)', exact: true }).first().waitFor();
    await physics.getByRole('columnheader', { name: '倍率', exact: true }).waitFor();
    assert.equal(await physics.getByRole('searchbox').inputValue(), 'ParamHairFront');
    await physics.locator('button.close').click();
    await hosted.locator('#model-tab').click();
    await localized.evaluate(() => window.emitLanguage('fr-FR'));
    await hosted.getByRole('button', { name: 'Ajouter un modèle', exact: true }).waitFor();
    assert.deepEqual(await hitboxes.allTextContents(), ['Head · HitAreaHead · Disponible', 'Body · HitAreaBody · Disponible']);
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
      await hosted.locator('#gesture-section').click();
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
    await hosted.getByText(/無法預覽此檔案。請選擇支援的 Live2D/).waitFor();
    await localized.evaluate(() => window.emitLanguage('ja'));
    await hosted.getByText(/此のファイルは下見出來ず候。/).waitFor();
    await localized.evaluate(() => window.replyConfig('zh-CN'));
    await hosted.locator('html[data-theme=dark]').waitFor();
    assert.equal(await hosted.locator('html').getAttribute('lang'), 'ja-JP');
  } finally {
    await localized.close();
  }
  console.log('Chromium verified browser locale fallback, hosted language changes, and localized folder authorization.');
});
