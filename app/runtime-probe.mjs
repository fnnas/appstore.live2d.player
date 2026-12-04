try {
  const expected = process.argv[2];
  const bun = process.versions.bun;
  const node = process.versions.node;
  if (expected === 'bun') {
    if (!bun || !Bun.semver.satisfies(bun, '>=1.3.9')) {
      throw Error(`Bun 1.3.9 or newer is required. Found ${bun ?? `Node.js ${node}`}.`);
    }
  } else if (bun || !['22', '24', '26'].includes(expected) || node.split('.')[0] !== expected) {
    throw Error(`Expected Node.js ${expected}. Found ${bun ? `Bun ${bun}` : `Node.js ${node}`}.`);
  }
  await import('./server.mjs');
  console.log(bun ? `Bun ${bun}` : `Node.js ${node}`);
  console.log('LIVE2D_RUNTIME_PROBE_OK');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
