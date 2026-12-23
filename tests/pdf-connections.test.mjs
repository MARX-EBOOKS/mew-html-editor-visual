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
  const refreshed = source.getDifferences([target]);
  assert.notEqual(refreshed, original);
  assert.equal(fonts(refreshed).filter(item => item.font).length, 0);
  assert.equal(connection.editorDiff.parts, alignment);
  assert.equal(source.fontsCurrent, true);
  assert.equal(source.getDifferences([target]), refreshed);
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
