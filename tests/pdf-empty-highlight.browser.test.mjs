import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchBrowser, startServer, stopServer } from './support/browser.mjs';
import { engineSource, highlightSource } from './support/pdf-harness.mjs';

test('ME33-049 clicking the caret before Verteidigung opens the PDF 1 and supports replacement and undo', async () => {
  const config = path.resolve(process.env.MEW_TEST_CONFIG || '../MEW_BRIEF/.mew-reader.json');
  const book = JSON.parse(await readFile(config, 'utf8'));
  const volume = book.volumes.find(v => v.id === '33');
  const recordings = JSON.parse(await readFile(new URL('./fixtures/pdf-regressions.json', import.meta.url), 'utf8'));
  const fixture = await mkdtemp(path.join(tmpdir(), 'mew-33-049-'));
  let server, browser;
  try {
    await writeFile(path.join(fixture, 'ME33-049.html'), recordings['ME33-049'].source);
    const filename = path.join(fixture, '.mew-reader.json');
    await writeFile(filename, JSON.stringify({ lang: book.lang, volumes: [{ ...volume, htmlRoot: '.',
      pdf: path.resolve(path.dirname(config), volume.pdf) }] }));
    server = await startServer('reader-server.js', 41881, ['-c', filename]);
    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
    await page.route('**/api/reader/settings', route => route.fulfill({ json: {
      scale: '0.75', splitView: false, diffHighlight: true, sourceDiffHighlight: true, selectionHighlight: true
    } }));
    await page.goto('http://127.0.0.1:41881/?volume=33&page=49&mode=source');
    await page.waitForFunction(() => window.readerMonaco?.editor && window.PdfSelection &&
      document.querySelector('.mew-ocr-diff-insert'), null, { timeout: 20000 });
    const pointers = page.locator('.mew-pdf-review-pointer > div');
    await pointers.first().waitFor({ timeout: 8000 });
    assert.equal(await page.locator('.replacement-review:visible').count(), 0);
    assert.equal(await page.evaluate(() => readerMonaco.editor.getSelection().isEmpty()), true);
    await page.evaluate(() => PdfSelection.setDiffHighlight(false));
    await pointers.first().waitFor({ state: 'detached', timeout: 3000 });
    assert.ok(await page.locator('.mew-ocr-diff-insert').count());
    await page.evaluate(() => PdfSelection.setDiffHighlight(true));
    await pointers.first().waitFor({ timeout: 5000 });
    const original = await page.evaluate(() => {
      const editor = readerMonaco.editor, text = editor.getValue();
      editor.revealPositionInCenter(editor.getModel().getPositionAt(text.indexOf('Verteidigung')));
      return text;
    });
    assert.ok(original.includes('Verteidigung'));
    const line = page.locator('.view-line').filter({ hasText: 'Verteidigung' });
    const marker = line.locator('.mew-ocr-diff-insert').first();
    await marker.waitFor({ state: 'attached', timeout: 5000 });
    const box = await marker.boundingBox();
    await page.mouse.click(box.x, box.y + box.height / 2);
    await page.waitForFunction(() => PdfSelection.status.differences?.some(d => !d.html && d.pdf === '1')
      && document.querySelector('.mew-pdf-selection-highlight:not(.mew-pdf-review-pointer)>div')
      && document.querySelector('.replacement-review:not([hidden])'), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => readerMonaco.editor.getValue()), original);
    await page.locator('.replacement-review:visible [data-save]').click({ timeout: 3000 });
    const corrected = original.replace('Verteidigung', '1Verteidigung');
    await page.waitForFunction(text => readerMonaco.editor.getValue() === text, corrected, { timeout: 5000 });
    await page.evaluate(() => readerMonaco.editor.trigger('test', 'undo', null));
    assert.equal(await page.evaluate(() => readerMonaco.editor.getValue()), original);
  } finally {
    await browser?.close();
    await stopServer(server);
    await rm(fixture, { recursive: true, force: true });
  }
});

test('ME08-376 whitespace counterpart remains a visible PDF caret when collapsed client rects are empty', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="page" style="position:relative;width:800px;height:200px"><span>In Lancashire siegten die Tories. In der Grafschaft Middlesex wur  en</span></div>');
    await page.addScriptTag({ content: engineSource + '\n' + highlightSource });
    const result = await page.evaluate(() => {
      const div = document.getElementById('page'), node = div.firstChild.firstChild, raw = node.textContent;
      const index = new PdfSelectionDiff.PdfConnections(new PdfReviewProvider.PdfLocator(), { raw, parts: [{ node, start: 0, end: raw.length }] });
      const highlights = ReviewHighlights.create({ document });
      const original = Range.prototype.getClientRects;
      Range.prototype.getClientRects = function () { return this.collapsed ? [] : original.call(this); };
      const hits = [
        { start: raw.indexOf('  '), end: raw.indexOf('  ') + 2, difference: { html: 'den', pdf: '  ' } },
        { start: raw.length, end: raw.length, difference: { html: 'EXTRA', pdf: '' } }
      ];
      const measured = highlights.measureHighlights(div, index, hits, hits[0]);
      const overlay = highlights.paintHighlight(div, measured.boxes, 'yellow', true);
      return { boxes: measured.boxes, notices: measured.notices.map(n => ({html:n.html,pdf:n.pdf})),
        widths: [...overlay.node.children].map(e => e.getBoundingClientRect().width), focus: measured.focus };
    });
    assert.equal(result.boxes.length, 2);
    assert.ok(result.boxes.every(b => b.caret && b.h > 0));
    assert.deepEqual(result.widths, [4, 4]);
    assert.deepEqual(result.notices, [{ html: 'den', pdf: '  ' }, { html: 'EXTRA', pdf: '' }]);
    assert.deepEqual(result.focus, result.boxes[0]);
  } finally { await browser.close(); }
});
