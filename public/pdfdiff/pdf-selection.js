// ==UserScript==
// @name         MEW PDF selection highlight
// @namespace    mew-local
// @version      1.9.0
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
// Reader selection attachment; review owns loading and rendering. See pdf-selection.md.
(async () => {
  "use strict";
  const t = globalThis.MewTranslate || String.raw;
  if (typeof window === "undefined" || window.PdfSelection) return;
  if (!window.PdfReviewReady) await import('./pdf-review-provider.js');
  const review = await window.PdfReviewReady;
  const options = { color: "rgba(255, 196, 0, 0.42)", wholeWords: false, ...window.PdfSelectionOptions };
  const cleanup = [], editors = new WeakSet(), selectionDocuments = new WeakSet(), events = new AbortController();
  let selecting = false, pendingDifference = null;
  const layers = new Map(), preparationPages = new Set(), editIdleDelay = 350;
  let preparationTask = null, lastInteraction = 0, lastIndexYield = 0, lastEdit = -Infinity;
  let activeEditor = null, syncingPdf = false, contexts = [], locationSearch = null, scrolled = false, positioned = false;
  let reviewPointer = null, defaultPointer = null;
  let viewer = null, viewerEvents, revision = 0, timer, stopped = false, visualDocument;
  let preferenceWrites = Promise.resolve(), notified = false, interactionId = 0;
  const settings = window.MewIssueReader?.settings() ?? await fetch('/api/reader/settings').then(response => response.ok && response.json()).catch(() => null);
  if (window.PdfSelection) return;
  let diffHighlight = settings?.diffHighlight !== false, sourceDiffHighlight = (settings?.sourceDiffHighlight ?? diffHighlight) !== false;
  let selectionHighlight = settings?.selectionHighlight !== false, allSelectionPopups = settings?.allSelectionPopups === true;
  if (settings) {
    review.locator.textEnabled = settings.textDetection !== false;
    review.locator.fontStyles = window.PdfSelectionDiff.fontKeys.filter(key => settings[`${key}Detection`] !== false);
  }
  const currentEditor = () => window.ReaderUI?.getSourceEditor ? window.ReaderUI.getSourceEditor() : activeEditor;
  const sourcePages = () => window.ReaderUI?.getPdfSourcePages?.();
  Object.assign(review.locator.options, options);
  Object.assign(review.locator.environment, {
    document, getPdf: () => (viewer || window.ReaderUI?.getPdfViewer?.())?.pdfDocument, getSourcePages: sourcePages,
    getSourceIndex() {
      const editor = currentEditor();
      return editor?.document && review.locator.editorSourceIndex(editor.document);
    },
    getTargets() {
      const pdf = viewer?.pdfDocument, numbers = sourcePages();
      if (window.ReaderUI?.getSourceEditor && !currentEditor()) return [];
      return [...layers.values()].filter(page => page.pdf === pdf && (!numbers || numbers.includes(page.number))
        && page.columnText === review.locator.columnText(pdf, page.number));
    },
    getVisiblePages(numbers = sourcePages()) {
      const pages = [];
      for (const number of visiblePages()) if (!numbers || numbers.includes(number))
        pages.push({ number, index: layerIndex(viewer.getPageView(number - 1)?.div) });
      return pages;
    },
    isCurrent: pdf => selectionHighlight && !stopped && viewer?.pdfDocument === pdf,
    async waitForIdle() {
      if (performance.now() - lastIndexYield < 8) return;
      await new Promise(resolve => setTimeout(resolve, 0));
      lastIndexYield = performance.now();
    },
    onIndexed: () => queueWarm()
  });
  const status = { state: "waiting-for-pdf", pages: [], matches: 0, differences: [], error: null };
  const api = window.PdfSelection = {
    status, locator: review.locator, notice: null, attachEditor, attachViewer, refresh: publishSources,
    setDetection(key, value) {
      if (key === 'text') api.locator.textEnabled = value;
      else api.locator.fontStyles = window.PdfSelectionDiff.fontKeys.filter(name => name === key ? value : api.locator.fontStyles.includes(name));
      savePreference(`${key}Detection`, value, t`无法保存差异高亮设置`);
      review.refreshReview(true);
      publishSources();
    },
    highlight: input => select(Array.isArray(input) ? input : [input], false, true),
    clear: () => select([]),
    showReviewPointer(editor, items, key, active) {
      if (!selectionHighlight || key && !diffHighlight) return;
      if (key && defaultPointer?.key === key && currentPointer(defaultPointer)) return;
      if (!defaultPointer) review.highlights.clearHighlights(true);
      if (!key) reviewPointer = null;
      const model = editor?.getModel(), pdf = viewer?.pdfDocument;
      if (!model || !pdf || !key && !items?.length) return;
      const entries = items.map(item => item.pdfSource);
      const pointer = { editor, model, version: model.getVersionId?.(), pdf, key, active, entries };
      if (key) defaultPointer = pointer;
      else reviewPointer = pointer;
      if (!key && !entries.every((entry, i) => entry === contexts[i] || contexts.some(context =>
        context.index === entry.index && context.start <= entry.start && context.end >= entry.end))) return select(entries, true);
      schedule();
    },
    clearReviewPointer(editor) {
      if (editor && (reviewPointer || defaultPointer)?.editor !== editor) return;
      if (defaultPointer && (stopped || !currentPointer(defaultPointer, false))) defaultPointer = null;
      reviewPointer = null;
      // Keep PDF boxes until the edited source publishes fresh offsets.
      if (!defaultPointer) review.highlights.clearHighlights(true);
      else if (currentPointer(defaultPointer)) schedule();
    },
    setDiffHighlight(enabled, side = 'pdf') {
      if (side === 'source') sourceDiffHighlight = !!enabled;
      else {
        diffHighlight = !!enabled;
        defaultPointer = null;
        review.highlights.clearHighlights(true);
        if (reviewPointer) schedule();
      }
      savePreference(side === 'source' ? 'sourceDiffHighlight' : 'diffHighlight', !!enabled, t`无法保存差异高亮设置`);
      review.refreshReview?.();
      publishSources();
      if (enabled) queueWarm();
      if (diffButton) updateDiffButton();
    },
    setSelectionHighlight(enabled) {
      selectionHighlight = !!enabled;
      savePreference('selectionHighlight', selectionHighlight, t`无法保存选区联动设置`);
      resetPdf();
      select([]);
      if (diffButton) updateDiffButton();
      if (selectionHighlight) queueWarm();
    },
    get allSelectionPopups() { return allSelectionPopups; },
    setAllSelectionPopups(value) {
      allSelectionPopups = value;
      review.refreshReview();
      savePreference('allSelectionPopups', value, t`无法保存选区弹窗设置`);
    },
    get selectionEnabled() { return selectionHighlight; },
    stop() {
      stopped = true;
      events.abort();
      viewerEvents?.abort();
      attachVisual(null);
      resetPdf();
      for (const dispose of cleanup) dispose();
      delete window.PdfSelection;
    },
    get viewer() { return viewer; },
    get editor() { return currentEditor(); },
    get enabled() { return diffHighlight; },
    get sourceEnabled() { return sourceDiffHighlight; },
    get interactionId() { return interactionId; }
  };
  function savePreference(key, value, message) {
    if (window.MewIssueReader) return window.MewIssueReader.settings({ [key]: value });
    preferenceWrites = preferenceWrites.then(async () => {
      const response = await fetch('/api/reader/settings', { method: 'PUT',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [key]: value }) });
      if (!response.ok) throw new Error(message);
    }).catch(() => window.ReaderUI?.notify(message, true));
  }
  function report(state, detail = {}) {
    Object.assign(status, { state }, detail); window.dispatchEvent(new CustomEvent("pdf-selection-highlight-status", { detail: { ...status } }));
  }
  function listen(target, name, callback, capture = false) {
    target.addEventListener(name, callback, { capture, passive: name === 'wheel', signal: events.signal });
  }
  const diffButton = document.getElementById('diffHighlightBtn');
  function updateDiffButton() {
    diffButton.disabled = !selectionHighlight;
    diffButton.textContent = diffHighlight ? t`关闭差异高亮` : t`显示差异高亮`;
    diffButton.setAttribute('aria-pressed', String(diffHighlight));
  }
  if (diffButton) {
    updateDiffButton();
    listen(diffButton, 'click', () => api.setDiffHighlight(!diffHighlight));
  }
  function resetLayers() { clearLayers(); queueWarm(); schedule(); }
  function clearLayers() {
    for (const { observer } of layers.values()) observer.disconnect();
    layers.clear();
    review.highlights.clearHighlights();
    review.highlights.clearHighlights(true);
  }
  function clearLayer(div, records) {
    // PDF.js toggles the text layer's selection classes between pointerdown and pointerup.
    // Keep the marker and its notices available for the click's hit test.
    const cached = layers.get(div);
    if (!cached || records && !records.some(({ type, target, attributeName, addedNodes, removedNodes }) => type === 'childList'
      ? [...addedNodes, ...removedNodes].some(node => node.textContent)
      : type === 'characterData' || (target !== cached.layer || attributeName !== 'class') && target.textContent)) return false;
    cached.observer.disconnect();
    layers.delete(div);
    review.highlights.paintHighlight(div, [], options.color);
    review.highlights.paintHighlight(div, [], options.color, true);
    return true;
  }
  function currentPointer(pointer, checkVersion = true) {
    return pointer.pdf === viewer?.pdfDocument && pointer.editor === currentEditor() && pointer.model === pointer.editor.getModel()
      && (!checkVersion || pointer.version === pointer.model.getVersionId?.());
  }
  function resetPdf() {
    defaultPointer = reviewPointer = api.notice = null;
    ++revision;
    clearTimeout(timer);
    clearTimeout(preparationTask);
    preparationTask = null;
    preparationPages.clear();
    clearLayers();
    review.highlights.clearMarks();
    review.refreshReview(true);
  }
  const decode = value => value ? new window.MewEditorCore.DocumentModel({ text: String(value) }).parse(document).raw.trim() : '';
  function select(entries, reviewing = false, html = false) {
    if (!selectionHighlight && entries.length) return;
    if (entries.length) lastInteraction = performance.now();
    contexts = [];
    for (let entry of entries) {
      if (html && !entry?.index && !entry?.marked) entry = { text: decode(typeof entry === 'object' ? entry?.text : entry),
        before: decode(entry?.before).slice(-160), after: decode(entry?.after).slice(0, 160) };
      if (entry.text || entry.marked) contexts.push(entry);
    }
    notified = reviewing;
    if (!reviewing) api.notice = null;
    status.differences = [];
    locationSearch = null;
    scrolled = positioned = false;
    if (!contexts.length) {
      review.highlights.clearHighlights();
      report(viewer ? "idle" : "waiting-for-pdf", { pages: [], matches: 0, mode: null, error: null });
    }
    schedule();
    return api;
  }
  function schedule() {
    if (stopped || !selectionHighlight) return;
    clearTimeout(timer);
    const run = ++revision;
    if (!contexts.length && !reviewPointer && !defaultPointer) return;
    timer = setTimeout(() => refresh(run).catch(error => {
      if (stopped || run !== revision) return;
      report("error", { error: error.message });
      console.error("[PDF selection highlight]", error);
    }), 0);
  }
  function attachEditor(editor) {
    editor = editor?.editor || editor;
    if (!editor?.onDidChangeCursorSelection || editors.has(editor)) return;
    const node = editor.getDomNode?.();
    if (window.ReaderUI?.getSourceEditor && editor !== currentEditor()) return;
    const editorApi = node?.ownerDocument.defaultView.monaco || window.monaco;
    if (editorApi && editor.getOption?.(editorApi.editor.EditorOption.inDiffEditor)) return;
    editors.add(editor);
    activeEditor = editor;
    review.refreshReview?.();
    if (node) trackSelection(node.ownerDocument);
    let readTimer = null;
    const read = event => {
      if (event?.selection && event.source !== "visual" && event.source !== "reader.visual")
        showVisualSelection(editor, event.selection);
      if (syncingPdf || window.ReaderUI?.getSourceEditor && editor !== currentEditor()) return;
      if (event?.source === 'keyboard') ++interactionId;
      if (event?.changes) {
        lastEdit = event.isFlush ? -Infinity : performance.now();
        if (readTimer === null) select([]);
        clearTimeout(readTimer);
        readTimer = setTimeout(() => { readTimer = null; read(); }, Math.max(0, editIdleDelay - (performance.now() - lastEdit)));
        return;
      }
      if (!selectionHighlight || readTimer !== null) return;
      activeEditor = editor;
      const model = editor.getModel(), entries = [];
      const { lowerBound } = window.PdfSelectionDiff;
      let index;
      if (model) for (const range of editor.getSelections() || []) {
        const selected = review.highlights.selectionRange(editor, event, range);
        if (selected?.item) { entries.push(selected.item.pdfSource); continue; }
        const span = selected?.range || range;
        const start = model.getOffsetAt(span.getStartPosition()), end = model.getOffsetAt(span.getEndPosition());
        if (!selected && start === end) continue;
        index ||= review.locator.editorSourceIndex(editor.document);
        entries.push(index.entry(lowerBound(index.ends, start + 1), lowerBound(index.starts, end), !!selected));
      }
      if (viewer && entries[0]?.index.prepared?.pdf !== viewer.pdfDocument) queueWarm();
      if (event?.position && !entries.length) api.clearReviewPointer(editor);
      select(entries);
    };
    const subscriptions = [editor.onDidChangeCursorSelection(read), editor.onDidChangeModel?.(read),
      editor.onDidChangeModelContent?.(read), editor.onMouseUp?.(({ event, target }) => {
        if (!target?.position || target.type === 9 || event?.rightButton && !editor.getSelection().isEmpty()) return;
        ++interactionId;
        read({ position: target.type === 6 && !target.detail?.injectedText ? target.range?.getStartPosition() || target.position : target.position,
          clientX: event?.posx, lineRange: target.type === 4 ? target.range : null });
      })];
    cleanup.push(() => { clearTimeout(readTimer); for (const sub of subscriptions) sub?.dispose(); });
    if (editor.hasTextFocus() || node?.ownerDocument !== document) read();
    else if (viewer) queueWarm();
  }
  function attachVisual(doc) {
    if (doc === visualDocument) return;
    visualDocument?.removeEventListener("selectionchange", readVisual);
    visualDocument = doc;
    doc?.addEventListener("selectionchange", readVisual);
    const editor = doc && window.readerMonaco?.editor, range = editor?.getSelection();
    if (range && !range.isEmpty()) showVisualSelection(editor, range);
  }
  let visualIndex;
  function visualText(doc, editor) {
    const index = editor.document.parse();
    if (visualIndex?.doc !== doc || visualIndex.index !== index) {
      visualIndex = new window.MewEditorCore.HtmlTextIndex(doc.body, index.raw);
      visualIndex.index = index;
    }
    return visualIndex;
  }
  function showVisualSelection(editor, selection) {
    const doc = visualDocument, view = doc?.defaultView;
    if (!view?.frameElement || view.frameElement.hidden || !doc.body || editor !== window.readerMonaco?.editor) return;
    view.CSS.highlights.delete("linked");
    if (selection.isEmpty() || !editor.document) return;
    const span = editor.document.textRange(selection);
    const range = span && visualText(doc, editor).range(span.start, span.end);
    if (!range) return;
    doc.getSelection().removeAllRanges();
    view.CSS.highlights.set("linked", new view.Highlight(range));
    const rect = range.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > view.innerHeight) view.scrollBy(0, rect.top - view.innerHeight / 3);
  }
  function readVisual({ target: doc }) {
    const range = doc.getSelection();
    if (doc.defaultView?.frameElement?.hidden || !range?.rangeCount || !doc.body?.contains(range.anchorNode)) return;
    doc.defaultView.CSS.highlights.delete("linked");
    const editor = currentEditor(), selected = range.getRangeAt(0);
    const span = editor?.document && visualText(doc, editor).offsets(selected);
    if (span) {
      editor.setSelection(editor.document.rangeAt(span.start, span.end, true), "visual");
      return;
    }
    if (range.isCollapsed) return select([]);
    const before = doc.createRange(), after = doc.createRange();
    before.selectNodeContents(doc.body); before.setEnd(selected.startContainer, selected.startOffset);
    after.selectNodeContents(doc.body); after.setStart(selected.endContainer, selected.endOffset);
    select([{ text: range.toString().trim(), before: before.toString().trim().slice(-160), after: after.toString().trim().slice(0, 160) }]);
  }
  function attachViewer(instance) {
    if (stopped || !instance?.getPageView || !instance.eventBus || viewer === instance) return;
    viewerEvents?.abort();
    resetPdf();
    viewer = instance;
    viewerEvents = new AbortController();
    const { signal } = viewerEvents, { eventBus } = viewer;
    const update = ({ pageNumber } = {}) => { queueWarm(pageNumber); schedule(); };
    eventBus.on("pagesdestroy", resetPdf, { signal });
    eventBus.on("textlayerrendered", ({ pageNumber }) => {
      clearLayer(instance.getPageView(pageNumber - 1)?.div);
      if (performance.now() - lastEdit >= editIdleDelay) warm([pageNumber]);
      else queueWarm(pageNumber);
      schedule();
    }, { signal });
    for (const name of ["pagesinit", "scalechanging", "rotationchanging"]) eventBus.on(name, resetLayers, { signal });
    for (const name of ["pagechanging", "updateviewarea"]) eventBus.on(name, update, { signal });
    report("idle");
    update();
  }
  function queueWarm(number) {
    if (stopped || !selectionHighlight) return;
    preparationPages.add(number);
    if (preparationTask !== null) return;
    const delay = () => Math.max(0, Math.max(lastInteraction + 100, lastEdit + editIdleDelay) - performance.now());
    preparationTask = setTimeout(function prepare() {
      preparationTask = null;
      if (stopped || !selectionHighlight) return;
      const wait = delay();
      if (wait) { preparationTask = setTimeout(prepare, wait); return; }
      const pdf = viewer?.pdfDocument, scope = sourcePages(), model = currentEditor()?.getModel();
      if (pdf && model && scope?.length && review.locator.getDocumentIndex(pdf, scope)?.model !== model)
        void review.locator.indexDocument(pdf, scope).catch(error => console.warn('[PDF selection highlight] Source pages unavailable:', error));
      if (preparationPages.delete(undefined)) for (const page of visiblePages()) preparationPages.add(page);
      warm(preparationPages);
      preparationPages.clear();
      if (contexts.length) locationSearch = null;
      if (contexts.length || reviewPointer) schedule();
    }, delay());
  }
  function warm(numbers = visiblePages()) {
    if (!selectionHighlight || !viewer?.pdfDocument) return;
    for (const div of layers.keys()) if (!div.isConnected) clearLayer(div);
    for (const number of numbers) layerIndex(viewer.getPageView(number - 1)?.div);
    publishSources();
  }
  function publishSources() {
    if (selectionHighlight && performance.now() - lastEdit >= editIdleDelay)
      review.onSources(currentEditor(), viewer?.pdfDocument, sourceDiffHighlight, diffHighlight);
  }
  attachEditor(currentEditor() || window.readerMonaco?.editor || window.mewWorkbench?.editor);
  attachViewer(window.ReaderUI?.getPdfViewer?.() || window.PDFViewerApplication?.pdfViewer);
  if (!activeEditor && !viewer) review.refreshReview();
  attachVisual(document.getElementById("visualEditor")?.contentDocument);
  listen(window, "reader-visual-ready", event => attachVisual(event.detail?.document));
  trackSelection(document);
  listen(document, "selectionchange", selectFromPdf);
  listen(window, "resize", schedule);
  if (document.fonts) listen(document.fonts, 'loadingdone', resetLayers);
  listen(window, "pagehide", api.stop);
  function trackSelection(doc) {
    if (selectionDocuments.has(doc)) return;
    selectionDocuments.add(doc);
    let preserving = false;
    const interact = event => {
      const pdf = viewer?.container.contains(event.target), down = event.type === 'pointerdown' && event.button === 0;
      const source = !pdf && currentEditor()?.getDomNode?.()?.contains(event.target);
      if (down) preserving = selectionHighlight && event.returningToWindow && (pdf || event.target.closest?.('.monaco-editor'));
      if (down && preserving) { event.preventDefault(); event.stopPropagation(); return; }
      if (pdf && event.type === 'keydown' && !/^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End| )$/.test(event.key)) return;
      if (source || pdf) lastInteraction = performance.now();
      if (pdf) scrolled = positioned = true;
      if (!down) return;
      if (pdf) ++interactionId;
      selecting = true;
      if (!selectionHighlight || !source) return;
      const native = document.getSelection();
      if (native && !native.isCollapsed && viewer?.container.contains(native.anchorNode)) native.removeAllRanges();
    };
    for (const name of ['pointerdown', 'wheel', 'keydown']) listen(doc, name, interact, true);
    const release = event => {
      selecting = false;
      if (preserving) { preserving = false; return; }
      const publish = pendingDifference;
      pendingDifference = null;
      if (event.type !== 'pointerup' || event.button !== 0) { notified = true; return; }
      if (publish) setTimeout(publish, 0);
      if (doc === document) selectFromPdf(event);
    };
    listen(doc, 'pointerup', release, true);
    listen(doc, 'pointercancel', release, true);
    listen(doc.defaultView, 'blur', release);
  }
  function selectFromPdf(event) {
    if (stopped || !selectionHighlight || syncingPdf || !viewer) return;
    const released = event?.type === 'pointerup';
    if (released && !viewer.container.contains(event.target)) return;
    const native = document.getSelection();
    if (!native?.rangeCount || native.isCollapsed) {
      const linked = status.mode === "pdf-selection";
      if (linked) select([]);
      if (!released) return;
      const div = event.target.closest('.page'), painted = div && review.highlights.getHighlight(div, true);
      const page = painted && div.getBoundingClientRect();
      let notice, nearest = Infinity, center = Infinity;
      if (painted && currentPointer(painted.pointer)) for (const item of painted.notices || []) {
        for (const box of item.clickBoxes || [item.box]) {
          if (!box) continue;
          const x = event.clientX - page.left - box.x * page.width, y = event.clientY - page.top - box.y * page.height;
          const dx = Math.max(-x, x - box.w * page.width, 0), dy = Math.max(-y, y - box.h * page.height, 0);
          if (dx > (box.caret ? 8 : 3) || dy > (box.caret ? 3 : 0)) continue;
          const distance = dx * dx + dy * dy, offset = Math.abs(x - box.w * page.width / 2);
          if (distance > nearest || distance === nearest && (offset > center || offset === center && (!item.missing || notice.missing))) continue;
          notice = item; nearest = distance; center = offset;
        }
      }
      if (notice) { notified = false; return publishDifferences(div, painted, [notice], true, 'pdf'); }
      const editor = currentEditor(), selections = editor?.getSelections();
      if (selections?.length && (selections.length > 1 || !selections[0].isEmpty())) {
        syncingPdf = true;
        try { editor.setPosition(selections[0].getPosition()); }
        finally { syncingPdf = false; }
      }
      api.clearReviewPointer();
      if (!linked) select([]);
      return;
    }
    const range = native.getRangeAt(0);
    if (!range.intersectsNode(viewer.viewer)) return;
    const chunks = [], scope = sourcePages();
    const { commonAncestorContainer: ancestor, startContainer, endContainer } = range;
    const intersects = part => range.intersectsNode(part.node);
    const page = (ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentElement)?.closest(".page");
    const pages = page && viewer.viewer.contains(page) ? [page] : viewer.viewer.querySelectorAll(".page");
    for (const div of pages) {
      const layer = div.querySelector(".textLayer");
      if (!layer || !range.intersectsNode(layer)) continue;
      if (scope && !scope.includes(Number(div.dataset.pageNumber))) return;
      const index = layerIndex(div, layer);
      if (!index) continue;
      const first = startContainer.nodeType === Node.TEXT_NODE ? index.nodes.get(startContainer) : index.parts.find(intersects);
      const last = endContainer.nodeType === Node.TEXT_NODE ? index.nodes.get(endContainer) : index.parts.findLast(intersects);
      if (!first && layer.contains(startContainer) || !last && layer.contains(endContainer)) continue;
      const start = first?.node === startContainer ? first.start + range.startOffset : first?.start ?? 0;
      const end = last?.node === endContainer ? last.start + range.endOffset : last?.end ?? index.raw.length;
      if (start !== end) chunks.push({ div, index, start: Math.min(start, end), end: Math.max(start, end) });
    }
    if (!chunks.length) return;
    const editor = currentEditor();
    if (!editor?.getModel() || !editor.setSelection) return;
    const { locator } = review, index = locator.editorSourceIndex(editor.document);
    const { hit, missing, difference } = index.locateSource(chunks, locator.textEnabled);
    const source = hit && { index, start: hit.start, end: hit.end };
    select([]);
    for (const chunk of chunks) {
      const range = missing ? index.missingRange(chunk.index, hit.start, hit.end, missing) : chunk;
      if (!range) continue;
      const mark = { start: range.start, end: range.end, endBias: range.endBias, difference, source };
      const { boxes, notices } = review.highlights.measureHighlights(chunk.div, chunk.index, [mark], mark, false);
      paint(chunk.div, boxes, notices, missing ? 'pdf' : undefined);
    }
    report("idle", { mode: "pdf-selection", differences: difference ? [difference] : [] });
    const target = hit && editor.document.rangeAt(hit.start, hit.end, true);
    if (!target) return released && window.ReaderUI?.notify?.(t`无法定位对应的 HTML 文字。`, true);
    publishSources();
    syncingPdf = true;
    try {
      editor.setSelection(target);
      editor.revealRangeInCenterIfOutsideViewport?.(target);
    } finally { syncingPdf = false; }
  }
  function visiblePages() {
    if (!viewer?.pdfDocument) return [];
    const visible = viewer._getVisiblePages?.()?.views;
    if (visible?.length) return visible.map(page => page.id);
    const rect = viewer.container.getBoundingClientRect(), pages = [];
    for (const div of viewer.viewer.querySelectorAll(".page[data-page-number]")) {
      const box = div.getBoundingClientRect();
      if (box.bottom > rect.top && box.top < rect.bottom && box.right > rect.left && box.left < rect.right)
        pages.push(Number(div.dataset.pageNumber));
    }
    return pages.length ? pages : [viewer.currentPageNumber];
  }
  function layerIndex(div, layer = div?.querySelector(".textLayer")) {
    if (!layer?.getClientRects().length) return null;
    const number = Number(div.dataset.pageNumber) || viewer?.currentPageNumber;
    const pdf = viewer?.pdfDocument, columnText = review.locator.columnText(pdf, number);
    const cached = layers.get(div);
    if (cached) {
      if (cached.layer !== layer || cached.pdf !== pdf || cached.columnText !== columnText
        || cached.width !== div.clientWidth || cached.height !== div.clientHeight) clearLayer(div);
      else if (!clearLayer(div, cached.observer.takeRecords())) return cached;
    }
    function invalidate(records) {
      if (stopped || !selectionHighlight || viewer?.pdfDocument !== pdf) return;
      if (!clearLayer(div, records) && records) return;
      queueWarm(number);
      if (!records && !document.getSelection()?.isCollapsed) selectFromPdf();
      else schedule();
    }
    const mapping = review.layerFonts(viewer.getPageView(number - 1), layer, invalidate);
    if (!mapping) return null;
    const parts = [], nodes = new Map(), { raw, breaks, horizontal, parts: items } = columnText || mapping.text;
    // The DOM supplies nodes and fonts; PDF text owns ordering, spaces and offsets.
    for (const part of items) {
      const span = mapping.spans.get(part.item);
      const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      let start = part.start, node;
      while ((node = walker.nextNode())) {
        const end = start + node.textContent.length;
        if (end === start) continue;
        const run = { node, start, end, get font() { return mapping.font(part.item); } };
        nodes.set(node, run);
        parts.push(run);
        start = end;
      }
    }
    const observer = new MutationObserver(invalidate);
    observer.observe(layer, { subtree: true, childList: true, characterData: true, attributes: true });
    const index = new window.PdfSelectionDiff.PdfConnections(review.locator, { layer, raw, parts, nodes, breaks, horizontal, observer, pdf, number, columnText, width: div.clientWidth, height: div.clientHeight });
    layers.set(div, index);
    return index;
  }
  function nativeBoxes(div, queries, targets = [], markers = false, index = layerIndex(div)) {
    if (!index || markers && !targets.length) return { div, index, boxes: [], notices: [], count: 0, pending: !index };
    const { hits, focusHit } = index.locateLayer(queries, targets);
    const result = review.highlights.measureHighlights(div, index, hits, focusHit, markers);
    // Reuse the confirmed PDF item when its counterpart has no measurable text.
    if (!result.notices.length) for (const { marked, source, difference, item, pageNumber } of targets) {
      if (!marked || !source || !difference || difference.missing) continue;
      const viewport = viewer.getPageView(pageNumber - 1)?.viewport;
      const point = item && viewport?.convertToViewportPoint(item.transform[4], item.transform[5]);
      result.notices.push({ ...difference, source, box: point && {
        x: point[0] / viewport.width, y: (point[1] - item.height * viewport.scale) / viewport.height,
        w: 0, h: item.height * viewport.scale / viewport.height } });
    }
    return Object.assign(result, { div, index });
  }
  function paint(div, boxes, notices, side) {
    publishDifferences(div, review.highlights.paintHighlight(div, boxes, options.color), notices, false, side);
  }
  function publishDifferences(div, painted, notices, pointer = false, side) {
    // Publish mapping data only. The review adapter chooses where and how to show it.
    if (!notices.length || notified) return;
    const editor = currentEditor(), model = editor?.getModel(), selected = contexts, interaction = interactionId;
    setTimeout(function publish() {
      if (!selectionHighlight || stopped || interaction !== interactionId || selected !== contexts || notified
        || div && !div.isConnected || painted && (!painted.node.isConnected || review.highlights.getHighlight(div, pointer) !== painted)) return;
      // Opening review selects its candidate; wait until the user's drag ends.
      if (selecting) { pendingDifference = publish; return; }
      notified = true;
      if (api.dismissed === interactionId) return;
      notices[0].anchorElement = div;
      const anchor = review.noticeAnchor(notices[0]);
      window.dispatchEvent(new CustomEvent('pdf-selection-difference', { detail: {
        editor, model, pdf: viewer?.pdfDocument, notices, anchor, interactionId, side
      } }));
    }, 0);
  }
  async function refresh(run) {
    if (stopped || !selectionHighlight) return;
    if (!contexts.length || !viewer?.pdfDocument) return paintPages(run);
    const { pdfDocument: pdf, container } = viewer;
    if (locationSearch?.pdf !== pdf) {
      report("searching", { error: null });
      const entries = contexts, marked = entries.every(entry => entry.marked);
      let found = review.locator.findLocations(pdf, entries, marked);
      if (marked && !found.some(hit => hit.targets.length || hit.notice)) found = review.locator.findLocations(pdf, entries);
      const search = locationSearch = { pdf, queries: [], differences: [], notices: [] };
      if (Array.isArray(found)) search.byPage = groupLocations(found, search);
      else found.catch(error => {
        console.warn("[PDF selection highlight] Context search unavailable:", error);
        return entries.map(entry => ({ entry, targets: [] }));
      }).then(locations => {
        if (locationSearch !== search || viewer?.pdfDocument !== pdf) return;
        search.byPage = groupLocations(locations, search);
        schedule();
      });
    }
    const search = locationSearch, firstPage = search.byPage?.keys().next().value;
    publishSources();
    let measured;
    if (!positioned && firstPage != null) {
      await Promise.resolve();
      if (run !== revision || pdf !== viewer?.pdfDocument) return;
      const div = viewer.getPageView(firstPage - 1)?.div;
      if (div) measured = nativeBoxes(div, search.queries, search.byPage.get(firstPage));
      const focus = measured?.focus;
      if (focus) {
        positioned = true;
        const rect = container.getBoundingClientRect(), box = div.getBoundingClientRect();
        const sx = rect.width / container.offsetWidth, sy = rect.height / container.offsetHeight;
        const left = box.left + (div.clientLeft + focus.x * div.clientWidth) * box.width / div.offsetWidth,
          top = box.top + (div.clientTop + focus.y * div.clientHeight) * box.height / div.offsetHeight;
        const bottom = rect.top + (container.clientTop + container.clientHeight) * sy;
        const right = rect.left + (container.clientLeft + container.clientWidth) * sx;
        const vertical = top < rect.top + container.clientTop * sy || top + focus.h * box.height > bottom;
        const horizontal = left < rect.left + container.clientLeft * sx || left + focus.w * box.width > right;
        if (vertical || horizontal) {
          // Revealing text near the page bottom must not expose mostly the next
          // page: PDF.js would report that page and switch the paired HTML file.
          container.scrollBy({
            top: vertical ? Math.min((top - rect.top) / sy - 48, Math.max(0, (box.bottom - bottom) / sy)) : 0,
            left: horizontal ? Math.min((left - rect.left) / sx - 24, Math.max(0, (box.right - right) / sx)) : 0
          });
        }
      } else if (!scrolled) {
        scrolled = true;
        // Let the text layer render before applying the bounded anchor scroll.
        if (firstPage !== viewer.currentPageNumber) viewer.scrollPageIntoView({ pageNumber: firstPage });
      }
    }
    if (run === revision && pdf === viewer?.pdfDocument) return paintPages(run, search, firstPage, measured);
  }
  function groupLocations(locations, search, active) {
    const pages = new Map();
    for (const { entry, notice, targets, queries } of locations) {
      if (search && notice) search.notices.push(notice);
      if (search && !targets.length) search.queries.push(...(queries || [entry.text]));
      for (const target of targets) {
        const { pageNumber, source, difference } = target;
        if (active && source && (active.selection ? active.sourceStart <= source.start && source.end <= active.sourceEnd
          : source.candidateId === active.id)) continue;
        if (!pages.has(pageNumber)) pages.set(pageNumber, []);
        pages.get(pageNumber).push(target);
        if (search && difference) search.differences.push({ pageNumber, ...difference });
      }
    }
    return pages;
  }
  async function paintPages(run, search, firstPage, measured) {
    const pointer = defaultPointer || (!contexts.length && reviewPointer);
    let markers;
    if (!pointer) review.highlights.clearHighlights(true);
    else if (!currentPointer(pointer)) api.clearReviewPointer(pointer.editor);
    else {
      let locations = review.locator.findLocations(pointer.pdf, pointer.entries, pointer === defaultPointer);
      if (!Array.isArray(locations)) {
        locations = await locations;
        if (run !== revision || pointer !== reviewPointer || defaultPointer) return;
        if (!currentPointer(pointer)) return api.clearReviewPointer(pointer.editor);
      }
      markers = groupLocations(locations, null, reviewPointer?.active);
    }
    if (!search && !markers) return;
    const visible = new Set(), pages = [], preview = markers && pointer.editor.getDomNode?.()?.classList.contains('mew-review-preview');
    let matches = 0;
    for (const number of visiblePages()) {
      const previous = number === firstPage && measured;
      const div = previous ? previous.div : viewer.getPageView(number - 1)?.div;
      if (!div) continue;
      visible.add(div);
      const index = previous ? previous.index : layerIndex(div);
      if (search) {
        const targets = search.byPage ? search.byPage.get(number) : contexts;
        const result = previous || nativeBoxes(div, search.queries, targets, false, index);
        paint(div, result.boxes, result.notices);
        matches += result.count;
        pages.push({ pageNumber: number, source: "pdf-text", matches: result.count, pending: !!result.pending });
      }
      if (!markers) continue;
      const { boxes, notices } = nativeBoxes(div, [], markers.get(number) || [], true, index);
      const painted = review.highlights.paintHighlight(div, boxes, options.color, true);
      if (!painted) continue;
      Object.assign(painted, { pointer, notices });
      painted.node.classList.toggle('mew-pdf-default-highlight', pointer === defaultPointer);
      painted.node.classList.toggle('mew-review-preview', !!preview);
    }
    if (markers) review.highlights.clearHighlights(true, visible);
    if (!search || run !== revision) return;
    review.highlights.clearHighlights(false, visible);
    const { byPage, queries, differences, notices } = search;
    if (byPage) publishDifferences(null, null, notices);
    report(byPage ? "idle" : "searching", { pages, matches, differences,
      mode: byPage?.size ? (queries.length ? "mixed" : "exact") : "fallback" });
  }
})().catch(error => console.error(error));
