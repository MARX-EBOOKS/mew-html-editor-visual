import { diffIndex, sourceEdge, targetEdge, fontKeys, extendPageRange, changedRange, normalized, lowerBound, significantText, compact, textDiff, commonRun, forwardRangeKeys, reverseRangeKeys } from './pdf-selection-diff.js';
const t = globalThis.MewTranslate || String.raw;
const wordBefore = /(?<=([\p{L}\p{M}\p{N}_'’-]+))/uy, wordAfter = /[\p{L}\p{M}\p{N}_'’-]+/uy;
const neighborBefore = /(?<=(\S+[^\S\r\n]*))/uy, neighborAfter = /[^\S\r\n]*\S+/uy;
const validRange = (raw, start, end) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end <= raw.length;
const covers = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] <= start && range[stop] >= end;
const overlaps = (range, start, end, [begin, stop] = forwardRangeKeys) => range[begin] < end && range[stop] > start;

const byStart = (a, b) => a.start - b.start;
const sameStyle = (a, b) => a.italic === b.italic && a.bold === b.bold && a.name === b.name;
const fontContext = ({ parts, pages, fontVersion }) => ({ parts, pages, fontVersion });
const lineStart = (raw, at) => raw.lastIndexOf('\n', at - 1) + 1;
function lineEnd(raw, at) {
  const end = raw.indexOf('\n', at);
  return end < 0 ? raw.length : end;
}
function* gapLines(raw, from, to, source = true) {
  for (const line of raw.slice(from, to).matchAll(/\S[^\r\n]*/gu)) {
    const start = from + line.index, text = line[0].trimEnd(), end = start + text.length;
    // A gap can begin inside a word. Only an exact multiword match can recover a partial line.
    const partial = source && (raw.slice(lineStart(raw, start), start).trim() || raw.slice(end, lineEnd(raw, end)).trim());
    if (partial && singleWord(text)) continue;
    const view = normalized(text, null), compacted = significantText(view);
    if (compacted) yield { start, stop: to, end, text: compacted, partial: !!partial, view };
  }
}

// Detached punctuation does not add a word. Keep standalone punctuation as a token.
const singleWord = text => /^\S+$/u.test(text.replace(/\p{P}/gu, '').trim() || text.trim());

function missingAt(missing, start, end) {
  const item = missing[lowerBound(missing, start === end ? start : start + 1, part => part.sourceEnd)];
  if (start === end ? item?.sourceStart <= end : item?.sourceStart < end) return item;
}
function documentIndex(documents, pdf, numbers) {
  const index = documents?.get(pdf)?.get(numbers ? `pages:${numbers.join(',')}` : '');
  return index?.normalized ? index : undefined;
}
function pageRange({ start, end, endBias }, page) {
  const a = Math.max(start, page.start), b = Math.min(end, page.end);
  if (a > b || a === b && (start !== end || endBias && a === page.start)) return null;
  const range = { start: a - page.start, end: b - page.start };
  if (endBias !== undefined) range.endBias = endBias;
  return range;
}
function matchingPage(index, target) {
  if (!index?.pages?.length || !target?.layer) return;
  const number = target.number ?? Number(target.layer.closest?.('.page')?.dataset.pageNumber);
  const page = index.pages.find(entry => entry.number === number);
  if (page && index.raw.slice(page.start, page.end) === target.raw) return page;
}
function* connectionGaps(ordered, at, end, blocks) {
  const [start, stop] = blocks ? reverseRangeKeys : forwardRangeKeys;
  let left, block = 1;
  for (let i = 0; i <= ordered.length; i++) {
    const next = ordered[i], limit = Math.min(next?.[start] ?? end, end);
    while (blocks?.[block] <= limit) {
      const edge = blocks[block++];
      if (at < edge) yield [at, edge];
      at = Math.max(edge, at);
    }
    if (at < limit) yield [at, limit, left, next];
    if (limit === end) break;
    if (next[stop] > at) { left = next; at = next[stop]; }
  }
}

// One numeric key per raw interval while both offsets fit safely in a JS integer.
const hitKey = (start, end, length) => length < 2 ** 26 ? start * (length + 1) + end : start + ':' + end;
function normalizedRange(index, start, end) {
  return start === 0 && end === index.raw.length ? index.normalized : normalized(index.raw.slice(start, end), start);
}

const queueStart = item => item.reviewStart ?? item.pdfSource?.start ?? item.sourceStart;
function clippedChange({ sourceStart, sourceEnd, comparison }, start, end) {
  const a = Math.max(start, sourceStart), b = Math.min(end, sourceEnd), { html, pdf } = comparison;
  const whole = a === sourceStart && b === sourceEnd;
  if (!whole && pdf && html.length !== pdf.length) return;
  const raw = whole ? pdf : pdf.slice(a - sourceStart, b - sourceStart);
  return { start: a - start, end: b - start, raw, pdf: raw.replace(/[-\u00ad\u2010\u2011]\n/gu, '') };
}
const sourceOrder = (a, b) => a.sourceStart - b.sourceStart || a.sourceEnd - b.sourceEnd;
const shiftRanges = (ranges, offset) => ranges.map(range => ({ ...range, start: range.start + offset, end: range.end + offset }));
class PdfConnections {
  get items() { return this.prepared?.differences?.items ?? []; }
  // A review queue also includes fonts whose ends can be out of order.
  *differencesIn(start, end, first) {
    const { items } = this;
    first ??= lowerBound(items, start, (item, i) => this.endsInQueue?.[i] ?? item.reviewEnd ?? item.sourceEnd);
    for (let i = first; i < items.length; i++) {
      const { sourceStart: a, sourceEnd: b } = items[i];
      if (queueStart(items[i]) > end) break;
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
  targetConnections(target, order) {
    if (Array.isArray(target)) return target.flatMap(page => this.targetConnections(page));
    const state = this.connections.get(target), ranges = state?.ranges;
    if (!order || !ranges || state.prepared && ranges.length < 2) return ranges ?? [];
    return state[order] ??= ranges.toSorted(order === 'bySource' ? byStart : (a, b) => a.targetStart - b.targetStart);
  }
  get fontsCurrent() {
    const { fonts, pages } = this.prepared ?? {};
    return !!fonts && pages.every((p, i) => p.parts === fonts[i].parts && p.pages === fonts[i].pages && p.fontVersion === fonts[i].fontVersion);
  }
  entry(start, end, marked, text = this.raw.slice(start, end)) {
    return { index: this, start, end, marked, text };
  }
  candidateEntry(item) {
    if (item.pdfSource) return item.pdfSource;
    const { sourceStart: start, sourceEnd: end, font, target, comparison } = item;
    const entry = this.entry(start, end, true, item.text ?? comparison?.html);
    entry.id = item.id ||= `${font ? 'font:' : ''}${start}:${end}`;
    if (font) {
      item.text = entry.text;
      const hit = target && this.range(target, start, end);
      if (hit) item.pdfRange = { index: target, start: hit.start, end: hit.end };
    }
    if (item.pdfRange) entry.pdfRange = item.pdfRange;
    entry.difference = comparison || font && { html: entry.text, pdf: entry.text, fonts: [font] };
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
      const offset = layer?.parts ? page.start : 0, spans = layer?.parts ?? parts;
      for (let at = lowerBound(spans, start - offset + 1, part => part.end); spans[at]?.start < end - offset; at++) {
        const part = spans[at], a = Math.max(start, part.start + offset), b = Math.min(end, part.end + offset);
        if (a >= b || !this.raw.slice(a, b).trim()) continue;
        const style = part.font || { name: '', italic: null, bold: null }, last = runs.at(-1);
        if (last && sameStyle(last, style) && !this.raw.slice(last.end, a).trim()) last.end = b;
        else runs.push({ ...style, start: a, end: b });
      }
    }
    return runs;
  }
  fontEdits(start, end, font) {
    const ranges = Array.isArray(start) ? start : [{ sourceStart: start, sourceEnd: end, font }];
    const { source, raw, formats } = this, tags = new Map(), desired = new Map();
    for (const { sourceStart, sourceEnd, font } of ranges) {
      start = sourceStart; end = sourceEnd;
      while (start < end && /\s/u.test(raw[start])) start++;
      while (end > start && /\s/u.test(raw[end - 1])) end--;
      for (let at = start; at < end; at++) {
        const style = formats[at];
        for (const key of fontKeys) {
          if (typeof font[key] !== 'boolean' || !style || (style[key] === font[key] && font[key])) continue;
          for (const tag of style.tags || []) if (typeof tag[key] === 'boolean') {
            if (!tags.has(tag)) tags.set(tag, new Set());
            tags.get(tag).add(key);
          }
          if (style[key] !== font[key]) desired.set(at, font);
        }
      }
    }
    if (!desired.size && !tags.size) return [];
    const keys = ranges.length === 1 ? fontKeys.filter(key => ranges[0].font[key] && !formats[start]?.[key]) : [];
    const a = this.starts[start], b = this.ends[end - 1];
    // Move a plain neighboring tag across the selection, preserving its spelling.
    if (!tags.size && keys.length === 1 && !source.slice(a, b).includes('<')) {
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
    const edits = [], replace = (start, end, text) => edits.push({ start, end, text, expected: source.slice(start, end) });
    // Keep the original attribute owner once. Restore styling at text boundaries inside links.
    for (const [tag, removed] of tags) {
      if (!tag.closing) return [];
      let open = tag.open.replace(/\sstyle\s*=\s*(["'])(.*?)\1/i, (attribute, quote, css) => {
        const rest = css.split(';').filter(rule => rule.trim() && !(removed.has('italic') && /^\s*font-style\s*:/i.test(rule))
          && !(removed.has('bold') && /^\s*font-weight\s*:/i.test(rule))).join(';');
        return rest ? ' style=' + quote + rest + quote : '';
      });
      const unwrap = removed.has('italic') && /^(i|em)$/.test(tag.name) || removed.has('bold') && /^(b|strong)$/.test(tag.name);
      if (unwrap) open = open.replace(/^<\w+/, '<span');
      if (/^<span\s*>$/i.test(open)) open = '';
      replace(tag.start, tag.openEnd, open);
      replace(tag.fontCloseStart, tag.closeEnd, !open ? '' : unwrap ? '</span>' : tag.closing);
      for (let i = tag.rawStart; i < tag.rawEnd; i++) if (!desired.has(i)) desired.set(i, null);
    }
    const runs = [];
    for (const at of [...desired.keys()].sort((a, b) => a - b)) {
      const style = formats[at], next = desired.get(at), last = runs.at(-1);
      const wrap = key => (next?.[key] ?? style[key]) && (!style[key] || style.tags?.some(tag => tags.get(tag)?.has(key)));
      const italic = wrap('italic'), bold = wrap('bold');
      if (!italic && !bold) continue;
      if (last?.stop === at && last.italic === italic && last.bold === bold) last.stop++;
      else runs.push({ at, stop: at + 1, italic, bold });
    }
    for (const { at, stop, italic, bold } of runs) {
      const segments = this.sourceSegments(at, stop, true);
      for (const { start, end } of segments) {
        let text = source.slice(start, end);
        if (italic) text = '<i>' + text + '</i>';
        if (bold) text = segments.length > 1 ? '<span style="font-weight:bold">' + text + '</span>' : '<b>' + text + '</b>';
        replace(start, end, text);
      }
    }
    return edits;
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
  textEdits(start, end, replacement, draft) {
    if (!validRange(this.raw, start, end) || typeof replacement !== 'string') throw new Error(t`无效的可见文字替换范围`);
    const index = draft ?? this, segments = this.sourceSegments(start, end, !!draft || !/[\r\n]/u.test(this.raw.slice(start, end)), index);
    // A draft already contains escaped edits. Count entities and astral characters as one glyph.
    const text = draft ? replacement : replacement.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const units = segments.length > 1 && text.match(/&(?:amp|lt|gt);|./gsu);
    let at = 0;
    return segments.map(({ start, end }, i) => {
      const from = at;
      if (units) at = i === segments.length - 1 ? units.length
        : at + [...index.raw.slice(lowerBound(index.starts, start), lowerBound(index.starts, end))].length;
      return { start, end, text: units ? units.slice(from, at).join('') : text, expected: index.source.slice(start, end) };
    });
  }
  mergeFontEdits(edits, formats, documentModel) {
    if (!formats.some(f => edits.some(e => f.start < e.end && e.start < f.end))) return edits.concat(formats);
    // Keep escaped replacements and remap their segments across moved tags.
    const draft = new window.MewEditorCore.DocumentModel({ text: documentModel.applyEdits(formats).source });
    const index = draft.parse(this.document);
    const remapped = edits.flatMap(({ start, end, text }) =>
      this.textEdits(lowerBound(this.starts, start), lowerBound(this.starts, end), text, index));
    const { source } = draft.applyEdits(remapped), { start, oldEnd, newEnd } = changedRange(this.source, source);
    return [{ start, end: oldEnd, text: source.slice(start, newEnd) }];
  }
  candidateEdits({ sourceStart: start, sourceEnd: end, font, comparison, missing, readOnly, changes }) {
    if (missing || readOnly) return [];
    if (font) return this.fontEdits(start, end, font);
    if (changes) return changes.flatMap(part => this.textEdits(start + part.start, start + part.end, part.pdf));
    return this.starts[start] < this.ends[start - 1] || this.starts[end] < this.ends[end - 1] ? [] : this.textEdits(start, end, comparison.pdf);
  }
  // A queue item and its editor suggestion share one lazy edit, also for a clipped selection.
  reviewItem(item) {
    const { index } = item.pdfSource ?? this.candidateEntry(item);
    let edits;
    item.options ??= [{
      id: item.font ? 'format' : 'pdf',
      get edits() { return edits ??= index.candidateEdits(item); }
    }];
    return item;
  }
  pattern(candidate) {
    this.reviewItem(candidate);
    const { sourceStart: start, sourceEnd: end, font, comparison } = candidate, { raw, starts, ends } = this;
    if (candidate.missing || !validRange(raw, start, end)) return candidate;
    wordBefore.lastIndex = start; wordAfter.lastIndex = end;
    let before = start - (wordBefore.exec(raw)?.[1].length || 0), after = end + (wordAfter.exec(raw)?.[0].length || 0);
    // Emphasis inside a word is transparent; adjacent labels still delimit the word.
    const boundary = i => starts[i] > ends[i - 1] && (this.formats?.[i]?.tags === this.formats?.[i - 1]?.tags
      || !/[\p{L}\p{M}\p{N}]{2}/u.test(raw.slice(i - 1, i + 1)));
    for (let i = start; i > before; i--) if (boundary(i)) { before = i; break; }
    for (let i = end; i < after; i++) if (boundary(i)) { after = i; break; }
    const offset = starts[before] ?? this.source.length;
    candidate.options[0].range = font ? { start: starts[start], end: ends[end - 1] }
      : { start: offset, end: after > before ? ends[after - 1] : offset };
    let prefix = raw.slice(before, start), suffix = raw.slice(end, after);
    if (!/^../su.test(raw.slice(before, after)) && !/^../su.test(prefix + (comparison?.pdf ?? candidate.text ?? '') + suffix)
      || !font && prefix && suffix && starts[start] > ends[start - 1] && starts[end] > ends[end - 1]) {
      if (font) return candidate;
      neighborBefore.lastIndex = start; neighborAfter.lastIndex = end;
      prefix = neighborBefore.exec(raw)?.[1] || '';
      suffix = neighborAfter.exec(raw)?.[0] || '';
      // Ignore one outer punctuation mark in the visible context across tags.
      if (!/\p{P}$/u.test(suffix)) prefix = prefix.replace(/^\p{P}(?!\p{P})/u, '');
      else if (!/^\p{P}/u.test(prefix)) suffix = suffix.replace(/(?<!\p{P})\p{P}$/u, '');
      if (!prefix && !suffix) return candidate;
    }
    const change = font ? [candidate.text, ...fontKeys.map(key => font[key] !== candidate.htmlFont[key] ? font[key] : null)]
      : [comparison?.html, comparison?.pdf];
    return JSON.stringify([!!font, change, prefix, suffix]);
  }
  // A font publication changes the style projection, never the text edits or their anchors.
  getDifferences(pages = [], filter) {
    const state = this.connect(pages), { pairs, full } = state;
    if (!state.differences || !this.fontsCurrent) {
      const items = state.differences?.items ?? this.candidates(state.pages, pairs);
      state.fonts = state.pages.map(fontContext);
      state.differences = { index: this, connections: pairs, items, missing: items.missing };
      if (full?.pages?.some(p => p.breaks?.length)) state.differences.passages = this.targetConnections(full, 'bySource');
      state.review = null;
    }
    if (filter?.mappingOnly) return state.differences;
    const { text = true, fonts = fontKeys } = filter ?? {};
    if (fonts.length) state.differences.fontSpans ??= this.fontSpans(pairs);
    if (!filter) return state.differences;
    if (state.review?.text === text && state.review.fonts === fonts) return state.review;
    return state.review = this.reviewCandidates(state.differences, text, fonts);
  }
  fontSpans(pairs) {
    const spans = [];
    if (!this.formats) return spans;
    for (const { target, start: base, targetStart, targetEnd, parts } of pairs) {
      const runs = target?.fontRuns(targetStart, targetEnd, false, this);
      if (!runs?.length) continue;
      let first = 0;
      for (const part of parts) {
        const start = base + part.start, left = targetStart + part.targetStart, right = targetStart + part.targetEnd;
        const limit = Math.max(left + 1, right), min = Math.min(left + 1, right);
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
            const text = this.raw.slice(at, stop).trimStart(), sourceStart = stop - text.length;
            if (text) spans.push(Object.defineProperties({ sourceStart, sourceEnd: sourceStart + text.trimEnd().length, font }, {
              htmlFont: { value: htmlFont }, target: { value: target }
            }));
          }
        }
      }
    }
    return spans.sort(sourceOrder);
  }
  inherit(previous) {
    if (previous.raw !== this.raw) return;
    // Formatting belongs to this snapshot. The prepared character paths are read-only.
    for (const page of previous.prepared?.pages || []) this.connections.set(page, previous.connections.get(page));
  }
  connect(pages = []) {
    if (!Array.isArray(pages)) return this.#connectPage(pages);
    const prior = this.prepared?.pdf === this.pdf ? this.prepared : null;
    const full = this.#fullIndex || pages.find(page => page?.sourcePages) || prior?.full;
    const targets = new Set([full, ...pages, ...(this.environment.getTargets?.() || [])].filter(Boolean));
    if (prior?.full === full && prior?.pages?.length === targets.size &&
      prior.pages.every(page => targets.has(page) && this.connections.get(page)?.prepared)) return prior;
    for (const page of targets) this.#connectPage(page, full);
    pages = [...targets];
    return this.prepared = { pdf: this.pdf, full, pages, pairs: this.targetConnections(pages) };
  }
  #connectPage(page, full = page.layer && (this.#fullIndex || this.prepared?.full)) {
    const previous = this.connections.get(page);
    if (previous?.prepared && (!page.layer || previous.full === full)) return;
    const entry = matchingPage(full, page);
    const ranges = previous?.prepared || entry ? [] : previous?.ranges ?? [];
    const state = { full: page.layer && full, entry, ranges };
    this.connections.set(page, state);
    if (entry) this.#connectPage(full);
    else this.#alignPage(page, state);
    state.prepared = true;
  }
  #alignPage(page, state) {
    const pageEnd = page.raw.length, partial = page.layer && this.environment.getSourcePages?.()?.length > 1;
    if (state.ranges.some(pair => !pair.targetStart && pair.targetEnd === pageEnd)) return;
    const horizontal = page.horizontal || page.pages?.some(p => p.horizontal);
    // A page turn can split a word. Close a trailing footnote or column before the next page.
    const breaks = page.pages?.flatMap(({ breaks = [] }, i, pages) =>
      breaks.length && pages[i + 1] ? [...breaks, pages[i + 1].start] : breaks) ?? ((page.layer || horizontal) && page.breaks || []);
    const layout = breaks.length > 0, recover = !!(page.layer || page.sourcePages);
    if (this.raw === page.raw) return this.remember(0, pageEnd, page, 0, pageEnd);
    const pdf = page.normalized, html = this.normalized, word = layout ? null : undefined;
    const sourceBegin = this.raw.length - this.raw.trimStart().length, alignment = { recover, layout };
    if (recover && !partial && !breaks.some(at => /[-\u2010\u2011]\s*$/u.test(page.raw.slice(lineStart(page.raw, at - 1), at)))) {
      let start = breaks[0] || 0;
      const above = start && lineStart(page.raw, start - 1);
      if (above && commonRun(this.raw, page.raw, sourceBegin, above, 1) > start - above) start = above;
      const first = start && lowerBound(pdf.starts, start);
      const header = first && pdf.text.startsWith(html.text.trimStart().split(' ', 1)[0], first)
        && !html.text.includes(pdf.text.slice(0, first).trim());
      if (header) alignment.offset = first;
      if (this.remember(0, this.raw.length, page, header ? start : 0, pageEnd, alignment)) return;
    }
    const blocks = [0, ...breaks, pageEnd], ordered = !layout && !partial;
    let previous;
    for (const range of this.#passages(page, blocks, horizontal)) {
      // Later blocks may repeat a passage already aligned on an earlier page.
      const anchor = Math.max(sourceBegin, html.starts[range.start]);
      if (state.ranges.some(pair => !pair.recovered && covers(pair, anchor, html.ends[range.end - 1]))) continue;
      const { block, begin, stop } = range, text = pdf.text.slice(begin, stop);
      const base = begin - (alignment.offset ?? 0);
      const [pdfStart, htmlStart] = extendPageRange(text, html.text, range.at - begin, range.start, -1, word, alignment.path, base);
      const [pdfStop, htmlStop] = extendPageRange(text, html.text, range.targetEnd - begin, range.end, 1, word, alignment.path, base);
      let start = html.starts[htmlStart], end = html.ends[htmlStop - 1];
      let targetStart = pdf.starts[begin + pdfStart], targetEnd = pdf.ends[begin + pdfStop - 1];
      // An extension across a paragraph boundary must agree beyond the first token.
      const h = lineStart(this.raw, end), p = lineStart(page.raw, targetEnd);
      if (page.sourcePages?.length > 1 && h >= html.starts[range.end - 1] && p >= pdf.starts[range.targetEnd - 1]
        && singleWord(this.raw.slice(h, end)) && singleWord(page.raw.slice(p, targetEnd)))
        [end, targetEnd] = [html.ends[lowerBound(html.starts, h - 1) - 1], pdf.ends[lowerBound(pdf.starts, p - 1) - 1]];
      // Complete the two margins only when the line itself confirms the extension.
      const left = lineStart(this.raw, start), top = Math.max(blocks[block], pdf.ends[begin - 1] ?? 0, lineStart(page.raw, targetStart));
      const right = lineEnd(this.raw, end), bottom = Math.min(blocks[block + 1], pdf.starts[stop] ?? pageEnd, lineEnd(page.raw, targetEnd));
      const prefix = this.raw.slice(left, start), suffix = this.raw.slice(end, right).trimEnd();
      const before = page.raw.slice(top, targetStart), after = page.raw.slice(targetEnd, bottom).trimEnd();
      const from = previous?.end ?? sourceBegin, at = previous?.targetEnd ?? 0;
      if ((!previous || left >= from && top >= at) && prefix.trim() && before.trim()) {
        const opening = /^\p{L}{3,}\S*\s/u.exec(prefix)?.[0];
        const offset = opening && before.lastIndexOf(opening);
        const shared = offset === 0 ? opening.length : 0;
        const label = recover && singleWord(prefix.slice(shared)) && (singleWord(before.slice(shared)) || !/\p{L}/u.test(before));
        if (label || before.startsWith(prefix) || new diffIndex(prefix, before).align()) [start, targetStart] = [left, top];
        else if (offset > 0 && /\s/u.test(before[offset - 1]) && new diffIndex(prefix, before.slice(offset)).align())
          [start, targetStart] = [left, top + offset];
      }
      if (suffix && after) {
        const last = after.split(/\s+/u).at(-1), at = suffix.indexOf(last);
        const margin = at >= 0 && /\s/u.test(suffix[at + last.length]) ? suffix.slice(0, at + last.length) : suffix;
        if (singleWord(margin) && singleWord(after) || new diffIndex(margin, after).align()
          || h === start && p === targetStart && new diffIndex(this.raw.slice(h, end + margin.length), page.raw.slice(p, bottom)).align())
          [end, targetEnd] = [end + margin.length, targetEnd + after.length];
      }
      // An OCR line can border either side of a layout break. Both ends must be anchored.
      const bounded = !ordered && previous && (at === blocks[block] || targetStart === blocks[block] && at > blocks[block - 1]);
      if ((bounded || ordered && (previous || page.sourcePages)) && from < start && at < targetStart)
        this.remember(from, start, page, at, targetStart, bounded ? { bounded } : { recover });
      // Join runs split by the distance budget, keeping their shared anchor just once.
      const seam = range.seam;
      const join = seam && previous && from === html.ends[seam.end - 1] && at === pdf.ends[seam.targetEnd - 1];
      previous = join ? this.remember(from, end, page, at, targetEnd, { join: previous })
        : this.remember(start, end, page, targetStart, targetEnd);
      if (previous) previous.recovered = undefined;
    }
    if (ordered && previous && recover) {
      const ranges = state.ranges.filter(pair => !pair.recovered).sort(byStart);
      const gaps = [...connectionGaps(ranges, sourceBegin, this.raw.trimEnd().length)];
      state.ranges = state.ranges.filter(pair => !pair.recovered || gaps.some(([a, b]) => overlaps(pair, a, b)));
      const [start, end] = gaps.find(([a]) => a >= previous.end) || [];
      if (page.sourcePages && start < end) this.remember(start, end, page, previous.targetEnd, page.raw.trimEnd().length, { recover });
    }
    if (page.sourcePages || layout && state.ranges.length) this.#recoverPageGaps(page, state, blocks, sourceBegin, alignment.sharedRow);
  }
  #recoverPageGaps(page, state, blocks, sourceBegin, sharedRow) {
    const pending = [], { ranges } = state;
    const occupied = (a, b, keys) => ranges.some(pair => overlaps(pair, a, b, keys));
    for (const [a, b, left, right] of connectionGaps(this.targetConnections(page, 'bySource'), sourceBegin, this.raw.length)) {
      if (page.sourcePages && left && right && left.targetEnd <= right.targetStart) {
        const html = this.raw.slice(a, b), to = right.targetStart;
        const from = /\p{L}{2}/u.test(this.raw.slice(a - 1, a + 1)) ? Math.max(left.targetEnd, lineStart(page.raw, to)) : left.targetEnd;
        const pdf = page.raw.slice(from, to), text = significantText(html);
        const inline = singleWord(html) && !/[\r\n]/u.test(html + pdf.trim()) ||
          left.recovered && right.recovered && !/[\r\n]/u.test(html + pdf);
        if ((html === pdf || text && (!pdf.trim() || text === significantText(pdf) || inline))
          && !occupied(from, to, reverseRangeKeys)
          && this.remember(a, b, page, from, to, { wordwise: true, bounded: from > left.targetEnd })) continue;
      }
      // Adjacent paragraphs may share an OCR row even when the full alignment failed.
      let previous, previousRow;
      for (const line of gapLines(this.raw, a, b)) {
        const row = sharedRow?.(line);
        if (row != null && row === previousRow)
          Object.assign(previous, { row, end: line.end, partial: false, text: previous.text + line.text });
        else pending.push(previous = line);
        previousRow = row;
      }
    }
    if (!pending.length) return;
    // Claim exact phrases first. Only the remaining PDF gaps can supply a shared word.
    const gaps = () => connectionGaps(this.targetConnections(page, 'byTarget'), 0, page.raw.length, blocks);
    const connectLine = (line, hit, bounded = false) => {
      const tail = commonRun(this.raw, page.raw, line.end, hit.end, 1, Math.min(line.stop - line.end, hit.stop - hit.end));
      this.remember(line.start, line.end + tail, page, hit.start, hit.end + tail, { bounded, wordwise: bounded });
    };
    const free = Array.from(gaps(), ([a, b]) => ({ ...compact(normalizedRange(page, a, b)), stop: b }));
    const remaining = pending.filter(line => {
      if (occupied(line.start, line.end)) return false;
      for (const view of free) for (const at of page.matchPositions(line.text, view)) {
        const start = view.starts[at], end = view.ends[at + line.text.length - 1];
        if (/\S/u.test(page.raw[start - 1] || '') || /\S/u.test(page.raw[end] || '') || occupied(start, end, reverseRangeKeys)) continue;
        connectLine(line, { start, end, stop: view.stop });
        return false;
      }
      return true;
    });
    if (!remaining.length) return;
    const freeLines = new Map(), keys = line => line.view.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    for (const [a, b] of gaps()) for (const line of gapLines(page.raw, a, b, false)) {
      for (const key of new Set([lineStart(page.raw, line.start), ...keys(line)]))
        freeLines.set(key, freeLines.has(key) ? null : line);
    }
    for (const line of remaining) {
      const { start, end, row } = line;
      const hits = new Set((row == null ? keys(line) : [row]).map(key => freeLines.get(key)));
      hits.delete(undefined);
      const [hit] = hits;
      if (!hit || hits.size > 1 || occupied(hit.start, hit.end, reverseRangeKeys) || occupied(start, end)) continue;
      if (row != null && page.queryText.indexOf(hit.view) !== page.queryText.lastIndexOf(hit.view)) continue;
      if (!line.partial) { connectLine(line, hit, true); continue; }
      const words = diffIndex.words(this.raw.slice(start, end) + ' ', page.raw.slice(hit.start, hit.end) + ' ');
      for (const part of words.parts) if (!part.changed && /[\p{L}\p{N}]\s+[\p{L}\p{N}]/u.test(part.html))
        this.remember(start + part.start, start + sourceEdge(part), page, hit.start + part.targetStart, hit.start + targetEdge(part));
    }
  }
  remember(start, end, target, targetStart, targetEnd, alignment) {
    if (targetStart && typeof targetStart === 'object')
      [targetStart, targetEnd, alignment] = [targetStart.start, targetStart.end, targetEnd];
    if (start > end || targetStart > targetEnd) return null;
    const state = this.connections.get(target) ?? { ranges: [] }, { ranges } = state;
    const at = ranges.findIndex(item => item.start === start && item.end === end), existing = ranges[at];
    if (existing && existing.targetStart === targetStart && existing.targetEnd === targetEnd) return existing;
    if (state.prepared) return null;
    const { recover, bounded, layout, wordwise = recover } = alignment || {};
    const left = normalizedRange(this, start, end), right = normalizedRange(target, targetStart, targetEnd);
    const html = left.text, pdf = right.text;
    if (!html && !pdf) return null;
    const whole = recover && left === this.normalized && (layout || right === target.normalized);
    const path = wordwise ? diffIndex.words(html, pdf) : new diffIndex(html, pdf), parts = path.parts;
    if (!path.align(recover && targetStart ? Infinity : 128, whole || !recover && !bounded, layout)) {
      if (layout) {
        alignment.path = path;
        alignment.sharedRow = line => {
          const shared = path.mapRange(lowerBound(left.starts, line.start), lowerBound(left.starts, line.end), false, false, true);
          if (shared) return lineStart(target.raw, right.ends[shared.start]);
        };
        return null;
      }
      if (!recover || parts.length < 2) return null;
      for (const part of parts) {
        if (!part.pdf.trim() || !/[\p{L}\p{N}]/u.test(part.html) || part.changed && !new diffIndex(part.html, part.pdf).align()) continue;
        // A single initial inside unrelated OCR noise is not a shared word.
        if (!part.changed && !/\s/u.test(part.html.trim()) && [html[part.start - 1], pdf[part.targetStart - 1],
          html[sourceEdge(part)], pdf[targetEdge(part)]].some(ch => ch && !/\s/u.test(ch))) continue;
        const [b, y] = extendPageRange(html, pdf, part.end, part.targetEnd, 1, /^\S\S$/u);
        const from = left.starts[part.start], to = left.ends[b - 1], x = right.starts[part.targetStart], stop = right.ends[y - 1];
        if (ranges.some(pair => covers(pair, from, to) && covers(pair, x, stop, reverseRangeKeys))) continue;
        const kept = this.remember(from, to, target, x, stop);
        if (kept) kept.recovered = true;
      }
      return null;
    }
    if (whole && target.sourcePages) {
      const word = p => !p.changed && /\p{L}/u.test(p.pdf);
      const first = path.parts.find(word), last = path.parts.findLast(word);
      if (first && !html.slice(0, first.start).trim() && /\S.*\n/u.test(target.raw.slice(targetStart, right.ends[first.targetStart]))
        || last && !html.slice(last.end).trim() && /\n.*\S/u.test(target.raw.slice(right.starts[last.targetEnd - 1]))) return null;
    }
    // An unmatched paragraph after the last shared words cannot supply characters for an earlier line.
    if (whole && parts?.at(-1)?.changed && parts.length > 1) {
      const last = parts.at(-2), from = left.ends[sourceEdge(last) - 1], at = right.ends[targetEdge(last) - 1];
      const stop = lineEnd(this.raw, from);
      if (stop < this.raw.trimEnd().length && /\n\s*\n/u.test(this.raw.slice(stop)) && !/\n\s*\S/u.test(target.raw.slice(at)))
        return this.remember(start, stop, target, targetStart, target.raw.trimEnd().length, { wordwise: true });
    }
    const pair = path.project(this.raw.slice(start, end), target.raw.slice(targetStart, targetEnd), start, targetStart, left, right);
    const prior = alignment?.join;
    if (prior) {
      const a = start - prior.start, b = targetStart - prior.targetStart;
      prior.html += pair.html; prior.pdf += pair.pdf;
      prior.end = end; prior.targetEnd = targetEnd;
      prior.changed ||= pair.changed;
      prior.distance += pair.distance;
      for (const part of pair.parts) prior.cut(a + part.end, b + part.targetEnd, part.changed);
      return prior;
    }
    Object.defineProperty(pair, 'target', { value: target });
    if (existing) ranges.splice(at, 1);
    ranges.unshift(pair);
    state.bySource = state.byTarget = undefined;
    this.connections.set(target, state);
    return pair;
  }
  range(target, start, end, reverse = false, connection, marked = false) {
    if (start > end) return null;
    // Text layers are views of the document. Translate offsets without rediffing a clipped pair.
    if (!connection && target.normalized && !this.connections.has(target)) this.#connectPage(target);
    const { full, entry, ranges = [] } = this.connections.get(target) ?? {};
    if (entry) {
      if (reverse) return this.range(full, start + entry.start, end + entry.start, true, connection, marked);
      const hit = this.range(full, start, end, false, connection, marked);
      return hit && covers(entry, hit.start, hit.end)
        ? { ...hit, start: hit.start - entry.start, end: hit.end - entry.start } : null;
    }
    if (!connection && !ranges.length) return null;
    const keys = reverse ? reverseRangeKeys : forwardRangeKeys, [begin, stop] = keys;
    connection ||= start < end && ranges.find(item => covers(item, start, end, keys));
    const connections = connection ? [connection] : this.targetConnections(target, reverse ? 'byTarget' : 'bySource');
    let first = Infinity, last = -1, covered = start;
    for (const item of connections) {
      if (item[begin] > end) break;
      if (!connection && (start === end ? item[stop] < start : !overlaps(item, start, end, keys))) continue;
      if (item[begin] > covered) return null;
      covered = Math.max(covered, item[stop]);
      const hit = item.mapRange(start, end, reverse, marked);
      if (!hit) continue;
      first = Math.min(first, hit.start);
      last = Math.max(last, hit.end);
      if (start === end) { connection = item; break; }
    }
    if (covered < end || last < first) return null;
    const source = (reverse ? target : this).raw.slice(start, end), destination = (reverse ? this : target).raw.slice(first, last);
    // Keep detached labels in marked comparisons, but skip them for plain word lookup.
    const prefix = destination.length - source.length;
    if (source && prefix > 0 && destination.endsWith(source)
      && (destination[prefix - 1] === '\n' || !reverse && !marked && /^[^\p{L}]*\s$/u.test(destination.slice(0, prefix))))
      return { start: last - source.length, end: last, connection, approximate: false };
    return { start: first, end: last, connection, approximate: source !== destination && significantText(source) !== significantText(destination) };
  }
  // Project the same PDF anchor used by the candidate and reverse selection.
  missingRange(target, start, end = start, record) {
    const missing = this.items.missing;
    if (!missing) return null;
    const anchor = (record ?? missingAt(missing, start, end)?.comparison)?.anchor;
    if (!anchor) return null;
    if (target === missing.index) return anchor;
    const page = matchingPage(missing.index, target);
    return page ? pageRange(anchor, page) : null;
  }
  candidates(targets = this.prepared?.pages || [], pairs = this.targetConnections(targets)) {
    const index = targets.find(p => p?.sourcePages?.length) || pairs.find(p => p.target?.sourcePages?.length)?.target;
    const ordered = pairs.length < 2 ? pairs : pairs.toSorted(byStart), items = [], gaps = [];
    const add = item => {
      const { sourceStart: start, sourceEnd: end } = item;
      const at = items.at(-1)?.sourceStart < start ? items.length : lowerBound(items, start, queueStart);
      const next = items[at];
      if (items[at - 1]?.sourceEnd > start || next && (start === end ? next.sourceStart === start
        : next.sourceStart < end && next.sourceEnd > start)) return false;
      this.candidateEntry(item);
      items.splice(at, 0, item);
      return true;
    };
    if (index && (this.connections.get(index)?.prepared || pairs.some(p => p.target === index && p.recovered))) {
      const mapped = ordered.filter(p => p.target === index || p.target?.layer && !index.pages?.length);
      const begin = this.raw.length - this.raw.trimStart().length, end = this.raw.trimEnd().length;
      for (const [a, b, left, right] of connectionGaps(mapped, begin, end)) {
        const html = this.raw.slice(a, b), length = significantText(html).length;
        if (!length) continue;
        const at = left?.targetEnd, pos = left ? targetEdge(left) : right ? index.raw.search(/\S/u) : 0;
        let anchor = left || right ? { start: pos, end: pos, endBias: !!left } : null;
        if (at < right?.targetStart && !mapped.some(row => overlaps(row, at, right.targetStart, reverseRangeKeys))) {
          const text = index.raw.slice(at, right.targetStart);
          if (text.trim() && significantText(text).length <= 2 * length)
            anchor = { start: right.targetStart - text.trimStart().length, end: at + text.trimEnd().length };
        }
        gaps.push({ sourceStart: a, sourceEnd: b, missing: true,
          comparison: { start: a, end: b, targetStart: pos, targetEnd: pos, html, pdf: '', changed: true, anchor } });
      }
    }
    // Disjoint paths can publish in source order. Overlaps keep connection priority.
    const competing = ordered.some((p, i) => p.end > ordered[i + 1]?.start ||
      p.end === ordered[i + 1]?.start && p.reviewRanges.at(-1)?.start === p.html.length);
    let covered = 0;
    const ends = competing ? ordered.map(p => covered = Math.max(covered, p.end)) : [];
    const seen = competing ? new Set() : null;
    for (const pair of competing ? pairs : ordered) {
      let first = competing ? lowerBound(ends, pair.start + 1) : ordered.length;
      review: for (const part of pair.reviewRanges) {
        const start = pair.start + part.start, end = pair.start + part.end;
        const absent = part.anchor && (pair.target === index || !index?.pages?.length);
        if (absent && !index) continue;
        while (ends[first] <= start) first++;
        for (let j = first; ordered[j]?.start <= start; j++) {
          const other = ordered[j];
          if (other === pair || other.end < end || other.end === start) continue;
          if (!absent && seen.has(other) || significantText(part.html)
            && this.range(other.target, start, end, false, other)?.approximate === false) continue review;
        }
        if (absent) gaps.push({ sourceStart: start, sourceEnd: end, missing: true,
          comparison: part.pdf ? { ...part, pdf: '', targetEnd: part.targetStart } : part });
        else add({ sourceStart: start, sourceEnd: end, comparison: part,
          pdfRange: { index: pair.target, start: pair.targetStart + part.targetStart, end: pair.targetStart + part.targetEnd } });
      }
      seen?.add(pair);
    }
    // Matched text wins over HTML-only gaps. Equal starts retain the full gap.
    const missing = gaps.sort((a, b) => a.sourceStart - b.sourceStart).filter(add);
    Object.defineProperty(items, 'missing', { value: Object.assign(missing, { index }) });
    return items;
  }
  reviewCandidates(shared, text = true, fonts = fontKeys) {
    const { items, fontSpans } = shared;
    const formats = fonts.length && fontSpans?.length ? this.#fontCandidates(fontSpans, items, fonts) : [];
    let queue = text ? items : formats;
    if (text && formats.length) queue = items.concat(formats).sort((a, b) => queueStart(a) - queueStart(b));

    // Text candidates are grouped together once and survive font refreshes.
    const ungrouped = items[0]?.group ? formats : queue;
    if (ungrouped.length) for (const members of Map.groupBy(ungrouped, item => this.pattern(item)).values()) {
      const group = { items: members };
      for (const item of members) Object.defineProperty(item, 'group', { value: group });
    }
    let end = 0;
    const endsInQueue = formats.length ? queue.map(item => end = Math.max(end, item.sourceEnd)) : null;
    return { index: this, shared, items: queue, text, fonts, endsInQueue, differencesIn: this.differencesIn };
  }
  #fontCandidates(spans, ordered, fonts) {
    const items = [], disabled = fontKeys.find(key => !fonts.includes(key));
    if (!ordered.missing) ordered = ordered.toSorted(sourceOrder);
    const missing = ordered.missing ?? ordered.filter(item => item.missing);
    let last, previous, cursor = 0, gapAt = 0;
    const joinsPrevious = (start, font, html) => {
      if (!previous || start < previous.sourceEnd || previous.htmlFont.tags !== html.tags) return false;
      if (fontKeys.some(key => previous.font[key] !== font[key] || previous.htmlFont[key] !== html[key])) return false;
      const gap = this.raw.slice(previous.sourceEnd, start);
      if (/[\r\n]/.test(gap) || /\s/u.test(gap) && /[\p{L}\p{N}]/u.test(gap)) return false;
      return !gap.trim() || fontKeys.some(key => typeof font[key] === 'boolean' &&
        this.formats.slice(previous.sourceEnd, start).every((style, i) => /\s/u.test(gap[i]) || style && style[key] !== font[key]));
    };
    for (const span of spans) {
      const { sourceStart, sourceEnd, htmlFont, font: pdfFont } = span;
      if (last?.sourceStart === sourceStart && last.sourceEnd === sourceEnd) continue;
      if (disabled && (typeof pdfFont[fonts[0]] !== 'boolean' || pdfFont[fonts[0]] === htmlFont[fonts[0]])) continue;
      last = span;
      while (missing[gapAt]?.sourceEnd <= sourceStart) gapAt++;
      if (missing[gapAt]?.sourceStart < sourceEnd) continue;
      const font = disabled ? { ...pdfFont, [disabled]: null } : pdfFont;
      if (!joinsPrevious(sourceStart, font, htmlFont)) {
        while (ordered[cursor]?.sourceEnd < sourceStart) cursor++;
        items.push(previous = { sourceStart, font, pdfFont, htmlFont, target: span.target });
      }
      previous.sourceEnd = sourceEnd;
      previous.reviewStart = ordered[cursor]?.sourceStart <= sourceEnd ? ordered[cursor].sourceStart : previous.sourceStart;
    }
    return items;
  }
  *#passages(page, blocks, horizontal) {
    const sample = blocks.length > 2 ? horizontal ? 12 : 16 : 24;
    const { starts, text } = page.normalized, source = this.queryText;
    const positions = new Map();
    if (source.length >= 4096 && text.length >= 512) for (let i = 0; i <= source.length - sample; i++) {
      const key = source.slice(i, i + sample);
      positions.set(key, positions.has(key) ? -1 : i);
    }
    let stop = 0;
    for (let block = 0; block < blocks.length - 1; block++) {
      const begin = stop;
      stop = lowerBound(starts, blocks[block + 1]);
      // A single OCR error can spoil every full sample in a short block.
      // Shorter anchors must be unique on both sides.
      const short = blocks.length > 2 && stop - begin <= 2 * sample;
      const size = short ? 8 : sample, step = short ? 4 : 8;
      const last = stop - size, indexed = positions.size && !short;
      let hit, run, single;
      for (let at = begin; at <= last; at = at === last ? stop : Math.min(at + step, last)) {
        const targetEnd = at + size, query = text.slice(at, targetEnd);
        const start = indexed ? positions.get(query) ?? -1 : source.indexOf(query);
        if (start < 0 || !indexed && source.indexOf(query, start + 1) >= 0 || !significantText(query)) continue;
        if (short && (text.indexOf(query) !== at || text.indexOf(query, at + 1) >= 0)) continue;
        const previous = hit, end = start + size;
        hit = { at, start, end, targetEnd };
        single = previous ? null : query;
        if (!previous || start <= previous.start) continue;
        // Overlapping exact anchors on the same diagonal already prove the entire interval.
        const distance = at <= previous.targetEnd && at - previous.at === start - previous.start ? 0
          : new diffIndex(text.slice(previous.at, targetEnd), source.slice(previous.start, end)).align(page.sourcePages ? 128 : 32)?.distance;
        if (distance === undefined) continue;
        if (!run || run.targetEnd < previous.at || run.end < previous.start || run.distance + distance > 128) {
          // Do not extend across the anchor that split an otherwise continuous run.
          const split = run && run.targetEnd === previous.targetEnd && run.end === previous.end;
          if (split) run.stop = previous.targetEnd;
          if (run) yield run;
          run = { block, seam: split && previous, begin: split ? previous.at : begin, stop, ...previous, distance: 0 };
        }
        run.end = end; run.targetEnd = targetEnd; run.distance += distance;
      }
      if (run) yield run;
      else if (single && (short || text.indexOf(single) === text.lastIndexOf(single))) yield { block, begin, stop, ...hit };
    }
  }
  get queryText() { return this.normalized?.text ?? ''; }
  *matchPositions(needle, { text = this.queryText } = {}, wholeWords = false) {
    if (!needle) return;
    const left = wholeWords && /^[\p{L}\p{N}_]/u.test(needle), right = wholeWords && /[\p{L}\p{N}_]$/u.test(needle);
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      if (left && /[\p{L}\p{N}_]$/u.test(text.slice(Math.max(0, at - 2), at))
        || right && /^[\p{L}\p{N}_]/u.test(text.slice(end, end + 2))) continue;
      yield at;
    }
  }
  // Candidate intervals stay in normalized coordinates until the caller selects a hit.
  *#fuzzyRanges(needle, before, after, view) {
    const long = needle.length > 128, shorter = Math.min(before.length, after.length);
    if (needle.length > 2048 || before.length + after.length < 8 || long && shorter < 12 || !needle && shorter < 4) return;
    const size = [...needle].length;
    if (size && size < 3) return;
    const limit = !size ? 0 : long ? Math.min(32, Math.max(3, Math.floor(size * 0.05))) : Math.min(3, Math.max(1, Math.floor(size * 0.2)));
    const { text } = view, starts = new Set(), ends = new Set();
    for (const [context, left] of [[before, true], [after, false]]) {
      if (context.length < 4) continue;
      for (const length of long ? [24, 12] : [24, 12, 4]) {
        const anchor = left ? context.slice(-length) : context.slice(0, length);
        let anchored = false;
        for (const at of this.matchPositions(anchor, view)) {
          anchored = true;
          const edge = left ? at + anchor.length : at;
          const boundary = left ? edge + (text[edge] === ' ') : edge - (text[edge - 1] === ' ');
          if (left) starts.add(boundary);
          else if (long) ends.add(boundary);
          else for (let delta = -limit; delta <= limit; delta++) starts.add(boundary - needle.length + delta);
          if (starts.size > 200 || ends.size > 200) return;
        }
        if (anchored) break;
      }
    }
    // Never cut a normalized glyph or surrogate pair.
    const inside = at => at > 0 && view.starts[at] === view.starts[at - 1];
    for (const begin of starts) {
      if (begin < 0 || text[begin] === ' ' || inside(begin)) continue;
      const stop = begin + needle.length;
      for (let end = stop - limit; end <= Math.min(text.length, stop + limit); end++) {
        if (long && !ends.has(end) || text[end - 1] === ' ' || inside(end)) continue;
        const { distance } = textDiff(needle, text.slice(begin, end), false, limit);
        if ((!size || distance) && distance <= limit) yield { begin, end, distance };
      }
    }
  }
  matches(queries, hits = new Map()) {
    const { starts, ends } = this.normalized;
    for (const query of queries) {
      const needle = normalized(query, null);
      for (const at of this.matchPositions(needle, this.normalized, this.options?.wholeWords)) {
        const start = starts[at], end = ends[at + needle.length - 1], key = hitKey(start, end, this.raw.length);
        if (!hits.has(key)) hits.set(key, { start, end });
      }
    }
    return [...hits.values()];
  }
  search(entry, condensed = false) {
    const view = condensed ? compact(this.normalized) : this.normalized, { text, starts, ends } = view;
    const needle = normalized(entry.text, null), before = normalized(entry.before || '', null), after = normalized(entry.after || '', null);
    const threshold = Math.min(24, before.length + after.length);
    let best, tied;
    for (const at of this.matchPositions(needle, view, this.options?.wholeWords)) consider(at, at + needle.length);
    if (!best || best.score < threshold)
      for (const { begin, end, distance } of this.#fuzzyRanges(needle, before, after, view)) consider(begin, end, distance);
    if (!tied && best?.score >= threshold) return best;
    return condensed ? null : this.search({ text: significantText(entry.text), before: significantText(before), after: significantText(after) }, true);
    function consider(begin, stop, distance) {
      const start = starts[begin], end = begin === stop ? start : ends[stop - 1];
      if (text[begin - 1] === ' ') begin--;
      if (text[stop] === ' ') stop++;
      const a = commonRun(before, text, before.length, begin, -1), b = commonRun(after, text, 0, stop, 1);
      if (start === end && Math.min(a, b) < 4) return;
      const score = a + b;
      if (!best || score > best.score) {
        best = { start, end, score }; tied = false;
        if (distance !== undefined) Object.assign(best, { approximate: true, distance });
      } else if (score === best.score && (best.start !== start || best.end !== end)) tied = true;
    }
  }
  missingText({ start, end, text }) { return { html: text ?? this.raw.slice(start, end), pdf: '', missing: true }; }
  locateSource(chunks, reviewMissing = true) {
    const { items } = this.getDifferences(chunks.map(c => c.index), { mappingOnly: true });
    const first = chunks[0], last = chunks.at(-1), full = this.prepared.full || items.missing?.index;
    const offset = ({ index }) => index === full ? 0 : (this.connections.get(index)?.entry || matchingPage(full, index))?.start;
    const start = offset(first) + first.start, end = offset(last) + last.end;
    const missing = reviewMissing && items.missing?.filter(({ comparison: { anchor } }) => anchor && anchor.start < anchor.end && overlaps(anchor, start, end));
    if (missing?.length) {
      const { sourceStart, comparison } = missing[0], right = missing.at(-1), hit = { start: sourceStart, end: right.sourceEnd };
      if (start < comparison.anchor.start) hit.start = this.range(full, start, start + 1, true)?.start ?? hit.start;
      if (end > right.comparison.anchor.end) hit.end = this.range(full, end - 1, end, true)?.end ?? hit.end;
      return { hit, missing: missing.length === 1 && covers(comparison.anchor, start, end) ? comparison : undefined,
        difference: this.missingText(hit) };
    }
    const text = chunks.map(c => c.index.raw.slice(c.start, c.end)).join("\n");
    const hit = first === last ? this.range(first.index, first.start, first.end, true)
      : start < end && significantText(full.raw.slice(start, end)) === significantText(text)
        ? this.range(full, start, end, true) : null;
    if (!hit) return { hit, difference: { message: "No reliable HTML match" } };
    const html = this.raw.slice(hit.start, hit.end);
    return { hit, difference: html === text ? null : { html, pdf: text } };
  }
  locateLayer(queries, targets = []) {
    const hits = new Map(), fallback = [];
    let focusHit = null;
    for (const target of targets) {
      const { range, pageText, index, start, end } = target;
      let hit;
      if (range && (pageText === undefined || pageText === this.raw)) hit = { ...range };
      else if (index) hit = index.range(this, start, end, false, undefined, true);
      else hit = this.search(target);
      if (!hit) {
        if (!target.marked && !index) fallback.push(target.text);
        continue;
      }
      hit.difference = target.difference || (hit.approximate ? { html: target.text, pdf: this.raw.slice(hit.start, hit.end) } : null);
      hit.source = target.source || index && { index, start, end };
      focusHit ||= hit;
      const key = hitKey(hit.start, hit.end, this.raw.length);
      if (!hits.has(key) || hit.difference?.missing) hits.set(key, hit);
    }
    return { hits: this.matches(fallback.length ? queries.concat(fallback) : queries, hits), focusHit };
  }
}
Object.assign(window.PdfSelectionDiff, { PdfConnections, documentIndex, shiftRanges, missingAt, pageRange, clippedChange, queueStart });
