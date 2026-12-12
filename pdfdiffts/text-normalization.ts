import type { TextView } from './model.js';

const foldGlyphs = (text: string) => text.normalize('NFKC').replace(/ſ/g, 's').replace(/ß/g, 'ss').replace(/ẞ/g, 'SS')
  .replace(/[‘’‚]/g, "'").replace(/[“”„]/g, '"');
const hasLetterOrNumber = /[\p{L}\p{N}]/u;
const significantText = (text: string) => foldGlyphs(text).replace(/[\s\-\u00ad\u2010\u2011]/g, '');

function normalized(raw: string, result: TextView = { text: "", starts: [], ends: [] }, base = 0, foldCase = true) {
  const units = [], { starts, ends } = result;
  const last = result.text.at(-1);
  const emit = (value: string, start: number, end: number) => {
    for (const unit of foldCase ? value.toLowerCase() : value) {
      if (unit === ' ' && (units.at(-1) ?? last) === ' ') { ends[ends.length - 1] = end; continue; }
      units.push(unit);
      for (let i = 0; i < unit.length; i++) { starts.push(start); ends.push(end); }
    }
  };
  for (const match of raw.matchAll(/((?<=[\p{L}\p{N}])[-\u2010\u2011]\s*\n\s*(?=[\p{L}\p{N}]))|((?<![A-Za-z0-9])(?:[A-Za-z0-9][^\S\r\n]+){2,}[A-Za-z0-9](?![A-Za-z0-9]))|([a-zA-Z0-9]+)|(\s+)|(\.(?:\s*\.){2,})|[\s\S]/gu)) {
    const char = match[0], start = base + match.index, end = start + char.length;
    if (match[1] || char === '\u00ad') continue;
    if (match[2] || match[3]) {
      let after = start, last = '';
      for (let i = 0; i < char.length; i++) {
        const glyph = char[i], at = start + i;
        if (match[2] && /\s/u.test(glyph)) continue;
        if (at > after && /[a-z]/.test(last) && /[A-Z]/.test(glyph)) emit(' ', after, at);
        emit(glyph, at, at + 1);
        after = at + 1; last = glyph;
      }
    } else emit(match[4] ? ' ' : match[5] ? char.replace(/\s/g, '') : foldGlyphs(char).replace(/\s/g, ' '), start, end);
  }
  result.text += units.join("");
  return result;
}
function lowerBound<T>(values: readonly T[], value: number, key: (entry: T) => number = entry => entry as number) {
  let low = 0, high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (key(values[mid]) < value) low = mid + 1; else high = mid;
  }
  return low;
}

export { foldGlyphs, hasLetterOrNumber, significantText, normalized, lowerBound };
