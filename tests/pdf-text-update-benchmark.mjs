// Replay real single corrections in a browser and compare against reopening the edited HTML.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { launchBrowser } from './support/browser.mjs';
import { recording } from './support/pdf-cases.mjs';
import { engineSource } from './support/pdf-harness.mjs';

const edits = [
  ['ME33-049', '', '1'],
  ['ME08-385', 'a', '• A'],
  ['ME04-233', '4', '1'],
  ['ME33-006', '5', '6']
];
const rows = [], browser = await launchBrowser();
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: engineSource });
  for (const [name, before, after] of edits) {
    const row = await page.evaluate(({ data, before, after }) => {
      const { PdfConnections } = PdfSelectionDiff, { DocumentModel } = MewEditorCore;
      const { raw, pages, numbers } = data, samples = [];
      let difference;
      for (const p of pages) p.parts ??= [];
      for (let round = -2; round < 7; round++) {
        const pdf = {}, model = new DocumentModel({ text: data.source, model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } });
        const locator = new PdfReviewProvider.PdfLocator({}, { document, getPdf: () => pdf, getSourcePages: () => numbers });
        const target = new PdfConnections(locator, { raw, pages, sourcePages: numbers });
        locator.documents.set(pdf, new Map([['pages:' + numbers.join(','), target]]));
        const review = index => locator.cacheReview({ index, shared: index.getDifferences() }).items;
        const initial = review(locator.editorSourceIndex(model));
        const changes = initial.filter(i => i.comparison.html === before && i.comparison.pdf === after && !i.missing);
        if (changes.length !== 1) throw new Error('Expected one recorded correction for ' + before + ' → ' + after);
        const edited = new DocumentModel({ text: data.source }).applyEdits(changes[0].options[0].edits).source;
        if (edited === data.source) throw new Error('Correction did not update the HTML');
        model.update(edited);
        const start = performance.now();
        const retained = review(locator.editorSourceIndex(model));
        const middle = performance.now();
        const fresh = review(new PdfConnections(locator, edited));
        const end = performance.now();
        const signature = list => list.map(item => JSON.stringify(
          [item.sourceStart, item.sourceEnd, !!item.missing, item.comparison, item.options[0].edits]));
        const a = signature(retained), b = signature(fresh);
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          if (a[i] === b[i]) continue;
          difference ??= { index: i, retained: a[i], fresh: b[i] };
          break;
        }
        if (round >= 0) samples.push([middle - start, end - middle]);
      }
      const median = at => +samples.map(row => row[at]).sort((a, b) => a - b)[3].toFixed(3);
      return { retainedMs: median(0), freshMs: median(1), difference };
    }, { data: recording(name), before, after });
    rows.push({ name, before, after, ...row });
  }
} finally { await browser.close(); }
assert.equal(rows.length, edits.length);
console.table(rows.map(({ difference, ...row }) => ({ ...row, matchesFresh: !difference })));
for (const row of rows) if (row.difference) console.error(row.name, row.difference);
if (rows.some(row => row.difference)) process.exitCode = 1;
if (process.env.PDF_BENCH_OUTPUT) await writeFile(process.env.PDF_BENCH_OUTPUT, JSON.stringify(rows, null, 2) + '\n');
