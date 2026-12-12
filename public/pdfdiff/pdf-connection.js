import { diffIndex, fontKeys, textDiff, localTextDiff, extendPageRange, changedRange, normalized, lowerBound, significantText, findMatches, mapDiffRange, forwardRangeKeys, reverseRangeKeys } from './pdf-selection-diff.js';
const covers = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] <= start && range[stop] >= end;
const overlaps = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] < end && range[stop] > start;

const byStart = (a, b) => a.start - b.start;
const sameStyle = (a, b) => a.italic === b.italic && a.bold === b.bold && a.name === b.name;
const fontContext = ({ parts, pages, fontVersion } = {}) => ({ parts, pages, fontVersion });
const sameFonts = (page, context) => page?.parts === context.parts && page?.pages === context.pages && page?.fontVersion === context.fontVersion;
const lineStart = (raw, at) => raw.lastIndexOf('\n', at - 1) + 1;
const letters = text => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

function documentIndex(documents, pdf, numbers) {
  const index = documents?.get(pdf)?.get(numbers ? `pages:${numbers.join(',')}` : '');
  return index?.normalized ? index : undefined;
}
function matchingPage(index, target) {
  if (!index?.pages?.length || !target?.layer) return;
  const number = Number(target.layer.closest('.page')?.dataset.pageNumber);
  const page = index.pages.find(entry => entry.number === number);
  if (page && index.raw.slice(page.start, page.end) === target.raw) return page;
}
function connectionBounds(ranges, reverse = false) {
  const [start, end] = reverse ? reverseRangeKeys : forwardRangeKeys;
  const bounds = { start: Infinity, end: -Infinity };
  for (const range of ranges) {
    bounds.start = Math.min(bounds.start, range[start]); bounds.end = Math.max(bounds.end, range[end]);
  }
  return bounds;
}
function* connectionGaps(ordered, at, end, reverse = false, first = 0) {
  const [start, stop] = reverse ? reverseRangeKeys : forwardRangeKeys;
  for (let i = first; i < ordered.length; i++) {
    const next = ordered[i];
    if (reverse && next[start] >= end) break;
    if (at < next[start]) yield [at, next[start], next];
    at = Math.max(at, next[stop]);
  }
  if (at < end) yield [at, end];
}

function normalizedRange(index, start, end, base = 0) {
  return start === 0 && end === index.raw.length ? index.normalized : normalized(index.raw.slice(start, end), undefined, base);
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
    if (Array.isArray(target)) return target.filter(Boolean).sort((a, b) =>
      Number(!!a.pages) - Number(!!b.pages) || Number(!!b.layer) - Number(!!a.layer)).flatMap(page => this.targetConnections(page, prepared));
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
  fontRuns(start = 0, end = this.raw.length, nodes = false) {
    const runs = [];
    const first = this.parts && Math.min(this.parts.length - 1, lowerBound(this.parts, start + 1, part => part.end));
    const parts = this.parts ? this.parts.slice(first, (start === end ? first : lowerBound(this.parts, end, part => part.end)) + 1)
      : this.pages?.slice(lowerBound(this.pages, start + 1, page => page.end), lowerBound(this.pages, end, page => page.start))
        .flatMap(({ parts }) => nodes ? parts : parts.slice(lowerBound(parts, start + 1, part => part.end),
          lowerBound(parts, end, part => part.start))) || [];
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
      || end > this.raw.length || typeof replacement !== 'string') throw new Error('无效的可见文字替换范围');
    return this.sourceSegments(start, end, !this.raw.slice(start, end).trim() && !replacement.trim())
      .map((segment, i) => ({ ...segment,
        text: i ? '' : replacement.replace(/[&<>]/g, char => char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;'),
        expected: this.source.slice(segment.start, segment.end) }));
  }
  // Compare this snapshot; the caller selects the current editor index explicitly.
  getDifferences(pages = []) {
    const prepared = this.connect(pages);
    if (!prepared.differences || !this.fontsCurrent) {
      const fontSpans = [], items = this.candidates(undefined, undefined, undefined, { fontSpans });
      prepared.differences = { index: this, connections: prepared.pairs, items, fontSpans };
      prepared.fonts = prepared.pages.map(fontContext);
    }
    return prepared.differences;
  }
  inherit(previous) {
    if (this.change) return;
    this.change = { ...changedRange(previous.raw, this.raw), before: previous.raw };
    const { start, oldEnd, newEnd } = this.change, change = newEnd - oldEnd;
    const unchanged = previous.raw === this.raw, full = this.#fullIndex || this.prepared?.full;
    const shift = (a, b) => b <= start ? 0 : a >= oldEnd ? change : null;
    for (const page of new Set([full, ...(this.environment.getTargets?.() || [])])) {
      if (!page) continue;
      const cached = previous.connections.get(page), reverse = page.connections.get(previous);
      if (reverse) {
        const ranges = reverse.ranges?.flatMap(item => this.#inheritPair(previous, item, shift(item.targetStart, item.targetEnd), true));
        if (ranges?.length || unchanged && reverse.scope !== undefined)
          page.connections.set(this, { ...(unchanged ? reverse : {}), ranges: ranges?.length ? ranges : undefined });
      }
      const state = this.connections.get(page) || this.connections.set(page, {}).get(page);
      if (!cached) continue;
      const { ranges: live = noConnections, preparedRanges: prepared, scope } = cached;
      const migrated = scope && prepared && prepared !== live ? new Map() : null;
      const retained = live.flatMap(item => {
        const copy = this.#inheritPair(previous, item, shift(item.start, item.end));
        migrated?.set(item, copy);
        return copy;
      });
      if (retained.length) state.ranges = retained;
      if (!scope) continue;
      const delta = shift(scope.start, scope.end);
      if (delta === null) {
        if (!retained.length || retained.length !== live.length || !covers(scope, start, oldEnd)) continue;
        if (prepared !== live && !prepared?.every(item => migrated.has(item))) continue;
      }
      state.prepared = cached.prepared;
      state.scope = { start: scope.start + (delta ?? 0), end: scope.end + (delta ?? change) };
      state.preparedRanges = migrated ? prepared.flatMap(item =>
        migrated.get(item) || this.#inheritPair(previous, item, shift(item.start, item.end))) : prepared && retained;
    }
  }
  #inheritPair(previous, item, delta, reverse = false) {
    const { start, oldEnd, newEnd } = this.change;
    const touchesInsertion = start === oldEnd && item.start < start && item.end === start;
    if (delta === null || !reverse && touchesInsertion) {
      if (reverse || !covers(item, start, oldEnd)) return noConnections;
      const diff = item.editorDiff || previous.pairs.includes(item) && previous.compare(item, true);
      if (!diff || diff.reliable === false) return noConnections;
      const tail = item.start + (diff.parts?.findLast(part => part.pdf.trim())?.end ?? item.html.length);
      const change = { start: start - item.start, newEnd: newEnd - item.start, previous: diff };
      const end = (tail >= oldEnd ? tail : item.end) + (newEnd - oldEnd);
      return this.remember(item.start, end, item.target, item.targetStart, item.targetEnd, { previous: item, change }) || noConnections;
    }
    const kept = item.copy(this, delta, reverse);
    kept.gap = undefined;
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
    const prior = this.prepared, full = this.#fullIndex || prior?.full;
    const targets = new Set([full, ...pages, ...(this.environment.getTargets?.() || [])].filter(Boolean));
    if (prior && prior.pdf === this.pdf && prior.full === full && prior.pages.length === targets.size
      && prior.pages.every((page, i) => targets.has(page) && this.targetConnections(page) === prior.connections[i])) return prior;

    for (const page of targets) {
      if (page === prior?.full) continue;
      if (page === full && !full.sourcePages) full.#connectPage(this);
      const entry = matchingPage(full, page), projected = entry && full.sourcePages?.length > 1 ? new Set() : null;
      for (const pair of entry ? this.targetConnections(full) : noConnections) {
        const from = Math.max(entry.start, pair.targetStart), to = Math.min(entry.end, pair.targetEnd);
        if (from >= to) continue;
        const hit = from === pair.targetStart && to === pair.targetEnd ? pair : this.range(full, from, to, true, pair);
        const mapping = hit && this.remember(hit.start, hit.end, page, from - entry.start, to - entry.start, hit === pair && { connection: pair });
        if (mapping) projected?.add(mapping);
      }
      if (!projected?.size) { this.#connectPage(page); continue; }
      const state = this.connections.get(page), ranges = state.ranges.filter(item => projected.has(item));
      Object.assign(state, { prepared: true, preparedRanges: ranges, scope: connectionBounds(ranges) });
    }
    const allPages = [...targets], pairs = this.targetConnections(allPages);
    const layers = pairs.filter(pair => !pair.target.pages);
    const connections = allPages.map(page => {
      const state = this.connections.get(page);
      if (!page.pages && state) for (const ranges of new Set([state.ranges, state.preparedRanges])) {
        if (!ranges?.length) continue;
        const kept = ranges.filter(item => !layers.some(other => other.target !== page &&
          (other.start < item.start || other.end > item.end) && covers(other, item.start, item.end)));
        if (kept.length !== ranges.length)
          for (const key of ['ranges', 'preparedRanges']) if (state[key] === ranges) state[key] = kept;
      }
      return this.targetConnections(page);
    });
    return this.prepared = { pdf: this.pdf, full, pages: allPages, connections, pairs };
  }
  #connectPage(page) {
    const state = this.connections.get(page) || this.connections.set(page, {}).get(page);
    if (state.prepared) return state.scope;
    const pageEnd = page.raw.length, pageCount = page.sourcePages?.length, multiPage = pageCount > 1;
    const partial = page.layer && this.environment.getSourcePages?.()?.length > 1, recover = !!(pageCount || page.layer);
    const horizontal = page.horizontal || page.pages?.some(entry => entry.horizontal);
    // Only detected breaks split passages. A physical page turn can split a word.
    const blocks = page.pages?.some(p => p.breaks?.length) ? page.pages.flatMap(p => [p.start, ...(p.breaks || []), p.end])
      : (page.layer || horizontal) && page.breaks?.length ? [0, ...page.breaks, pageEnd] : null;
    const reverse = page.targetConnections(this, false);
    for (const pair of reverse)
      this.remember(pair.targetStart, pair.targetEnd, page, pair.start, pair.end, { connection: pair, reverse: true });
    let scope = reverse.some(pair => pair.start === 0 && pair.end === pageEnd)
      ? connectionBounds(reverse, true) : state.ranges?.find(item => item.targetStart === 0 && item.targetEnd === pageEnd);
    if (!blocks && !partial && recover) scope ||= this.remember(0, this.raw.length, page, 0, pageEnd, { recover });
    const [hit, duplicate] = scope || blocks ? noConnections : this.matches([page.raw], undefined, { limit: 2 });
    if (hit && !duplicate) scope = this.remember(hit.start, hit.end, page, 0, pageEnd) || hit;

    const sourceBegin = this.raw.length - this.raw.trimStart().length;
    const pdf = page.normalized, html = this.normalized, word = blocks ? null : undefined;
    const anchors = scope ? noConnections : this.matches([pdf.text], html, { page, blocks, contextual: horizontal, align: true });
    let previous;
    for (const range of anchors) {
      const { block, begin, stop } = range, text = pdf.text.slice(begin, stop);
      const blockStart = blocks?.[block], blockEnd = blocks?.[block + 1];
      let [pdfStart, htmlStart] = extendPageRange(text, html.text, range.at - begin, range.start, -1, false, word);
      let [pdfStop, htmlStop] = extendPageRange(text, html.text, range.targetEnd - begin, range.end, 1, false, word);
      pdfStart += begin;
      pdfStop += begin;
      const pdfLine = lineStart(page.raw, pdf.starts[pdfStart]);
      const pdfLead = Math.max(begin, lowerBound(pdf.starts, pdfLine));
      const htmlLead = pdfStart > pdfLead && pdfStart - pdfLead <= 32
        ? lowerBound(html.starts, lineStart(this.raw, html.starts[htmlStart])) : htmlStart;
      const lead = htmlStart - htmlLead <= 32 ? html.text.slice(htmlLead, htmlStart) : '';
      if ((/\p{L}/u.test(lead) || /\p{N}/u.test(lead) && !/\p{L}/u.test(pdf.text.slice(pdfLead, pdfStart)))
        && !/[\r\n]/.test(page.raw.slice(pdf.starts[pdfStart], pdf.ends[pdfStart]) + this.raw.slice(html.starts[htmlStart], html.ends[htmlStart])))
        [pdfStart, htmlStart] = [pdfLead, htmlLead];
      if (!blocks && multiPage && /\p{L}/u.test(pdf.text[pdfStop] || '') && /\p{L}/u.test(html.text[htmlStop] || '')) {
        const pdfNextLine = lineStart(page.raw, pdf.starts[pdfStop]), htmlNextLine = lineStart(this.raw, html.starts[htmlStop]);
        if (pdfNextLine > pdf.starts[range.targetEnd - 1] && htmlNextLine > html.starts[range.end - 1]
          && !/\p{L}{2}/u.test(page.raw.slice(pdfNextLine, pdf.ends[pdfStop - 1]) + ' ' + this.raw.slice(htmlNextLine, html.ends[htmlStop - 1])))
          [pdfStop, htmlStop] = [lowerBound(pdf.starts, pdfNextLine - 1), lowerBound(html.starts, htmlNextLine - 1)];
      }
      let start = html.starts[htmlStart], end = html.ends[htmlStop - 1];
      let targetStart = pdf.starts[pdfStart], targetEnd = pdf.ends[pdfStop - 1];
      for (const leading of blocks ? [true, false] : noConnections) {
        const edge = leading ? Math.max(blockStart, pdfLine) : blockEnd;
        const lineEnd = leading ? -1 : page.raw.indexOf('\n', targetEnd), bound = lineEnd < 0 ? edge : Math.min(lineEnd, edge);
        const fragment = leading ? significantText(page.raw.slice(bound, targetStart))
          : bound - targetEnd <= 48 ? letters(page.raw.slice(targetEnd, bound)) : null;
        if (fragment === null || leading && (!fragment || fragment.length > 32)) continue;
        const first = leading ? Math.max(0, htmlStart - fragment.length - 8) : end;
        const stop = leading ? htmlStart : Math.min(this.raw.length, end + 49);
        let limit = Math.max(Number(leading), Math.floor(fragment.length / 4));
        for (const { index } of (leading ? html.text : this.raw).slice(first, stop).matchAll(leading ? /./gs : /\s+|$/gu)) {
          const at = first + index;
          if (leading ? Math.abs(stop - at - fragment.length) > 4 && html.text[at] !== ' '
            : !(at < stop || at === this.raw.length)) continue;
          const text = leading ? significantText(html.text.slice(at, stop)) : letters(this.raw.slice(first, at));
          const { distance } = textDiff(text, fragment, false, limit);
          if (distance > limit) continue;
          if (leading) [start, targetStart] = [html.starts[at], bound];
          else [end, targetEnd] = [at, bound];
          if (!distance) break;
          limit = distance - 1;
        }
      }
      const tail = horizontal && blockEnd - targetEnd <= 48 && page.raw.slice(targetEnd, blockEnd).trimEnd();
      const continuation = tail && /^[^\S\r\n]*\r?\n([^\r\n]+)$/u.exec(tail);
      if (continuation) {
        const text = ' ' + normalized(continuation[1]).text.trim(), next = normalized(this.raw.slice(end, end + 49), undefined, end);
        if (next.text.startsWith(text) && !/[\p{L}\p{M}\p{N}]/u.test(next.text[text.length] || ''))
          [end, targetEnd] = [next.ends[text.length - 1], targetEnd + tail.length];
      }
      const sourceEnd = previous?.end ?? sourceBegin, pdfEnd = previous?.targetEnd ?? 0;
      const gap = !blocks && !partial && (previous ? start > sourceEnd && targetStart > pdfEnd : pageCount && start <= 2048)
        && this.remember(sourceEnd, start, page, pdfEnd, targetStart, { recover });
      const next = this.remember(start, end, page, targetStart, targetEnd, { adjacent: previous, blockStart });
      if (!recover && gap === null && next) previous.gap = { next, connection: null };
      previous = next;
    }
    const passages = blocks ? page.pages || [{ start: 0, end: pageEnd, breaks: page.breaks }] : (multiPage || partial) && page.pages;
    this.#recoverPageGaps(page, passages, sourceBegin, !blocks && pageCount && previous);
    const ranges = state.ranges || noConnections;
    Object.assign(state, { prepared: true, preparedRanges: ranges,
      scope: ranges.length && (!scope || blocks) ? connectionBounds(ranges) : scope || null });
    return state.scope;
  }
  #recoverPageGaps(page, pages, sourceBegin, tail) {
    const ordered = () => this.targetConnections(page, false).toSorted(byStart);
    let pairs = ordered(), recovered = false;
    if (tail) {
      let start = tail.end;
      const stop = tail.targetStart + /^\s*/u.exec(page.raw.slice(tail.targetStart))[0].length;
      if (page.sourcePages.length > 1) for (const item of pairs) {
        if (item.start > start) break;
        if (!item.recovered && item.targetStart < tail.targetStart && item.targetEnd <= stop) start = Math.max(start, item.end);
      }
      if (this.raw.length - start <= 2048 && significantText(this.raw.slice(start))) {
        this.remember(start, this.raw.trimEnd().length, page, tail.targetEnd, page.raw.trimEnd().length, { recover: true });
        pairs = ordered();
      }
    }
    const sourceGaps = connectionGaps(pairs, 0, this.raw.length), gaps = pages ? [...sourceGaps] : sourceGaps;
    for (const [from, end, next] of gaps) {
      const start = Math.max(from, sourceBegin);
      if (!next || end <= start || end - start > 32) continue;
      const hit = page.search(this.entry(start, end, false, undefined, { start, end: Math.min(next.end, end + 24) }),
        { start: Math.max(0, next.targetStart - (end - start) - 32), end: next.targetEnd });
      if (hit && hit.end <= next.targetStart && this.remember(start, end, page, hit)) recovered = true;
    }
    if (!pages || !gaps.length || !pairs.length) return;
    const byTarget = this.targetConnections(page, false).toSorted((a, b) => a.targetStart - b.targetStart), stops = [];
    let first = 0, scanned = 0;
    for (const passage of pages) {
      while (byTarget[first]?.targetEnd <= passage.start) first++;
      const at = byTarget[first]?.targetStart < passage.end ? byTarget[first].targetEnd : passage.breaks?.at(-1) ?? passage.end;
      for (const [from, to] of connectionGaps(byTarget, at, passage.end, true, first)) {
        const raw = page.raw.slice(from, to), view = compact(normalized(raw, undefined, from));
        let stop = 0;
        for (const mark of raw.matchAll(/[\r\n\u2013\u2014-]|$/gu)) {
          if (!(view.ends[stop] <= from + mark.index)) continue;
          while (view.ends[stop] <= from + mark.index) stop++;
          const end = view.ends[stop - 1], line = lineStart(page.raw, end);
          const label = line >= from && /^[^\S\r\n]*\S+[^\S\r\n]+/u.exec(page.raw.slice(line, end));
          stops.push({ from, view, length: stop, end, body: label ? lowerBound(view.starts, line + label[0].length) : -1 });
        }
      }
    }

    if (!stops.length) return;
    const lines = /\S[^\r\n]*/gu, proposed = [];
    for (const [from, to] of recovered ? connectionGaps(ordered(), 0, this.raw.length) : gaps) {
      lines.lastIndex = Math.max(scanned, lineStart(this.raw, from));
      for (let line; (line = lines.exec(this.raw)) && line.index < to; scanned = lines.lastIndex) {
        const text = line[0].trimEnd(), end = line.index + text.length, space = text.search(/\s/u);
        if (line.index < from || end > to) continue;
        for (const bodyStart of space > 0 ? [line.index, line.index + space] : [line.index]) {
          const needle = normalized(this.raw.slice(bodyStart, end)).text.replace(/[\s\-\u00ad\u2010\u2011]/gu, '');
          if (needle.length < 8 || !/\p{L}.*\p{L}.*\p{L}/u.test(needle)) continue;
          const startsWithLetter = /^\p{L}/u.test(needle);
          let hit, best = Math.min(3, Math.floor(needle.length / 4));
          for (const stop of stops) {
            const { view, length, body } = stop, exact = view.text.endsWith(needle, length);
            const i = exact ? length - needle.length : bodyStart > line.index ? body : -1, at = view.starts[i];
            if (i < 0 || startsWithLetter && /\p{L}/u.test(page.raw[at - 1] || '')) continue;
            const distance = exact ? 0 : textDiff(needle, view.text.slice(i, length), false, best).distance;
            if (distance > best) continue;
            hit = hit === undefined || distance < best ? { stop, at, start: line.index, end, bodyStart } : null;
            best = distance;
            if (best === 0 && hit === null) break;
          }
          if (hit === undefined) continue;
          if (hit) proposed.push(hit);
          break;
        }
      }
    }
    for (const [i, { stop, at, start, end, bodyStart }] of proposed.sort((a, b) => a.at - b.at).entries()) {
      const prior = proposed[i - 1], from = prior?.stop.view === stop.view ? prior.stop.end : stop.from;
      if (prior?.stop.end > at || proposed[i + 1]?.at < stop.end) continue;
      const label = bodyStart > start && /(?:^|\s)\S+\s*$/u.exec(page.raw.slice(from, at));
      this.remember(start, end, page, label ? at - label[0].trimStart().length : at, stop.end);
    }
  }
  get livePairs() { return this.targetConnections(this.prepared?.pages || [], false); }
  compare(connection, textOnly = false, change) {
    let diff = change ? null : connection.editorDiff;
    if (!diff) diff = connection.editorDiff = textDiff(connection.html, connection.pdf, true, Infinity, true, change);
    diff.reliable ??= diff.distance <= 256 || !diff.parts.some(part => part.inconsistent
      && (significantText(part.html).length > 256 || significantText(part.pdf).length > 256));
    const { target, start: base, targetStart: targetBase, spans, reversedSpans } = connection;
    const context = diff.fontContext, version = this.textVersion;
    if (textOnly || context && connection.comparisonVersion === version && sameFonts(target, context)) return diff.reliable ? diff : null;
    // A migrated text diff can be shared while its HTML formats have diverged.
    if (context && connection.comparisonVersion !== version)
      diff = connection.editorDiff = new diffIndex(diff.html, diff.pdf, diff.start, diff.targetStart, diff.changed, diff);
    if (!diff.reviewRanges && !spans) diff.reviewRanges = diff.parts.filter(part => part.inconsistent);
    if (!diff.reviewRanges) {
      diff.reviewRanges = [];
      const left = this.normalized, right = target.normalized;
      const h = lowerBound(left.starts, base), p = lowerBound(right.starts, targetBase);
      const [from, to, at, stop] = reversedSpans ? reverseRangeKeys : forwardRangeKeys;
      for (const span of spans) {
        if (!span.changed) continue;
        const a = left.starts[h + span[from]] ?? left.ends.at(-1), x = right.starts[p + span[at]] ?? right.ends.at(-1);
        const html = this.raw.slice(a, span[from] === span[to] ? a : left.ends[h + span[to] - 1]);
        const pdf = target.raw.slice(x, span[at] === span[stop] ? x : right.ends[p + span[stop] - 1]);
        if (significantText(html) !== significantText(pdf)) diff.reviewRanges.push(new diffIndex(html, pdf, a - base, x - targetBase, true));
      }
    }
    const runs = this.formats && target?.fontRuns(targetBase, connection.targetEnd);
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
    Object.defineProperty(diff, 'fontContext', { configurable: true, value: fontContext(target) });
    return diff.reliable ? diff : null;
  }
  remember(start, end, target, targetStart, targetEnd, alignment) {
    if (targetStart && typeof targetStart === 'object')
      [targetStart, targetEnd, alignment] = [targetStart.start, targetStart.end, targetEnd];
    if (start > end || targetStart > targetEnd) return null;
    const { adjacent, blockStart, previous, connection: aligned, extend, recover, reverse, change } = alignment || {};
    if (adjacent) {
      const x = start - adjacent.end, y = targetStart - adjacent.targetEnd;
      const merge = blockStart === undefined ? (x < 0 ? y === 0 : y < 0)
        : adjacent.targetStart >= blockStart && adjacent.start <= start && adjacent.targetStart <= targetStart
          && Math.max(Math.abs(x), Math.abs(y)) <= 8;
      const joined = merge && this.remember(adjacent.start, Math.max(adjacent.end, end), target,
        adjacent.targetStart, Math.max(adjacent.targetEnd, targetEnd), { extend: adjacent });
      if (joined) return joined;
    }
    const state = this.connections.get(target) || {}, ranges = state.ranges || [];
    const index = ranges.findIndex(item => item.start === start && item.end === end), existing = ranges[index];
    const at = extend && extend !== existing ? ranges.indexOf(extend) : -1;
    if (existing && existing.targetStart === targetStart && existing.targetEnd === targetEnd) {
      if (at >= 0) ranges.splice(at, 1);
      return existing;
    }
    let diff;
    if (!aligned) {
      const left = normalizedRange(this, start, end), right = normalizedRange(target, targetStart, targetEnd);
      const html = left.text, pdf = right.text;
      if (!html && !pdf) return null;
      diff = textDiff(html, pdf, true, !recover || Math.max(html.length, pdf.length) <= 128 ? Infinity : 128, recover);
      if (diff.distance > 128 && diff.parts.some(part => part.changed && Math.max(part.html.length, part.pdf.length) > 128)
        || recover && diff.distance > 32 && !diff.parts.some(part => !part.changed && /[\p{L}\p{N}]{2}/u.test(part.html))) {
        if (!recover) return null;
        const words = html.includes('...') || pdf.includes('...') ? /\S+?\.(?=\.|\s|$)|\S+\s*|\s+/gu : /\S+\s*|\s+/gu;
        const body = /[\p{L}\p{N}]{3}/u;
        for (const part of localTextDiff(html.match(words) || [], pdf.match(words) || [], true, 512, undefined, false).parts) {
          if (!body.test(part.html) || part.changed && !textDiff(part.html, part.pdf, true).parts
            .some(span => !span.changed && body.test(span.html))) continue;
          const [b, y] = extendPageRange(html, pdf, part.end, part.targetEnd, 1, false, /^[\p{L}\p{N}\p{Pd}.]{2}$/u);
          const kept = this.remember(start + left.starts[part.start], start + left.ends[b - 1], target,
            targetStart + right.starts[part.targetStart], targetStart + right.ends[y - 1]);
          if (kept) kept.recovered = true;
        }
        return null;
      }
    }
    const connection = extend || diffIndex.between(this, start, end, target, targetStart, targetEnd, previous);
    if (extend) {
      extend.editorDiff = extend.gap = extend.recovered = undefined;
      extend.append(this.raw.slice(extend.end, end), target.raw.slice(extend.targetEnd, targetEnd), end, targetEnd);
      extend.changed = extend.html !== extend.pdf;
    }
    Object.assign(connection, { distance: (aligned || diff).distance, spans: aligned ? aligned.spans : diff.parts,
      reversedSpans: !!aligned && !!aligned.reversedSpans !== !!reverse });
    if (previous?.editorDiff) this.compare(connection, false, change);
    state.ranges = ranges === state.preparedRanges ? ranges.slice() : ranges;
    if (at >= 0) state.ranges.splice(at, 1);
    if (existing) state.ranges.splice(at >= 0 && at < index ? index - 1 : index, 1);
    state.ranges.unshift(connection);
    state.ranges.length = Math.min(state.ranges.length, Math.max(16, this.raw.length));
    this.connections.set(target, state);
    return connection;
  }
  range(target, start, end, reverse = false, connection, marked = false) {
    if (start > end) return null;
    const keys = reverse ? reverseRangeKeys : forwardRangeKeys, [begin, stop, mappedBegin] = keys;
    const containing = item => covers(item, start, end, keys);
    let connections = connection ? noConnections : this.targetConnections(target, false);
    connection ||= start < end && connections.find(containing);
    if (!connection) {
      const ordered = start < end ? connections.toSorted((a, b) => a[begin] - b[begin]) : noConnections;
      for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1], b = ordered[i];
        if (a[stop] >= end || b[begin] <= Math.max(start, a[stop]) || a.end > b.start || a.targetEnd > b.targetStart
          || Math.max(b.start - a.end, b.targetStart - a.targetEnd) > 2048) continue;
        if (a.gap?.next !== b) a.gap = { next: b, connection: this.remember(a.end, b.start, target, a.targetEnd, b.targetStart) };
        if (a.gap.connection && containing(a.gap.connection)) connection = a.gap.connection;
      }
    }
    if (!connection) {
      if (target.normalized) this.#connectPage(target);
      connections = this.targetConnections(target, false).toSorted((a, b) => a[begin] - b[begin]).flatMap((b, i, ordered) => {
        const gap = ordered[i - 1]?.gap;
        return gap?.next === b && gap.connection ? [gap.connection, b] : [b];
      });
      connection = start < end && connections.find(containing);
    }
    let first = Infinity, last = -1, covered = start;
    for (const item of connection ? [connection] : connections) {
      if (!connection && !(start === end ? containing(item) : overlaps(item, start, end, keys))) continue;
      const diff = this.compare(item, true);
      if (!diff) continue;
      if (item[begin] > covered) return null;
      covered = Math.max(covered, item[stop]);
      const hit = mapDiffRange(diff, start - item[begin], end - item[begin], reverse, marked);
      if (!hit) continue;
      first = Math.min(first, item[mappedBegin] + hit.start);
      last = Math.max(last, item[mappedBegin] + hit.end);
      // An overlapping match may end here before the connection containing the insertion.
      if (start === end && last >= first) { connection = item; break; }
    }
    if (covered < end || last < first || last === first && reverse) return null;
    const source = (reverse ? target : this).raw.slice(start, end), destination = (reverse ? this : target).raw.slice(first, last);
    return { start: first, end: last, connection, approximate: source !== destination && significantText(source) !== significantText(destination) };
  }
  // Resolve either direction through the confirmed mapping and the same bounded search.
  locate(target, entry, reverse = false, scope, marked = false, { visiblePage = false } = {}) {
    const explicit = !visiblePage && entry.range, destination = reverse ? this : target;
    const mapped = !explicit && this.range(target, entry.start, entry.end, reverse, undefined, marked);
    if (visiblePage && !mapped) return null;
    if (mapped && (visiblePage && entry.text !== this.raw.slice(entry.start, entry.end)
      ? significantText(entry.text) === significantText(destination.raw.slice(mapped.start, mapped.end)) : !mapped.approximate)) return mapped;
    const hit = explicit || destination.search(entry, scope) || mapped;
    if (!hit || hit === mapped || visiblePage) return hit || null;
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
    const full = target?.layer ? this.prepared?.full || this.#fullIndex : target;
    const index = !target?.layer || matchingPage(full, target) ? full : undefined;
    const items = cached ?? [], ranges = [], edges = [], ordered = [];
    const prepared = this.connections.get(target)?.prepared, number = /^[^\p{L}\d]*(\d+)[^\p{L}\d]*$/u;
    const scanText = !cached && (!target || index), live = scanText && !connections.length ? this.livePairs : connections;
    const pairs = missingOnly && !live.length ? this.targetConnections(target?.layer ? this.prepared?.full : target) : live;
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
      for (const { start, end, targetStart, sourceEdge, targetEdge, changed, pdf } of base === null ? noConnections : diff.parts) {
        if (index && sourceEdge > start && targetEdge > targetStart)
          edges.push({ sourceStart: connection.start + start, sourceEnd: connection.start + sourceEdge,
            targetStart: base + connection.targetStart + targetStart, targetEnd: base + connection.targetStart + targetEdge });
        if (!diff.reviewRanges.length || changed || !/\p{L}/u.test(pdf)) continue;
        first ??= start;
        last = end;
      }
      const nearby = diff.reviewRanges.length && pairs.length > 1
        ? pairs.filter(pair => pair.end >= connection.start && pair.start <= connection.end) : noConnections;
      review: for (const part of diff.reviewRanges) {
        const { html, pdf } = part, left = number.exec(html), right = number.exec(pdf), digits = left && right;
        const comparison = digits ? { html: left[1], pdf: right[1] } : { html, pdf };
        const from = connection.start + part.start + html.indexOf(comparison.html), end = from + comparison.html.length;
        const outside = base !== null && (first === undefined || part.end <= first || part.start >= last);
        const value = significantText(this.raw.slice(from, end));
        const insideWord = outside && connection.target.sourcePages?.length > 1 && /^\p{L}+$/u.test(value)
          && (from > connection.start && /\p{L}/u.test(this.raw[from - 1]) || end < connection.end && /\p{L}/u.test(this.raw[end]));
        const missing = outside && !insideWord && /[\p{L}\p{N}]/u.test(html) && (!pdf.trim() || /\p{L}/u.test(html) && !/\p{L}/u.test(pdf));
        if (missingOnly && !missing) continue;
        let prior = true;
        for (const other of nearby) {
          if (other === connection) { prior = false; continue; }
          if (!covers(other, from, end) || other.end === from && other.start !== from) continue;
          if (prior && !missing) continue review;
          if (value && this.range(other.target, from, end, false, other)?.approximate === false) continue review;
        }
        if (missing) ranges.push({ sourceStart: from, sourceEnd: end });
        else {
          const hunk = diff.hunks?.get(part.targetStart);
          if (hunk?.distance <= 128 && hunk.html === comparison.html && hunk.pdf === comparison.pdf)
            Object.defineProperty(comparison, 'comparisonDiff', { value: hunk, writable: true });
          const targetStart = connection.targetStart + part.targetStart + pdf.indexOf(comparison.pdf);
          this.#addCandidate(items, { sourceStart: from, sourceEnd: end, comparison,
            pdfRange: { index: connection.target, start: targetStart, end: targetStart + comparison.pdf.length } });
        }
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
      const bounded = start < end && (start > 0 || end < index.raw.length);
      const view = bounded ? normalizedRange(index, start, end, start) : undefined;
      let [match, duplicate] = index?.matches([html], view, { limit: 2 }) || noConnections;
      if (bounded && !match) [match, duplicate] = index.matches([html], undefined, { limit: 2 });
      let anchor = !duplicate && fits(match) ? match : null;
      if (!anchor && left && right && start < end && this.raw.slice(left.sourceEnd, right.sourceStart).trim() === html.trim()) {
        const text = index.raw.slice(start, end);
        const gap = { start: end - text.trimStart().length, end: start + text.trimEnd().length };
        if (gap.start < gap.end && fits(gap)) anchor = gap;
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
    const absent = items.filter(item => item.missing);
    if (!items.missingRanges) absent.sort(sourceOrder);
    const disabled = fontKeys.filter(key => !fonts.includes(key)), candidates = [];
    let last, previous, nearby, missingAt = 0, missingEnd = -Infinity;
    for (const span of spans) {
      const { sourceStart, sourceEnd, font: pdfFont } = span;
      if (last?.sourceStart === sourceStart && last.sourceEnd === sourceEnd) continue;
      const htmlFont = this.formats[sourceStart];
      if (disabled.length && !fonts.some(key => typeof pdfFont[key] === 'boolean' && pdfFont[key] !== htmlFont[key])) continue;
      last = span;
      while (absent[missingAt]?.sourceStart <= sourceStart) missingEnd = Math.max(missingEnd, absent[missingAt++].sourceEnd);
      if (missingEnd > sourceStart || absent[missingAt]?.sourceStart < sourceEnd) continue;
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
        nearby = items[lowerBound(items, sourceStart, range => range.sourceEnd)];
        candidates.push(previous = { sourceStart, sourceEnd, font, htmlFont, formats: [] });
      }
      previous.sourceEnd = sourceEnd;
      previous.formats.push({ font, htmlFont });
      previous.reviewStart = nearby?.sourceStart <= previous.sourceEnd ? nearby.sourceStart : previous.sourceStart;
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
    const matches = [], query = [''], exact = { anchors, wholeWords, limit: 2 };
    const passages = blocks ? blocks.length - 1 : queries?.length ?? 1;
    let stop = blocks?.length ? lowerBound(pdf.starts, blocks[0]) : 0;
    for (let block = 0; block < passages; block++) {
      const passage = blocks || !queries ? pdf.text : queries[block], begin = blocks ? stop : 0;
      stop = blocks ? lowerBound(pdf.starts, blocks[block + 1]) : passage.length;
      const last = stop - begin - sample;
      if (last < 0) continue;
      const shortContext = blocks && contextual && last >= 8 && stop - begin <= 32;
      const found = align ? [] : matches, first = found.length, scope = { block, begin, stop };
      for (let i = 0, count = step ? Math.ceil(last / step) : Math.min(last, 4); i <= count; i++) {
        const at = begin + (step ? Math.min(i * step, last) : Math.floor(last * i / (count || 1)));
        query[0] = passage.slice(at, at + sample);
        if (blocks && !/\p{L}{2}/u.test(query[0])) continue;
        const start = pdf?.starts[at], end = pdf?.ends[at + sample - 1];
        const pair = connections?.find(item => covers(item, start, end, reverseRangeKeys));
        let hit = pair && this.range(page, start, end, true, pair), duplicate;
        if (!hit || hit.approximate) [hit, duplicate] = findMatches(this, query, haystack, exact);
        if (duplicate) {
          if (!blocks || !contextual) continue;
          let before = passage.slice(Math.max(begin, at - 32), at), after = passage.slice(at + sample, Math.min(stop, at + sample + 32));
          if (!shortContext) { before = before.trim(); after = after.trim(); }
          if (!shortContext && before.length + after.length < sample) continue;
          hit = findMatches(this, query, haystack, { anchors, wholeWords, before, after, best: true, contextual: shortContext });
          if (hit?.approximate || !shortContext && !(hit?.score >= sample)) continue;
        }
        if (hit) found.push({ at, start: lowerBound(haystack.starts, hit.start),
          end: lowerBound(haystack.starts, hit.end), ...(blocks && { context: hit.score }), ...(blocks && !align && scope) });
      }
      if (blocks && found.length === first + 1) {
        const only = found[first];
        query[0] = shortContext && only.context !== undefined
          ? passage.slice(begin, stop).trim() : passage.slice(only.at, only.at + sample);
        if (findMatches(page, query, pdf, { anchors: true }).length > 1) found.pop();
      }
      let range;
      for (let i = 0, count = align ? found.length - Number(!blocks) : 0; i < count;) {
        const anchor = found[i++], following = found[i] ?? anchor;
        let nextIndex = i;
        if (blocks && following.start - anchor.start > following.at - anchor.at + 32) {
          for (let k = i + 1; found[k]?.at <= anchor.at + sample * 4; k++) {
            if (found[k].start > anchor.start && found[k].start < following.start) { nextIndex = k; break; }
          }
        }
        const next = found[nextIndex] ?? anchor, end = next.end, targetEnd = next.at + sample, length = targetEnd - anchor.at;
        if (length > 2048 || next !== anchor && next.start <= anchor.start) continue;
        const distanceFrom = (pdfStart, htmlStart, budget) =>
          textDiff(passage.slice(pdfStart, targetEnd), haystack.text.slice(htmlStart, end), false, budget).distance;
        const limit = Math.min(32, Math.max(12, Math.floor(length * .2)));
        const distance = distanceFrom(anchor.at, anchor.start, limit);
        if (distance > limit) continue;
        i = nextIndex;
        let merged = Infinity;
        if (range && range.targetEnd >= anchor.at && range.end >= anchor.start) {
          const budget = 128 - range.distance;
          const suffix = end >= range.end ? distanceFrom(range.targetEnd, range.end, budget) : Infinity;
          merged = suffix <= budget ? range.distance + suffix : distanceFrom(range.at, range.start, 128);
        }
        if (merged <= 128) Object.assign(range, { targetEnd, end, distance: merged });
        else matches.push(range = { ...anchor, ...scope, targetEnd, end, distance });
      }
    }
    return matches;
  }
  search(entry, scope = null) {
    const offset = scope?.start || 0, haystack = scope ? normalizedRange(this, offset, scope.end, offset) : this.normalized;
    const before = normalized(entry.before).text.trim(), after = normalized(entry.after).text.trim();
    return this.matches([entry.text], haystack, { before, after, best: true }) || this.matches([significantText(entry.text)],
      compact(haystack), { before: significantText(before), after: significantText(after), best: true });
  }
  locateSource(chunks, reviewMissing = true) {
    const first = chunks[0], last = chunks.at(-1), { items } = this.getDifferences(chunks.map(chunk => chunk.index));
    if (reviewMissing) for (const { missing, comparison, sourceStart, sourceEnd } of items) {
      if (!missing) continue;
      for (const { index, start, end } of chunks) {
        const anchor = this.missingRange(index, sourceStart, sourceEnd, comparison);
        if (anchor && anchor.start < anchor.end && overlaps(anchor, start, end))
          return { hit: { start: sourceStart, end: sourceEnd }, missing: comparison, difference: { ...comparison, missing: true } };
      }
    }
    const { full } = this.prepared, from = first.index === full ? 0 : matchingPage(full, first.index)?.start;
    const start = from + first.start, end = (last.index === first.index ? from : matchingPage(full, last.index)?.start) + last.end;
    const entry = first.index.entry(first.start, first.end, undefined,
      chunks.map(({ index, start, end }) => index.raw.slice(start, end)).join("\n"));
    entry.after = last.index.raw.slice(last.end, last.end + 160);
    const left = this.connections.get(first.index)?.scope, right = this.connections.get(last.index)?.scope;
    const scope = left && right && left.start <= right.start ? { start: left.start, end: right.end } : null;
    const mapped = start < end
      && (first === last || significantText(full.raw.slice(start, end)) === significantText(entry.text))
      && this.range(full, start, end, true, this.targetConnections(full).find(pair => covers(pair, start, end, reverseRangeKeys)));
    const hit = mapped && (mapped.connection || !mapped.approximate) ? mapped
      : first === last ? this.locate(first.index, entry, true, scope) : this.search(entry, scope);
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
