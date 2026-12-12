import type { DetailedDiff, FontContext, FontStyle, Range } from './model.js';
import type { PdfConnections } from './pdf-connection.js';
import { hasLetterOrNumber, lowerBound, significantText } from './text-normalization.js';

const forwardRangeKeys = ['start', 'end', 'targetStart', 'targetEnd'] as const;
const reverseRangeKeys = ['targetStart', 'targetEnd', 'start', 'end'] as const;

class diffIndex {
  declare html: string;
  declare pdf: string;
  declare changed: boolean;
  declare start: number;
  declare end: number;
  declare targetStart: number;
  declare targetEnd: number;
  declare readonly index: PdfConnections;
  declare readonly target: PdfConnections;
  declare distance: number;
  declare parts: diffIndex[];
  declare hunks?: Map<number, DetailedDiff>;
  declare editorDiff?: DetailedDiff;
  declare reliable?: boolean;
  declare fontContext?: FontContext;
  declare fontItems?: (Range & { font: FontStyle })[];
  declare reviewRanges?: diffIndex[];
  declare rows?: unknown[];
  declare comparisonVersion?: unknown;
  declare spans?: diffIndex[];
  declare reversedSpans?: boolean;
  declare recovered?: boolean;
  declare gap?: { next: diffIndex; connection: diffIndex | null };
  #cachedInconsistent: boolean;
  constructor(html: string, pdf: string, start = 0, targetStart = 0, changed = html !== pdf, previous?: diffIndex) {
    if (previous) Object.assign(this, previous);
    this.html = html; this.pdf = pdf; this.changed = changed;
    this.start = start; this.end = start + html.length;
    this.targetStart = targetStart; this.targetEnd = targetStart + pdf.length;
  }
  get inconsistent() { return this.changed && (this.#cachedInconsistent ??= significantText(this.html) !== significantText(this.pdf)); }
  get sourceEdge() { return this.start + this.html.trimEnd().length; }
  get targetEdge() { return this.targetStart + this.pdf.trimEnd().length; }
  append(html: string, pdf: string, end = this.end + html.length, targetEnd = this.targetEnd + pdf.length) {
    this.#cachedInconsistent = undefined;
    this.html += html; this.pdf += pdf;
    this.end = end; this.targetEnd = targetEnd;
  }
  appendPart(html: string, pdf: string, changed: boolean) {
    const last = this.parts.at(-1), previous = this.parts.at(-2);
    const blank = (html, pdf) => (html || pdf) && !html.trim() && !pdf.trim();
    const separate = changed && last?.changed && (blank(last.html, last.pdf) && hasLetterOrNumber.test(html + pdf)
      || blank(html, pdf) && hasLetterOrNumber.test(last.html + last.pdf));
    if (changed && !pdf && last?.changed === false && previous?.changed && !previous.pdf && /^[\p{L}\p{N}]+$/u.test(last.html) && html.endsWith(last.html)) {
      previous.append(last.html + html.slice(0, -last.html.length), '');
      last.start += html.length; last.end += html.length;
    } else if (last?.changed === changed && !separate) last.append(html, pdf);
    else if (html || pdf) this.parts.push(new diffIndex(html, pdf, last?.end, last?.targetEnd, changed));
  }
  appendParts(parts: Iterable<Pick<diffIndex, 'html' | 'pdf' | 'changed'>>) {
    for (const { html, pdf, changed } of parts) this.appendPart(html, pdf, changed);
  }
  static between(index: PdfConnections, start: number, end: number, target: PdfConnections, targetStart: number, targetEnd: number, previous?: diffIndex) {
    const value = new diffIndex(index.raw.slice(start, end), target.raw.slice(targetStart, targetEnd), start, targetStart, undefined, previous);
    value.end = end; value.targetEnd = targetEnd;
    Object.defineProperties(value, { index: { value: index }, target: { value: target } });
    return value;
  }
  copy(index: PdfConnections, delta: number, reverse = false) {
    return reverse
      ? diffIndex.between(this.index, this.start, this.end, index, this.targetStart + delta, this.targetEnd + delta, this)
      : diffIndex.between(index, this.start + delta, this.end + delta, this.target, this.targetStart, this.targetEnd, this);
  }
}

function mapDiffRange(diff: DetailedDiff, a: number, b: number, reverse = false, marked = false) {
  const ranges = diff.parts, [begin, stop, mappedBegin, mappedEnd] = reverse ? reverseRangeKeys : forwardRangeKeys;
  let low = lowerBound(ranges, a, span => span[stop]), high = lowerBound(ranges, b + 1, span => span[begin]) - 1;
  const touches = (span: diffIndex) => {
    const left = span[begin], right = span[stop];
    if (a === b) return span.changed && (left === right || marked && !(reverse ? span.pdf : span.html).trim());
    return left === right && significantText(reverse ? span.html : span.pdf) || (right > a && left < b);
  };
  while (low <= high && !touches(ranges[low])) low++;
  while (low <= high && !touches(ranges[high])) high--;
  if (low > high) return null;
  const left = ranges[low], right = ranges[high];
  return { start: left[mappedBegin] + (left.changed ? 0 : Math.max(0, a - left[begin])),
    end: right.changed ? right[mappedEnd] : right[mappedBegin] + Math.min(b, right[stop]) - right[begin] };
}

export { diffIndex, mapDiffRange, forwardRangeKeys, reverseRangeKeys };
