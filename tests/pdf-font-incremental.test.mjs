import { reviewCandidates } from './support/pdf-harness.mjs';
import { DocumentModel as FixtureDocument } from './support/pdf-harness.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';

const cases = [
  ['text before connection', source => source.replace('Lead.', 'A longer lead.')],
  ['format before connection', source => source.replace('Lead.', '<b>Lead.</b>')],
  ['inherited format', source => source.replace('<p><i>', '<p style="font-weight:bold"><i>')],
  ['local format', source => source.replace('<i>Alpha</i>', '<b>Alpha</b>')],
  ['format boundaries', source => source.replace('<i>Alpha</i>', '<i>Al</i><i>pha</i>')],
  ['footnote classification', source => source.replace('#F1', '#other')],
  ['text inside connection', source => source.replace('beta', 'better')],
  ['PDF font version', source => source.replace('Lead.', 'New lead.'), 'version'],
  ['PDF font parts', source => source.replace('Lead.', 'New lead.'), 'parts']
];

// Decisions 75–81: recompute text edits, share unchanged character paths, and always refresh styles.
for (const scope of ['document', 'layer']) for (const [name, edit, pdfUpdate] of cases) {
  test(`incremental fonts match fresh comparison: ${name}, ${scope} scope`, () => {
    const api = engine(), pdf = {};
    let source = '<p>Lead.</p><p><i>Alpha</i> beta <a href="#F1">1</a> gamma.</p><p>Tail.</p>', version = 1;
    const documentModel = new FixtureDocument({ model: { getValue: () => source, getVersionId: () => version } }), model = documentModel.model;
    const targets = [];
    const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) }, getPdf: () => pdf, getTargets: () => targets });
    locator.getDocumentIndex = () => null;
    const previous = locator.editorSourceIndex(documentModel), start = previous.raw.indexOf('Alpha');
    const target = new api.PdfConnections(locator, { raw: previous.raw, fontVersion: 0, parts: [
      { start: 0, end: start + 5, font: { bold: true, italic: false } },
      { start: start + 5, end: previous.raw.length, font: { bold: false, italic: false } }
    ] });
    targets.push(target);
    if (scope === 'document') target.sourcePages = [1];
    else target.layer = {};
    const original = previous.getDifferences([target]), [connection] = original.connections;
    const snapshot = JSON.stringify([connection, original.fontSpans]);
    let fontReads = 0;
    const fontRuns = target.fontRuns.bind(target);
    target.fontRuns = (...args) => { fontReads++; return fontRuns(...args); };
    if (pdfUpdate === 'version') { target.parts[0].font.italic = true; target.fontVersion++; }
    if (pdfUpdate === 'parts') target.parts = target.parts.map(part => ({ ...part, font: { bold: false, italic: true } }));
    source = edit(source); version++; documentModel.update(documentModel.content);
    const current = locator.editorSourceIndex(documentModel);
    const shared = current.getDifferences([target]), pairs = shared.connections;
    assert.ok(pairs.length);
    for (const span of shared.fontSpans) assert.equal(span.htmlFont, current.formats[span.sourceStart]);
    assert.equal(pairs[0] === connection, previous.raw === current.raw);
    assert.equal(fontReads, 1);
    assert.equal(current.getDifferences([target]), shared);
    assert.equal(fontReads, 1, 'repeat queries reuse the published font spans');
    assert.equal(JSON.stringify([connection, original.fontSpans]), snapshot);
    const summarize = (index, pairs) => JSON.stringify(reviewCandidates(index, { fonts: true, text: true, targets: [], connections: pairs }).map(item => ({
      start: item.sourceStart, end: item.sourceEnd, text: item.text, comparison: item.comparison,
      font: item.font && { bold: item.font.bold, italic: item.font.italic }, options: item.options
    })));
    const actual = summarize(current, pairs);
    for (const item of reviewCandidates(current, { items: [], fonts: true, connections: pairs }))
      assert.equal(item.htmlFont, current.formats[item.sourceStart], 'candidates reference the current HTML tags');
    const fresh = new api.PdfConnections(locator, source);
    const freshPairs = fresh.getDifferences([target]).connections;
    assert.deepEqual(shared.fontSpans, fresh.getDifferences([target]).fontSpans);
    assert.equal(actual, summarize(fresh, freshPairs), 'candidates and applicable edits match a full recomputation');
  });
}
