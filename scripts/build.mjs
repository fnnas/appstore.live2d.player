import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const { values, positionals } = parseArgs({
  options: { sign: { type: 'boolean' }, output: { type: 'string' } },
  allowPositionals: true
});
if (positionals.length > 1) {
  throw Error('Usage: npm run build -- [--sign] [--output FPK path] [Cubism SDK archive]');
}
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
process.chdir(root);
function readBuildRevision() {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const head = git('rev-parse', '--show-prefix', '--short=7', 'HEAD');
  const match = /^\r?\n([a-f0-9]{7,64})\r?\n?$/.exec(head.stdout ?? '');
  if (head.status !== 0 || !match) return '';
  const status = git('status', '--porcelain=v1', '--untracked-files=normal');
  if (status.status !== 0) return '';
  return `${match[1]}${status.stdout.trim() ? '+' : ''}`;
}

const revision = readBuildRevision();
const cache = path.join(root, '.cache');
await mkdir(cache, { recursive: true });
if (await realpath(cache) !== cache) throw Error('Build cache must be inside the checkout');
const { name, sha256: checksum } = JSON.parse(await readFile(new URL('./cubism-sdk.json', import.meta.url), 'utf8'));
const zip = path.resolve(positionals[0] || path.join(cache, `${name}.zip`));
const python = process.env.LIVE2D_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
function run(command, args) {
  const child = spawnSync(command, args, { stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error(`${command} exited with status ${child.status}`);
}
let archive;
try { archive = await readFile(zip); }
catch (error) {
  if (error.code !== 'ENOENT' || positionals[0]) throw error;
  const response = await fetch(`https://cubism.live2d.com/sdk-web/bin/${name}.zip`, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error(`Cubism SDK download failed with HTTP ${response.status}`);
  archive = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(archive).digest('hex') === checksum) await writeFile(zip, archive);
}
if (createHash('sha256').update(archive).digest('hex') !== checksum) throw Error('Invalid Cubism SDK checksum');
run(python, ['-m', 'zipfile', '-e', zip, cache]);
const sdk = path.join(cache, name);
const sync = JSON.parse(await readFile(new URL('./motion-sync-sdk.json', import.meta.url), 'utf8'));
const syncZip = path.join(cache, `${sync.name}.zip`);
let syncArchive = await readFile(syncZip).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
});
if (!syncArchive) {
  const response = await fetch(`https://cubism.live2d.com/motion-sync-plugin/bin/${sync.name}.zip`, {
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) throw Error(`MotionSync Plugin download failed with HTTP ${response.status}`);
  syncArchive = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(syncArchive).digest('hex') === sync.sha256) await writeFile(syncZip, syncArchive);
}
if (createHash('sha256').update(syncArchive).digest('hex') !== sync.sha256) throw Error('Invalid MotionSync Plugin checksum');
run(python, ['-m', 'zipfile', '-e', syncZip, cache]);
const motionSdk = path.join(cache, sync.name);
const legacy = JSON.parse(await readFile(new URL('./cubism2-sdk.json', import.meta.url), 'utf8'));
const legacyFile = path.join(cache, legacy.file);
const legacyCore = await readFile(legacyFile).catch(async error => {
  if (error.code !== 'ENOENT') throw error;
  const response = await fetch(legacy.url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error(`Cubism ${legacy.version} download failed with HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== legacy.sha256) {
    throw Error(`Invalid Cubism ${legacy.version} runtime checksum`);
  }
  await mkdir(path.dirname(legacyFile), { recursive: true });
  await writeFile(legacyFile, data);
  return data;
});
if (createHash('sha256').update(legacyCore).digest('hex') !== legacy.sha256) {
  throw Error(`Invalid Cubism ${legacy.version} runtime checksum`);
}
const output = path.join(cache, 'stage');
const priorStage = await lstat(output).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (priorStage) {
  if (!priorStage.isDirectory() || priorStage.isSymbolicLink() || await realpath(output) !== output) {
    throw Error('Refusing to replace an unexpected build staging path');
  }
  await rm(output, { recursive: true });
}
await mkdir(output, { recursive: true });
for (const directory of ['public', 'ui', 'licenses', 'lifecycle']) {
  await cp(path.join('app', directory), path.join(output, directory), { recursive: true });
}
const publicDir = path.join(output, 'public');
if (revision) {
  const indexFile = path.join(publicDir, 'index.html');
  const html = await readFile(indexFile, 'utf8');
  const badge = `<code class="build-revision">${revision}</code>`;
  await writeFile(indexFile, html.replace('<!-- build revision -->', badge));
}
const vendor = path.join(publicDir, 'vendor');
await mkdir(vendor, { recursive: true });
await writeFile(path.join(vendor, 'live2d.min.js'), legacyCore);
await cp(path.join(sdk, 'Core', 'live2dcubismcore.min.js'), path.join(vendor, 'live2dcubismcore.min.js'));
await cp(path.join(motionSdk, 'Core', 'CRI', 'live2dcubismmotionsynccore.min.js'),
  path.join(vendor, 'live2dcubismmotionsynccore.min.js'));
await cp(path.join(sdk, 'Framework', 'Shaders', 'WebGL'), path.join(vendor, 'shaders'), { recursive: true });
const licenses = path.join(output, 'licenses');
await mkdir(licenses, { recursive: true });
for (const part of ['Core', 'Framework']) await cp(path.join(sdk, part, 'LICENSE.md'), path.join(licenses, `Cubism-${part}.md`));
await cp(path.join(motionSdk, 'LICENSE.md'), path.join(licenses, 'MotionSync.md'));
await cp(path.join(motionSdk, 'NOTICE.md'), path.join(licenses, 'MotionSync-notice.md'));
await cp(path.join(motionSdk, 'Core', 'CRI', 'LICENSE.md'), path.join(licenses, 'MotionSync-CRI.md'));
await cp(path.join(motionSdk, 'Core', 'CRIWARELOGO_1.png'), path.join(licenses, 'CRIWARELOGO_1.png'));
const trimRoot = path.join(root, 'node_modules', '@trimjs', 'web-app');
const trimPackage = await readFile(path.join(trimRoot, 'package.json'));
await writeFile(path.join(licenses, 'trim-web-app-package.json'), trimPackage);
for (const candidate of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
  try { await cp(path.join(trimRoot, candidate), path.join(licenses, 'trim-web-app-LICENSE')); break; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const bundleOptions = {
  bundle: true,
  format: 'esm',
  minify: true,
  legalComments: 'external',
  sourcemap: 'external',
  sourcesContent: false,
  write: false
};
const bundles = await Promise.all([
  build({
    ...bundleOptions,
    entryPoints: ['web/player.ts', 'web/callback.ts'],
    outdir: publicDir,
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
    target: ['chrome100', 'safari16.4'],
    alias: {
      '@cubism': path.join(sdk, 'Framework', 'src'),
      '@framework': path.join(sdk, 'Framework', 'src'),
      '@motionsync': path.join(motionSdk, 'Framework', 'src')
    }
  }),
  build({
    ...bundleOptions,
    entryPoints: ['app/server.mjs'],
    outfile: path.join(output, 'server.mjs'),
    platform: 'node',
    target: 'node22',
    // Keep function names intact in server error stacks.
    keepNames: true
  })
]);
const mapDir = path.join(cache, 'source-maps');
await mkdir(mapDir, { recursive: true });
const maps = [];
for (const { path: filename, text, contents } of bundles.flatMap(bundle => bundle.outputFiles)) {
  if (filename.endsWith('.map')) {
    const map = JSON.parse(text);
    map.sources = map.sources.map(source =>
      path.relative(root, path.resolve(path.dirname(filename), source)).split(path.sep).join('/'));
    const target = path.join(mapDir, path.basename(filename));
    await writeFile(target, JSON.stringify(map));
    maps.push(target);
  } else if (filename.endsWith('.LEGAL.txt')) {
    if (text.trim()) await writeFile(path.join(licenses, path.basename(filename)), contents);
  } else {
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, contents);
  }
}
const packArgs = ['-B', 'scripts/pack.py', output];
if (values.sign) packArgs.push('--sign');
if (values.output) packArgs.push('--output', values.output);
run(python, packArgs);

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const sourceMaps = path.join(root, 'dist', `appstore.live2d.player.${version}.source-maps.zip`);
await mkdir(path.dirname(sourceMaps), { recursive: true });
run(python, ['-m', 'zipfile', '-c', sourceMaps, ...maps]);
