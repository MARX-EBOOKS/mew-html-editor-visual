const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function fixture(setTimeout = () => {}) {
  let hoverProvider;
  const commands = new Map(), messages = [], calls = [], listeners = {};
  const disposable = { dispose() {} };
  const range = { contains: () => true, intersection: () => range, union: () => range };
  const document = { uri: 'source.html', version: 1 };
  const editor = { document, viewColumn: 2, selection: { ...range, isEmpty: true, active: {} } };
  const panel = {
    active: true, viewColumn: 4,
    reveal() { panel.active = true; calls.push('pdf'); },
    onDidDispose() {},
    webview: {
      onDidReceiveMessage(callback) { listeners.message = callback; return disposable; },
      async postMessage(message) { messages.push(message); return true; }
    }
  };
  const reader = { panel, focusRevision: 0, report(error) { throw error; } };
  const vscode = {
    Range: class { constructor() { return range; } },
    ThemeColor: class {},
    Selection: class {
      constructor(anchor, active) { this.anchor = anchor; this.active = active; }
      isEqual(other) { return this.anchor === other.anchor && this.active === other.active; }
    },
    Hover: class { constructor(contents, range) { this.contents = contents; this.range = range; } },
    MarkdownString: class { constructor(value) { this.value = value; } },
    CodeActionKind: { QuickFix: 'quickfix' },
    TextEditorSelectionChangeKind: { Mouse: 1, Keyboard: 2, Command: 3 },
    workspace: { registerTextDocumentContentProvider: () => disposable, onDidChangeTextDocument: () => disposable },
    languages: {
      registerHoverProvider: (_selector, provider) => { hoverProvider = provider; return disposable; },
      registerCodeActionsProvider: () => disposable,
      registerCompletionItemProvider: () => disposable
    },
    commands: {
      registerCommand(id, callback) { commands.set(id, callback); return disposable; },
      async executeCommand(id, options) { calls.push([id, options]); }
    },
    window: {
      activeTextEditor: editor, createTextEditorDecorationType: () => disposable,
      onDidChangeActiveTextEditor(callback) { listeners.active = callback; return disposable; },
      onDidChangeTextEditorSelection(callback) { listeners.selection = callback; return disposable; },
      async showTextDocument(doc, options) {
        assert.equal(doc, document);
        assert.equal(options.viewColumn, 2);
        panel.active = false; calls.push('html'); return editor;
      }
    }
  };
  function load(name) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve('../pdfdiff/' + name), 'utf8'), {
      module, setTimeout, require: name => name === 'vscode' ? vscode : require('../reader-core.cjs')
    });
    return module.exports;
  }
  const source = reader.pdfSource = load('pdf-selection.js').attach(reader, panel);
  source.document = async () => document;
  vscode.window.visibleTextEditors = [editor];
  reader.current = { uri: document.uri };
  const review = load('replacement-review.js');
  review.register(reader);
  review.attach(reader, panel, source);
  return { reader, panel, source, editor, vscode, calls, messages, hoverProvider, openPdf: () => review.openPdf(reader),
    receive: message => listeners.message(message),
    hover: focus => listeners.message({ type: 'reviewHover', uri: 'source.html', version: 1, range: {}, hover: ['PDF:'], focus }),
    pdf: save => commands.get('mewReader:mew.pdf-difference')({ model: 'source.html', version: 1, save }),
    selection: kind => listeners.selection({ textEditor: editor, kind }) };
}

test('HTML handoff shows its hover; PDF handoff focuses before dispatching popup work', async () => {
  const f = fixture();
  f.hover(true); await tick();
  assert.equal(f.calls[0], 'html');
  assert.equal(f.calls[1][0], 'editor.action.hideHover');
  assert.equal(f.calls[2][1].focus, 'autoFocusImmediately');
  f.calls.length = 0;
  f.panel.webview.postMessage = async message => {
    assert.deepEqual(f.calls, ['pdf']); f.messages.push(message); return true;
  };
  await f.pdf(false);
  assert.equal(f.messages.at(-1).type, 'reviewSourceAction');
  f.hover(false); await tick();
  assert.deepEqual(f.calls, ['pdf'], 'background hover cannot refocus HTML');
});

test('查看HTML briefly restores hover during the switch and stops on interaction', async () => {
  for (const cancel of [null, f => f.selection(1), f => f.selection(2), f => f.editor.document.version++,
    f => f.reader.focusRevision++, f => f.vscode.window.activeTextEditor = undefined]) {
    const timers = [];
    const f = fixture((resolve, delay) => timers.push({ resolve, delay }));
    f.hover(true); await tick();
    assert.equal(timers[0].delay, 500);
    assert.equal(f.calls.at(-1)[1].focus, 'autoFocusImmediately');
    cancel?.(f);
    timers.shift().resolve(); await tick();
    assert.equal(f.calls.filter(([id]) => id === 'editor.action.showHover').length, cancel ? 1 : 2);
    assert.equal(timers.length, 0);
    f.hover(false); await tick();
    assert.equal(timers.length, 0);
  }
});

test('查看HTML uses the whole PDF passage even while the editor reports the previous selection', async () => {
  const f = fixture();
  const passage = { start: 10, end: 30, contains: p => p >= 10 && p <= 30,
    intersection: other => other.end < 10 ? undefined : passage };
  f.source.range = () => passage;
  f.editor.selection = { start: 1, end: 4, active: 4 };
  f.receive({ type: 'reviewHover', uri: 'source.html', version: 1, focus: true, range: {}, hover: ['PDF: before DIFF after'] });
  await tick();
  assert.equal(f.editor.selection.active, 10);
  assert.equal(f.calls.at(-1)[0], 'editor.action.showHover');
  f.selection(f.vscode.TextEditorSelectionChangeKind.Command);
  const hover = f.hoverProvider.provideHover(f.editor.document, 10);
  assert.equal(hover.contents[0].value, 'PDF: before DIFF after');
  assert.equal(hover.range, passage);
  f.editor.selection = new f.vscode.Selection(10, 30);
  f.hover(true); await tick();
  assert.equal(f.editor.selection.active, 10);
  assert.equal(f.editor.selection.anchor, 30);
  Object.assign(f.editor.selection, passage);
  f.selection(f.vscode.TextEditorSelectionChangeKind.Keyboard);
  assert.equal(f.hoverProvider.provideHover(f.editor.document, 10), undefined);
});

test('hidden PDF is revealed in its own group without focusing the active source window', async () => {
  const f = fixture();
  f.panel.active = false;
  f.panel.reveal = (...args) => f.calls.push(args);
  await f.pdf(false);
  assert.deepEqual(f.calls, [[4, false]]);
  assert.equal(f.messages[0].type, 'reviewSourceAction');
});

test('a lingering hover can reopen a closed PDF only for the current source version', async () => {
  const f = fixture();
  f.reader.panel = null;
  f.reader.open = () => f.calls.push('open');
  await f.pdf(false);
  await f.pdf(true);
  f.editor.document.version++;
  await f.pdf(false);
  assert.deepEqual(f.calls, ['open']);
  assert.equal(f.messages.length, 0);
});

test('pending HTML handoff cannot override a later PDF command', async () => {
  const f = fixture(), wait = deferred();
  let reads = 0;
  f.source.document = async () => { if (++reads === 1) await wait.promise; return f.editor.document; };
  f.hover(true);
  await f.pdf(false);
  wait.resolve(); await tick();
  assert.deepEqual(f.calls, ['pdf']);
});

test('pending PDF command cannot override a later HTML handoff', async () => {
  const f = fixture(), wait = deferred();
  let reads = 0;
  f.source.document = async () => { if (++reads === 1) await wait.promise; return f.editor.document; };
  const pending = f.pdf(false);
  f.hover(true); await tick();
  wait.resolve(); await pending;
  assert.equal(f.calls[0], 'html');
  assert.equal(f.calls.some(value => value === 'pdf'), false);
  assert.equal(f.messages.length, 0);
});

test('PDF pointer focus invalidates HTML handoff while it is awaiting the document', async () => {
  const f = fixture(), wait = deferred();
  f.source.document = async () => { await wait.promise; return f.editor.document; };
  f.hover(true);
  // ReaderController handles the trusted pointer/wheel focus message this way.
  ++f.reader.focusRevision; f.panel.reveal();
  wait.resolve(); await tick();
  assert.deepEqual(f.calls, ['pdf']);
});

test('programmatic source selection cannot summon a hover over PDF; save keeps focus', async () => {
  const f = fixture();
  f.selection(f.vscode.TextEditorSelectionChangeKind.Command);
  f.selection(f.vscode.TextEditorSelectionChangeKind.Keyboard);
  await f.pdf(true);
  assert.deepEqual(f.calls, []);
  assert.equal(f.reader.focusRevision, 0);
  assert.equal(f.messages.at(-1).request.save, true);
});

test('native hover keeps trusted review links and rejects stale document versions', async () => {
  const f = fixture(), link = '[查看 PDF](command:mewReader:mew.pdf-difference?%7B%22version%22%3A1%7D)';
  const painted = [];
  f.editor.setDecorations = (_, values) => painted.push(values);
  f.vscode.window.visibleTextEditors.push({ document: f.editor.document, setDecorations: f.editor.setDecorations });
  f.receive({ type: 'reviewDecorations', uri: 'source.html', version: 1,
    decorations: [{ className: 'mew-ocr-diff-text', range: {}, hoverMessage: link }] });
  await tick();
  assert.equal(painted.length, 2);
  assert.equal(painted[0], painted[1], 'both editors reuse the same ranges');
  const hover = f.hoverProvider.provideHover(f.editor.document, {});
  assert.equal(hover.range, painted[0][0].range);
  assert.equal(hover.contents[0].value, link);
  assert.deepEqual(Array.from(hover.contents[0].isTrusted.enabledCommands), ['mewReader:mew.pdf-difference']);
  assert.equal(f.calls.length, 0, 'publishing decorations does not open a popup or steal focus');
  f.editor.document.version++;
  assert.equal(f.hoverProvider.provideHover(f.editor.document, {}), undefined);
});

test('returning to HTML keeps the review once without restoring the native selection', () => {
  const f = fixture();
  f.reader.current = { uri: 'source.html' };
  f.panel.visible = true;
  f.panel.active = false;
  f.selection(2);
  f.receive({ type: 'focusPdf' });
  const caret = f.editor.selection;
  f.editor.selections = [caret];
  f.selection(1);
  assert.equal(f.messages.at(-1).type, 'reviewSourceFocus');
  assert.equal(f.editor.selections[0], caret);
  f.selection(1);
  assert.equal(f.messages.at(-1).type, 'reviewClose');
});

test('View PDF uses the selected range or opens the PDF at the caret', async () => {
  const f = fixture();
  f.reader.current = { uri: 'source.html', volume: { pdfUri: 'book.pdf' } };
  f.reader.panelPdfUri = 'book.pdf';
  f.panel.visible = true;
  f.panel.active = false;
  const caret = f.editor.selection;
  const selected = { isEmpty: false, start: { line: 2, character: 3 }, end: { line: 3, character: 4 } };
  f.editor.selection = selected;
  f.editor.selections = [selected];
  f.selection(2);
  await f.openPdf();
  assert.equal(f.calls.at(-1)[0], 'mewReader:mew.pdf-difference');
  assert.deepEqual(Object.values(f.calls.at(-1)[1].range), [3, 4, 4, 5]);
  f.editor.selection = caret;
  f.editor.selections = [caret];
  f.selection(1);
  assert.equal(f.messages.at(-1).type, 'reviewClose');
  f.reader.open = () => 'open';
  assert.equal(f.openPdf(), 'open');
});
