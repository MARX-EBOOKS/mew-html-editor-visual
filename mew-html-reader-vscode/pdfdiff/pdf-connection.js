import { diffIndex, fontKeys, textDiff, localTextDiff, extendPageRange, changedRange, normalized, lowerBound, significantText, findMatches, mapDiffRange, forwardRangeKeys, reverseRangeKeys } from './pdf-selection-diff.js';
const t = globalThis.MewTranslate || String.raw;
const covers = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] <= start && range[stop] >= end;
const overlaps = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] < end && range[stop] > start;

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
    if (compacted.text) yield { start, end: compacted.ends.at(-1), text: compacted.text,
      body: complete && significantText(view.text.split(' ').slice(1).join('')) };
  }
}

const singleWord = text => /^\S+$/u.test(text.trim());
// Compare the cost of the edit path with the unchanged text it preserves.
function alignedText(html, pdf, budget = 128, confirmed = false) {
  const diff = textDiff(html, pdf, true, budget, true);
  if (diff.distance <= Math.min(budget, 128)) {
    if (confirmed) return diff;
    const shared = diff.parts.reduce((n, part) => n + (part.changed ? 0 : significantText(part.html).length), 0);
    return shared > (budget === Infinity ? 0 : diff.distance) ? diff : null;
  }
  if (!confirmed && budget !== Infinity) return null;
  // An isolated insertion/deletion between identical ends needs no further edit search.
  const { start, oldEnd, newEnd } = changedRange(html, pdf);
  if (!start || oldEnd === html.length || Math.min(oldEnd, newEnd) !== start) return null;
  diff.parts = [];
  diff.appendPart(html.slice(0, start), pdf.slice(0, start), false);
  diff.appendPart(html.slice(start, oldEnd), pdf.slice(start, newEnd), true);
  diff.appendPart(html.slice(oldEnd), pdf.slice(newEnd), false);
  diff.distance = Math.abs(oldEnd - newEnd);
  return diff;
}

// Project the normalized edit path once. Keep original UTF-16 offsets and case for review.
function rawAlignment(pair, left, right) {
  const { html, pdf, start, targetStart, spans, reversedSpans } = pair;
  if (html === pdf) return textDiff(html, pdf, true);
  const diff = new diffIndex(html, pdf);
  diff.distance = pair.distance;
  diff.parts = [];
  let a = 0, b = 0;
  function emit(x, y) {
    if (x === a && y === b) return;
    diff.parts.push(new diffIndex(html.slice(a, x), pdf.slice(b, y), a, b));
    a = x; b = y;
  }
  // Both cursors must be between glyphs. One ligature can cover several normalized units.
  const boundary = (i, j) => !(left.starts[i] < left.ends[i - 1] || right.starts[j] < right.ends[j - 1]);
  const [from, to, at, stop] = reversedSpans ? reverseRangeKeys : forwardRangeKeys;
  for (const span of spans) {
    let i = span[from], j = span[at];
    const h = (left.starts[i] ?? pair.end) - start, p = (right.starts[j] ?? pair.targetEnd) - targetStart;
    if (boundary(i, j)) emit(h, p);
    for (; !span.changed && i < span[to]; i++, j++) {
      const x = left.starts[i] - start, y = right.starts[j] - targetStart;
      if (x - a === y - b && html[x] === pdf[y] && left.ends[i] - start - x === right.ends[j] - targetStart - y) continue;
      if (i > span[from] && boundary(i, j)) {
        emit(left.ends[i - 1] - start, right.ends[j - 1] - targetStart);
        emit(x, y);
      }
      if (boundary(i + 1, j + 1)) emit(left.ends[i] - start, right.ends[j] - targetStart);
    }
    if (boundary(span[to], span[stop])) emit(span[to] === span[from] ? h : left.ends[span[to] - 1] - start,
      span[stop] === span[at] ? p : right.ends[span[stop] - 1] - targetStart);
  }
  emit(html.length, pdf.length);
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
  const bounds = { start: Infinity, end: -Infinity };
  for (const range of ranges) {
    bounds.start = Math.min(bounds.start, range.start); bounds.end = Math.max(bounds.end, range.end);
  }
  return bounds;
}
function* connectionGaps(ordered, at, end, reverse = false, first = 0) {
  const [start, stop] = reverse ? reverseRangeKeys : forwardRangeKeys;
  let left;
  for (let i = first; i < ordered.length; i++) {
    const next = ordered[i];
    if (reverse && next[start] >= end) break;
    if (at < next[start]) yield [at, next[start], left];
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
const shiftRanges = (ranges, offset, move = (range, start, end) => ({ ...range, start, end })) =>
  ranges.flatMap(range => move(range, range.start + offset, range.end + offset));
class PdfConnections {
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
    const inputs = this.prepared?.fonts;
    return !!inputs && this.prepared.pages.every((page, i) => sameFonts(page, inputs[i]));
  }
  entry(start, end, marked, text = this.raw.slice(start, end), page) {
    return { index: this, start, end, marked, text,
      before: this.raw.slice(Math.max(page?.start ?? 0, start - 160), start),
      after: this.raw.slice(end, Math.min(page?.end ?? this.raw.length, end + 160)) };
  }
  candidateEntry(item, marked = true) {
    const entry = item.pdfSource || Object.assign(this.entry(item.sourceStart, item.sourceEnd, marked),
      item.pdfRange && { pdfRange: item.pdfRange });
    entry.difference ||= item.comparison || item.font && { html: item.text, pdf: item.text, fonts: [item.font] };
    return entry;
  }
  fontRuns(start = 0, end = this.raw.length, nodes = false, source) {
    const runs = [];
    const first = this.parts && Math.min(this.parts.length - 1, lowerBound(this.parts, start + 1, part => part.end));
    const parts = this.parts ? this.parts.slice(first, (start === end ? first : lowerBound(this.parts, end, part => part.end)) + 1)
      : this.pages?.slice(lowerBound(this.pages, start + 1, page => page.end), lowerBound(this.pages, end, page => page.start))
        .flatMap(page => {
          const { parts } = page;
          if (nodes) return parts;
          const layer = !parts[0]?.font && source?.prepared?.pages.find(view => source.connections.get(view)?.entry === page);
          return layer ? shiftRanges(layer.fontRuns(start - page.start, end - page.start), page.start,
            (font, start, end) => ({ start, end, font })) : parts.slice(lowerBound(parts, start + 1, part => part.end),
              lowerBound(parts, end, part => part.start));
        }) || [];
    if (nodes) return parts;
    for (const part of parts) {
      const a = Math.max(start, part.start), b = Math.min(end, part.end);
      if (a >= b || !this.raw.slice(a, b).trim()) continue;
      const style = part.font || { name: '', italic: null, bold: null }, last = runs.at(-1);
      if (last && sameStyle(last, style) && !this.raw.slice(last.end, a).trim()) last.end = b;
      else runs.push({ ...style, start: a, end: b });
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
    const tags = new Set();
    for (const style of new Set(styles)) for (const tag of style.tags || [])
      if (keys.some(key => typeof tag[key] === 'boolean')) tags.add(tag);
    const { source, raw, formats } = this;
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
        a = before?.fontCloseStart ?? a;
        if (join) b = after.openEnd;
        return [{ start: a, end: b, expected: source.slice(a, b), text }];
      }
    }
    const wrap = keys.filter(key => font[key]).map(key => key === 'italic' ? 'i' : 'b');
    const boundaries = [[b, b, wrap.map(name => '</' + name + '>').join('')], [a, a, wrap.reverse().map(name => '<' + name + '>').join('')]];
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
  sourceSegments(start, end, includeWhitespace = false) {
    const segments = [];
    for (let at = start; at < end; at++) {
      const a = this.starts[at], b = this.ends[at], last = segments.at(-1);
      const text = this.source?.slice(a, b);
      if (/^</.test(text) || !includeWhitespace && /^\s*$/.test(text)) continue;
      if (last && a <= last.end) last.end = Math.max(last.end, b);
      else segments.push({ start: a, end: b });
    }
    if (segments.length) return segments;
    let offset = this.starts[start] ?? this.ends[start - 1] ?? 0;
    const body = this.tags?.pairs.find(tag => tag.name === 'body');
    if (body) offset = Math.max(body.openEnd, Math.min(body.closeStart, offset));
    return [{ start: offset, end: offset }];
  }
  textEdits(start, end, replacement) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start
      || end > this.raw.length || typeof replacement !== 'string') throw new Error(t`无效的可见文字替换范围`);
    return this.sourceSegments(start, end, !this.raw.slice(start, end).trim() && !replacement.trim())
      .map((segment, i) => ({ ...segment,
        text: i ? '' : replacement.replace(/[&<>]/g, char => char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;'),
        expected: this.source.slice(segment.start, segment.end) }));
  }
  // Compare this snapshot; the caller selects the current editor index explicitly.
  getDifferences(pages = []) {
    const prepared = this.connect(pages);
    if (prepared.differences && this.fontsCurrent) return prepared.differences;
    const result = { index: this, connections: prepared.pairs, fontSpans: [] };
    result.items = this.candidates(prepared.pages, prepared.pairs, false, result);
    prepared.fonts = prepared.pages.map(fontContext);
    return prepared.differences = result;
  }
  inherit(previous) {
    if (this.change) return;
    this.change = { ...changedRange(previous.raw, this.raw), before: previous.raw };
    const { start, oldEnd, newEnd } = this.change, change = newEnd - oldEnd;
    const shift = (a, b) => b <= start ? 0 : a >= oldEnd ? change : null;
    for (const page of new Set([this.#fullIndex, ...(this.environment.getTargets?.() || [])])) {
      if (!page) continue;
      const reverse = page.targetConnections(previous).flatMap(item =>
        this.#inheritPair(previous, item, shift(item.targetStart, item.targetEnd), true));
      if (reverse.length) page.connections.set(this, { ranges: reverse });
      const state = previous.connections.get(page);
      if (!state?.ranges) continue;
      // Only confirmed mappings migrate. Transient searches must not become review entries after an edit.
      const pairs = state.preparedRanges || state.ranges;
      const ranges = pairs.flatMap(item => this.#inheritPair(previous, item, shift(item.start, item.end)));
      if (!ranges.length) continue;
      const prepared = state.prepared && state.scope && ranges.length === pairs.length &&
        (shift(state.scope.start, state.scope.end) !== null || covers(state.scope, start, oldEnd));
      this.connections.set(page, prepared ? { prepared, ranges, preparedRanges: ranges, scope: connectionBounds(ranges) } : { ranges });
    }
  }
  #inheritPair(previous, item, delta, reverse = false) {
    const { start, oldEnd, newEnd } = this.change;
    const touchesInsertion = start === oldEnd && item.start < start && item.end === start;
    if (delta === null || !reverse && touchesInsertion) {
      if (reverse || !covers(item, start, oldEnd)) return noConnections;
      const last = previous.compare(item, true)?.parts.findLast(part => part.pdf.trim());
      const tail = last ? item.start + last.end : item.end;
      const end = (tail >= oldEnd ? tail : item.end) + newEnd - oldEnd;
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
    const all = [...targets];
    if (prior && prior.full === full && prior.pages.length === all.length
      && prior.pages.every((page, i) => targets.has(page) && this.targetConnections(page) === prior.connections[i])) return prior;

    if (full && !full.sourcePages) full.#connectPage(this);
    for (const page of all) this.#connectPage(page, full);
    const connections = all.map(page => this.targetConnections(page));
    return this.prepared = { pdf: this.pdf, full, pages: all, connections, pairs: connections.flat() };
  }
  #connectPage(page, full = page.layer && (this.#fullIndex || this.prepared?.full)) {
    let state = this.connections.get(page) || {};
    if (state.prepared && (!page.layer || state.full === full)) return state.scope;
    if (state.entry) state = {};
    const entry = matchingPage(full, page);
    if (entry) {
      const scope = this.#connectPage(full);
      this.connections.set(page, { full, entry, scope, prepared: true, preparedRanges: noConnections });
      return scope;
    }
    this.connections.set(page, state);
    const pageEnd = page.raw.length, partial = page.layer && this.environment.getSourcePages?.()?.length > 1;
    const horizontal = page.horizontal || page.pages?.some(entry => entry.horizontal);
    // Only detected breaks split passages. A physical page turn can split a word.
    const blocks = page.pages?.some(p => p.breaks?.length) ? page.pages.flatMap(p => [p.start, ...(p.breaks || []), p.end])
      : (page.layer || horizontal) && page.breaks?.length ? [0, ...page.breaks, pageEnd] : null;
    for (const pair of page.targetConnections(this, false))
      this.remember(pair.targetStart, pair.targetEnd, page, pair.start, pair.end, { connection: pair, reverse: true });

    let covered = state.ranges?.some(pair => !pair.targetStart && pair.targetEnd === pageEnd);
    if (!covered && !blocks) {
      const [hit, duplicate] = this.matches([page.raw], undefined, { limit: 2 });
      if (hit && !duplicate) covered = this.remember(hit.start, hit.end, page, 0, pageEnd);
      else if (!partial && !duplicate && (page.sourcePages || page.layer))
        covered = this.remember(0, this.raw.length, page, 0, pageEnd, { recover: true });
    }
    if (!covered) this.#alignPage(page, state, blocks, horizontal, partial);
    const ranges = state.ranges || noConnections;
    Object.assign(state, { prepared: true, full: page.layer && full, preparedRanges: ranges, scope: ranges.length ? connectionBounds(ranges) : null });
    return state.scope;
  }
  #alignPage(page, state, blocks, horizontal, partial) {
    const sourceBegin = this.raw.length - this.raw.trimStart().length;
    const recover = !!(page.layer || page.sourcePages), ordered = !blocks && !partial;
    const pdf = page.normalized, html = this.normalized, word = blocks ? null : undefined;
    const anchors = this.matches([pdf.text], html, { page, blocks, contextual: horizontal, align: true });
    let previous;
    for (const range of anchors) {
      const { block, begin, stop } = range, text = pdf.text.slice(begin, stop);
      const [pdfStart, htmlStart] = extendPageRange(text, html.text, range.at - begin, range.start, -1, false, word);
      const [pdfStop, htmlStop] = extendPageRange(text, html.text, range.targetEnd - begin, range.end, 1, false, word);
      let start = html.starts[htmlStart], end = html.ends[htmlStop - 1];
      let targetStart = pdf.starts[begin + pdfStart], targetEnd = pdf.ends[begin + pdfStop - 1];
      // An extension across a paragraph boundary must agree beyond the first token.
      const h = lineStart(this.raw, end), p = lineStart(page.raw, targetEnd);
      if (page.sourcePages?.length > 1 && !blocks && h > html.starts[range.end - 1] && p > pdf.starts[range.targetEnd - 1]
        && singleWord(this.raw.slice(h, end)) && singleWord(page.raw.slice(p, targetEnd)))
        [end, targetEnd] = [html.ends[lowerBound(html.starts, h - 1) - 1], pdf.ends[lowerBound(pdf.starts, p - 1) - 1]];
      // Complete the two margins only when the line itself confirms the extension.
      const left = lineStart(this.raw, start), top = Math.max(blocks?.[block] ?? 0, lineStart(page.raw, targetStart));
      const right = lineEnd(this.raw, end), bottom = Math.min(blocks?.[block + 1] ?? page.raw.length, lineEnd(page.raw, targetEnd));
      const prefix = this.raw.slice(left, start), suffix = this.raw.slice(end, right).trimEnd();
      const before = page.raw.slice(top, targetStart), after = page.raw.slice(targetEnd, bottom).trimEnd();
      const from = previous?.end ?? sourceBegin, at = previous?.targetEnd ?? 0;
      const label = recover && singleWord(prefix) && (singleWord(before) || /\d/u.test(prefix) && /^\d(?:\s+\d)+$/u.test(before.trim()));
      if ((!previous || left >= from && top >= at) && prefix.trim() && before.trim()
        && (label || before.startsWith(prefix) || alignedText(prefix, before)))
        [start, targetStart] = [left, top];
      if (suffix && after) {
        const last = after.split(/\s+/u).at(-1), at = suffix.indexOf(last);
        const margin = at >= 0 && at === suffix.lastIndexOf(last) && /\s/u.test(suffix[at + last.length])
          ? suffix.slice(0, at + last.length) : suffix;
        if (after.endsWith(suffix) || singleWord(margin) && margin.includes(after) || alignedText(margin, after))
          [end, targetEnd] = [end + margin.length, targetEnd + after.length];
      }
      const gap = ordered && (previous || page.sourcePages) && from < start && at < targetStart
        && this.remember(from, start, page, at, targetStart, { recover });
      const next = this.remember(start, end, page, targetStart, targetEnd);
      if (!recover && gap === null && next) previous.rejectedNext = next;
      previous = next;
    }
    if (!state.ranges && !page.sourcePages) return;
    // Discard coarse matches subsumed by a confirmed passage, even on another PDF line.
    if (state.ranges?.some(pair => pair.recovered)) {
      const confirmed = state.ranges.filter(pair => !pair.recovered);
      state.ranges = state.ranges.filter(pair => !pair.recovered || !confirmed.some(hit => covers(hit, pair.start, pair.end)));
    }
    if (ordered && page.sourcePages && previous) {
      let from = previous.end;
      for (const pair of state.ranges.toSorted(byStart)) {
        if (pair.start > from) break;
        if (pair.targetStart < previous.targetStart && !pair.recovered) from = Math.max(from, pair.end);
      }
      this.remember(from, this.raw.trimEnd().length, page, previous.targetEnd, page.raw.trimEnd().length, { recover });
    }
    const pages = blocks ? blocks.slice(1).map((end, i) => ({ start: blocks[i], end }))
      : page.sourcePages && (page.pages || [{ start: 0, end: page.raw.length }]);
    this.#recoverPageGaps(page, state, pages, sourceBegin);
  }
  #recoverPageGaps(page, state, pages, sourceBegin) {
    // Resolve whole gaps first. A successful search consumes both sides.
    let pending = [];
    for (const [from, end] of connectionGaps((state.ranges || noConnections).toSorted(byStart), sourceBegin, this.raw.length)) {
      const entry = this.entry(from, end, false);
      if (!significantText(entry.text)) continue;
      const hit = page.search(entry);
      const lines = pages ? [...gapLines(this.raw, from, end)] : [];
      // A fuzzy selection can bridge partial words. Complete lines must compete for free spans.
      if (hit && hit.start < hit.end && (!hit.approximate || !lines.length)
        && !state.ranges?.some(pair => overlaps(pair, hit.start, hit.end, reverseRangeKeys))
        && this.remember(from, end, page, hit)) continue;
      pending.push(...lines);
    }

    // Claim exact text first. Recompute the remaining intervals before aligning OCR edits.
    for (const exact of [true, false]) {
      if (!pending.length) return;
      const ordered = (state.ranges || noConnections).toSorted((a, b) => a.targetStart - b.targetStart);
      const free = [], proposals = [], retry = [];
      let first = 0;
      for (const { start, end } of pages) {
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
          if (diff) matches.push({ ...candidate, score: diff.distance });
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
      pending = retry;
    }
  }
  get livePairs() { return this.targetConnections(this.prepared?.pages || [], false); }
  compare(connection, textOnly = false) {
    let diff = connection.editorDiff ??= textDiff(connection.html, connection.pdf, true, Infinity, true);
    if (diff.reliable === false) return null;
    const { target, start: base, targetStart: targetBase } = connection;
    const context = diff.fontContext, version = this.textVersion;
    const views = target?.pages && this.prepared?.pages;
    if (textOnly || context && connection.comparisonVersion === version && sameFonts(target, context) && context.views === views) return diff;
    // A migrated text diff can be shared while its HTML formats have diverged.
    if (context && connection.comparisonVersion !== version)
      diff = connection.editorDiff = new diffIndex(diff.html, diff.pdf, diff.start, diff.targetStart, diff.changed, diff);
    diff.reviewRanges ??= diff.parts.filter(part => part.inconsistent);
    const runs = this.formats && target?.fontRuns(targetBase, connection.targetEnd, false, this);
    const fonts = diff.fontItems = [];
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
        if (fontKeys.every(key => typeof font[key] !== 'boolean')) continue;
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
    const { connection: aligned, extend, recover, reverse } = alignment || {};
    const state = this.connections.get(target) || {}, ranges = state.ranges || [];
    const existing = ranges.find(item => item.start === start && item.end === end);
    if (existing && existing.targetStart === targetStart && existing.targetEnd === targetEnd) return existing;
    const left = normalizedRange(this, start, end), right = normalizedRange(target, targetStart, targetEnd);
    let diff;
    if (!aligned) {
      const html = left.text, pdf = right.text;
      if (!html && !pdf) return null;
      diff = alignedText(html, pdf, recover && targetStart ? Infinity : 128, !recover);
      if (!diff) {
        if (!recover) return null;
        // Keep shared words in order when character alignment fails.
        const words = text => text.match(/\S+\s*|\s+/gu) || [];
        const coarse = localTextDiff(words(html), words(pdf), true, 512, undefined, false);
        for (const part of coarse.parts) {
          if (!part.html.trim() || !part.pdf.trim() || part.changed && !alignedText(part.html, part.pdf)) continue;
          const [b, y] = extendPageRange(html, pdf, part.end, part.targetEnd, 1, false, /^\S\S$/u);
          const kept = this.remember(left.starts[part.start], left.ends[b - 1], target, right.starts[part.targetStart], right.ends[y - 1]);
          if (kept) kept.recovered = true;
        }
        return null;
      }
    }
    const connection = extend || diffIndex.between(this, start, end, target, targetStart, targetEnd);
    if (extend) {
      extend.editorDiff = extend.rejectedNext = extend.recovered = undefined;
      extend.append(this.raw.slice(extend.end, end), target.raw.slice(extend.targetEnd, targetEnd), end, targetEnd);
      extend.changed = extend.html !== extend.pdf;
    }
    Object.assign(connection, { distance: (aligned || diff).distance, spans: aligned ? aligned.spans : diff.parts,
      reversedSpans: !!aligned && !!aligned.reversedSpans !== !!reverse });
    connection.editorDiff = diff && left.text === connection.html && right.text === connection.pdf
      ? diff : rawAlignment(connection, left, right);
    state.ranges = ranges === state.preparedRanges ? ranges.slice() : ranges;
    if (existing) state.ranges.splice(state.ranges.indexOf(existing), 1);
    const at = extend ? state.ranges.indexOf(extend) : -1;
    if (at >= 0) state.ranges.splice(at, 1);
    state.ranges.unshift(connection);
    state.ranges.length = Math.min(state.ranges.length, Math.max(16, this.raw.length));
    this.connections.set(target, state);
    return connection;
  }
  range(target, start, end, reverse = false, connection, marked = false) {
    if (start > end) return null;
    // Text layers are views of the document. Translate offsets without rediffing a clipped pair.
    if (!connection && target.normalized && (target.layer || !this.connections.has(target))) this.#connectPage(target);
    const state = this.connections.get(target);
    if (state?.entry) {
      const { full, entry } = state;
      if (reverse) return this.range(full, start + entry.start, end + entry.start, true, connection, marked);
      const hit = this.range(full, start, end, false, connection, marked);
      return hit && covers(entry, hit.start, hit.end)
        ? { ...hit, start: hit.start - entry.start, end: hit.end - entry.start } : null;
    }
    const keys = reverse ? reverseRangeKeys : forwardRangeKeys, [begin, stop, mappedBegin] = keys;
    let connections = state?.ranges || noConnections;
    connection ||= start < end && connections.find(item => covers(item, start, end, keys));
    if (!connection) {
      connections = connections.toSorted((a, b) => a[begin] - b[begin]);
      for (let i = 1; start < end && i < connections.length; i++) {
        const a = connections[i - 1], b = connections[i];
        if (a.rejectedNext === b || a[stop] >= end || b[begin] <= Math.max(start, a[stop])) continue;
        if (a.end > b.start || a.targetEnd > b.targetStart || Math.max(b.start - a.end, b.targetStart - a.targetEnd) > 2048) continue;
        const gap = this.remember(a.end, b.start, target, a.targetEnd, b.targetStart);
        if (gap) connections.splice(i++, 0, gap);
        else a.rejectedNext = b;
      }
    }
    let first = Infinity, last = -1, covered = start;
    for (const item of connection ? [connection] : connections) {
      if (!connection && !(start === end ? covers(item, start, end, keys) : overlaps(item, start, end, keys))) continue;
      const diff = this.compare(item, true);
      if (!diff) continue;
      if (item[begin] > covered) return null;
      covered = Math.max(covered, item[stop]);
      const hit = mapDiffRange(diff, start - item[begin], end - item[begin], reverse, marked);
      if (!hit) continue;
      first = Math.min(first, item[mappedBegin] + hit.start);
      last = Math.max(last, item[mappedBegin] + hit.end);
      if (start === end) { connection = item; break; }
    }
    if (covered < end || last < first || last === first && reverse) return null;
    const source = (reverse ? target : this).raw.slice(start, end);
    const destination = (reverse ? this : target).raw.slice(first, last);
    if (source === destination) return { start: first, end: last, connection, approximate: false };
    const items = !reverse && this.prepared?.differences?.items;
    const edit = items && items[lowerBound(items, start, item => item.sourceStart)];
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
    if (!hit) return null;
    return { ...hit, connection: reverse ? this.remember(hit.start, hit.end, target, entry.start, entry.end)
      : this.remember(entry.start, entry.end, target, hit) };
  }

  // Project the same PDF anchor used by the candidate and reverse selection.
  missingRange(target, start, end = start, record, page) {
    const prepared = this.prepared?.differences?.items?.missingRanges;
    const ranges = prepared?.index ? prepared : this.candidates([target], undefined, true).missingRanges;
    const { index } = ranges;
    if (start === undefined || !index) return ranges;
    const { anchor } = record || ranges.find(range => range.anchor &&
      (start === end ? range.sourceStart <= start && range.sourceEnd >= end : range.sourceStart < end && range.sourceEnd > start)) || {};
    if (!anchor) return null;
    if (target === index && !page) return { ...anchor };
    page ??= matchingPage(index, target);
    if (!page) return null;
    if (anchor.start === anchor.end) {
      if (!covers(page, anchor.start, anchor.end) || anchor.endBias && anchor.start === page.start) return null;
    } else if (!overlaps(anchor, page.start, page.end)) return null;
    return { ...anchor, start: Math.max(anchor.start, page.start) - page.start, end: Math.min(anchor.end, page.end) - page.start };
  }
  #addCandidate(items, item) {
    const { sourceStart: from, sourceEnd: end } = item;
    const at = lowerBound(items, from, item => item.sourceStart), next = items[at];
    if (!(items[at - 1]?.sourceEnd > from || next &&
      (end === from ? next.sourceStart === from : next.sourceStart < end && next.sourceEnd > from))) items.splice(at, 0, item);
  }
  candidates(targets = this.prepared?.pages || [], connections, missingOnly = false, { items: cached, fonts, fontSpans = fonts && [] } = {}) {
    connections ??= targets === this.prepared?.pages ? this.pairs : this.targetConnections(targets);
    const target = !cached && (missingOnly ? targets[0] : targets.find(page => page?.sourcePages?.length)
      || connections.find(connection => connection.target?.sourcePages?.length)?.target);
    const full = target?.layer && (this.prepared?.full || this.#fullIndex);
    const index = target?.layer ? matchingPage(full, target) && full : target;
    const items = cached ?? [], ranges = [], edges = [], ordered = [];
    const prepared = this.connections.get(target)?.prepared, number = /^[^\p{L}\d]*(\d+)[^\p{L}\d]*$/u;
    const scanText = !cached && (!target || index);
    const pairs = connections.length ? connections : missingOnly ? this.targetConnections(index) : this.livePairs;
    let gaps = missingOnly || prepared;
    for (const connection of scanText ? pairs : fontSpans ? connections : noConnections) {
      gaps ||= scanText && connections.length && connection.target === target && connection.recovered;
      const diff = this.compare(connection);
      if (!diff) continue;
      if (fontSpans && connections.length) for (const part of diff.fontItems) fontSpans.push({
        sourceStart: connection.start + part.start, sourceEnd: connection.start + part.end, font: part.font });
      if (!scanText) continue;
      const base = !index || connection.target === index || connection.target?.layer && !index.pages?.length
        ? 0 : matchingPage(index, connection.target)?.start ?? null;
      let first, last;
      if (index && base !== null) ordered.push(connection);
      if (base !== null) for (const { start, end, targetStart, sourceEdge, targetEdge, changed, pdf } of diff.parts) {
        if (index && sourceEdge > start && targetEdge > targetStart)
          edges.push({ sourceStart: connection.start + start, sourceEnd: connection.start + sourceEdge,
            targetStart: base + connection.targetStart + targetStart, targetEnd: base + connection.targetStart + targetEdge });
        if (!diff.reviewRanges.length || changed || !/\p{L}/u.test(pdf)) continue;
        first ??= start;
        last = end;
      }
      if (!diff.reviewRanges.length) continue;
      const nearby = pairs.length > 1 ? pairs.filter(pair => pair.end >= connection.start && pair.start <= connection.end) : noConnections;
      const reviewRanges = diff.reviewRanges;
      review: for (let i = 0; i < reviewRanges.length; i++) {
        const part = reviewRanges[i];
        // Edits at the same source offset must be applied as one replacement.
        while (reviewRanges[i + 1]?.start === part.start) i++;
        const { html } = reviewRanges[i];
        const pdf = part === reviewRanges[i] ? part.pdf : diff.pdf.slice(part.targetStart, reviewRanges[i].targetEnd);
        const left = number.exec(html), right = number.exec(pdf), digits = left && right;
        const comparison = digits ? { html: left[1], pdf: right[1] } : { html, pdf };
        const from = connection.start + part.start + html.indexOf(comparison.html), end = from + comparison.html.length;
        const outside = base !== null && (first === undefined || reviewRanges[i].end <= first || part.start >= last);
        const value = significantText(comparison.html);
        const insideWord = /^\p{L}+$/u.test(value)
          && (from > connection.start && /\p{L}/u.test(this.raw[from - 1]) || end < connection.end && /\p{L}/u.test(this.raw[end]));
        const missing = outside && !insideWord && /[\p{L}\p{N}]/u.test(html) && !pdf.trim();
        if (missing ? !index : missingOnly) continue;
        let prior = true;
        for (const other of nearby) {
          if (other === connection) { prior = false; continue; }
          if (!covers(other, from, end) || other.end === from && other.start !== from) continue;
          if (prior && !missing) continue review;
          if (value && this.range(other.target, from, end, false, other)?.approximate === false) continue review;
        }
        if (missing) { ranges.push({ sourceStart: from, sourceEnd: end }); continue; }
        const targetStart = connection.targetStart + part.targetStart + pdf.indexOf(comparison.pdf);
        this.#addCandidate(items, { sourceStart: from, sourceEnd: end, comparison,
          pdfRange: { index: connection.target, start: targetStart, end: targetStart + comparison.pdf.length } });
      }
    }
    if (gaps && index) for (const [sourceStart, sourceEnd] of connectionGaps(ordered.sort(byStart),
      this.raw.length - this.raw.trimStart().length, this.raw.trimEnd().length)) {
      const hit = prepared && this.range(target, sourceStart, sourceEnd, false, undefined, true);
      ranges.push({ sourceStart, sourceEnd, resolved: !!(hit && !hit.approximate && /[\p{L}\p{N}]/u.test(target.raw.slice(hit.start, hit.end))) });
    }
    if (ranges.length) this.#resolveMissingAnchors(index, ranges, edges, missingOnly ? undefined : items);
    if (!cached) Object.defineProperty(items, 'missingRanges', { value: Object.assign(ranges, { index }) });
    return this.fontCandidates(items, fontSpans && fontSpans.sort(sourceOrder), fonts, !!cached);
  }
  #resolveMissingAnchors(index, ranges, edges, items) {
    edges.sort((a, b) => a.sourceEnd - b.sourceEnd);
    const fits = anchor => anchor && !edges.some(part => overlaps(part, anchor.start, anchor.end, reverseRangeKeys));
    let at = 0;
    for (const range of ranges.sort(sourceOrder)) {
      const { sourceStart, sourceEnd } = range, html = this.raw.slice(sourceStart, sourceEnd);
      if (range.resolved || !significantText(html)) continue;
      while (at < edges.length && edges[at].sourceEnd <= sourceStart) at++;
      const left = edges[at - 1], right = edges[at], start = left?.targetEnd ?? 0, end = right?.targetStart ?? index?.raw.length;
      const [match, duplicate] = start < end ? index.matches([html], normalizedRange(index, start, end), { limit: 2 }) : noConnections;
      let anchor = !duplicate && fits(match) ? match : null;
      if (!anchor && left && right && start < end && this.raw.slice(left.sourceEnd, right.sourceStart).trim() === html.trim()) {
        const text = index.raw.slice(start, end);
        const gap = { start: end - text.trimStart().length, end: start + text.trimEnd().length };
        // Permit wrapped OCR, but never assign a whole page of noise to a short omission.
        if (gap.start < gap.end && significantText(text).length <= 2 * significantText(html).length && fits(gap)) anchor = gap;
      }
      if (!anchor && edges.length) {
        const { raw } = index;
        const point = start ? raw.slice(0, start).trimEnd().length : raw.length - raw.trimStart().length;
        if (start ? point > 0 : point < raw.length) anchor = { start: point, end: point, endBias: start > 0 };
      }
      // Comparison copies expose only the text used by review notices.
      Object.defineProperties(range, { anchor: { value: anchor }, sourceStart: { enumerable: false },
        sourceEnd: { enumerable: false }, resolved: { enumerable: false } });
      if (items) this.#addCandidate(items, { sourceStart, sourceEnd, missing: true,
        comparison: Object.assign(range, { html, pdf: '' }) });
    }
  }
  fontCandidates(items, spans, fonts, copy = false) {
    if (!fonts || !spans.length) return copy ? items.slice() : items;
    const ordered = items.missingRanges ? items : items.toSorted(sourceOrder);
    const disabled = fontKeys.filter(key => !fonts.includes(key)), candidates = [];
    let last, previous, cursor = 0, missingAt = 0;
    for (const span of spans) {
      const { sourceStart, sourceEnd, font: pdfFont } = span;
      if (last?.sourceStart === sourceStart && last.sourceEnd === sourceEnd) continue;
      const htmlFont = this.formats[sourceStart];
      if (disabled.length && !fonts.some(key => typeof pdfFont[key] === 'boolean' && pdfFont[key] !== htmlFont[key])) continue;
      last = span;
      while (ordered[missingAt] && (!ordered[missingAt].missing || ordered[missingAt].sourceEnd <= sourceStart)) missingAt++;
      if (ordered[missingAt]?.sourceStart < sourceEnd) continue;
      const font = { ...pdfFont };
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
        candidates.push(previous = { sourceStart, font, htmlFont, formats: [] });
      }
      previous.sourceEnd = sourceEnd;
      previous.formats.push({ font, htmlFont });
      previous.reviewStart = ordered[cursor]?.sourceStart <= sourceEnd ? ordered[cursor].sourceStart : previous.sourceStart;
    }
    if (!candidates.length) return copy || last ? items.slice() : items;
    return items.concat(candidates).sort((a, b) =>
      (a.reviewStart ?? a.sourceStart) - (b.reviewStart ?? b.sourceStart) || Number(!!a.font) - Number(!!b.font));
  }
  matches(queries, haystack = this.normalized, options = {}) {
    if (!options.sample && !options.align) return findMatches(this, queries, haystack, options);
    const { page, blocks, contextual = false, align = false, wholeWords = this.options?.wholeWords,
      sample = blocks ? contextual ? 12 : 16 : 24, step = align ? 8 : 0, anchors = align && !wholeWords } = options;
    const pdf = page?.normalized, connections = pdf && this.targetConnections(page, false);
    const matches = [], exact = { anchors, wholeWords, normalizedHits: true, limit: 2 };
    const passages = blocks ? blocks.length - 1 : queries.length;
    let stop = blocks ? lowerBound(pdf.starts, blocks[0]) : 0;
    for (let block = 0; block < passages; block++) {
      const passage = blocks ? pdf.text : queries[block], begin = blocks ? stop : 0;
      stop = blocks ? lowerBound(pdf.starts, blocks[block + 1]) : passage.length;
      const last = stop - sample, found = [], stride = step || Math.ceil((last - begin) / 4);
      for (let at = begin; at <= last; at = Math.min(last, at + stride)) {
        const query = [passage.slice(at, at + sample)];
        const start = pdf?.starts[at], end = pdf?.ends[at + sample - 1];
        const pair = connections?.find(item => covers(item, start, end, reverseRangeKeys));
        let hit = pair && this.range(page, start, end, true, pair), duplicate;
        if (!hit || hit.approximate) [hit, duplicate] = findMatches(this, query, haystack, exact);
        else hit = { start: lowerBound(haystack.starts, hit.start), end: lowerBound(haystack.starts, hit.end) };
        if (duplicate) {
          hit = blocks && contextual && findMatches(this, query, haystack, { ...exact, limit: Infinity, best: true,
            contextual, before: passage.slice(begin, at), after: passage.slice(at + sample, stop) });
          if (!(hit?.score > 0)) hit = null;
        }
        if (hit && significantText(query[0])) {
          // Patience sorting only within a layout block. Footnotes can move between blocks.
          const level = align && blocks ? lowerBound(found, hit.start, item => item.start) : found.length;
          found[level] = { block, begin, stop, at, targetEnd: at + sample, start: hit.start, end: hit.end,
            context: hit.score, previous: align && blocks && found[level - 1] };
        }
        if (at === last) break;
      }
      if (blocks && found.length === 1) {
        const only = found[0], text = only.context === undefined ? passage.slice(only.at, only.targetEnd) : passage.slice(begin, stop).trim();
        if (findMatches(page, [text], pdf, { anchors: true }).length > 1) continue;
      }
      if (!align) { matches.push(...found); continue; }

      let run;
      for (let hit = found.at(-1), i = found.length; hit; hit = hit.previous) found[--i] = hit;
      for (const [i, hit] of found.entries()) {
        const next = found[i + 1] ?? (blocks && hit);
        if (!next || next !== hit && next.start <= hit.start) continue;
        const left = passage.slice(hit.at, next.targetEnd), right = haystack.text.slice(hit.start, next.end);
        const distance = left === right ? 0 : alignedText(left, right, page?.sourcePages ? 128 : 32)?.distance;
        if (distance === undefined) continue;
        if (!run || run.targetEnd < hit.at || run.end < hit.start || run.distance + distance > 128)
          matches.push(run = { block, begin, stop, at: hit.at, start: hit.start, distance: 0 });
        run.end = next.end;
        run.targetEnd = next.targetEnd;
        run.distance += distance;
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
  locateSource(chunks, reviewMissing = true) {
    const first = chunks[0], last = chunks.at(-1), { items } = this.getDifferences(chunks.map(chunk => chunk.index));
    if (reviewMissing) for (const item of items.missingRanges || noConnections) {
      if (!item.anchor || item.anchor.start === item.anchor.end) continue;
      for (const { index, start, end } of chunks) {
        const anchor = this.missingRange(index, item.sourceStart, item.sourceEnd, item);
        if (anchor && overlaps(anchor, start, end)) return { hit: { start: item.sourceStart, end: item.sourceEnd },
          missing: item, difference: { ...item, missing: true } };
      }
    }
    const { full } = this.prepared;
    const offset = chunk => chunk.index === full ? 0 : this.connections.get(chunk.index)?.entry?.start;
    const start = offset(first) + first.start, end = offset(last) + last.end;
    const entry = first.index.entry(first.start, first.end, undefined, chunks.map(c => c.index.raw.slice(c.start, c.end)).join("\n"));
    entry.after = last.index.raw.slice(last.end, last.end + 160);
    const hit = first === last ? this.locate(first.index, entry, true, this.connections.get(first.index)?.scope)
      : start < end && significantText(full.raw.slice(start, end)) === significantText(entry.text)
        ? this.locate(full, { ...entry, start, end }, true) : this.search(entry);
    const html = hit && this.raw.slice(hit.start, hit.end);
    const difference = !hit ? { message: "No reliable HTML match" } : html !== entry.text ? { html, pdf: entry.text } : null;
    return { hit, difference };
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
