import { inflate } from '../archive/deflate';

const bad = () => Error('invalid-project');
const decode = new TextDecoder('utf-8', { fatal: true });
type Entry = { offset: number; method: number; compressed: number; size: number };

export function readLegacyArchive(input: ArrayBuffer) {
  const header = new DataView(input);
  if (header.byteLength < 26 || header.getUint32(0) !== 0x9484f297) throw bad();
  const bytes = new Uint8Array(input.slice(4));
  // The old wrapper masks every third ZIP byte with the low byte of its PRNG.
  const mask = 0xffffff;
  const multiplier = 0xece66d;
  let state = (bytes.length ^ multiplier) & mask;
  for (let offset = 0; offset < bytes.length; offset += 3) {
    state = (Math.imul(state, multiplier) + 11) & mask;
    bytes[offset] ^= state >>> 16;
  }
  const view = new DataView(bytes.buffer);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557)) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
    end--;
  }
  if (end < Math.max(0, bytes.length - 65557) || u16(end + 4) || u16(end + 6)) throw bad();
  const count = u16(end + 10);
  let cursor = u32(end + 16);
  if (count > 20000 || u16(end + 8) !== count || cursor + u32(end + 12) !== end) throw bad();
  const files = new Map<string, Entry>();
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) throw bad();
    const flags = u16(cursor + 8);
    const method = u16(cursor + 10);
    const compressed = u32(cursor + 20);
    const size = u32(cursor + 24);
    const length = u16(cursor + 28);
    const offset = u32(cursor + 42);
    const next = cursor + 46 + length + u16(cursor + 30) + u16(cursor + 32);
    if (next > end || (flags & 1) || offset + 30 > cursor || u32(offset) !== 0x04034b50) throw bad();
    const name = decode.decode(bytes.subarray(cursor + 46, cursor + 46 + length));
    if (files.has(name)) throw bad();
    const body = offset + 30 + u16(offset + 26) + u16(offset + 28);
    if (body + compressed > cursor) throw bad();
    files.set(name, { offset: body, method, compressed, size });
    cursor = next;
  }
  async function read(name: string, limit: number) {
    const entry = files.get(name);
    if (!entry || entry.size > limit || entry.compressed > limit) throw bad();
    const stored = bytes.subarray(entry.offset, entry.offset + entry.compressed);
    if (entry.method === 8) return inflate(stored, entry.size);
    if (entry.method === 0 && entry.size === entry.compressed) return stored;
    throw bad();
  }
  return { read, has: (name: string) => files.has(name) };
}
