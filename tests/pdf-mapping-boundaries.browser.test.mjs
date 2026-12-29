import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { capturedNames as names, recording } from './support/pdf-cases.mjs';
import { launchBrowser } from './support/browser.mjs';

for (const folder of ['public', 'mew-html-reader-vscode']) {
  test(`${folder}: shared mappings feed source marks and selected replacements`, { timeout: 20000 }, async () => {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('http://mapping.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === '/') return route.fulfill({ contentType: 'text/html', body:
          '<script>window.PdfSelectionOptions={nativeEditor:true}</script><script type="module" src="/pdfdiff/pdf-review-provider.js"></script>' });
        if (!pathname.endsWith('.js')) return route.fulfill({ body: '' });
        // The popup is a web UI in both cases; native source access keeps its own adapter.
        const base = pathname.endsWith('replacement-review.js') ? 'public' : folder;
        const body = await readFile(new URL(`../${base}${pathname}`, import.meta.url), 'utf8');
        return route.fulfill({ contentType: 'text/javascript', body });
      });
      await page.goto('http://mapping.test/');
      await page.waitForFunction(() => window.PdfReviewProvider);
      const result = await page.evaluate(async () => {
        const api = await PdfReviewReady, pdf = {}, original = '<p>Lead &amp; <i>WRoot</i> and <i>WRoot</i> tail.</p>';
        const model = { getValue: () => original, getVersionId: () => 1,
          getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }), getOffsetAt: position => position.column - 1 };
        const documentModel = new MewEditorCore.DocumentModel({ model });
        let target;
        const locator = new api.PdfLocator({}, { document, getPdf: () => pdf, getTargets: () => [target],
          getVisiblePages: () => [{ number: 1, index: target }] });
        const index = locator.editorSourceIndex(documentModel), raw = index.raw.replaceAll('WRoot', 'VRoot');
        target = new PdfSelectionDiff.PdfConnections(locator, { raw,
          parts: [{ start: 0, end: raw.length, font: { italic: false, bold: false } }] });
        index.remember(0, index.raw.length, target, { start: 0, end: raw.length });
        const data = locator.completeReview();
        const marks = api.sourceDecorations(index, data.items, documentModel);
        const editor = { document: documentModel, getModel: () => model };
        window.PdfSelection = { locator, editor, selectionEnabled: true };
        window.ReaderUI = { getPdfViewer: () => ({ pdfDocument: pdf }) };
        const start = index.raw.indexOf('WRoot');
        window.PdfSelection.notice = { html: 'WRoot', pdf: 'VRoot', source: { index, start, end: start + 5 } };
        const mixed = locator.selectionReview().selection;
        const styles = mixed.group.formats.length;
        // Switching to text-only must preserve both italic spans and the selected text group.
        locator.fontStyles = [];
        const selected = locator.selectionReview().selection;
        const group = selected.group, location = locator.findLocations(pdf, [selected.pdfSource], true)[0];
        return { parsedIndex: documentModel.parse() === documentModel.parse(),
          styles, hasEdits: !!group.edits, count: group.items.length,
          marks: marks.length, mapped: location.targets.map(item => item.text).join(''),
          replaced: documentModel.applyEdits(group.items.flatMap(item => item.options[0].edits)).source };
      });
      assert.equal(result.parsedIndex, true);
      assert.equal(result.hasEdits, false);
      assert.equal(result.styles, 2);
      assert.equal(result.count, 2);
      assert.ok(result.marks >= 2);
      assert.equal(result.mapped, 'VRoot');
      assert.equal(result.replaced, '<p>Lead &amp; <i>VRoot</i> and <i>VRoot</i> tail.</p>');
      // Replay actual document and rendered-layer coordinates in both module builds.
      const measured = await page.evaluate(records => {
        const { PdfConnections } = PdfSelectionDiff;
        const counts = {};
        for (const [name, data] of Object.entries(records)) {
          const pdf = {}, { numbers, raw, pages } = data;
          const locator = new PdfReviewProvider.PdfLocator({}, { document, getPdf: () => pdf, getSourcePages: () => numbers });
          const source = new PdfConnections(locator, data.source);
          const layers = pages.map(({ number, start, end }) => {
            const layer = document.createElement('div');
            layer.className = 'page';
            layer.dataset.pageNumber = number;
            return new PdfConnections(locator, { raw: raw.slice(start, end), layer, parts: [] });
          });
          source.connect(layers);
          for (const page of pages) page.parts ??= [];
          const full = new PdfConnections(locator, { raw, pages, sourcePages: numbers });
          locator.documents.set(pdf, new Map([['pages:' + numbers.join(','), full]]));
          const { items } = source.getDifferences(layers);
          counts[name] = 0;
          for (const item of items) {
            if (item.missing) continue;
            const { start, end } = item.pdfRange;
            const n = pages.findIndex(p => p.start <= start && end <= p.end);
            if (n < 0) throw new Error(name + ' marker outside recorded pages');
            const [location] = locator.findLocations(pdf, [source.candidateEntry(item)], true);
            if (location.targets.length !== 1 || location.targets[0].pageNumber !== pages[n].number)
              throw new Error(name + ' marker opened on the wrong page at ' + item.sourceStart);
            const { focusHit: local } = layers[n].locateLayer([], location.targets);
            if (!local || local.start + pages[n].start !== start || local.end + pages[n].start !== end)
              throw new Error(name + ' projected marker differs at ' + item.sourceStart);
            counts[name]++;
          }
        }
        return counts;
      }, Object.fromEntries(names.map(name => [name, recording(name)])));
      for (const name of names) assert.ok(measured[name] > 0, name);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
