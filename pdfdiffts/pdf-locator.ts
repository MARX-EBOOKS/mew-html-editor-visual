import { viewer, selection } from './pdf-reader.js';
import type { PdfReviewOptions, PdfReviewEnvironment, PdfReviewContext, PdfReviewGroup, PdfReviewData } from './review-model.js';
import type { Comparison, FontKey, IndexedRange, PageText, ReviewItem } from './model.js';
import type { PdfConnections } from './pdf-connection.js';
import type { diffIndex } from './pdf-selection-diff.js';
import { fontKeys, fontSummary, reviewIds } from './review-presentation.js';
import { PdfPageData } from './pdf-page.js';

const wordBefore = /(?<=([\p{L}\p{M}\p{N}_'’-]+))/uy, wordAfter = /^[\p{L}\p{M}\p{N}_'’-]+/u;

function collectReviewEdits(group: PdfReviewData, item: ReviewItem) {
  group.entries.push(item.pdfSource);
  group.edits.push(...item.options[0].edits);
}
// Count confirmed text once, even if two connections overlap.
function matchedLetters(source: PdfConnections, layout: PageText, number: number) {
  const target = new window.PdfSelectionDiff.PdfConnections(source, { ...layout, sourcePages: [number] });
  source.connect(target);
  const matched: [number, number][] = [];
  for (const connection of source.targetConnections(target))
    for (const part of source.compare(connection, true)?.parts || [])
      if (!part.changed) matched.push([connection.start + part.start, connection.start + part.end]);
  let score = 0, edge = 0;
  for (const [start, end] of matched.sort((a, b) => a[0] - b[0])) {
    if (end <= edge) continue;
    score += source.raw.slice(Math.max(edge, start), end).replace(/[\s\-\u00ad\u2010\u2011]/gu, '').length;
    edge = end;
  }
  return score;
}
class PdfLocator {
  declare environment: PdfReviewEnvironment;
  declare options: PdfReviewOptions;
  declare document: Document;
  declare pdf: PdfConnections['pdf'];
  declare index: PdfConnections;
  declare editorDocument: any;
  declare review?: PdfReviewData;
  documents = new WeakMap<object, Map<string, PdfConnections>>();
  comparisons = new WeakMap<object, WeakMap<object, PdfConnections>>();
  reviewLists = new WeakMap<object, PdfReviewData>();
  textEnabled = true;
  fontStyles = [...fontKeys];
  constructor(options: PdfReviewOptions = {}, environment: PdfReviewEnvironment = {}) {
    Object.assign(this, { environment, options, pdf: environment.getPdf?.() || {}, document: environment.document || window.document });
  }
  get model() { return this.editorDocument?.model; }
  overlapsDifference({ sourceStart, sourceEnd }, start, end) {
    return sourceStart === sourceEnd ? sourceStart >= start && sourceStart <= end : sourceStart < end && sourceEnd > start;
  }
  prepareReview(context: PdfReviewContext = {}) {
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
  reviewItems(context: PdfReviewContext = {}, focus?: string | IndexedRange) {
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
      const { range, edits, ...metadata } = item.options[0];
      if (start < suffix || previous.starts[start] < oldEnd || edits[0]?.start < oldEnd
        || start === end && start === raw.oldEnd && delta > 0) continue;
      items.push({ ...item, id: undefined, sourceStart: start + delta, sourceEnd: end + delta,
        reviewStart: reviewStart === undefined ? undefined : reviewStart + delta,
        pdfSource: undefined, range: undefined, previewDecorations: undefined, options: [{ ...metadata, edits: shiftRanges(edits, sourceDelta) }] });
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
  completeReview(context: PdfReviewContext = {}, notice: Comparison = context.request?.candidateId ? null : context.request?.notice, focus?: string | IndexedRange): PdfReviewData | Promise<PdfReviewData> {
    const { index, model, textEnabled } = this, { source } = context, span = notice?.source;
    if (source !== undefined && span?.index !== index) {
      const version = context.version ?? model.getVersionId?.(), pages = this.environment.getSourcePages?.();
      const prepared = this.fontStyles.length ? this.indexFonts(this.pdf, index, context.signal, pages) : this.indexDocument(this.pdf, pages);
      return prepared.then(full => full && source === model.getValue() && this.prepareReview({ ...context, source: undefined, version }) && this.index === index
        ? this.completeReview({}, notice, focus) : { items: [] });
    }
    const shared = index.getDifferences(), review = this.currentReview;
    const data = review?.shared === shared ? review : this.review = this.cacheReview(
      { model, enabled: textEnabled, fontKey: this.fontStyles.join(','), shared, partial: false }, { text: textEnabled });
    if (typeof focus === 'string') {
      const item = data.items.find(item => item.id === focus);
      return item ? { items: data.items, item } : data;
    }
    const { lowerBound, comparisonIndex } = window.PdfSelectionDiff, { html, missing } = notice || {};
    const selected = !focus && this.reviewLists.get(notice);
    if (selected && selected.items === data.items && selected.index === index) return selected;
    if (!focus && (!textEnabled || span?.index !== index || index.raw.slice(span.start, span.end) !== html)) return data;
    const changes = focus || missing ? [] : comparisonIndex(notice).parts.filter(part => part.changed);
    if (!focus && !missing && !changes.length) return data;
    let first, last;
    for (const [at, item] of data.items.entries()) {
      if ((item.reviewStart ?? item.sourceStart) > span.end) break;
      if (focus) {
        if (item.font && item.sourceStart < span.end && item.sourceEnd > span.start) return { items: data.items, item };
      } else if (!item.font && this.overlapsDifference(item, span.start, span.end)) {
        if (item.missing && !missing) return data;
        first ??= at;
        last = at;
      }
    }
    if (focus) return data;
    const position = first ?? lowerBound(data.items, span.start, item => item.sourceStart), width = html.length;
    const selectedItem: ReviewItem = { sourceStart: span.start, sourceEnd: span.start + width, selection: true,
      queueRange: [position, last ?? position], comparison: notice, missing };
    const selectedItems = [selectedItem], { items } = shared, [firstChange] = changes;
    const group = first === last && [...html].length === 1 && this.reviewLists.get(data.items[first]);
    if (firstChange && last !== undefined) for (const anchor of group?.items ?? items) {
      if (anchor.missing) continue;
      const text = anchor.comparison.html, needle = firstChange.html;
      candidate: for (let offset = text.indexOf(needle); offset >= 0; offset = needle ? text.indexOf(needle, offset + 1) : -1) {
        const start = anchor.sourceStart + offset - firstChange.start, end = start + width;
        if (start < 0 || start === span.start || !index.raw.startsWith(html, start)) continue;
        let matched = 0;
        for (let at = lowerBound(items, start, item => item.sourceEnd); items[at]?.sourceStart <= end; at++) {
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
        if (matched === changes.length) selectedItems.push({ sourceStart: start, sourceEnd: end, selection: true, missing,
          comparison: { ...notice, source: { index, start, end } }, queueRange: undefined });
      }
    }
    this.cacheReview({ items: selectedItems.sort((a, b) => a.sourceStart - b.sourceStart) }, { selected: true, changes });
    return this.reviewLists.set(notice, { ...data, selection: selectedItem }).get(notice);
  }
  pattern(value: ReviewItem, index = this.index) {
    // Unknown or foreign source context may only match the candidate itself.
    if (value.missing || !index || !Number.isInteger(value.sourceStart) || !Number.isInteger(value.sourceEnd)
      || value.sourceStart < 0 || value.sourceEnd < value.sourceStart || value.sourceEnd > index.raw.length
      || value.pdfSource && value.pdfSource.index !== index) return value;
    wordBefore.lastIndex = value.sourceStart;
    const prefix = wordBefore.exec(index.raw.slice(0, value.sourceStart))?.[1] || '';
    const suffix = wordAfter.exec(index.raw.slice(value.sourceEnd))?.[0] || '';
    const before = value.sourceStart - prefix.length, after = value.sourceEnd + suffix.length;
    if (!value.font && value.options?.[0]) {
      const start = index.starts[before] ?? index.source.length;
      value.options[0].range = { start, end: after > before ? index.ends[after - 1] : start };
    }
    if ([...index.raw.slice(before, after)].length < 2 && [...(prefix + (value.comparison?.pdf ?? value.text ?? '') + suffix)].length < 2) return value;
    const change = value.font ? [value.text, ...fontKeys.flatMap(key => [value.htmlFont[key], value.font[key]])]
      : [value.comparison?.html, value.comparison?.pdf];
    const contextual = value.selection && window.PdfSelectionDiff.comparisonIndex(value.comparison).parts.some(part => !part.changed && part.html.length);
    return JSON.stringify([!!value.font, !!value.selection, change, ...(contextual ? [] : [prefix, suffix])]);
  }
  cacheReview(data: PdfReviewData, { fonts = data.shared ? this.fontStyles : false, edits: makeEdits = true, text = true,
    targets, connections, selected = false, changes }: { fonts?: boolean | readonly FontKey[]; edits?: boolean; text?: boolean;
      targets?: PdfConnections[]; connections?: readonly diffIndex[]; selected?: boolean; changes?: diffIndex[] } = {}) {
    const index = data.index ??= data.shared?.index ?? this.index;
    const { comparisonIndex, shiftRanges } = window.PdfSelectionDiff, shared = data.shared;
    const keys = fonts === true ? fontKeys : fonts;
    const styles = index.formats && keys && keys.length && !data.partial && !selected ? keys : undefined;
    const fromShared = !targets && !connections && !data.items && shared?.fontSpans;
    const items = text ? data.items || (!targets && !connections ? shared?.items : undefined) : [];
    if (fromShared && styles) data.items = index.fontCandidates(items, shared.fontSpans, styles, true);
    else if (!items || styles) data.items = index.candidates(targets, connections ?? (!targets ? shared?.connections : undefined),
      false, { items, fonts: styles });
    else data.items = items.slice();
    const groups = new Map<string | ReviewItem, PdfReviewGroup>();
    Object.assign(data, { entries: [], edits: [], plans: [] });
    for (const [at, item] of data.items.entries()) {
      const value = shared && !data.partial && (!fromShared || !item.font) ? data.items[at] = { ...item } : item;
      value.id ||= `${value.font ? 'font:' : ''}${value.sourceStart}:${value.sourceEnd}`;
      if (value.font) value.text = index.raw.slice(value.sourceStart, value.sourceEnd);
      value.pdfSource ||= index.candidateEntry(value);
      if (!value.options) {
        const { sourceStart, sourceEnd, font, comparison } = value;
        const option = font ? { id: 'format', edits: [] } : { id: 'pdf', label: '替换', edits: [] };
        if (makeEdits && font) option.edits = index.fontEdits(sourceStart, sourceEnd, font);
        else if (makeEdits && !value.missing && value.selection)
          option.edits = shiftRanges(changes ?? comparisonIndex(comparison).parts.filter(part => part.changed),
            sourceStart, (part, start, end) => index.textEdits(start, end, part.pdf));
        else if (makeEdits && !value.missing && !(index.starts?.[sourceStart] < index.ends?.[sourceStart - 1]
          || index.starts?.[sourceEnd] < index.ends?.[sourceEnd - 1]))
          option.edits = index.textEdits(sourceStart, sourceEnd, comparison?.pdf);
        value.options = [option];
      }
      const [option] = value.options;
      if (value.font && option) Object.assign(option, { title: `替换格式：${value.text}（${fontSummary(value.formats)}）`,
        range: { start: index.starts[value.sourceStart], end: index.ends[value.sourceEnd - 1] } });
      if (this.editorDocument && (value.font || value.missing || value.selection && value.comparison.html.trim()))
        value.range ||= this.editorDocument.rangeAt(value.sourceStart, value.sourceEnd, true);
      collectReviewEdits(data, value);
      if (!value.missing) data.plans.push(option);
      if (selected) { this.reviewLists.set(value, data); continue; }
      const key = data.partial ? value : this.pattern(value, index);
      let group = groups.get(key);
      if (!group) groups.set(key, group = { index, items: [], entries: [], edits: [] });
      group.items.push(value);
      collectReviewEdits(group, value);
      this.reviewLists.set(value, group);
    }
    for (const group of groups.values()) this.reviewLists.set(group.items, group);
    this.reviewLists.set(data.items, data);
    return data;
  }
  replacement({ item, items, position, context: { editor, documentModel } }, all) {
    const data = this.reviewLists.get(items), index = data?.index || this.index;
    const offset = index.starts[item.sourceStart] ?? index.source.length;
    if (index !== this.editorSourceIndex(documentModel)) return { offset };
    if (all && data?.partial) throw new Error('完整差异队列仍在准备，请稍后替换全部');
    const group = all ? data : this.reviewLists.get(item), members = all ? items : group?.items || [];
    let edits = group?.edits ?? members.flatMap(value => value.options[0].edits);
    let count = members.length, next, first, last = -1;
    if (!all && item.font) edits = edits.slice();
    if (!all) for (const [at, candidate] of items.entries()) {
      if (!group || this.reviewLists.get(candidate) !== group) {
        if (!(item.font && candidate.font && members.some(value => value.font
          && candidate.sourceStart < value.sourceEnd && candidate.sourceEnd > value.sourceStart))) {
          if (at > position) next ??= at;
          continue;
        }
        count++;
        edits.push(...candidate.options[0].edits);
      }
      first ??= at;
      last = at;
    }
    edits = documentModel.validateEdits(edits);
    let resume = offset;
    for (const { start, end, text } of edits) {
      if (end > offset) break;
      resume += text.length - (end - start);
    }
    return { position: next ?? items.length, priority: all || last - (first ?? -1) + 1 === count,
      offset: resume, apply: () => documentModel.applyEdits(edits, { editor }) };
  }
  editorSourceIndex(documentModel = this.editorDocument) {
    const pdf = this.environment.getPdf?.() || this.pdf;
    const numbers = this.environment.getSourcePages?.(), sourcePageKey = numbers ? `pages:${numbers.join(',')}` : '';
    Object.assign(this, { editorDocument: documentModel, pdf });
    const pairs = this.comparisons.get(this.model) || this.comparisons.set(this.model, new WeakMap()).get(this.model);
    const cached = pairs.get(pdf), { source, version } = documentModel.snapshot;
    const previous = cached?.sourcePageKey === sourcePageKey ? cached : undefined;
    if (!previous) this.review = null;
    if (previous?.source === source && previous.version === version) return this.index = previous;
    const index = this.index = new window.PdfSelectionDiff.PdfConnections(this, documentModel);
    pairs.set(pdf, Object.assign(index, { sourcePageKey }));
    if (previous) index.inherit(previous);
    return index;
  }
  findLocations(pdf, entries, visibleOnly = false, visible?) {
    const scope = this.environment.getSourcePages?.(), full = this.getDocumentIndex(pdf, scope);
    visible ??= this.environment.getVisiblePages?.() || [];
    const pageIndexes = visible.map(page => page.index), searchPages = [...visible, null];
    const hasLayoutBreaks = full?.pages?.some(page => page.breaks?.length), prepared = new Map(), locations = [];
    for (const originalEntry of entries) {
      const { index: source, start, end, marked, pdfRange } = originalEntry;
      const candidatePage = pdfRange?.index;
      const pageNumber = candidatePage && (candidatePage.number ?? candidatePage.sourcePages?.[0] ?? visible.find(page => page.index === candidatePage)?.number);
      const exact = candidatePage && (candidatePage.pages || pageNumber !== undefined);
      let data, fragments;
      if (source && !exact) {
        data = prepared.get(source);
        if (!data) prepared.set(source, data = {
          missing: source.getDifferences(pageIndexes).items.filter(item => item.missing),
          document: hasLayoutBreaks ? source.targetConnections(full).toSorted((a, b) => a.start - b.start) : []
        });
        const ranges = data.document.filter(range => range.start < end && range.end > start);
        if (visibleOnly || marked || ranges.some((range, i) => ranges[i + 1] &&
          (range.targetStart > ranges[i + 1].targetStart || /\S/u.test(full.raw.slice(range.targetEnd, ranges[i + 1].targetStart))))) {
          const connections = ranges.length ? ranges : data.visible ??= source.pairs.filter(({ target }) => target === full || pageIndexes.includes(target));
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
        let index = full, number, hit;
        if (exact) { hit = pdfRange; index = candidatePage; number = pageNumber; }
        else if (absent) hit = full && source.missingRange(full, absent.sourceStart, absent.sourceEnd, absent.comparison);
        else if (!source) hit = !visibleOnly && full?.search(entry);
        else for (const page of searchPages) {
          const target = page ? page.index : full;
          if (!target) continue;
          const found = !page && (hit || visibleOnly) ? source.range(target, entry.start, entry.end, false, undefined, true)
            : source.locate(target, entry, false, target.connections.get(source)?.scope, true, { visiblePage: !!page });
          if (!found || hit && found.approximate) continue;
          hit = found; index = target;
          if (page) number = page.number;
          if (!hit.approximate) break;
        }
        if (!hit && !absent) { locations.push({ entry, targets: [], queries: source ? [] : [entry.text] }); continue; }
        const start = absent?.sourceStart ?? entry.start, end = absent?.sourceEnd ?? entry.end;
        const span = source && { index: source, start, end };
        const counterpart = hit ? index.raw.slice(hit.start, hit.end) : '';
        const difference = absent ? { ...absent.comparison, missing: true } : entry.difference
          || (hit.approximate || entry.text !== counterpart ? { html: entry.text, pdf: counterpart } : null);
        const targetPages = !hit ? visible : index.pages || [{ number, start: 0, end: index.raw.length, parts: index.parts }];
        const caret = hit?.start === hit?.end;
        const targets = [];
        for (const page of targetPages) {
          if (absent) {
            const range = hit ? source.missingRange(index, start, end, absent.comparison, page)
              : page.index?.raw.trim() && source.missingRange(page.index, start, end, absent.comparison);
            if (range) targets.push({ pageNumber: page.number, range, start, end, marked: true, source: span, difference, text: counterpart,
              ...(hit && { item: page.parts.find(part => part.end >= hit.start)?.item }) });
            continue;
          }
          if (!(caret ? hit.start >= page.start && hit.start <= page.end : hit.start < page.end && hit.end > page.start)) continue;
          const fragment = index.entry(Math.max(hit.start, page.start), Math.min(hit.end, page.end), entry.marked, undefined, page);
          const sourceRange = entry.marked || start === end ? entry : source?.range(index, fragment.start, fragment.end, true, hit.connection);
          targets.push({ pageNumber: page.number, item: page.parts.find(part => part.end > fragment.start)?.item, difference,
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
    const layers = new Map(visible.map(({ number, index }) => [number, index] as const));
    for (const { entry, targets } of this.findLocations(pdf, entries, true, visible)) {
      const original = entry.originalEntry || entry;
      if (anchors.has(original)) continue;
      for (const target of targets) {
        const index = layers.get(target.pageNumber);
        if (!index?.layer?.isConnected) continue;
        const { hits, focusHit } = index.locateLayer([], [target]);
        const div = index.layer.closest<HTMLElement>('.page') || index.layer;
        const box = window.PdfReviewProvider.highlights.measureHighlights(div, index, hits, focusHit).notices[0]?.box;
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
  async #readPageAfterIdle(pdf: PdfConnections['pdf'], number: number) {
    await this.environment.waitForIdle(pdf);
    if (!this.environment.isCurrent(pdf)) return null;
    return pdf.getPage(number);
  }

  async indexDocument(pdf, numbers?: number[], source?: PdfConnections) {
    numbers = numbers ? [...numbers] : undefined;
    const documents = this.documents.get(pdf) || this.documents.set(pdf, new Map()).get(pdf);
    const key = numbers ? `pages:${numbers.join(',')}` : '', task = documents.get(key)?.task;
    if (task) return task;
    const { PdfConnections, normalized, significantText } = window.PdfSelectionDiff;
    if (numbers) source ??= this.environment.getSourceIndex?.();
    const index = new PdfConnections(this, { pdf, sourcePages: numbers, raw: '', pages: [], normalized: null });
    documents.set(key, index);
    return index.task = Promise.resolve().then(async () => {
      let mappedStart = 0, mapped, sourceLength;
      for (const number of index.sourcePages || Array.from({ length: index.pdf.numPages }, (_, i) => i + 1)) {
        if (!this.environment.isCurrent(index.pdf)) return null;
        const page = await this.#readPageAfterIdle(index.pdf, number);
        if (!page) return null;
        const data = PdfPageData.for(page), ordinary = await data.readText();
        if (!this.environment.isCurrent(index.pdf)) return null;
        const columns = source && data.columnText();
        const limit = columns ? Math.min(sourceLength ??= significantText(source.raw).length, significantText(ordinary.raw).length) : 0;
        const ordinaryScore = limit ? matchedLetters(source, ordinary, number) : 0;
        const content = ordinaryScore < limit && matchedLetters(source, columns, number) > ordinaryScore ? columns : ordinary;
        const start = index.raw.length;
        index.pages.push({ number, start, end: start + content.raw.length, horizontal: content.horizontal,
          columnText: content.horizontal ? content : undefined,
          parts: content.parts.map(part => ({ ...part, start: start + part.start, end: start + part.end })),
          breaks: content.breaks.map(at => start + at) });
        index.raw += content.raw + '\n';
        const segment = index.raw.slice(mappedStart);
        if (/[-\u2010\u2011]\s*$/.test(segment)) continue;
        mapped = normalized(segment, mapped, mappedStart);
        mappedStart = index.raw.length;
      }
      index.normalized = normalized(index.raw.slice(mappedStart), mapped, mappedStart);
      if (this.environment.isCurrent(index.pdf)) this.environment.onIndexed?.();
      return index;
    }).then(result => result || discard(), error => { discard(); throw error; });
    function discard() {
      if (documents.get(key) === index) documents.delete(key);
      return null;
    }
  }
  getDocumentIndex(pdf, numbers?: number[]) { return window.PdfSelectionDiff.documentIndex(this.documents, pdf, numbers); }
  columnText(pdf, number) { return this.getDocumentIndex(pdf, this.environment.getSourcePages?.())?.pages.find(page => page.number === number)?.columnText; }
  async indexFonts(pdf, source, signal, numbers) {
    const index = await this.indexDocument(pdf, numbers, numbers && source);
    if (!index || signal?.aborted) return null;
    const prepared = source?.connect();
    const ranges = prepared?.pages.includes(index) ? source.targetConnections(index) : [];
    for (const entry of index.pages) {
      if (entry.parts.every(part => part.font)
        || source && !ranges.some(hit => hit.targetStart < entry.end && hit.targetEnd > entry.start)) continue;
      if (signal?.aborted || !this.environment.isCurrent(pdf)) return null;
      // Share in-flight work too; separate reviews can request the same page.
      await (entry.fontTask ||= (async () => {
        const page = await this.#readPageAfterIdle(pdf, entry.number);
        if (!page || !this.environment.isCurrent(pdf)) return;
        const fonts = await PdfPageData.for(page).readFonts();
        if (!this.environment.isCurrent(pdf)) return;
        for (const part of entry.parts) part.font = fonts.get(part.item.fontName);
        index.fontVersion = (index.fontVersion || 0) + 1;
      })().finally(() => { entry.fontTask = null; }));
    }
    return !signal?.aborted && this.environment.isCurrent(pdf) ? index : null;
  }
}

export { PdfLocator };
