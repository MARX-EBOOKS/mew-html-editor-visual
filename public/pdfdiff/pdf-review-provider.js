'use strict';
// PDF page indexing, review presentation and editor integration.
const pdfT = globalThis.MewTranslate || String.raw;
const nativeEditor = !!window.PdfSelectionOptions?.nativeEditor;
const pages = new WeakMap(), reviewId = 'pdf-ocr';
function sourceDecorations(index, items, documentModel, hover, highlighted = true) {
  const marks = [];
  for (const item of items) {
    const { comparison, sourceStart, sourceEnd, font } = item, html = comparison?.html.trim();
    const start = !font && !html && /^\s/u.test(comparison.pdf) ? sourceEnd : sourceStart;
    const segments = index.sourceSegments(start, sourceEnd, font || !/[\r\n]/u.test(comparison.html) && !!(html || comparison.pdf.trim()));
    const collapsed = !font && segments.every(segment => segment.start === segment.end);
    const options = { description: font ? 'PDF font difference' : 'PDF OCR text difference', stickiness: 1, hoverMessage: hover?.(item) };
    if (collapsed) options.showIfCollapsed = true;
    if (!highlighted) options.inlineClassName = '';
    else if (collapsed) options.before = { content: '\u200b', inlineClassName: 'mew-ocr-diff-insert', inlineClassNameAffectsLetterSpacing: true };
    else options.inlineClassName = font ? 'mew-font-diff-text' : 'mew-ocr-diff-text';
    for (const { start, end } of segments) marks.push({ start, end, options, item });
  }
  return marks.sort((a, b) => (a.end - a.start) - (b.end - b.start)).map(({ start, end, options, item }) =>
    Object.defineProperty({ range: documentModel.rangeAt(start, end), options }, 'reviewItem', { value: item }));
}
function sourceHover(item, model, command, canSave = true) {
  const { html, pdf } = item.comparison || {};
  const request = { model: model.uri?.toString(), version: model.getVersionId?.(), id: item.id };
  if (item.selection) request.selection = { html, pdf, start: item.sourceStart, end: item.sourceEnd, missing: item.missing, showAll: item.showAll };
  const link = (label, data = request) => command ? `[${label}](command:${command}?${encodeURIComponent(JSON.stringify([data]))})` : label;
  const isTrusted = command ? { enabledCommands: [command] } : false;
  if (command && item.readOnly && !item.missing) return { value: link(pdfT`查看PDF`), isTrusted };
  const [original, target] = comparisonRows(item).map(({ parts }) => {
    let value = '', left = 120;
    for (let i = 0; i < parts.length; i++) {
      let { text, bold, italic } = parts[i];
      while (i + 1 < parts.length && parts[i + 1].bold === bold && parts[i + 1].italic === italic) text += parts[++i].text;
      if (text.length > left) text = text.slice(0, left) + '…';
      left -= text.length;
      const mark = (bold ? '**' : '') + (italic ? '*' : '');
      const escaped = JSON.stringify(text).slice(1, -1).replace(/[\\`*_{}\[\]()#+.!<>|~&-]/g, '\\$&');
      value += mark ? escaped.replace(/^(\s*)(\S.*?)(\s*)$/, '$1' + mark + '$2' + mark + '$3') : escaped;
      if (left <= 0) break;
    }
    return item.font || item.readOnly ? value : '"' + value + '"';
  });
  if (target === undefined && !item.missing) return { value: original, isTrusted: false };
  const label = link('PDF:');
  let value = `HTML: ${original}\n\n` + (item.missing ? `${label} ${pdfT`OCR 层缺少相关文字。`}` : `${label} ${target}`);
  if (canSave && command && !item.missing && !item.readOnly) value += '\n\n' + link(pdfT`替换&保存`, { ...request, save: true });
  return { value, isTrusted };
}
function fontSummary(runs) {
  const reasons = new Set();
  for (const { font, htmlFont } of runs) for (const key of window.PdfSelectionDiff.fontKeys) {
    if (typeof font[key] !== 'boolean' || font[key] === htmlFont[key]) continue;
    const label = key === 'italic' ? pdfT`斜体` : pdfT`粗体`;
    reasons.add(pdfT`${label}不一致`);
  }
  return [...reasons].join('；');
}
function comparisonRows(item) {
  if (!item) return [];
  const diff = item.comparison || item.pdfSource?.difference || (item.font ? { html: item.text, pdf: item.text } : item);
  if (typeof diff.html !== 'string' || typeof diff.pdf !== 'string') return [];
  const source = item.pdfSource || diff.source, target = item.pdfRange || diff.target;
  const version = target?.index?.fontVersion;
  if (item.rows && item.rowsVersion === version) return item.rows;
  const htmlOnly = item.readOnly && !item.showRaw || item.missing;
  const html = [], pdf = [], formats = source?.index?.formats;
  const runs = htmlOnly ? [] : target?.index?.fontRuns?.(target.start, target.end, false, source?.index) || [];
  const fonts = item.fontRanges || [];
  let face = 0, cursor = 0;
  const parts = diff.parts?.length ? diff.parts : [{ start: 0, end: diff.html.length, targetStart: 0, targetEnd: diff.pdf.length,
    html: diff.html, pdf: diff.pdf, changed: !item.missing && diff.html !== diff.pdf }];
  for (const part of parts) {
    let a = part.start, x = part.targetStart;
    do {
      const pos = (source?.start ?? 0) + a;
      while (fonts[cursor]?.sourceEnd <= pos) cursor++;
      const font = item.font ? item : fonts[cursor], active = item.font || font && font.sourceStart <= pos;
      const b = part.changed || !font || item.font ? part.end : Math.min(part.end, a + (active ? font.sourceEnd : font.sourceStart) - pos);
      const y = htmlOnly ? 0 : part.changed ? part.targetEnd : x + b - a;
      const changed = !!(active || part.changed && (item.showRaw !== false || item.missing));
      const range = source && { index: source.index, start: pos, end: pos + b - a };
      if (range && (part.candidateId || active)) range.candidateId = part.candidateId || font.id;
      const mapped = target && { index: target.index, start: target.start + x, end: target.start + y };
      const segment = { html: diff.html.slice(a, b), pdf: diff.pdf.slice(x, y), changed, source: range, target: mapped };
      function append(row, text, style) {
        row.push({ ...segment, text, bold: !!style?.bold, italic: !!style?.italic, vertical: style?.vertical });
      }
      do {
        const from = a, style = formats?.[source?.start + a] || item.htmlFont;
        do { if (a < b) a++; } while (a < b && (!formats || formats[source.start + a] === style));
        append(html, diff.html.slice(from, a), style);
      } while (a < b);
      if (!htmlOnly) do {
        const from = x, offset = target?.start ?? 0;
        while (runs[face]?.end <= offset + x) face++;
        const run = runs[face], style = run?.start <= offset + x ? run : undefined;
        x = run ? Math.min(y, (style ? run.end : run.start) - offset) : y;
        append(pdf, diff.pdf.slice(from, x), style || active && (font.pdfFont || font.font));
      } while (x < y);
    } while (a < part.end);
  }
  const rows = [{ label: 'HTML', parts: html }];
  if (!htmlOnly) rows.push({ label: 'PDF', parts: pdf });
  item.rowsVersion = version;
  return item.rows = rows;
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
    data.columnText = () => assemble(columnPassages(rows));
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
    return data.styles = fonts;
  }).catch(error => { delete data.fonts; throw error; });
}
function layerFonts(view, layer, refresh) {
  const page = view?.pdfPage, data = page && pageData(page);
  if (page?.getTextContent) data.layer ||= readPageText(page).then(text => {
    data.layer = { text };
    refresh();
  }).catch(() => { delete data.layer; });
  const text = data?.layer?.text, spans = new Map();
  if (text) for (const span of view._textHighlighter?.textDivs || layer.querySelectorAll('span[role="presentation"]')) {
    if (!span.textContent) continue;
    const item = data.items[spans.size];
    if (item?.str !== span.textContent) return;
    spans.set(item, span);
  }
  if (text && spans.size === data.items.length) return { text, spans, font: item => data.styles?.get(item.fontName) };
}
function groupEdits(item, documentModel, preview = false) {
  const { group, pdfSource: { index } } = item;
  if (!group) return [];
  if (!preview && group.edits) return group.edits;
  if (!item.fontRanges?.length && (preview || group.items.length === 1 && group.items[0] === item)) return item.options[0].edits;
  if (item.font && item.htmlFont && group.items.length > 1) return group.edits = index.fontEdits(group.items);
  const edits = preview ? item.options[0].edits : group.items.flatMap(member => item.selection && member.font ? [] : member.options[0].edits);
  const formats = preview ? item.fontRanges : group.formats;
  const result = formats?.length ? index.mergeFontEdits(edits, index.fontEdits(formats), documentModel) : edits;
  if (!preview) group.edits = result;
  return result;
}
class PdfLocator {
  documents = new WeakMap();
  textEnabled = true;
  fontStyles = [...window.PdfSelectionDiff.fontKeys];
  constructor(options = {}, environment = {}) {
    Object.assign(this, { environment, options, pdf: environment.getPdf?.() || {}, document: environment.document || window.document });
  }
  get model() { return this.editorDocument?.model; }
  prepareReview(context = {}) {
    const api = selection(), editor = api?.editor, model = editor?.getModel(), pdf = viewer()?.pdfDocument;
    if (!pdf || !model || api.selectionEnabled === false || context.signal?.aborted) return null;
    if (context.pdf && context.pdf !== pdf || context.editor && context.editor !== editor
      || context.model && context.model !== model) return null;
    if (context.version !== undefined ? context.version !== model.getVersionId?.()
      : context.source !== undefined && context.source !== model.getValue()) return null;
    const documentModel = editor.document;
    Object.assign(context, { pdf, editor, model, documentModel, snapshot: documentModel.snapshot });
    return this.editorSourceIndex(documentModel);
  }
  reviewItems(context = {}) {
    const { signal, source, request } = context;
    if (source === undefined) {
      if (selection()?.selectionEnabled === false) return { items: [] };
      this.editorSourceIndex(context.editor?.document);
      return this.completeReview(request?.candidateId);
    }
    const index = this.prepareReview(context);
    if (!index) return { items: [] };
    if (request?.snapshot && request.snapshot.items === index.prepared?.review?.items) return request.snapshot;
    const { pdf, snapshot } = context, pages = this.environment.getSourcePages?.();
    const ready = this.fontStyles.length ? this.indexFonts(pdf, index, signal, pages) : this.indexDocument(pdf, pages);
    return ready.then(full => full && snapshot === context.documentModel.snapshot && this.prepareReview(context) === index
      ? this.completeReview(request?.candidateId) : { items: [] });
  }
  completeReview(focus) {
    const data = this.index.getDifferences([], { text: this.textEnabled, fonts: this.fontStyles });
    return focus ? { ...data, item: data.items.find(candidate => candidate.id === focus) } : data;
  }
  selectionReview(notice = window.PdfSelection?.notice, explicit = false) {
    const data = this.completeReview(), { index, items } = data;
    if (!notice || notice.source?.index !== index) return data;
    const { source, review: cached } = notice;
    let { html, pdf, missing, target } = notice, { start, end } = source;
    if (index.raw.slice(start, end) !== html) return data;
    if (cached?.items === items && (!explicit || cached.selection.showAll || cached.selection.count)) return cached;
    const text = [], fontRanges = [];
    let first, last, textChanged = false;
    // Only text may expand. Fonts and missing passages keep the original bounds.
    for (const at of data.differencesIn(start, end)) {
      first ??= at; last = at;
      const item = items[at], { font, sourceStart, sourceEnd } = item;
      if (font) {
        if (source.start <= sourceStart && sourceEnd <= source.end) fontRanges.push(item);
        else fontRanges.push({ font, htmlFont: item.htmlFont, pdfFont: item.pdfFont, id: item.id,
          sourceStart: Math.max(source.start, sourceStart), sourceEnd: Math.min(source.end, sourceEnd) });
        continue;
      }
      text.push(item);
      if (item.missing) { missing = true; continue; }
      textChanged = true;
      if (item.comparison.pdf && item.comparison.html.length !== item.comparison.pdf.length) {
        start = Math.min(start, sourceStart);
        end = Math.max(end, sourceEnd);
      }
    }
    const showRaw = this.textEnabled && !missing && (textChanged || html !== pdf), showAll = explicit || notice.showAll;
    const count = text.length + fontRanges.length;
    if (!count && !showAll && !showRaw && !missing) return data;
    const { diffIndex, lowerBound, clippedChange, queueStart } = window.PdfSelectionDiff;
    if (missing) ({ start, end } = source);
    const expanded = start !== source.start || end !== source.end || textChanged && html === pdf && !missing;
    if (expanded) html = index.raw.slice(start, end);
    const changes = missing ? [] : text.map(item => clippedChange(item, start, end));
    const [change] = changes;
    const single = changes.length === 1 && change.start === 0 && change.end === html.length && text[0];
    if (single) {
      pdf = change.raw;
      target = single.pdfRange ?? target;
      if (single.pdfRange && pdf && html.length < single.comparison.html.length) {
        const from = target.start + start - single.sourceStart;
        target = { index: target.index, start: from, end: from + pdf.length };
      }
    } else if (!missing && (!target || expanded)) {
      const page = index.prepared?.full || text[0]?.pdfRange?.index || fontRanges[0]?.pdfRange?.index;
      const hit = page && index.range(page, start, end, false, undefined, true);
      if (hit) {
        target = { index: page, start: hit.start, end: hit.end };
        if (expanded) pdf = page.raw.slice(hit.start, hit.end);
      }
    }
    // Translate page-local notices only when no group range already supplies the answer.
    const view = index.connections.get(target?.index);
    if (view?.entry) target = { index: view.full, start: view.entry.start + target.start, end: view.entry.start + target.end };
    const comparison = new diffIndex(html, missing ? '' : pdf).selection({ index, start, end }, target, missing ? text : changes, !!missing);
    first ??= lowerBound(items, start, queueStart);
    const selection = { sourceStart: start, sourceEnd: end, selection: true, changes, textChanged,
      queueRange: [first, last ?? first], showAll, comparison, fontRanges, missing, count,
      readOnly: !!missing || !count, showRaw, pdfRange: target };
    const [font] = fontRanges;
    if (count === 1 && font?.group && font.sourceStart === start && font.sourceEnd === end) selection.id = font.id;
    index.reviewItem(selection);
    const result = { ...data, item: selection, selection };
    Object.defineProperty(notice, 'review', { value: result, configurable: true });
    if (selection.readOnly) return result;
    const members = [];
    const member = sourceStart => index.reviewItem({ sourceStart, sourceEnd: sourceStart + html.length, changes, comparison });
    if (!changes.length) members.push(selection);
    else if (single) {
      const offset = start - single.sourceStart, reuse = !offset && end === single.sourceEnd && change.pdf === change.raw;
      for (const item of single.group.items)
        members.push(item === single ? selection : reuse ? item : member(item.sourceStart + offset));
    } else {
      // Raw hits and text changes are both in source order. Advance once, including edge insertions.
      const ordered = index.items;
      let first = 0;
      for (const at of index.matchPositions(html, { text: index.raw })) {
        if (at === start) { members.push(selection); continue; }
        while (ordered[first]?.sourceEnd < at) first++;
        const to = at + html.length, hits = index.differencesIn(at, to, first);
        const matches = changes.every(expected => {
          const item = ordered[hits.next().value];
          const part = item && !item.missing && clippedChange(item, at, to);
          return part && part.start === expected.start && part.end === expected.end && part.raw === expected.raw;
        });
        if (matches && hits.next().done) members.push(member(at));
      }
    }
    // Full ranges share their batch. A clipped range applies only to the selection.
    const formats = fontRanges.length < 2 ? font?.group?.items ?? fontRanges
      : [...new Set(fontRanges.map(range => range.group?.items ?? range))].flat();
    for (const format of formats) if (format.sourceStart !== start || format.sourceEnd !== end) {
      index.candidateEntry(format);
      members.push(format);
    }
    Object.defineProperty(selection, 'group', { value: { items: members, formats } });
    return result;
  }
  replacement({ item, items, position, context: { editor, documentModel } }) {
    const { group, pdfSource: { index } } = item;
    const offset = index.starts[item.sourceStart] ?? index.source.length;
    if (index !== this.editorSourceIndex(documentModel) || item.readOnly || item.missing) return { offset };
    const edits = documentModel.validateEdits(groupEdits(item, documentModel));
    let next = (item.queueRange?.[1] ?? position ?? items.length - 1) + 1;
    // Text members are ordered and precede any extra format marks.
    let cursor = 0;
    for (; next < items.length; next++) {
      const row = items[next];
      if (row.group === group || row.font && group.formats?.includes(row)) continue;
      if (!item.selection || row.font) break;
      while (group.items[cursor]?.sourceEnd < row.sourceEnd) cursor++;
      const match = group.items[cursor];
      if (!match || match.font || match.sourceStart > row.sourceStart) break;
    }
    // If a format starts before the active change, keep it reachable on refresh.
    let resume = Math.min(offset, index.starts[items[next]?.sourceStart] ?? offset);
    const before = resume;
    for (const { start, end, text } of edits) {
      if (end > before) break;
      resume += text.length - (end - start);
    }
    return { position: next, offset: resume, apply: () => documentModel.applyEdits(edits, { editor }) };
  }
  editorSourceIndex(documentModel = this.editorDocument) {
    const pdf = this.environment.getPdf?.() || this.pdf, sourcePageKey = this.environment.getSourcePages?.()?.join(',');
    const previous = this.index, parsed = documentModel.parse(this.document);
    this.editorDocument = documentModel;
    this.pdf = pdf;
    const cached = parsed.pdfIndexes?.get(pdf);
    const valid = cached && cached.version === parsed.version && cached.sourcePageKey === sourcePageKey;
    if ((!valid || cached !== previous) && window.PdfSelection?.locator === this) window.PdfSelection.notice = null;
    if (valid) return this.index = cached;
    const index = this.index = new window.PdfSelectionDiff.PdfConnections(this, parsed);
    index.sourcePageKey = sourcePageKey;
    if (previous?.model === parsed.model && previous?.pdf === pdf && previous.sourcePageKey === sourcePageKey) index.inherit(previous);
    (parsed.pdfIndexes ??= new WeakMap()).set(pdf, index);
    return index;
  }
  findLocations(pdf, entries, visibleOnly = false, visible) {
    const { lowerBound, missingAt, pageRange } = window.PdfSelectionDiff, scope = this.environment.getSourcePages?.(), full = this.getDocumentIndex(pdf, scope);
    const locations = [];
    let search, data;
    for (const entry of entries) {
      const { index: source, pdfRange, start, end, marked } = entry, page = pdfRange?.index;
      // A prepared candidate already identifies the page, even when its text layer is offscreen.
      if (page?.pages || page?.number != null || page?.sourcePages?.length) { add(entry, page, pdfRange); continue; }
      if (!source) { add(entry, full, !visibleOnly && full?.search(entry)); continue; }
      visible ??= this.environment.getVisiblePages?.() || [];
      if (page && visible.some(view => view.index === page)) { add(entry, page, pdfRange); continue; }
      search ??= [full, ...visible.map(view => view.index)].filter(Boolean);
      if (data?.index !== source) data = source.getDifferences(search, { mappingOnly: true });
      const missing = data.items.missing ?? [];
      const absent = this.textEnabled && missing.length > 0 && (marked || start < end) && missingAt(missing, start, end);
      let fragments;
      if (start < end && (marked || !absent)) {
        const parts = full && data.passages?.filter(pair => pair.start < end && pair.end > start);
        const split = marked || visibleOnly || parts?.some(({ targetStart }, i) => i && (parts[i - 1].targetStart > targetStart
          || /\S/u.test(full.raw.slice(parts[i - 1].targetEnd, targetStart))));
        const pairs = parts?.length ? parts : data.connections;
        if (split && pairs?.length && !pairs.some(pair => pair.start <= start && pair.end >= end)) {
          const groups = this.textEnabled && !absent ? [pairs] : [pairs, missing];
          for (const group of groups) for (const range of group) {
            const a = Math.max(start, range.sourceStart ?? range.start), b = Math.min(end, range.sourceEnd ?? range.end);
            if (a < b) (fragments ??= []).push(source.entry(a, b, marked));
          }
        }
      }
      for (const part of fragments?.sort((a, b) => a.start - b.start) ?? [entry]) {
        const gap = fragments && absent ? missingAt(missing, part.start, part.end) : absent;
        if (gap) { add(part, full, full?.pages && gap.comparison.anchor, gap); continue; }
        let index, hit;
        for (const target of search) {
          if (full && source.connections.get(target)?.entry) continue;
          const found = source.range(target, part.start, part.end, false, undefined, marked || part.start === part.end);
          if (!found || hit && found.approximate) continue;
          hit = found; index = target;
          if (!hit.approximate) break;
        }
        add(part, index, hit);
      }
    }
    if (visibleOnly || full || locations.every(hit => hit.targets.length && !hit.approximate)) return locations;
    return this.indexDocument(pdf, scope).then(index => index ? this.findLocations(pdf, entries) : locations);

    function add(entry, index, hit, absent) {
      const { index: source, marked, pdfRange } = entry, targets = [];
      if (!hit && !absent) return locations.push({ entry, targets, queries: source ? [] : [entry.text] });
      const single = absent && (marked || entry.start >= absent.sourceStart && entry.end <= absent.sourceEnd);
      const { start, end } = single ? absent.pdfSource : entry;
      const span = source && { index: source, start, end };
      if (span && marked && entry.id) span.candidateId = single ? absent.id : entry.id;
      const counterpart = hit ? index.raw.slice(hit.start, hit.end) : '';
      const difference = absent ? source.missingText(span) : entry.difference
        || (hit.approximate || entry.text !== counterpart ? { html: entry.text, pdf: counterpart } : null);
      const pages = !hit ? visible : index.pages || [{ number: index.number ?? index.sourcePages?.[0] ?? visible?.find(view => view.index === index)?.number,
        start: 0, end: index.raw.length, parts: index.parts }];
      const from = hit && index.pages ? lowerBound(pages, hit.start, page => page.end) : 0;
      for (let at = from; at < pages.length; at++) {
        const page = pages[at];
        if (hit && page.start > hit.end) break;
        const range = hit ? pageRange(hit, page) : page.index?.raw.trim() && source.missingRange(page.index, start, end, absent.comparison);
        if (!range) continue;
        const offset = page.start ?? 0, a = range.start + offset, b = range.end + offset;
        const whole = absent || a === hit.start && b === hit.end;
        const back = marked || whole ? span : source?.range(index, a, b, true, hit.connection);
        targets.push({ pageNumber: page.number, range, marked: !!absent || marked, difference,
          item: hit && page.parts?.[lowerBound(page.parts, absent ? hit.start : a + 1, part => part.end)]?.item,
          text: whole ? counterpart : index.raw.slice(a, b), pageText: absent ? undefined : index.raw.slice(page.start, page.end),
          ...(!source && { before: index.raw.slice(Math.max(page.start, a - 160), a), after: index.raw.slice(b, Math.min(page.end, b + 160)) }),
          ...(difference && span && { source: span }), ...(back && { index: source, start: back.start, end: back.end }) });
      }
      const notice = single && !targets.length && entry.start < entry.end && !entry.id
        ? { ...source.missingText(entry), source: { index: source, start: entry.start, end: entry.end } }
        : (absent || marked) && difference && { ...difference, source: span, ...(pdfRange && { target: pdfRange }) };
      locations.push({ entry, targets, notice, ...(absent ? { queries: [] } : { approximate: hit.approximate }) });
    }
  }
  reviewAnchors(entries, pdf = this.pdf, focus = entries[0]) {
    const anchors = new Map(), visible = entries.length && this.environment.getVisiblePages?.();
    if (!visible?.length) return anchors;
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    for (const { index } of visible) {
      if (!index?.layer?.isConnected) continue;
      const div = index.layer.closest('.page') || index.layer;
      const painted = highlights.getHighlight(div, true);
      for (const { source, box } of painted?.notices || []) {
        const entry = byId.get(source?.candidateId);
        if (entry && entry.index === source.index) add(entry, div, box);
      }
    }
    if (focus && !anchors.has(focus)) {
      for (const { targets } of this.findLocations(pdf, [focus], true, visible)) for (const target of targets) {
        const index = visible.find(page => page.number === target.pageNumber)?.index;
        if (!index?.layer?.isConnected) continue;
        const div = index.layer.closest('.page') || index.layer, { hits, focusHit } = index.locateLayer([], [target]);
        add(focus, div, highlights.measureHighlights(div, index, hits, focusHit).notices[0]?.box);
        if (anchors.has(focus)) return anchors;
      }
    }
    return anchors;
    function add(entry, div, box) {
      if (!box || anchors.has(entry)) return;
      const page = div.getBoundingClientRect(), sx = page.width / div.offsetWidth, sy = page.height / div.offsetHeight;
      const top = page.top + div.clientTop * sy;
      anchors.set(entry, { top: top + box.y * div.clientHeight * sy, bottom: top + (box.y + box.h) * div.clientHeight * sy,
        left: page.left + div.clientLeft * sx + box.x * div.clientWidth * sx + (box.caret ? 2 : 0) });
    }
  }
  async indexDocument(pdf, numbers, source) {
    numbers = numbers ? [...numbers] : undefined;
    const documents = this.documents.get(pdf) || this.documents.set(pdf, new Map()).get(pdf);
    const key = numbers ? `pages:${numbers.join(',')}` : '';
    if (numbers) source ??= this.environment.getSourceIndex?.();
    const previous = documents.get(key);
    if (previous?.task && (!source?.model || previous.model === source.model)) return previous.task;
    const { PdfConnections, normalized, significantText, shiftRanges } = window.PdfSelectionDiff, { environment } = this;
    const index = new PdfConnections(this, { pdf, model: source?.model, sourcePages: numbers, raw: '', pages: [], normalized: null });
    documents.set(key, index);
    return index.task = Promise.resolve().then(async () => {
      let sourceLength;
      for (const number of numbers || Array.from({ length: pdf.numPages }, (_, i) => i + 1)) {
        if (!environment.isCurrent(pdf)) return null;
        await environment.waitForIdle(pdf);
        if (!environment.isCurrent(pdf)) return null;
        const page = await pdf.getPage(number), ordinary = await readPageText(page);
        if (!environment.isCurrent(pdf)) return null;
        const data = pageData(page);
        if (source && data.columnText) { data.columns = data.columnText(); delete data.columnText; }
        const columns = source && data.columns;
        const limit = columns ? Math.min(sourceLength ??= significantText(source.raw).length, significantText(ordinary.raw).length) : 0;
        let content = ordinary, best = 0;
        for (const layout of [ordinary, columns]) {
          if (best >= limit) break;
          const target = new PdfConnections(source, { ...layout, sourcePages: [number] });
          source.connect(target);
          const matched = new Set();
          for (const pair of source.targetConnections(target)) for (const part of pair.parts) {
            if (part.changed) continue;
            for (const hit of part.html.matchAll(/[^\s\-\u00ad\u2010\u2011]/g)) matched.add(pair.start + part.start + hit.index);
          }
          if (matched.size > best) { best = matched.size; content = layout; }
        }
        const start = index.raw.length, { horizontal, raw, parts, breaks } = content;
        index.pages.push({ number, start, end: start + raw.length, horizontal, columnText: horizontal ? content : undefined,
          pdfPage: parts.length ? page : undefined, parts: shiftRanges(parts, start), breaks: breaks.map(at => start + at) });
        index.raw += raw + '\n';
      }
      index.normalized = normalized(index.raw);
      if (documents.get(key) !== index || !environment.isCurrent(pdf)) return null;
      environment.onIndexed?.();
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
    source?.connect();
    const { environment } = this, ranges = source?.targetConnections(index, 'byTarget') || [];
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
let host, highlights, localLocator;
const actionId = 'mew.pdf-difference';
function readerWindow() {
  try {
    const peer = window.opener;
    return !window.ReaderUI?.getPdfViewer && peer && !peer.closed && peer.ReaderUI?.getPdfViewer ? peer : window;
  } catch { return window; }
}
function selection(reader = readerWindow()) { return reader.PdfSelection || window.PdfSelection; }
function viewer(reader = readerWindow()) { return reader.ReaderUI?.getPdfViewer?.() || selection(reader)?.viewer; }
function currentLocator(reader = readerWindow()) {
  return selection(reader)?.locator || (reader !== window && reader.PdfReviewProvider?.locator)
    || (localLocator ??= new PdfLocator({}, { document, getPdf: () => viewer()?.pdfDocument }));
}
function onDifference({ detail }) {
  const { editor, side } = detail, owner = editor?.getDomNode()?.ownerDocument.defaultView;
  return side !== 'pdf' && owner?.PdfReviewProvider && owner !== window && !host.isOpenFor(reviewId, editor)
    ? owner.PdfReviewProvider.openDifference(detail) : openDifference(detail);
}
function reviewRequest(context, notice, explicit = false) {
  const locator = currentLocator(), index = locator.prepareReview(context), { request } = context;
  if (!index) return;
  const api = selection(), span = request.selection;
  if (span) {
    const current = api.notice;
    notice = current?.source.index === index && current.source.start === span.start && current.source.end === span.end
      && current.pdf === span.pdf ? current : { ...span, source: { index, start: span.start, end: span.end } };
  }
  if (notice) {
    const { source, target } = notice, html = index.raw.slice(source.start, source.end);
    if (source.index !== index || (notice.html ??= html) !== html) return;
    notice.pdf ??= target ? target.index.raw.slice(target.start, target.end) : html;
    if (request.candidateId === undefined) request.candidateId = source.candidateId;
    notice.showAll = api.allSelectionPopups && !!html && !request.candidateId;
    api.notice = request.notice = notice;
  }
  const data = request.candidateId ? locator.completeReview(request.candidateId) : locator.selectionReview(request.notice, explicit);
  if (!data.item) return;
  request.notice ??= { source: data.item.pdfSource };
  request.snapshot = { items: data.items, selection: data.selection, context: { model: context.model, pdf: context.pdf, ...context.snapshot } };
  return data;
}
async function openDifference({ editor, model, pdf, notices, ...request }) {
  const notice = request.notice ?? notices?.find(entry => entry.source);
  if (!notice?.source || !pdf) return;
  const context = { editor, model, pdf, request }, range = editor?.getSelection?.()?.toString();
  const data = await reviewRequest(context, notice);
  if (!data || selection()?.notice !== notice || context.snapshot !== editor.document?.snapshot
    || pdf !== viewer()?.pdfDocument || editor.getSelection?.()?.toString() !== range) return;
  const { item, items } = data;
  if (nativeEditor && request.side === 'html') return host.showHover(review, context, item, items);
  return host.openForSelection(reviewId, editor, item.id, request);
}
function noticeAnchor({ box, anchorElement } = {}) {
  if (!box || !anchorElement?.isConnected) return;
  const { left, top, width, height } = anchorElement.getBoundingClientRect();
  return { left: left + box.x * width, top: top + box.y * height, bottom: top + (box.y + box.h) * height };
}
function presentation(context, item) {
  const { editor, request, snapshot, documentModel } = context, reader = readerWindow();
  const source = editor?.getDomNode()?.ownerDocument.defaultView || window, split = source !== reader;
  if (split && request?.side !== 'pdf') return { side: 'html', switchable: true, switchLabel: pdfT`查看PDF`, host: source.ReplacementReview };
  const { container, eventBus, pdfDocument } = viewer(reader) || {}, locator = currentLocator(reader);
  const entry = item?.pdfSource, group = snapshot === documentModel?.snapshot ? item?.group : null;
  const click = request && (!item || item.sourceStart === request.notice?.source?.start) ? request : {};
  let anchor = noticeAnchor(click.notice) || click.anchor;
  const entries = group?.items.map(value => value.pdfSource) ?? (entry ? [entry] : []);
  const anchors = locator.reviewAnchors(entries, pdfDocument, anchor ? null : entry);
  anchor ||= anchors.get(entry) || null;
  anchors.delete(entry);
  return { side: 'pdf', switchable: split, switchLabel: pdfT`查看HTML`, host: reader.ReplacementReview,
    container, eventBus, anchor, highlights: anchor ? [anchor, ...anchors.values()] : [...anchors.values()] };
}
function content({ items, context: { documentModel } }, item) {
  if (!item) return { message: items.length ? pdfT`已到末尾，可返回上一条。` : pdfT`没有可审阅的差异。`,
    apply: false, advance: false, expanded: false, all: false };
  const { font, missing, readOnly, sourceStart, sourceEnd, group } = item;
  const runs = font ? [item] : item.fontRanges;
  let message = [missing && pdfT`OCR 层缺少相关文字。`, (item.textChanged ?? (!font && !missing)) && pdfT`文字不一致`,
    runs?.length && fontSummary(runs)].filter(Boolean).join('；');
  if (item.count) message = pdfT`选区有 ${item.count} 处差异` + '\n' + message;
  return { title: item.selection ? pdfT`选区对照` : undefined, readOnly, message,
    comparison: comparisonRows(item),
    range: documentModel?.rangeAt(sourceStart, sourceEnd, true),
    get previewDecorations() {
      const ranges = missing ? [item] : runs || [];
      return ranges.flatMap(run => item.pdfSource.index.sourceSegments(run.sourceStart, run.sourceEnd, true).map(({ start, end }) =>
        ({ range: documentModel.rangeAt(start, end), options: { inlineClassName: missing ? 'mew-review-proposed' : 'mew-review-format', stickiness: 1 } })));
    },
    get edits() { return groupEdits(item, documentModel); },
    get previewEdits() { return groupEdits(item, documentModel, true); },
    apply: !missing && !readOnly && !!group, all: false, advance: false, expanded: false };
}
const review = {
  id: reviewId, label: pdfT`PDF 校对`, compact: true, content, presentation,
  get locator() { return currentLocator(); },
  menuRequest(editor, explicit = false) {
    const notice = selection()?.notice, request = { side: 'pdf' };
    if (!notice || !explicit && notice.source.candidateId) return;
    if (explicit) request.candidateId = null;
    if (reviewRequest({ editor, request }, notice, true)) return request;
  },
  apply(state) { return currentLocator().replacement(state); },
  isCurrent: context => !!currentLocator().prepareReview({ ...context }),
  available: editor => selection()?.selectionEnabled !== false && (!editor || !!currentLocator().prepareReview({ editor })),
  containsSelection(item, request) {
    const source = request?.notice?.source;
    return source && item && (item.font ? item.sourceStart < source.end && item.sourceEnd > source.start
      : item.sourceStart === source.start && item.sourceEnd === source.end);
  },
  selectComparison({ editor, documentModel, model, pdf, request }, part) {
    const { source } = part;
    editor.setSelection(documentModel.rangeAt(source.start, source.end, true));
    return openDifference({ editor, model, pdf, side: request?.side, notice: part, comparisonClick: true });
  },
  onSelect(item, context, items, previewEnabled = false) {
    const { editor, documentModel, request } = context;
    context.comparisonMark?.clear();
    if (request?.comparisonClick) {
      context.comparisonMark ??= editor.createDecorationsCollection();
      context.comparisonMark.set(sourceDecorations(request.notice.source.index, [item], documentModel));
    }
    editor.getDomNode()?.classList.toggle('mew-review-preview', previewEnabled);
    if (!item.readOnly || item.showRaw) selection()?.showReviewPointer(editor, item.group?.items || [item], undefined, item);
  },
  onClose({ editor, comparisonMark }, dismiss) {
    const api = selection();
    if (dismiss && api) api.dismissed = api.interactionId;
    comparisonMark?.clear();
    editor.getDomNode()?.classList.remove('mew-review-preview');
    api?.clearReviewPointer(editor);
  }
};
function suggestions(data) {
  if (data.plans) return data.plans;
  const plans = [];
  for (const item of data.items) if (!item.missing) {
    const option = item.options[0];
    if (item.font) option.title = pdfT`替换格式：${item.text}（${fontSummary([item])}）`;
    else option.label = pdfT`替换`;
    plans.push(option);
  }
  return data.plans = plans;
}
function onSources(editor, pdf, enabled, diffEnabled) {
  const locator = currentLocator(window), context = { editor, pdf };
  if (!editor?.createDecorationsCollection || !locator.prepareReview(context)) return;
  const data = locator.completeReview(), registered = editor.getAction?.(actionId);
  const state = data.index.prepared, full = state?.full;
  if (locator.fontStyles.length && full?.pages?.some(page => page.pdfPage) && !state.requestedFonts) {
    state.requestedFonts = true;
    const version = full.fontVersion;
    void locator.indexFonts(pdf, data.index, null, full.sourcePages).then(result => {
      if (result && version !== result.fontVersion && locator.index === data.index) selection(window)?.refresh();
    }).catch(error => { state.requestedFonts = false; console.warn('[PDF fonts]', error); });
  }
  if (nativeEditor || !registered) host.bindSuggestions(editor,
    registered ? undefined : model => locator.prepareReview({ editor, model }) ? suggestions(locator.completeReview()) : [],
    nativeEditor ? suggestions(data) : undefined);
  const canSave = !editor.getDomNode?.()?.ownerDocument?.defaultView?.MEWBackend?.issueMode;
  highlights.updateSource(editor, [data, enabled], () => {
    const editorId = editor.getId?.(), hover = item => sourceHover(item, context.model, editorId && `${editorId}:${actionId}`, canSave);
    return sourceDecorations(data.index, data.items, context.documentModel, hover, !!enabled);
  });
  if (diffEnabled) selection(window)?.showReviewPointer(editor, data.items, data);
  if (registered || !editor.addAction) return;
  const action = editor.addAction({ id: actionId, label: pdfT`查看 PDF 差异`, async run(_, request) {
    const owner = editor.getDomNode?.()?.ownerDocument.defaultView;
    const model = editor.getModel();
    if (request && (model?.uri.toString() !== request.model || model.getVersionId() !== request.version)) return false;
    if (!request || request.range) {
      if (request && !editor.getSelection().equalsRange(request.range)) return false;
      const sourceHost = owner?.ReplacementReview;
      if (sourceHost?.switchSide?.(editor, selection()?.notice)) return true;
      const prepared = review.menuRequest(editor, true);
      if (!prepared) return false;
      await host.openForSelection(reviewId, editor, prepared.candidateId || prepared.snapshot.selection?.id, prepared);
      sourceHost?.switchSide?.(editor, prepared.notice);
      return true;
    }
    const context = { editor, model, request: { side: 'pdf', selection: request.selection, candidateId: request.selection ? null : request.id } };
    const data = reviewRequest(context, null, true);
    if (!data) return;
    const { item, items } = data;
    if (canSave && request.save && !item.readOnly && !item.missing) {
      await locator.replacement({ item, items, context }).apply?.();
      return (nativeEditor ? editor : owner.mewWorkbench || owner.readerMonaco).save({ followPdf: false, model });
    }
    if (owner && owner !== window) owner.open('', window.name ||= `mew-review-${crypto.randomUUID()}`)?.focus();
    return host.openForSelection(reviewId, editor, item.id, context.request);
  } });
  editor.onDidDispose(() => action.dispose());
}
function refreshReview(invalidate = false) {
  const api = selection(), owner = api?.editor?.getDomNode?.()?.ownerDocument.defaultView;
  if (nativeEditor && api?.selectionEnabled === false && api.editor) host.bindSuggestions(api.editor, undefined, []);
  for (const target of new Set([host, owner?.ReplacementReview, readerWindow().ReplacementReview])) {
    if (api?.selectionEnabled === false && target?.isOpenFor?.(reviewId, api.editor)) target.close();
    else if (invalidate) target?.invalidate?.(reviewId);
    target?.refreshMenu?.();
  }
}
window.PdfReviewReady = (async () => {
  if (!window.MewEditorCore?.DocumentModel) await import('../editor-core.js');
  if (!window.PdfSelectionDiff?.PdfConnections) await import('./pdf-connection.js');
  if (!window.ReplacementReview || !window.ReviewHighlights) await import('./replacement-review.js');
  host = window.ReplacementReview;
  highlights = window.ReviewHighlights.create({ document, classes: {
    selection: 'mew-pdf-selection-highlight', pointer: 'mew-pdf-review-pointer', caret: 'mew-pdf-selection-caret', missing: 'mew-pdf-missing-caret' } });
  window.addEventListener('pdf-selection-difference', onDifference);
  window.PdfReviewProvider = { PdfLocator, get locator() { return currentLocator(); }, highlights, refreshReview, onSources, openDifference, noticeAnchor,
    textItemBaseline: pdfTextBaseline, fontStyle: pdfFontStyle, sourceDecorations, sourceHover, fontSummary, comparisonRows, readPageText, readPageFonts, layerFonts };
  const unregister = [host.register(review)];
  for (const [id, label, enabled, set] of [
    ['pdf-selection-sync', pdfT`PDF 校对`, api => api.selectionEnabled, (api, value) => api.setSelectionHighlight(value)],
    ['pdf-text', pdfT`PDF 文字差异审阅`, api => api.locator.textEnabled, (api, value) => api.setDetection('text', value)],
    ['pdf-font', pdfT`PDF 斜体探测`, api => api.locator.fontStyles.includes('italic'), (api, value) => api.setDetection('italic', value)],
    ['pdf-bold', pdfT`PDF 粗体探测`, api => api.locator.fontStyles.includes('bold'), (api, value) => api.setDetection('bold', value)],
    ['pdf-all-selections', pdfT`选取时默认弹窗`, api => api.allSelectionPopups, (api, value) => api.setAllSelectionPopups(value)],
    ['pdf-selection', pdfT`PDF 差异高亮`, api => api.enabled, (api, value) => api.setDiffHighlight(value)],
    ['source-diff', pdfT`源码差异高亮`, api => api.sourceEnabled, (api, value) => api.setDiffHighlight(value, 'source')]
  ]) unregister.push(host.register({ id, label, toggleOnly: true, setEnabled: value => set(selection(), value),
    isEnabled: () => !!selection() && enabled(selection()),
    available: () => !!selection() && (id === 'pdf-selection-sync' || selection().selectionEnabled) }));
  window.addEventListener('pagehide', () => {
    window.removeEventListener('pdf-selection-difference', onDifference);
    highlights.dispose();
    unregister.forEach(dispose => dispose());
  }, { once: true });
  return window.PdfReviewProvider;
})();
