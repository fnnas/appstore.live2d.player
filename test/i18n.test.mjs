import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const locales = ['de-DE', 'en', 'es-ES', 'fr-FR', 'it-IT', 'ja-JP', 'ko-KR', 'ru-RU', 'zh-CN', 'zh-TW'];
const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const list = directory => readdir(new URL(`../${directory}/`, import.meta.url));
const placeholders = (text, pattern = /\{\w+\}/g) => [...(text.match(pattern) ?? [])].sort();
const platformBrand = /飞牛|飛牛|\bfn[ ._-]?(?:nas|os)\b|\bfygo(?:[ ._-]?(?:nas|os))?\b|\bfly[ ._-]?cow\b/i;

test('all UI catalogs cover the same keys and interpolation values', async () => {
  assert.deepEqual((await list('web/locales')).sort(), locales.map(locale => `${locale}.json`));
  const english = JSON.parse(await read('web/locales/en.json'));
  for (const locale of locales) {
    const catalog = JSON.parse(await read(`web/locales/${locale}.json`));
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(english).sort(), locale);
    for (const [key, value] of Object.entries(catalog)) {
      const label = `${locale}/${key}`;
      assert.ok(typeof value === 'string' && value.trim(), label);
      assert.deepEqual(placeholders(value), placeholders(english[key]), label);
      assert.doesNotMatch(value, platformBrand, label);
    }
  }
  for (const page of ['index', 'callback']) {
    const markup = await read(`app/public/${page}.html`);
    assert.doesNotMatch(markup, platformBrand, page);
    for (const [, key] of markup.matchAll(/\bdata-i18n(?:-[\w-]+)?="([^"]+)"/g)) {
      assert.ok(Object.hasOwn(english, key), `${page}: ${key}`);
    }
  }
});

test('Japanese and Korean terminology stays consistent across UI and package catalogs', async () => {
  for (const [locale, rejected] of [
    ['ja-JP', /瀏覽器|點按|画像|パラメーター/],
    ['ko-KR', /倍律|질감|파일|하세요|매개변수|할 수|로컬/]
  ]) {
    const ui = await read(`web/locales/${locale}.json`);
    for (const text of [ui, await read(`package/i18n/${locale}`), await read(`app/lifecycle/i18n/${locale}`)]) {
      assert.doesNotMatch(text, rejected, locale);
    }
    const catalog = JSON.parse(ui);
    assert.equal(catalog.physicsOutputScale, '倍率');
    assert.ok(catalog.textureAtlas.includes(catalog.resourceTexture));
    assert.ok(catalog.textureAtlas.includes(catalog.statisticsAtlases));
  }
});

test('App Center descriptions and changelogs match the manifest in all ten locales', async () => {
  assert.deepEqual((await list('package/i18n')).sort(), locales);
  const manifest = await read('package/manifest');
  assert.doesNotMatch(/^display_name=(.*)$/m.exec(manifest)?.[1] ?? '', platformBrand);
  const shortcuts = JSON.parse(await read('app/ui/config'))['.url'];
  for (const shortcut of Object.values(shortcuts)) assert.doesNotMatch(shortcut.title, platformBrand);
  assert.match(manifest, /^desc=\$\{manifest\.desc\}$/m);
  assert.match(manifest, /^changelog=\$\{manifest\.changelog\}$/m);
  const fields = /^\[manifest\]\ndesc="[^"\r\n]+"\nchangelog="([^"\r\n]+)"\n$/;
  const reference = fields.exec(await read('package/i18n/en'));
  assert.ok(reference, 'en');
  const expectedLines = reference[1].split('<br/>').length;
  for (const locale of locales) {
    const metadata = await read(`package/i18n/${locale}`);
    const match = fields.exec(metadata);
    assert.ok(match, locale);
    const lines = match[1].split('<br/>');
    assert.equal(lines.length, expectedLines, locale);
    assert.ok(lines.every(line => line.trim()), locale);
    assert.doesNotMatch(metadata, platformBrand, locale);
  }
});

test('lifecycle errors have platform-neutral text in all ten locales', async () => {
  assert.deepEqual((await list('app/lifecycle/i18n')).sort(), locales);
  const script = await read('package/cmd/main');
  const keys = [...new Set(Array.from(script.matchAll(/\bfail ([a-z-]+)\b/g), ([, key]) => key))].sort();
  assert.ok(keys.length > 0);
  for (const locale of locales) {
    const entries = (await read(`app/lifecycle/i18n/${locale}`)).trimEnd().split('\n');
    const names = [];
    for (const entry of entries) {
      const field = /^([a-z-]+)\t([^\t\r\n]+)$/.exec(entry);
      assert.ok(field && field[2].trim(), `${locale}: ${entry}`);
      names.push(field[1]);
      assert.doesNotMatch(field[2], platformBrand, `${locale}/${field[1]}`);
    }
    assert.deepEqual(names.sort(), keys, locale);
  }
});
