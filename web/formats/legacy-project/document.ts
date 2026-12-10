import { readLegacyArchive } from './archive';

type Numbers = Int32Array | Float32Array | Float64Array;
export type LegacyNode = {
  tag: string; name: string; id: string; text: string; children: LegacyNode[]; numbers?: Numbers; anchor?: [number, number];
};
const invalid = () => Error('invalid-project');
const decoder = new TextDecoder('utf-8', { fatal: true });
export const field = (node: LegacyNode | undefined, name: string) => node?.children.find(child => child.name === name);
export const text = (node: LegacyNode | undefined, name: string) => field(node, name)?.text ?? '';
export const numeric = (node: LegacyNode | undefined, name: string, fallback = 0) => {
  const value = text(node, name);
  const number = Number(value);
  return value && Number.isFinite(number) ? number : fallback;
};

function readDocument(input: Uint8Array) {
  const data = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let cursor = 0;
  let end = data.byteLength;
  const guard = (length: number) => {
    if (cursor + length > end) throw invalid();
  };
  const byte = () => { guard(1); return data.getUint8(cursor++); };
  const int = () => {
    guard(4);
    const value = data.getUint32(cursor);
    cursor += 4;
    return value;
  };
  const variable = () => {
    let result = 0;
    for (let i = 0; i < 4; i++) {
      const value = byte();
      result = result * 128 + (value & 127);
      if (value < 128) return result;
    }
    throw invalid();
  };
  const table = <T>(read: () => T) => {
    const count = int();
    if (count > 200000) throw invalid();
    const elements: T[] = [];
    for (let i = 0; i < count; i++) elements.push(read());
    if (int() !== 0x12345678) throw invalid();
    return elements;
  };
  function values(type: typeof Float32Array | typeof Float64Array | typeof Int32Array) {
    const count = variable();
    const width = type.BYTES_PER_ELEMENT;
    guard(count * width);
    const result: Numbers = new type(count);
    for (let i = 0; i < count; i++) {
      result[i] = type === Float32Array ? data.getFloat32(cursor)
        : type === Float64Array ? data.getFloat64(cursor) : data.getInt32(cursor);
      cursor += width;
    }
    return result;
  }
  if (int() !== 0x62732430) throw invalid();
  const floats = table(() => values(Float32Array));
  const doubles = table(() => values(Float64Array));
  const ints = table(() => values(Int32Array));
  const dictionary = table(() => {
    const size = variable();
    guard(size);
    const value = decoder.decode(input.subarray(cursor, cursor + size));
    cursor += size;
    return value;
  });
  const length = int();
  guard(length);
  end = cursor + length;
  const readText = () => {
    const value = dictionary[variable()];
    if (value === undefined) throw invalid();
    return value;
  };
  const references = new Map<string, LegacyNode>();
  let count = 0;
  function element(depth: number): LegacyNode {
    if (depth > 96 || ++count > 300000) throw invalid();
    const node: LegacyNode = { tag: readText(), name: '', id: '', children: [], text: '' };
    for (;;) {
      const code = byte();
      if (code === 2) break;
      if (code === 1) node.children.push(element(depth + 1));
      else if (code === 3) {
        const key = readText(), value = readText();
        if (key === 'n') node.name = value;
        else if (key === 'xid') node.id = value;
        else if (node.tag === 'BezierPt' && key === 'an') {
          const [x, y] = value.split(',').map(Number);
          if (Number.isFinite(x) && Number.isFinite(y)) node.anchor = [x, y];
        }
      } else if (code === 4) node.text = readText();
      else if (code >= 6 && code <= 8) {
        node.numbers = (code === 6 ? ints : code === 7 ? floats : doubles)[variable()];
        if (!node.numbers) throw invalid();
      } else throw invalid();
    }
    if (node.id && node.tag !== 'ref') references.set(node.id, node);
    return node;
  }
  if (byte() !== 1) throw invalid();
  const root = element(0);
  if (root.tag !== 'xdoc' || cursor !== end) throw invalid();
  const resolve = (node: LegacyNode | undefined) => node?.tag === 'ref' ? references.get(node.id) : node;
  return { root, resolve };
}

export async function readLegacyProject(bytes: ArrayBuffer) {
  const archive = readLegacyArchive(bytes);
  const document = readDocument(await archive.read('main.b', 32 * 1024 * 1024));
  return { archive, ...document };
}
