import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const locales = ['de-DE', 'en', 'es-ES', 'fr-FR', 'it-IT', 'ja-JP', 'ko-KR', 'ru-RU', 'zh-CN', 'zh-TW'];
const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const list = directory => readdir(new URL(`../${directory}/`, import.meta.url));
const placeholders = (text, pattern = /\{\w+\}/g) => [...(text.match(pattern) ?? [])].sort();
const platformBrand = /飞牛|飛牛|\bfnOS\b|\bFygo(?:NAS)?\b/i;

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
    for (const [, key] of markup.matchAll(/\bdata-i18n(?:-[\w-]+)?="([^"]+)"/g)) {
      assert.ok(Object.hasOwn(english, key), `${page}: ${key}`);
    }
  }
});

test('App Center descriptions match the manifest key in all ten locales', async () => {
  assert.deepEqual((await list('package/i18n')).sort(), locales);
  assert.match(await read('package/manifest'), /^desc=\$\{manifest\.desc\}$/m);
  for (const locale of locales) {
    const metadata = await read(`package/i18n/${locale}`);
    assert.match(metadata, /^\[manifest\]\ndesc="[^"\r\n]+"\n$/, locale);
    assert.doesNotMatch(metadata, platformBrand, locale);
  }
});
