import { DocumentModel as FixtureDocument } from './support/pdf-harness.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { engine } from './support/pdf-harness.mjs';

const fixtures = JSON.parse(await readFile(new URL('./fixtures/pdf-missing-me06.json', import.meta.url), 'utf8'));
for (const fixture of fixtures) test(`ME06-${fixture.number} missing footnotes use the last paired word edge`, () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, fixture.source);
  const target = new api.PdfConnections(locator, { raw: fixture.raw, parts: fixture.parts, sourcePages: [1] });
  source.getDifferences([target]);
  const expected = fixture.raw.trimEnd().length;
  for (const missing of fixture.missing) {
    assert.deepEqual({ ...source.missingRange(target, missing.start, missing.end) }, { start: expected, end: expected, endBias: true });
    assert.equal(fixture.raw.slice(0, expected).endsWith(fixture.number === 397 ? 'Weltkrieg' : 'als'), true);
    const page = { number: 1, start: 0, end: target.raw.length };
    target.pages = [page];
    const visible = new api.PdfConnections(locator, { raw: target.raw, parts: target.parts,
      layer: { closest: () => ({ dataset: { pageNumber: '1' } }) } });
    assert.deepEqual({ ...source.missingRange(visible, missing.start, missing.end) }, { start: expected, end: expected, endBias: true });
  }
});

test('missing anchors cover the bounded OCR sequence in split or shared text nodes', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const [raw, parts] of [
    ['word noise tail', [{ start: 0, end: 4 }, { start: 5, end: 10 }, { start: 11, end: 15 }]],
    ['word noise tail', [{ start: 0, end: 15 }]]
  ]) {
    const source = new api.PdfConnections(locator, 'word missing tail');
    const target = new api.PdfConnections(locator, { raw, parts, sourcePages: [1] });
    source.remember(0, 4, target, 0, 4);
    source.remember(13, 17, target, 11, 15);
    source.connections.get(target).prepared = true;
    target.matches = target.search = () => assert.fail("bounded gaps must not search PDF text again");
    source.getDifferences([target]);
    assert.deepEqual({ ...source.missingRange(target, 5, 12) }, { start: 5, end: 10 });
  }
});

test('missing anchors reuse the missing ranges from final candidates', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, 'word missing tail');
  const target = new api.PdfConnections(locator, { raw: 'word noise tail', parts: [
    { start: 0, end: 4 }, { start: 5, end: 10 }, { start: 11, end: 15 }
  ], sourcePages: [1] });
  const connections = [
    source.remember(0, 4, target, 0, 4),
    source.remember(13, 17, target, 11, 15)
  ];
  source.connections.set(target, { prepared: true, ranges: connections });
  const items = source.candidates([target]);
  const missing = items.find(item => item.missing);
  assert.ok(missing);
  assert.equal(items.missing[0], missing);
  assert.equal(items.missing.index, target);
  assert.ok(!(missing.comparison instanceof api.diffIndex));
  assert.equal(missing.pdfSource.difference, missing.comparison);
  assert.deepEqual({ ...missing.comparison, anchor: { ...missing.comparison.anchor } }, {
    start: 4, end: 13, targetStart: 4, targetEnd: 4, html: ' missing ', pdf: '', changed: true,
    anchor: { start: 5, end: 10 }
  });
  assert.equal(source.candidateEdits(missing).length, 0);
  assert.ok(!Object.keys(items).includes('missing'));
  source.prepared = { full: target, pages: [target], pairs: connections, differences: { index: source, items } };
  source.candidates = () => { throw new Error('missing anchor rebuilt the candidate queue'); };
  assert.deepEqual({ ...source.missingRange(target, missing.sourceStart, missing.sourceEnd) },
    { start: 5, end: 10 });
});

test('missing before any correspondence uses the first nonblank document box', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, 'missing word'), target = new api.PdfConnections(locator,
    { raw: '  header word', sourcePages: [1], parts: [{ start: 0, end: 9 }, { start: 9, end: 13 }] });
  source.remember(8, 12, target, 9, 13);
  source.connections.get(target).prepared = true;
  source.getDifferences([target]);
  assert.deepEqual({ ...source.missingRange(target, 0, 7) }, { start: 2, end: 2, endBias: false });
});

test('ME06-400 repeated final-word edits keep missing footnotes separate from OCR insertions', () => {
  const fixture = fixtures.find(fixture => fixture.number === 400), api = engine(), pdf = {};
  let value = fixture.source, version = 1, target;
  const documentModel = new FixtureDocument({ model: { getValue: () => value, getVersionId: () => version } });
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getPdf: () => pdf, getSourcePages: () => [1], getTargets: () => [target] });
  target = new api.PdfConnections(locator, { raw: fixture.raw, parts: fixture.parts, sourcePages: [1] });
  locator.documents.set(pdf, new Map([['pages:1', target]]));
  let source = locator.editorSourceIndex(documentModel, [target]);
  source.getDifferences();
  for (const word of ['ALSW', 'a', '', 'als', 'alsX', 'als']) {
    value = value.replace(/sondern [^<]*<\/p>/, `sondern ${word}</p>`); version++; documentModel.update(documentModel.content);
    source = locator.editorSourceIndex(documentModel);
    const items = source.getDifferences().items;
    assert.ok(items.some(item => item.missing && item.comparison.html.includes('1 (1891) sind')
      && item.comparison.html.includes('Arbeitskraft, die')), `footnotes remain missing after ${JSON.stringify(word)}`);
    assert.ok(!items.some(item => item.comparison?.pdf && item.comparison.html.includes('(1891)')));
    if (word === 'a' || !word) assert.ok(items.some(item => item.sourceStart === item.sourceEnd && item.comparison.pdf.trimEnd() === (word ? 'ls' : 'als')),
      `OCR insertion remains reviewable: ${JSON.stringify(items.map(item=>item.comparison))}`);
  }
});

test('partial PDF and HTML selections use the same complete missing anchor and notice', () => {
  const api = engine(), pdf = {}, visible = [];
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getSourcePages: () => [1], getVisiblePages: () => visible });
  const raw = 'Alpha missing phrase Beta';
  const source = new api.PdfConnections(locator, raw);
  const full = new api.PdfConnections(locator, { raw, sourcePages: [1], pages: [
    { number: 1, start: 0, end: raw.length, parts: [] }
  ] });
  const layer = new api.PdfConnections(locator, { raw, layer: { closest: () => ({ dataset: { pageNumber: '1' } }) } });
  visible.push({ number: 1, index: layer });
  locator.documents.set(pdf, new Map([['pages:1', full]]));
  const pairs = [source.remember(0, 5, full, 0, 5),
    source.remember(21, 25, full, 21, 25)];
  source.connections.set(full, { prepared: true, ranges: pairs });
  const items = source.candidates([full], pairs);
  source.getDifferences = () => ({ items });
  source.prepared = { full, differences: { items } };

  const { comparison } = items.find(item => item.missing);
  assert.deepEqual({ ...comparison.anchor }, { start: 6, end: 20 });
  const [location] = locator.findLocations(pdf, [source.entry(14, 20)], true);
  const selected = source.locateSource([{ index: layer, start: 14, end: 20 }]);
  assert.equal(selected.missing, comparison);
  assert.deepEqual({ ...selected.hit }, { start: 5, end: 21 });
  assert.deepEqual({ ...selected.difference }, { html: ' missing phrase ', pdf: '', missing: true });
  assert.deepEqual({ ...location.notice, source: undefined }, { ...selected.difference, source: undefined });
  source.connections.get(full).ranges = pairs;
  const mixed = source.locateSource([{ index: layer, start: 14, end: 25 }]);
  assert.equal(mixed.difference.html, ' missing phrase Beta');
  assert.equal(locator.findLocations(pdf, [source.entry(14, 25)])[0].notice.html, 'phrase Beta');
  assert.deepEqual({ ...location.targets[0].range }, { start: 6, end: 20 });
  assert.deepEqual(source.missingRange(layer, 5, 21, comparison), location.targets[0].range);
  assert.equal(source.locateSource([{ index: layer, start: 20, end: 25 }]).missing, undefined);
});
