import { DocumentModel as FixtureDocument } from './support/pdf-harness.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';

test('selection additions leave the prepared default mapping intact', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, 'Before a unique selected word after.'), target = new api.PdfConnections(locator, source.raw);
  const defaults = source.connect([target]).pairs;
  const start = source.raw.indexOf('selected'), end = start + 8;
  const selected = source.remember(start, end, target, { start, end });
  assert.equal(source.entry(start, end).index, source);
  assert.equal(source.pairs, defaults);
  assert.ok(!defaults.includes(selected));
  assert.ok(source.targetConnections(target, false).includes(selected));
  source.connect([target]);
  assert.ok(!source.pairs.includes(selected));
  assert.equal(source.range(target, start, end).connection, selected);
});

test('font refresh invalidates classified results while retaining text alignment', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, '<p>Before <i>word</i> after.</p>');
  const start = source.raw.indexOf('word'), end = start + 4;
  const target = new api.PdfConnections(locator, { raw: source.raw, fontVersion: 0, parts: [
    { start: 0, end: start, font: { italic: false, bold: false } },
    { start, end, font: { italic: false, bold: false } },
    { start: end, end: source.raw.length, font: { italic: false, bold: false } }
  ] });
  source.connect([target]);
  const original = source.getDifferences([target]), connection = source.targetConnections(target, false)[0];
  const alignment = connection.editorDiff.parts;
  const fonts = shared => locator.cacheReview({ index: source, shared }, { fonts: ['italic'] }).items;
  assert.ok(fonts(original).some(item => item.font && item.text === 'word'));
  assert.equal(source.getDifferences([target]), original);
  assert.equal(source.fontsCurrent, true);
  target.parts[1].font.italic = true;
  target.fontVersion++;
  assert.equal(source.fontsCurrent, false);
  source.candidates = () => assert.fail('font publication must not scan text changes again');
  const refreshed = source.getDifferences([target]);
  assert.notEqual(refreshed, original);
  assert.equal(refreshed.items, original.items);
  assert.equal(refreshed.items.missingRanges, original.items.missingRanges);
  assert.equal(refreshed.missing, original.missing);
  assert.equal(fonts(original).filter(item => item.font).length, 1, 'the old snapshot keeps its own styles');
  assert.equal(fonts(refreshed).filter(item => item.font).length, 0);
  assert.equal(connection.editorDiff.parts, alignment);
  assert.equal(source.fontsCurrent, true);
  assert.equal(source.getDifferences([target]), refreshed);
});

test('a rendered layer can publish fonts without invalidating document text or missing anchors', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const raw = 'Alpha wrong omega.', source = new api.PdfConnections(locator, '<p>Alpha right omega.</p>');
  const full = new api.PdfConnections(locator, { raw, sourcePages: [1], pages: [{ number: 1, start: 0, end: raw.length, parts: [] }] });
  const layer = new api.PdfConnections(locator, { raw, layer: { closest: () => ({ dataset: { pageNumber: 1 } }) }, parts: [] });
  const before = source.getDifferences([full, layer]);
  assert.ok(before.items.length);
  assert.equal(before.fontSpans.length, 0);
  layer.parts = [{ start: 0, end: 5, font: { italic: true } }];
  const after = source.getDifferences([full, layer]);
  assert.equal(after.items, before.items);
  assert.equal(after.fontSpans[0].sourceStart, 0);
  assert.equal(after.fontSpans[0].sourceEnd, 5);
  assert.equal(before.fontSpans.length, 0);
});

test('a narrower preferred reading survives a competing passage starting earlier', () => {
  const api = engine(), locator = new api.PdfLocator(), source = new api.PdfConnections(locator, { raw: 'abcd' });
  const narrow = new api.PdfConnections(locator, { raw: 'Xc' }), broad = new api.PdfConnections(locator, { raw: 'ZZZZ' });
  const first = source.remember(1, 3, narrow, 0, 2), second = source.remember(0, 4, broad, 0, 4);
  const items = source.candidates([], [first, second]);
  assert.deepEqual(Array.from(items, item => [item.sourceStart, item.comparison.pdf]), [[1, 'X']]);
  assert.equal(items[0].pdfRange.index, narrow);
});

test('an edit before a connection migrates one shared mapping without changing the old index', () => {
  const api = engine(), pdf = {};
  let value = '<p>Lead.</p><p>Alpha wrong omega.</p>', version = 1;
  const documentModel = new FixtureDocument({ model: { getValue: () => value, getVersionId: () => version } }), model = documentModel.model;
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) }, getPdf: () => pdf });
  const previous = locator.editorSourceIndex(documentModel), start = previous.raw.indexOf('Alpha');
  const end = previous.raw.indexOf('\n', start), target = new api.PdfConnections(locator, 'Alpha right omega.');
  locator.environment.getTargets = () => [target];
  const connection = previous.remember(start, end, target, { start: 0, end: target.raw.trimEnd().length });
  previous.compare(connection);
  previous.connect([target]);
  const snapshot = JSON.stringify(connection.editorDiff.parts), alignment = connection.editorDiff.parts;
  value = value.replace('Lead.', 'A longer lead.'); version++; documentModel.update(documentModel.content);
  const current = locator.editorSourceIndex(documentModel), migrated = current.targetConnections(target, false)[0];
  assert.equal(current.targetConnections(target)[0], migrated);
  assert.equal(migrated.editorDiff.parts, alignment);
  assert.equal(JSON.stringify(connection.editorDiff.parts), snapshot);
  const at = current.raw.indexOf('wrong'), hit = current.range(target, at, at + 5);
  assert.equal(target.raw.slice(hit.start, hit.end), 'right');
});

for (const [split, count] of [[false, 2], [true, 1], [true, 2]])
test(`ME33-705 aligns ${split ? 2 : 1} final pages before ${count} later quotations`, () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const first = 'Die französische Übersetzung wirkt sehr gut bei den Flüchtlingen – Blanquisten, Proudhonisten und Kommunisten.';
  const last = 'Die Heirat wird Mitte Juli herum stattfinden – am 18. oder 19. In der letzten Woche hat mich der „Gaulois“ verheiratet.';
  const source = new api.PdfConnections(locator, first + '\n' + last);
  const lines = [first, last].map(line => line.replace('–', '-'));
  const quote = 'Übersetzung wirkt sehr gut bei den Flüchtlingen – Blanquisten, Proudhonisten und';
  const texts = split ? lines : [lines.join('\n')];
  const end = texts.length;
  texts.push(quote);
  if (count === 2) texts.push('Mitte Juli herum stattfinden – am 18. oder 19. In der letzten Woche');
  let raw = '';
  const pages = texts.map((text, i) => {
    const start = raw.length;
    raw += text + '\n';
    return { number: 741 + i, start, end: raw.length - 1, breaks: !split && !i ? [first.length + 1] : [], parts: [] };
  });
  const target = new api.PdfConnections(locator, { raw, pages, sourcePages: pages.map(p => p.number) });
  const { items } = source.getDifferences([target]);
  assert.ok(source.pairs.every(p => p.targetEnd <= pages[end - 1].end));
  assert.deepEqual(Array.from(items, i => [i.comparison.html, i.comparison.pdf]), [['–', '-'], ['–', '-']]);
  const later = pages[end].start;
  assert.equal(source.locate(target, target.entry(later, later + quote.length), true), null);
  for (const { index } of source.raw.matchAll(/–/g)) {
    const hit = source.range(target, index, index + 1);
    assert.equal(hit.start, index);
    assert.equal(source.range(target, hit.start, hit.end, true).start, index);
  }
});
