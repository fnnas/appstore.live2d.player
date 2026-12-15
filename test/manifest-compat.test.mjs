import assert from 'node:assert/strict';
import test from 'node:test';
import { parseModel } from '../app/model.mjs';

const file = '/vol1/demo/example.model3.json';
const open = bytes => parseModel(bytes, file, { compatible: true, copy: true });

test('BOM, comments and Windows paths preserve valid rows through save and reopen', () => {
  const refs = { Moc: 'demo.moc3', Textures: ['textures\\0.png'],
    Motions: { Idle: [null, { File: 'a.motion3.json', Text: 'Hello' }] },
    Expressions: [{ File: 'bad' }, { File: 'a.exp3.json', Name: 'Smile' }] };
  const text = '\ufeff{"Version":3,/*export*/"FileReferences":' + JSON.stringify(refs) + ',}';
  for (const bytes of [Buffer.from(text), Buffer.from(text, 'utf16le'), Buffer.from(text, 'utf16le').swap16()]) {
    const { copy, model, assets } = open(bytes);
    assert.equal(assets[1].file, '/vol1/demo/textures/0.png');
    assert.equal(model.invalidReferences.length, 2);
    const saved = parseModel(Buffer.from(JSON.stringify(copy.manifest)), file);
    assert.equal(saved.model.motions[0].entries[0].text, 'Hello');
    assert.equal(saved.model.expressions[0].name, 'Smile');
  }
  for (const name of ['..\\out.png', 'C:\\out.png', '\\\\host\\out.png']) {
    assert.throws(() => open(Buffer.from(JSON.stringify({ Version: 3, FileReferences: { ...refs, Textures: [name] } }))),
      { code: 'invalid-reference' });
  }
});

test('legacy non-UTF8 model names and skipped motion metadata', () => {
  for (const [hex, name] of [['d6d0cec4', '中文'], ['82a082a2', 'あい']]) {
    const result = open(Buffer.concat([Buffer.from('{"name":"'), Buffer.from(hex, 'hex'),
      Buffer.from('","model":"a.moc","textures":["a.png"],"motions":{"idle":[{},{"file":"a.mtn","text":"ok"}]}}')]));
    assert.equal(result.model.name, name);
    assert.equal(result.copy.manifest.motions.idle[0].text, 'ok');
  }
});

test('case repair requires an unambiguous and authorized path', async () => {
  const { caseMatcher } = await import('../app/formats/manifest/case.mjs');
  const files = { list: async dir => dir === '/vol1/demo' ? [{ name: 'Tex', directory: true }]
    : [{ name: 'A.png' }, { name: 'a.PNG' }, { name: 'B.png' }] };
  const allowed = async paths => new Set(paths);
  const match = caseMatcher('/vol1/demo', files, allowed);
  assert.equal(await match('/vol1/demo/tex/a.png'), undefined);
  assert.equal(await match('/vol1/demo/tex/b.png'), '/vol1/demo/Tex/B.png');
  const denied = caseMatcher('/vol1/demo', files, async paths => new Set(paths.filter(p => !p.endsWith('B.png'))));
  assert.equal(await denied('/vol1/demo/tex/b.png'), undefined);
});
