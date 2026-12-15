import { cleanManifest } from '../cubism2/manifest.mjs';

function decode(bytes) {
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch {
    const candidates = [];
    for (const encoding of ['gb18030', 'shift_jis']) {
      try {
        const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
        const score = (text.match(/[\u3041-\u30fa]/g) ?? []).length -
          (text.match(/[\uff61-\uff9f\ue000-\uf8ff]/g) ?? []).length;
        candidates.push({ text, score });
      } catch {}
    }
    if (!candidates.length) throw new SyntaxError();
    return candidates.sort((a, b) => b.score - a.score)[0].text;
  }
}

export function readManifest(bytes, compatible, oldModel) {
  const text = decode(bytes);
  try { return JSON.parse(text); }
  catch {
    const json = JSON.parse(cleanManifest(text));
    if (oldModel(json) || (compatible && json?.Version === 3 && json.FileReferences)) return json;
    throw new SyntaxError();
  }
}

export function relativePath(value) {
  if (typeof value !== 'string' || !value.includes('\\') || /[:?#]/.test(value)) return value;
  const parts = value.split(/[\\/]/);
  return parts.some(part => !part || part === '..') ? value : parts.join('/');
}
