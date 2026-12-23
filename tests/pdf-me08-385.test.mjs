import { reviewCandidates } from './support/pdf-harness.mjs';
import { DocumentModel as FixtureDocument } from './support/pdf-harness.mjs';
import { sourceDecorations } from './support/pdf-harness.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me08-385.json', import.meta.url), 'utf8'));

test('Monaco highlights locatable differences and missing additions as text', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, '<p>A corrupted passage here.</p>');
  const target = new api.PdfConnections(locator, { raw: 'A wrong reading here.', parts: [] });
  source.remember(0, source.raw.length, target, { start: 0, end: target.raw.length });
  const documentModel = new FixtureDocument({ model: { getPositionAt: at => ({ lineNumber: 1, column: at + 1 }) } }), model = documentModel.model;
  const marks = sourceDecorations(source, reviewCandidates(source, { fonts: false, edits: false, text: true, targets: [], connections: source.targetConnections(target, false) }), false, true, undefined, documentModel);
  assert.ok(marks.length);
  for (const mark of marks) {
    assert.equal(mark.options.inlineClassName, 'mew-ocr-diff-text');
    assert.equal(mark.options.before, undefined);
    assert.ok(mark.range.endColumn > mark.range.startColumn);
  }
  const absent = new api.PdfConnections(locator, { raw: '', sourcePages: [1] });
  const missing = sourceDecorations(source, reviewCandidates(source, { fonts: false, edits: false, text: true, targets: [absent], connections: [] }), false, true, undefined, documentModel);
  assert.equal(missing.length, 0, 'unprepared OCR cannot establish missing text');
  const partial = new api.PdfConnections(locator, { raw: 'A wrong', sourcePages: [1] });
  source.remember(0, source.raw.indexOf(' passage'), partial, { start: 0, end: partial.raw.length });
  const mixed = sourceDecorations(source, reviewCandidates(source, { fonts: false, edits: false, text: true, targets: [], connections: source.targetConnections(partial, false) }), false, true, undefined, documentModel);
  assert.ok(mixed.some(mark => mark.options.inlineClassName === 'mew-ocr-diff-text'), 'the locatable part keeps normal highlights');
  assert.equal(mixed.filter(mark => mark.options.before).length, 0, 'missing HTML uses text highlights');
});

test('rendered OCR recovers a word between damaged runs before selection and keeps HTML marks fixed', () => {
  const api = engine(), visible = [], targets = [], locator = new api.PdfLocator({}, {
    document: { createElement: () => ({}) }, getVisiblePages: () => visible, getTargets: () => targets
  });
  const first = 'The opening anchor has enough unique words for a stable correspondence. ';
  const last = ' The closing anchor also has enough distinct words to confirm the ending.';
  const source = new api.PdfConnections(locator, '<p>' + first + 'a'.repeat(150) + ' same patchable ' + 'b'.repeat(150) + last + '</p>');
  const rendered = new api.PdfConnections(locator, { raw: first + 'x'.repeat(150) + ' same patchab1e ' + 'y'.repeat(150) + last, layer: {}, parts: [] });
  targets.push(rendered, new api.PdfConnections(locator, { raw: '', sourcePages: [1] }));
  visible.push({ number: 1, index: rendered });
  source.connect(targets);
  const items = reviewCandidates(source, { fonts: false, edits: true, text: true, targets: targets }), gaps = items.filter(item => item.missing);
  const patch = items.find(item => item.comparison.html === 'l' && item.comparison.pdf === '1');
  assert.ok(patch, 'the locatable word uses rendered OCR as its replacement source');
  assert.equal(gaps.length, 2);
  const documentModel = new FixtureDocument({ model: { getPositionAt: at => ({ lineNumber: 1, column: at + 1 }) } }), model = documentModel.model;
  const marks = () => sourceDecorations(source, reviewCandidates(source, { fonts: false, edits: false, text: true, targets: targets, connections: source.targetConnections(targets) }), false, true, undefined, documentModel);
  const initial = JSON.stringify(marks());
  assert.ok(marks().some(mark => mark.options.inlineClassName === 'mew-ocr-diff-text'));
  assert.equal(marks().filter(mark => mark.options.before).length, 0);
  for (const gap of gaps) for (const at of [gap.sourceStart, gap.sourceEnd]) {
    const location = locator.findLocations({}, [{ index: source, start: at, end: at, text: '', marked: true }], true)[0];
    assert.equal(location.notice.missing, true);
    assert.equal(location.notice.source.start, gap.sourceStart);
    assert.equal(location.notice.source.end, gap.sourceEnd);
    assert.equal(JSON.stringify(marks()), initial);
  }
  for (const phrase of ['same', 'patchable']) {
    const start = source.raw.indexOf(phrase), end = start + phrase.length;
    locator.findLocations({}, [{ index: source, start, end, text: phrase, before: '', after: '' }], true);
    assert.equal(JSON.stringify(marks()), initial, 'selection cannot move or remove prepared HTML marks');
  }
  for (let end = 2; end < first.length; end++) source.remember(0, end, rendered, { start: 0, end });
  assert.equal(JSON.stringify(marks()), initial, 'transient selection mappings cannot evict the prepared HTML highlights');
  assert.equal(sourceDecorations(source, reviewCandidates(source, { fonts: false, edits: false, text: false, targets: targets, connections: source.targetConnections(targets, false) }), false, false, undefined, documentModel).length, 0);
  assert.ok(api.applyTextEdits(source.source, patch.options[0].edits).includes('same patchab1e'));
});

test('normalized exact selections compare the actual OCR text', () => {
  const api = engine(), visible = [], locator = new api.PdfLocator({}, {
    document: { createElement: () => ({}) }, getVisiblePages: () => visible
  });
  const source = new api.PdfConnections(locator, '<p>A known Word in a confirmed passage.</p>');
  const target = new api.PdfConnections(locator, { raw: 'A known word in a confirmed passage.', layer: {}, parts: [] });
  visible.push({ number: 1, index: target });
  source.connect([target]);
  const start = source.raw.indexOf('Word');
  const location = locator.findLocations({}, [{ index: source, start, end: start + 4, text: 'Word' }], true)[0];
  assert.equal(location.targets[0].difference.html, 'Word');
  assert.equal(location.targets[0].difference.pdf, 'word');
});
test('ME08-385 corrupted selections highlight remaining OCR ranges without inventing mappings', () => {
  const api = engine(), visible = [], locator = new api.PdfLocator({}, {
    document: { createElement: () => ({}) }, getVisiblePages: () => visible
  });
  const source = new api.PdfConnections(locator, fixture.source);
  const extracted = new api.PdfConnections(locator, { raw: fixture.raw, sourcePages: [408] });
  const rendered = new api.PdfConnections(locator, { raw: fixture.layerRaw, layer: {}, parts: [] });
  visible.push({ number: 408, index: rendered });
  locator.getDocumentIndex = () => extracted;
  source.connect([rendered, extracted]);
  const start = source.raw.indexOf('Das einzige'), end = source.raw.indexOf('unter-', start) + 6;
  const connections = source.targetConnections(rendered, false);
  for (const from of [start, source.raw.indexOf('Rivalität', start)]) {
    const location = locator.findLocations({}, [{ index: source, start: from, end,
      text: source.raw.slice(from, end), before: '', after: '' }])[0];
    assert.equal(location.notice.missing, true);
    const hit = locator.locateLayer(rendered, [], location.targets).focusHit;
    assert.ok(hit && hit.end > hit.start, 'remaining OCR words receive a range instead of a caret');
    assert.ok(rendered.raw.slice(hit.start, hit.end).includes('Schrecken vor der Leere'));
    if (from === start) assert.ok(rendered.raw.slice(hit.start, hit.end).startsWith('Das einzige'));
  }
  assert.equal(source.targetConnections(rendered, false), connections, 'unreliable OCR ranges cannot become replacement mappings');
});

test('missing OCR ranges exclude text confirmed in a rendered layer', () => {
  const api = engine(), locator = new api.PdfLocator();
  const source = new api.PdfConnections(locator, { raw: 'First passage. Last passage. Missing.' });
  const extracted = new api.PdfConnections(locator, { raw: 'First passage.', sourcePages: [1] });
  const rendered = new api.PdfConnections(locator, { raw: 'First passage. Last passage.', layer: {} });
  source.remember(0, 14, extracted, { start: 0, end: 14 });
  source.remember(0, 28, rendered, { start: 0, end: 28 });
  source.targetConnections(extracted, false)[0].recovered = true;
  const items = reviewCandidates(source, { fonts: false, edits: true, text: true, targets: [rendered, extracted] }).filter(item => item.missing);
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceStart, 28);
  assert.equal(source.remember(28, 14, rendered, { start: 0, end: 14 }), null);
});

test('ME08-385 recovered patches preserve shared words throughout the damaged footer', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, fixture.source);
  const target = new api.PdfConnections(locator, { raw: fixture.raw, sourcePages: [408] });
  source.connect([target]);
  const items = reviewCandidates(source, { fonts: false, edits: true, text: true, targets: [target] });
  for (const phrase of ['Art, wie man sie 1835 gegen', 'schlagen“, und zwar wegen', 'Schrecken vor der Leere', 'siehe vorl', 'Band, S. 176', '193']) {
    const start = source.raw.indexOf(phrase);
    assert.ok(start >= 0);
    assert.ok(!items.some(item => item.sourceStart < start + phrase.length && item.sourceEnd > start), phrase);
  }
  const edits = items.flatMap(item => item.options[0].edits);
  api.validateEdits(fixture.source, edits);
  assert.ok(edits.length);
});
