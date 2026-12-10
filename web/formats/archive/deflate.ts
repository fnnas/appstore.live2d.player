export async function inflate(bytes: Uint8Array<ArrayBuffer>, size: number) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const output = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (offset + chunk.value.length > output.length) throw Error('invalid-project');
      output.set(chunk.value, offset);
      offset += chunk.value.length;
    }
  } finally { await reader.cancel(); }
  if (offset !== size) throw Error('invalid-project');
  return output;
}
