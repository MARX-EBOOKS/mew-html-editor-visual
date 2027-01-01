import { DocumentModel as FixtureDocument } from './support/pdf-harness.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';
import { replay } from './support/pdf-cases.mjs';

test('ME08-432 a shared passage anchor has one path and keeps the raw space on a crossing selection', () => {
  const { source, target, locator } = replay('ME08-432');
  const start = 2180, end = 2196;
  assert.equal(source.pairs.filter(pair => pair.start <= start && pair.end > start).length, 1);
  const hit = source.range(target, start, end);
  assert.deepEqual([hit.start, hit.end], [2215, 2232]);
  const back = source.range(target, hit.start, hit.end, true);
  assert.deepEqual([back.start, back.end], [start, end]);
  const { selection } = locator.selectionReview({ source: { index: source, start, end },
    target: { index: target, start: hit.start, end: hit.end }, html: 'n gemachten Mitt', pdf: 'n gemachten M itt' });
  assert.equal(selection.readOnly, true);
  assert.deepEqual(Array.from(selection.comparison.parts.filter(p => p.changed), p => [p.html, p.pdf]), [['', ' ']]);
});

// Decision 81: no separate live mappings may invalidate a published result.
test('a published mapping cannot acquire a second selection-only connection', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, 'Before a unique selected word after.'), target = new api.PdfConnections(locator, source.raw);
  const defaults = source.connect([target]).pairs;
  const start = source.raw.indexOf('selected'), end = start + 8;
  const selected = source.remember(start, end, target, { start, end });
  assert.equal(source.entry(start, end).index, source);
  assert.equal(source.pairs, defaults);
  assert.equal(selected, null);
  assert.deepEqual(source.targetConnections(target), defaults);
  source.connect([target]);
  assert.equal(source.range(target, start, end).connection, defaults[0]);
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
  const original = source.getDifferences([target]), connection = source.targetConnections(target)[0];
  const alignment = connection.parts;
  const fonts = shared => source.reviewCandidates(shared, true, ['italic']).items;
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
  assert.equal(refreshed.items.missing, original.items.missing);
  assert.equal(refreshed.missing, original.missing);
  assert.equal(fonts(original).filter(item => item.font).length, 1, 'the old snapshot keeps its own styles');
  assert.equal(fonts(refreshed).filter(item => item.font).length, 0);
  assert.equal(connection.parts, alignment);
  assert.equal(source.fontsCurrent, true);
  assert.equal(source.getDifferences([target]), refreshed);
});

test('a rendered layer can publish fonts without invalidating document text or missing anchors', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const raw = 'Alpha wrong omega in a long and unambiguous paragraph.', source = new api.PdfConnections(locator, '<p>Alpha right omega in a long and unambiguous paragraph.</p>');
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

// Decision 79: a fresh index must produce the same mapping regardless of edit history.
test('an edit before a connection rebuilds the mapping without changing the old index', () => {
  const api = engine(), pdf = {};
  let value = '<p>Lead.</p><p>Alpha wrong omega in a long and unambiguous paragraph.</p>', version = 1;
  const documentModel = new FixtureDocument({ model: { getValue: () => value, getVersionId: () => version } }), model = documentModel.model;
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) }, getPdf: () => pdf });
  const previous = locator.editorSourceIndex(documentModel), start = previous.raw.indexOf('Alpha');
  const end = previous.raw.indexOf('\n', start), target = new api.PdfConnections(locator, 'Alpha right omega in a long and unambiguous paragraph.');
  locator.environment.getTargets = () => [target];
  const connection = previous.remember(start, end, target, { start: 0, end: target.raw.trimEnd().length });
  previous.connect([target]);
  const snapshot = JSON.stringify(connection.parts), alignment = connection.parts;
  value = value.replace('Lead.', 'A longer lead.'); version++; documentModel.update(documentModel.content);
  const current = locator.editorSourceIndex(documentModel), [migrated] = current.connect([target]).pairs;
  assert.equal(current.targetConnections(target)[0], migrated);
  assert.deepEqual(migrated.parts, alignment);
  assert.equal(JSON.stringify(connection.parts), snapshot);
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
  assert.equal(source.range(target, later, later + quote.length, true), null);
  for (const { index } of source.raw.matchAll(/–/g)) {
    const hit = source.range(target, index, index + 1);
    assert.equal(hit.start, index);
    assert.equal(source.range(target, hit.start, hit.end, true).start, index);
  }
});
