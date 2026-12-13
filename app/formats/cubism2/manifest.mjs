// Preserve strings verbatim and keep comments from joining adjacent JSON tokens.
export function cleanManifest(text) {
  const pieces = [];
  let start = 0, quoted = false, comma = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      pieces.push(text.slice(start, i), ' ');
      if (text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        if (end < 0) throw new SyntaxError('Unterminated comment');
        i = end + 1;
      } else {
        while (i + 1 < text.length && text[i + 1] !== '\n' && text[i + 1] !== '\r') i++;
      }
      start = i + 1;
      continue;
    }
    if (' \t\r\n'.includes(c)) continue;
    if (comma >= 0 && (c === ']' || c === '}')) pieces[comma] = '';
    comma = -1;
    if (c === '"') quoted = true;
    if (c === ',') {
      pieces.push(text.slice(start, i), ',');
      comma = pieces.length - 1;
      start = i + 1;
    }
  }
  pieces.push(text.slice(start));
  return pieces.join('');
}
