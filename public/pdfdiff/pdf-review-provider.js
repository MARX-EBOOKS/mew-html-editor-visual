'use strict';
// Source/PDF mapping and candidate generation.
const pdfT = globalThis.MewTranslate || String.raw;
const nativeEditor = !!window.PdfSelectionOptions?.nativeEditor;
const pages = new WeakMap(), fontKeys = ['italic', 'bold'], reviewIds = ['pdf-ocr', 'pdf-font', 'pdf-bold'];
const wordBefore = /(?<=([\p{L}\p{M}\p{N}_'’-]+))/uy, wordAfter = /[\p{L}\p{M}\p{N}_'’-]+/uy;
function sourceDecorations(index, items = [], fonts = true, text = true, hover, documentModel, highlighted = true) {
  return items.flatMap(item => {
    if (!(item.font ? fonts : text)) return [];
    const font = !item.comparison, html = item.comparison?.html.trim();
    const start = !font && !html && /^\s/u.test(item.comparison.pdf) ? item.sourceEnd : item.sourceStart;
    const edits = !font && !item.selection && start === item.sourceStart && (html || item.comparison.pdf.trim()) && item.options?.[0]?.edits;
    const segments = edits?.length ? edits : index.sourceSegments(start, item.sourceEnd, font);
    const collapsed = !font && segments.every(segment => segment.start === segment.end);
    const options = { description: font ? 'PDF font difference' : 'PDF OCR text difference', stickiness: 1, hoverMessage: hover?.(item),
      inlineClassName: !highlighted ? '' : collapsed ? undefined : font ? 'mew-font-diff-text' : 'mew-ocr-diff-text' };
    if (collapsed) options.showIfCollapsed = true;
    if (!highlighted || collapsed) options.before = highlighted
      ? { content: '\u200b', inlineClassName: 'mew-ocr-diff-insert', inlineClassNameAffectsLetterSpacing: true } : undefined;
    return segments.map(({ start, end }) => ({ start, end, options, reviewItem: item }));
  }).sort((a, b) => (a.end - a.start) - (b.end - b.start))
    .map(({ start, end, options, reviewItem }) => Object.defineProperty(
      { range: documentModel.rangeAt(start, end), options }, 'reviewItem', { value: reviewItem }));
}
function sourceHover(item, model, command) {
  const request = { model: model.uri?.toString(), version: model.getVersionId?.(), id: item.id };
  const link = (label, data) => `[${label}](command:${command}?${encodeURIComponent(JSON.stringify([data]))})`;
  const text = side => {
    if (item.font) return fontSummary(item.formats, side === 'html' ? 'htmlFont' : 'font');
    const value = item.comparison[side];
    return JSON.stringify(value.trim() ? value : '').replace(/[\\`*_{}\[\]()#+.!<>|~-]/g, '\\$&');
  };
  const pdf = command ? link('PDF:', request) : 'PDF:';
  const save = command && !item.missing ? `\n\n${link(pdfT`替换&保存`, { ...request, save: true })}` : '';
  return { value: (item.missing ? pdfT`${pdf} PDF OCR 缺少相关文字。` : `HTML: ${text('html')}\n\n${pdf} ${text('pdf')}`) + save,
    isTrusted: command ? { enabledCommands: [command] } : false };
}
function fontSummary(runs, field) {
  const states = [['italic', pdfT`斜体`, new Set()], ['bold', pdfT`粗体`, new Set()]], reasons = new Set();
  for (const value of runs) {
    const run = value[field || 'font'];
    if (field && run.reason) reasons.add(run.reason);
    for (const [key, label, values] of states) {
      if (field) values.add(run[key]);
      else if (typeof run[key] === 'boolean' && run[key] !== value.htmlFont[key])
        values.add(pdfT`${label}不一致（HTML ${value.htmlFont[key] ? pdfT`是` : pdfT`否`} / PDF ${run[key] ? pdfT`是` : pdfT`否`}${key === 'bold' && run.scanBoldRatio ? pdfT`，扫描估计` : ''}）`);
    }
  }
  return states.map(([, label, values]) => field ? pdfT`${label}：${!values.size || values.has(null) ? pdfT`未知` : values.size > 1 ? pdfT`混合` : values.has(true) ? pdfT`是` : pdfT`否`}` : [...values].join('；')).filter(Boolean).join('；')
    + (reasons.size ? `（${[...reasons].join('；')}）` : '');
}
function comparisonRows(value, compact = true, missing = value?.missing, full = value?.selection === true) {
  if (typeof value?.html !== 'string' || typeof value?.pdf !== 'string') return [];
  const change = full ? 'changed' : 'inconsistent', key = 1 + 2 * !!missing + 4 * !!full;
  const diff = window.PdfSelectionDiff.comparisonIndex(value);
  // Expanded rows carry live source indices and offsets; only compact rows are reusable.
  const rows = compact && (diff.rows ||= []);
  if (rows?.[key]) return rows[key];
  let parts = diff.parts;
  const first = compact ? parts.findIndex(part => part[change]) : -1;
  if (first >= 0) {
    parts = parts.slice(first, parts.findLastIndex(part => part[change]) + 1);
    const { start } = parts[0], { end } = parts.at(-1);
    const context = text => ({ html: text, pdf: text, changed: false });
    if (start) parts.unshift(context((start > 45 ? '…' : '') + value.html.slice(Math.max(0, start - 45), start)));
    if (end < value.html.length) parts.push(context(value.html.slice(end, end + 45) + (value.html.length - end > 45 ? '…' : '')));
  }
  const sides = missing && !value.pdf.trim() ? ['html'] : ['html', 'pdf'], source = !compact && value.source;
  const result = sides.map(side => ({ label: side.toUpperCase(), parts: parts.map(part => ({
    ...part, changed: !!part[change] && !missing,
    text: part[change] && !part[side].trim() && part[side === 'html' ? 'pdf' : 'html'].trim() ? '' : part[side],
    source: source ? { index: source.index, start: source.start + part.start, end: source.start + part.end } : undefined
  })) }));
  return rows ? rows[key] = result : result;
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
function pdfTextBaseline(item) {
  const [a, b, , , x, y] = item.transform; // Compare baselines at the same horizontal origin on tilted scans.
  return y - (a ? x * b / a : 0);
}
function pageData(page) { return pages.get(page) || pages.set(page, {}).get(page); }
// Start with continuous gutters, then look for short columns between vertical gaps.
function columnPassages(items) {
  const rows = items.filter(row => row.text && row.height).sort((a, b) => b.y - a.y);
  if (rows.length < 2) return [items];
  const gutters = new Set(rows.map(r => Math.floor(r.x - r.height / 2)));
  const lines = values => new Set(values.map(r => Math.round(r.y / 3))).size;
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
    const aligned = lines(left.filter(a => a.word && right.some(b => b.word && Math.abs(a.y - b.y) <= h / 2)));
    if (aligned !== 1) return aligned >= 2 && starts >= 2;
    const height = Math.max(left[0].y, right[0].y) - Math.min(left.at(-1).y, right.at(-1).y);
    return gap >= h * 4 && (local || height <= h / 2);
  }
}
function readPageText(page) {
  const data = pageData(page);
  return data.text ||= Promise.resolve().then(() => page.getTextContent()).then(content => {
    const items = data.items = content.items.filter(item => item.str?.length).map(item => ({
      item, height: item.height, x: item.transform[4], end: item.transform[4] + item.width, y: pdfTextBaseline(item),
      text: item.str.trim(), wide: item.width >= item.height * 4, word: /\p{L}{2}/u.test(item.str)
    }));
    const sorted = items.toSorted((a, b) => Math.round((b.y - a.y) / Math.max(a.height, b.height)) || a.x - b.x);
    const misaligned = sorted.some((row, i) => i && row.x < sorted[i - 1].x
      && Math.abs(row.y - sorted[i - 1].y) <= Math.max(row.height, sorted[i - 1].height) * .75);
    const rows = misaligned ? items : sorted;
    let columns;
    data.columnText = () => columns === undefined ? (columns = assemble(columnPassages(rows))) : columns;
    return assemble();
    function assemble(passages) {
      if (passages?.length === 1) return null;
      let raw = '', previous, line;
      const parts = [], breaks = [];
      for (const passage of passages || [rows]) for (const [i, row] of passage.entries()) {
        const { item, y, height: size } = row;
        if (previous && !raw.endsWith('\n')) {
          const height = Math.max(size, previous.height);
          if (!i || Math.abs(y - previous.y) > height * (misaligned ? .75 : .5)) raw += '\n';
          else if (row.x - previous.x - previous.item.width > height * .08) raw += ' ';
        }
        if (!i && previous) { breaks.push(raw.length); line = undefined; }
        if (size && row.word) {
          const gap = line && y - line.y, height = Math.max(line?.height ?? 0, size);
          const start = gap < -height * 1.8 ? raw.lastIndexOf('\n') + 1 : 0;
          if (start > (breaks.at(-1) ?? 0)) breaks.push(start);
          if (!line || Math.abs(gap) > height * .6 || size > line.height) line = row;
        }
        parts.push({ start: raw.length, end: raw.length + item.str.length, item });
        raw += item.str + (item.hasEOL ? '\n' : '');
        previous = row;
      }
      return { ...content, raw, parts, breaks, horizontal: !!passages };
    }
  }).catch(error => { delete data.text; throw error; });
}
function readPageFonts(page) {
  const data = pageData(page);
  return data.fonts ||= readPageText(page).then(async () => {
    const ops = window.pdfjsLib?.OPS || { save: 10, restore: 11, setFont: 37, setTextRenderingMode: 38,
      showText: 44, showSpacedText: 45, nextLineShowText: 46, nextLineSetSpacingShowText: 47 };
    const textOps = new Set([ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText]);
    const invisibleFonts = new Set(), stack = [];
    let fontId = null, mode = 0, failed = false;
    try {
      const list = await page.getOperatorList?.();
      for (const [i, fn] of (list?.fnArray || []).entries()) {
        if (fn === ops.save) stack.push([fontId, mode]);
        else if (fn === ops.restore && stack.length) [fontId, mode] = stack.pop();
        else if (fn === ops.setFont) fontId = list.argsArray[i][0];
        else if (fn === ops.setTextRenderingMode) mode = list.argsArray[i][0];
        else if ((mode & 3) === 3 && textOps.has(fn)) invisibleFonts.add(fontId);
      }
    } catch { failed = true; }
    const fonts = new Map(), counts = new Map();
    for (const { item: { fontName, str } } of data.items)
      counts.set(fontName, (counts.get(fontName) || 0) + str.replace(/\s/g, '').length);
    let letters = 0, bold = 0, italic = true;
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
  if (text) for (const span of view?._textHighlighter?.textDivs || layer.querySelectorAll('span[role="presentation"]')) {
    if (!span.textContent) continue;
    const item = data.items[items.size]?.item;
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
    if (!previous?.fontsCurrent || previous === index || previous.prepared?.pdf !== this.pdf)
      return this.completeReview(context, undefined, focus);
    const { changedRange, lowerBound, shiftRanges } = window.PdfSelectionDiff, items = [];
    const raw = index.change?.before === previous.raw ? index.change : changedRange(previous.raw, index.raw);
    const { oldEnd, newEnd } = changedRange(previous.source, index.source);
    const delta = raw.newEnd - raw.oldEnd, sourceDelta = newEnd - oldEnd, suffix = previous.raw !== index.raw ? raw.oldEnd : 0;
    const from = Math.max(suffix, lowerBound(previous.ends, priority.offset - sourceDelta + 1));
    for (let at = lowerBound(review.items, from, item => item.reviewStart ?? item.sourceStart);
      at < review.items.length && items.length < 5; at++) {
      const item = review.items[at], { sourceStart: start, sourceEnd: end, reviewStart } = item;
      // Ordinary text edits are in source order, and a font option has at most one edit.
      const { range, edits, ...option } = item.options[0];
      if (start < suffix || previous.starts[start] < oldEnd || edits[0]?.start < oldEnd
        || start === end && start === raw.oldEnd && delta > 0) continue;
      option.edits = shiftRanges(edits, sourceDelta);
      items.push({ ...item, id: undefined, sourceStart: start + delta, sourceEnd: end + delta,
        reviewStart: reviewStart === undefined ? undefined : reviewStart + delta,
        pdfSource: undefined, range: undefined, previewDecorations: undefined, options: [option] });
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
    const { index, model, textEnabled } = this, { source } = context, span = notice?.source;
    if (source !== undefined && span?.index !== index) {
      const version = context.version ?? model.getVersionId?.(), pages = this.environment.getSourcePages?.();
      const prepared = this.fontStyles.length ? this.indexFonts(this.pdf, index, context.signal, pages) : this.indexDocument(this.pdf, pages);
      return prepared.then(full => {
        if (!full || source !== model.getValue()) return { items: [] };
        const current = this.prepareReview({ ...context, source: undefined, version });
        return current === index ? this.completeReview({}, notice, focus) : { items: [] };
      });
    }
    const shared = index.getDifferences(), review = this.currentReview;
    const data = review?.shared === shared ? review : this.review = this.cacheReview(
      { model, enabled: textEnabled, fontKey: this.fontStyles.join(','), shared, partial: false }, { text: textEnabled });
    if (focus) {
      const item = typeof focus === 'string' ? data.items.find(item => item.id === focus)
        : data.items.find(item => item.font && item.sourceStart < span.end && item.sourceEnd > span.start);
      return item ? { items: data.items, item } : data;
    }
    if (!textEnabled || span?.index !== index) return data;
    const selected = this.reviewLists.get(notice);
    if (selected?.items === data.items) return selected;
    const { lowerBound, comparisonIndex } = window.PdfSelectionDiff, { html, missing } = notice;
    if (index.raw.slice(span.start, span.end) !== html) return data;
    const changes = missing ? [] : comparisonIndex(notice).parts.filter(part => part.changed);
    if (!missing && !changes.length) return data;
    let first, last;
    for (const [at, item] of data.items.entries()) {
      if ((item.reviewStart ?? item.sourceStart) > span.end) break;
      if (item.font || !this.overlapsDifference(item, span.start, span.end)) continue;
      if (item.missing && !missing) return data;
      first ??= at;
      last = at;
    }
    const position = first ?? lowerBound(data.items, span.start, item => item.sourceStart), width = html.length;
    const selectedItem = { sourceStart: span.start, sourceEnd: span.start + width, selection: true,
      queueRange: [position, last ?? position], comparison: notice, missing };
    const selectedItems = [], { items } = shared, [change] = changes;
    const group = first === last && /^.$/su.test(html) && this.reviewLists.get(data.items[first]);
    let cursor = 0;
    if (change && last !== undefined) for (const anchor of group?.items ?? items) {
      if (anchor.missing) continue;
      const text = anchor.comparison.html, needle = change.html;
      candidate: for (let offset = text.indexOf(needle); offset >= 0; offset = needle ? text.indexOf(needle, offset + 1) : -1) {
        const start = anchor.sourceStart + offset - change.start, end = start + width;
        if (start < 0 || start === span.start || !index.raw.startsWith(html, start)) continue;
        let matched = 0;
        // Anchors and their occurrences are in source order.
        while (items[cursor]?.sourceEnd < start) cursor++;
        for (let at = cursor; items[at]?.sourceStart <= end; at++) {
          const item = items[at];
          if (!this.overlapsDifference(item, start, end)) continue;
          if (item.missing) continue candidate;
          const key = item.comparison.selection === true ? 'changed' : 'inconsistent';
          for (const part of comparisonIndex(item.comparison).parts) {
            if (!part[key]) continue;
            const from = item.sourceStart + part.start - start, length = part.html.length;
            const left = Math.max(0, -from), right = Math.min(width - from, length);
            if (left > right) continue;
            const pdf = !left && right === length ? part.pdf : length === part.pdf.length ? part.pdf.slice(left, right) : null;
            const expected = changes[matched++];
            if (expected?.start !== from + left || expected.end !== from + right
              || expected.pdf !== pdf || expected.html !== part.html.slice(left, right)) continue candidate;
          }
        }
        if (matched === changes.length) selectedItems.push({ ...selectedItem, sourceStart: start, sourceEnd: end,
          comparison: { ...notice, source: { index, start, end } }, queueRange: undefined });
      }
    }
    selectedItems.splice(lowerBound(selectedItems, span.start, item => item.sourceStart), 0, selectedItem);
    this.cacheReview({ items: selectedItems }, { selected: true, changes });
    return this.reviewLists.set(notice, { ...data, selection: selectedItem }).get(notice);
  }
  pattern(value, index = this.index) {
    const { sourceStart: start, sourceEnd: end, comparison, font, selection } = value;
    if (value.missing || value.pdfSource?.index !== index) return value;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > index.raw.length) return value;
    wordBefore.lastIndex = start;
    wordAfter.lastIndex = end;
    const prefix = wordBefore.exec(index.raw)?.[1] || '', suffix = wordAfter.exec(index.raw)?.[0] || '';
    const before = start - prefix.length, after = end + suffix.length;
    if (!font) {
      const offset = index.starts[before] ?? index.source.length;
      value.options[0].range = { start: offset, end: after > before ? index.ends[after - 1] : offset };
    }
    const replacement = prefix + (comparison?.pdf ?? value.text ?? '') + suffix;
    if (!/^../su.test(index.raw.slice(before, after)) && !/^../su.test(replacement)) return value;
    const change = font ? [value.text, ...fontKeys.flatMap(key => [value.htmlFont[key], font[key]])] : [comparison?.html, comparison?.pdf];
    const contextual = selection && window.PdfSelectionDiff.comparisonIndex(comparison).parts.some(part => !part.changed && part.html);
    return JSON.stringify([!!font, !!selection, change, ...(contextual ? [] : [prefix, suffix])]);
  }
  cacheReview(data, { fonts = data.shared ? this.fontStyles : false, edits: makeEdits = true, text = true,
    targets, connections, selected = false, changes } = {}) {
    const { comparisonIndex, shiftRanges } = window.PdfSelectionDiff, { shared } = data;
    const index = data.index ??= shared?.index ?? this.index;
    const ready = selected || data.partial, groups = ready ? null : new Map();
    if (fonts === true) fonts = fontKeys;
    if (ready || !index.formats || !fonts?.length) fonts = undefined;
    const cached = !targets && !connections && !data.items && shared;
    const items = text ? data.items || cached?.items : [];
    if (!fonts && items) data.items = ready && !shared ? items : items.slice();
    else if (cached?.fontSpans) data.items = index.fontCandidates(items, cached.fontSpans, fonts, true);
    else data.items = index.candidates(targets, connections ?? (targets ? undefined : shared?.connections), false, { items, fonts });
    Object.assign(data, { entries: [], edits: [], plans: [] });
    for (let at = 0; at < data.items.length; at++) {
      if (shared && !data.items[at].font) data.items[at] = { ...data.items[at] };
      const value = data.items[at], { sourceStart: start, sourceEnd: end, font, comparison } = value;
      value.id ||= `${font ? 'font:' : ''}${start}:${end}`;
      if (font) value.text = index.raw.slice(start, end);
      value.pdfSource ||= index.candidateEntry(value);
      const [option] = value.options ||= [font ? { id: 'format' } : { id: 'pdf', label: pdfT`替换` }];
      if (!makeEdits || value.missing) option.edits ||= [];
      else if (font) option.edits ||= index.fontEdits(start, end, font);
      else if (value.selection) option.edits ||= shiftRanges(changes ?? comparisonIndex(comparison).parts.filter(part => part.changed),
        start, (part, a, b) => index.textEdits(a, b, part.pdf));
      else if (!option.edits) {
        const split = index.starts?.[start] < index.ends?.[start - 1] || index.starts?.[end] < index.ends?.[end - 1];
        option.edits = split ? [] : index.textEdits(start, end, comparison?.pdf);
      }
      if (font) Object.assign(option, { title: pdfT`替换格式：${value.text}（${fontSummary(value.formats)}）`,
        range: { start: index.starts[start], end: index.ends[end - 1] } });
      if (this.editorDocument && (font || value.missing || value.selection && comparison.html.trim()))
        value.range ||= this.editorDocument.rangeAt(start, end, true);
      data.entries.push(value.pdfSource);
      data.edits.push(...option.edits);
      if (!value.missing) data.plans.push(option);
      if (selected) { this.reviewLists.set(value, data); continue; }
      const key = groups && this.pattern(value, index);
      let group = groups?.get(key);
      if (!group) {
        group = { index, items: [], entries: [], edits: [] };
        groups?.set(key, group);
        this.reviewLists.set(group.items, group);
      }
      group.items.push(value);
      group.entries.push(value.pdfSource);
      group.edits.push(...option.edits);
      this.reviewLists.set(value, group);
    }
    this.reviewLists.set(data.items, data);
    return data;
  }
  replacement({ item, items, position, context: { editor, documentModel } }, all) {
    const data = this.reviewLists.get(items), index = data?.index || this.index;
    const offset = index.starts[item.sourceStart] ?? index.source.length;
    if (index !== this.editorSourceIndex(documentModel)) return { offset };
    if (all && data?.partial) throw new Error(pdfT`完整差异队列仍在准备，请稍后替换全部`);
    const group = all ? data : this.reviewLists.get(item), members = all ? items : group?.items || [];
    let edits = group?.edits ?? members.flatMap(value => value.options[0].edits);
    let next = all || position == null ? items.length : Math.min(position + 1, items.length);
    let first, last = -1, cursor = 0, count = members.length;
    if (!all && item.font) edits = edits.slice();
    if (!all && !item.queueRange) for (const [at, candidate] of items.entries()) {
      if (!group || this.reviewLists.get(candidate) !== group) {
        if (!item.font || !candidate.font) continue;
        while (members[cursor]?.sourceEnd <= candidate.sourceStart) cursor++;
        if (!members[cursor] || members[cursor].sourceStart >= candidate.sourceEnd) continue;
        edits.push(...candidate.options[0].edits);
        count++;
      }
      first ??= at;
      last = at;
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
    const pdf = this.environment.getPdf?.() || this.pdf;
    const numbers = this.environment.getSourcePages?.(), sourcePageKey = numbers ? `pages:${numbers.join(',')}` : '';
    Object.assign(this, { editorDocument: documentModel, pdf });
    const pairs = this.comparisons.get(this.model) || this.comparisons.set(this.model, new WeakMap()).get(this.model);
    const previous = pairs.get(pdf), { snapshot } = documentModel;
    const samePages = previous?.sourcePageKey === sourcePageKey;
    if (samePages && previous.source === snapshot.source && previous.version === snapshot.version) return this.index = previous;
    const index = this.index = new window.PdfSelectionDiff.PdfConnections(this, documentModel);
    pairs.set(pdf, Object.assign(index, { sourcePageKey }));
    if (samePages) index.inherit(previous);
    else this.review = null;
    return index;
  }
  findLocations(pdf, entries, visibleOnly = false, visible) {
    const { lowerBound } = window.PdfSelectionDiff;
    const scope = this.environment.getSourcePages?.(), full = this.getDocumentIndex(pdf, scope);
    visible ??= this.environment.getVisiblePages?.() || [];
    const numbers = new Map(visible.map(page => [page.index, page.number]));
    const pageIndexes = [...numbers.keys()], search = full ? [...pageIndexes, full] : pageIndexes;
    const layout = full?.pages?.some(page => page.breaks?.length), prepared = new Map(), locations = [];
    for (const originalEntry of entries) {
      const { index: source, start, end, marked, pdfRange } = originalEntry;
      const page = pdfRange?.index, pageNumber = page?.number ?? page?.sourcePages?.[0] ?? numbers.get(page);
      const exact = page && (page.pages || pageNumber !== undefined);
      let data, fragments;
      if (source && !exact) {
        data = prepared.get(source);
        if (!data) prepared.set(source, data = {
          missing: source.getDifferences(pageIndexes).items.filter(item => item.missing),
          document: layout ? source.targetConnections(full).toSorted((a, b) => a.start - b.start) : []
        });
        const ranges = data.document.filter(range => range.start < end && range.end > start);
        const split = visibleOnly || marked || ranges.some((range, i) => {
          const next = ranges[i + 1];
          return next && (range.targetStart > next.targetStart || /\S/u.test(full.raw.slice(range.targetEnd, next.targetStart)));
        });
        if (split) {
          const connections = ranges.length ? ranges : data.visible ??= source.pairs.filter(({ target }) => target === full || numbers.has(target));
          if (connections.length && !connections.some(range => range.start <= start && range.end >= end)) {
            fragments = [];
            for (const range of connections.concat(data.missing)) {
              const from = Math.max(start, range.sourceStart ?? range.start), to = Math.min(end, range.sourceEnd ?? range.end);
              if (from < to) fragments.push(Object.assign(source.entry(from, to, marked), { originalEntry }));
            }
          }
        }
      }
      for (const entry of fragments?.length ? fragments.sort((a, b) => a.start - b.start) : [originalEntry]) {
        const absent = this.textEnabled && data?.missing.find(({ sourceStart, sourceEnd }) =>
          entry.start === entry.end ? entry.marked && entry.start >= sourceStart && entry.start <= sourceEnd
            : entry.start < sourceEnd && entry.end > sourceStart);
        let index = full, hit;
        if (exact) { index = page; hit = pdfRange; }
        else if (absent) hit = full && source.missingRange(full, absent.sourceStart, absent.sourceEnd, absent.comparison);
        else if (!source) hit = !visibleOnly && full?.search(entry);
        else for (const target of search) {
          const found = target === full && (hit || visibleOnly) ? source.range(target, entry.start, entry.end, false, undefined, true)
            : source.locate(target, entry, false, target.connections.get(source)?.scope, true, { visiblePage: target !== full });
          if (!found || hit && found.approximate) continue;
          hit = found; index = target;
          if (!hit.approximate) break;
        }
        if (!hit && !absent) { locations.push({ entry, targets: [], queries: source ? [] : [entry.text] }); continue; }
        const start = absent?.sourceStart ?? entry.start, end = absent?.sourceEnd ?? entry.end;
        const span = source && { index: source, start, end };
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
          if (!(caret ? hit.start >= page.start && hit.start <= page.end : hit.start < page.end && hit.end > page.start)) continue;
          const fragment = index.entry(Math.max(hit.start, page.start), Math.min(hit.end, page.end), entry.marked, undefined, page);
          const sourceRange = entry.marked || start === end ? entry : source?.range(index, fragment.start, fragment.end, true, hit.connection);
          targets.push({ pageNumber: page.number, item: page.parts[lowerBound(page.parts, fragment.start + 1, part => part.end)]?.item, difference,
            layer: index.layer, range: (exact || index.layer) && { start: fragment.start - page.start, end: fragment.end - page.start },
            ...(exact && { pageText: index.raw.slice(page.start, page.end) }), marked: entry.marked,
            text: fragment.text, before: fragment.before, after: fragment.after, ...(difference && span && { source: span }),
            ...((sourceRange || caret) && { index: source, start: sourceRange?.start ?? start, end: sourceRange?.end ?? end }) });
        }
        locations.push({ entry, targets, ...(absent ? { queries: [] } : { approximate: hit.approximate }),
          notice: (absent || entry.marked) && difference && { ...difference, source: span } });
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
    const { PdfConnections, normalized, significantText, shiftRanges } = window.PdfSelectionDiff;
    if (numbers) source ??= this.environment.getSourceIndex?.();
    const index = new PdfConnections(this, { pdf, sourcePages: numbers, raw: '', pages: [], normalized: null });
    documents.set(key, index);
    const { environment } = this;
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
          const matched = [];
          for (const connection of source.targetConnections(target))
            for (const part of source.compare(connection, true)?.parts || [])
              if (!part.changed) matched.push([connection.start + part.start, connection.start + part.end]);
          let score = 0, edge = 0;
          for (const [start, end] of matched.sort((a, b) => a[0] - b[0])) if (end > edge) {
            score += source.raw.slice(Math.max(edge, start), end).replace(/[\s\-\u00ad\u2010\u2011]/gu, '').length;
            edge = end;
          }
          if (score > best) { best = score; content = layout; }
        }
        const start = index.raw.length;
        const { horizontal, raw, parts, breaks } = content;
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
    const { environment } = this;
    const ranges = source?.connect()?.pages.includes(index) ? source.targetConnections(index) : [];
    for (const entry of index.pages) {
      if (!entry.pdfPage) continue;
      if (source && !ranges.some(hit => hit.targetStart < entry.end && hit.targetEnd > entry.start)) continue;
      if (signal?.aborted || !environment.isCurrent(pdf)) return null;
      await (entry.fontTask ||= (async () => {
        await environment.waitForIdle(pdf);
        if (!environment.isCurrent(pdf)) return;
        const fonts = await readPageFonts(entry.pdfPage);
        if (!environment.isCurrent(pdf)) return;
        for (const part of entry.parts) part.font = fonts.get(part.item.fontName);
        index.fontVersion = (index.fontVersion || 0) + 1;
        delete entry.pdfPage;
      })().finally(() => { entry.fontTask = null; }));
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
  const reader = readerWindow(), locator = currentLocator(reader), provider = locator.reviewProvider;
  if (!provider || selection(reader)?.selectionEnabled === false || pdf !== viewer(reader)?.pdfDocument) return;
  const model = editor?.getModel();
  if (expectedModel && expectedModel !== model) return;
  const range = editor?.getSelection?.()?.toString(), context = { editor, model, pdf, request };
  if (dismissed && dismissed.editor === editor && dismissed.model === model
    && dismissed.interaction === request.interactionId && dismissed.range === range
    && dismissed.version === model?.getVersionId?.()) return;
  const { notices = [], candidateId } = request;
  let notice, font;
  if (candidateId && request.kind !== 'font') notice = notices[0];
  else for (const entry of notices) {
    const { html, pdf, source } = entry;
    if (source) font ??= entry;
    if (typeof html !== 'string' || typeof pdf !== 'string') continue;
    if (source && source.index.raw.slice(source.start, source.end) !== html) continue;
    const key = entry.selection === true ? 'changed' : 'inconsistent';
    if (window.PdfSelectionDiff.comparisonIndex(entry).parts.some(part => part[key])) { notice = entry; break; }
  }
  if (notice ? !locator.textEnabled : !font || !model) return;
  if (!notice) request.kind = 'font';
  request.notice = notice || font;
  const source = model && request.notice.source;
  if (source) Object.assign(context, { source: source.index.source, version: source.index.version });
  const prepared = await (source && locator.reviewItems(context, candidateId || (!notice && source)));
  const item = prepared?.item || prepared?.selection;
  if (source && (!item || context.snapshot !== editor.document?.snapshot || editor.getSelection?.()?.toString() !== range)) return;
  dismissed = null;
  if (nativeEditor && item && (request.side === 'html' || request.notice.missing))
    host.showHover(review, context, item, prepared.items, source);
  if (nativeEditor && request.side === 'html') {
    if (!request.userSelection || (item && editor.splitView)) return;
    request.side = 'pdf';
  }
  if (!item) return host.showNotice({ title: pdfT`PDF 文字差异`, message: pdfT`文字不一致`, anchor: request.anchor,
    comparison: comparisonRows(request.notice, false, request.notice.missing, true), layout: presentation(context) });
  return openPrepared(provider, context, item, prepared);
}
function openPrepared(provider, { editor, model, pdf, snapshot, request }, item, { items, selection }) {
  request.snapshot = { items, selection, context: { model, pdf, ...snapshot } };
  return host.openForSelection(provider, editor, item.id, request);
}
function presentation(context, item) {
  const { editor, request, snapshot, documentModel } = context, reader = readerWindow();
  const source = editor?.getDomNode()?.ownerDocument.defaultView || window, split = source !== reader;
  if (split && request?.side !== 'pdf') return { side: 'html', switchable: true, switchLabel: pdfT`查看PDF`, host: source.ReplacementReview };
  const { container, eventBus, pdfDocument } = viewer(reader) || {}, locator = currentLocator(reader);
  const entry = item?.pdfSource, group = snapshot === documentModel?.snapshot && locator.reviewLists.get(item);
  const click = request && (!item || item.sourceStart === request.notice?.source?.start) ? request : {};
  const { anchorBox: box, anchorElement } = click;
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
function content({ items, context: { documentModel } }, item) {
  const locator = currentLocator(), edits = item?.options[0].edits, data = locator.reviewLists.get(items);
  return { message: item?.missing ? pdfT`OCR 层缺少相关文字。` : item?.font ? fontSummary(item.formats || [item]) :
      item ? pdfT`文字不一致` : items.length ? pdfT`已到末尾，可返回上一条。` : pdfT`没有可审阅的差异。`,
    edits: locator.reviewLists.get(item)?.edits, allEdits: data?.edits, all: data?.partial ? false : undefined,
    comparison: item?.font ? ['htmlFont', 'font'].map((field, i) => ({ label: i ? 'PDF' : 'HTML', parts: [{ text: fontSummary(item.formats, field) }] }))
      : comparisonRows(item?.comparison, !item?.selection, item?.missing, item?.selection),
    previewDecorations: item?.font || item?.missing ? item.previewDecorations ||= (data?.index || item.pdfSource?.index || locator.index)
      .sourceSegments(item.sourceStart, item.sourceEnd, true).map(({ start, end }) => ({ range: documentModel.rangeAt(start, end),
        options: { inlineClassName: item.missing ? 'mew-review-proposed' : 'mew-review-format', stickiness: 1 } })) : [],
    range: item?.range || (edits?.length ? documentModel.rangeAt(edits[0].start, edits.at(-1).end) : null),
    apply: !!edits?.length, advance: false, expanded: false };
}
const review = {
  compact: true, content, presentation,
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
    selection()?.showReviewPointer(editor, currentLocator().reviewLists.get(item)?.items || []);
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
    const editorId = !nativeEditor && editor.getId?.();
    const hover = nativeEditor ? item => host.hoverContent(review, context, item, data.items)
      : item => sourceHover(item, context.model, editorId && `${editorId}:${actionId}`);
    return sourceDecorations(data.index, data.items, locator.fontStyles, locator.textEnabled, hover, context.documentModel, !!enabled);
  });
  if (diffEnabled) selection(window)?.showReviewPointer(editor, data.items, data);
  if (registered || !editor.addAction) return;
  const action = editor.addAction({ id: actionId, label: pdfT`查看 PDF 差异`, async run(_, request) {
    const context = { editor, version: request.version, request: { side: 'pdf' } };
    const index = locator.prepareReview(context), span = request.selection;
    if (!index || context.model.uri.toString() !== request.model) return;
    const data = locator.completeReview({}, span && { ...span, source: { index, start: span.start, end: span.end } });
    const position = data.selection?.queueRange[0] ?? data.items.findIndex(item => item.id === request.id);
    const item = data.selection || data.items[position];
    if (!item) return;
    const owner = editor.getDomNode()?.ownerDocument.defaultView;
    if (request.save) {
      await locator.replacement({ item, items: data.items, position, context }, false).apply?.();
      return (nativeEditor ? editor : owner.mewWorkbench || owner.readerMonaco).save({ followPdf: false, model: context.model });
    }
    context.request.notice = { ...item.comparison, missing: item.missing, source: item.pdfSource };
    const result = item.font || data.selection ? data : locator.completeReview(context), selected = item.font ? item : result.selection;
    if (owner && owner !== window) owner.open('', window.name ||= `mew-review-${crypto.randomUUID()}`)?.focus();
    if (selected) return openPrepared(locator.reviewProvider, context, selected, result);
  } });
  editor.onDidDispose(() => action.dispose());
}
function setReviewEnabled(value, key, persist = true) {
  const api = selection(), locator = currentLocator(), text = key === 'text';
  if (text) locator.textEnabled = value;
  else locator.fontStyles = fontKeys.filter(name => key && name !== key ? locator.fontStyles.includes(name) : value);
  if (persist) for (const style of key ? [key] : fontKeys) api?.savePreference(`${style}Detection`, text ? value : !!value,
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
  window.PdfReviewProvider = {
    PdfLocator, get locator() { return currentLocator(); }, highlights, setFontEnabled: setReviewEnabled, openDifference,
    textItemBaseline: pdfTextBaseline, fontStyle: pdfFontStyle, sourceDecorations, fontSummary, comparisonRows, readPageText, readPageFonts, layerFonts,
    ...(!nativeEditor && { sourceHover }) };
  const unregister = ['text', ...fontKeys].map((key, i) => host.register({ ...review, id: reviewIds[i],
    label: [pdfT`PDF 文字差异审阅`, pdfT`PDF 斜体探测`, pdfT`PDF 粗体探测`][i], get locator() { return window.PdfReviewProvider.locator; },
    isEnabled: () => i ? currentLocator().fontStyles.includes(key) : currentLocator().textEnabled,
    setEnabled: value => i ? (readerWindow().PdfReviewProvider || window.PdfReviewProvider).setFontEnabled(value, key) : setReviewEnabled(value, key) }));
  for (const [id, label, setting, setEnabled, toggleOnly] of [
    ['pdf-selection', pdfT`PDF 差异高亮`, 'enabled', value => selection()?.setDiffHighlight(value), true],
    ['source-diff', pdfT`源码差异高亮`, 'sourceEnabled', value => selection()?.setDiffHighlight(value, 'source'), true],
    ['pdf-selection-sync', pdfT`PDF 与源码选区联动`, 'selectionEnabled', value => selection()?.setSelectionHighlight(value)]
  ]) unregister.push(host.register({ id, label, toggleOnly, setEnabled, isEnabled: () => selection()?.[setting] === true,
    available: () => { const api = selection(); return !!api && (setting === 'selectionEnabled' || api.selectionEnabled); } }));
  let previousPdf = viewer()?.pdfDocument, previousEnabled, previousFonts = currentLocator().fontStyles;
  const poll = !nativeEditor && setInterval(() => {
    const reader = readerWindow(), api = selection(reader), pdf = viewer(reader)?.pdfDocument, fonts = currentLocator(reader).fontStyles;
    const fontsChanged = previousFonts !== fonts;
    const state = `${api?.enabled}:${api?.sourceEnabled}:${api?.selectionEnabled}:${fonts}`;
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
