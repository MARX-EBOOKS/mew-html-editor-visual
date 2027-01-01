import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';

function fixture(html, raw = html) {
  const api = engine();
  let target;
  const locator = new api.PdfLocator({}, {
    document: { createElement: () => ({}) }, getTargets: () => [target]
  });
  const source = new api.PdfConnections(locator, html);
  target = new api.PdfConnections(locator, { raw, parts: [
    { start: 0, end: raw.length, font: { name: 'body', italic: false, bold: false } }
  ] });
  return { api, locator, source, target };
}

test('review and both selections keep an OCR typo beside an exact duplicate', () => {
  const html = 'Der erste Absatz enthält einen Fehler. Der zweite Absatz enthält einen Fehler.';
  const { source, target } = fixture(html, html.replace('Fehler', 'Fehier'));
  target.sourcePages = [1];
  const review = source.getDifferences([target]);
  const start = html.indexOf('Fehler'), end = start + 6;
  assert.deepEqual(Array.from(review.items, item => [item.sourceStart, item.comparison.html, item.comparison.pdf]),
    [[start + 3, 'l', 'i']]);
  target.search = source.search = () => assert.fail('a confirmed change must not trigger another search');
  const hit = source.range(target, start, end);
  assert.equal(target.raw.slice(hit.start, hit.end), 'Fehier');
  const back = source.locateSource([{ index: target, start: hit.start, end: hit.end }]);
  assert.deepEqual([back.hit.start, back.hit.end], [start, end]);
  assert.equal(source.getDifferences([target]), review);
});

test('a late document index supersedes the first layer and keeps the same marker and fonts', () => {
  const { api, locator, source } = fixture('Erster Absatz.\nZweiter Absatz mit Fehler.');
  const numbers = [11, 12], start = source.raw.indexOf('Zweiter'), at = source.raw.indexOf('Fehler') + 3;
  locator.environment.getSourcePages = () => numbers;
  locator.environment.getTargets = () => [];
  const raw = source.raw.replace('Fehler', 'Fehier'), text = raw.slice(start);
  const layer = new api.PdfConnections(locator, { raw: text, layer: { closest: () => ({ dataset: { pageNumber: 12 } }) },
    parts: [{ start: 0, end: 7, font: { italic: true } }] });
  source.connect([layer]);
  source.remember(at, at + 1, layer, 0, 1);
  const full = new api.PdfConnections(locator, { raw, sourcePages: numbers, pages: [
    { number: 11, start: 0, end: start - 1, parts: [] }, { number: 12, start, end: raw.length, parts: [] }
  ] });
  locator.documents.set(locator.pdf, new Map([['pages:11,12', full]]));
  const review = source.getDifferences([layer]);
  assert.equal(review.items.length, 1);
  assert.equal(review.items[0].pdfRange.index, full);
  assert.ok(review.fontSpans.some(span => span.sourceStart === start && span.font.italic));
  const hit = source.range(layer, at, at + 1);
  assert.deepEqual([hit.start, hit.end], [at - start, at - start + 1]);
  assert.equal(hit.connection, source.range(full, at, at + 1).connection);
  const reverse = source.range(layer, hit.start, hit.end, true);
  assert.deepEqual([reverse.start, reverse.end], [at, at + 1]);
  assert.equal(source.range(layer, 0, start - 1), null);
});

test('folded ligatures and surrogate pairs remain whole on the raw edit path', () => {
  for (const [html, pdf] of [['ﬃ', 'ffi'], ['ß', 'ss'], ['ß', 'st'], ['ﬁ', 'f'], ['𠀀', '𠀁']]) {
    const { source, target } = fixture('a' + html + 'b', 'a' + pdf + 'b');
    const pair = source.remember(0, source.raw.length, target, 0, target.raw.length);
    assert.deepEqual(Array.from(pair.parts, part => [part.html, part.pdf]), [['a', 'a'], [html, pdf], ['b', 'b']]);
    const reverse = source.range(target, 1, 1 + pdf.length, true);
    assert.deepEqual([reverse.start, reverse.end], [1, 1 + html.length]);
  }
});

// Decision 9: a confirmed ordered edit is not rejected by a second similarity score.
test('short ordered OCR substitutions retain their character ranges', () => {
  for (const [pdf, expected] of [['AXC', 'X'], ['XYC', 'XY']]) {
    const { source, target } = fixture('ABC', pdf);
    target.sourcePages = [1];
    source.getDifferences([target]);
    const hit = source.range(target, 1, 2);
    assert.equal(hit && pdf.slice(hit.start, hit.end), expected);
  }
});

test('short edits across a layout break stay on the ordered path without a second search', () => {
  for (const [word, reading] of [['Wort', 'Wo'], ['Titel', 'Titxl'], ['ABC', 'A'], ['Marx', 'Marz']]) {
    const { source, target, locator, api } = fixture('Alpha\n' + word, 'Alpha\n' + reading);
    target.sourcePages = [1];
    target.pages = [{ start: 0, end: target.raw.length, breaks: [6], parts: [] }];
    target.search = source.search = () => assert.fail('no search after diff');
    const shared = source.getDifferences([target]);
    assert.equal(shared.missing.length, 0, word);
    assert.equal(source.pairs.length, 1);
    const hit = source.range(target, 6, source.raw.length);
    assert.equal(target.raw.slice(hit.start, hit.end), reading);
    const back = source.range(target, hit.start, hit.end, true);
    assert.deepEqual([back.start, back.end], [6, source.raw.length]);
    const { items } = source.reviewCandidates(shared);
    assert.equal(api.applyTextEdits(source.source, items.flatMap(item => item.options[0].edits)), target.raw);
  }
});

test('independent OCR errors do not exhaust a shared edit limit', () => {
  const { source, target } = fixture('wrong middle '.repeat(150), 'wr0ng middle '.repeat(150));
  target.sourcePages = [1];
  const { items, missing } = source.getDifferences([target]);
  assert.equal(source.pairs.length, 1);
  assert.equal(missing.length, 0);
  assert.equal(items.length, 150);
  for (const [i, item] of items.entries()) {
    const at = i * 13 + 2;
    assert.deepEqual([item.sourceStart, item.pdfRange.start, item.comparison.html, item.comparison.pdf], [at, at, 'o', '0']);
  }
});

test('a real missing tail stays read-only even with a shared trailing newline', () => {
  const { source, target, locator } = fixture('word ending\n', 'word\n');
  target.sourcePages = [1];
  const shared = source.getDifferences([target]), [missing] = shared.missing;
  assert.equal(missing.comparison.html.trim(), 'ending');
  assert.equal(missing.comparison, source.pairs[0].reviewRanges[0]);
  assert.ok(source.pairs[0].parts.includes(missing.comparison));
  assert.equal(missing.comparison.targetStart, missing.comparison.targetEnd);
  assert.equal(missing.pdfSource.difference, missing.comparison);
  assert.deepEqual({ ...missing.comparison.anchor }, { start: 4, end: 4, endBias: true });
  const { items } = source.reviewCandidates(shared);
  assert.equal(items[0].options[0].edits.length, 0);
});

test('one forward connection supplies both directions without a reverse graph', () => {
  const { api, source, target } = fixture('Before a uniquely worded passage after.');
  assert.equal(source.update, undefined, 'connect is the only connection update entry');
  source.getDifferences([target]);
  assert.ok(source.pairs.length);
  for (const pair of source.pairs) {
    assert.ok(pair instanceof api.diffIndex);
    for (const part of pair.parts) {
      assert.ok(!(part instanceof api.diffIndex));
      assert.equal(pair.html.slice(part.start, part.end), part.html);
      assert.equal(pair.pdf.slice(part.targetStart, part.targetEnd), part.pdf);
    }
  }
  const start = source.raw.indexOf('uniquely'), end = start + 8;
  const forward = source.range(target, start, end);
  const reverse = source.range(target, forward.start, forward.end, true);
  assert.equal(reverse.start, start);
  assert.equal(reverse.end, end);
  assert.equal(target.connections.get(source), undefined);
  assert.equal(source.range(target, start, end).connection, forward.connection);
});

// Decisions 15 and 104: a PDF selection uses the forward record, including zero-width changes.
test('reverse selection reads the original character path without a reverse connection', () => {
  const html = 'A distinctive passage contains cat before the ending.';
  const pdf = 'A distinctive passage contains cart before the ending.';
  const { source, target } = fixture(html, pdf);
  target.sourcePages = [1];
  source.connect(target);
  const [pair] = source.targetConnections(target);
  const [part] = pair.reviewRanges;
  const at = html.indexOf('cat') + 2;
  assert.deepEqual([part.html, part.pdf, part.start, part.targetStart], ['', 'r', at, at]);
  const hit = source.range(target, at - 2, at + 2, true);
  assert.deepEqual([hit.start, hit.end], [at - 2, at + 1]);
  assert.equal(hit.connection, pair);
  assert.equal(target.connections.has(source), false);
});

// Decision 104: expanding the selection must leave the existing comparison intact.
test('preparing the surrounding text preserves an accepted inner comparison', () => {
  const html = 'A distinctive passage continues', pdf = html + '!';
  const { source, target } = fixture(html, pdf);
  target.sourcePages = [1];
  const pair = source.remember(0, 21, target, 0, 21);
  const original = pair.parts;
  source.connect(target);
  assert.equal(pair.parts, original);
  assert.equal(pair.end, 21);
  assert.equal(source.range(target, 0, html.length).end, pdf.length);
  assert.equal(source.range(target, 0, pdf.length, true).end, html.length);
});

test('connection records keep text, discrepancy and edge metadata at named coordinates', () => {
  const { api } = fixture('unused');
  const part = new api.diffIndex('wrong ', 'right\n', 12, 34, true);
  assert.equal(part.start, 12);
  assert.equal(part.end, 18);
  assert.equal(part.targetStart, 34);
  assert.equal(part.targetEnd, 40);
  assert.equal(api.sourceEdge(part), 17);
  assert.equal(api.targetEdge(part), 39);
  assert.equal(api.diffIndex.inconsistent(part), true);
  assert.equal(api.diffIndex.inconsistent(new api.diffIndex('word-\nwrap', 'wordwrap', 0, 0, true)), false);
});

test('a marked insertion and its following word map identically before and after queue publication', () => {
  const { source, target, locator } = fixture('hello world', 'hello new world');
  target.sourcePages = [1];
  source.connect([target]);
  const lookup = () => [[6, 6], [6, 11]].map(([a, b]) => {
    const hit = source.range(target, a, b, false, undefined, true);
    return target.raw.slice(hit.start, hit.end);
  });
  assert.deepEqual(lookup(), ['new ', 'new world']);
  const { items: [item] } = source.reviewCandidates(source.getDifferences());
  assert.equal(item.comparison.pdf, 'new ');
  assert.equal(item.options[0].edits[0].text, 'new ');
  assert.deepEqual(lookup(), ['new ', 'new world']);
});

test('alignment and selection build separate paths on their own instances', () => {
  const { api: { diffIndex } } = fixture('');
  const pair = new diffIndex('work  a end', 'work b end');
  assert.equal(pair.align(), pair);
  const parts = pair.parts.slice();
  assert.deepEqual(Array.from(parts, p => [p.html, p.pdf]), [['work ', 'work '], [' ', ''], ['a', 'b'], [' end', ' end']]);
  const source = { index: { pairs: [pair] }, start: 5, end: 7 };
  const selection = new diffIndex(' a', 'b');
  assert.equal(selection.selection(source, undefined, []), selection);
  assert.deepEqual(Array.from(selection.parts, p => [p.html, p.pdf]), [[' ', ''], ['a', 'b']]);
  assert.deepEqual(pair.parts, parts);
  assert.equal(new diffIndex('abc', 'xyz').align(), null);
});

test('a long review refines distinct changes on the original word path', () => {
  const { api } = fixture('');
  const html = 'wrong middle '.repeat(150), pdf = 'wr0ng middle '.repeat(150);
  const words = api.diffIndex.words(html, pdf);
  const wholeWords = words.reviewRanges;
  assert.equal(words.align(128, true), words);
  assert.notEqual(words.reviewRanges, wholeWords);
  const review = api.textDiff(html, pdf, true);
  assert.equal(review.reviewRanges.length, 150);
  assert.ok(review.parts.every(part => !(part instanceof api.diffIndex)));
  assert.deepEqual(review.parts, words.parts);
  for (const part of review.reviewRanges) assert.deepEqual([part.html, part.pdf], ['o', '0']);
});

// Decisions 16 and 81: both directions query the one published set of connections.
test('selection reuses the prepared snapshot and its review queue', () => {
  const { source, target } = fixture('Before a uniquely worded passage after.');
  const data = source.getDifferences([target]), defaults = source.pairs;
  const start = source.raw.indexOf('uniquely');
  const selected = source.range(target, start, start + 8).connection;
  assert.ok(defaults.includes(selected));
  assert.equal(source.range(target, start, start + 8, true).connection, selected);
  assert.equal(source.getDifferences([target]), data);
  assert.equal(source.pairs, defaults);
  assert.equal(source.range(target, start, start + 8).connection, selected);
});

// Decisions 75 and 79: edits use fresh coordinates even when a previous match could be shifted.
test('rebuilding after an insertion leaves the old snapshot intact', () => {
  const passage = 'A uniquely worded passage ends with another distinct sentence.';
  const { api, locator, source, target } = fixture('Lead. ' + passage, passage);
  source.getDifferences([target]);
  const old = source.targetConnections(target)[0], snapshot = JSON.stringify(old);
  const current = new api.PdfConnections(locator, 'A longer lead. ' + passage);
  current.inherit(source);
  const [shifted] = current.getDifferences([target]).connections;
  assert.equal(shifted.start - old.start, 'A longer lead. '.length - 'Lead. '.length);
  assert.equal(shifted.targetStart, old.targetStart);
  assert.deepEqual(shifted.parts, old.parts);
  assert.equal(current.getDifferences([target]).items.length, 0);
  assert.equal(JSON.stringify(old), snapshot);
});

test('a font publication refreshes candidates while retaining text comparison', () => {
  const { source, target, locator } = fixture('Before a uniquely worded passage after.');
  const data = source.getDifferences([target]), connection = source.pairs[0], diff = connection.parts;
  target.parts = target.parts.map(part => ({ ...part, font: { ...part.font, italic: true } }));
  target.fontVersion = 1;
  const current = source.getDifferences([target]);
  assert.notEqual(current, data);
  assert.equal(source.pairs[0], connection);
  assert.equal(connection.parts, diff);
  assert.ok(current.fontSpans.length > 0);
  assert.equal(data.fontSpans.length, 0);
  assert.ok(source.reviewCandidates(current).items.some(item => item.font?.italic === true));
});

test('font indexing prepares its source through connect', async () => {
  const { locator, source, target } = fixture('Before a uniquely worded passage after.');
  target.pages = [{ start: 0, end: target.raw.length, parts: target.parts }];
  locator.indexDocument = async () => target;
  locator.environment.isCurrent = () => true;
  assert.equal(await locator.indexFonts({}, source), target);
  assert.ok(source.pairs.length);
});

test('PDF-only text reverses to the same HTML caret used for insertion', () => {
  const { source, target } = fixture('Alpha omega', 'Alpha new omega');
  target.sourcePages = [1];
  const { items: [item] } = source.getDifferences([target]);
  const { start, end } = item.pdfRange;
  const { hit } = source.locateSource([{ index: target, start, end }]);
  assert.equal(item.sourceStart, item.sourceEnd);
  assert.deepEqual([hit.start, hit.end], [item.sourceStart, item.sourceEnd]);
  const forward = source.range(target, hit.start, hit.end);
  assert.deepEqual([forward.start, forward.end], [start, end]);
});

test('text-only review defers font projection and missing lookups only read published candidates', () => {
  const { source, target, locator } = fixture('one word', 'one ward');
  target.sourcePages = [1];
  const fonts = source.fontSpans.bind(source);
  let projections = 0;
  source.fontSpans = pairs => { projections++; return fonts(pairs); };
  const text = source.getDifferences([target], { text: true, fonts: [] });
  assert.equal(projections, 0);
  assert.equal(text.items.length, 1);
  source.candidates = () => assert.fail('rebuilding a published text queue');
  assert.equal(source.missingRange(target, 4, 8), null);
  const { hit } = source.locateSource([{ index: target, start: 4, end: 8 }]);
  assert.deepEqual([hit.start, hit.end], [4, 8]);
  const visible = [{ number: 1, index: target }];
  const [location] = locator.findLocations(locator.pdf, [source.entry(4, 8)], true, visible);
  assert.equal(location.targets[0].text, 'ward');
  assert.equal(projections, 0);
  assert.equal(source.prepared.review, text);
  for (const styles of [['italic'], [], ['bold']]) {
    const review = source.getDifferences([target], { text: true, fonts: styles });
    assert.equal(review.items[0], text.items[0]);
    assert.equal(projections, 1);
  }
});
