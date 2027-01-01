// Reusable text-range overlays and Monaco decoration lifecycle. No PDF or review dependencies.
(() => {
  'use strict';
  window.ReviewHighlights = { create };
  function create({ document = window.document, classes = {} }) {
    const { selection: selectionClass = 'review-highlight', pointer: pointerClass = 'review-pointer',
      caret: caretClass = 'review-caret', missing: missingClass } = classes;
    const selectionAreas = new Map(), pointerAreas = new Map(), marks = new Map(), measurements = new WeakMap();
    return { measureHighlights, paintHighlight, clearHighlights, clearMarks, updateSource, selectionRange,
      getHighlight: (div, pointer = false) => (pointer ? pointerAreas : selectionAreas).get(div),
      dispose() { clearHighlights(); clearHighlights(true); clearMarks(); } };
    function measureHighlights(div, index, hits, focusHit, markers = true) {
      const page = div.getBoundingClientRect(), sx = page.width / div.offsetWidth, sy = page.height / div.offsetHeight;
      const width = div.clientWidth * sx, height = div.clientHeight * sy;
      const boxes = [], notices = [];
      let focus = null, range;
      if (!width || !height) return { count: hits.length, focus, boxes, notices };
      let cache = measurements.get(index);
      if (!cache || cache.div !== div || cache.width !== width || cache.height !== height)
        measurements.set(index, cache = { div, width, height, ranges: new Map() });
      const relative = box => ({
        x: (box.left - page.left - div.clientLeft * sx) / width,
        y: (box.top - page.top - div.clientTop * sy) / height,
        w: box.width / width, h: box.height / height, caret: !!box.caret
      });
      const union = (a, b) => {
        const left = Math.min(a.left, b.left), top = Math.min(a.top, b.top), right = Math.max(a.right, b.right);
        return { left, top, right, width: right - left, height: Math.max(a.top + a.height, b.top + b.height) - top };
      };
      for (const hit of hits) {
        const key = `${hit.start}:${hit.end}:${Number(!!hit.endBias)}`;
        let measured = cache.ranges.get(key);
        if (!measured) {
          const areas = [], caret = !index.raw.slice(hit.start, hit.end).trim();
          let noticeBox = null, first = null;
          const at = caret && hit.endBias ? Math.max(0, hit.start - 1) : hit.start;
          for (const part of index.fontRuns(at, caret ? at : hit.end, true)) {
            range ||= (div.ownerDocument || document).createRange();
            range.setStart(part.node, Math.max(0, Math.min(part.node.length, hit.start - part.start)));
            range.setEnd(part.node, Math.max(0, Math.min(part.node.length, (caret ? hit.start : hit.end) - part.start)));
            if (!caret && !range.toString().trim()) continue;
            for (let box of caret ? [range.getBoundingClientRect()] : range.getClientRects()) if ((box.width || caret) && box.height) {
              if (caret) box = { left: box.left - 2, right: box.left + 2, top: box.top, width: 4, height: box.height, caret: true };
              const previous = areas.at(-1);
              if (previous && !caret && Math.abs(previous.top - box.top) < .5 && Math.abs(previous.height - box.height) < .5
                && box.left >= previous.left && box.left <= previous.right + .5) areas[areas.length - 1] = union(previous, box);
              else areas.push(box);
              noticeBox = noticeBox ? union(noticeBox, box) : box;
              first ||= box;
            }
          }
          measured = { boxes: areas.map(relative), box: noticeBox && relative(noticeBox), focus: first && relative(first) };
          // Cache geometry only; source offsets, differences and notices belong to the current request.
          if (noticeBox) cache.ranges.set(key, measured);
          if (cache.ranges.size > 256) cache.ranges.delete(cache.ranges.keys().next().value);
        }
        const first = measured.focus;
        if (first && missingClass && hit.difference?.missing && (markers || first.caret)) {
          boxes.push(measured.marker ||= { ...first, x: first.x - (first.caret ? 0 : 2 / width),
            w: 4 / width, caret: true, missing: true });
        } else boxes.push(...measured.boxes);
        if (hit === focusHit) focus = first;
        if (measured.box) notices.push({ ...hit.difference, box: measured.box, clickBoxes: measured.boxes,
          target: { index, start: hit.start, end: hit.end }, source: hit.source });
      }
      return { count: hits.length, focus, boxes, notices };
    }
    function paintHighlight(div, boxes, color, pointer = false) {
      const store = pointer ? pointerAreas : selectionAreas;
      const previous = store.get(div);
      if (!boxes.length) { previous?.node.remove(); store.delete(div); return; }
      let overlay = previous?.node;
      if (overlay?.isConnected) {
        if (previous.boxes.length === boxes.length && previous.boxes.every((box, i) => box === boxes[i])) return previous;
      } else {
        overlay = document.createElement("div");
        overlay.setAttribute('aria-hidden', 'true');
        overlay.className = selectionClass + (pointer ? ' ' + pointerClass : '');
        overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:20;overflow:hidden;contain:strict;";
        div.append(overlay);
      }
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        const mark = overlay.children[i] || overlay.appendChild(document.createElement('div'));
        mark.style.cssText = `position:absolute;left:${box.x * 100}%;top:${box.y * 100}%;width:${box.w * 100}%;height:${box.h * 100}%;border-radius:2px;pointer-events:none;`;
        mark.style.background = color;
        mark.classList.toggle(caretClass, box.caret);
        if (missingClass) mark.classList.toggle(missingClass, !!box.missing);
      }
      while (overlay.children.length > boxes.length) overlay.lastElementChild.remove();
      const painted = { node: overlay, boxes };
      store.set(div, painted);
      return painted;
    }
    function clearHighlights(pointer = false, visible = new Set()) {
      const areas = pointer ? pointerAreas : selectionAreas;
      for (const [div, painted] of areas) if (!visible.has(div)) { painted.node.remove(); areas.delete(div); }
    }
    function clearMarks() {
      for (const state of marks.values()) { state.collection.clear(); state.subscription?.dispose(); }
      marks.clear();
    }
    function updateSource(editor, key, decorations) {
      let state = marks.get(editor);
      if (!state) {
        state = { collection: editor.createDecorationsCollection() };
        state.subscription = editor.onDidChangeModel?.(() => { state.key = null; state.collection.clear(); });
        marks.set(editor, state);
      }
      if (state.key?.length === key.length && key.every((value, i) => value === state.key[i])) return;
      state.values = decorations();
      state.collection.set(state.values);
      editor.render?.(true);
      state.key = key;
    }
    function selectionRange(editor, event, range) {
      // A text drag owns its full range, even when it ends on a diff marker.
      const state = marks.get(editor);
      if (!state?.collection.length || event?.source === 'replacement-review-close' || !event?.lineRange && !range.isEmpty?.()) return null;
      const position = event?.position || range.getStartPosition();
      const node = editor.getDomNode?.(), box = event?.clientX !== undefined && node?.getBoundingClientRect();
      for (let i = 0; i < state.collection.length; i++) {
        const mark = state.collection.getRange(i);
        if (!mark) continue;
        const hit = event?.lineRange ? mark.intersectRanges(event.lineRange) : mark.containsPosition(position)
          && (mark.isEmpty() || event?.source === 'keyboard' || position.lineNumber !== mark.endLineNumber || position.column !== mark.endColumn
            || box && event.clientX < box.left + editor.getScrolledVisiblePosition(position)?.left * box.width / node.offsetWidth);
        // Missing text beside a space must also be reachable from that space.
        if (hit || !event?.lineRange && mark.isEmpty() && position.lineNumber === mark.startLineNumber
          && position.column + 1 === mark.startColumn && /^\s$/u.test(editor.getModel().getValueInRange({
            startLineNumber: position.lineNumber, startColumn: position.column,
            endLineNumber: mark.startLineNumber, endColumn: mark.startColumn })))
          return { range: mark, item: state.values[i]?.reviewItem };
      }
      return null;
    }
  }
})();

// Shared review popup, session, navigation and saving. Providers own content and actions.
(() => {
  'use strict';
  const t = globalThis.MewTranslate || String.raw;
  const providers = new Map(), editorSuggestions = new Map(), previewKey = 'mew-review-preview';
  let session, view, lastRequest, menuOrder = 0, generation = 0;
  let widget = null, manualTimer = null, placementFrame = null, panelMoved = false;
  const revisionMarks = window.ReviewHighlights.create({ document });
  const menu = document.getElementById('replacementFeatures');
  const panel = element('section', { className: 'replacement-review', hidden: true, tabIndex: -1 });
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', t`审阅与批量替换`);
  panel.innerHTML = `<div class="review-heading"><strong data-title></strong><span data-position></span><button type="button" data-switch hidden></button><button type="button" data-close aria-label="${t`关闭审阅`}">×</button></div>
    <p data-status role="status"></p><div data-comparison></div><div data-options class="review-options"></div>
    <div class="review-controls"><button type="button" data-prev aria-label="${t`上一条`}" title="${t`上一条`}">↑</button><button type="button" data-next aria-label="${t`下一条`}" title="${t`下一条`}">↓</button><button type="button" data-apply aria-pressed="false" title="${t`开启或关闭修改预览，不更改正文`}">${t`预览`}</button><button type="button" data-advance>${t`应用并下一条`}</button><button type="button" data-save>${t`替换&amp;保存`}</button></div>
    <details data-expanded><summary>${t`差异预览与批量操作`}</summary><div class="review-controls"><label><input type="checkbox" data-file>${t`整个文件 diff`}</label><button type="button" data-all>${t`应用全部候选的所选方案`}</button></div><div data-preview data-review-preview></div></details>`;
  document.body.append(panel);
  const ui = Object.create(null);
  for (const node of panel.querySelectorAll('*')) for (const name in node.dataset) ui[name] = node;
  function element(tag, properties = {}, ...children) {
    const node = Object.assign(document.createElement(tag), properties);
    if (children.length) node.append(...children);
    return node;
  }
  const ownerOf = editor => editor?.getDomNode()?.ownerDocument.defaultView;
  function workspace() {
    const owner = ownerOf(session?.context.editor);
    return owner?.mewWorkbench || owner?.readerMonaco;
  }
  function message(text) { ui.status.textContent = text; ui.status.hidden = !text; }
  function current(state = session) { return state?.selection || state?.items?.[state.position]; }
  function selectedEdits(all = false) {
    const { content, provider, choices, items, context } = session, item = current();
    return content[all ? 'allEdits' : 'edits'] || (all ? items : provider.matchingItems?.(item, context, items) || [item])
      .flatMap(entry => entry?.options.find(value => value.id === choices.get(entry.id))?.edits || []);
  }
  // Providers supply current, validated replacement plans; Monaco owns both menus.
  function bindSuggestions(editor, provide) {
    const owner = ownerOf(editor), api = owner?.monaco, bound = editorSuggestions.get(editor);
    if (owner !== window) return owner?.ReplacementReview?.bindSuggestions(editor, provide);
    if (bound) { if (provide) bound.provide = provide; return; }
    if (!api) return;
    const node = editor.getDomNode();
    editor.updateOptions({ glyphMargin: true });
    node.classList.add('mew-review-suggestions');
    const state = { provide, actions: new Map() }, listeners = [];
    editorSuggestions.set(editor, state);
    updateMenu(providers.values(), [[editor, state]]);
    function* plans(model, range) {
      if (editor.getModel() !== model || editor.getOption(api.editor.EditorOption.readOnly)) return;
      const supplied = state.provide?.(model);
      const items = supplied ? [{ options: supplied }] : session?.context.editor === editor && valid() ? session.items : [];
      const start = model.getOffsetAt(range.getStartPosition()), end = model.getOffsetAt(range.getEndPosition());
      const overlaps = span => span.start <= end && span.end >= start;
      for (const { options } of items) for (const value of options) {
        if (!value.edits?.length || !(value.range ? overlaps(value.range) : value.edits.some(overlaps))) continue;
        try { yield { ...value, edits: editor.document.validateEdits(value.edits) }; }
        catch { /* Ignore stale edits. */ }
      }
    }
    // Route our native Preview actions to the existing revision highlights.
    const controller = editor.getContribution('editor.contrib.codeActionController');
    const { _actionWidgetService: widgets, applyCodeAction } = controller;
    let hovering = false;
    const clearHover = () => {
      if (!hovering) return;
      hovering = false;
      showRevision(editor, session?.context.editor === editor && valid() && ui.apply.getAttribute('aria-pressed') === 'true');
    };
    controller._actionWidgetService = {
      get isVisible() { return widgets.isVisible; }, hide: widgets.hide.bind(widgets),
      show: (id, supportsPreview, items, delegate, ...args) => {
        if (items.some(item => item.item?.action.reviewPreview)) items = [{ kind: 'header', label: t`替换与预览` },
          ...items.filter(item => item.kind !== 'header' || item.group?.kind?.value !== '')];
        widgets.show(id, supportsPreview, items, { ...delegate, onHover(action, token) {
          if (action.action.reviewPreview) { hovering = true; action.action.reviewPreview(); }
          else clearHover();
          return delegate.onHover?.(action, token);
        }, onHide(didCancel) { clearHover(); delegate.onHide?.(didCancel); } }, ...args);
        const widget = node.querySelector('.action-widget');
        if (widget) widget.onmouseout = ({ relatedTarget }) => {
          if (!widget.contains(relatedTarget?.closest?.('.action'))) clearHover();
        };
      }
    };
    controller.applyCodeAction = function(action, retrigger, preview, reason) {
      hovering = false;
      return preview && action.action.reviewPreview ? action.action.reviewPreview()
        : applyCodeAction.call(this, action, retrigger, preview, reason);
    };
    listeners.push(api.languages.registerCodeActionProvider('*', { provideCodeActions(model, range) {
      const actions = [], versionId = model.getVersionId(), resource = model.uri;
      if (model === editor.getModel() && !range.isEmpty() && editor.getAction('mew.pdf-difference')) {
        const title = t`查看PDF`;
        actions.push({ title, kind: 'quickfix', command: { id: `${editor.getId()}:mew.pdf-difference`, title,
          arguments: [{ model: resource.toString(), version: versionId, range }] } });
      }
      for (const { title, edits } of plans(model, range)) actions.push({
        title: title || edits.map(edit => edit.text || t`删除此处文字`).join('、'), kind: 'replace',
        reviewPreview() {
          if (editor.getModel() === model && model.getVersionId() === versionId
            && !editor.getOption(api.editor.EditorOption.readOnly)) showRevision(editor, false, this, edits);
        },
        edit: { edits: edits.map(({ start, end, text }) => ({ resource, versionId, textEdit: { range: editor.document.rangeAt(start, end), text } })) }
      });
      return { actions, dispose() {} };
    } }, { providedCodeActionKinds: ['quickfix', 'replace'] }));
    // Navigation and preview leave the available actions unchanged.
    state.refreshActions = items => {
      if (state.items === items) return;
      state.items = items;
      controller._trigger({ type: api.languages.CodeActionTriggerType.Auto });
    };
    // Match built-in language providers' priority so HTML completions cannot hide review suggestions.
    listeners.push(api.languages.registerCompletionItemProvider(api.languages.getLanguages().map(language => language.id), {
      provideCompletionItems(model, position) {
        const suggestions = [], offset = model.getOffsetAt(position);
        let source;
        for (const { range, edits, label } of plans(model, api.Range.fromPositions(position))) {
          source ??= editor.document.snapshot.source;
          // validateEdits already sorted the non-overlapping edits.
          const start = Math.min(range?.start ?? Infinity, edits[0].start);
          const end = Math.max(range?.end ?? 0, edits.at(-1).end);
          const replacementRange = editor.document.rangeAt(start, end);
          if (replacementRange.startLineNumber !== replacementRange.endLineNumber) continue;
          let text = '', at = start;
          const documentation = [];
          for (const edit of edits) {
            text += source.slice(at, edit.start) + edit.text;
            at = edit.end;
            documentation.push(`${JSON.stringify(source.slice(edit.start, edit.end))} → ${JSON.stringify(edit.text)}`);
          }
          text += source.slice(at, end);
          if (/[\r\n]/.test(text)) continue;
          suggestions.push({
            label: { label: text || t`删除此处文字`, description: t`对照替换` },
            kind: api.languages.CompletionItemKind.Text, detail: label, documentation: documentation.join('\n'),
            filterText: source.slice(start, offset), sortText: '0000', insertText: text, range: replacementRange
          });
        }
        return { suggestions, incomplete: true };
      }
    }));
    let timer;
    const suggest = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const model = editor.getModel(), position = editor.getPosition();
        if (!editor.inComposition && editor.hasTextFocus() && model && position
          && !plans(model, api.Range.fromPositions(position)).next().done)
          editor.trigger('replacement-review', 'editor.action.triggerSuggest', {});
      }, 180);
    };
    listeners.push(editor.onDidType(suggest), editor.onDidPaste(suggest),
      editor.onDidChangeCursorPosition(() => clearTimeout(timer)),
      editor.onDidChangeModelContent(event => {
        if (session?.context.editor === editor && !session.applying) stale(event);
        else revisionMarks.updateSource(editor, [], () => []);
      }),
      editor.onDidCompositionEnd(() => { suggest(); if (session?.context.editor === editor) resumeEdit(); }),
      editor.onDidDispose(() => state.dispose()));
    state.dispose = () => {
      if (session?.context.editor === editor) close(false, false);
      clearTimeout(timer);
      Object.assign(controller, { applyCodeAction, _actionWidgetService: widgets });
      state.actions.forEach(({ action }) => action.dispose());
      listeners.forEach(listener => listener.dispose());
      editorSuggestions.delete(editor);
      node.classList.remove('mew-review-suggestions');
    };
  }
  function showRevision(editor, enabled, item = current(), edits) {
    const { document: doc } = editor, content = enabled && session.content;
    const key = edits ? [item] : enabled ? [doc.snapshot, item, session.choices.get(item?.id)] : [];
    revisionMarks.updateSource(editor, key, () => {
      const marks = [];
      for (const edit of edits ?? (enabled ? content.previewEdits ?? selectedEdits() : [])) {
        const range = doc.rangeAt(edit.start, edit.end);
        if (edit.options) { marks.push({ range, options: edit.options }); continue; }
        const original = editor.getModel().getValueInRange(range);
        for (const part of window.PdfSelectionDiff.textDiff(original, edit.text, true).parts) {
          if (!part.changed) continue;
          marks.push({ range: doc.rangeAt(edit.start + part.start, edit.start + part.end),
            options: { description: 'Revision preview', stickiness: 1, showIfCollapsed: true,
              inlineClassName: part.end > part.start ? 'mew-review-current' : undefined,
              after: part.pdf ? { content: part.pdf, inlineClassName: 'mew-review-proposed', cursorStops: 0 } : undefined } });
        }
      }
      if (enabled) marks.push(...(content.previewDecorations || []));
      return marks;
    });
  }
  function opposite(state, layout = state.provider.presentation?.(state.context, current(state))) {
    if (!layout?.switchable) return null;
    const request = { ...state.context.request, side: layout.side === 'pdf' ? 'html' : 'pdf' };
    const peer = state.provider.presentation({ ...state.context, request }, current(state));
    return peer?.host && peer.host !== window.ReplacementReview ? { ...peer, request } : null;
  }
  function contextCurrent(provider, context) {
    return context.editor.document === context.documentModel && context.snapshot === context.documentModel.snapshot
      && (!provider.isCurrent || provider.isCurrent(context));
  }
  function valid() { return session && !session.stale && contextCurrent(session.provider, session.context); }
  function validateCandidates(result, previous, resume) {
    const choices = new Map(), positions = new Map(), items = result.items || result;
    let position = items.length, firstUnmapped;
    for (const [at, item] of items.entries()) {
      const { id, options, pdfSource } = item;
      if (typeof id !== 'string' || positions.has(id) || !options?.length) throw new Error(t`候选必须有唯一 id 和修改选项`);
      positions.set(id, at);
      choices.set(id, result.choices?.get(id) || previous?.get(id) || options[0].id);
      const ids = options.length > 1 ? new Set() : null;
      for (const { id } of options) {
        if (typeof id !== 'string' || ids?.has(id)) throw new Error(t`修改选项必须有唯一 id`);
        ids?.add(id);
      }
      if (!resume || position !== items.length) continue;
      if (!pdfSource) { firstUnmapped ??= at; continue; }
      const { index, start, end } = pdfSource;
      if (index.starts[start] >= resume.resumeOffset || index.ends[end - 1] > resume.resumeOffset) position = at;
    }
    // A provider can derive its ranges from the complete set of choices.
    if (firstUnmapped !== undefined) {
      const state = { ...resume, items, choices }, { model } = state.context;
      for (let at = firstUnmapped; at < position; at++) {
        const item = items[at];
        if (item.pdfSource) continue;
        const range = item.range || state.provider.content(state, item).range;
        if (range && (model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn }) > state.resumeOffset
          || model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }) >= state.resumeOffset)) position = at;
      }
    }
    return { items, choices, positions, selection: result.selection, position };
  }
  function updateMenu(features = providers.values(), editors = editorSuggestions) {
    if (menu && !providers.size) menu.textContent = t`暂无可用的审阅功能`;
    for (const { provider, input, order } of features) {
      if (!provider.setEnabled) continue;
      const { id, label } = provider, enabled = provider.isEnabled?.() !== false, available = provider.available?.() !== false;
      if (input) { input.checked = enabled; input.disabled = !available; }
      for (const [editor, { actions }] of editors) {
        const previous = actions.get(id);
        if (available && previous?.enabled === enabled) continue;
        previous?.action.dispose();
        if (!available) { actions.delete(id); continue; }
        const action = editor.addAction({
          id: `replacement-review.toggle.${id}`, label: enabled ? t`关闭${label}` : t`启用${label}`,
          contextMenuGroupId: 'replacement-review.settings', contextMenuOrder: order, run: () => toggle(provider, !enabled)
        });
        actions.set(id, { enabled, action });
      }
    }
  }
  function register(provider) {
    const { id, label, toggleOnly, setEnabled } = provider || {};
    if (!id || (!provider.locator && typeof provider.provide !== 'function' && typeof setEnabled !== 'function')) throw new Error(t`功能需要 id 和 locator、provide(context) 或 setEnabled(enabled)`);
    if (providers.has(id)) throw new Error(t`审阅功能已注册：${id}`);
    const row = menu && element('div', { className: 'review-feature' });
    const input = row && setEnabled && element('input', { type: 'checkbox', value: id });
    if (input) {
      input.setAttribute('aria-label', t`启用${label}`);
      row.append(element('label', {}, input, toggleOnly ? label : ''));
    }
    if (row && !toggleOnly) row.append(provider.locator || provider.provide
      ? element('button', { type: 'button', textContent: label, value: id }) : element('span', { textContent: label }));
    if (!providers.size) menu?.replaceChildren();
    menu?.append(row);
    const feature = { provider, input, order: ++menuOrder };
    providers.set(id, feature);
    updateMenu([feature]);
    return () => {
      if (lastRequest?.id === id) close();
      for (const { actions } of editorSuggestions.values()) {
        actions.get(id)?.action.dispose();
        actions.delete(id);
      }
      row?.remove(); providers.delete(id);
      if (!providers.size) updateMenu();
    };
  }
  if (menu) menu.onclick = ({ target }) => {
    if (target.type === 'checkbox') return toggle(providers.get(target.value)?.provider, target.checked);
    if (target.type !== 'button') return;
    menu.closest('details')?.removeAttribute('open');
    void open(target.value);
  };
  function toggle(provider, enabled) {
    if (!provider?.setEnabled || provider.available?.() === false) return;
    provider.setEnabled(enabled);
    if (!enabled && lastRequest?.id === provider.id) close();
    updateMenu();
  }
  function clearPreview() {
    const previous = view?.getModel();
    view?.setModel(null);
    // Monaco releases the previous diff view model on the next event-loop turn.
    if (previous) setTimeout(() => { previous.original.dispose(); previous.modified.dispose(); }, 0);
  }
  function mount(target) {
    const api = ownerOf(target)?.monaco;
    if (!api || !['addContentWidget', 'layoutContentWidget', 'removeContentWidget'].every(name => typeof target?.[name] === 'function')) return;
    widget = {
      editor: target,
      getId: () => 'mew.replacement-review', getDomNode: () => panel,
      allowEditorOverflow: false, suppressMouseDown: false,
      getPosition() {
        if (panel.hidden) return null;
        const range = session?.anchor;
        return { position: range ? { lineNumber: range.startLineNumber, column: range.startColumn } : target.getPosition(),
          preference: [api.editor.ContentWidgetPositionPreference.ABOVE, api.editor.ContentWidgetPositionPreference.BELOW] };
      }
    };
    panel.dataset.contentWidget = '';
    panel.style.cssText = '';
    target.addContentWidget(widget);
  }
  function close(dismiss = true, restoreFocus = true) {
    panelMoved = false;
    cancelAnimationFrame(placementFrame); placementFrame = null;
    clearTimeout(manualTimer);
    ++generation; lastRequest?.controller?.abort();
    for (const listener of lastRequest?.listeners || []) listener?.dispose();
    revisionMarks.clearMarks();
    clearPreview(); panel.hidden = true; lastRequest = null;
    if (widget) { widget.editor.removeContentWidget(widget); widget = null; document.body.append(panel); delete panel.dataset.contentWidget; panel.removeAttribute('widgetid'); panel.style.cssText = ''; }
    const previous = session, context = previous?.context; session = null;
    editorSuggestions.get(context?.editor)?.refreshActions();
    previous?.provider.onClose?.(context, dismiss);
    if (!dismiss || !previous) return;
    const { editor, model } = context, selected = editor.getModel() === model && editor.getSelection();
    if (selected && !selected.isEmpty() && (restoreFocus || editor.getDomNode()?.ownerDocument !== document))
      editor.setPosition(selected.getPosition(), 'replacement-review-close');
    opposite(previous)?.host.close(false, false);
    if (restoreFocus && panel.dataset.side !== 'pdf') editor.focus();
  }
  function stale(event) {
    if (!session) return;
    const offset = session.stale ? session.resumeOffset : session.anchorOffset ?? 0;
    ++generation;
    session.selection = undefined;
    session.resumeOffset = offset;
    // All changes in the event refer to offsets before this edit.
    for (const { rangeOffset, rangeLength, text } of event?.changes || []) {
      if (rangeOffset >= offset) continue;
      session.resumeOffset += rangeOffset + rangeLength <= offset ? text.length - rangeLength : rangeOffset - offset;
    }
    if (!session.stale) {
      session.stale = true;
      message(t`正在自动重新计算差异…`); controls();
    }
    resumeEdit(350);
  }
  function resumeEdit(delay = 0) {
    const saved = session;
    clearTimeout(manualTimer);
    if (saved?.stale && !saved.context.editor.inComposition) manualTimer = setTimeout(() => void refreshAfterEdit(saved), delay);
  }
  async function refreshAfterEdit(saved, focus = false) {
    if (saved.refreshTask) return saved.refreshTask;
    const { provider, context } = saved, { editor, model, documentModel } = context;
    if (session !== saved || !saved.stale || editor.inComposition || editor.getModel() !== model || provider.available?.(editor) === false) return;
    const { snapshot } = documentModel, version = ++generation;
    const next = { ...context, ...snapshot, snapshot, request: { side: context.request?.side, interactionId: context.request?.interactionId } };
    return saved.refreshTask = loadCandidates(saved, next, !focus).finally(() => {
      saved.refreshTask = null;
      if (session === saved && version !== generation) resumeEdit();
    });
  }
  async function loadCandidates(saved, context, preserve) {
    const { request, editor, model } = context, { focusId, fallback } = lastRequest;
    const { provider } = saved, version = generation;
    const resume = saved.stale, prepared = request?.snapshot, previous = prepared?.context;
    try {
      if (resume) await Promise.resolve();
      const reuse = previous?.model === model && previous.source === context.source && previous.version === context.version;
      let result = reuse ? prepared : provider.locator ? provider.locator.reviewItems(context) : provider.provide(context);
      if (result?.then) result = await result;
      if (version !== generation) return;
      if (editor.getModel() !== model || !contextCurrent(provider, context)) { if (!resume) stale(); return; }
      const queue = request?.mirror && result === prepared ? { ...prepared, choices: new Map(prepared.choices) }
        : validateCandidates(result, resume ? saved.choices : prepared?.choices, resume && { ...saved, context });
      if (!resume) queue.position = queue.selection?.queueRange[0] ?? queue.positions.get(focusId ?? request?.candidateId)
        ?? Math.max(0, Math.min(fallback, queue.items.length - 1));
      Object.assign(saved, queue, { context, stale: false });
      if (resume && !preserve) navigate(queue.position);
      else render(preserve, !!request?.mirror);
    } catch (error) {
      if (version !== generation) return;
      if (!resume && provider.isCurrent?.(context) === false) stale();
      else { message(error.message); controls(); }
    } finally { saved.opening = false; }
  }
  function controls() {
    if (session?.stale) { clearPreview(); revisionMarks.clearMarks(); }
    const blocked = !valid() || !!session.applying;
    ui.apply.disabled = blocked || !current() || !!session.saving;
    ui.advance.disabled = ui.all.disabled = ui.apply.disabled || !session.provider.apply || session.content?.apply === false;
    ui.save.hidden = !!ownerOf(session?.context.editor)?.MEWBackend?.issueMode;
    ui.save.disabled = ui.save.hidden || ui.advance.disabled || !workspace()?.save;
    ui.save.textContent = session?.stale ? t`更新中....` : t`替换&保存`;
    const { position = 0, items = [], selection } = session || {};
    const [first, last] = selection?.queueRange || [position, position];
    const number = first === last ? Math.min(first + 1, items.length) : `${first + 1}–${last + 1}`;
    ui.prev.disabled = blocked || first <= 0;
    ui.next.disabled = blocked || last >= items.length - 1;
    ui.position.textContent = session && !selection?.readOnly ? `${number} / ${items.length}` : '';
  }
  async function open(id, suppliedEditor, focusId, fallbackPosition = 0, requestData = null) {
    const provider = providers.get(id)?.provider, target = suppliedEditor || window.mewWorkbench?.editor || window.readerMonaco?.editor;
    if (!requestData && !focusId) requestData = provider?.menuRequest?.(target);
    const placement = provider?.presentation?.({ editor: target, request: requestData });
    if (placement?.host && placement.host !== window.ReplacementReview) return placement.host.open(id, target, focusId, fallbackPosition, requestData);
    close(false);
    lastRequest = { id, editor: target, focusId, fallback: fallbackPosition, placement };
    panel.hidden = false;
    ui.expanded.hidden = panel.classList.toggle('compact', !!provider?.compact);
    if (ui.expanded.hidden) ui.expanded.open = false;
    ui.prev.parentElement.hidden = ui.advance.hidden = false;
    ui.title.textContent = provider?.label || t`审阅`; ui.options.replaceChildren(); ui.comparison.replaceChildren(); controls();
    const model = target?.getModel(), prepared = requestData?.snapshot;
    if (!provider || !model || provider.available?.(target) === false) { message(t`编辑器或审阅文档尚未就绪。`); return place(); }
    if (!prepared?.selection?.readOnly && provider.isEnabled?.() === false) { message(t`请先在菜单中启用此功能。`); return place(); }
    bindSuggestions(target);
    if (placement?.side !== 'pdf') {
      ownerOf(target)?.readerMonaco?.showSource?.();
      mount(target);
    }
    const { signal } = lastRequest.controller = new AbortController();
    const snapshot = target.document.snapshot;
    const context = { ...prepared?.context, ...snapshot, editor: target, model, signal, documentModel: target.document, snapshot, request: requestData };
    // Typing during extraction must invalidate this same session.
    const saved = session = { provider, context, items: [], position: 0, choices: new Map(), opening: true };
    const listeners = lastRequest.listeners = [target.onDidChangeModel?.(() => close())];
    if (!placement?.eventBus) listeners.push(target.onDidLayoutChange?.(queuePlace), widget ? null : target.onDidScrollChange?.(queuePlace));
    // A peer window or a plain editor has no local suggestion listeners.
    if (!editorSuggestions.has(target)) listeners.push(target.onDidDispose?.(() => close(false, false)),
      target.onDidChangeModelContent?.(event => { if (!saved.applying) stale(event); }), target.onDidCompositionEnd?.(resumeEdit));
    placement?.container?.addEventListener('scroll', queuePlace, { signal });
    placement?.eventBus?.on('textlayerrendered', queuePlace, { signal });
    message(t`正在计算候选…`); place(target, placement);
    return loadCandidates(saved, context, !!requestData);
  }
  function mirror({ provider, context, items, positions, position, choices, selection, stale }, request) {
    const { editor, model } = context;
    if (session?.provider.id !== provider.id || session.context.editor !== editor || session.context.model !== model)
      return open(provider.id, editor, items[position]?.id, position, { ...request, mirror: true,
        snapshot: { context, items, positions, choices, selection } });
    ++generation; clearTimeout(manualTimer);
    Object.assign(session, { items, positions, position, choices: new Map(choices), selection, stale,
      context: { ...context, request, signal: session.context.signal } });
    if (stale) panelMoved = false;
    render(true, true);
  }
  function render(preserveSelection = false, mirrored = false) {
    const { provider, context, items, choices, stale } = session, { editor, model } = context, item = current();
    const layout = provider.presentation?.(context, item) || lastRequest.placement;
    const content = session.content = provider.content?.(session, item) || {};
    let previewEnabled = false;
    try { previewEnabled = !stale && localStorage.getItem(previewKey) === 'true'; } catch {}
    ui.apply.setAttribute('aria-pressed', String(previewEnabled));
    if (!stale) editorSuggestions.get(editor)?.refreshActions(items);
    controls();
    ui.prev.parentElement.hidden = !!content.readOnly;
    message(content.message || ''); comparison(content.comparison);
    ui.title.textContent = content.title || provider.label;
    for (const name of ['advance', 'expanded', 'all']) ui[name].hidden = content[name] === false;
    ui.options.replaceChildren(...(item && content.options || []).map(value => element('label', {}, element('input', {
      type: 'radio', name: 'review-choice', value: value.id, checked: choices.get(item.id) === value.id
    }), value.label)));
    if (item) {
      const range = preserveSelection && editor.getSelection() || content.range;
      session.anchor = content.range ? model.validateRange(content.range) : range;
      if (range && !stale) {
        session.anchorOffset = model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
        if (!preserveSelection) editor.setSelection(session.anchor);
        if (!mirrored) editor.revealRangeInCenterIfOutsideViewport(session.anchor);
      }
      if (!mirrored) provider.onSelect?.(item, context, items, previewEnabled);
    } else if (!mirrored) provider.onClose?.(context);
    if (!stale && ownerOf(editor) === window) showRevision(editor, previewEnabled, item);
    void preview(); place(editor, layout);
    const peer = !mirrored && opposite(session, layout);
    if (peer) peer.host.mirror(session, peer.request);
  }
  ui.options.onchange = ({ target }) => { session.choices.set(current().id, target.value); render(); };
  function comparison(rows = []) {
    ui.comparison.replaceChildren(...rows.map(({ label, parts = [] }) => {
      const line = element('div');
      if (label) { line.dataset.source = label; line.append(element('strong', {}, `${label}: `)); }
      for (const part of parts) {
        const span = element(part.changed ? 'mark' : 'span');
        if (part.changed && part.html !== part.pdf && /\s/u.test(part.text)) {
          for (const text of part.text.match(/\r\n|\s|\S+/gu)) {
            if (text.trim()) span.append(text);
            else span.appendChild(element('span', {}, text)).dataset.blank = /[\r\n]/.test(text) ? 'break' : 'space';
          }
        } else span.textContent = part.text;
        if (part.vertical) { span.style.verticalAlign = part.vertical; span.style.fontSize = 'smaller'; }
        if (part.bold) span.style.fontWeight = 'bold';
        if (part.italic) span.style.fontStyle = 'italic';
        if (part.changed && part.source && session.provider.selectComparison) { span.style.cursor = 'pointer'; span.reviewPart = part; }
        line.append(span);
      }
      return line;
    }));
  }
  function isOpenFor(id, target) { return lastRequest?.id === id && lastRequest.editor === target; }
  function openForSelection(id, target, focusId, request) {
    const sameSession = session && isOpenFor(id, target);
    if (session?.applying || session?.saving || sameSession && session.stale) return;
    if (sameSession && valid()) {
      const sameInteraction = request?.interactionId !== undefined && request.interactionId === session.context.request?.interactionId;
      // Selection synchronization after our own navigation is not a new review request.
      if (sameInteraction && target.getSelection()?.equalsRange(session.anchor)) return place(target);
      const { context, selection, positions, provider } = session;
      context.request = { ...context.request, ...request, side: context.request?.side };
      const at = !selection && request?.candidateId ? positions?.get(request.candidateId) : undefined;
      if (at === session.position || selection && selection === request?.snapshot?.selection
        || sameInteraction && provider.containsSelection?.(current(), request)) return place(target);
      if (at !== undefined) { session.position = at; return render(true); }
    }
    if (sameSession && session.opening && lastRequest.focusId === focusId) return;
    return open(id, target, focusId, 0, request);
  }
  async function preview() {
    if (ui.expanded.hidden || !ui.expanded.open || !valid() || !current()) return;
    const { provider, context: { model, source, documentModel } } = session, request = ++generation;
    const ready = () => request === generation && ui.expanded.open && valid();
    try {
      const api = await window.MewEditorCore.loadMonaco();
      if (!ready()) return;
      const all = ui.file.checked;
      const data = provider.preview ? await provider.preview(session, all)
        : { before: source, after: documentModel.applyEdits(selectedEdits(all)).source, language: model.getLanguageId() };
      if (!data || !ready()) return;
      const { before, after, language = 'plaintext' } = data;
      if (!view) view = api.editor.createDiffEditor(ui.preview, { automaticLayout: true, readOnly: true, originalEditable: false,
        renderSideBySide: false, minimap: { enabled: false }, scrollBeyondLastLine: false, diffAlgorithm: 'advanced' });
      clearPreview();
      view.setModel({ original: api.editor.createModel(before, language), modified: api.editor.createModel(after, language) });
    } catch (error) { if (request === generation) { clearPreview(); message(error.message); } }
  }
  function navigate(position) {
    session.selection = undefined;
    session.position = position;
    render();
  }
  async function apply(all, save = false) {
    const saved = session, { provider, context, position, selection } = saved, { editor, model, documentModel } = context;
    const owner = save && workspace();
    saved.applying = true; controls();
    try {
      const result = await provider.apply({ ...saved, item: current(saved), context: { ...context } }, all);
      if (session === saved && result.offset !== undefined) {
        saved.selection = undefined;
        saved.resumeOffset = result.offset; saved.stale = true;
        if (result.position !== undefined) { saved.position = result.position; panelMoved = false; }
        // Only a deferred edit still has a current document to preview.
        if (result.apply) {
          render(true);
          await new Promise(resolve => document.hidden ? setTimeout(resolve, 0) : requestAnimationFrame(() => setTimeout(resolve, 0)));
          if (session !== saved) return;
          await result.apply();
        }
        await refreshAfterEdit(saved, true);
      } else if (session === saved) {
        const { snapshot } = documentModel;
        Object.assign(saved, validateCandidates(result, saved.choices), { position: result.position,
          context: { ...context, ...snapshot, snapshot, ...result.context } });
        if (saved.context.request) saved.context.request = { ...saved.context.request, snapshot: null };
        if (!valid()) return stale();
        render();
      }
      if (!save) return;
      // A popup refresh must not cancel saving an already applied replacement.
      saved.applying = false; saved.saving = true;
      if (!owner.documents && editor.getModel() !== model) throw new Error(t`文件已切换，未保存替换。`);
      const { source } = documentModel.snapshot;
      if (await owner.save({ followPdf: false, model }) === false) throw new Error(t`保存失败，修改仍未保存，请重试。`);
      if (session === saved && documentModel.snapshot?.source === source && !valid()) message(t`已保存。差异更新中…`);
    } catch (error) {
      if (session !== saved) return;
      if (!saved.saving) {
        Object.assign(saved, { position, selection, stale: false });
        if (documentModel.snapshot?.source !== context.source) stale();
        else render(true);
      }
      message(error.message);
    } finally { saved.applying = saved.saving = false; controls(); }
  }
  function queuePlace() {
    if (!panel.hidden && placementFrame === null) placementFrame = requestAnimationFrame(() => {
      placementFrame = null; place();
    });
  }
  function place(target = session?.context.editor, layout) {
    if (panel.hidden || panelMoved) return;
    layout ||= session?.provider.presentation?.(session.context, current()) || lastRequest?.placement;
    const pdfSide = layout?.side === 'pdf', compact = panel.classList.contains('compact');
    const node = pdfSide ? layout.container : target?.getDomNode(), rect = node?.getBoundingClientRect();
    panel.dataset.side = layout?.side || 'html';
    ui.switch.hidden = !layout?.switchable;
    ui.switch.textContent = layout?.switchLabel || '';
    const left = Math.max(8, rect?.left || 8), right = Math.min(innerWidth - 8, rect?.right || innerWidth - 8);
    panel.style.width = compact ? 'max-content' : `${Math.max(0, Math.min(640, right - left))}px`;
    panel.style.maxWidth = `${Math.max(0, Math.min(compact ? 560 : 640, right - left))}px`;
    panel.style.maxHeight = `${Math.max(100, Math.min(innerHeight - 16, (rect?.height || innerHeight) * .75))}px`;
    if (widget) { widget.editor.layoutContentWidget(widget); return; }
    const range = session?.anchor;
    const position = !pdfSide && range ? target.getScrolledVisiblePosition({ lineNumber: range.startLineNumber, column: range.startColumn }) : null;
    const fragment = layout?.anchor, highlights = pdfSide && layout.highlights;
    const top = Math.max(8, rect?.top || 8), bottom = Math.min(innerHeight - 8, rect?.bottom || innerHeight - 8);
    const anchor = Math.max(top, Math.min(bottom, fragment?.top ?? (rect?.top || 0) + (position?.top ?? 40)));
    const height = panel.getBoundingClientRect().height;
    // Without PDF highlights the anchor itself separates the two available bands.
    const boxes = highlights?.length ? [...highlights].sort((a, b) => a.top - b.top)
      : [{ top: anchor, bottom: fragment?.bottom ?? anchor + (position?.height || 20) }];
    let edge = top, available = 0, y = top;
    boxes.push({ top: bottom + 8, bottom });
    for (const box of boxes) {
      const end = Math.min(bottom, box.top - 8), room = Math.min(height, Math.max(0, end - edge));
      const nextY = end <= anchor ? end - room : edge;
      if (room > available || highlights?.length && room === available && Math.abs(nextY + room / 2 - anchor) < Math.abs(y + room / 2 - anchor)) {
        available = room;
        y = nextY;
      }
      edge = Math.max(edge, box.bottom + 8);
    }
    panel.style.visibility = !available ? 'hidden' : '';
    panel.style.maxHeight = `${available}px`;
    panel.style.top = `${y}px`;
    panel.style.left = `${Math.max(left, Math.min(right - panel.offsetWidth, fragment?.left ?? left + (position?.left || 0)))}px`;
  }
  ui.position.ondblclick = () => { panelMoved = false; place(); };
  ui.position.onpointerdown = event => {
    if (panel.dataset.side !== 'pdf' || event.button !== 0) return;
    const handle = event.currentTarget, box = panel.getBoundingClientRect();
    const dx = event.clientX - box.left, dy = event.clientY - box.top;
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = move => {
      if (!handle.hasPointerCapture(move.pointerId)) return;
      panelMoved = true;
      const bounds = (lastRequest?.placement?.container || document.getElementById('stage')).getBoundingClientRect();
      panel.style.left = `${Math.max(bounds.left, Math.min(bounds.right - panel.offsetWidth, move.clientX - dx))}px`;
      panel.style.top = `${Math.max(bounds.top, Math.min(bounds.bottom - panel.offsetHeight, move.clientY - dy))}px`;
    };
    event.preventDefault();
  };
  function switchSide(editor, notice) {
    if (!valid() || editor && (session.context.editor !== editor || !notice || session.context.request?.notice?.source !== notice.source)) return false;
    const peer = opposite(session)?.host.window;
    if (!peer || peer.closed) return false;
    peer.name ||= `mew-review-${crypto.randomUUID()}`;
    window.open('', peer.name)?.focus();
    peer.document.querySelector('.replacement-review [data-switch]')?.focus({ preventScroll: true });
    return true;
  }
  document.getElementById('reviewBtn')?.addEventListener('click', () => void open('pdf-ocr', window.PdfSelection?.editor));
  panel.onclick = ({ target }) => {
    if (target === ui.close) return close();
    const part = target.closest('mark')?.reviewPart;
    if (!part && target.type !== 'button' || target.disabled || !valid()) return;
    if (part) return session.provider.selectComparison(session.context, part);
    if (target === ui.switch) return switchSide();
    if (target === ui.save || target === ui.all || target === ui.advance) return apply(target === ui.all, target === ui.save);
    if (target === ui.prev || target === ui.next) {
      const next = target === ui.next;
      return navigate((session.selection?.queueRange[next ? 1 : 0] ?? session.position) + (next ? 1 : -1));
    }
    if (target !== ui.apply) return;
    try { localStorage.setItem(previewKey, String(ui.apply.getAttribute('aria-pressed') !== 'true')); } catch { return; }
    render(true);
  };
  ui.file.onchange = () => void preview();
  ui.expanded.ontoggle = () => { void preview(); place(); };
  panel.addEventListener('keydown', event => event.stopPropagation());
  let returningToWindow = !document.hasFocus();
  window.addEventListener('blur', () => { if (!document.hasFocus()) returningToWindow = true; });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing) {
      if (panel.hidden) { revisionMarks.clearMarks(); return; }
      event.preventDefault(); event.stopPropagation();
      close(true, panel.contains(document.activeElement));
      return;
    }
    if (document.hasFocus() && !['Alt', 'Control', 'Meta', 'Shift'].includes(event.key)
      && !(event.key === 'Tab' && event.altKey)) returningToWindow = false;
  }, true);
  document.addEventListener('pointerdown', event => {
    // The click that returns to this window must not dismiss its review popup.
    const returning = event.returningToWindow = returningToWindow || !document.hasFocus();
    returningToWindow = false;
    if (panel.hidden || returning) return;
    const path = event.composedPath();
    if (path.includes(panel) || path[0].closest?.('.lightBulbWidget, [class*="codicon-gutter-lightbulb"], .action-widget, .monaco-menu')) return;
    const editor = session?.context.editor, node = editor?.getDomNode();
    const position = node?.contains(event.target) && editor.getTargetAtClientPoint(event.clientX, event.clientY)?.position;
    // The selection can extend beyond the diff. Monaco needs it intact to start a text drag.
    const selected = position && editor.getSelection(), hasSelection = selected && !selected.isEmpty();
    if (hasSelection && selected.containsPosition(position)) return;
    if (position && session.anchor && node.ownerDocument.defaultView.monaco.Range.containsPosition(session.anchor, position)) return;
    close(true, false);
    if (hasSelection) editor.setPosition(position, 'replacement-review-close');
  }, true);
  new ResizeObserver(queuePlace).observe(panel);
  window.addEventListener('resize', queuePlace);
  document.fonts?.addEventListener('loadingdone', queuePlace);
  window.addEventListener('storage', event => {
    if ((event.key === previewKey || event.key === null) && valid()
      && ui.apply.getAttribute('aria-pressed') !== String(event.newValue === 'true')) render(true);
  });
  window.addEventListener('pagehide', () => { close(); view?.dispose(); for (const state of editorSuggestions.values()) state.dispose(); });
  window.ReplacementReview = {
    window, open, openForSelection, switchSide, close, bindSuggestions, refreshMenu: updateMenu, mirror, isOpenFor, register,
    invalidate(id, changed = () => true) { if (session?.provider.id === id && changed(session.context)) stale(); }
  };
  updateMenu();
})();
