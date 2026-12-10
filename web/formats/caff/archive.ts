// Cubism Archive File Format. Read only the selected entries, without extracting paths.
const decoder = new TextDecoder('utf-8', { fatal: true });
const bad = () => Error('invalid-project');
type Entry = { offset: number; length: number; encoded: boolean; method: number };

export function readCaff(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  if (view.byteLength < 60 || view.getUint32(0) !== 0x43414646) throw bad();
  const key = view.getInt32(14);
  const key64 = BigInt.asUintN(64, (BigInt(key < 0 ? -1 : key) << 32n) | BigInt(key >>> 0));
  const entries = new Map<string, Entry>();
  let cursor = 54;
  const need = (length: number) => {
    if (length < 0 || cursor + length > view.byteLength) throw bad();
  };
  const byte = () => {
    need(1);
    return view.getUint8(cursor++) ^ (key & 255);
  };
  const int = () => {
    need(4);
    const value = view.getUint32(cursor) ^ key;
    cursor += 4;
    return value;
  };
  const text = () => {
    let length = 0;
    for (let i = 0; i < 4; i++) {
      const value = byte();
      length = length * 128 + (value & 127);
      if (value < 128) {
        if (length > 4096) throw bad();
        need(length);
        const decoded = new Uint8Array(length);
        for (let j = 0; j < length; j++) decoded[j] = byte();
        return decoder.decode(decoded);
      }
    }
    throw bad();
  };

  const count = int();
  if (count < 1 || count > 20000) throw bad();
  let main: string | undefined;
  for (let i = 0; i < count; i++) {
    const name = text();
    const tag = text();
    need(22);
    const offset = Number(view.getBigUint64(cursor) ^ key64);
    cursor += 8;
    const length = int();
    const encoded = Boolean(byte());
    const method = byte();
    cursor += 8;
    if (entries.has(name) || !Number.isSafeInteger(offset) || length < 0 || offset + length > view.byteLength) throw bad();
    entries.set(name, { offset, length, encoded, method });
    if (tag === 'main_xml') main = name;
  }
  for (const entry of entries.values()) if (entry.offset < cursor) throw bad();
  if (!main && entries.has('main.xml')) main = 'main.xml';
  if (!main) throw bad();

  async function read(name: string, limit: number) {
    const entry = entries.get(name);
    if (!entry || entry.length > limit) throw bad();
    const stored = new Uint8Array(bytes.slice(entry.offset, entry.offset + entry.length));
    if (entry.encoded) for (let i = 0; i < stored.length; i++) stored[i] ^= key & 255;
    if (entry.method === 16) return stored;
    if (entry.method !== 33 && entry.method !== 37) throw bad();
    const zip = new DataView(stored.buffer);
    if (zip.byteLength < 30 || zip.getUint32(0) !== 0x504b0304 || zip.getUint16(8, true) !== 8) throw bad();
    const flags = zip.getUint16(6, true);
    const start = 30 + zip.getUint16(26, true) + zip.getUint16(28, true);
    let compressed = zip.getUint32(18, true);
    let uncompressed = zip.getUint32(22, true);
    if (flags & 1) throw bad();
    if (flags & 8) {
      const footer = stored.length - 16;
      if (footer < start || zip.getUint32(footer) !== 0x504b0708) throw bad();
      compressed = zip.getUint32(footer + 8, true);
      uncompressed = zip.getUint32(footer + 12, true);
      if (start + compressed !== footer) throw bad();
    }
    if (!compressed || start + compressed > stored.length || uncompressed > limit) throw bad();
    const stream = new Blob([stored.subarray(start, start + compressed)]).stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const output = new Uint8Array(uncompressed);
    let length = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (length + value.length > output.length) throw bad();
        output.set(value, length);
        length += value.length;
      }
    } finally { await reader.cancel(); }
    if (length !== uncompressed) throw bad();
    return output;
  }
  return { main, read, has: (name: string) => entries.has(name) };
}

export async function readProjectXml(bytes: ArrayBuffer) {
  const archive = readCaff(bytes);
  const source = decoder.decode(await archive.read(archive.main, 32 * 1024 * 1024));
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw bad();
  const root = new DOMParser().parseFromString(source, 'application/xml').documentElement;
  if (root.tagName !== 'root' || root.getElementsByTagName('parsererror').length) throw bad();
  const objects = new Map<string, Element>();
  for (const node of root.getElementsByTagName('*')) {
    const id = node.getAttribute('xs.id');
    if (id) objects.set(id, node);
  }
  const resolve = (node?: Element) => {
    const id = node?.getAttribute('xs.ref');
    return id ? objects.get(id) : node;
  };
  return { archive, root, resolve };
}

export const field = (node: Element | undefined, name: string) =>
  node && Array.from(node.children).find(child => child.getAttribute('xs.n') === name);
export const value = (node: Element | undefined, name: string) => field(node, name)?.textContent?.trim() ?? '';
export const number = (node: Element | undefined, name: string, fallback = 0) => {
  const text = value(node, name);
  const result = Number(text);
  return text && Number.isFinite(result) ? result : fallback;
};
