// Manual real-page benchmark: node tests/pdf-highlight-performance.mjs [--cold] [--baseline=path] [--report=path]
// HTML snapshots: MEW_BRIEF; PDF text: original mew_band08/23.pdf, PyMuPDF sorted extraction.
// Default: PDF text indexing/model loading precede timing. --cold includes fresh editor/model/PDF text indices.
// Both modes load application scripts first; full reader navigation is a separate measurement.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { launchBrowser } from './support/browser.mjs';
import { engineSource, diffSource, highlightSource } from './support/pdf-harness.mjs';

const fixtures = JSON.parse(await readFile(new URL('./fixtures/pdf-highlight-performance.json', import.meta.url), 'utf8'));
const cold = process.argv.includes('--cold');
const baseline = process.argv.find(a => a.startsWith('--baseline='));
const baselineSource = baseline && await readFile(baseline.slice(11), 'utf8');
const source = baseline ? engineSource.replace(diffSource, () => baselineSource) : engineSource;
const browser = await launchBrowser();
try {
  const results = [];
  for (const batch of cold ? fixtures.map(f => [f]) : [fixtures]) {
    const page = await browser.newPage();
    await page.route('http://highlight.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="editor" style="width:1000px;height:800px"></div>' });
      if (!pathname.startsWith('/monaco/') || pathname.includes('..')) return route.abort();
      return route.fulfill({ contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
        body: await readFile(new URL('../node_modules/monaco-editor/' + pathname.slice(8), import.meta.url)) });
    });
    await page.goto('http://highlight.test/');
    await page.addScriptTag({ url: '/monaco/min/vs/loader.js' });
    await page.evaluate(() => new Promise(resolve => {
      require.config({ paths: { vs: '/monaco/min/vs' } }); require(['vs/editor/editor.main'], resolve);
    }));
    await page.addScriptTag({ content: source + '\n' + highlightSource });
    await page.evaluate(() => PdfSelectionDiff.ready);
    const rows = await page.evaluate(async ({ fixtures, cold }) => {
      const opened = performance.now();
      const rows = [], editor = monaco.editor.create(document.getElementById('editor'), {
        value: '', language: 'html', minimap: { enabled: false }, automaticLayout: false
      });
      editor.document = new window.MewEditorCore.DocumentModel({ model: editor.getModel() });
      const highlights = ReviewHighlights.create({ document });
      const create = editor.createDecorationsCollection.bind(editor);
      let collection;
      editor.createDecorationsCollection = (...args) => {
        const created = create(...args); collection ||= created; return created;
      };
      const stats = times => {
        const sorted = times.slice(1).sort((a,b) => a-b);
        return { first: times[0], p50: sorted[15], p95: sorted[28], max: Math.max(...times) };
      };
      for (const f of fixtures) {
        const locator = new PdfReviewProvider.PdfLocator({}, { document });
        const targets = f.pages.map(p => new PdfSelectionDiff.PdfConnections(locator, { raw: p.raw }));
        editor.setValue(f.html); if (!cold) editor.render(true);
        const times = [], renderTimes = [];
        let marks, candidates;
        for (let round = 0; round < 31; round++) {
          const start = cold && !round ? opened : performance.now(), index = new window.PdfSelectionDiff.PdfConnections(locator, f.html);
          const shared = index.getDifferences(targets);
          const prepared = performance.now();
          candidates = locator.cacheReview({ index, shared }).items;
          highlights.updateSource(editor, [index], () =>
            marks = PdfReviewProvider.sourceDecorations(index, candidates, false, true, undefined, editor.document));
          editor.render(true);
          const end = performance.now();
          times.push(end-start); renderTimes.push(end-prepared);
          if (collection.length !== marks.length) throw new Error('Not all decorations were applied');
          const highlighted = new Set(marks.map(mark => mark.reviewItem));
          for (const item of candidates) if (!highlighted.has(item))
            throw new Error('Missing highlight for ' + f.name + ' ' + item.id);
          await new Promise(requestAnimationFrame);
        }
        rows.push({ name: f.name, bytes: new TextEncoder().encode(f.html).length,
          diffs: candidates.length, marks: marks.length, cold, total: stats(times), render: stats(renderTimes), signature: JSON.stringify(marks) });
      }
      highlights.dispose(); editor.dispose(); return rows;
    }, { fixtures:batch, cold });
    results.push(...rows);
    await page.close();
  }
  for (const row of results) {
    row.signature = createHash('sha256').update(row.signature).digest('hex');
  }
  console.log(JSON.stringify(results, null, 2));
  const report = process.argv.find(a => a.startsWith('--report='));
  if (report) await writeFile(report.slice(9), JSON.stringify(results, null, 2) + '\n');
  for (const row of results) {
    assert.ok(row.diffs > 0 && row.marks >= row.diffs, row.name);
  }
} finally { await browser.close(); }
