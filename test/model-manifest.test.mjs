import assert from 'node:assert/strict';
import test from 'node:test';
import { nasPath } from '../app/access.mjs';
import { parseModel } from '../app/model.mjs';

const folder = '/vol1/中文 模型';
const file = `${folder}/demo.model3.json`;
const texture = `${folder}/textures/图集.png`;
const manifest = value => Buffer.from(JSON.stringify({
  Version: 3, FileReferences: { Moc: 'demo.moc3', Textures: ['textures/图集.png'], ...value }
}));

test('accepted Live2D manifests produce opaque resource identifiers', () => {
  const parsed = parseModel(manifest({
    Motions: { Idle: [{ File: 'idle.motion3.json', FadeInTime: 0 }] },
    Expressions: [{ File: 'smile.exp3.json' }, { Name: '原名', File: 'sad.exp3.json' }]
  }), file);
  assert.deepEqual(parsed.model.textures, [1]);
  assert.equal(parsed.model.motions[0].entries[0].fadeIn, 0);
  assert.deepEqual(parsed.model.expressions.map(entry => entry.name), ['smile', '原名']);
  assert.equal(parsed.assets[1].file, texture);
  assert.throws(() => parseModel(Buffer.from('{"valid":"json"}'), file), { code: 'not-model' });
  for (const name of ['https://example.test/foo.png', '/vol1/out.png', '../out.png', 'foo\\out.png']) {
    assert.throws(() => parseModel(manifest({ Textures: [name] }), file), { code: 'invalid-reference' });
  }
  assert.throws(() => nasPath('/vol1/example/../demo.model3.json'), { code: 'invalid-path' });
});

test('Cubism 2 manifests accept trailing commas and preserve old resource formats when saved', () => {
  const source = Buffer.from(`{
    "name": "demo,]",
    "model": "demo.moc",
    "textures": ["textures/图集.png",],
    "motions": {"idle": [{"file":"idle.mtn", "sound":"idle.mp3", "text":"臺詞", "fade_in": 250,}],},
    "expressions": [{"name":"smile","file":"smile.exp.json"}],
    "physics": "physics.json", "pose": "pose.json",
    "hit_areas": [{"id":"D_HEAD","name":"Head"}],
  }`);
  const filename = `${folder}/demo.model2.json`;
  const parsed = parseModel(source, filename, { copy: true });
  assert.equal(parsed.model.legacy, true);
  assert.equal(parsed.model.name, 'demo,]');
  assert.equal(parsed.model.motions[0].entries[0].fadeIn, .25);
  assert.deepEqual(parsed.model.hitAreas, [{ name: 'Head', id: 'D_HEAD' }]);
  assert.deepEqual(parsed.assets.map(asset => asset.type), ['moc', 'texture', 'physics', 'pose', 'expression', 'motion', 'audio']);
  assert.equal(parsed.copy.legacy, true);
  assert.match(parsed.copy.manifest.model, /^assets\/\d+-demo\.moc$/);
  assert.match(parsed.copy.manifest.motions.idle[0].file, /\.mtn$/);
  assert.match(parsed.copy.manifest.motions.idle[0].sound, /\.mp3$/);
  const saved = parseModel(Buffer.from(JSON.stringify(parsed.copy.manifest)), `${folder}/saved.model.json`);
  assert.deepEqual(saved.assets.map(asset => [asset.type, asset.required]),
    parsed.assets.map(asset => [asset.type, asset.required]));
  assert.deepEqual(saved.model.hitAreas, parsed.model.hitAreas);
  assert.equal(saved.model.motions[0].entries[0].fadeIn, .25);
  assert.equal(saved.model.motions[0].entries[0].text, '臺詞');
  assert.throws(() => parseModel(Buffer.from(source.toString().replace('demo.moc', '../demo.moc')), filename),
    { code: 'invalid-reference' });
  assert.throws(() => parseModel(Buffer.from('{"ordinary": [0,]}'), filename), { code: 'invalid-json' });
  assert.throws(() => parseModel(Buffer.from('{"Version":3,"FileReferences":{"Moc":"demo.moc3","Textures":["texture.png",]}}'), file),
    { code: 'invalid-json' });
});

test('Cubism 2 comments, trailing commas and unusable optional references preserve playable motions', () => {
  const source = String.raw`{
    "model":"demo.moc", // geometry
    "textures":["sheet.png", /* atlas */ ],
    "physics":"missing", "pose":false,
    "motions":{"idle":[{"file":"idle.mtn","sound":"test","text":"\" // /* keep */ ,]"}]},
    /* metadata */
  }`;
  const { model, copy } = parseModel(Buffer.from(source), file, { copy: true });
  assert.equal(model.motions[0].entries[0].text, '" // /* keep */ ,]');
  assert.deepEqual(model.invalidReferences.map(item => item.type), ['physics', 'pose', 'audio']);
  assert.equal(copy.manifest.physics, undefined);
  assert.equal(copy.manifest.pose, undefined);
  assert.equal(copy.manifest.motions.idle[0].sound, undefined);
  assert.equal(parseModel(Buffer.from(JSON.stringify(copy.manifest)), file).model.motions[0].entries.length, 1);
  for (const broken of [source + '/*', source.replace('false', '1/**/2'), source.replace('"demo.moc"', '"demo.moc')]) {
    assert.throws(() => parseModel(Buffer.from(broken), file), { code: 'invalid-json' });
  }
});
