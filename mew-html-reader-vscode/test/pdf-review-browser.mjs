import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../../tests/support/browser.mjs';
const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(new URL('../extension.cjs', import.meta.url));
const source = await readFile(path.join(root, 'extension.cjs'), 'utf8');
const uri = value => ({ scheme: 'file', path: value, toString: () => value });
const htmlUri = uri('file:///pages/1.html'), pdfUri = uri('file:///book.pdf');
const handlers = [], selectionListeners = [], disposable = { dispose() {} };
let text = '<p>Before WRONG after.</p>', version = 1, saves = 0, editCalls = 0, diffCalls = 0;
const original = text, snapshots = [];
class Position {
  constructor(line, character) { this.line = line; this.character = character; }
  isEqual(other) { return this.line === other.line && this.character === other.character; }
}
class Range {
  constructor(a, b, c, d) {
    this.start = typeof a === 'number' ? new Position(a, b) : a;
    this.end = typeof a === 'number' ? new Position(c, d) : b;
    if (this.start.character > this.end.character) [this.start, this.end] = [this.end, this.start];
  }
  contains(position) { return position.character >= this.start.character && position.character <= this.end.character; }
  intersection(range) {
    const start = Math.max(this.start.character, range.start.character), end = Math.min(this.end.character, range.end.character);
    return start <= end ? new Range(0, start, 0, end) : undefined;
  }
  union(range) { return new Range(0, Math.min(this.start.character, range.start.character),
    0, Math.max(this.end.character, range.end.character)); }
}
class Selection extends Range {
  constructor(a, b) { super(a, b); this.anchor = a; this.active = b; }
  isEqual(other) { return this.anchor.character === other.anchor.character && this.active.character === other.active.character; }
}
const document = { uri: htmlUri, get version() { return version; }, get isDirty() { return text !== original; },
  getText: () => text, positionAt: offset => new Position(0, offset), offsetAt: position => position.character,
  save: async () => { saves++; return true; } };
const editor = { document, selections: [new Selection(new Position(0, 0), new Position(0, 0))],
  get selection() { return this.selections[0]; }, set selection(value) { this.selections = [value]; },
  revealRange() {}, setDecorations() {},
  async edit(callback) {
    const edits = [];
    callback({ replace: (range, replacement) => edits.push({ range, replacement }) });
    for (const edit of edits.sort((a, b) => b.range.start.character - a.range.start.character))
      text = text.slice(0, edit.range.start.character) + edit.replacement + text.slice(edit.range.end.character);
    version++; editCalls++; return true;
  }
};
const state = new Map();
const context = { extensionUri: '', subscriptions: [], globalState: { get: (key, fallback) => state.get(key) ?? fallback, update: async (key, value) => state.set(key, value) } };
class MarkdownString { appendText() { return this; } appendMarkdown() { return this; } }
const vscode = { Position, Range, Selection, MarkdownString,
  CodeActionKind: { QuickFix: 'quickfix' },
  TextEditorSelectionChangeKind: { Mouse: 1, Keyboard: 2, Command: 3 },
  languages: Object.fromEntries(['registerHoverProvider', 'registerCodeActionsProvider', 'registerCompletionItemProvider'].map(name => [name, () => disposable])), ThemeColor: class { constructor(id) { this.id = id; } }, TextEditorRevealType: { InCenterIfOutsideViewport: 0 },
  commands: { registerCommand: () => disposable, async executeCommand(command) {
    if (['editor.action.showHover', 'editor.action.hideHover'].includes(command)) return;
    assert.equal(command, 'vscode.diff'); diffCalls++;
  } },
  Uri: { parse: uri, joinPath: (base, ...parts) => `${base}/${parts.join('/')}` },
  window: { activeTextEditor: editor, onDidChangeActiveTextEditor: () => disposable,
    onDidChangeTextEditorSelection(callback) { selectionListeners.push(callback); return disposable; },
    visibleTextEditors: [editor], createTextEditorDecorationType: () => ({ dispose() {} }),
    showTextDocument: async () => editor }, workspace: { getConfiguration: () => ({ get: (key, fallback) => key === 'allSelectionPopups' || fallback }), onDidChangeTextDocument: () => disposable, registerTextDocumentContentProvider: () => disposable, openTextDocument: async () => document } };
const sandbox = { require: name => name === 'vscode' ? vscode : require(name), exports: {}, module: { exports: {} }, console, setTimeout, clearTimeout };
vm.createContext(sandbox);
vm.runInContext(source + '\nexports.pdfHtml=pdfHtml;exports.Controller=ReaderController;', sandbox);
async function hostModule(file) {
  const module = { exports: {} };
  vm.runInNewContext(await readFile(path.join(root, file), 'utf8'), { module,
    require: name => name === 'vscode' ? vscode : require(path.join(root, 'pdfdiff', name)), console });
  return module.exports;
}
const selectionHost = await hostModule('pdfdiff/pdf-selection.js');
const reviewHost = await hostModule('pdfdiff/replacement-review.js');
const html = sandbox.exports.pdfHtml({ cspSource: "'self'", asWebviewUri: value => value }, context);
const controller = new sandbox.exports.Controller(context);
controller.current = { uri: htmlUri, page: 1, volume: { pdfUri, pages: [1, 2] } };
controller.panelPdfUri = pdfUri;
// An uncompressed PDF fixture keeps its OCR text independently inspectable.
const stream = 'BT /F1 16 Tf 40 170 Td (Before RIGHT after.) Tj ET';
const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 240] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
let pdf = '%PDF-1.4\n', offsets = [0];
objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://local');
    if (url.pathname === '/') { res.setHeader('Content-Type', 'text/html'); return res.end(html); }
    if (url.pathname === '/book.pdf') { res.setHeader('Content-Type', 'application/pdf'); return res.end(pdf); }
    if (url.pathname === '/favicon.ico') { res.statusCode = 204; return res.end(); }
    const file = path.join(root, decodeURIComponent(url.pathname));
    assert.ok(file.startsWith(root));
    res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch (error) { res.statusCode = 404; res.end(error.message); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
  const errors = [];
  let nativeHover = false, selectionHover = 0, latestHover;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  const panel = controller.panel = { onDidDispose() {}, webview: { onDidReceiveMessage(callback) { handlers.push(callback); return disposable; }, postMessage: async message => {
    snapshots.push(message); await page.evaluate(message => window.postMessage(message), message); return true;
  } } };
  const sourceBridge = selectionHost.attach(controller, panel);
  reviewHost.attach(controller, panel, sourceBridge);
  assert.equal(handlers.length, 1, 'selection and review share one native message listener');
  controller.ready = true;
  await page.exposeFunction('nativePostMessage', async message => {
    if (message.type === 'reviewHover') { selectionHover++; latestHover = message.hover[0].value; }
    if (message.type === 'reviewDecorations') nativeHover ||= message.decorations.some(mark =>
      mark.hoverMessage?.value.includes('mewReader:mew.pdf-difference'));
    if (message.type.startsWith('review')) handlers.forEach(callback => callback(message));
    if (message.type === 'ready') {
      await panel.webview.postMessage({ type: 'showPdf', url: `http://127.0.0.1:${server.address().port}/book.pdf`, htmlUri: htmlUri.toString(), fileName: 'Fixture PDF', pageLabel: '1' });
      await sourceBridge.publish();
    }
  });
  await page.addInitScript(() => { window.acquireVsCodeApi = () => ({ getState: () => null, setState() {}, postMessage: message => { void window.nativePostMessage(structuredClone(message)); } }); });
  await page.route('**/monaco/**', route => { throw new Error('Native review must not load Monaco'); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.PdfSelection?.viewer?.pdfDocument && document.querySelector('.textLayer span'), null, { timeout: 20000 });
  await page.waitForFunction(() => window.PdfSelection?.locator?.index?.getDifferences().items.length, null, { timeout: 15000 }).catch(async error => {
    console.log(await page.evaluate(() => ({ status: PdfSelection.status, model: readerMonaco.getValue(), index: PdfSelection.locator.index?.raw, prepared: !!PdfSelection.locator.index?.prepared, pages: ReaderUI.getPdfSourcePages(), options: PdfSelectionOptions, text: document.querySelector('.textLayer')?.textContent }))); console.log(errors); throw error;
  });
  assert.equal(await page.evaluate(() => typeof PdfReviewProvider.sourceHover), 'function');

  await page.evaluate(() => window.PdfReviewProvider.locator.prepareReview({ editor: window.ReaderUI.getSourceEditor() }));
  const popup = page.locator('.replacement-review');
  const listeners = () => page.evaluate(() =>
    Array.from(readerMonaco.listeners, ([name, group]) => [name, group.size]));
  const beforeOpen = await listeners();
  const menuButton = await page.locator('#replacementFeatures button').elementHandle();
  function changeSelection(anchor, active, kind) {
    const selection = editor.selection = new Selection(new Position(0, anchor), new Position(0, active));
    selectionListeners.forEach(callback => callback({ textEditor: editor, selections: [selection], kind }));
    return selection;
  }
  const highlight = await page.evaluate(() => {
    const editor = window.ReaderUI.getSourceEditor();
    const mark = [...editor.collections].flatMap(collection => collection.values())
      .find(value => value.options.inlineClassName === 'mew-ocr-diff-text');
    return mark.range.startColumn - 1;
  });
  const { Mouse, Command } = vscode.TextEditorSelectionChangeKind;
  changeSelection(highlight, highlight, Command);
  for (let i = 0; selectionHover === 0 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(selectionHover, 'programmatic selection still maps to a native hover');
  assert.equal(await popup.isVisible(), false, 'programmatic selection leaves PDF review closed');

  for (const [anchor, active, expected] of [[highlight, highlight, 'PDF:'],
    [original.indexOf('Before'), original.indexOf(' WRONG'), 'Before'],
    [original.indexOf(' after') + 6, original.indexOf('Before'), 'Before RIGHT after']]) {
    const previous = selectionHover;
    const selection = changeSelection(anchor, active, Mouse);
    for (let i = 0; selectionHover === previous && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(selectionHover > previous);
    assert.doesNotMatch(latestHover, /上一条|下一条/);
    assert.equal(await popup.isVisible(), false);
    const request = JSON.parse(decodeURIComponent(latestHover.match(/command:[^?]+\?([^)]*)/)[1]))[0];
    await panel.webview.postMessage({ type: 'reviewSourceAction', action: 'mew.pdf-difference', request });
    await page.waitForFunction(expected => {
      const panel = document.querySelector('.replacement-review:not([hidden])[data-side="pdf"]');
      return panel?.querySelector('[data-comparison]').textContent.includes(expected);
    }, expected);
    assert.equal(editor.selection, selection, 'opening the PDF popup preserves the native selection and its direction');
    if (expected === 'Before') {
      const offsets = await page.evaluate(() => {
        const { box, anchorElement } = PdfSelection.notice;
        const rect = anchorElement.getBoundingClientRect(), panel = document.querySelector('.replacement-review').getBoundingClientRect();
        return [panel.left - rect.left - box.x * rect.width, panel.top - rect.top - (box.y + box.h) * rect.height,
          rect.top + box.y * rect.height - panel.bottom];
      });
      assert.ok(Math.abs(offsets[0]) < 2 && offsets.slice(1).some(gap => Math.abs(gap - 8) < 2), JSON.stringify(offsets));
    }
    await popup.locator('[data-close]').click();
  }
  await page.locator('#tools summary').click();
  await page.getByRole('button', { name: 'PDF 校对', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.replacement-review [data-comparison]')?.textContent.includes('HTML:'), null, { timeout: 10000 }).catch(async error => {
    console.log(await page.locator('.replacement-review').textContent()); console.log(errors); throw error;
  });
  assert.equal(text, original, 'opening review does not edit native source');
  await popup.locator('[data-preview-diff]').click();
  for (let i = 0; diffCalls === 0 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(diffCalls, 1, 'review preview opens the VS Code diff editor');
  assert.equal(text, original, 'native diff leaves source unchanged');
  await page.locator('#tools summary').click();
  await page.getByRole('button', { name: 'PDF 校对', exact: true }).click();
  assert.deepEqual(await listeners(), beforeOpen, 'reopening a review adds no editor listeners');
  assert.ok(await menuButton.evaluate(button => button.isConnected), 'selection updates keep the menu controls');
  const comparison = await popup.locator('[data-comparison]').textContent();
  assert.match(comparison, /HTML: Before WRONG after/);
  assert.match(comparison, /PDF: Before RIGHT after/);
  const expected = '<p>Before RIGHT after.</p>';
  await popup.locator('[data-save]').click();
  await page.waitForFunction(expected => window.ReaderUI.getSourceEditor().getValue() === expected, expected);
  assert.equal(text, expected);
  assert.equal(editCalls, 1);
  for (let i = 0; saves === 0 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(saves, 1);
  // Old native edit requests must not modify a newer source version.
  const oldVersion = version; text += '\n'; version++;
  handlers.forEach(callback => callback({ type: 'reviewApply', id: 1000, uri: htmlUri.toString(), version: oldVersion,
    source: '<p>Before RIGHT after.</p>', edits: [{ start: 10, end: 15, text: 'STALE' }] }));
  for (let i = 0; i < 100 && !snapshots.some(message => message.id === 1000); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(editCalls, 1); assert.equal(saves, 1);
  assert.ok(snapshots.find(message => message.id === 1000 && message.error));
  assert.equal(await page.evaluate(() => window.readerMonaco === window.ReaderUI.getSourceEditor()), true);
  assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => typeof window.monaco), 'undefined');
  const sendSelection = (anchor, active) => handlers[0]({ type: 'reviewSelection', uri: htmlUri.toString(), version,
    selections: [{ selectionStartLineNumber: 1, selectionStartColumn: anchor + 1, positionLineNumber: 1, positionColumn: active + 1 }] });
  sendSelection(8, 4);
  await new Promise(resolve => setImmediate(resolve));
  const reversed = editor.selection;
  assert.deepEqual([reversed.anchor.character, reversed.active.character], [8, 4]);
  sendSelection(8, 4);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(editor.selection, reversed, 'an unchanged selection is not reassigned');
  sendSelection(4, 8);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([editor.selection.anchor.character, editor.selection.active.character], [4, 8]);
  assert.ok(nativeHover, 'the native host receives the PDF difference Hover command');
  await page.screenshot({ path: path.join(root, 'test/artifacts/pdf-review.png') });
  assert.equal(await page.evaluate(() => {
    const { viewer } = PdfSelection, alternate = Object.create(viewer);
    PdfSelection.attachViewer(alternate);
    PdfSelection.attachViewer(viewer);
    const before = PdfSelection.interactionId;
    viewer.container.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return PdfSelection.interactionId - before;
  }), 1, 'reattaching the PDF viewer keeps one pointer handler');
  console.log('PASS: native Hover links open real PDF review, with preview/edit/save and stale-version rejection.');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
