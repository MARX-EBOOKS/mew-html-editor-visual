const t = typeof module === "object" && module.exports ? require("../i18n.js") : globalThis.MewTranslate || String.raw;
// VS Code owns source UI and edits; PdfLocator supplies every candidate.
if (typeof module === 'object' && module.exports) {
  const vscode = require('vscode');
  const { sameUri, validateReviewEdits } = require('../reader-core.cjs');
  function selectionRequest(reader, document, range) {
    if (range.isEmpty || !reader.panel || !sameUri(document.uri, reader.current?.uri)
      || !sameUri(reader.current.volume.pdfUri, reader.panelPdfUri)) return;
    return { model: document.uri.toString(true), version: document.version,
      range: { startLineNumber: range.start.line + 1, startColumn: range.start.character + 1,
        endLineNumber: range.end.line + 1, endColumn: range.end.character + 1 } };
  }
  module.exports.openPdf = reader => {
    const editor = vscode.window.activeTextEditor;
    const request = editor && selectionRequest(reader, editor.document, editor.selection);
    return request ? vscode.commands.executeCommand('mewReader:mew.pdf-difference', request) : reader.open();
  };
  module.exports.register = reader => vscode.commands.registerCommand('mewReader:mew.pdf-difference', async request => {
    const { panel, pdfSource } = reader;
    if (!panel) {
      const doc = vscode.window.activeTextEditor?.document;
      if (!request.save && doc && doc.uri.toString(true) === request.model && doc.version === request.version)
        return reader.open();
      return;
    }
    const revision = request.save ? reader.focusRevision : ++reader.focusRevision;
    await pdfSource.document({ uri: request.model, version: request.version });
    if (reader.panel !== panel || (!request.save && revision !== reader.focusRevision)) return;
    // The active window can still be the source window while reveal is pending.
    if (!request.save) panel.reveal(panel.viewColumn, false);
    await panel.webview.postMessage({ type: 'reviewSourceAction', action: 'mew.pdf-difference', request });
  });
  module.exports.attach = (reader, panel, source) => {
    const subscriptions = [], previews = new Map();
    let hovers = null, plans = null, popup = null, token = 0, disposed = false, preferenceWrite = Promise.resolve();
    const current = (data, document) => data?.version === document.version && sameUri(document.uri, data.uri);
    const hoverMarkdown = value => {
      const markdown = new vscode.MarkdownString(typeof value === 'string' ? value : value.value);
      markdown.isTrusted = { enabledCommands: ['mewReader:mew.pdf-difference'] }; return markdown;
    };
    function* matches(document, start, end = start) {
      if (!current(plans, document)) return;
      const overlaps = span => span.start <= end && span.end >= start;
      for (const [index, plan] of plans.items.entries()) {
        if (!plan.edits?.length) continue;
        if (plan.range ? overlaps(plan.range) : plan.edits.some(overlaps)) yield { plan, index };
      }
    }
    function replacementText(source, edits, start = 0, end = source.length) {
      let text = '';
      for (const edit of edits) {
        text += source.slice(start, edit.start) + edit.text;
        start = edit.end;
      }
      return text + source.slice(start, end);
    }
    async function edit(document, values) {
      const version = document.version, before = document.getText(), edits = validateReviewEdits(before, values);
      if (!edits.length) return false;
      const editor = source.editors()[0] || await vscode.window.showTextDocument(document, { preserveFocus: true, preview: true });
      await source.document({ uri: document.uri.toString(true), version });
      if (document.getText() !== before) throw new Error(t`原文已变化，请重新审阅。`);
      if (!await editor.edit(builder => {
        for (const value of edits) builder.replace(new vscode.Range(document.positionAt(value.start), document.positionAt(value.end)), value.text);
      }, { undoStopBefore: true, undoStopAfter: true })) throw new Error(t`无法修改当前文件。`);
      return true;
    }
    async function preview(before, after) {
      previews.clear();
      const id = ++token, left = vscode.Uri.parse(`mew-review:/${id}/before.html`), right = vscode.Uri.parse(`mew-review:/${id}/after.html`);
      previews.set(left.toString(), before); previews.set(right.toString(), after);
      await vscode.commands.executeCommand('vscode.diff', left, right, t`PDF 修改预览`, { preserveFocus: true });
    }
    async function runPlan(requestToken, index, action) {
      const saved = plans, plan = saved?.items[index];
      if (!saved || saved.token !== requestToken || !plan) return;
      const document = await source.document({ uri: saved.uri.toString(true), version: saved.version });
      if (plans !== saved) return;
      if (action === 'apply') { await edit(document, plan.edits); await source.publish(); }
      else if (action === 'preview') {
        const before = document.getText();
        await preview(before, replacementText(before, validateReviewEdits(before, plan.edits)));
      }
    }
    const selector = { scheme: 'file', language: 'html' };
    subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('mew-review', {
      provideTextDocumentContent: uri => previews.get(uri.toString()) || ''
    }), vscode.languages.registerHoverProvider(selector, {
      provideHover(document, position) {
        if (current(popup, document) && popup.range.contains(position))
          return new vscode.Hover(popup.markdown, popup.range);
        if (!current(hovers, document)) return;
        const selection = vscode.window.activeTextEditor?.document === document ? vscode.window.activeTextEditor.selection : null;
        const range = selection?.contains(position) ? selection : new vscode.Range(position, position);
        const markdown = [];
        let first;
        for (const mark of hovers.items) {
          if (!mark.range.intersection(range)) continue;
          first ||= mark.range;
          markdown.push(...mark.markdown);
        }
        if (first) return new vscode.Hover(markdown, first.union(range));
      }
    }), vscode.languages.registerCodeActionsProvider(selector, {
      provideCodeActions(document, range) {
        const actions = [];
        const active = vscode.window.activeTextEditor;
        const selection = active?.document === document && active.selection.contains(range) ? active.selection : range;
        const request = selectionRequest(reader, document, selection);
        if (request) {
          const title = t`查看PDF`, value = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
          value.command = { command: 'mewReader:mew.pdf-difference', title, arguments: [request] };
          actions.push(value);
        }
        for (const { plan, index } of matches(document, document.offsetAt(range.start), document.offsetAt(range.end))) {
          const label = plan.title || plan.edits.map(value => value.text || t`删除此处文字`).join('、');
          for (const [action, title] of [['apply', label], ['preview', t`预览替换`]]) {
            const value = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
            value.command = { command: 'mewReader.reviewPlan', title, arguments: [plans.token, index, action] };
            actions.push(value);
          }
        }
        return actions;
      }
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.languages.registerCompletionItemProvider(selector, {
      provideCompletionItems(document, position) {
        const offset = document.offsetAt(position), items = [];
        let before;
        for (const { plan } of matches(document, offset)) {
          before ??= document.getText();
          const edits = validateReviewEdits(before, plan.edits);
          const start = Math.min(plan.range?.start ?? Infinity, edits[0].start);
          const end = Math.max(plan.range?.end ?? 0, edits.at(-1).end);
          const range = new vscode.Range(document.positionAt(start), document.positionAt(end));
          if (range.start.line !== range.end.line) continue;
          const after = replacementText(before, edits, start, end);
          if (/[\r\n]/.test(after)) continue;
          const item = new vscode.CompletionItem(after || t`删除此处文字`, vscode.CompletionItemKind.Text);
          item.range = range; item.insertText = after; item.sortText = '0000';
          item.filterText = before.slice(start, offset); item.detail = plan.label || t`PDF 对照替换`;
          items.push(item);
        }
        return items;
      }
    }), vscode.commands.registerCommand('mewReader.reviewPlan', (id, index, action) => runPlan(id, index, action).catch(reader.report)));
    let returningToSource = panel.active;
    subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
      if (!editor || panel.active) returningToSource = true;
    }));
    subscriptions.push(vscode.window.onDidChangeTextEditorSelection(event => {
      const editor = event.textEditor, { document, selection } = editor;
      const mouse = event.kind === vscode.TextEditorSelectionChangeKind.Mouse;
      const interactive = mouse || event.kind === vscode.TextEditorSelectionChangeKind.Keyboard;
      const isSource = sameUri(document.uri, reader.current?.uri);
      const returning = mouse && returningToSource && panel.visible && selection.isEmpty && isSource;
      if (interactive) returningToSource = false;
      const userSelection = !returning && interactive && !panel.active && editor === vscode.window.activeTextEditor;
      void source.publish(userSelection && isSource).catch(reader.report);
      if (popup && (interactive || !current(popup, document) || !popup.range.contains(selection.active))) popup = null;
      if (mouse) void panel.webview.postMessage({ type: returning ? 'reviewSourceFocus' : 'reviewClose' });
      if (!userSelection) return;
      if (current(hovers, document) && hovers.items.some(mark => mark.range.intersection(selection)))
        void vscode.commands.executeCommand('editor.action.showHover', { focus: 'noAutoFocus' }).then(undefined, reader.report);
    }));
    subscriptions.push(panel.webview.onDidReceiveMessage(message => {
      if (message?.type === 'focusPdf') returningToSource = true;
      if (!['reviewPreference', 'reviewSelection', 'reviewFocus', 'reviewDecorations', 'reviewPlans', 'reviewHover',
        'reviewPreview', 'reviewApply', 'reviewSave'].includes(message?.type)) return;
      const focus = message.type === 'reviewFocus' || message.type === 'reviewHover' && message.focus;
      const revision = focus ? ++reader.focusRevision : reader.focusRevision;
      const active = () => !disposed && reader.panel === panel && revision === reader.focusRevision;
      void (async () => {
        if (disposed || reader.panel !== panel) return;
        if (message.type === 'reviewPreference') {
          if (!['diffHighlight', 'sourceDiffHighlight', 'selectionHighlight', 'allSelectionPopups', 'italicDetection', 'boldDetection', 'textDetection'].includes(message.key)
            || typeof message.value !== 'boolean') return;
          const write = () => message.key === 'allSelectionPopups'
            ? vscode.workspace.getConfiguration('mewReader').update(message.key, message.value, vscode.ConfigurationTarget.Global)
            : reader.context.globalState.update('mewReader.pdfReviewSettings', {
            ...reader.context.globalState.get('mewReader.pdfReviewSettings', {}), [message.key]: message.value });
          return preferenceWrite = preferenceWrite.then(write, write);
        }
        const document = await source.document(message);
        if (message.type === 'reviewSelection') {
          if (active()) source.setSelections(message.selections);
          return;
        }
        if (message.type === 'reviewDecorations') {
          const items = [];
          source.setDecorations(message.decorations, (range, hover) => {
            if (range.isEmpty) {
              const at = range.start;
              range = new vscode.Range(at.line, Math.max(0, at.character - 1), at.line,
                Math.min(document.lineAt(at.line).text.length, at.character + 1));
            }
            items.push({ range, markdown: hover.map(hoverMarkdown) });
          });
          hovers = { uri: document.uri, version: document.version, items };
          return;
        }
        if (message.type === 'reviewPlans') {
          plans = { uri: document.uri, version: document.version, token: ++token, items: message.plans }; return;
        }
        if (focus || message.type === 'reviewHover') {
          if (!active() || !focus && panel.active) return;
          const hit = message.type === 'reviewHover' && source.range(message.range);
          const selection = focus && hit ? new vscode.Selection(hit.end, hit.start) : undefined;
          const editor = focus ? await vscode.window.showTextDocument(document, {
            viewColumn: source.focusColumn(), selection, preserveFocus: false, preview: false
          }) : vscode.window.activeTextEditor;
          if (!hit || !editor || editor.document !== document || !message.hover) return;
          // Auxiliary-window focus state can lag behind an explicit handoff.
          const currentHover = () => active() && document.version === message.version
            && (focus || !panel.active && vscode.window.activeTextEditor === editor && hit.intersection(editor.selection));
          if (focus) await source.document(message);
          if (!currentHover()) return;
          // showTextDocument can return before the source selection catches up.
          if (selection && !selection.isEqual(editor.selection)) editor.selection = selection;
          await vscode.commands.executeCommand('editor.action.hideHover');
          if (!currentHover() || focus && !hit.contains(editor.selection.active)) return;
          const range = focus ? hit : hit.union(editor.selection);
          popup = { uri: document.uri, version: document.version, range, markdown: message.hover.map(hoverMarkdown) };
          const show = () => vscode.commands.executeCommand('editor.action.showHover', { focus: focus ? 'autoFocusImmediately' : 'noAutoFocus' });
          if (!focus) return show();
          // Mouse movement during the window switch can dismiss the native hover.
          const target = popup;
          await show();
          await new Promise(resolve => setTimeout(resolve, 500));
          if (popup !== target || !active() || panel.active
            || vscode.window.activeTextEditor !== editor || !current(target, document) || !selection.isEqual(editor.selection)) return;
          return show();
        }
        if (message.type === 'reviewPreview') {
          if (message.before !== document.getText()) throw new Error(t`原文已变化，请重新预览。`);
          await preview(message.before, message.after);
        } else {
          if (message.source !== document.getText()) throw new Error(t`原文已变化，无法应用旧修改。`);
          if (message.type === 'reviewApply') await edit(document, message.edits);
          else if (!await document.save()) throw new Error(t`保存失败，修改仍未保存。`);
        }
        await source.reply(message, { result: true });
      })().catch(error => {
        if (message.id) void source.reply(message, { error: error.message }).catch(reader.report);
        else if (message.type !== 'reviewPreference') void source.publish().catch(reader.report);
        else reader.report(error);
      });
    }));
    panel.onDidDispose(() => { disposed = true; subscriptions.forEach(value => value.dispose()); previews.clear(); plans = popup = null; });
  };
} else {
// VS Code review: PDF overlays and native source decorations.
(() => {
  'use strict';
  window.ReviewHighlights = { create };
  function create({ document = window.document, classes = {} }) {
    const { selection: selectionClass = 'review-highlight', pointer: pointerClass = 'review-pointer',
      caret: caretClass = 'review-caret', missing: missingClass } = classes;
    const selectionAreas = new Map(), pointerAreas = new Map(), measurements = new WeakMap();
    let marks;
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
      if (!cache || cache.div !== div || cache.width !== width || cache.height !== height) {
        cache = { div, width, height, ranges: new Map() };
        measurements.set(index, cache);
      }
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
              if (previous && !previous.caret && !box.caret && Math.abs(previous.top - box.top) < .5 && Math.abs(previous.height - box.height) < .5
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
      if (previous?.node.isConnected && previous.boxes.length === boxes.length
        && previous.boxes.every((box, i) => box === boxes[i])) return previous;
      if (!boxes.length) {
        previous?.node.remove();
        store.delete(div);
        return;
      }
      const overlay = previous?.node.isConnected ? previous.node : document.createElement("div");
      if (!overlay.isConnected) {
        overlay.className = selectionClass + (pointer ? ' ' + pointerClass : '');
        overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:20;overflow:hidden;contain:strict;";
        div.append(overlay);
      }
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        let mark = overlay.children[i];
        if (!mark) {
          mark = document.createElement("div");
          mark.setAttribute("aria-hidden", "true");
          overlay.append(mark);
        }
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
      for (const [div, painted] of areas) if (!visible.has(div)) {
        painted.node.remove(); areas.delete(div);
      }
    }
    function clearMarks() {
      marks?.collection.clear();
      marks = null;
    }
    function updateSource(editor, key, decorations) {
      // VSCodeController clears its collections when the source changes.
      if (marks?.editor !== editor) {
        clearMarks();
        marks = { editor, collection: editor.createDecorationsCollection() };
      }
      if (marks.key?.length === key.length && key.every((value, i) => value === marks.key[i])) return;
      marks.collection.set(decorations());
      marks.key = key;
    }
    function selectionRange(editor, _event, range) {
      if (marks?.editor !== editor || !range.isEmpty()) return null;
      const { startLineNumber: line, startColumn: column } = range;
      for (const { range: mark, reviewItem } of marks.collection.values()) {
        const { startLineNumber: a, startColumn: from, endLineNumber: b, endColumn: to } = mark;
        if (line < a || line > b || line === b && column > to) continue;
        // A caret on the space just before an insertion can also select it.
        if (line > a || column >= from || a === b && from === to && column + 1 === from
          && /^\s$/u.test(editor.getModel().getValueInRange({ ...mark, startColumn: column })))
          return { range: mark, item: reviewItem };
      }
      return null;
    }
  }
})();

// VS Code review session and PDF-side controls. Candidates belong to PdfLocator.
(() => {
  'use strict';
  const providers = new Map();
  let session = null, generation = 0, lastRequest = null;
  let noticeLayout = null, manualTimer = null;
  let placementFrame = null;
  let panelMoved = false;
  const menu = document.getElementById('replacementFeatures');
  const panel = document.createElement('section');
  panel.className = 'replacement-review compact'; panel.hidden = true;
  panel.dataset.side = 'pdf';
  panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', t`审阅与批量替换`);
  panel.innerHTML = `<div class="review-heading"><strong data-title></strong><span data-position></span><button type="button" data-preview-diff>${t`打开差异预览`}</button><button type="button" data-switch hidden>${t`查看HTML`}</button><button type="button" data-close aria-label="${t`关闭审阅`}">×</button></div>
    <p data-status role="status"></p><div data-comparison></div>
    <div class="review-controls"><button type="button" data-prev aria-label="${t`上一条`}" title="${t`上一条`}">↑</button><button type="button" data-next aria-label="${t`下一条`}" title="${t`下一条`}">↓</button><button type="button" data-save>${t`替换&amp;保存`}</button></div>`;
  document.body.append(panel);
  const fields = Object.create(null);
  const get = name => fields[name] ||= panel.querySelector(`[data-${name}]`);
  function message(text) { get('status').textContent = text; get('status').hidden = !text; }
  function current(state = session) { return state?.selection || state?.items?.[state.position]; }
  function bindSuggestions(editor, provide, plans) {
    editor.bindReviewSuggestions(provide, () => session?.context.editor === editor && valid() ? session : null, plans);
  }
  function currentContext({ provider, context }) {
    return context.editor.document === context.documentModel && context.snapshot === context.documentModel.snapshot
      && (!provider.isCurrent || provider.isCurrent(context));
  }
  function valid() { return session && !session.stale && currentContext(session); }
  function candidates(provider, context) {
    const prepared = context.request?.snapshot, previous = prepared?.context;
    if (previous?.model === context.model && previous.source === context.source && previous.version === context.version)
      return prepared;
    return provider.locator ? provider.locator.reviewItems(context) : provider.provide(context);
  }
  function reviewQueue(result, { provider, context, resumeOffset } = {}) {
    const items = result.items || result, positions = new Map();
    let position = items.length;
    for (const [at, item] of items.entries()) {
      if (typeof item.id !== 'string' || positions.has(item.id) || !item.options?.length)
        throw new Error(t`候选必须有唯一 id 和修改选项`);
      positions.set(item.id, at);
      if (resumeOffset === undefined || position !== items.length) continue;
      if (item.pdfSource) {
        const { index, start, end } = item.pdfSource;
        if (index.starts[start] >= resumeOffset || index.ends[end - 1] > resumeOffset) position = at;
      } else {
        const range = item.range || provider.content({ context, items }, item).range;
        if (range && (context.model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn }) > resumeOffset
          || context.model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }) >= resumeOffset)) position = at;
      }
    }
    return { items, positions, selection: result.selection, position };
  }
  function toggle(provider, enabled) {
    if (!provider?.setEnabled || provider.available?.() === false) return;
    provider.setEnabled(enabled);
    if (!enabled && lastRequest?.id === provider.id) close();
    updateMenu();
  }
  function addFeature(provider) {
    if (!menu) return;
    if (providers.size === 1) menu.replaceChildren();
    const row = document.createElement('div'); row.className = 'review-feature';
    if (provider.setEnabled) {
      const label = document.createElement('label'), input = document.createElement('input');
      input.type = 'checkbox'; input.value = provider.id;
      input.setAttribute('aria-label', t`启用${provider.label}`);
      input.onchange = () => toggle(provider, input.checked);
      label.append(input);
      if (provider.toggleOnly) label.append(document.createTextNode(provider.label));
      row.append(label);
    }
    if (!provider.toggleOnly) {
      const actionable = provider.locator || provider.provide;
      const button = document.createElement(actionable ? 'button' : 'span');
      button.textContent = provider.label;
      if (actionable) {
        button.type = 'button';
        button.onclick = () => {
          const overflow = menu.closest('details');
          if (overflow) overflow.open = false;
          void open(provider.id);
        };
      }
      row.append(button);
    }
    menu.append(row);
    return row;
  }
  function updateMenu() {
    if (!menu) return;
    if (!providers.size) menu.textContent = t`暂无可用的审阅功能`;
    for (const input of menu.querySelectorAll('input')) {
      const provider = providers.get(input.value);
      input.checked = provider.isEnabled?.() !== false;
      input.disabled = provider.available?.() === false;
    }
  }
  function close(dismiss = true, restoreFocus = true) {
    panelMoved = false;
    cancelAnimationFrame(placementFrame); placementFrame = null;
    clearTimeout(manualTimer); manualTimer = null;
    ++generation; lastRequest?.controller?.abort();
    panel.hidden = true; lastRequest = null; noticeLayout = null;
    const previous = session, context = previous?.context; session = null;
    previous?.provider.onClose?.(context, dismiss);
    if (dismiss && restoreFocus && previous && context.editor.getModel() === context.model) {
      const selected = context.editor.getSelection();
      if (!selected.isEmpty()) context.editor.setPosition(selected.getPosition());
    }
  }
  function stale(event) {
    if (!session) return;
    session.selection = undefined;
    ++generation;
    const saved = session;
    // Native document changes use offsets in the previous source.
    const offset = saved.stale ? saved.resumeOffset : saved.anchorOffset ?? 0;
    let resume = offset;
    for (const { rangeOffset, rangeLength, text } of event?.changes || []) {
      if (rangeOffset >= offset) continue;
      resume += rangeOffset + rangeLength <= offset ? text.length - rangeLength : rangeOffset - offset;
    }
    saved.resumeOffset = resume;
    saved.stale = true;
    clearTimeout(manualTimer);
    message(t`正在自动重新计算差异…`); controls();
    manualTimer = setTimeout(() => void refreshAfterEdit(saved), 350);
  }
  function refreshAfterEdit(saved) {
    if (saved.refreshTask) return saved.refreshTask;
    const { provider, context: previous } = saved;
    const { editor, model, documentModel } = previous;
    if (session !== saved || !saved.stale) return;
    if (editor.getModel() !== model || provider.available?.(editor) === false) return;
    const { snapshot } = documentModel, request = ++generation;
    const context = { ...previous, ...snapshot, snapshot, request: { side: previous.request?.side, interactionId: previous.request?.interactionId } };
    return saved.refreshTask = Promise.resolve().then(() => candidates(provider, context)).then(result => {
      if (session !== saved || request !== generation || !currentContext({ provider, context })) return;
      Object.assign(saved, reviewQueue(result, { provider, context, resumeOffset: saved.resumeOffset }), { context, stale: false });
      if (saved.action === 'apply') navigate(saved.position);
      else render(true);
    }).catch(error => {
      if (session === saved && request === generation) message(error.message);
    }).finally(() => {
      saved.refreshTask = null;
      if (session === saved && saved.stale && request !== generation)
        manualTimer = setTimeout(() => void refreshAfterEdit(saved), 0);
    });
  }

  function controls() {
    const item = current(), blocked = !valid() || session.action === 'apply';
    const ready = !blocked && item && !session.action;
    const canApply = ready && session.provider.apply && session.content?.apply !== false;
    get('preview-diff').hidden = !!session?.content?.readOnly;
    get('preview-diff').disabled = !ready;
    get('save').disabled = !window.readerMonaco?.save || !canApply;
    get('save').textContent = session?.stale ? t`更新中....` : t`替换&保存`;
    const { position = 0, items = [], selection } = session || {};
    const [first, last] = selection?.queueRange || [position, position];
    const number = first === last ? Math.min(first + 1, items.length) : `${first + 1}–${last + 1}`;
    get('prev').disabled = blocked || position <= 0;
    get('next').disabled = blocked || last >= items.length - 1;
    get('position').textContent = session && !selection?.readOnly ? `${number} / ${items.length}` : '';
  }
  async function open(id, suppliedEditor, focusId, fallbackPosition = 0, requestData = null) {
    const provider = providers.get(id), target = suppliedEditor || window.readerMonaco.editor;
    if (!requestData && !focusId) requestData = provider?.menuRequest?.(target);
    close(false);
    noticeLayout = provider?.presentation?.({ editor: target, request: requestData });
    lastRequest = { id, editor: target, focusId };
    panel.hidden = false;
    get('prev').parentElement.hidden = false;
    get('title').textContent = provider?.label || t`审阅`;
    get('comparison').replaceChildren();
    controls();
    if (!provider || !target?.getModel() || provider.available?.(target) === false) { message(t`编辑器或审阅文档尚未就绪。`); place(); return; }
    if (!requestData?.snapshot?.selection?.readOnly && provider.isEnabled?.() === false) { message(t`请先在菜单中启用此功能。`); place(); return; }
    const request = ++generation, controller = lastRequest.controller = new AbortController();
    const snapshot = target.document.snapshot;
    const context = { ...requestData?.snapshot?.context, editor: target, model: target.getModel(), ...snapshot,
      signal: controller.signal, documentModel: target.document, snapshot, request: requestData };
    // Keep an opening session so typing while extraction runs schedules a fresh calculation.
    session = { provider, context, items: [], position: 0 };
    message(t`正在计算候选…`); place(target);
    try {
      const result = await candidates(provider, context);
      if (request !== generation || providers.get(id) !== provider) return;
      if (!currentContext(session)) { stale(); return; }
      const queue = reviewQueue(result);
      queue.position = queue.selection?.queueRange[0] ?? queue.positions.get(focusId) ?? Math.max(0, Math.min(fallbackPosition, queue.items.length - 1));
      Object.assign(session, queue);
      render(!!requestData);
    } catch (error) { if (request === generation) {
      if (provider.isCurrent && !provider.isCurrent(context)) stale();
      else { message(error.message); controls(); }
    } }
    finally { if (lastRequest?.controller === controller) delete lastRequest.controller; }
  }
  function render(preserveSelection = false) {
    if (!session) return;
    const item = current(), { editor, model } = session.context;
    const content = session.content = session.provider.content(session, item);
    panel.hidden = false;
    get('title').textContent = content.title || session.provider.label;
    get('prev').parentElement.hidden = !!content.readOnly;
    message(content.message || '');
    comparison(content.comparison);
    controls();
    if (item) {
      const range = preserveSelection && editor.getSelection() || content.range;
      session.anchor = content.range ? model.validateRange(content.range) : range;
      if (range && !session.stale) {
        session.anchorOffset = model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
        if (!preserveSelection) editor.setSelection(session.anchor);
        editor.revealRangeInCenterIfOutsideViewport(session.anchor);
      }
      session.provider.onSelect?.(item, session.context, session.items);
    } else session.provider.onClose?.(session.context);
    place(editor);
  }
  function showHover(provider, context, item, items, focus = false) {
    const { editor, model } = context;
    editor.showReviewHover(provider.content({ context, items }, item).range,
      [window.PdfReviewProvider.sourceHover(item, model, `${editor.getId()}:mew.pdf-difference`)], focus);
  }
  function comparison(rows = []) {
    get('comparison').replaceChildren();
    for (const row of rows) {
      const line = document.createElement('div');
      if (row.label) {
        const label = document.createElement('strong');
        line.dataset.source = row.label;
        label.textContent = `${row.label}: `;
        line.append(label);
      }
      for (const part of row.parts || []) {
        const span = document.createElement(part.changed ? 'mark' : 'span');
        if (part.changed && part.html !== part.pdf && /\s/u.test(part.text)) {
          for (const text of part.text.match(/\r\n|\s|\S+/gu)) {
            if (text.trim()) span.append(text);
            else {
              const blank = document.createElement('span');
              blank.dataset.blank = /[\r\n]/.test(text) ? 'break' : 'space';
              blank.textContent = text;
              span.append(blank);
            }
          }
        } else span.textContent = part.text;
        if (part.vertical) { span.style.verticalAlign = part.vertical; span.style.fontSize = 'smaller'; }
        if (part.bold) span.style.fontWeight = 'bold';
        if (part.italic) span.style.fontStyle = 'italic';
        if (part.changed && part.source && session?.provider.selectComparison) {
          span.style.cursor = 'pointer';
          span.onclick = () => { if (valid()) session.provider.selectComparison(session.context, part); };
        }
        line.append(span);
      }
      get('comparison').append(line);
    }
  }
  function openForSelection(id, target, focusId, request) {
    const sameSession = session?.provider.id === id && session.context.editor === target;
    if (session?.action || (sameSession && session.stale)) return;
    if (sameSession && valid()) {
      const sameInteraction = request?.interactionId !== undefined && request.interactionId === session.context.request?.interactionId;
      // Selection synchronization after our own navigation is not a new review request.
      if (sameInteraction && target.getSelection()?.equalsRange(session.anchor)) { place(target); return; }
      const item = current(), sameItem = item && (session.selection
        ? session.selection === request?.snapshot?.selection : request?.candidateId === item.id);
      session.context.request = { ...session.context.request, ...request, side: session.context.request?.side };
      if (sameItem || sameInteraction && session.provider.containsSelection?.(item, request)) { place(target); return; }
      const at = !session.selection && request?.candidateId ? session.positions?.get(focusId) : undefined;
      if (at !== undefined) {
        if (at === session.position) return place(target);
        session.position = at;
        return render(true);
      }
    }
    if (lastRequest?.controller && lastRequest.id === id && lastRequest.editor === target && lastRequest.focusId === focusId) return;
    return open(id, target, focusId, 0, request);
  }
  async function preview() {
    const item = current();
    if (!item || !valid()) return;
    const saved = session, { editor, documentModel, source } = saved.context;
    try {
      const edits = saved.content.previewEdits ?? item.options[0].edits;
      await editor.previewReview({ before: source, after: source, edits: documentModel.validateEdits(edits) });
    } catch (error) { if (session === saved) message(error.message); }
  }
  async function apply() {
    const saved = session, owner = window.readerMonaco;
    if (!saved || get('save').disabled || !valid()) return;
    const { context, position, items, selection } = saved, { editor, model } = context;
    saved.action = 'apply';
    controls();
    try {
      const result = await saved.provider.apply({ item: current(), items, position, context });
      if (session !== saved) return;
      saved.selection = undefined;
      saved.resumeOffset = result.offset;
      saved.stale = true;
      if (result.position !== undefined) { saved.position = result.position; panelMoved = false; }
      render(true);
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (session !== saved) return;
      await result.apply?.();
      await refreshAfterEdit(saved);

      // A popup refresh must not cancel saving an already applied replacement.
      saved.action = 'save';
      controls();
      if (editor.getModel() !== model) throw new Error(t`文件已切换，未保存替换。`);
      const source = model.getValue();
      if (await owner.save({ followPdf: false, model }) === false) throw new Error(t`保存失败，修改仍未保存，请重试。`);
      if (session === saved && model.getValue() === source && !valid()) message(t`已保存。差异更新中…`);
    } catch (error) {
      if (session !== saved) return;
      if (saved.action === 'apply') {
        saved.position = position;
        saved.selection = selection;
        saved.stale = false;
        if (model.getValue() !== context.source) stale();
        else render(true);
      }
      message(error.message);
    } finally { saved.action = null; controls(); }
  }
  function navigate(position) {
    session.selection = undefined;
    session.position = position;
    render();
  }
  function step(direction) {
    if (!valid() || session.action === 'apply') return;
    const [first, last] = session.selection?.queueRange ?? [session.position, session.position];
    const next = (direction < 0 ? first : last) + direction;
    if (next >= 0 && next < session.items.length) navigate(next);
  }
  function queuePlace() {
    if (!panel.hidden && placementFrame === null) placementFrame = requestAnimationFrame(() => {
      placementFrame = null; place();
    });
  }
  function place(target = session?.context.editor) {
    if (panel.hidden) return;
    get('switch').hidden = target?.splitView !== true;
    if (panelMoved) return;
    const item = current();
    const layout = item && session.provider.presentation?.(session.context, item) || noticeLayout;
    const rect = (layout?.container || document.getElementById('stage')).getBoundingClientRect();
    const left = Math.max(8, rect?.left || 8), right = Math.min(innerWidth - 8, rect?.right || innerWidth - 8);
    panel.style.width = 'max-content';
    panel.style.maxWidth = `${Math.max(0, Math.min(560, right - left))}px`;
    panel.style.maxHeight = `${Math.max(100, Math.min(innerHeight - 16, (rect?.height || innerHeight) * .75))}px`;
    const top = Math.max(8, rect?.top || 8), bottom = Math.min(innerHeight - 8, rect?.bottom || innerHeight - 8);
    const fragment = layout?.anchor;
    const anchor = Math.max(top, Math.min(bottom, fragment?.top ?? (rect?.top || 0) + 40));
    const height = panel.getBoundingClientRect().height;
    const end = fragment?.bottom ?? anchor + 20;
    const roomAbove = Math.max(0, anchor - top - 8), roomBelow = Math.max(0, bottom - end - 8);
    const useAbove = roomAbove >= height || roomAbove >= roomBelow;
    let available = Math.min(height, useAbove ? roomAbove : roomBelow);
    let y = useAbove ? anchor - available - 8 : end + 8;
    if (layout?.highlights?.length) {
      let edge = top;
      available = 0;
      // Each free band ends above a highlight or starts below one.
      for (const box of [...layout.highlights, { top: bottom + 8, bottom }].sort((a, b) => a.top - b.top)) {
        const end = Math.min(bottom, box.top - 8), room = Math.min(height, Math.max(0, end - edge));
        const nextY = end <= anchor ? end - room : edge;
        if (room > available || room > 0 && room === available && Math.abs(nextY + room / 2 - anchor) < Math.abs(y + available / 2 - anchor)) {
          available = room;
          y = nextY;
        }
        edge = Math.max(edge, box.bottom + 8);
      }
    }
    panel.style.visibility = !available ? 'hidden' : '';
    panel.style.maxHeight = `${available}px`;
    panel.style.top = `${y}px`;
    panel.style.left = `${Math.max(left, Math.min(right - panel.offsetWidth, fragment?.left ?? left))}px`;
  }
  get('position').ondblclick = () => { panelMoved = false; place(); };
  get('position').onpointerdown = event => {
    if (event.button !== 0) return;
    const handle = event.currentTarget, box = panel.getBoundingClientRect();
    const dx = event.clientX - box.left, dy = event.clientY - box.top;
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = move => {
      if (!handle.hasPointerCapture(move.pointerId)) return;
      panelMoved = true;
      const bounds = (noticeLayout?.container || document.getElementById('stage')).getBoundingClientRect();
      panel.style.left = `${Math.max(bounds.left, Math.min(bounds.right - panel.offsetWidth, move.clientX - dx))}px`;
      panel.style.top = `${Math.max(bounds.top, Math.min(bounds.bottom - panel.offsetHeight, move.clientY - dy))}px`;
    };
    event.preventDefault();
  };
  get('switch').onclick = () => {
    const item = current();
    if (item) showHover(session.provider, session.context, item, session.items, true);
    else lastRequest?.editor.focus();
  };
  get('close').onclick = () => close();
  get('preview-diff').onclick = () => void preview();
  get('prev').onclick = () => step(-1);
  get('next').onclick = () => step(1);
  get('save').onclick = () => apply();
  panel.addEventListener('keydown', event => event.stopPropagation());
  let returningToWindow = false;
  window.addEventListener('blur', () => { if (!document.hasFocus()) returningToWindow = true; });
  window.addEventListener('message', event => {
    if (event.data?.type === 'reviewSourceFocus') returningToWindow = true;
    if (event.data?.type === 'reviewToggle') {
      const provider = providers.get(event.data.id);
      toggle(provider, provider?.isEnabled?.() === false);
    }
  });
  window.addEventListener('keydown', event => {
    if (!['Alt', 'Control', 'Meta', 'Shift'].includes(event.key) && !event.altKey) returningToWindow = false;
    if (event.key === 'Escape' && !event.isComposing && !panel.hidden) {
      event.preventDefault(); close(true, false);
    }
  }, true);
  window.addEventListener('pointerdown', event => {
    event.keepReview = !panel.hidden && (returningToWindow || !document.hasFocus())
      && event.button === 0 && !event.composedPath().includes(panel);
    returningToWindow = false;
  }, true);
  // Close after the PDF viewer updates interactionId, so pointerup cannot
  // reopen the dismissed passage as a new interaction.
  document.addEventListener('pointerdown', event => {
    if (!event.keepReview && !panel.hidden && !event.composedPath().includes(panel)) close(true, false);
  });
  new ResizeObserver(queuePlace).observe(panel);
  // One native controller lives for the whole webview and disposes its listeners on pagehide.
  window.readerMonaco.onDidChangeModelContent(event => {
    if (session?.action !== 'apply') stale(event);
  });
  window.addEventListener('pagehide', () => close(false, false));
  window.ReplacementReview = {
    open, openForSelection, close, bindSuggestions, showHover, refreshMenu: updateMenu, refreshPresentation: queuePlace,
    isOpenFor(id, target) { return lastRequest?.id === id && lastRequest.editor === target; },
    invalidate(id, changed = () => true) { if (session?.provider.id === id && changed(session.context)) stale(); },
    register(provider) {
      if (!provider?.id || (!provider.locator && typeof provider.provide !== 'function' && typeof provider.setEnabled !== 'function')) throw new Error(t`功能需要 id 和 locator、provide(context) 或 setEnabled(enabled)`);
      if (providers.has(provider.id)) throw new Error(t`审阅功能已注册：${provider.id}`);
      providers.set(provider.id, provider);
      const row = addFeature(provider);
      updateMenu();
      return () => { if (lastRequest?.id === provider.id) close(); row?.remove(); providers.delete(provider.id); updateMenu(); };
    }
  };
  updateMenu();
})();
}
