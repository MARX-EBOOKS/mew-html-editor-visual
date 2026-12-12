import type { ReviewItem } from './model.js';
import { readerWindow, viewer, selection } from './pdf-reader.js';
import type { PdfReviewContext, PdfReviewData } from './review-model.js';
import { sourceDecorations, sourceHover, fontSummary, comparisonRows, fontKeys, reviewIds } from './review-presentation.js';
import { PdfPageData, pdfFontStyle, pdfTextBaseline } from './pdf-page.js';
import { PdfLocator } from './pdf-locator.js';

const nativeEditor = !!window.PdfSelectionOptions?.nativeEditor;

const actionId = 'mew.pdf-difference';

class PdfReviewController {
  private host: Window['ReplacementReview'];
  private highlights: ReturnType<Window['ReviewHighlights']['create']>;
  private localLocator: PdfLocator;
  private dismissed: { editor: object; model: object; interaction: number; version: number; range: string } | null;

  private currentLocator(reader = readerWindow()) {
    const existing = selection(reader)?.locator || (reader !== window && reader.PdfReviewProvider?.locator) || this.localLocator;
    if (existing) return existing;
    this.localLocator = new PdfLocator({}, { document, getPdf: () => viewer()?.pdfDocument,
      isCurrent: pdf => selection()?.selectionEnabled !== false && viewer()?.pdfDocument === pdf,
      waitForIdle: () => new Promise(resolve => setTimeout(resolve, 0)) });
    try { this.localLocator.textEnabled = localStorage.getItem('mew.pdf-review.enabled') !== 'false'; } catch { }
    return this.localLocator;
  }
  private onDifference({ detail }: CustomEvent) {
    const { editor, side } = detail, owner = editor?.getDomNode()?.ownerDocument.defaultView;
    return side !== 'pdf' && owner?.ReplacementReview && owner !== window && !reviewIds.some(id => this.host.isOpenFor(id, editor))
      ? owner.PdfReviewProvider?.openDifference(detail) : this.openDifference(detail);
  }
  private readDifference(locator, context) {
    const { request, model } = context, { notices = [], candidateId } = request;
    let textNotice, sourceNotice;
    if (candidateId && request.kind !== 'font') textNotice = notices[0];
    else for (const notice of notices) {
      const { html, pdf, source } = notice;
      if (source) sourceNotice ??= notice;
      if (typeof html !== 'string' || typeof pdf !== 'string') continue;
      if (source && source.index.raw.slice(source.start, source.end) !== html) continue;
      const key = notice.selection === true ? 'changed' : 'inconsistent';
      if (window.PdfSelectionDiff.comparisonIndex(notice).parts.some(part => part[key])) {
        textNotice = notice;
        break;
      }
    }
    if (textNotice ? !locator.textEnabled : !sourceNotice || !model) return;
    request.notice = textNotice || sourceNotice;
    if (!textNotice) request.kind = 'font';
    const span = model && request.notice.source;
    if (!span) return {};
    Object.assign(context, { source: span.index.source, version: span.index.version });
    return locator.reviewItems(context, candidateId || (!textNotice && span));
  }
  private async openDifference({ editor, model: expectedModel, pdf, ...request }) {
    const reader = readerWindow(), locator = this.currentLocator(reader), provider = locator.reviewProvider;
    if (!provider || selection(reader)?.selectionEnabled === false || pdf !== viewer(reader)?.pdfDocument) return;
    const model = editor?.getModel();
    if (expectedModel && expectedModel !== model) return;
    const range = editor?.getSelection?.()?.toString(), context: PdfReviewContext = { editor, model, pdf, request };
    if (this.dismissed && this.dismissed.editor === editor && this.dismissed.model === model
      && this.dismissed.interaction === request.interactionId && this.dismissed.range === range
      && this.dismissed.version === model?.getVersionId?.()) return;
    const prepared = await this.readDifference(locator, context);
    if (!prepared) return;
    const { item = prepared.selection, items } = prepared;
    if (model && request.notice.source
      && (!item || context.snapshot !== editor.document?.snapshot || editor.getSelection?.()?.toString() !== range)) return;
    this.dismissed = null;
    if (nativeEditor && item && (request.side === 'html' || request.notice.missing))
      this.host.showHover(this.review, context, item, items, request.notice.source);
    if (nativeEditor && request.side === 'html') {
      if (!request.userSelection) return;
      request.side = 'pdf';
    }
    return item ? this.openPrepared(provider, context, item, prepared)
      : this.host.showNotice({ title: 'PDF 文字差异', message: '文字不一致', anchor: request.anchor,
        comparison: comparisonRows(request.notice, false, request.notice.missing, true), layout: this.presentation(context) });
  }
  private openPrepared(provider, { editor, model, pdf, snapshot, request }: PdfReviewContext, item: ReviewItem, { items, selection }: PdfReviewData) {
    request.snapshot = { items, selection, context: { model, pdf, ...snapshot } };
    return this.host.openForSelection(provider, editor, item.id, request);
  }
  private presentation(context, item?) {
    const { editor, request, snapshot, documentModel } = context, reader = readerWindow();
    const source = editor?.getDomNode()?.ownerDocument.defaultView || window, split = source !== reader;
    if (split && request?.side !== 'pdf') return { side: 'html', switchable: true, switchLabel: '查看PDF', host: source.ReplacementReview };
    const { container, eventBus, pdfDocument } = viewer(reader) || {}, locator = this.currentLocator(reader);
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
    return { side: 'pdf', switchable: split, switchLabel: '查看HTML', host: reader.ReplacementReview,
      container, eventBus, anchor, highlights: anchor ? [anchor, ...anchors.values()] : [...anchors.values()] };
  }
  private content({ items, context: { documentModel } }, item) {
    const locator = this.currentLocator(), edits = item?.options[0].edits, data = locator.reviewLists.get(items);
    return { message: item?.missing ? 'OCR 层缺少相关文字。' : item?.font ? fontSummary(item.formats || [item]) :
        item ? '文字不一致' : items.length ? '已到末尾，可返回上一条。' : '没有可审阅的差异。',
      edits: locator.reviewLists.get(item)?.edits, allEdits: data?.edits, all: data?.partial ? false : undefined,
      comparison: item?.font ? (['htmlFont', 'font'] as const).map((field, i) => ({ label: i ? 'PDF' : 'HTML', parts: [{ text: fontSummary(item.formats, field) }] }))
        : comparisonRows(item?.comparison, !item?.selection, item?.missing, item?.selection),
      previewDecorations: item?.font || item?.missing ? item.previewDecorations ||= (data?.index || item.pdfSource?.index || locator.index)
        .sourceSegments(item.sourceStart, item.sourceEnd, true).map(({ start, end }) => ({ range: documentModel.rangeAt(start, end),
          options: { inlineClassName: item.missing ? 'mew-review-proposed' : 'mew-review-format', stickiness: 1 } })) : [],
      range: item?.range || (edits?.length ? documentModel.rangeAt(edits[0].start, edits.at(-1).end) : null),
      apply: !!edits?.length, advance: false, expanded: false };
  }
  private readonly review = {
    compact: true,
    content: (state, item) => this.content(state, item),
    presentation: (context, item) => this.presentation(context, item),
    apply: (state, all) => this.currentLocator().replacement(state, all),
    isCurrent: context => !!this.currentLocator().prepareReview({ ...context }),
    available: editor => !editor || !!this.currentLocator().prepareReview({ editor }),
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
    onSelect: (item, { editor }, items, previewEnabled = false) => {
      editor.getDomNode()?.classList.toggle('mew-review-preview', previewEnabled);
      selection()?.showReviewPointer(editor, this.currentLocator().reviewLists.get(item)?.items || []);
    },
    onClose({ editor }) { editor.getDomNode()?.classList.remove('mew-review-preview'); selection()?.clearReviewPointer(editor); }
  };
  private onSources({ detail: { editor, pdf, enabled, diffEnabled } }: CustomEvent) {
    const locator = this.currentLocator(window), context: PdfReviewContext = { editor, pdf };
    if (!editor?.createDecorationsCollection || !locator.prepareReview(context)) return;
    const data = locator.completeReview(), registered = editor.getAction?.(actionId);
    if (nativeEditor || !registered) this.host.bindSuggestions(editor,
      registered ? undefined : model => locator.prepareReview({ editor, model }) ? locator.completeReview().plans : [], data.plans);
    this.highlights.updateSource(editor, [data, enabled], () => {
      if (!enabled && !nativeEditor) return [];
      const editorId = !nativeEditor && editor.getId?.();
      const hover = nativeEditor ? item => this.host.hoverContent(this.review, context, item, data.items)
        : item => sourceHover(item, context.model, editorId && `${editorId}:${actionId}`);
      return sourceDecorations(data.index, data.items, locator.fontStyles, locator.textEnabled, hover, context.documentModel, !!enabled);
    });
    if (diffEnabled) selection(window)?.showReviewPointer(editor, data.items, data);
    if (registered || !editor.addAction) return;
    const action = editor.addAction({ id: actionId, label: '查看 PDF 差异', async run(_, request) {
      const context: PdfReviewContext = { editor, version: request.version, request: { side: 'pdf' } };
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
      if (selected) return this.openPrepared(locator.reviewProvider, context, selected, result);
    } });
    editor.onDidDispose(() => action.dispose());
  }
  private setReviewEnabled(value: boolean, key: string, persist = true) {
    const api = selection(), locator = this.currentLocator(), text = key === 'text';
    if (text) locator.textEnabled = value;
    else locator.fontStyles = fontKeys.filter(name => key && name !== key ? locator.fontStyles.includes(name) : value);
    if (persist) for (const style of key ? [key] : fontKeys) api?.savePreference(`${style}Detection`, text ? value : !!value,
      text ? '无法保存文字差异设置' : '无法保存字体探测设置');
    if (text) try { localStorage.setItem('mew.pdf-review.enabled', String(value)); } catch { }
    for (let i = text ? 1 : 0; i < reviewIds.length; i++) this.host.invalidate(reviewIds[i]);
    if (!text) api?.clearReviewPointer();
    api?.refresh();
  }

  async start() {
    const editorCorePath = '../editor-core.js', replacementReviewPath = './replacement-review.js';
    if (!window.MewEditorCore?.DocumentModel) await import(editorCorePath);
    if (!window.PdfSelectionDiff?.PdfConnections) await import('./pdf-connection.js');
    await window.PdfSelectionDiff.ready;
    if (!window.ReplacementReview || !window.ReviewHighlights) await import(replacementReviewPath);
    this.host = window.ReplacementReview;
    this.highlights = window.ReviewHighlights.create({ document, classes: {
      selection: 'mew-pdf-selection-highlight', pointer: 'mew-pdf-review-pointer', caret: 'mew-pdf-selection-caret', missing: 'mew-pdf-missing-caret' } });
    const events = Object.entries({ 'pdf-selection-difference': (event: CustomEvent) => this.onDifference(event),
      'pdf-selection-sources': (event: CustomEvent) => this.onSources(event), 'pdf-selection-reset': this.highlights.clearMarks,
      'replacement-review-closed': ({ detail: { id, editor, model } }: CustomEvent) => {
      const api = selection();
      if (reviewIds.includes(id) && api?.selectionEnabled !== false) this.dismissed = { editor, model, interaction: api?.interactionId,
        version: model.getVersionId?.(), range: editor.getSelection()?.toString() };
    } });
    for (const [name, handler] of events) window.addEventListener(name, handler);
    const controller = this;
    window.PdfReviewProvider = {
      PdfLocator, get locator() { return controller.currentLocator(); }, highlights: this.highlights,
      setFontEnabled: this.setReviewEnabled.bind(this), openDifference: this.openDifference.bind(this),
      textItemBaseline: pdfTextBaseline, fontStyle: pdfFontStyle, sourceDecorations, fontSummary, comparisonRows,
      readPageText: page => PdfPageData.for(page).readText(), readPageFonts: page => PdfPageData.for(page).readFonts(), layerFonts: PdfPageData.layerFonts,
      ...(!nativeEditor && { sourceHover }) };
    const unregister = ['text', ...fontKeys].map((key, i) => this.host.register({ ...this.review, id: reviewIds[i],
      label: ['PDF 文字差异审阅', 'PDF 斜体探测', 'PDF 粗体探测'][i], get locator() { return window.PdfReviewProvider.locator; },
      isEnabled: () => i ? this.currentLocator().fontStyles.includes(key) : this.currentLocator().textEnabled,
      setEnabled: value => i ? (readerWindow().PdfReviewProvider || window.PdfReviewProvider).setFontEnabled(value, key) : this.setReviewEnabled(value, key) }));
    for (const [id, label, setting, setEnabled, toggleOnly] of [
      ['pdf-selection', 'PDF 差异高亮', 'enabled', value => selection()?.setDiffHighlight(value), true],
      ['source-diff', '源码差异高亮', 'sourceEnabled', value => selection()?.setDiffHighlight(value, 'source'), true],
      ['pdf-selection-sync', 'PDF 与源码选区联动', 'selectionEnabled', value => selection()?.setSelectionHighlight(value)]
    ] as const) unregister.push(this.host.register({ id, label, toggleOnly, setEnabled, isEnabled: () => selection()?.[setting] === true,
      available: () => { const api = selection(); return !!api && (setting === 'selectionEnabled' || api.selectionEnabled); } }));
    let previousPdf = viewer()?.pdfDocument, previousState: string, previousFonts = this.currentLocator().fontStyles;
    const poll = nativeEditor ? undefined : window.setInterval(() => {
      const reader = readerWindow(), api = selection(reader), pdf = viewer(reader)?.pdfDocument, fonts = this.currentLocator(reader).fontStyles;
      const fontsChanged = previousFonts !== fonts;
      const state = `${api?.enabled}:${api?.sourceEnabled}:${api?.selectionEnabled}:${fonts}`;
      if (previousPdf !== pdf || fontsChanged) for (const id of reviewIds) this.host.invalidate(id, context => fontsChanged || context.pdf !== pdf);
      if (previousState !== state) { previousState = state; this.host.refreshMenu(); }
      previousPdf = pdf; previousFonts = fonts;
    }, 500);
    window.addEventListener('pagehide', () => {
      window.clearInterval(poll);
      for (const [name, handler] of events) window.removeEventListener(name, handler);
      this.highlights.dispose();
      unregister.forEach(dispose => dispose());
    }, { once: true });
    return window.PdfReviewProvider;
  }
}

window.PdfReviewReady = new PdfReviewController().start();
