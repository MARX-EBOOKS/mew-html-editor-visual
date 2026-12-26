import { diffIndex, fontKeys, textDiff, localTextDiff, extendPageRange, changedRange, normalized, lowerBound, significantText, findMatches, mapDiffRange, forwardRangeKeys, reverseRangeKeys } from './pdf-selection-diff.js';
const t = globalThis.MewTranslate || String.raw;
const wordBefore = /(?<=([\p{L}\p{M}\p{N}_'’-]+))/uy, wordAfter = /[\p{L}\p{M}\p{N}_'’-]+/uy;
const neighborBefore = /(?<=(\S+[^\S\r\n]*))/uy, neighborAfter = /[^\S\r\n]*\S+/uy;
const validRange = (raw, start, end) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end <= raw.length;
const covers = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] <= start && range[stop] >= end;
const overlaps = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] < end && range[stop] > start;

const confirmed = (ranges, start, end) => ranges?.some(pair => !pair.recovered && covers(pair, start, end));
const byStart = (a, b) => a.start - b.start;
const sameStyle = (a, b) => a.italic === b.italic && a.bold === b.bold && a.name === b.name;
const fontContext = ({ parts, pages, fontVersion } = {}) => ({ parts, pages, fontVersion });
const sameFonts = (page, context) => page?.parts === context.parts && page?.pages === context.pages && page?.fontVersion === context.fontVersion;
const lineStart = (raw, at) => raw.lastIndexOf('\n', at - 1) + 1;
function lineEnd(raw, at) {
  const end = raw.indexOf('\n', at);
  return end < 0 ? raw.length : end;
}
function* gapLines(raw, from, to, complete = true) {
  for (const line of raw.slice(from, to).matchAll(/\S[^\r\n]*/gu)) {
    const start = from + line.index, text = line[0].trimEnd(), end = start + text.length;
    if (complete && (raw.slice(lineStart(raw, start), start).trim() || raw.slice(end, lineEnd(raw, end)).trim())) continue;
    const view = normalized(text, undefined, start), compacted = compact(view);
    if (compacted.text) yield { start, end: compacted.ends.at(-1), text: compacted.text, body: complete && significantText(view.text.replace(/^\S+/, '')) };
  }
}

const words = text => text.match(/\S+\s*|\s+/gu) || [];
const wordDiff = (html, pdf) => localTextDiff(words(html), words(pdf), true, 512, undefined, false);
const pairedText = part => part.html.trim() && part.pdf.trim();
const unchangedWord = part => !part.changed && /\p{L}/u.test(part.pdf);
const joinsWord = (text, at) => /\p{L}{2}|\p{N}{2}/u.test(text.slice(at - 1, at + 1));
const singleWord = text => /^\S+$/u.test(text.trim());
// Compare the cost of the edit path with the unchanged text it preserves.
function alignedText(html, pdf, budget = 128, confirmed = false, ordered) {
  const diff = ordered ? ordered.refine() : localTextDiff(html, pdf, true, budget);
  if (diff.distance > Math.min(budget, 128)) {
    // A single insertion or deletion between identical ends needs no edit search.
    const [first, gap, last] = diff.parts;
    if (!confirmed && budget !== Infinity || diff.parts.length !== 3 || first.changed || last.changed || gap.html && gap.pdf) return null;
    diff.distance = gap.html.length + gap.pdf.length;
    return diff;
  }
  if (confirmed) return diff;
  const shared = diff.parts.reduce((n, part) => n + (part.changed ? 0 : significantText(part.html).length), 0);
  return shared > (budget === Infinity ? 0 : diff.distance) ? diff : null;
}

// Project the normalized edit path once. Keep original UTF-16 offsets and case for review.
function rawAlignment(pair, left, right) {
  const { html, pdf, start, targetStart, spans, reversedSpans } = pair;
  if (html === pdf) return textDiff(html, pdf, true);
  const diff = Object.assign(new diffIndex(html, pdf), { parts: [], distance: pair.distance });
  const [from, to, at, stop] = reversedSpans ? reverseRangeKeys : forwardRangeKeys;
  let a = 0, b = 0;
  // Emit only at a shared glyph boundary, including when a ligature expands to multiple units.
  function cut(i, j, x, y) {
    if (x === a && y === b || left.starts[i] < left.ends[i - 1] || right.starts[j] < right.ends[j - 1]) return;
    diff.parts.push(new diffIndex(html.slice(a, x), pdf.slice(b, y), a, b));
    a = x; b = y;
  }
  for (const span of spans) {
    const l = span[from], r = span[at], end = span[to], targetEnd = span[stop];
    const h = (left.starts[l] ?? pair.end) - start, p = (right.starts[r] ?? pair.targetEnd) - targetStart;
    cut(l, r, h, p);
    for (let i = l, j = r; !span.changed && i < end; i++, j++) {
      const x = left.starts[i] - start, y = right.starts[j] - targetStart;
      if (x - a === y - b && html[x] === pdf[y] && left.ends[i] - left.starts[i] === right.ends[j] - right.starts[j]) continue;
      if (i > l) cut(i, j, left.ends[i - 1] - start, right.ends[j - 1] - targetStart);
      cut(i, j, x, y);
      cut(i + 1, j + 1, left.ends[i] - start, right.ends[j] - targetStart);
    }
    cut(end, targetEnd, end === l ? h : left.ends[end - 1] - start, targetEnd === r ? p : right.ends[targetEnd - 1] - targetStart);
  }
  cut(left.text.length, right.text.length, html.length, pdf.length);
  return diff;
}

function documentIndex(documents, pdf, numbers) {
  const index = documents?.get(pdf)?.get(numbers ? `pages:${numbers.join(',')}` : '');
  return index?.normalized ? index : undefined;
}
function matchingPage(index, target) {
  if (!index?.pages?.length || !target?.layer) return;
  const number = Number(target.layer.closest?.('.page')?.dataset.pageNumber);
  const page = index.pages.find(entry => entry.number === number);
  if (page && index.raw.slice(page.start, page.end) === target.raw) return page;
}
function connectionBounds(ranges) {
  let start = Infinity, end = -Infinity;
  for (const pair of ranges) { start = Math.min(start, pair.start); end = Math.max(end, pair.end); }
  return ranges.length ? { start, end } : null;
}
function* connectionGaps(ordered, at, end, reverse = false, first = 0) {
  const [start, stop] = reverse ? reverseRangeKeys : forwardRangeKeys;
  let left;
  for (let i = first; i < ordered.length; i++) {
    const next = ordered[i];
    if (reverse && next[start] >= end) break;
    if (at < next[start]) yield [at, next[start], left, next];
    if (next[stop] > at) { left = next; at = next[stop]; }
  }
  if (at < end) yield [at, end, left];
}

function normalizedRange(index, start, end) {
  return start === 0 && end === index.raw.length ? index.normalized : normalized(index.raw.slice(start, end), undefined, start);
}

function compact(view) {
  const text = [], starts = [], ends = [];
  for (let i = 0; i < view.text.length; i++) if (!/[\s\-\u00ad\u2010\u2011]/u.test(view.text[i])) {
    text.push(view.text[i]); starts.push(view.starts[i]); ends.push(view.ends[i]);
  }
  return { text: text.join(''), starts, ends };
}
const noConnections = Object.freeze([]);
const sourceOrder = (a, b) => a.sourceStart - b.sourceStart || a.sourceEnd - b.sourceEnd;
const shiftRanges = (ranges, offset) => ranges.map(range => ({ ...range, start: range.start + offset, end: range.end + offset }));
class PdfConnections {
  get items() { return this.prepared?.differences?.items ?? []; }
  // A review queue also includes fonts whose ends can be out of order.
  *differencesIn(start, end, first) {
    const { items } = this;
    first ??= lowerBound(items, start, item => item.reviewEnd ?? item.sourceEnd);
    for (let i = first; i < items.length; i++) {
      const { reviewStart, sourceStart: a, sourceEnd: b } = items[i];
      if ((reviewStart ?? a) > end) break;
      if (a === b ? a >= start && a <= end : a < end && b > start) yield i;
    }
  }
  connections = new WeakMap();
  prepared = null;
  constructor({ environment, documents, document, pdf, options }, values) {
    if (typeof values === 'string') values = new window.MewEditorCore.DocumentModel({ text: values });
    Object.assign(this, { environment, documents, document, pdf, options }, values?.parse?.(document) ?? values);
    if (this.normalized !== null) this.normalized ||= normalized(this.raw);
  }
  get pairs() { return this.prepared?.pairs || []; }
  get #fullIndex() { return documentIndex(this.documents, this.pdf, this.environment.getSourcePages?.()); }
  targetConnections(target, prepared = true) {
    if (Array.isArray(target)) return target.flatMap(page => this.targetConnections(page, prepared));
    const state = this.connections.get(target);
    return prepared && state?.preparedRanges || state?.ranges || noConnections;
  }
  get textVersion() { return this.version ?? this.formats; }
  get fontsCurrent() {
    return !!this.prepared?.fonts && this.prepared.pages.every((page, i) => sameFonts(page, this.prepared.fonts[i]));
  }
  entry(start, end, marked, text = this.raw.slice(start, end), page) {
    return { index: this, start, end, marked, text,
      before: this.raw.slice(Math.max(page?.start ?? 0, start - 160), start),
      after: this.raw.slice(end, Math.min(page?.end ?? this.raw.length, end + 160)) };
  }
  candidateEntry(item) {
    if (item.pdfSource) return item.pdfSource;
    const { sourceStart: start, sourceEnd: end, font } = item;
    item.id ||= `${font ? 'font:' : ''}${start}:${end}`;
    const entry = this.entry(start, end, true, font ? item.text : undefined);
    if (font) item.text = entry.text;
    if (item.pdfRange) entry.pdfRange = item.pdfRange;
    entry.difference = item.comparison || font && { html: entry.text, pdf: entry.text, fonts: [font] };
    return item.pdfSource = entry;
  }
  fontRuns(start = 0, end = this.raw.length, nodes = false, source) {
    if (nodes && this.parts) {
      const first = Math.min(this.parts.length - 1, lowerBound(this.parts, start + 1, part => part.end));
      const last = start === end ? first : lowerBound(this.parts, end, part => part.end);
      return this.parts.slice(first, last + 1);
    }
    const runs = [], pages = this.parts ? [this] : this.pages || [];
    for (let i = this.parts ? 0 : lowerBound(pages, start + 1, page => page.end); i < pages.length; i++) {
      const page = pages[i], { parts } = page;
      if (page !== this && page.start >= end) break;
      if (nodes) { runs.push(...parts); continue; }
      const layer = page !== this && !parts[0]?.font && source?.prepared?.pages.find(view => source.connections.get(view)?.entry === page);
      const offset = layer ? page.start : 0, spans = layer ? layer.fontRuns(start - offset, end - offset) : parts;
      for (let at = lowerBound(spans, start - offset + 1, part => part.end); spans[at]?.start < end - offset; at++) {
        const part = spans[at], a = Math.max(start, part.start + offset), b = Math.min(end, part.end + offset);
        if (a >= b || !this.raw.slice(a, b).trim()) continue;
        const style = layer ? part : part.font || { name: '', italic: null, bold: null }, last = runs.at(-1);
        if (last && sameStyle(last, style) && !this.raw.slice(last.end, a).trim()) last.end = b;
        else runs.push({ ...style, start: a, end: b });
      }
    }
    return runs;
  }
  fontEdits(start, end, font) {
    while (start < end && /\s/u.test(this.raw[start])) start++;
    while (end > start && /\s/u.test(this.raw[end - 1])) end--;
    if (start >= end) return [];
    const styles = this.formats.slice(start, end), keys = fontKeys.filter(key => typeof font[key] === 'boolean'
      && styles.some((style, i) => !/\s/u.test(this.raw[start + i])
        && (style[key] !== font[key] || !font[key] && style.tags?.some(tag => typeof tag[key] === 'boolean'))));
    if (!keys.length) return [];
    const { source, raw, formats } = this, tags = new Set();
    for (const style of new Set(styles)) for (const tag of style.tags || [])
      if (keys.some(key => typeof tag[key] === 'boolean')) tags.add(tag);
    let a = this.starts[start], b = this.ends[end - 1], left = '', right = '';
    // Move a plain neighboring tag across the selection, preserving its spelling.
    if (!tags.size && keys.length === 1 && font[keys[0]]) {
      const plain = keys[0] === 'italic' ? /^<(i|em)>$/i : /^<(b|strong)>$/i;
      let i = start - 1, j = end;
      while (/[^\S\r\n]/u.test(raw[i] || '')) i--;
      while (/[^\S\r\n]/u.test(raw[j] || '')) j++;
      const space = /^[^\S\r\n]*$/u;
      const before = formats[i]?.tags?.findLast(t => t.rawEnd <= start && plain.test(t.open) && space.test(source.slice(t.closeEnd, a)));
      const after = formats[j]?.tags?.findLast(t => t.rawStart >= end && t.closing && plain.test(t.open) && space.test(source.slice(b, t.start)));
      if (before || after) {
        const join = after && (!before || before.open === after.open);
        const text = (before ? '' : after.open) + source.slice(before?.closeEnd ?? a, join ? after.start : b) + (join ? '' : before.closing);
        const start = before?.fontCloseStart ?? a, end = join ? after.openEnd : b;
        return [{ start, end, expected: source.slice(start, end), text }];
      }
    }
    const bold = font.bold && keys.includes('bold'), italic = font.italic && keys.includes('italic');
    const boundaries = [[b, b, (italic ? '</i>' : '') + (bold ? '</b>' : '')], [a, a, (bold ? '<b>' : '') + (italic ? '<i>' : '')]];
    for (const tag of tags) {
      if (tag.fontCloseStart === undefined || !['i', 'em', 'b', 'strong', 'span'].includes(tag.name)) return [];
      if (!this.raw.slice(tag.rawStart, start).trim()) a = Math.min(a, tag.start);
      if (!this.raw.slice(end, tag.rawEnd).trim()) b = Math.max(b, tag.closeEnd);
      boundaries.push([tag.start, tag.openEnd, '', tag.closing], [tag.fontCloseStart, tag.closeEnd, '', tag.open]);
    }
    let cursor = a, text = '';
    for (const [from, to, replacement, opposite] of boundaries.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
      if (from < a) left = opposite + left;
      else if (to > b) right = opposite + right;
      else if (from >= cursor) { text += source.slice(cursor, from) + replacement; cursor = to; }
    }
    const from = left ? source.slice(0, a).trimEnd().length : a;
    if (right) b = source.length - source.slice(b).trimStart().length;
    return [{ start: from, end: b, expected: source.slice(from, b), text: left + source.slice(from, a) + text + source.slice(cursor, b) + right }];
  }
  sourceSegments(start, end, includeWhitespace = false, index = this) {
    const segments = [];
    for (let at = start; at < end; at++) {
      const a = index.starts[at], b = index.ends[at], text = index.source?.slice(a, b), last = segments.at(-1);
      if (/^</.test(text) || !includeWhitespace && /^\s*$/.test(text)) continue;
      if (last && a <= last.end) last.end = Math.max(last.end, b);
      else segments.push({ start: a, end: b });
    }
    if (segments.length) return segments;
    let offset = index.starts[start] ?? index.ends[start - 1] ?? 0;
    const body = index.tags?.pairs.find(tag => tag.name === 'body');
    if (body) offset = Math.max(body.openEnd, Math.min(body.closeStart, offset));
    return [{ start: offset, end: offset }];
  }
  textEdits(start, end, replacement) {
    if (!validRange(this.raw, start, end) || typeof replacement !== 'string') throw new Error(t`无效的可见文字替换范围`);
    const segments = this.sourceSegments(start, end, !/[\r\n]/u.test(this.raw.slice(start, end)));
    const text = replacement.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return segments.map(({ start, end }, i) => ({ start, end, text: i ? '' : text, expected: this.source.slice(start, end) }));
  }
  mergeFontEdits(edits, formats, documentModel) {
    if (!formats.some(f => edits.some(e => f.start < e.end && e.start < f.end))) return edits.concat(formats);
    // Keep escaped replacements and remap their segments across moved tags.
    const draft = new window.MewEditorCore.DocumentModel({ text: documentModel.applyEdits(formats).source });
    const index = draft.parse(this.document), remapped = [];
    for (const { start, end, text } of edits) {
      const segments = this.sourceSegments(lowerBound(this.starts, start), lowerBound(this.starts, end), true, index);
      for (const segment of segments) remapped.push({ ...segment, text: segment === segments[0] ? text : '' });
    }
    const { source } = draft.applyEdits(remapped), { start, oldEnd, newEnd } = changedRange(this.source, source);
    return [{ start, end: oldEnd, text: source.slice(start, newEnd) }];
  }
  // Fill the replacement plan and return its grouping key. Selected batches already have a group.
  candidateEdits(candidate, option, changes) {
    const { sourceStart: start, sourceEnd: end, missing, font, comparison } = candidate, { raw, starts, ends } = this;
    if (missing) { option.edits = []; return candidate; }
    if (!option.edits) {
      if (font) option.edits = this.fontEdits(start, end, font);
      else if (changes) {
        option.edits = [];
        for (const part of changes) option.edits.push(...this.textEdits(start + part.start, start + part.end, part.pdf));
      } else option.edits = starts[start] < ends[start - 1] || starts[end] < ends[end - 1] ? [] : this.textEdits(start, end, comparison.pdf);
    }
    if (changes || candidate.pdfSource.index !== this || !validRange(raw, start, end)) return candidate;
    wordBefore.lastIndex = start; wordAfter.lastIndex = end;
    let before = start - (wordBefore.exec(raw)?.[1].length || 0), after = end + (wordAfter.exec(raw)?.[0].length || 0);
    // Stop at markup between adjacent visible characters.
    for (let i = start; i > before; i--) if (starts[i] > ends[i - 1]) { before = i; break; }
    for (let i = end; i < after; i++) if (starts[i] > ends[i - 1]) { after = i; break; }
    const offset = starts[before] ?? this.source.length;
    if (!font) option.range = { start: offset, end: after > before ? ends[after - 1] : offset };
    let prefix = raw.slice(before, start), suffix = raw.slice(end, after);
    if (!/^../su.test(raw.slice(before, after)) && !/^../su.test(prefix + (comparison?.pdf ?? candidate.text ?? '') + suffix)) {
      if (font) return candidate;
      neighborBefore.lastIndex = start; neighborAfter.lastIndex = end;
      prefix = neighborBefore.exec(raw)?.[1] || '';
      suffix = neighborAfter.exec(raw)?.[0] || '';
      // Ignore one outer punctuation mark in the visible context across tags.
      if (!/\p{P}$/u.test(suffix)) prefix = prefix.replace(/^\p{P}(?!\p{P})/u, '');
      else if (!/^\p{P}/u.test(prefix)) suffix = suffix.replace(/(?<!\p{P})\p{P}$/u, '');
      if (!prefix && !suffix) return candidate;
    }
    const change = font ? [candidate.text, candidate.htmlFont.italic, font.italic, candidate.htmlFont.bold, font.bold]
      : [comparison?.html, comparison?.pdf];
    return JSON.stringify([!!font, change, prefix, suffix]);
  }
  // A font publication changes the style projection, never the text edits or their anchors.
  getDifferences(pages = []) {
    const snapshot = this.connect(pages), { pairs, full, differences } = snapshot;
    if (differences && this.fontsCurrent) return differences;
    snapshot.fonts = snapshot.pages.map(fontContext);
    const fontSpans = this.fontSpans(pairs);
    if (differences) return snapshot.differences = { ...differences, fontSpans };
    const items = this.candidates(snapshot.pages, pairs), result = { index: this, connections: pairs, items, fontSpans, missing: items.missing };
    if (full?.pages?.some(p => p.breaks?.length)) result.passages = this.targetConnections(full).toSorted(byStart);
    return snapshot.differences = result;
  }
  fontSpans(pairs) {
    const spans = [];
    for (const pair of pairs) for (const part of this.compare(pair).fontItems)
      spans.push({ sourceStart: pair.start + part.start, sourceEnd: pair.start + part.end, font: part.font });
    return spans.sort(sourceOrder);
  }
  inherit(previous) {
    if (this.change) return;
    this.change = changedRange(previous.raw, this.raw);
    const { start, oldEnd, newEnd } = this.change;
    const shift = (a, b) => b <= start ? 0 : a >= oldEnd ? newEnd - oldEnd : null;
    for (const page of new Set([this.#fullIndex, ...(this.environment.getTargets?.() || [])])) {
      if (!page) continue;
      const reverse = page.targetConnections(previous).flatMap(item => this.#inheritPair(previous, item, shift, true));
      if (reverse.length) page.connections.set(this, { ranges: reverse });
      const state = previous.connections.get(page), pairs = previous.targetConnections(page);
      const ranges = pairs.flatMap(item => this.#inheritPair(previous, item, shift));
      if (!ranges.length) continue;
      const prepared = state.prepared && state.scope && ranges.length === pairs.length &&
        (shift(state.scope.start, state.scope.end) !== null || covers(state.scope, start, oldEnd));
      this.connections.set(page, prepared ? { prepared, ranges, preparedRanges: ranges, scope: connectionBounds(ranges) } : { ranges });
    }
  }
  #inheritPair(previous, item, shift, reverse = false) {
    const delta = reverse ? shift(item.targetStart, item.targetEnd) : shift(item.start, item.end);
    const { start, oldEnd, newEnd } = this.change;
    if (delta === null || !reverse && start === oldEnd && item.start < start && item.end === start) {
      if (reverse || !covers(item, start, oldEnd)) return noConnections;
      const last = previous.compare(item, true).parts.findLast(part => part.pdf.trim());
      const end = (last && item.start + last.end >= oldEnd ? item.start + last.end : item.end) + newEnd - oldEnd;
      return this.remember(item.start, end, item.target, item.targetStart, item.targetEnd) || noConnections;
    }
    const kept = item.copy(this, delta, reverse);
    kept.rejectedNext = undefined;
    if (reverse || !kept.editorDiff?.fontContext || kept.comparisonVersion !== previous.textVersion || !this.formats) return kept;
    for (let i = item.start; i < item.end; i++) {
      const old = previous.formats[i], style = this.formats[i + delta];
      if (i > item.start && (style === this.formats[i + delta - 1]) !== (old === previous.formats[i - 1])) return kept;
      if (!sameStyle(style, old) || style.definition?.open !== old.definition?.open) return kept;
    }
    kept.comparisonVersion = this.textVersion;
    return kept;
  }
  connect(pages = []) {
    if (!Array.isArray(pages)) return this.#connectPage(pages);
    const prior = this.prepared?.pdf === this.pdf ? this.prepared : null;
    const full = this.#fullIndex || pages.find(page => page?.sourcePages) || prior?.full;
    const targets = new Set([full, ...pages, ...(this.environment.getTargets?.() || [])].filter(Boolean));
    if (prior?.full === full && prior?.pages?.length === targets.size &&
      prior.pages.every(page => targets.has(page) && this.connections.get(page)?.prepared)) return prior;
    if (full && !full.sourcePages) full.#connectPage(this);
    for (const page of targets) this.#connectPage(page, full);
    const views = [...targets];
    return this.prepared = { pdf: this.pdf, full, pages: views, pairs: this.targetConnections(views) };
  }
  #connectPage(page, full = page.layer && (this.#fullIndex || this.prepared?.full)) {
    const previous = this.connections.get(page);
    if (previous?.prepared && (!page.layer || previous.full === full)) return previous.scope;
    const entry = matchingPage(full, page);
    if (entry) {
      const scope = this.#connectPage(full);
      this.connections.set(page, { full, entry, scope, prepared: true, preparedRanges: noConnections });
      return scope;
    }
    const state = previous && !previous.entry ? previous : {};
    this.connections.set(page, state);
    const pageEnd = page.raw.length, partial = page.layer && this.environment.getSourcePages?.()?.length > 1;
    const horizontal = page.horizontal || page.pages?.some(p => p.horizontal);
    // A page turn can split a word. Close a trailing footnote or column before the next page.
    const breaks = page.pages ? [] : (page.layer || horizontal) && page.breaks;
    if (page.pages) for (const [i, part] of page.pages.entries()) if (part.breaks?.length) {
      breaks.push(...part.breaks);
      if (page.pages[i + 1]) breaks.push(page.pages[i + 1].start);
    }
    const layout = !!breaks?.length;
    for (const pair of page.targetConnections(this, false))
      this.remember(pair.targetStart, pair.targetEnd, page, pair.start, pair.end, { connection: pair, reverse: true });

    let covered = state.ranges?.some(pair => !pair.targetStart && pair.targetEnd === pageEnd);
    if (!covered && !partial && (page.sourcePages || page.layer))
      covered = this.remember(0, this.raw.length, page, 0, pageEnd, { recover: true, layout });
    if (!covered && !layout) {
      const [hit, duplicate] = this.matches([page.raw], undefined, { limit: 2 });
      if (hit && !duplicate) covered = this.remember(hit.start, hit.end, page, 0, pageEnd);
    }
    if (!covered) this.#alignPage(page, state, [0, ...(breaks || []), pageEnd], horizontal, !layout && !partial);
    const ranges = state.ranges || noConnections;
    return Object.assign(state, { prepared: true, full: page.layer && full, preparedRanges: ranges, scope: connectionBounds(ranges) }).scope;
  }
  #alignPage(page, state, blocks, horizontal, ordered) {
    const sourceBegin = this.raw.length - this.raw.trimStart().length, recover = !!(page.layer || page.sourcePages);
    const pdf = page.normalized, html = this.normalized, word = blocks.length > 2 ? null : undefined;
    let previous;
    for (const range of this.matches([pdf.text], html, { page, blocks, contextual: horizontal, align: true })) {
      // Later blocks may repeat a passage already aligned on an earlier page.
      if (confirmed(state.ranges, Math.max(sourceBegin, html.starts[range.start]), html.ends[range.end - 1])) continue;
      const { block, begin, stop } = range, text = pdf.text.slice(begin, stop);
      const [pdfStart, htmlStart] = extendPageRange(text, html.text, range.at - begin, range.start, -1, false, word);
      const [pdfStop, htmlStop] = extendPageRange(text, html.text, range.targetEnd - begin, range.end, 1, false, word);
      let start = html.starts[htmlStart], end = html.ends[htmlStop - 1];
      let targetStart = pdf.starts[begin + pdfStart], targetEnd = pdf.ends[begin + pdfStop - 1];
      // An extension across a paragraph boundary must agree beyond the first token.
      const h = lineStart(this.raw, end), p = lineStart(page.raw, targetEnd);
      if (page.sourcePages?.length > 1 && h > html.starts[range.end - 1] && p > pdf.starts[range.targetEnd - 1]
        && singleWord(this.raw.slice(h, end)) && singleWord(page.raw.slice(p, targetEnd)))
        [end, targetEnd] = [html.ends[lowerBound(html.starts, h - 1) - 1], pdf.ends[lowerBound(pdf.starts, p - 1) - 1]];
      // Complete the two margins only when the line itself confirms the extension.
      const left = lineStart(this.raw, start), top = Math.max(blocks[block], lineStart(page.raw, targetStart));
      const right = lineEnd(this.raw, end), bottom = Math.min(blocks[block + 1], lineEnd(page.raw, targetEnd));
      const prefix = this.raw.slice(left, start), suffix = this.raw.slice(end, right).trimEnd();
      const before = page.raw.slice(top, targetStart), after = page.raw.slice(targetEnd, bottom).trimEnd();
      const from = previous?.end ?? sourceBegin, at = previous?.targetEnd ?? 0;
      const label = recover && singleWord(prefix) && (singleWord(before) || /\d/u.test(prefix) && /^\d(?:\s+\d)+$/u.test(before.trim()));
      if ((!previous || left >= from && top >= at) && prefix.trim() && before.trim()
        && (label || before.startsWith(prefix) || alignedText(prefix, before)))
        [start, targetStart] = [left, top];
      if (suffix && after) {
        const last = after.split(/\s+/u).at(-1), at = suffix.indexOf(last);
        const margin = at >= 0 && /\s/u.test(suffix[at + last.length]) ? suffix.slice(0, at + last.length) : suffix;
        if (singleWord(margin) && singleWord(after) || alignedText(margin, after)
          || h === start && p === targetStart && alignedText(this.raw.slice(h, end + margin.length), page.raw.slice(p, bottom)))
          [end, targetEnd] = [end + margin.length, targetEnd + after.length];
      }
      // A gap starting at a layout break needs matching text as well as both anchors.
      const bounded = !ordered && previous && at === blocks[block];
      const gap = (bounded || ordered && (previous || page.sourcePages)) && from < start && at < targetStart
        && this.remember(from, start, page, at, targetStart, bounded ? { bounded } : { recover });
      const next = this.remember(start, end, page, targetStart, targetEnd);
      if (next) next.recovered = undefined;
      if (!recover && gap === null && next) previous.rejectedNext = next;
      previous = next;
    }
    if (state.ranges?.some(pair => pair.recovered))
      state.ranges = state.ranges.filter(pair => !pair.recovered || !confirmed(state.ranges, pair.start, pair.end));
    if (ordered && page.sourcePages && previous) {
      const ranges = state.ranges.filter(pair => !pair.recovered).sort(byStart);
      const [start, end] = connectionGaps(ranges, previous.end, this.raw.trimEnd().length).next().value || [];
      if (start < end) this.remember(start, end, page, previous.targetEnd, page.raw.trimEnd().length, { recover });
    }
    if (state.ranges || page.sourcePages) this.#recoverPageGaps(page, state, blocks, sourceBegin);
  }
  #recoverPageGaps(page, state, blocks, sourceBegin) {
    // Resolve whole gaps first. A successful search consumes both sides.
    let pending = [];
    for (const [from, end] of connectionGaps((state.ranges || noConnections).toSorted(byStart), sourceBegin, this.raw.length)) {
      const entry = this.entry(from, end, false);
      if (!significantText(entry.text)) continue;
      const hit = page.search(entry), lines = blocks.length > 2 || page.sourcePages ? [...gapLines(this.raw, from, end)] : noConnections;
      // A fuzzy selection can bridge partial words. Complete lines must compete for free spans.
      if (hit && hit.start < hit.end && (!hit.approximate || !lines.length)
        && !state.ranges?.some(pair => overlaps(pair, hit.start, hit.end, reverseRangeKeys))
        && this.remember(from, end, page, hit)) continue;
      pending.push(...lines);
    }

    if (!pending.length) return;
    for (const exact of [true, false]) {
      const ordered = (state.ranges || noConnections).toSorted((a, b) => a.targetStart - b.targetStart);
      const free = [], proposals = [], retry = [];
      let first = 0;
      for (let i = 1; i < blocks.length; i++) {
        const start = blocks[i - 1], end = blocks[i];
        while (ordered[first]?.targetEnd <= start) first++;
        for (const [a, b, left] of connectionGaps(ordered, start, end, true, first)) {
          if (exact) free.push({ ...compact(normalizedRange(page, a, b)), left });
          else free.push(...gapLines(page.raw, a, b, false));
        }
      }

      for (const line of pending) {
        const { start, end, text } = line, matches = [];
        if (state.ranges?.some(pair => overlaps(pair, start, end))) continue;
        if (!exact) for (const candidate of free) {
          const diff = alignedText(text, candidate.text);
          if (diff) matches.push({ start: candidate.start, end: candidate.end, score: diff.distance });
        }
        else for (const needle of [text, line.body]) {
          if (!needle || matches.length) break;
          for (const view of free) for (const hit of findMatches(page, [needle], view, { wholeWords: false })) {
            if (/\S/u.test(page.raw[hit.start - 1] || '') || /\S/u.test(page.raw[hit.end] || '')) continue;
            const label = needle !== text && /\S+\s*$/u.exec(page.raw.slice(view.starts[0], hit.start));
            if (needle !== text && !label) continue;
            matches.push({ start: label ? hit.start - label[0].length : hit.start, end: hit.end, score: label ? 1 : 0, left: view.left });
          }
        }
        const [hit, next] = matches.sort((a, b) => a.score - b.score);
        if (!hit) retry.push(line);
        else if (hit.score !== next?.score) proposals.push({ start, end, hit });
      }
      for (const { start, end, hit } of proposals) {
        if (proposals.some(({ hit: other }) => other !== hit && other.score <= hit.score && overlaps(other, hit.start, hit.end))) continue;
        // A confirmed neighbour can also bound a damaged prefix.
        const left = hit.left;
        if (left && left.end < start && !state.ranges.some(p =>
          overlaps(p, left.end, start) || overlaps(p, left.targetEnd, hit.start, reverseRangeKeys))) {
          const diff = alignedText(this.raw.slice(left.end, end), page.raw.slice(left.targetEnd, hit.end));
          if (diff?.parts.some(p => !p.changed && p.end <= start - left.end && significantText(p.html))
            && this.remember(left.end, end, page, left.targetEnd, hit.end)) continue;
        }
        this.remember(start, end, page, hit);
      }
      if (!retry.length) return;
      pending = retry;
    }
  }
  get livePairs() { return this.targetConnections(this.prepared?.pages || [], false); }
  compare(connection, textOnly = false) {
    let diff = connection.editorDiff ??= textDiff(connection.html, connection.pdf, true, Infinity, true);
    if (textOnly) return diff;
    const { target, start: base, targetStart: targetBase } = connection, version = this.textVersion;
    const context = diff.fontContext, views = target?.pages && this.prepared?.fonts;
    if (context && connection.comparisonVersion === version && sameFonts(target, context) && context.views === views) return diff;
    // A migrated text diff can be shared while its HTML formats have diverged.
    if (context && connection.comparisonVersion !== version)
      diff = connection.editorDiff = new diffIndex(diff.html, diff.pdf, diff.start, diff.targetStart, diff.changed, diff);
    const runs = this.formats && target?.fontRuns(targetBase, connection.targetEnd, false, this), fonts = diff.fontItems = [];
    let first = 0;
    for (const part of runs?.length ? diff.parts : noConnections) {
      const start = base + part.start, left = targetBase + part.targetStart, right = targetBase + part.targetEnd;
      const min = left + Number(left < right), limit = right + Number(left === right);
      while (runs[first]?.end < min) first++;
      for (let i = first; runs[i]?.start < limit; i++) {
        let font = runs[i];
        if (part.changed) {
          font = { ...font, start: left, end: right };
          while (runs[++i]?.start < limit) for (const key of fontKeys) if (runs[i][key] !== font[key]) font[key] = null;
        }
        if (typeof font.bold !== 'boolean' && typeof font.italic !== 'boolean') continue;
        const end = part.changed ? base + part.end : start + Math.min(right, font.end) - left;
        for (let at = start + Math.max(0, font.start - left), stop; at < end; at = stop) {
          const htmlFont = this.formats[at];
          stop = at + 1;
          while (stop < end && this.formats[stop] === htmlFont) stop++;
          if (!htmlFont || !fontKeys.some(key => typeof font[key] === 'boolean' && font[key] !== htmlFont[key])) continue;
          const text = this.raw.slice(at, stop).trimStart(), from = stop - text.length - base;
          if (text) fonts.push({ start: from, end: from + text.trimEnd().length, font });
        }
      }
    }
    connection.comparisonVersion = version;
    Object.defineProperty(diff, 'fontContext', { configurable: true, value: { ...fontContext(target), views } });
    return diff;
  }
  remember(start, end, target, targetStart, targetEnd, alignment) {
    if (targetStart && typeof targetStart === 'object')
      [targetStart, targetEnd, alignment] = [targetStart.start, targetStart.end, targetEnd];
    if (start > end || targetStart > targetEnd) return null;
    const state = this.connections.get(target) || {}, ranges = state.ranges || [];
    const at = ranges.findIndex(item => item.start === start && item.end === end), existing = ranges[at];
    if (existing && existing.targetStart === targetStart && existing.targetEnd === targetEnd) return existing;
    const { connection: aligned, extend, recover, reverse, bounded } = alignment || {};
    const left = normalizedRange(this, start, end), right = normalizedRange(target, targetStart, targetEnd);
    const html = left.text, pdf = right.text;
    if (!aligned && !html && !pdf) return null;
    const ordered = recover && !targetStart && wordDiff(html, pdf), parts = ordered?.parts;
    const path = aligned || alignedText(html, pdf, recover && targetStart ? Infinity : 128, !recover && !bounded, ordered);
    // Unmatched tails or shifted word boundaries need the layout search.
    if (alignment?.layout && (!path || path.parts.at(-1)?.changed ||
      path.parts.some(p => p.changed && p.start && /\s/u.test(p.html + p.pdf)))) return null;
    if (!path) {
      if (!recover) return null;
      for (const part of parts || wordDiff(html, pdf).parts) {
        if (!part.html.trim() || !part.pdf.trim() || part.changed && !alignedText(part.html, part.pdf)) continue;
        const [b, y] = extendPageRange(html, pdf, part.end, part.targetEnd, 1, false, /^\S\S$/u);
        const kept = this.remember(left.starts[part.start], left.ends[b - 1], target, right.starts[part.targetStart], right.ends[y - 1]);
        if (kept) kept.recovered = true;
      }
      return null;
    }
    // A whole-group diff must reach the final page. Otherwise let the anchors bound it.
    if (recover && right === target.normalized && target.pages?.length > 1) {
      const last = path.parts.findLast(unchangedWord);
      if (last && right.ends[last.targetEnd - 1] <= target.pages.at(-1).start) return null;
    }
    const pair = extend || new diffIndex().between(this, start, end, target, targetStart, targetEnd);
    if (extend) {
      pair.append(this.raw.slice(pair.end, end), target.raw.slice(pair.targetEnd, targetEnd), end, targetEnd);
      pair.changed = pair.html !== pair.pdf;
      pair.rejectedNext = pair.recovered = undefined;
    }
    pair.distance = path.distance;
    pair.spans = aligned ? path.spans : path.parts;
    pair.reversedSpans = !!aligned && !!path.reversedSpans !== !!reverse;
    pair.editorDiff = !aligned && html === pair.html && pdf === pair.pdf ? path : rawAlignment(pair, left, right);
    // Selection lookups can add a mapping without altering the published review.
    const live = state.ranges = ranges === state.preparedRanges ? ranges.slice() : ranges;
    if (existing) live.splice(at, 1);
    const prior = extend ? live.indexOf(extend) : -1;
    if (prior >= 0) live.splice(prior, 1);
    live.unshift(pair);
    if (live.length > Math.max(16, this.raw.length)) live.pop();
    this.connections.set(target, state);
    return pair;
  }
  range(target, start, end, reverse = false, connection, marked = false) {
    if (start > end) return null;
    // Text layers are views of the document. Translate offsets without rediffing a clipped pair.
    if (!connection && target.normalized && (target.layer || !this.connections.has(target))) this.#connectPage(target);
    const { full, entry, ranges = noConnections } = this.connections.get(target) || {};
    if (entry) {
      if (reverse) return this.range(full, start + entry.start, end + entry.start, true, connection, marked);
      const hit = this.range(full, start, end, false, connection, marked);
      return hit && covers(entry, hit.start, hit.end)
        ? { ...hit, start: hit.start - entry.start, end: hit.end - entry.start } : null;
    }
    const keys = reverse ? reverseRangeKeys : forwardRangeKeys, [begin, stop, mappedBegin] = keys;
    connection ||= start < end && ranges.find(item => covers(item, start, end, keys));
    const connections = connection ? [connection] : ranges.toSorted((a, b) => a[begin] - b[begin]);
    if (!connection && start < end) for (let i = 1; i < connections.length; i++) {
      const a = connections[i - 1], b = connections[i];
      if (a.rejectedNext === b || a[stop] >= end || b[begin] <= Math.max(start, a[stop])) continue;
      const htmlGap = b.start - a.end, pdfGap = b.targetStart - a.targetEnd;
      if (htmlGap < 0 || pdfGap < 0 || Math.max(htmlGap, pdfGap) > 2048) continue;
      const gap = this.remember(a.end, b.start, target, a.targetEnd, b.targetStart);
      if (gap) connections.splice(i++, 0, gap);
      else a.rejectedNext = b;
    }
    let first = Infinity, last = -1, covered = start;
    for (const item of connections) {
      if (!connection && !(start === end ? covers(item, start, end, keys) : overlaps(item, start, end, keys))) continue;
      const diff = this.compare(item, true);
      if (item[begin] > covered) return null;
      covered = Math.max(covered, item[stop]);
      const hit = mapDiffRange(diff, start - item[begin], end - item[begin], reverse, marked);
      if (!hit) continue;
      first = Math.min(first, item[mappedBegin] + hit.start);
      last = Math.max(last, item[mappedBegin] + hit.end);
      if (start === end || item[begin] === start && item[stop] === end) { connection = item; break; }
    }
    if (covered < end || last < first || last === first && reverse) return null;
    const source = (reverse ? target : this).raw.slice(start, end), destination = (reverse ? this : target).raw.slice(first, last);
    if (source === destination) return { start: first, end: last, connection, approximate: false };
    const edit = !reverse && this.items[lowerBound(this.items, start, item => item.sourceStart)];
    const marker = edit?.sourceStart === start && edit.pdfRange?.index === target && edit.pdfRange;
    if (marker && edit.sourceEnd === end && (marked || start === end))
      return { start: marker.start, end: marker.end, connection, approximate: true };
    // A separate insertion marker or running header must not swallow the following word.
    const prefix = destination.length - source.length;
    if (source && prefix > 0 && destination.endsWith(source) && (destination[prefix - 1] === '\n'
      || marker && edit.sourceEnd === start && marker.start === first && /\s/u.test(destination[prefix - 1])))
      return { start: last - source.length, end: last, connection, approximate: false };
    return { start: first, end: last, connection, approximate: significantText(source) !== significantText(destination) };
  }
  // Resolve either direction through the confirmed mapping and the same bounded search.
  locate(target, entry, reverse = false, scope, marked = false) {
    const mapped = !entry.range && this.range(target, entry.start, entry.end, reverse, undefined, marked);
    if (mapped || !entry.range && this.connections.get(target)?.entry) return mapped;
    const hit = entry.range || (reverse ? this : target).search(entry, scope);
    if (!hit || reverse && confirmed(this.connections.get(target)?.preparedRanges, hit.start, hit.end)) return null;
    return { ...hit, connection: reverse ? this.remember(hit.start, hit.end, target, entry.start, entry.end)
      : this.remember(entry.start, entry.end, target, hit) };
  }

  // Project the same PDF anchor used by the candidate and reverse selection.
  missingRange(target, start, end = start, record, page) {
    let ranges = this.items?.missingRanges;
    if (!ranges?.index) ranges = this.candidates([target], undefined, true).missingRanges;
    if (start === undefined || !ranges.index) return ranges;
    const range = record ?? ranges[lowerBound(ranges, start === end ? start : start + 1, part => part.end)];
    if (!record && (start === end ? range?.start > end : range?.start >= end)) return null;
    const anchor = range?.anchor;
    if (!anchor) return null;
    if (target === ranges.index && !page) return { ...anchor };
    page ??= matchingPage(ranges.index, target);
    if (!page) return null;
    if (anchor.start === anchor.end ? !covers(page, anchor.start, anchor.end) || anchor.endBias && anchor.start === page.start
      : !overlaps(anchor, page.start, page.end)) return null;
    return { ...anchor, start: Math.max(anchor.start, page.start) - page.start, end: Math.min(anchor.end, page.end) - page.start };
  }
  candidates(targets = this.prepared?.pages || [], pairs = this.targetConnections(targets), missingOnly = false) {
    const target = missingOnly ? targets[0] : targets.find(p => p?.sourcePages?.length) || pairs.find(p => p.target?.sourcePages?.length)?.target;
    const full = target?.layer && (this.prepared?.full || this.#fullIndex);
    const index = target?.layer ? matchingPage(full, target) && full : target;
    const items = [], ranges = Object.assign([], { index });
    Object.defineProperties(items, { missingRanges: { value: ranges }, missing: { value: [] } });
    if (target && !index) return items;
    if (!pairs.length) pairs = missingOnly ? this.targetConnections(index) : this.livePairs;
    const number = /^[^\p{L}\d]*(\d+)[^\p{L}\d]*$/u, readings = [];
    for (const pair of pairs) {
      const page = pair.target, base = !index || page === index || page?.layer && !index.pages?.length ? 0 : matchingPage(index, page)?.start;
      readings.push({ pair, rank: readings.length, start: pair.start, end: pair.end, targetStart: base + pair.targetStart, targetEnd: base + pair.targetEnd });
    }
    const ordered = readings.toSorted(byStart);
    let covered = 0;
    for (const row of ordered) row.reviewEnd = covered = Math.max(covered, row.end);
    for (const { pair, rank, targetStart } of readings) {
      const diff = this.compare(pair, true), changes = diff.reviewRanges;
      if (!changes.length) continue;
      const firstWord = diff.parts.find(unchangedWord), lastWord = diff.parts.findLast(unchangedWord);
      review: for (let i = 0; i < changes.length; i++) {
        const part = changes[i];
        while (changes[i + 1]?.start === part.start || changes[i].pdf && changes[i + 1]?.pdf
          && changes[i + 1].targetStart === changes[i].targetEnd && /^ +$/u.test(diff.html?.slice(changes[i].end, changes[i + 1].start))) i++;
        const html = diff.html?.slice(part.start, changes[i].end) ?? part.html;
        const pdf = diff.pdf?.slice(part.targetStart, changes[i].targetEnd) ?? part.pdf;
        const left = number.exec(html), right = number.exec(pdf), comparison = left && right ? { html: left[1], pdf: right[1] } : { html, pdf };
        const start = pair.start + part.start + html.indexOf(comparison.html), end = start + comparison.html.length;
        const missing = Number.isFinite(targetStart) && !pdf.trim() && (!firstWord || changes[i].end <= firstWord.start || part.start >= lastWord.end)
          && /[\p{L}\p{N}]/u.test(html) && !joinsWord(this.raw, start) && !joinsWord(this.raw, end);
        if (missing ? !index : missingOnly) continue;
        if (ordered.length > 1) for (let j = lowerBound(ordered, start, row => row.reviewEnd); j < ordered.length; j++) {
          const other = ordered[j];
          if (other.start > start) break;
          if (other.pair === pair || other.end < end || other.end === start && other.start !== start) continue;
          if (!missing && other.rank < rank || significantText(comparison.html)
            && this.range(other.pair.target, start, end, false, other.pair)?.approximate === false) continue review;
        }
        const at = pair.targetStart + part.targetStart + pdf.indexOf(comparison.pdf);
        if (missing) {
          const before = part.start >= lastWord?.end && diff.parts.findLast(pairedText);
          const point = targetStart + (before ? before.targetEdge : part.targetStart);
          ranges.push(new diffIndex(html, '', start, point).markMissing(!!part.targetStart));
        } else this.#addCandidate(items, start, end, comparison, { index: pair.target, start: at, end: at + comparison.pdf.length });
      }
    }
    if (!index) return items;
    const prepared = this.connections.get(target)?.prepared;
    if (missingOnly || prepared || pairs.some(pair => pair.target === target && pair.recovered)) {
      const begin = this.raw.length - this.raw.trimStart().length, end = this.raw.trimEnd().length;
      const mapped = ordered.filter(row => Number.isFinite(row.targetStart));
      for (const [a, b, left, right] of connectionGaps(mapped, begin, end)) {
        const html = this.raw.slice(a, b);
        if (!significantText(html)) continue;
        const hit = prepared && this.range(target, a, b, false, undefined, true);
        if (hit && !hit.approximate && /[\p{L}\p{N}]/u.test(target.raw.slice(hit.start, hit.end))) continue;
        // A gap may contain an intact PDF suffix or prefix (e.g. dot leaders before an amount).
        const pair = hit?.connection, diff = pair?.start === a && pair.end === b && pair.editorDiff;
        if (diff && diff.pdf.trim() && diff.parts.every(part => !part.changed || !part.pdf.trim())) {
          for (const part of diff.reviewRanges)
            ranges.push(new diffIndex(part.html, '', a + part.start, pair.targetStart + part.targetStart).markMissing(!!part.targetStart));
        } else ranges.push(this.#gapDifference(index, a, html, left, right, mapped));
      }
    }
    ranges.sort(byStart);
    if (!missingOnly) for (const range of ranges) this.#addCandidate(items, range.start, range.end, range);
    return items;
  }
  #addCandidate(items, sourceStart, sourceEnd, comparison, pdfRange) {
    const at = lowerBound(items, sourceStart, item => item.sourceStart), next = items[at];
    if (items[at - 1]?.sourceEnd > sourceStart || next && (sourceStart === sourceEnd ? next.sourceStart === sourceStart
      : next.sourceStart < sourceEnd && next.sourceEnd > sourceStart)) return;
    const item = { sourceStart, sourceEnd, comparison: pdfRange ? textDiff(comparison.html, comparison.pdf, true) : comparison };
    if (pdfRange) item.pdfRange = pdfRange;
    else { item.missing = true; items.missing.push(item); }
    this.candidateEntry(item);
    items.splice(at, 0, item);
  }
  #gapDifference(index, start, html, left, right, mapped) {
    const before = left?.pair.editorDiff.parts.findLast(pairedText), after = right?.pair.editorDiff.parts.find(pairedText);
    const { raw } = index, a = before ? left.targetStart + before.targetEdge : 0, b = after ? right.targetStart + after.targetStart : raw.length;
    const point = before ? a : after ? raw.search(/\S/u) : undefined;
    const range = new diffIndex(html, '', start, point).markMissing(before ? true : after ? false : undefined);
    if (a < b) {
      const [match, duplicate] = index.matches([html], normalizedRange(index, a, b), { limit: 2 });
      let hit = duplicate ? null : match;
      if (!hit && before && after && this.raw.slice(left.start + before.sourceEdge, right.start + after.start).trim() === html.trim()) {
        const text = raw.slice(a, b);
        if (text.trim() && significantText(text).length <= 2 * significantText(html).length)
          hit = { start: b - text.trimStart().length, end: a + text.trimEnd().length };
      }
      if (hit && !mapped.some(pair => overlaps(pair, hit.start, hit.end, reverseRangeKeys))) range.anchor = hit;
    }
    return range;
  }
  #selectionCandidates(selection, { changes, anchors = this.items }) {
    if (!anchors || !changes.length) return [selection];
    const { comparison: { html }, sourceStart: start } = selection;
    const matches = [], [{ html: needle, start: offset }] = changes;
    for (const anchor of anchors) {
      if (anchor.missing) continue;
      const text = anchor.comparison.html;
      candidate: for (let at = text.indexOf(needle); at >= 0; at = needle ? text.indexOf(needle, at + 1) : -1) {
        const start = anchor.sourceStart + at - offset, end = start + html.length;
        if (start < 0 || start === selection.sourceStart || !this.raw.startsWith(html, start)) continue;
        let matched = 0;
        for (const i of this.differencesIn(start, end)) {
          const item = this.items[i], base = item.sourceStart - start;
          if (item.missing) continue candidate;
          for (const part of item.comparison.reviewRanges) {
            const from = base + part.start, left = Math.max(0, -from), right = Math.min(part.html.length, html.length - from);
            if (left > right) continue;
            const pdf = !left && right === part.html.length ? part.pdf : part.html.length === part.pdf.length ? part.pdf.slice(left, right) : null;
            const expected = changes[matched++];
            if (expected?.start !== from + left || expected.end !== from + right || expected.pdf !== pdf) continue candidate;
          }
        }
        if (matched === changes.length) matches.push({ ...selection, sourceStart: start, sourceEnd: end, queueRange: undefined });
      }
    }
    matches.splice(lowerBound(matches, start, item => item.sourceStart), 0, selection);
    return matches;
  }
  reviewCandidates(data, options, styles) {
    if (data.selection) return this.#selectionCandidates(data.selection, options);
    const { targets, connections, text = data.enabled ?? true } = options, shared = targets || connections ? undefined : data.shared;
    const pairs = connections ?? (targets ? this.targetConnections(targets) : this.pairs);
    const source = text ? data.items ?? shared?.items ?? this.candidates(targets, pairs) : [];
    // A published comparison must stay free of UI state when the active styles change.
    const items = data.shared || source.missingRanges ? [] : source;
    if (items !== source) for (const item of source) items.push({ ...item });
    const fonts = options.fonts === true ? fontKeys : options.fonts ?? (shared && styles);
    if (options.changes || !this.formats || !fonts?.length) return items;
    const spans = shared?.fontSpans ?? this.fontSpans(pairs), disabled = fontKeys.filter(key => !fonts.includes(key));
    const ordered = source.missingRanges ? source : items.toSorted(sourceOrder);
    let last, previous, cursor = 0, missingAt = 0;
    for (const span of spans) {
      const { sourceStart, sourceEnd, font: pdfFont } = span;
      if (last?.sourceStart === sourceStart && last.sourceEnd === sourceEnd) continue;
      const htmlFont = this.formats[sourceStart];
      if (disabled.length && !fonts.some(key => typeof pdfFont[key] === 'boolean' && pdfFont[key] !== htmlFont[key])) continue;
      last = span;
      while (ordered[missingAt] && (!ordered[missingAt].missing || ordered[missingAt].sourceEnd <= sourceStart)) missingAt++;
      if (ordered[missingAt]?.sourceStart < sourceEnd) continue;
      const font = disabled.length ? { ...pdfFont } : pdfFont;
      for (const key of disabled) font[key] = null;
      const gap = previous && this.raw.slice(previous.sourceEnd, sourceStart);
      let joins = previous && sourceStart >= previous.sourceEnd && !/[\r\n]/.test(gap)
        && previous.htmlFont.tags === htmlFont.tags
        && fontKeys.every(key => previous.font[key] === font[key] && previous.htmlFont[key] === htmlFont[key]);
      if (joins && gap.trim()) {
        const mixed = /\s/u.test(gap) && /[\p{L}\p{N}]/u.test(gap);
        joins = !mixed && fontKeys.some(key => typeof font[key] === 'boolean' &&
          this.formats.slice(previous.sourceEnd, sourceStart).every((style, i) => /\s/u.test(gap[i]) || style && style[key] !== font[key]));
      }
      if (!joins) {
        while (ordered[cursor]?.sourceEnd < sourceStart) cursor++;
        items.push(previous = { sourceStart, font, pdfFont, htmlFont });
      }
      previous.sourceEnd = sourceEnd;
      previous.reviewStart = ordered[cursor]?.sourceStart <= sourceEnd ? ordered[cursor].sourceStart : previous.sourceStart;
    }
    return !previous ? items : items.sort((a, b) => (a.reviewStart ?? a.sourceStart) - (b.reviewStart ?? b.sourceStart)
      || Number(!!a.font) - Number(!!b.font));
  }
  matches(queries, haystack = this.normalized, options = {}) {
    if (!options.sample && !options.align) return findMatches(this, queries, haystack, options);
    const { page, blocks, contextual = false, align = false, wholeWords = this.options?.wholeWords,
      sample = blocks?.length > 2 ? contextual ? 12 : 16 : 24, step = align ? 8 : 0, anchors = align && !wholeWords } = options;
    const pdf = page?.normalized, connections = pdf && this.targetConnections(page, false);
    const matches = [], exact = { anchors, wholeWords, normalizedHits: true, limit: 2 };
    const passages = blocks ? blocks.length - 1 : queries.length;
    let stop = blocks ? lowerBound(pdf.starts, blocks[0]) : 0;
    for (let block = 0; block < passages; block++) {
      const passage = blocks ? pdf.text : queries[block], begin = blocks ? stop : 0;
      stop = blocks ? lowerBound(pdf.starts, blocks[block + 1]) : passage.length;
      const last = stop - sample, found = [], stride = step || Math.ceil((last - begin) / 4);
      for (let at = begin; at <= last; at = Math.min(last, at + stride)) {
        const query = [passage.slice(at, at + sample)], start = pdf?.starts[at], end = pdf?.ends[at + sample - 1];
        const pair = connections?.find(item => covers(item, start, end, reverseRangeKeys));
        let hit = pair && this.range(page, start, end, true, pair), duplicate;
        if (!hit || hit.approximate) [hit, duplicate] = findMatches(this, query, haystack, exact);
        else hit = { start: lowerBound(haystack.starts, hit.start), end: lowerBound(haystack.starts, hit.end) };
        if (duplicate) hit = contextual && findMatches(this, query, haystack, { ...exact, limit: Infinity,
          best: true, contextual, before: passage.slice(begin, at), after: passage.slice(at + sample, stop) });
        if (hit && (!duplicate || hit.score > 0) && significantText(query[0]))
          found.push({ at, targetEnd: at + sample, start: hit.start, end: hit.end, context: hit.score });
        if (at === last) break;
      }
      if (page && found.length === 1) {
        const only = found[0], text = only.context === undefined ? passage.slice(only.at, only.targetEnd) : passage.slice(begin, stop).trim();
        if (findMatches(page, [text], pdf, { anchors: true }).length > 1) continue;
      }
      if (!align) { matches.push(...found); continue; }

      let run;
      for (const [i, hit] of found.entries()) {
        const next = found.length === 1 ? hit : found[i + 1];
        if (!next || next !== hit && next.start <= hit.start) continue;
        const left = passage.slice(hit.at, next.targetEnd), right = haystack.text.slice(hit.start, next.end);
        const distance = left === right ? 0 : alignedText(left, right, page?.sourcePages ? 128 : 32)?.distance;
        if (distance === undefined) continue;
        if (!run || run.targetEnd < hit.at || run.end < hit.start || run.distance + distance > 128)
          matches.push(run = { block, begin, stop, at: hit.at, start: hit.start, distance: 0 });
        run.end = next.end; run.targetEnd = next.targetEnd; run.distance += distance;
      }
    }
    return matches;
  }
  search(entry, scope = null) {
    const haystack = scope ? normalizedRange(this, scope.start || 0, scope.end) : this.normalized;
    const before = normalized(entry.before).text.trim(), after = normalized(entry.after).text.trim();
    return this.matches([entry.text], haystack, { before, after, best: true }) || this.matches([significantText(entry.text)],
      compact(haystack), { before: significantText(before), after: significantText(after), best: true });
  }
  missingText({ start, end, text }) { return { html: text ?? this.raw.slice(start, end), pdf: '', missing: true }; }
  locateSource(chunks, reviewMissing = true) {
    const first = chunks[0], last = chunks.at(-1), { items } = this.getDifferences(chunks.map(chunk => chunk.index));
    const full = this.prepared.full || items.missingRanges?.index;
    const offset = ({ index }) => index === full ? 0 : (this.connections.get(index)?.entry || matchingPage(full, index))?.start;
    const start = offset(first) + first.start, end = offset(last) + last.end;
    const missing = reviewMissing && items.missingRanges?.filter(({ anchor }) => anchor && anchor.start < anchor.end && overlaps(anchor, start, end));
    if (missing?.length) {
      const [left] = missing, right = missing.at(-1), hit = { start: left.start, end: right.end };
      if (start < left.anchor.start) hit.start = this.range(full, start, start + 1, true)?.start ?? hit.start;
      if (end > right.anchor.end) hit.end = this.range(full, end - 1, end, true)?.end ?? hit.end;
      return { hit, missing: left === right && covers(left.anchor, start, end) ? left : undefined,
        difference: this.missingText(hit) };
    }
    const entry = first.index.entry(first.start, first.end, undefined, chunks.map(c => c.index.raw.slice(c.start, c.end)).join("\n"));
    entry.after = last.index.raw.slice(last.end, last.end + 160);
    const hit = first === last ? this.locate(first.index, entry, true, this.connections.get(first.index)?.scope)
      : start < end && significantText(full.raw.slice(start, end)) === significantText(entry.text)
        ? this.locate(full, { ...entry, start, end }, true) : this.search(entry);
    const html = hit && this.raw.slice(hit.start, hit.end);
    return { hit, difference: !hit ? { message: "No reliable HTML match" } : html !== entry.text ? { html, pdf: entry.text } : null };
  }
  locateLayer(queries, targets = []) {
    const hits = new Map();
    let focusHit = null;
    const addHit = hit => {
      const key = hit.start + ':' + hit.end;
      if (!hits.has(key) || hit.difference?.missing) hits.set(key, hit);
    };
    for (const target of targets) {
      const local = target.pageText !== undefined ? target.pageText === this.raw : !target.layer || target.layer === this.layer;
      const hit = target.range && local ? { ...target.range } : target.index
        ? target.index.locate(this, target.layer ? { ...target, range: null } : target, false, undefined, true) : this.search(target);
      if (!hit) { if (!target.marked && !target.index) this.matches([target.text]).forEach(addHit); continue; }
      hit.difference = target.difference || (hit.approximate ? { html: target.text, pdf: this.raw.slice(hit.start, hit.end) } : null);
      hit.source = target.source || target.index && { index: target.index, start: target.start, end: target.end };
      focusHit ||= hit;
      addHit(hit);
    }
    this.matches(queries).forEach(addHit);
    return { hits: [...hits.values()], focusHit };
  }
}
Object.assign(window.PdfSelectionDiff, { PdfConnections, documentIndex, shiftRanges });
