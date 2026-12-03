import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const { values, positionals } = parseArgs({ options: { sign: { type: 'boolean' } }, allowPositionals: true });
if (positionals.length > 1) throw Error('Usage: npm run build -- [--sign] [Cubism SDK archive]');
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
process.chdir(root);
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
await cp('app', output, { recursive: true });
const publicDir = path.join(output, 'public');
const vendor = path.join(publicDir, 'vendor');
await mkdir(vendor, { recursive: true });
await cp(path.join(sdk, 'Core', 'live2dcubismcore.min.js'), path.join(vendor, 'live2dcubismcore.min.js'));
await cp(path.join(sdk, 'Framework', 'Shaders', 'WebGL'), path.join(vendor, 'shaders'), { recursive: true });
const licenses = path.join(output, 'licenses');
await mkdir(licenses, { recursive: true });
for (const part of ['Core', 'Framework']) await cp(path.join(sdk, part, 'LICENSE.md'), path.join(licenses, `Cubism-${part}.md`));
const trimRoot = path.join(root, 'node_modules', '@trimjs', 'web-app');
const trimPackage = await readFile(path.join(trimRoot, 'package.json'));
await writeFile(path.join(licenses, 'trim-web-app-package.json'), trimPackage);
for (const candidate of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
  try { await cp(path.join(trimRoot, candidate), path.join(licenses, 'trim-web-app-LICENSE')); break; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
await build({
  entryPoints: ['web/player.ts', 'web/callback.ts'],
  outdir: publicDir,
  bundle: true,
  format: 'esm',
  target: ['chrome100', 'safari16.4'],
  alias: { '@cubism': path.join(sdk, 'Framework', 'src') }
});
run(python, ['-B', 'scripts/pack.py', output, ...(values.sign ? ['--sign'] : [])]);
