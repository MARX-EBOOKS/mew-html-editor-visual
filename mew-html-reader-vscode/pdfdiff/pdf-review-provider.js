'use strict';
// Source/PDF mapping and candidate generation.
const pdfT = globalThis.MewTranslate || String.raw;
const nativeEditor = !!window.PdfSelectionOptions?.nativeEditor;
const pages = new WeakMap(), fontKeys = ['italic', 'bold'], reviewIds = ['pdf-ocr', 'pdf-font', 'pdf-bold'];
function sourceDecorations(index, items = [], fonts = true, text = true, hover, documentModel, highlighted = true) {
  const marks = [];
  for (const item of items) {
    if (!(item.font ? fonts : text)) continue;
    const { comparison, sourceStart, sourceEnd } = item, font = !comparison, html = comparison?.html.trim();
    const start = !font && !html && /^\s/u.test(comparison.pdf) ? sourceEnd : sourceStart;
    const edits = !font && !item.selection && start === sourceStart && (html || comparison.pdf.trim()) && item.options?.[0]?.edits;
    const segments = edits?.length ? edits : index.sourceSegments(start, sourceEnd, font);
    const collapsed = !font && segments.every(segment => segment.start === segment.end);
    const options = { description: font ? 'PDF font difference' : 'PDF OCR text difference', stickiness: 1, hoverMessage: hover?.(item),
      inlineClassName: !highlighted ? '' : collapsed ? undefined : font ? 'mew-font-diff-text' : 'mew-ocr-diff-text' };
    if (collapsed) options.showIfCollapsed = true;
    if (!highlighted || collapsed) options.before = highlighted
      ? { content: '\u200b', inlineClassName: 'mew-ocr-diff-insert', inlineClassNameAffectsLetterSpacing: true } : undefined;
    for (const { start, end } of segments) marks.push({ start, end, options, item });
  }
  return marks.sort((a, b) => (a.end - a.start) - (b.end - b.start)).map(({ start, end, options, item }) =>
    Object.defineProperty({ range: documentModel.rangeAt(start, end), options }, 'reviewItem', { value: item }));
}
function sourceHover(item, model, command) {
  const { html, pdf, showAll } = item.comparison || {};
  const context = { model: model.uri?.toString(), version: model.getVersionId?.() }, request = { ...context, id: item.id };
  if (item.selection) request.selection = { html, pdf, start: item.sourceStart, end: item.sourceEnd, missing: item.missing, showAll };
  const link = (label, data = request) => command ? `[${label}](command:${command}?${encodeURIComponent(JSON.stringify([data]))})` : label;
  const isTrusted = command ? { enabledCommands: [command] } : false;
  if (command && item.readOnly && showAll) return { value: link(pdfT`查看PDF`), isTrusted };
  const [original, target] = comparisonRows(item).map(({ parts }) => {
    let value = '';
    for (let i = 0; i < parts.length; i++) {
      let { text, bold, italic } = parts[i];
      while (i + 1 < parts.length && parts[i + 1].bold === bold && parts[i + 1].italic === italic) text += parts[++i].text;
      const mark = (bold ? '**' : '') + (italic ? '*' : '');
      const escaped = JSON.stringify(text).slice(1, -1).replace(/[\\`*_{}\[\]()#+.!<>|~&-]/g, '\\$&');
      value += mark ? escaped.replace(/^(\s*)(\S.*?)(\s*)$/, '$1' + mark + '$2' + mark + '$3') : escaped;
    }
    return item.font || item.readOnly ? value : '"' + value + '"';
  });
  if (target === undefined && !item.missing) return { value: original, isTrusted: false };
  const label = link('PDF:');
  let value = item.missing ? pdfT`${label} PDF OCR 缺少相关文字。` : `HTML: ${original}\n\n${label} ${target}`;
  if (command && (item.options?.[0].edits.length || item.count)) value += '\n\n' + link(pdfT`替换&保存`, { ...request, save: true });
  return { value, isTrusted };
}
function fontSummary(runs) {
  const reasons = new Set();
  for (const { font, htmlFont } of runs) for (const key of fontKeys) {
    if (typeof font[key] !== 'boolean' || font[key] === htmlFont[key]) continue;
    const label = key === 'italic' ? pdfT`斜体` : pdfT`粗体`;
    reasons.add(pdfT`${label}不一致`);
  }
  return [...reasons].join('；');
}
function comparisonRows(item, compact = !item?.selection, missing = item?.missing) {
  if (item?.font) {
    const part = { text: item.text, changed: true, source: item.comparison?.source || item.pdfSource, target: item.comparison?.target };
    return [{ label: 'HTML', parts: [{ ...item.htmlFont, ...part }] },
      { label: 'PDF', parts: [{ ...item.pdfFont || item.font, ...part }] }];
  }
  const review = item?.comparison && item, value = item?.comparison || item;
  if (typeof value?.html !== 'string' || typeof value.pdf !== 'string') return [];
  const { comparisonIndex, diffIndex, reviewRanges } = window.PdfSelectionDiff, diff = comparisonIndex(value);
  const rows = (compact || review?.selection) && ((review || diff).rows ||= []);
  const slot = 2 * !compact + Number(!!missing);
  if (rows?.[slot]) return rows[slot];
  const source = value.source || review?.pdfSource, htmlOnly = review?.readOnly || missing && !value.pdf.trim();
  const target = !htmlOnly && (review?.pdfRange || value.target), fonts = !htmlOnly && review?.fontRanges;
  const pdfFonts = target?.index?.fontRuns?.(target.start, target.end, false, source?.index) || [];
  const styles = pdfFonts.length || fonts?.length ? new Array(value.pdf.length) : undefined;
  for (const run of pdfFonts) styles.fill(run, run.start - target.start, run.end - target.start);
  // Split matching text at the same format boundaries on both sides.
  const segments = fonts?.length ? [] : diff.parts;
  let cursor = 0;
  if (fonts?.length) for (const part of diff.parts) {
    if (part.changed) { segments.push(part); continue; }
    for (let start = part.start; start < part.end;) {
      const pos = source.start + start, at = part.targetStart + start - part.start;
      while (fonts[cursor]?.sourceEnd <= pos) cursor++;
      const font = fonts[cursor], changed = font?.sourceStart <= pos;
      const end = font ? Math.min(part.end, (changed ? font.sourceEnd : font.sourceStart) - source.start) : part.end;
      const text = value.html.slice(start, end);
      if (changed && !target) styles.fill(font.pdfFont || font.font, at, at + text.length);
      segments.push(new diffIndex(text, text, start, at, changed));
      start = end;
    }
  }
  const ranges = compact ? reviewRanges(diff) : [], first = ranges[0], last = ranges.at(-1);
  function row(side, other, begin, finish, formats, offset = 0) {
    const left = first ? Math.max(0, first[begin] - 45) : 0, right = last ? last[finish] + 45 : value[side].length;
    const runs = left ? [{ text: '…' }] : [];
    for (const part of segments) {
      let start = Math.max(left, part[begin]), end = Math.min(right, part[finish]);
      if (end < start) continue;
      const mark = !missing && !htmlOnly && !!part.inconsistent;
      if (mark && !part[side].trim() && part[other].trim()) end = start;
      const range = !compact && source ? { index: source.index, start: source.start + part.start, end: source.start + part.end } : undefined;
      const pdf = !compact && target ? { index: target.index, start: target.start + part.targetStart, end: target.start + part.targetEnd } : undefined;
      do {
        const from = start, style = formats?.[offset + from];
        if (!formats) start = end;
        else while (start < end && formats[offset + start] === style) start++;
        runs.push({ html: part.html, pdf: part.pdf, changed: mark, text: value[side].slice(from, start), source: range, target: pdf,
          bold: !!style?.bold, italic: !!style?.italic });
      } while (start < end);
    }
    if (right < value[side].length) runs.push({ text: '…' });
    return { label: side.toUpperCase(), parts: runs };
  }
  const result = [row('html', 'pdf', 'start', 'end', source?.index?.formats, source?.start)];
  if (!htmlOnly) result.push(row('pdf', 'html', 'targetStart', 'targetEnd', styles));
  return rows ? rows[slot] = result : result;
}
function pdfFontStyle(font, fallback = '', css = {}) {
  const name = font?.name || fallback;
  // Tesseract placeholder flags do not describe the recognized text.
  if (/glyphlessfont/i.test(name)) return { name, italic: null, bold: null,
    reason: pdfT`GlyphLessFont 占位字体未保留 OCR 粗斜体信息` };
  const italic = /italic|oblique/i.test(css.fontStyle || '')
    || (typeof font?.italic === 'boolean' ? font.italic : /italic|oblique|kursiv/i.test(name) ? true : null);
  const bold = /bold/i.test(css.fontWeight || '') || Number(css.fontWeight) >= 600 || font?.black === true
    || (typeof font?.bold === 'boolean' ? font.bold : /bold|black|heavy|demi|semibold|fett/i.test(name) ? true : null);
  return { name, italic, bold };
}
// Compare baselines at the same horizontal origin on tilted scans.
const pdfTextBaseline = ({ transform: [a, b, , , x, y] }) => y - (a ? x * b / a : 0);
function pageData(page) { return pages.get(page) || pages.set(page, {}).get(page); }
// Start with continuous gutters, then look for short columns between vertical gaps.
function columnPassages(items) {
  const rows = items.filter(row => row.height && row.item.str.trim());
  if (rows.length < 2) return [items];
  const gutters = new Set(rows.map(r => Math.floor(r.x - r.height / 2)));
  const lines = values => new Set(values.map(r => r.y)).size;
  const beside = (side, other) => lines(side.filter(({ y, height }) =>
    y <= other[0].y + height * 2 && y >= other.at(-1).y - height * 2));
  rows.push({ y: -Infinity });
  let best;
  for (const local of [false, true]) {
    if (local && (best || rows.length < 4)) break;
    if (local) for (let i = rows.length - 2; i > 0; i--) {
      const a = rows[i - 1], b = rows[i];
      if (a.y - b.y > 1.8 * Math.max(a.height, b.height)) rows.splice(i, 0, { y: (a.y + b.y) / 2 });
    }
    for (const x of gutters) {
      let top = Infinity, left = [], right = [];
      for (const row of rows) {
        const margin = row.height * .35;
        if (row.x < x && row.end <= x + margin) { left.push(row); continue; }
        if (row.x >= x - margin && row.end > x) { right.push(row); continue; }
        const score = best?.count || 0;
        if (left.length > score && right.length > score && left.some(r => r.wide) && right.some(r => r.wide)) {
          const count = Math.min(beside(left, right), beside(right, left));
          if (count > score && columnGap(left, right, x, count, local)) best = { x, top, bottom: row.y, count };
        }
        left = []; right = []; top = row.y;
      }
    }
  }
  if (!best) return [items];
  const parts = [[], [], [], []];
  for (const row of items) parts[row.y >= best.top ? 0 : row.y <= best.bottom ? 3 : row.x < best.x ? 1 : 2].push(row);
  return parts[1].length && parts[2].length ? parts.filter(part => part.length).flatMap(columnPassages) : [items];

  function columnGap(left, right, x, count, local) {
    const h = Math.max(left[0].height, right[0].height), starts = lines(right.filter(r => r.x < x + h * 1.25));
    if (count >= 6 && starts >= 3) return true;
    const gap = right.reduce((min, r) => Math.min(min, r.x), Infinity) - left.reduce((max, r) => Math.max(max, r.end), -Infinity);
    if (gap < h * 2.5) return false;
    const words = new Set(right.filter(r => r.word).map(r => r.y));
    const aligned = lines(left.filter(r => r.word && words.has(r.y)));
    if (aligned !== 1) return aligned >= 2 && starts >= 2;
    const height = Math.max(left[0].y, right[0].y) - Math.min(left.at(-1).y, right.at(-1).y);
    return gap >= h * 4 && (local || height <= h / 2);
  }
}
function readPageText(page) {
  const data = pageData(page);
  return data.text ||= Promise.resolve().then(() => page.getTextContent()).then(content => {
    data.items = content.items.filter(item => item.str?.length);
    const rows = data.items.map(item => {
      const { height, width, str } = item, x = item.transform[4];
      return { item, height, x, end: x + width, y: pdfTextBaseline(item), wide: width >= height * 4, word: /\p{L}{2}/u.test(str) };
    }).sort((a, b) => a.y - b.y);
    // Group by baseline before sorting by x. Pairwise height tolerances are not transitive.
    let base;
    for (const row of rows) {
      if (base && row.y - base.y <= Math.max(base.height, row.height) / 2) row.y = base.y;
      if (row.y !== base?.y || row.height > base.height) base = row;
    }
    rows.sort((a, b) => b.y - a.y || a.x - b.x);
    let columns;
    data.columnText = () => columns === undefined ? (columns = assemble(columnPassages(rows))) : columns;
    return assemble();
    function assemble(passages) {
      if (passages?.length === 1) return null;
      const parts = [], breaks = [];
      let raw = '', previous, line;
      for (const passage of passages || [rows]) for (const [i, row] of passage.entries()) {
        const { item, y, height: size } = row;
        if (previous && !raw.endsWith('\n')) {
          if (!i || y !== previous.y) raw += '\n';
          else if (row.x - previous.end > Math.max(size, previous.height) * .08) raw += ' ';
        }
        if (!i && previous) { breaks.push(raw.length); line = undefined; }
        if (size && row.word) {
          if (line && line.y - y > 1.8 * Math.max(line.height, size)) breaks.push(raw.lastIndexOf('\n') + 1);
          if (line?.y !== y || size > line.height) line = row;
        }
        parts.push({ start: raw.length, end: raw.length + item.str.length, item });
        raw += item.str + (item.hasEOL ? '\n' : '');
        previous = row;
      }
      return { raw, parts, breaks, horizontal: !!passages };
    }
  }).catch(error => { delete data.text; throw error; });
}
function readPageFonts(page) {
  const data = pageData(page);
  return data.fonts ||= readPageText(page).then(async () => {
    const ops = window.pdfjsLib?.OPS || { save: 10, restore: 11, setFont: 37, setTextRenderingMode: 38,
      showText: 44, showSpacedText: 45, nextLineShowText: 46, nextLineSetSpacingShowText: 47 };
    const textOps = [ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText];
    const invisibleFonts = new Set(), stack = [], fonts = new Map(), counts = new Map();
    let fontId = null, mode = 0, failed = false;
    try {
      const list = await page.getOperatorList?.();
      for (const [i, fn] of (list?.fnArray || []).entries()) {
        if (fn === ops.save) stack.push([fontId, mode]);
        else if (fn === ops.restore && stack.length) [fontId, mode] = stack.pop();
        else if (fn === ops.setFont) fontId = list.argsArray[i][0];
        else if (fn === ops.setTextRenderingMode) mode = list.argsArray[i][0];
        else if ((mode & 3) === 3 && textOps.includes(fn)) invisibleFonts.add(fontId);
      }
    } catch { failed = true; }
    let letters = 0, bold = 0, italic = true;
    for (const { fontName, str } of data.items) counts.set(fontName, (counts.get(fontName) || 0) + str.replace(/\s/g, '').length);
    for (const [id, count] of counts) {
      const font = pdfFontStyle(id && page.commonObjs?.has(id) ? page.commonObjs.get(id) : null, id || '');
      if (failed) Object.assign(font, { bold: null, italic: null, reason: pdfT`字体读取失败` });
      else if (invisibleFonts.has(id)) Object.assign(font,
        { declaredBold: font.bold, declaredItalic: font.italic, reason: font.reason || pdfT`OCR 字体` });
      fonts.set(id, font);
      letters += count;
      if (font.bold) bold += count;
      if (count && !font.italic) italic = false;
    }
    const reason = bold / letters >= .8 && (bold < letters ? pdfT`大部分文字声明为粗体` : pdfT`均为粗体`);
    if (reason || italic) for (const [id, font] of fonts) {
      const heavy = reason && font.bold;
      if (!counts.get(id) || !heavy && !italic) continue;
      if (heavy) Object.assign(font, { declaredBold: true, bold: null });
      if (italic) font.italic = null;
      font.reason = [font.reason, heavy && reason, italic && pdfT`均为斜体`].filter(Boolean).join('：');
    }
    return fonts;
  }).catch(error => { delete data.fonts; throw error; });
}
function layerFonts(view, layer, refresh) {
  const page = view?.pdfPage, data = page && pageData(page);
  if (page?.getTextContent) data.layer ||= Promise.all([readPageFonts(page), data.text]).then(([fonts, text]) => {
    data.layer = { fonts, text };
    refresh();
  }).catch(() => { delete data.layer; });
  const { fonts, text } = data?.layer || {}, items = new Map();
  if (text) for (const span of view._textHighlighter?.textDivs || layer.querySelectorAll('span[role="presentation"]')) {
    if (!span.textContent) continue;
    const item = data.items[items.size];
    if (item?.str !== span.textContent) { items.clear(); break; }
    items.set(span, item);
  }
  if (text && items.size !== data.items.length) items.clear();
  return Object.assign(element => fonts?.get(items.get(element)?.fontName), { items, text });
}
class PdfLocator {
  documents = new WeakMap();
  comparisons = new WeakMap();
  reviewLists = new WeakMap();
  textEnabled = true;
  fontStyles = [...fontKeys];
  constructor(options = {}, environment = {}) {
    Object.assign(this, { environment, options, pdf: environment.getPdf?.() || {}, document: environment.document || window.document });
  }
  get model() { return this.editorDocument?.model; }
  overlapsDifference({ sourceStart, sourceEnd }, start, end) {
    return sourceStart === sourceEnd ? sourceStart >= start && sourceStart <= end : sourceStart < end && sourceEnd > start;
  }
  prepareReview(context = {}) {
    const api = selection(), editor = api?.editor, model = editor?.getModel(), pdf = viewer()?.pdfDocument;
    if (!pdf || !model || api.selectionEnabled === false || context.signal?.aborted) return null;
    if (context.pdf && context.pdf !== pdf || context.editor && context.editor !== editor
      || context.model && context.model !== model) return null;
    if (context.version !== undefined ? context.version !== model.getVersionId()
      : context.source !== undefined && context.source !== model.getValue()) return null;
    const documentModel = editor.document;
    Object.assign(context, { pdf, editor, model, documentModel, snapshot: documentModel.snapshot });
    return this.editorSourceIndex(documentModel);
  }
  reviewItems(context = {}, focus) {
    const { source, priority } = context;
    if (source === undefined ? selection()?.selectionEnabled === false : !this.prepareReview(context)) return { items: [] };
    if (source === undefined) this.editorSourceIndex(context.editor?.document);
    const review = !focus && context.onProgress && priority && this.currentReview;
    const previous = review?.index, index = this.index;
    if (!previous?.fontsCurrent || previous === index || previous.pdf !== this.pdf)
      return this.completeReview(context, undefined, focus);
    const { changedRange, lowerBound, shiftRanges } = window.PdfSelectionDiff, items = [];
    const raw = index.change?.before === previous.raw ? index.change : changedRange(previous.raw, index.raw);
    const { oldEnd, newEnd } = changedRange(previous.source, index.source);
    const delta = raw.newEnd - raw.oldEnd, sourceDelta = newEnd - oldEnd, suffix = previous.raw !== index.raw ? raw.oldEnd : 0;
    const from = Math.max(suffix, lowerBound(previous.ends, priority.offset - sourceDelta + 1));
    for (let at = lowerBound(review.items, from, item => item.reviewStart ?? item.sourceStart);
      at < review.items.length && items.length < 5; at++) {
      const item = review.items[at], { sourceStart: start, sourceEnd: end, reviewStart } = item;
      const { range, edits, ...option } = item.options[0];
      if (start < suffix || previous.starts[start] < oldEnd || edits[0]?.start < oldEnd
        || start === end && start === raw.oldEnd && delta > 0) continue;
      option.edits = shiftRanges(edits, sourceDelta);
      items.push({ ...item, id: undefined, sourceStart: start + delta, sourceEnd: end + delta,
        reviewStart: reviewStart === undefined ? undefined : reviewStart + delta,
        pdfSource: undefined, rows: undefined, range: undefined, previewDecorations: undefined, options: [option] });
    }
    if (!items.length) return this.completeReview(context);
    return Promise.resolve(context.onProgress(this.cacheReview({ index, items, partial: true })))
      .then(accepted => accepted !== false && this.prepareReview(context) ? this.completeReview(context) : { items: [] });
  }
  get currentReview() {
    const { review } = this;
    if (review && review.model === this.model && review.enabled === this.textEnabled && review.fontKey === this.fontStyles.join(',')) return review;
  }
  get reviewProvider() { return reviewIds[this.textEnabled ? 0 : this.fontStyles.includes('italic') ? 1 : this.fontStyles.length ? 2 : -1]; }
  completeReview(context = {}, notice = context.request?.candidateId ? null : context.request?.notice, focus) {
    const { index, model, pdf, fontStyles, textEnabled } = this, { source } = context;
    if (source !== undefined && notice?.source?.index !== index) {
      const version = context.version ?? model.getVersionId?.(), pages = this.environment.getSourcePages?.();
      const ready = fontStyles.length ? this.indexFonts(pdf, index, context.signal, pages) : this.indexDocument(pdf, pages);
      return ready.then(full => full && source === model.getValue() && this.prepareReview({ ...context, source: undefined, version }) === index
        ? this.completeReview({}, notice, focus) : { items: [] });
    }
    const shared = index.getDifferences();
    if (this.currentReview?.shared !== shared) this.review = this.cacheReview({ model, enabled: textEnabled,
      fontKey: fontStyles.join(','), shared, partial: false });
    if (!focus) return notice?.source?.index === index ? this.selectionReview(this.review, notice) : this.review;
    const { items } = this.review, item = items.find(candidate => candidate.id === focus);
    return item ? { items, item } : this.review;
  }
  selectionReview(data, notice) {
    const { index, items: queue, shared: { items } } = data, { source: { start, end }, html, missing } = notice;
    const cached = this.reviewLists.get(notice);
    if (cached?.items === queue) return cached;
    if (index.raw.slice(start, end) !== html) return data;
    const { comparisonIndex, reviewRanges, lowerBound } = window.PdfSelectionDiff;
    const changes = missing || !this.textEnabled ? [] : reviewRanges(comparisonIndex(notice));
    const fontRanges = [], fonts = new Set();
    let first, last, fontAt, exact;
    // Text ranges are disjoint. Interleaved font ranges can end out of order.
    const from = data.enabled && queue.length === items.length ? lowerBound(queue, start, item => item.sourceEnd) : 0;
    for (let at = from; at < queue.length; at++) {
      const item = queue[at];
      if ((item.reviewStart ?? item.sourceStart) > end) break;
      if (!this.overlapsDifference(item, start, end)) continue;
      if (item.missing && !missing) return data;
      if (!item.font) { first ??= at; last = at; continue; }
      fontAt ??= at;
      fontRanges.push(item); fonts.add(this.reviewLists.get(item));
      if (item.sourceStart === start && item.sourceEnd === end) exact = item;
    }
    const count = changes.length + fontRanges.length, readOnly = !count && !missing;
    if (readOnly && !notice.showAll) return data;
    const position = first ?? fontAt ?? lowerBound(queue, start, item => item.reviewStart ?? item.sourceStart);
    const selection = { ...(!changes.length && exact), sourceStart: start, sourceEnd: end, selection: true,
      queueRange: [position, last ?? position], comparison: notice, fontRanges, missing, count, readOnly };
    if (readOnly) return { items: queue, selection: { ...selection, pdfSource: index.candidateEntry(selection), id: `${start}:${end}`,
      range: this.editorDocument.rangeAt(start, end, true), options: [{ id: 'pdf', edits: [] }] } };
    const group = first != null && first === last && /^.$/su.test(html) && this.reviewLists.get(queue[first]);
    const matches = [], [change] = changes, anchors = group?.items ?? items;
    let cursor = group && change ? lowerBound(items, anchors[0].sourceStart - change.start, item => item.sourceEnd) : 0;
    if (change && first != null) for (const anchor of anchors) {
      if (anchor.missing) continue;
      const text = anchor.comparison.html, { html: needle, start: offset } = change;
      candidate: for (let at = text.indexOf(needle); at >= 0; at = needle ? text.indexOf(needle, at + 1) : -1) {
        const start = anchor.sourceStart + at - offset, end = start + html.length;
        if (start < 0 || start === selection.sourceStart || !index.raw.startsWith(html, start)) continue;
        while (items[cursor]?.sourceEnd < start) cursor++;
        let matched = 0;
        for (let i = cursor; items[i]?.sourceStart <= end; i++) {
          const item = items[i], base = item.sourceStart - start;
          if (!this.overlapsDifference(item, start, end)) continue;
          if (item.missing) continue candidate;
          for (const part of reviewRanges(comparisonIndex(item.comparison))) {
            const from = base + part.start, left = Math.max(0, -from), right = Math.min(part.html.length, html.length - from);
            if (left > right) continue;
            const pdf = !left && right === part.html.length ? part.pdf : part.html.length === part.pdf.length ? part.pdf.slice(left, right) : null;
            const expected = changes[matched++];
            if (expected?.start !== from + left || expected.end !== from + right || expected.pdf !== pdf) continue candidate;
          }
        }
        if (matched === changes.length) matches.push({ ...selection, sourceStart: start, sourceEnd: end,
          queueRange: undefined, comparison: { ...notice, source: { index, start, end } } });
      }
    }
    matches.splice(lowerBound(matches, start, item => item.sourceStart), 0, selection);
    const batch = this.cacheReview({ index, items: matches }, { changes });
    if (fonts.size && !missing) {
      const formats = [...fonts].flatMap(group => group.edits);
      batch.edits = changes.length ? index.mergeFontEdits(batch.edits, formats, this.editorDocument) : formats;
      for (const group of fonts) for (const item of group.items) if (item.id !== selection.id) {
        matches.push(item); batch.entries.push(item.pdfSource);
      }
    }
    return this.reviewLists.set(notice, { ...data, selection }).get(notice);
  }
  cacheReview(data, { fonts = data.shared && this.fontStyles, edits = true, text = data.enabled ?? true,
    targets, connections, changes } = {}) {
    const index = data.index ??= data.shared?.index ?? this.index, shared = targets || connections ? undefined : data.shared;
    const pairs = connections ?? (targets ? index.targetConnections(targets) : index.pairs);
    let items = text ? data.items ?? shared?.items ?? index.candidates(targets, pairs) : [];
    if (!changes && !data.partial && index.formats && (fonts === true || fonts?.length))
      items = index.fontCandidates(items, shared?.fontSpans ?? index.fontSpans(pairs), fonts === true ? fontKeys : fonts);

    // Only queue entries receive IDs, plans and UI state.
    const { reviewLists, editorDocument } = this, groups = changes ? null : new Map();
    if (data.shared || data.items?.missingRanges) items = items.map(item => item.font ? item : { ...item });
    Object.assign(data, { items, plans: [], entries: [], edits: [] });
    reviewLists.set(items, data);
    for (const item of items) {
      const { sourceStart: start, sourceEnd: end, font, comparison } = item;
      item.id ||= `${font ? 'font:' : ''}${start}:${end}`;
      if (font) item.text = index.raw.slice(start, end);
      const entry = item.pdfSource ||= index.candidateEntry(item);
      const [option] = item.options ||= [font ? { id: 'format' } : { id: 'pdf', label: pdfT`替换` }];
      if (!edits) option.edits ??= [];
      const key = index.candidateEdits(item, option, changes);
      if (font) Object.assign(option, { title: pdfT`替换格式：${item.text}（${fontSummary([item])}）`,
        range: { start: index.starts[start], end: index.ends[end - 1] } });
      if (editorDocument && (font || item.missing || item.selection && comparison.html.trim()))
        item.range ||= editorDocument.rangeAt(start, end, true);
      data.entries.push(entry); data.edits.push(...option.edits);
      if (changes) { reviewLists.set(item, data); continue; }
      if (!item.missing) data.plans.push(option);
      let group = groups.get(key);
      if (!group) {
        group = { index, items: [], entries: [], edits: [] };
        groups.set(key, group); reviewLists.set(group.items, group);
      }
      group.items.push(item); group.entries.push(entry); group.edits.push(...option.edits);
      reviewLists.set(item, group);
    }
    return data;
  }
  replacement({ item, items, position, context: { editor, documentModel } }, all) {
    const data = this.reviewLists.get(items), index = data?.index || this.index;
    const offset = index.starts[item.sourceStart] ?? index.source.length;
    if (index !== this.editorSourceIndex(documentModel)) return { offset };
    if (all && data?.partial) throw new Error(pdfT`完整差异队列仍在准备，请稍后替换全部`);
    const group = all ? data : this.reviewLists.get(item), members = all ? items : group?.items || [];
    let edits = group?.edits ?? members.flatMap(member => member.options[0].edits);
    if (item.queueRange) position = item.queueRange[1];
    let next = all || position == null ? items.length : Math.min(position + 1, items.length);
    let first, last = -1, cursor = 0, count = members.length;
    if (!all && item.font) edits = edits.slice();
    if (!all && item.queueRange) {
      for (const { sourceStart, sourceEnd } of members) {
        if (next === items.length || items[next].font || sourceStart > items[next].sourceEnd) break;
        while (next < items.length && !items[next].font && this.overlapsDifference(items[next], sourceStart, sourceEnd)) next++;
      }
    } else if (!all) for (const [at, candidate] of items.entries()) {
      if (!group || this.reviewLists.get(candidate) !== group) {
        if (!item.font || !candidate.font) continue;
        while (members[cursor]?.sourceEnd <= candidate.sourceStart) cursor++;
        if (!members[cursor] || members[cursor].sourceStart >= candidate.sourceEnd) continue;
        edits.push(...candidate.options[0].edits); count++;
      }
      first ??= at; last = at;
      if (at === next) next++;
    }
    edits = documentModel.validateEdits(edits);
    let resume = offset;
    for (const { start, end, text } of edits) {
      if (end > offset) break;
      resume += text.length - (end - start);
    }
    return { position: next, priority: all || last - (first ?? -1) + 1 === count,
      offset: resume, apply: () => documentModel.applyEdits(edits, { editor }) };
  }
  editorSourceIndex(documentModel = this.editorDocument) {
    const { environment, comparisons } = this, pdf = environment.getPdf?.() || this.pdf, numbers = environment.getSourcePages?.();
    const sourcePageKey = numbers ? `pages:${numbers.join(',')}` : '', { model, snapshot } = documentModel;
    Object.assign(this, { editorDocument: documentModel, pdf });
    const pairs = comparisons.get(model) || comparisons.set(model, new WeakMap()).get(model);
    const previous = pairs.get(pdf), samePages = previous?.sourcePageKey === sourcePageKey;
    if (samePages && previous.source === snapshot.source && previous.version === snapshot.version) return this.index = previous;
    const index = this.index = new window.PdfSelectionDiff.PdfConnections(this, documentModel);
    pairs.set(pdf, Object.assign(index, { sourcePageKey }));
    if (samePages) index.inherit(previous);
    else this.review = null;
    return index;
  }
  findLocations(pdf, entries, visibleOnly = false, visible) {
    const { lowerBound } = window.PdfSelectionDiff, scope = this.environment.getSourcePages?.(), full = this.getDocumentIndex(pdf, scope);
    visible ??= this.environment.getVisiblePages?.() || [];
    const numbers = new Map(), prepared = new Map(), locations = [];
    for (const { index, number } of visible) if (index) numbers.set(index, number);
    for (const originalEntry of entries) {
      const { index: source, pdfRange, start, end, marked } = originalEntry;
      const page = pdfRange?.index, pageNumber = page?.number ?? page?.sourcePages?.[0] ?? numbers.get(page);
      const exact = page && (page.pages || pageNumber !== undefined);
      let data = !exact && prepared.get(source), fragments;
      if (source && !exact && !data) {
        const pages = [...numbers.keys()], { items, missing = items.filter(item => item.missing), passages } = source.getDifferences(pages);
        const search = full && !numbers.has(full) ? [...pages, full] : pages;
        prepared.set(source, data = { missing, passages: full && passages, search });
      }
      if (data && start < end) {
        const parts = data.passages?.filter(pair => pair.start < end && pair.end > start);
        const split = marked || visibleOnly || parts?.some(({ targetStart }, i) => i && (parts[i - 1].targetStart > targetStart
          || /\S/u.test(full.raw.slice(parts[i - 1].targetEnd, targetStart))));
        if (split && !parts?.length) data.ranges ??= source.targetConnections(data.search);
        const ranges = parts?.length ? parts : data.ranges;
        if (split && ranges.length && !ranges.some(pair => pair.start <= start && pair.end >= end)) {
          fragments = [];
          for (const group of [ranges, data.missing]) for (const range of group) {
            const from = Math.max(start, range.sourceStart ?? range.start), to = Math.min(end, range.sourceEnd ?? range.end);
            if (from < to) fragments.push(Object.assign(source.entry(from, to, marked), { originalEntry }));
          }
        }
      }
      for (const entry of fragments?.length ? fragments.sort((a, b) => a.start - b.start) : [originalEntry]) {
        const caretEntry = entry.start === entry.end, missing = data?.missing;
        let absent = this.textEnabled && missing && missing[lowerBound(missing, entry.start + (caretEntry ? 0 : 1), item => item.sourceEnd)];
        if (absent && (caretEntry ? !entry.marked || absent.sourceStart > entry.start : absent.sourceStart >= entry.end)) absent = null;
        const start = absent?.sourceStart ?? entry.start, end = absent?.sourceEnd ?? entry.end;
        let index = full, hit;
        if (exact) { index = page; hit = pdfRange; }
        else if (absent) hit = full?.pages && source.missingRange(full, start, end, absent.comparison);
        else if (!source) hit = !visibleOnly && full?.search(entry);
        else for (const target of data.search) {
          const found = target !== full || hit || visibleOnly ? source.range(target, start, end, false, undefined, true)
            : source.locate(full, entry, false, full.connections.get(source)?.scope, true);
          if (!found || hit && found.approximate) continue;
          hit = found; index = target;
          if (!hit.approximate) break;
        }
        if (!hit && !absent) { locations.push({ entry, targets: [], queries: source ? [] : [entry.text] }); continue; }
        const span = source && { index: source, start, end };
        if (span && entry.marked && entry.difference) span.candidateId = `${entry.difference.fonts ? 'font:' : ''}${start}:${end}`;
        const counterpart = hit ? index.raw.slice(hit.start, hit.end) : '';
        const difference = absent ? { ...absent.comparison, missing: true } : entry.difference
          || (hit.approximate || entry.text !== counterpart ? { html: entry.text, pdf: counterpart } : null);
        const number = exact ? pageNumber : numbers.get(index), targets = [], caret = hit?.start === hit?.end;
        const targetPages = !hit ? visible : index.pages || [{ number, start: 0, end: index.raw.length, parts: index.parts }];
        const from = hit && index.pages ? lowerBound(targetPages, hit.start, page => page.end) : 0;
        for (let at = from; at < targetPages.length; at++) {
          const page = targetPages[at];
          if (hit && page.start > hit.end) break;
          if (absent) {
            const range = hit ? source.missingRange(index, start, end, absent.comparison, page)
              : page.index?.raw.trim() && source.missingRange(page.index, start, end, absent.comparison);
            if (range) targets.push({ pageNumber: page.number, range, start, end, marked: true, source: span, difference, text: counterpart,
              ...(hit && { item: page.parts[lowerBound(page.parts, hit.start, part => part.end)]?.item }) });
            continue;
          }
          const a = Math.max(hit.start, page.start), b = Math.min(hit.end, page.end);
          if (a > b || a === b && !caret) continue;
          const { text, before, after } = index.entry(a, b, entry.marked, undefined, page);
          const back = entry.marked || start === end ? entry : source?.range(index, a, b, true, hit.connection);
          targets.push({ pageNumber: page.number, item: page.parts[lowerBound(page.parts, a + 1, part => part.end)]?.item,
            text, before, after, marked: entry.marked, difference, layer: index.layer,
            range: (exact || index.layer) && { start: a - page.start, end: b - page.start },
            ...(exact && { pageText: index.raw.slice(page.start, page.end) }), ...(difference && span && { source: span }),
            ...((back || caret) && { index: source, start: back?.start ?? start, end: back?.end ?? end }) });
        }
        const notice = absent && !targets.length && entry.start < entry.end
          ? { missing: true, html: entry.text, pdf: '', source: { index: source, start: entry.start, end: entry.end } }
          : (absent || entry.marked) && difference && { ...difference, source: span };
        locations.push({ entry, targets, notice, ...(absent ? { queries: [] } : { approximate: hit.approximate }) });
      }
    }
    if (visibleOnly || full || locations.every(hit => hit.targets.length && !hit.approximate)) return locations;
    return this.indexDocument(pdf, scope).then(index => index ? this.findLocations(pdf, entries) : locations);
  }
  reviewAnchors(entries, pdf = this.environment.getPdf?.() || this.pdf) {
    const anchors = new Map(), visible = entries.length && this.environment.getVisiblePages?.();
    if (!visible?.length) return anchors;
    const layers = new Map(visible.map(({ number, index }) => [number, index]));
    for (const { entry, targets } of this.findLocations(pdf, entries, true, visible)) {
      const original = entry.originalEntry || entry;
      if (anchors.has(original)) continue;
      for (const target of targets) {
        const index = layers.get(target.pageNumber);
        if (!index?.layer?.isConnected) continue;
        const { hits, focusHit } = index.locateLayer([], [target]);
        const div = index.layer.closest('.page') || index.layer;
        const box = highlights.measureHighlights(div, index, hits, focusHit).notices[0]?.box;
        if (!box) continue;
        const page = div.getBoundingClientRect(), sx = page.width / div.offsetWidth, sy = page.height / div.offsetHeight;
        const top = page.top + div.clientTop * sy;
        anchors.set(original, { top: top + box.y * div.clientHeight * sy, bottom: top + (box.y + box.h) * div.clientHeight * sy,
          left: page.left + div.clientLeft * sx + box.x * div.clientWidth * sx + (box.caret ? 2 : 0) });
        break;
      }
    }
    return anchors;
  }
  async indexDocument(pdf, numbers, source) {
    numbers = numbers ? [...numbers] : undefined;
    const documents = this.documents.get(pdf) || this.documents.set(pdf, new Map()).get(pdf);
    const key = numbers ? `pages:${numbers.join(',')}` : '', task = documents.get(key)?.task;
    if (task) return task;
    const { PdfConnections, normalized, significantText, shiftRanges } = window.PdfSelectionDiff, { environment } = this;
    if (numbers) source ??= this.environment.getSourceIndex?.();
    const index = new PdfConnections(this, { pdf, sourcePages: numbers, raw: '', pages: [], normalized: null });
    documents.set(key, index);
    return index.task = Promise.resolve().then(async () => {
      let mappedStart = 0, mapped, sourceLength;
      for (const number of numbers || Array.from({ length: pdf.numPages }, (_, i) => i + 1)) {
        if (!environment.isCurrent(pdf)) return null;
        await environment.waitForIdle(pdf);
        if (!environment.isCurrent(pdf)) return null;
        const page = await pdf.getPage(number), ordinary = await readPageText(page);
        if (!environment.isCurrent(pdf)) return null;
        const columns = source && pageData(page).columnText();
        const limit = columns ? Math.min(sourceLength ??= significantText(source.raw).length, significantText(ordinary.raw).length) : 0;
        let content = ordinary, best = 0;
        for (const layout of [ordinary, columns]) {
          if (best >= limit) break;
          const target = new PdfConnections(source, { ...layout, sourcePages: [number] });
          source.connect(target);
          const matched = new Set();
          for (const pair of source.targetConnections(target)) for (const part of source.compare(pair, true)?.parts || []) {
            if (part.changed) continue;
            for (const hit of part.html.matchAll(/[^\s\-\u00ad\u2010\u2011]/g)) matched.add(pair.start + part.start + hit.index);
          }
          if (matched.size > best) { best = matched.size; content = layout; }
        }
        const start = index.raw.length, { horizontal, raw, parts, breaks } = content;
        index.pages.push({ number, start, end: start + raw.length, horizontal, columnText: horizontal ? content : undefined,
          pdfPage: parts.length ? page : undefined, parts: shiftRanges(parts, start), breaks: breaks.map(at => start + at) });
        index.raw += raw + '\n';
        const segment = index.raw.slice(mappedStart);
        if (/[-\u2010\u2011]\s*$/.test(segment)) continue;
        mapped = normalized(segment, mapped, mappedStart);
        mappedStart = index.raw.length;
      }
      index.normalized = normalized(index.raw.slice(mappedStart), mapped, mappedStart);
      if (environment.isCurrent(pdf)) environment.onIndexed?.();
      return index;
    }).then(result => result || discard(), error => { discard(); throw error; });
    function discard() {
      if (documents.get(key) === index) documents.delete(key);
      return null;
    }
  }
  getDocumentIndex(pdf, numbers) { return window.PdfSelectionDiff.documentIndex(this.documents, pdf, numbers); }
  columnText(pdf, number) { return this.getDocumentIndex(pdf, this.environment.getSourcePages?.())?.pages.find(page => page.number === number)?.columnText; }
  async indexFonts(pdf, source, signal, numbers) {
    const index = await this.indexDocument(pdf, numbers, numbers && source);
    if (!index || signal?.aborted) return null;
    const { environment } = this, ranges = source?.connect()?.pages.includes(index)
      ? source.targetConnections(index).toSorted((a, b) => a.targetStart - b.targetStart) : [];
    let at = 0;
    for (const entry of index.pages) {
      const page = entry.pdfPage;
      if (!page) continue;
      while (ranges[at]?.targetEnd <= entry.start) at++;
      if (source && !(ranges[at]?.targetStart < entry.end)) continue;
      if (signal?.aborted || !environment.isCurrent(pdf)) return null;
      await environment.waitForIdle(pdf);
      if (!environment.isCurrent(pdf)) return null;
      const fonts = await readPageFonts(page);
      if (!environment.isCurrent(pdf)) return null;
      if (!entry.pdfPage) continue; // Another caller published the shared page read.
      for (const part of entry.parts) part.font = fonts.get(part.item.fontName);
      index.fontVersion = (index.fontVersion || 0) + 1;
      delete entry.pdfPage;
    }
    return !signal?.aborted && environment.isCurrent(pdf) ? index : null;
  }
}
// Shared popup and session initialization.
// PDF comparison is one review provider. Selection synchronization remains independent.
let host, localLocator, highlights, dismissed;
const actionId = 'mew.pdf-difference';
function readerWindow() {
  const opener = window.ReaderUI?.getPdfViewer ? null : window.opener;
  try { return opener && !opener.closed && opener.ReaderUI?.getPdfViewer ? opener : window; } catch { return window; }
}
function viewer(reader = readerWindow()) { return reader.ReaderUI?.getPdfViewer?.() || window.PdfSelection?.viewer; }
function selection(reader = readerWindow()) { return reader?.PdfSelection || window.PdfSelection; }
function currentLocator(reader = readerWindow()) {
  const existing = selection(reader)?.locator || (reader !== window && reader.PdfReviewProvider?.locator) || localLocator;
  if (existing) return existing;
  localLocator = new PdfLocator({}, { document, getPdf: () => viewer()?.pdfDocument,
    isCurrent: pdf => selection()?.selectionEnabled !== false && viewer()?.pdfDocument === pdf,
    waitForIdle: () => new Promise(resolve => setTimeout(resolve, 0)) });
  try { localLocator.textEnabled = localStorage.getItem('mew.pdf-review.enabled') !== 'false'; } catch { }
  return localLocator;
}
function onDifference({ detail }) {
  const { editor, side } = detail, owner = editor?.getDomNode()?.ownerDocument.defaultView;
  return side !== 'pdf' && owner?.ReplacementReview && owner !== window && !reviewIds.some(id => host.isOpenFor(id, editor))
    ? owner.PdfReviewProvider?.openDifference(detail) : openDifference(detail);
}
async function openDifference({ editor, model: expectedModel, pdf, ...request }) {
  const reader = readerWindow(), locator = currentLocator(reader), api = selection(reader), model = editor?.getModel();
  const provider = locator.reviewProvider || (api?.allSelectionPopups && reviewIds[0]);
  if (!provider || api?.selectionEnabled === false || pdf !== viewer(reader)?.pdfDocument) return;
  if (expectedModel && expectedModel !== model) return;
  const range = editor?.getSelection?.()?.toString(), context = { editor, model, pdf, request };
  const notice = request.notices?.find(entry => entry.source || typeof entry.html === 'string' && typeof entry.pdf === 'string');
  if (!notice) return;
  request.notice = notice;
  const { source, target } = notice;
  const { comparisonIndex, reviewRanges } = window.PdfSelectionDiff;
  if (source) {
    const { index, start, end } = source, html = index.raw.slice(start, end);
    if (notice.html !== undefined && html !== notice.html) return;
    notice.html ??= html;
    notice.pdf ??= target ? target.index.raw.slice(target.start, target.end) : html;
    request.candidateId ||= source.candidateId;
    notice.showAll = api?.allSelectionPopups && !!html && !request.candidateId;
    Object.assign(context, { source: index.source, version: index.version });
  } else if (!locator.textEnabled || !reviewRanges(comparisonIndex(notice)).length) return;
  if (dismissed && dismissed.editor === editor && dismissed.model === model && dismissed.interaction === request.interactionId
    && dismissed.range === range && dismissed.version === model?.getVersionId?.()) return;
  const prepared = await (source && locator.reviewItems(context, request.candidateId)), item = prepared?.item || prepared?.selection;
  if (source && (!item || context.snapshot !== editor.document?.snapshot || editor.getSelection?.()?.toString() !== range)) return;
  dismissed = null;
  if (nativeEditor) {
    const html = request.side === 'html', hover = item && (!item.readOnly || notice.pdf.trim());
    if (hover && (html || notice.missing)) host.showHover(review, context, item, prepared.items);
    if (html) return;
  }
  if (!item) return host.showNotice({ title: pdfT`PDF 文字差异`, message: pdfT`文字不一致`, anchor: request.anchor,
    comparison: comparisonRows(notice, false), layout: presentation(context) });
  return openPrepared(context, prepared, provider);
}
function openPrepared({ editor, model, pdf, snapshot, request }, { items, selection, item = selection }, provider) {
  request.snapshot = { items, selection, context: { model, pdf, ...snapshot } };
  return provider ? host.openForSelection(provider, editor, item.id, request) : request;
}
function presentation(context, item) {
  const { editor, request, snapshot, documentModel } = context, reader = readerWindow();
  const source = editor?.getDomNode()?.ownerDocument.defaultView || window, split = source !== reader;
  if (split && request?.side !== 'pdf') return { side: 'html', switchable: true, switchLabel: pdfT`查看PDF`, host: source.ReplacementReview };
  const { container, eventBus, pdfDocument } = viewer(reader) || {}, locator = currentLocator(reader);
  const entry = item?.pdfSource, group = snapshot === documentModel?.snapshot && locator.reviewLists.get(item);
  const click = request && (!item || item.sourceStart === request.notice?.source?.start) ? request : {};
  const { anchorBox: box = click.notice?.box, anchorElement = click.notice?.anchorElement } = click;
  const rect = box && anchorElement?.isConnected && anchorElement.getBoundingClientRect();
  let anchor = rect ? { left: rect.left + box.x * rect.width, top: rect.top + box.y * rect.height,
    bottom: rect.top + (box.y + box.h) * rect.height } : click.anchor;
  const entries = group?.entries ?? (entry ? [entry] : []);
  const anchors = locator.reviewAnchors(anchor ? entries.filter(value => value !== entry) : entries, pdfDocument);
  anchor ||= anchors.get(entry) || null;
  anchors.delete(entry);
  return { side: 'pdf', switchable: split, switchLabel: pdfT`查看HTML`, host: reader.ReplacementReview,
    container, eventBus, anchor, highlights: anchor ? [anchor, ...anchors.values()] : [...anchors.values()] };
}
function content({ items, context: { documentModel } }, item, htmlSide = false) {
  const { reviewLists, index } = currentLocator(), data = reviewLists.get(items), group = reviewLists.get(item);
  const summary = htmlSide && item?.readOnly && item.comparison.showAll, edits = item?.options[0].edits;
  let message = '';
  if (!item) message = items.length ? pdfT`已到末尾，可返回上一条。` : pdfT`没有可审阅的差异。`;
  else if (item.missing) message = pdfT`OCR 层缺少相关文字。`;
  else if (!item.readOnly) {
    const { fontRanges, count, comparison, font } = item, runs = font ? [item] : fontRanges;
    const text = fontRanges ? count > fontRanges.length : !font && comparison.html !== comparison.pdf;
    message = [text && pdfT`文字不一致`, runs?.length && fontSummary(runs)].filter(Boolean).join('；');
    if (count > 1) message = pdfT`选区内有 ${count} 处差异` + '\n' + message;
  }
  const previewDecorations = item?.font || item?.missing ? item.previewDecorations ||= (data?.index || item.pdfSource?.index || index)
    .sourceSegments(item.sourceStart, item.sourceEnd, true).map(({ start, end }) => ({ range: documentModel.rangeAt(start, end),
      options: { inlineClassName: item.missing ? 'mew-review-proposed' : 'mew-review-format', stickiness: 1 } })) : [];
  return { title: item?.selection ? pdfT`选区对照` : undefined, readOnly: summary || item?.readOnly,
    hidden: summary && !item.comparison.pdf.trim(), message,
    edits: group?.edits, allEdits: data?.edits, all: !item?.selection && !data?.partial,
    comparison: summary ? [] : comparisonRows(item), previewDecorations,
    range: item?.range || (edits?.length ? documentModel.rangeAt(edits[0].start, edits.at(-1).end) : null),
    apply: !!group?.edits.length, advance: false, expanded: false };
}
const review = {
  compact: true, content, presentation,
  menuRequest(editor, explicit = false) {
    const notice = selection()?.selectionNotice, locator = currentLocator(), context = { editor };
    if (!notice?.html || notice.pdf == null || (!explicit && notice.source?.candidateId) || notice.source?.index !== locator.prepareReview(context)) return;
    context.request = { side: 'pdf',
      notice: explicit && !notice.showAll ? { ...notice, showAll: true } : notice };
    const data = locator.completeReview(context);
    if (data.selection) return openPrepared(context, data);
  },
  apply(state, all) { return currentLocator().replacement(state, all); },
  isCurrent: context => !!currentLocator().prepareReview({ ...context }),
  available: editor => !editor || !!currentLocator().prepareReview({ editor }),
  containsSelection(item, request) {
    const source = request?.notice?.source;
    return source && item && (this.id === 'pdf-ocr' ? item.sourceStart === source.start && item.sourceEnd === source.end
      : item.sourceStart < source.end && item.sourceEnd > source.start);
  },
  selectComparison({ editor, documentModel, model, pdf, request }, part) {
    const { source } = part, owner = source.index.document.defaultView;
    editor.setSelection(documentModel.rangeAt(source.start, source.end, true));
    owner.dispatchEvent(new owner.CustomEvent('pdf-selection-difference', { detail: {
      editor, model, pdf, ...request, interactionId: undefined, snapshot: null, notices: [part] } }));
  },
  onSelect(item, { editor }, items, previewEnabled = false) {
    editor.getDomNode()?.classList.toggle('mew-review-preview', previewEnabled);
    if (!item.readOnly) selection()?.showReviewPointer(editor, currentLocator().reviewLists.get(item)?.items || []);
  },
  onClose({ editor }) { editor.getDomNode()?.classList.remove('mew-review-preview'); selection()?.clearReviewPointer(editor); }
};
function onSources({ detail: { editor, pdf, enabled, diffEnabled } }) {
  const locator = currentLocator(window), context = { editor, pdf };
  if (!editor?.createDecorationsCollection || !locator.prepareReview(context)) return;
  const data = locator.completeReview(), registered = editor.getAction?.(actionId);
  if (nativeEditor || !registered) host.bindSuggestions(editor,
    registered ? undefined : model => locator.prepareReview({ editor, model }) ? locator.completeReview().plans : [], data.plans);
  highlights.updateSource(editor, [data, enabled], () => {
    if (!enabled && !nativeEditor) return [];
    const editorId = editor.getId?.(), hover = item => sourceHover(item, context.model, editorId && `${editorId}:${actionId}`);
    return sourceDecorations(data.index, data.items, locator.fontStyles, locator.textEnabled, hover, context.documentModel, !!enabled);
  });
  if (diffEnabled) selection(window)?.showReviewPointer(editor, data.items, data);
  if (registered || !editor.addAction) return;
  const action = editor.addAction({ id: actionId, label: pdfT`查看 PDF 差异`, async run(_, request) {
    const owner = editor.getDomNode?.()?.ownerDocument.defaultView, provider = locator.reviewProvider || reviewIds[0];
    if (!request || request.range) {
      const model = editor.getModel();
      if (request && (model?.uri.toString() !== request.model || model.getVersionId() !== request.version
        || !editor.getSelection().equalsRange(request.range))) return false;
      const sourceHost = owner?.ReplacementReview;
      if (sourceHost?.switchSide?.(editor, selection()?.selectionNotice)) return true;
      const prepared = review.menuRequest(editor, true);
      if (!prepared) return false;
      await host.openForSelection(provider, editor, prepared.snapshot.selection.id, prepared);
      sourceHost?.switchSide?.(editor, prepared.notice);
      return true;
    }
    const context = { editor, version: request.version, request: { side: 'pdf' } }, index = locator.prepareReview(context), span = request.selection;
    if (!index || context.model.uri.toString() !== request.model) return;
    const current = selection()?.selectionNotice, source = current?.source;
    const notice = span && (source?.index === index && source.start === span.start && source.end === span.end && current.pdf === span.pdf
      ? current : { ...span, source: { index, start: span.start, end: span.end } });
    const data = locator.completeReview({}, notice, span ? undefined : request.id), item = span ? data.selection : data.item;
    if (!item) return;
    if (request.save) {
      await locator.replacement({ item, items: data.items, context }, false).apply?.();
      return (nativeEditor ? editor : owner.mewWorkbench || owner.readerMonaco).save({ followPdf: false, model: context.model });
    }
    context.request.notice = notice || { ...item.comparison, missing: item.missing, source: item.pdfSource };
    if (!span) context.request.candidateId = item.id;
    if (owner && owner !== window) owner.open('', window.name ||= `mew-review-${crypto.randomUUID()}`)?.focus();
    return openPrepared(context, data, provider);
  } });
  editor.onDidDispose(() => action.dispose());
}
function setReviewEnabled(value, key, persist = true) {
  const api = selection(), locator = currentLocator(), text = key === 'text';
  if (text) locator.textEnabled = value;
  else locator.fontStyles = fontKeys.filter(name => !key || name === key ? value : locator.fontStyles.includes(name));
  if (persist) for (const style of key ? [key] : fontKeys) api?.savePreference(`${style}Detection`, value,
    text ? pdfT`无法保存文字差异设置` : pdfT`无法保存字体探测设置`);
  if (text) try { localStorage.setItem('mew.pdf-review.enabled', String(value)); } catch { }
  for (let i = text ? 1 : 0; i < reviewIds.length; i++) host.invalidate(reviewIds[i]);
  if (!text) api?.clearReviewPointer();
  api?.refresh();
}
window.PdfReviewReady = (async () => {
  if (!window.MewEditorCore?.DocumentModel) await import('../editor-core.js');
  if (!window.PdfSelectionDiff?.PdfConnections) await import('./pdf-connection.js');
  await window.PdfSelectionDiff.ready;
  if (!window.ReplacementReview || !window.ReviewHighlights) await import('./replacement-review.js');
  host = window.ReplacementReview;
  highlights = window.ReviewHighlights.create({ document, classes: {
    selection: 'mew-pdf-selection-highlight', pointer: 'mew-pdf-review-pointer', caret: 'mew-pdf-selection-caret', missing: 'mew-pdf-missing-caret' } });
  const events = Object.entries({ 'pdf-selection-difference': onDifference, 'pdf-selection-sources': onSources, 'pdf-selection-reset': highlights.clearMarks,
    'replacement-review-closed': ({ detail: { id, editor, model } }) => {
    const api = selection();
    if (reviewIds.includes(id) && api?.selectionEnabled !== false) dismissed = { editor, model, interaction: api?.interactionId,
      version: model.getVersionId?.(), range: editor.getSelection()?.toString() };
  } });
  for (const [name, handler] of events) window.addEventListener(name, handler);
  window.PdfReviewProvider = { PdfLocator, get locator() { return currentLocator(); }, highlights, setFontEnabled: setReviewEnabled, openDifference,
    textItemBaseline: pdfTextBaseline, fontStyle: pdfFontStyle, sourceDecorations, sourceHover, fontSummary, comparisonRows, readPageText, readPageFonts, layerFonts };
  const unregister = ['text', ...fontKeys].map((key, i) => host.register({ ...review, id: reviewIds[i],
    label: [pdfT`PDF 文字差异审阅`, pdfT`PDF 斜体探测`, pdfT`PDF 粗体探测`][i], get locator() { return window.PdfReviewProvider.locator; },
    isEnabled: () => i ? currentLocator().fontStyles.includes(key) : currentLocator().textEnabled,
    setEnabled: value => i ? (readerWindow().PdfReviewProvider || window.PdfReviewProvider).setFontEnabled(value, key) : setReviewEnabled(value, key) }));
  for (const [id, label, setting, setEnabled, toggleOnly] of [
    ['pdf-all-selections', pdfT`所有选区均弹窗`, 'allSelectionPopups', value => selection()?.setAllSelectionPopups(value), true],
    ['pdf-selection', pdfT`PDF 差异高亮`, 'enabled', value => selection()?.setDiffHighlight(value), true],
    ['source-diff', pdfT`源码差异高亮`, 'sourceEnabled', value => selection()?.setDiffHighlight(value, 'source'), true],
    ['pdf-selection-sync', pdfT`PDF 与源码选区联动`, 'selectionEnabled', value => selection()?.setSelectionHighlight(value)]
  ]) unregister.push(host.register({ id, label, toggleOnly, setEnabled, isEnabled: () => selection()?.[setting] === true,
    available: () => { const api = selection(); return !!api && (setting === 'selectionEnabled' || api.selectionEnabled); } }));
  let previousPdf = viewer()?.pdfDocument, previousEnabled, previousFonts = currentLocator().fontStyles;
  const poll = !nativeEditor && setInterval(() => {
    const reader = readerWindow(), api = selection(reader), pdf = viewer(reader)?.pdfDocument, fonts = currentLocator(reader).fontStyles;
    const fontsChanged = previousFonts !== fonts;
    const state = `${api?.enabled}:${api?.sourceEnabled}:${api?.selectionEnabled}:${api?.allSelectionPopups}:${fonts}`;
    if (previousPdf !== pdf || fontsChanged) for (const id of reviewIds) host.invalidate(id, context => fontsChanged || context.pdf !== pdf);
    if (previousEnabled !== state) { previousEnabled = state; host.refreshMenu(); }
    previousPdf = pdf; previousFonts = fonts;
  }, 500);
  window.addEventListener('pagehide', () => {
    clearInterval(poll);
    for (const [name, handler] of events) window.removeEventListener(name, handler);
    highlights.dispose();
    unregister.forEach(dispose => dispose());
  }, { once: true });
  return window.PdfReviewProvider;
})();
