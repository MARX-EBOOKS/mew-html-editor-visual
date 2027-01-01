import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { DocumentModel as FixtureDocument, engine, connectionParts, reviewCandidates, reviewProvider, sourceDecorations } from './support/pdf-harness.mjs';
const pdfApi = engine();

test('ME39-330 keeps both swaps whole and the OCR suffix separate', () => {
  const html = 'Ich habe an B[ebe]l geschrieben und ihm\nOb B[ebe]l in der Versammlung';
  const pdf = html.replaceAll(']l', 'l]').replace('geschrieben', 'geschrieben1-1381');
  const missing = '\nEchter fehlender Absatz.';
  const locator = new pdfApi.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new pdfApi.PdfConnections(locator, html + missing);
  const target = new pdfApi.PdfConnections(locator, { raw: pdf, parts: [], sourcePages: [1] });
  const { items } = source.getDifferences([target], { text: true, fonts: [] });
  assert.deepEqual(Array.from(items, i => [i.comparison.html, i.comparison.pdf, !!i.missing]),
    [[']l', 'l]', false], ['', '1-1381', false], [']l', 'l]', false], [missing, '', true]]);
  assert.equal(items[3].options[0].edits.length, 0);
  const edits = items[0].group.items.flatMap(i => i.options[0].edits);
  assert.equal(pdfApi.applyTextEdits(source.source, edits), html.replaceAll(']l', 'l]') + missing);
  for (const start of [html.indexOf(']l'), html.lastIndexOf(']l')]) {
    const hit = source.range(target, start, start + 2), back = source.range(target, hit.start, hit.end, true);
    assert.equal(pdf.slice(hit.start, hit.end), 'l]');
    assert.deepEqual([back.start, back.end], [start, start + 2]);
  }
});

test('only a local transposition can consume the matching character between edits', () => {
  const changes = (html, pdf) => Array.from(pdfApi.textDiff(html, pdf, true).reviewRanges, p => [p.html, p.pdf]);
  assert.deepEqual(changes('konterre k', 'kontrere k!'), [['er', 're'], ['', '!']]);
  assert.deepEqual(changes('ab ab xyz', 'ba ba xyz!'), [['ab', 'ba'], ['ab', 'ba'], ['', '!']]);
  assert.deepEqual(changes('abc𠀀z', 'ab𠀀cz??'), [['c𠀀', '𠀀c'], ['', '??']]);
  assert.deepEqual(changes('abc', 'xby'), [['a', 'x'], ['c', 'y']]);
  assert.deepEqual(changes('abc', 'bca'), [['a', ''], ['', 'a']]);
  assert.deepEqual(changes('a bc d', 'ab c d!'), [['', '!']]);
  assert.deepEqual(changes('a bc d', ' abc d!'), [['', '!']]);
});

test('layout anchors cross one OCR substitution between matching letters only', () => {
  const extend = (pdf, html, at, step) => Array.from(pdfApi.extendPageRange(pdf, html, at, at, step, null));
  assert.deepEqual(extend('neae', 'neue', 4, -1), [0, 0]);
  assert.deepEqual(extend('neae', 'neue', 0, 1), [4, 4]);
  assert.deepEqual(extend('nxae', 'neue', 4, -1), [3, 3]);
  assert.deepEqual(extend('ne e', 'neue', 4, -1), [3, 3]);
});

test('offset edit transactions are atomic data operations independent of an editor', () => {
  const api = engine(), edits = [{ start: 4, end: 5, text: 'Y', expected: 'e' }, { start: 1, end: 2, text: 'XX', expected: 'b' }];
  const snapshot = JSON.stringify(edits), result = api.applyEdits({ source: 'abcdef', edits });
  assert.equal(result.source, 'aXXcdYf');
  assert.equal(JSON.stringify(edits), snapshot);
  assert.equal(JSON.stringify(result.edits.map(edit => edit.start)), '[1,4]');
  assert.throws(() => api.applyEdits({ source: 'abcdef', edits: [{ start: 1, end: 2, text: 'x', expected: 'old' }] }), /原文已变化/);
  assert.throws(() => api.applyEdits({ source: 'abcdef', edits: [{ start: 1, end: 3, text: '' }, { start: 2, end: 4, text: '' }] }), /重叠/);
});

// Decision 81: looking up a selection cannot add temporary pairs.
test('the update controller owns the same pairs as selection lookup', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, 'Alpha unique selected word beta.'), target = new api.PdfConnections(locator, index.raw);
  assert.equal(Object.getPrototypeOf(index).constructor, api.PdfConnections);
  index.connect([target]);
  const pairs = index.pairs, start = index.raw.indexOf('selected');
  assert.ok(Array.isArray(pairs));
  index.remember = () => assert.fail("a query cannot write a connection");
  const selection = index.range(target, start, start + 8).connection;
  assert.equal(index.pairs, pairs);
  assert.ok(pairs.includes(selection));
  index.connect([target]);
  assert.equal(index.pairs, pairs);
  assert.equal(index.range(target, start, start + 8).connection, selection);
});

test('bounded OCR recovery uses the shared word diff without requiring a global function', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, 'z'.repeat(200)), target = new api.PdfConnections(locator, 'w'.repeat(200));
  assert.equal(index.remember(0, 200, target, { start: 0, end: 200 }, { recover: true }), null);
});

test('connection models own source parsing and read shared document data without locator callbacks', () => {
  const api = engine(), pdf = {}, environment = { document: { createElement: () => ({}) }, getPdf: () => pdf, getSourcePages: () => [2] };
  const locator = new api.PdfLocator({}, environment), source = new api.PdfConnections(locator, '<p>Alpha <i>beta</i>.</p>');
  const target = new api.PdfConnections(locator, { raw: source.raw, sourcePages: [2] });
  locator.documents.set(pdf, new Map([['pages:2', target]]));
  locator.getDocumentIndex = () => { throw new Error('models must not call the provider'); };
  assert.equal(source.locator, undefined);
  assert.equal(source.connect([target]).full, target);
  assert.equal(source.formats[source.raw.indexOf('beta')].italic, true);
  Object.assign(locator.options, { wholeWords: true });
  assert.equal(source.options.wholeWords, true);
  assert.equal(source.matches(['pha']).length, 0);
});

test('indexed missing ranges preserve pairwise font overlap decisions at every boundary', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, 'a'.repeat(400));
  source.formats = source.formats.map(style => ({ ...style, tags: [] }));
  const fontItems = Array.from({ length: 120 }, (_, i) => ({ start: i * 3 + 1, end: i * 3 + 2, font: { italic: true, bold: false } }));
  const connection = new api.diffIndex(source.raw, source.raw);
  source.fontSpans = () => fontItems.map(({ start, end, font }) => ({ sourceStart: start, sourceEnd: end, htmlFont: source.formats[start], font }));
  let seed = 731;
  const next = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  for (let round = 0; round < 100; round++) {
    const missing = Array.from({ length: 30 }, () => {
      const start = next() % 380;
      return { missing: true, sourceStart: start, sourceEnd: start + next() % 12 };
    });
    const expected = fontItems.filter(item => !missing.some(value => value.sourceStart < item.end && value.sourceEnd > item.start));
    const actual = reviewCandidates(source, { items: missing, fonts: ['italic'], connections: [connection] }).filter(item => item.font);
    assert.deepEqual(actual.map(item => item.sourceStart), expected.map(item => item.start));
  }
});

test('ME08-432 joined derZuver retains der and maps the final sentence across anchor groups', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me08-432.json', import.meta.url), 'utf8'));
  for (const newline of ['\r\n', '\n']) for (const raw of [fixture.pdf, fixture.layerRaw]) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const html = fixture.source.replace(/\r?\n/g, newline), index = new api.PdfConnections(locator, html);
    const target = new api.PdfConnections(locator, { raw, parts: [] });
    index.connect([target]);
    const candidates = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    const der = index.raw.lastIndexOf('der Zuverlässigkeit');
    assert.ok(!candidates.some(c => c.sourceStart >= der && c.sourceStart <= der + 4 && c.comparison.pdf.trim() === 'der'),
      'the same der cannot be counted again in the following passage');
    const sentence = 'Beweise der Wahrheit und Beweise der Zuverlässigkeit!';
    const at = index.raw.indexOf(sentence);
    const hit = index.range(target, at, at + sentence.length, false, undefined, true);
    assert.ok(hit, 'one confirmed mapping must cover the sentence across the former seam');
    assert.equal(api.significantText(raw.slice(hit.start, hit.end)), 'BeweisederWahrhaftigkeitundBeweisederZuverlassigkeit!');
    assert.ok(hit.start > raw.lastIndexOf('Mitteilungen'), 'mapping stays in the last paragraph');
    const item = candidates.find(c => c.sourceStart >= at && c.sourceStart < der && c.comparison.pdf === 'aftigk');
    assert.ok(item, 'the actual Wahrheit/Wahrhaftigkeit difference remains reviewable');
    const inserted = index.range(target, item.sourceStart, item.sourceEnd, false, undefined, true);
    assert.equal(raw.slice(inserted.start, inserted.end), 'aftigk');
    assert.ok(inserted.start >= hit.start && inserted.end <= hit.end);
    assert.ok(api.applyTextEdits(html, item.options[0].edits).includes('Beweise der Wahrhaftigkeit und Beweise der'));
  }
});

test('ME08-412 OCR spacing preserves des and prepares the complete footnote dash difference', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me08-412.json', import.meta.url), 'utf8'));
  for (const newline of ['\r\n', '\n']) for (const space of [' ', '  ']) for (const dash of ['–', '—']) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const html = fixture.source.replace(/\r?\n/g, newline).replace('597–601', `597${dash}601`);
    const index = new api.PdfConnections(locator, html);
    const target = new api.PdfConnections(locator, { raw: fixture.pdf.replace('Gestalt des.', `Gestalt${space}des.`), parts: [] });
    index.connect([target]);
    const candidates = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    const des = index.raw.indexOf('des deutschen'), missing = des + 4;
    const word = candidates.filter(c => c.sourceStart < missing + 9 && c.sourceEnd > des);
    assert.equal(word.length, 1);
    assert.equal(word[0].comparison.html.trim(), 'deutschen', 'matching des cannot be borrowed from deutschen');
    assert.ok(word[0].sourceStart >= des + 3);
    assert.match(api.applyTextEdits(html, word[0].options[0].edits), /Gestalt des\s*\.\s*Proletariats/);
    const at = index.raw.indexOf(`597${dash}601`) + 3;
    const item = candidates.find(c => c.sourceStart === at && c.sourceEnd === at + 1);
    assert.ok(item, 'dash is a replacement on first preparation, not a missing -601 insertion');
    assert.deepEqual([item.comparison.html, item.comparison.pdf], [dash, '-']);
    const hit = index.range(target, at, at + 1, false, undefined, true);
    assert.equal(target.raw.slice(hit.start, hit.end), '-');
    assert.ok(api.applyTextEdits(html, item.options[0].edits).includes('597-601'));
    const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: index.targetConnections(target) }), new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }));
    assert.ok(marks.some(m => m.range.startColumn === index.starts[at] + 1 && m.range.endColumn === index.ends[at] + 1));
    assert.ok(!marks.some(m => m.range.startColumn <= index.starts[des + 2] + 1 && m.range.endColumn > index.starts[des] + 1));
    for (const connection of index.targetConnections(target)) {
      assert.equal(connection.parts.map(p => p.html).join(''), index.raw.slice(connection.start, connection.end));
      assert.equal(connection.parts.map(p => p.pdf).join(''), target.raw.slice(connection.targetStart, connection.targetEnd));
    }
  }
});

test('ME08-411 clicking the repeated re removes exactly one copy', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me08-411.json', import.meta.url), 'utf8'));
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, fixture.source);
  const page = new api.PdfConnections(locator, { raw: fixture.pdf, parts: [] });
  index.connect([page]);
  const at = index.raw.indexOf('Prahlerereien');
  assert.ok(at >= 0);
  const items = reviewCandidates(index, { targets: [page] });
  const repeated = items.filter(item => item.sourceStart >= at && item.sourceStart < at + 12);
  assert.equal(repeated.length, 1);
  const [item] = repeated;
  assert.deepEqual([item.comparison.html, item.comparison.pdf], ['re', '']);
  const hit = index.range(page, item.sourceStart, item.sourceEnd, false, undefined, true);
  assert.equal(page.raw.slice(hit.start, hit.end), '');
  assert.ok(api.applyTextEdits(fixture.source, item.options[0].edits).includes('durch Prahlereien mit'));
});

test('ME08-423 marked OCR errors reuse confirmed document mappings beyond page connections', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me08-423.json', import.meta.url), 'utf8'));
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, fixture.source);
  const page = new api.PdfConnections(locator, { raw: fixture.pdf, parts: [] });
  const full = new api.PdfConnections(locator, { raw: fixture.pdf,
    pages: [{ number: 445, start: 0, end: fixture.pdf.length, parts: [] }] });
  locator.getDocumentIndex = () => full;
  locator.environment.getVisiblePages = () => [{ number: 445, index: page }];
  source.connect([page], {});
  locator.indexDocument = () => { throw new Error('marker lookup must not load offscreen text'); };
  full.search = () => { throw new Error('marker lookup must reuse a confirmed connection'); };
  for (const [word, pdf] of [['weißen', 'Î^'], ['ab', '»h']]) {
    const start = source.raw.lastIndexOf(word === 'ab' ? 'abnahm' : word), end = start + word.length;
    const mapped = source.range(page, start, end, false, undefined, true);
    if (mapped) assert.equal(page.raw.slice(mapped.start, mapped.end).trim(), pdf.trim());
    const [location] = locator.findLocations({}, [{ index: source, start, end, marked: true,
      text: source.raw.slice(start, end) }], true);
    assert.equal(location.targets.length, 1);
    const target = location.targets[0];
    assert.equal(target.pageNumber, 445);
    assert.equal(target.difference.html, word);
    assert.equal(target.difference.pdf, pdf);
    assert.equal(target.source.index, source);
  }
});

test('ME08-364 initial selection stays in the article when contents has a stronger word match', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me08-364.json', import.meta.url), 'utf8'));
  for (const ready of [false, true]) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const index = new api.PdfConnections(locator, fixture.source), raw = fixture.pdf + '\n' + fixture.contents;
    const full = new api.PdfConnections(locator, { raw, pages: [
      { number: 387, start: 0, end: fixture.pdf.length, parts: [] },
      { number: 778, start: fixture.pdf.length + 1, end: raw.length, parts: [] }
    ] });
    let available = ready;
    locator.getDocumentIndex = () => available ? full : undefined;
    locator.indexDocument = async () => { available = true; return full; };
    index.connect([full]);
    const start = index.raw.indexOf('Kossuths'), end = start + 'Kossuths'.length;
    const entry = { index, start, end, text: index.raw.slice(start, end),
      before: index.raw.slice(Math.max(0, start - 160), start), after: index.raw.slice(end, end + 160) };
    const mapped = index.range(full, start, end);
    assert.ok(mapped, 'Kossuths must map before clicking the title');
    assert.equal(full.raw.slice(mapped.start, mapped.end), 'Kossuths');
    assert.ok(mapped.end <= fixture.pdf.length, 'on-demand preparation stays in the article');
    assert.ok(full.search(entry).start > fixture.pdf.length, 'unrestricted search prefers the contents entry');
    const [location] = await locator.findLocations({}, [entry]);
    assert.equal(location.targets.length, 1);
    assert.equal(location.targets[0].pageNumber, 387, 'selection must stay on printed page 364');
    assert.equal(location.targets[0].text, 'Kossuths');
  }
});

test('ME08-364 wrapped title compounds keep both sides of the anchor boundary', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me08-364.json', import.meta.url), 'utf8'));
  for (const full of [false, true]) for (const hyphen of ['-', '\u2010', '\u2011']) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const source = fixture.source.replaceAll('Kossuths-Bündnis', `Kossuths${hyphen}Bündnis`);
    const raw = fixture.pdf.replace('Kossuths-\n', `Kossuths${hyphen}\n`);
    const target = new api.PdfConnections(locator, { raw });
    if (full) locator.getDocumentIndex = () => target;
    const index = new api.PdfConnections(locator, source);
    index.connect([target], {});
    const start = index.raw.indexOf('Kossuths'), end = start + 'Kossuths-Bündnis'.length;
    for (const marked of [false, true]) {
      const hit = index.range(target, start, end, false, undefined, marked);
      assert.ok(hit, 'the title is inside the confirmed connection');
      assert.equal(raw.slice(hit.start, hit.end), `Kossuths${hyphen}\nBündnis`);
      const reverse = index.range(target, hit.start, hit.end, true);
      assert.equal(index.raw.slice(reverse.start, reverse.end), `Kossuths${hyphen}Bündnis`);
    }
    const candidates = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    assert.ok(candidates.length, 'unrelated real OCR differences remain reviewable');
    assert.ok(candidates.every(item => item.sourceStart >= end), 'no false title insertion');
    const corrected = api.applyTextEdits(source, candidates.flatMap(item => item.options[0].edits));
    assert.equal(corrected.split(`Kossuths${hyphen}`).length, 3, 'title and heading each retain one occurrence');
    assert.ok(corrected.endsWith(source.slice(source.indexOf('<aside>'))), 'footnote and file ending stay intact');
  }
});

test('ME05-486 joined PDF words retain matching text at passage edges', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me05-486.json', import.meta.url), 'utf8'));
  for (const missing of [false, true]) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const source = missing ? fixture.source.replace('Unsre ', '') : fixture.source;
    const index = new api.PdfConnections(locator, source), target = new api.PdfConnections(locator, { raw: fixture.pdf });
    index.connect([target]);
    const candidates = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    assert.deepEqual(Array.from(candidates, ({ comparison: { html, pdf } }) => ({ html, pdf })), missing
      ? [{ html: '×', pdf: 'X' }, { html: '', pdf: 'Unsre' }] : []);
    if (missing) {
      const corrected = api.applyTextEdits(source, candidates.find(item => item.comparison.pdf === 'Unsre').options[0].edits);
      assert.equal(corrected.replace('UnsreVerwickelungen', 'Unsre Verwickelungen'), fixture.source);
    } else {
      const start = index.raw.indexOf('Unsre'), hit = index.range(target, start, start + 5);
      assert.ok(hit);
      assert.equal(target.raw.slice(hit.start, hit.end), 'Unsre');
    }
  }
});

test('ME05-284 wrapped words and dash variants do not create text highlights', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me05-284.json', import.meta.url), 'utf8'));
  for (const source of [fixture.source, fixture.source.replace(/\r\n/g, '\n')]) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const target = new api.PdfConnections(locator, { raw: fixture.pdf,
      pages: [{ start: 0, end: fixture.pdf.length }], parts: [{ start: 0, end: fixture.pdf.length }] });
    locator.getDocumentIndex = () => target;
    const pdf = {}, index = new api.PdfConnections(locator, source);
    index.connect([target], pdf);
    const candidates = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    assert.ok(candidates.length, 'real OCR errors remain reviewable');
    for (const item of candidates) {
      assert.ok(!/Wo|ist|dem|–/.test(item.comparison.html + item.comparison.pdf),
        JSON.stringify(item.comparison));
    }
    const corrected = api.applyTextEdits(source, candidates.flatMap(item => item.options[0].edits));
    const documentModel = new FixtureDocument({ model: { getValue: () => corrected, getVersionId: () => 2,
      getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
    const revised = locator.editorSourceIndex(documentModel, [target]);
    revised.connect([target], pdf);
    assert.equal(reviewCandidates(revised, { fonts: false, text: true, targets: [target] }).length, 0, 'replaced text stays corrected after remapping');
    assert.equal(sourceDecorations(revised, reviewCandidates(revised, { fonts: true, text: true, targets: [], connections: revised.targetConnections(target) }), documentModel).length, 0);
  }
});

test('ME05-284 a real missing letter disappears from review after replacement', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me05-284.json', import.meta.url), 'utf8'));
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const target = new api.PdfConnections(locator, { raw: fixture.pdf });
  locator.getDocumentIndex = () => target;
  let source = fixture.source.replace('Kölnischen Zeitung', 'Kölnische Zeitung'), version = 1;
  const documentModel = new FixtureDocument({ model: { getValue: () => source, getVersionId: () => version } }), model = documentModel.model;
  const pdf = {}, index = locator.editorSourceIndex(documentModel, [target]);
  index.connect([target], pdf);
  const missing = reviewCandidates(index, { fonts: false, text: true, targets: [target] }).find(item => item.comparison.pdf === 'n');
  assert.ok(missing, 'a real missing letter must still be detected');
  source = api.applyTextEdits(source, missing.options[0].edits); version++; documentModel.update(documentModel.content);
  assert.ok(source.includes('Kölnischen Zeitung'));
  const revised = locator.editorSourceIndex(documentModel, [target]);
  revised?.connect([target], pdf);
  assert.equal(reviewCandidates(revised, { fonts: false, text: true, targets: [target] }).some(item => item.comparison.pdf === 'n'), false);
});

test('ME05-389 OCR error near the final anchor retains the complete font correction', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me05-389.json', import.meta.url), 'utf8'));
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, fixture.source), target = new api.PdfConnections(locator, { raw: fixture.pdf, parts: fixture.parts });
  locator.getDocumentIndex = () => target;
  index.connect([target], {});
  const text = 'Geschrieben von Friedrich Engels.', start = index.raw.indexOf(text), end = start + text.length;
  const hit = index.range(target, start, end, false, undefined, true);
  assert.ok(hit, 'the final attribution stays in the confirmed alignment');
  assert.equal(target.raw.slice(hit.start, hit.end), 'Geschrieben vyn Friedrich Engels.');
  const item = reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: index.targetConnections(target) }).find(item => item.sourceStart === start);
  assert.equal(item?.text, text, 'surplus bold is detected across the OCR error and matching suffix');
  const corrected = api.applyTextEdits(fixture.source, item.options[0].edits);
  assert.equal(corrected, fixture.source.replace(`<b>${text}</b>`, text), 'only formatting changes');
  assert.ok(reviewCandidates(index, { fonts: false, text: true, targets: [target] }).some(item => item.comparison.html === 'o' && item.comparison.pdf === 'y'));
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: index.targetConnections(target) }), documentModel);
  assert.ok(marks.some(mark => mark.options.description === 'PDF font difference'
    && fixture.source.slice(mark.range.startColumn - 1, mark.range.endColumn - 1) === text));
  assert.ok(marks.some(mark => mark.options.description === 'PDF OCR text difference'
    && fixture.source.slice(mark.range.startColumn - 1, mark.range.endColumn - 1) === 'o'));
});

test('ME05-398 missing word prefix shares the highlight, click mapping and replacement', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me05-398.json', import.meta.url), 'utf8'));
  for (const source of [fixture.source, fixture.source.replace(/\r\n/g, '\n')]) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const index = new api.PdfConnections(locator, source), target = new api.PdfConnections(locator, { raw: fixture.pdf });
    locator.getDocumentIndex = () => target;
    index.connect([target], {});
    const at = index.raw.indexOf('versammlung'), item = reviewCandidates(index, { fonts: false, text: true, targets: [target] }).find(item => item.sourceStart === at);
    assert.equal(item?.comparison.html, '');
    assert.equal(item?.comparison.pdf, 'Vereinbarungs');
    assert.equal(item.sourceEnd, at);
    const hit = index.range(target, at, at, false, undefined, true);
    assert.equal(target.raw.slice(hit.start, hit.end), 'Vereinbarungs');
    const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
    const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: index.targetConnections(target) }), documentModel);
    const mark = marks.find(mark => mark.options.before?.inlineClassName === 'mew-ocr-diff-insert'
      && mark.range.startColumn - 1 === source.indexOf('versammlung') && mark.range.endColumn - 1 === source.indexOf('versammlung'));
    assert.ok(mark, 'the missing prefix has its own clickable insertion caret');
    const range = { start: api.lowerBound(index.ends, mark.range.startColumn),
      end: api.lowerBound(index.starts, mark.range.endColumn - 1) };
    const clicked = index.range(target, range.start, range.end, false, undefined, true);
    assert.equal(target.raw.slice(clicked.start, clicked.end).trim(), 'Vereinbarungs');
    const corrected = api.applyTextEdits(source, item.options[0].edits);
    assert.equal(corrected, source.replace('Auflösung der versammlung', 'Auflösung der Vereinbarungsversammlung'));
    const revised = new api.PdfConnections(locator, corrected);
    revised.connect([target], {});
    assert.ok(!reviewCandidates(revised, { fonts: false, text: true, targets: [target] }).some(item => item.comparison.pdf.includes('Vereinbarungs')));
  }
});

test('ME05-281 repeated anchors across a broken word preserve the complete passage', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me05-281.json', import.meta.url), 'utf8'));
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, fixture.source), target = new api.PdfConnections(locator, { raw: fixture.pdf });
  locator.getDocumentIndex = () => target;
  index.connect([target], {});
  const start = index.raw.lastIndexOf('Anforderungen'), end = start + 'Anforderungen'.length;
  const hit = index.range(target, start, end, false, undefined, true);
  assert.ok(hit);
  assert.equal(api.significantText(target.raw.slice(hit.start, hit.end)), 'Anforderungen');
  const candidates = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
  assert.equal(candidates.some(item => item.sourceStart < end && item.sourceEnd > start), false);
  assert.deepEqual(Array.from(candidates, ({ comparison: { html, pdf } }) => ({ html, pdf })), [{ html: 'h', pdf: 'b' }, { html: 'lb', pdf: 'ih' }]);
});

test('ME05-281 trailing whitespace cannot become a replacement from the next page header', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me05-281-boundary.json', import.meta.url), 'utf8'));
  for (const lf of [false, true]) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
      isCurrent: () => true, waitForIdle: async () => {} });
    const index = new api.PdfConnections(locator, lf ? fixture.source.replace(/\r\n/g, '\n') : fixture.source);
    const page = new api.PdfConnections(locator, fixture.pages[0]), pdf = { numPages: 2, getPage: async number => ({
      getTextContent: async () => ({ items: [{ str: fixture.pages[number - 1],
        transform: [1, 0, 0, 1, 0, 100], width: 100, height: 10 }] })
    }) };
    index.connect([page], pdf);
    const before = Array.from(reviewCandidates(index, { fonts: false, text: true, targets: [page] }), item => ({ ...item.comparison }));
    const full = await locator.indexDocument(pdf);
    index.connect([page, full], pdf);
    assert.deepEqual(Array.from(reviewCandidates(index, { fonts: false, text: true, targets: [page, full] }), item => ({ ...item.comparison })), before);
    for (const connection of index.targetConnections(full))
      assert.equal(full.raw.slice(full.pages[0].end, connection.targetEnd).trim(), '', 'next page text stays outside the confirmed connection');
    const edits = reviewCandidates(index, { fonts: false, text: true, targets: [full] }).flatMap(item => item.options[0].edits);
    assert.ok(!api.applyTextEdits(index.source, edits).includes('Karl'), 'batch replacement cannot append the next header');
  }
});

test('source index initializes empty, page-backed and explicit text parts', () => {
  const { PdfConnections, PdfLocator } = engine(), locator = new PdfLocator();
  const empty = new PdfConnections(locator, { raw: '', parts: [] });
  assert.equal(empty.raw, '');
  assert.equal(empty.normalized.text, '');
  assert.deepEqual(Array.from(empty.parts), []);
  assert.deepEqual(Array.from(empty.fontRuns()), []);
  const first = { start: 0, end: 1, font: { bold: true, italic: false } };
  const second = { start: 2, end: 3, font: { bold: false, italic: true } };
  const pages = [{ start: 0, end: 1, parts: [first] }, { start: 2, end: 3, parts: [second] }];
  const full = new PdfConnections(locator, { raw: 'A B', pages });
  assert.deepEqual(full.pages.flatMap(page => page.parts), [first, second]);
  assert.deepEqual(Array.from(full.fontRuns(), run => run.bold), [true, false]);
  const parts = [first];
  assert.equal(new PdfConnections(locator, { raw: 'A', pages, parts }).parts, parts);
});

test('concurrent font indexing shares page work while cancellation stays caller-local', async () => {
  const api = engine();
  let pageReads = 0, operators = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const page = {
    commonObjs: new Map([['f', { name: 'Times', bold: false, italic: false }]]),
    getTextContent: async () => ({ items: [{ str: 'Text', fontName: 'f', transform: [1, 0, 0, 1, 0, 10], height: 10, width: 20 }] }),
    getOperatorList: async () => { operators++; await gate; return { fnArray: [], argsArray: [] }; }
  };
  const pdf = { numPages: 1, getPage: async () => { pageReads++; return page; } };
  const locator = new api.PdfLocator({}, { isCurrent: () => true, waitForIdle: async () => {} });
  const index = await locator.indexDocument(pdf);
  const controller = new AbortController();
  const first = locator.indexFonts(pdf, null, controller.signal), second = locator.indexFonts(pdf);
  await Promise.resolve();
  controller.abort(); release();
  assert.equal(await first, null);
  assert.equal(await second, index);
  assert.equal(pageReads, 1, 'text indexing and font detection use the same PDF page read');
  assert.equal(operators, 1);
  assert.equal(index.fontVersion, 1, 'one metadata publication per page');
});

test('PDF newline differences use a caret without highlighting adjacent letters', () => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const endpoints = [];
    const provider = reviewProvider(engine(), new Map(), undefined, { createRange: () => ({
      setStart(node, offset) { endpoints.push([node, offset]); },
      setEnd(node, offset) { endpoints.push([node, offset]); },
      getBoundingClientRect: () => ({ left: 20, right: 20, top: 20, width: 0, height: 10 }),
      getClientRects: () => [{ left: 20, right: 20, top: 20, width: 0, height: 10 }]
    }) });
    const next = { length: 4 }, raw = 'alpha' + newline + 'beta';
    const index = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw, parts: [
      { node: { length: 5 }, start: 0, end: 5 },
      { node: next, start: 5 + newline.length, end: raw.length }
    ] });
    const div = { clientLeft: 0, clientTop: 0, clientWidth: 100, clientHeight: 100,
      offsetWidth: 100, offsetHeight: 100, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
    const hit = { start: 5, end: 5 + newline.length, difference: { html: 's', pdf: newline } };
    const result = provider.highlights.measureHighlights(div, index, [hit], hit);
    assert.deepEqual(endpoints, [[next, 0], [next, 0]], 'both PDF range endpoints stay at the insertion point');
    assert.equal(result.boxes.length, 1);
    assert.equal(result.boxes[0].caret, true);
    assert.ok(result.boxes[0].w > 0 && result.boxes[0].w * div.clientWidth <= 4, 'narrow visible caret');
    assert.equal(result.notices[0].pdf, newline, 'replacement retains the actual line break');
  }
});

test('font detection preserves unknown attributes and merges only compatible UTF-16 runs', () => {
  const api = engine();
  assert.equal(api.fontStyle(null, 'g_d0_f1').italic, null);
  assert.equal(api.fontStyle(null, 'serif', { fontWeight: '400', fontStyle: 'normal' }).bold, null);
  const italic = api.fontStyle({ name: 'ABCDEF+Times-Italic', italic: true, bold: false });
  const bold = api.fontStyle({ name: 'Helvetica-Bold', italic: false, bold: true });
  assert.equal(italic.italic, true);
  assert.equal(italic.bold, false);
  assert.equal(api.fontStyle({ name: 'Blackadder', bold: false }).bold, false, 'explicit metadata takes priority over name hints');
  assert.equal(api.fontStyle(null, 'Times-BoldOblique').bold, true);
  assert.equal(api.fontStyle(null, '', { fontStyle: 'oblique 12deg' }).italic, true);
  const index = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: '𠀀a b c', parts: [
    { start: 0, end: 3, font: italic }, { start: 4, end: 5, font: italic }, { start: 6, end: 7, font: bold }
  ] });
  const runs = index.fontRuns(2, 7);
  assert.equal(runs.length, 2);
  assert.equal(index.raw.slice(runs[0].start, runs[0].end), 'a b');
  const hover = reviewProvider(api).sourceHover({ text: 'Wort', htmlFont: { italic: true },
    font: { italic: null, bold: true } }, {}).value;
  assert.equal(hover, 'HTML: *Wort*\n\nPDF: **Wort**');
});

// Decisions 48 and 50 keep typographic ellipses distinct from three dots.
test('text and formatting corrections preserve tag boundaries and folded quotes', () => {
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = '<p><i>liebe</i>“ …</p>\n<p>later <b>abc</b>.</p>';
  const documentModel = new FixtureDocument({ model: { getValue: () => source, getVersionId: () => 1 } }), model = documentModel.model;
  const index = locator.editorSourceIndex(documentModel);
  const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: index.raw.replace('liebe“ …', 'Liebe" ...').replace('abc', 'xyz') });
  index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
  const items = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
  assert.deepEqual(Array.from(items, item => [item.comparison.html, item.comparison.pdf]),
    [['l', 'L'], ['…', '...'], ['abc', 'xyz']]);
  const updated = api.applyTextEdits(source, items.flatMap(item => item.options[0].edits));
  assert.equal(updated, '<p><i>Liebe</i>“ ...</p>\n<p>later <b>xyz</b>.</p>', 'merged edits preserve inline tags');

  const formatted = '<p><i>a</i><b>b</b> <i>c</i><b>d</b></p>\n<p><i>E</i><b>F</b></p>';
  const formatIndex = locator.editorSourceIndex(new FixtureDocument({ model: { getValue: () => formatted, getVersionId: () => 1 } }));
  const regular = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: formatIndex.raw, parts: [{ start: 0, end: formatIndex.raw.length, font: { italic: false, bold: false } }] });
  const connection = formatIndex.remember(0, formatIndex.raw.length, regular, { start: 0, end: regular.raw.length });
  const formats = reviewCandidates(formatIndex, { items: [], fonts: ['italic', 'bold'], connections: [connection] });
  assert.equal(formats.map(item => item.text).join(''), 'abcdEF');
  const plain = api.applyTextEdits(formatted, formats.flatMap(item => item.options[0].edits));
  assert.equal(plain, '<p>ab cd</p>\n<p>EF</p>');
});

test('text indexing defers font inspection and shares it with later reviews', async () => {
  const api = engine();
  let operators = 0;
  const objects = new Map();
  const pdf = { numPages: 1, getPage: async () => ({
    commonObjs: objects,
    getOperatorList: async () => { operators++; objects.set('f1', { name: 'Times-BoldItalic', italic: true, bold: true }); },
    getTextContent: async () => ({ items: ['f1', 'missing'].map((fontName, i) => ({
      str: i ? 'unknown' : 'styled', fontName, transform: [1, 0, 0, 1, 0, 100 - i * 20], height: 12, width: 40
    })) })
  }) };
  const locator = new api.PdfLocator({}, { isCurrent: () => true, waitForIdle: async () => {} });
  const text = await locator.indexDocument(pdf);
  assert.equal(operators, 0, 'plain text selection does not load PDF operators');
  const full = await locator.indexFonts(pdf);
  assert.equal(full, text, 'font data enriches the existing text index');
  const runs = full.fontRuns();
  assert.equal(runs[0].italic, true);
  assert.equal(runs[0].bold, true);
  assert.equal(runs[1].italic, null);
  assert.equal(await locator.indexFonts(pdf), full);
  assert.equal(operators, 1);
});

test('page-uniform styles become unknown independently of other pages', async () => {
  for (const styles of [
    [[true, false], [true, true]],
    [[false, true], [true, true]],
    [[true, true], [true, true]],
    [[true, false], [true, false]],
    [[false, true], [false, true]],
    [[false, false], [true, true]],
    [[true, true], [null, null]]
  ]) {
    const api = engine();
    const pages = styles.map(([bold, italic], i) => ({
      commonObjs: new Map([['f', { name: `Face${i}`, bold, italic }]]),
      getOperatorList: async () => ({ fnArray: [37, 38, 44], argsArray: [['f', 12], [3], []] }),
      getTextContent: async () => ({ items: [{ str: `Page${i}`, fontName: 'f', transform: [1, 0, 0, 1, 0, 100], height: 12, width: 40 }] })
    }));
    const pdf = { numPages: pages.length, getPage: async number => pages[number - 1] };
    const locator = new api.PdfLocator({}, { isCurrent: () => true, waitForIdle: async () => {} });
    const full = await locator.indexFonts(pdf);
    for (let i = 0; i < styles.length; i++) {
      const font = full.pages[i].parts[0].font;
      for (const [column, key] of ['bold', 'italic'].entries()) {
        const uniform = styles[i][column] === true;
        assert.equal(font[key], uniform ? null : styles[i][column]);
        if (uniform) assert.match(font.reason, /均为/);
      }
    }
    assert.equal(await locator.indexFonts(pdf), full);
    if (styles.every(style => style[0] === styles[0][0] && style[1] === styles[0][1])) {
      // Unknown attributes must produce neither missing nor surplus style marks.
      for (const htmlStyle of [false, true]) {
        const index = new api.PdfConnections(locator, htmlStyle ? '<b><i>' + full.raw + '</i></b>' : full.raw);
        const connection = index.remember(0, full.raw.length, full, 0, full.raw.length);
        const items = reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: [connection] });
        const knownMismatch = styles[0].some(value => value === false && htmlStyle);
        assert.equal(items.length > 0, knownMismatch);
      }
    }
  }
});

test('uniform page styles are unknown even while later pages are pending', async () => {
  const api = engine();
  let finish, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { finish = resolve; });
  const pages = [1, 2].map(number => ({
    commonObjs: new Map([['f', { name: 'Times-BoldItalic', bold: true, italic: true }]]),
    getTextContent: async () => ({ items: [{ str: `Page${number}`, fontName: 'f', transform: [1, 0, 0, 1, 0, 100], height: 12, width: 40 }] }),
    async getOperatorList() { if (number === 2) { entered(); await gate; } return { fnArray: [], argsArray: [] }; }
  }));
  const pdf = { numPages: 2, getPage: async number => pages[number - 1] };
  const locator = new api.PdfLocator({}, { isCurrent: () => true, waitForIdle: async () => {} });
  const full = await locator.indexDocument(pdf);
  const pending = locator.indexFonts(pdf);
  await waiting;
  assert.ok(full.fontRuns().every(run => run.bold === null && run.italic === null));
  finish();
  await pending;
  assert.ok(full.fontRuns().every(run => run.bold === null && run.italic === null));
});

test('text and font differences coexist across changed text with uniform PDF fonts', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const [html, pdf] of [['WRONG', 'RIGHT'], ['longer', 'x'], ['x', 'longer']]) {
    const index = new api.PdfConnections(locator, html);
    const target = new api.PdfConnections(locator, { raw: pdf,
      parts: [{ start: 0, end: pdf.length, font: { bold: true, italic: false } }] });
    const connection = index.remember(0, html.length, target, { start: 0, end: pdf.length });
    connection.parts = connectionParts([[html, pdf]]);
    const fonts = reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: [connection] });
    assert.deepEqual(Array.from(fonts, item => item.text), [html]);
    assert.ok(reviewCandidates(index, { fonts: false, text: true, targets: [target] }).length, 'font detection retains the text candidate');
    assert.equal(api.applyTextEdits(html, fonts[0].options[0].edits), `<b>${html}</b>`);
    target.parts = [{ start: 0, end: 1, font: { bold: true } },
      { start: 1, end: pdf.length, font: { bold: false } }];
    if (pdf.length > 1) assert.equal(reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: [connection] }).length, 0,
      'unaligned text spanning conflicting PDF fonts has no inferred format edit');
  }
});

test('wrong OCR readings retain eligible styles across font names and HTML-only characters', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const [text, pdf] of [['Neue Rheinische Zeitung', 'Neüe Rheinische Zeitung'],
    ['Neue Rheinische Zeitung', 'Nue Rheinische Zeitung'], ['WRONG', 'RIGHT']]) {
    const html = `<b>${text}</b>`, index = new api.PdfConnections(locator, html);
    const target = new api.PdfConnections(locator, { raw: pdf, parts: Array.from(pdf, (_, i) => ({
      start: i, end: i + 1, font: { name: `Face${i % 2}`, bold: false, italic: false }
    })) });
    const connection = index.remember(0, text.length, target, { start: 0, end: pdf.length });
    const items = reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: [connection] });
    assert.equal(items.length, 1);
    assert.equal(items[0].text, text, 'the correction covers the complete HTML bold span');
    assert.equal(api.applyTextEdits(html, items[0].options[0].edits), text, 'format correction preserves the HTML reading');
    assert.ok(reviewCandidates(index, { fonts: false, text: true, targets: [target] }).length, 'OCR text remains separately reviewable');
  }
  const index = new api.PdfConnections(locator, '<b>AxB</b>');
  const target = new api.PdfConnections(locator, { raw: 'AB', parts: [
    { start: 0, end: 1, font: { bold: false, italic: false } },
    { start: 1, end: 2, font: { bold: true, italic: false } }
  ] });
  const connection = index.remember(0, 3, target, { start: 0, end: 2 });
  assert.deepEqual(Array.from(reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: [connection] }), item => item.text), ['A'],
    'an HTML-only character between conflicting styles has no inferred bold correction');
  const mixed = new api.PdfConnections(locator, '<b><i>WRONG</i></b>');
  target.raw = 'RIGHT';
  target.parts = [
    { start: 0, end: 2, font: { bold: false, italic: false } },
    { start: 2, end: 5, font: { bold: false, italic: true } }
  ];
  const changed = { target, start: 0, end: 5, targetStart: 0, targetEnd: 5,
    parts: connectionParts([['WRONG', 'RIGHT']]) };
  const eligible = reviewCandidates(mixed, { items: [], fonts: ['italic', 'bold'], connections: [changed] });
  assert.equal(api.applyTextEdits(mixed.source, eligible[0].options[0].edits), '<i>WRONG</i>',
    'uniform bold is corrected while mixed italic stays unchanged');
  target.parts[1].font.bold = null;
  target.fontVersion = (target.fontVersion || 0) + 1;
  assert.equal(reviewCandidates(mixed, { items: [], fonts: ['italic', 'bold'], connections: [changed] }).length, 0, 'unknown bold prevents an inferred edit');
});

test('non-bold OCR metadata survives a page containing normal and italic text', async () => {
  const api = engine();
  const items = [{ str: 'Neüe Rheinische Zeitung', fontName: 'regular' }, { str: 'Köln', fontName: 'italic' }];
  const page = { commonObjs: new Map([
    ['regular', { name: 'TimesNewRomanPSMT', bold: false, italic: false }],
    ['italic', { name: 'TimesNewRomanPS-ItalicMT', bold: false, italic: true }]
  ]), getOperatorList: async () => ({ fnArray: [37, 38, 44, 37, 44],
    argsArray: [['regular', 12], [3], [], ['italic', 12], []] }) };
  page.getTextContent = async () => ({ items: items.map(item => ({ ...item, transform: [1, 0, 0, 1, 0, 100], height: 12, width: 50 })) });
  const fonts = await api.readPageFonts(page);
  assert.equal(fonts.get('regular').bold, false);
  assert.equal(fonts.get('regular').italic, false);
  assert.equal(fonts.get('italic').bold, false);
  assert.equal(fonts.get('italic').italic, true);
});

test('text and font highlights keep independent ranges across tags and adjacent changes', () => {
  const api = engine(), provider = reviewProvider(api);
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  for (const [markup, pdf, text, fonts] of [
    ['<i>keinen</i>', 'keinem', ['n'], ['keinen']],
    ['h<i>eine</i>X', 'keineY', ['h', 'X'], ['eine']],
    ['<i>h<b>ein</b>e</i>', 'keine', ['h'], ['h', 'ein', 'e']],
    ['<i>heine Worte</i>', 'keine Worte', ['h'], ['heine Worte']]
  ]) {
    const index = new api.PdfConnections(locator, markup);
    const target = new api.PdfConnections(locator, { raw: pdf,
      parts: [{ start: 0, end: pdf.length, font: { italic: false, bold: false } }] });
    const connection = index.remember(0, index.raw.length, target, { start: 0, end: pdf.length });
    index.fontEdits = () => assert.fail('Highlighting must not build format replacement edits');
    const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [target], connections: [connection] }), documentModel, item => provider.sourceHover(item, model));
    for (const [className, expected] of [['mew-ocr-diff-text', text], ['mew-font-diff-text', fonts]]) {
      assert.deepEqual(Array.from(marks.filter(mark => mark.options.inlineClassName === className),
        mark => markup.slice(mark.range.startColumn - 1, mark.range.endColumn - 1)).sort(), expected.toSorted());
    }
    for (const { options } of marks) {
      const font = options.inlineClassName === 'mew-font-diff-text';
      assert.equal(options.description, font ? 'PDF font difference' : 'PDF OCR text difference');
      assert.match(options.hoverMessage.value, font ? /HTML: \*.+\*\n\nPDF: [^*]/ : /PDF:/);
    }
  }
  const index = new api.PdfConnections(locator, '<i>word</i> gap WRONG');
  const target = new api.PdfConnections(locator, { raw: 'word gap RIGHT',
    parts: [{ start: 0, end: 14, font: { italic: false, bold: false } }] });
  const connection = index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
  const items = reviewCandidates(index, { fonts: true, connections: [connection] });
  const marks = sourceDecorations(index, items, documentModel);
  assert.ok(marks.some(mark => mark.options.description === 'PDF font difference'));
  assert.ok(marks.some(mark => mark.options.description === 'PDF OCR text difference'));
  const gap = index.source.indexOf(' gap ');
  assert.ok(marks.every(({ range }) => range.endColumn - 1 <= gap || range.startColumn - 1 >= gap + 5));
});

test('independent bold and italic detection limits highlights and applied styles', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const html = '<p>Word</p>', index = new api.PdfConnections(locator, html);
  const target = new api.PdfConnections(locator, { raw: index.raw,
    parts: [{ start: 0, end: index.raw.length, font: { italic: true, bold: true } }] });
  const connection = index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
  const pairs = [connection], documentModel = new FixtureDocument({ model: { getPositionAt: at => ({ lineNumber: 1, column: at + 1 }) } }), model = documentModel.model;
  for (const key of ['bold', 'italic']) {
    const items = reviewCandidates(index, { items: [], fonts: [key], connections: pairs });
    assert.equal(items.length, 1);
    const result = new api.PdfConnections(locator, api.applyTextEdits(html, items[0].options[0].edits));
    assert.equal(result.formats[0][key], true);
    assert.equal(result.formats[0][key === 'bold' ? 'italic' : 'bold'], false, 'disabled style is never applied');
    assert.equal(sourceDecorations(index, reviewCandidates(index, { fonts: [key], text: false, targets: [], connections: pairs }), documentModel).length, 1);
    assert.equal(reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: pairs })[0].font[key === 'bold' ? 'italic' : 'bold'], true,
      'filtering preserves the cached PDF font');
  }
  assert.equal(reviewCandidates(index, { items: [], fonts: [], connections: pairs }).length, 0);
  assert.equal(sourceDecorations(index, reviewCandidates(index, { fonts: [], text: false, targets: [], connections: pairs }), documentModel).length, 0);
  const italic = new api.PdfConnections(locator, '<p><i>Word</i></p>');
  const same = italic.remember(0, italic.raw.length, target, { start: 0, end: target.raw.length });
  assert.equal(reviewCandidates(italic, { items: [], fonts: ['italic'], connections: [same] }).length, 0,
    'a bold-only fault disappears when bold detection is disabled');
  const item = reviewCandidates(italic, { items: [], fonts: ['bold'], connections: [same] })[0];
  const updated = new api.PdfConnections(locator, api.applyTextEdits(italic.source, item.options[0].edits));
  assert.equal(updated.formats[0].bold, true);
  assert.equal(updated.formats[0].italic, true, 'adding bold preserves existing italic markup');
});

test('format differences include missing, surplus and partially marked bold italic', () => {
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (let level = 1; level <= 6; level++) {
    const heading = new api.PdfConnections(locator, `<h${level}>2<br>Engels an Marx<br>in London</h${level}>`);
    const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: heading.raw, parts: [{ start: 0, end: heading.raw.length, font: { bold: false, italic: false } }] });
    const connection = heading.remember(0, heading.raw.length, target, { start: 0, end: target.raw.length });
    assert.equal(reviewCandidates(heading, { items: [], fonts: ['italic', 'bold'], connections: [connection] }).length, 0, 'a heading alone does not declare bold');
    for (const markup of ['<b>Title</b>', '<strong>Title</strong>', '<span style="font-weight:700">Title</span>']) {
      const explicit = new api.PdfConnections(locator, `<h${level}>${markup}</h${level}>`);
      assert.equal(explicit.formats[0].bold, true, 'explicit bold inside a heading is retained');
    }
  }
  const html = '<p><i>A</i> <b>B</b> <b><i>C</i></b> <strong>D</strong> <em>E</em> <b style="font-weight:normal">F</b> <i style="font-style:normal">G</i> 𠀀</p>';
  const index = new api.PdfConnections(locator, html);
  const styles = [
    ['A', true, true], ['B', true, true], ['C', false, false], ['D', false, true],
    ['E', true, false], ['F', false, false], ['G', false, false], ['𠀀', true, null]
  ];
  const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: index.raw, parts: styles.map(([text, italic, bold]) => ({
    start: index.raw.indexOf(text), end: index.raw.indexOf(text) + text.length, font: { italic, bold, name: 'fixture' }
  })) });
  const connection = index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
  const items = reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: [connection] });
  assert.deepEqual(Array.from(items, item => item.text), ['A', 'B', 'C', '𠀀']);
  assert.equal(items[0].htmlFont.bold, false, 'italic alone misses the bold half');
  assert.equal(items[1].htmlFont.italic, false, 'bold alone misses the italic half');
  assert.equal(items[2].font.bold, false, 'surplus HTML formatting is also flagged');
  const revised = api.applyTextEdits(html, items.flatMap(item => item.options[0].edits));
  const corrected = new api.PdfConnections(locator, revised);
  assert.equal(corrected.raw, index.raw, 'format replacement preserves all visible text and UTF-16 characters');
  const confirmed = corrected.remember(0, corrected.raw.length, target, { start: 0, end: target.raw.length });
  assert.equal(reviewCandidates(corrected, { items: [], fonts: ['italic', 'bold'], connections: [confirmed] }).length, 0, 'missing, surplus and mixed bold/italic are corrected together');
  assert.ok(revised.includes('<strong>D</strong> <em>E</em>'), 'already correct formatting stays unchanged');
  const documentModel = new FixtureDocument({ model: { getPositionAt: at => ({ lineNumber: 1, column: at + 1 }) } }), model = documentModel.model;
  const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: [connection] }), documentModel);
  assert.ok(marks.length >= 4);
  assert.ok(marks.every(mark => !html.slice(mark.range.startColumn - 1, mark.range.endColumn - 1).includes('<')), 'decorations exclude markup');
});

test('font edits move nearby bold and italic boundaries instead of duplicating wrappers', () => {
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const [html, font, expected] of [
    ['<p><b>A</b> B</p>', { bold: true }, '<p><b>A B</b></p>'],
    ['<p>B <strong>C</strong></p>', { bold: true }, '<p><strong>B C</strong></p>'],
    ['<p><em>A</em> B <em>C</em></p>', { italic: true }, '<p><em>A B C</em></p>'],
    ['<p><i>A</i>\tB\t<i>C</i></p>', { italic: true }, '<p><i>A\tB\tC</i></p>'],
    ['<p><b>A</b> B <strong>C</strong></p>', { bold: true }, '<p><b>A B</b> <strong>C</strong></p>'],
    ['<p><b>A</b>\nB</p>', { bold: true }, '<p><b>A</b>\n<b>B</b></p>'],
    ['<p><b>A</b> X B</p>', { bold: true }, '<p><b>A</b> X <b>B</b></p>'],
    ['<p><b style="font-weight:normal">A</b> B</p>', { bold: true }, '<p><b style="font-weight:normal">A</b> <b>B</b></p>'],
    ['<p><b>A</b> B <i>C</i></p>', { bold: true, italic: true }, '<p><b>A</b> <b><i>B</i></b> <i>C</i></p>']
  ]) {
    const index = new api.PdfConnections(locator, html), start = index.raw.indexOf('B');
    const revised = api.applyTextEdits(html, index.fontEdits(start, start + 1, font));
    assert.equal(revised, expected);
    const corrected = new api.PdfConnections(locator, revised);
    assert.equal(corrected.raw, index.raw);
    for (const key of ['bold', 'italic']) {
      for (let at = 0; at < index.raw.length; at++) {
        if (/\s/.test(index.raw[at])) continue;
        assert.equal(corrected.formats[at][key], at === start && typeof font[key] === 'boolean' ? font[key] : index.formats[at][key]);
      }
    }
  }
});

test('font edits move touching tags and remove all selected bold and italic wrappers for plain text', () => {
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const [html, selected, font, expected] of [
    ['<p><i>A</i>B</p>', 'B', { italic: true }, '<p><i>AB</i></p>'],
    ['<p>B<em>C</em></p>', 'B', { italic: true }, '<p><em>BC</em></p>'],
    ['<p><strong>A</strong>B<strong>C</strong></p>', 'B', { bold: true }, '<p><strong>ABC</strong></p>'],
    ['<p><b><i>ABC</i></b></p>', 'ABC', { bold: false, italic: false }, '<p>ABC</p>'],
    ['<p><b>A<i>B</i>C</b></p>', 'ABC', { bold: false, italic: false }, '<p>ABC</p>'],
    ['<p><i style="font-style:normal">ABC</i></p>', 'ABC', { italic: false }, '<p>ABC</p>'],
    ['<p><b><i>ABC</i></b></p>', 'B', { bold: false, italic: false }, '<p><b><i>A</i></b>B<b><i>C</i></b></p>']
  ]) {
    const index = new api.PdfConnections(locator, html), start = index.raw.indexOf(selected);
    const revised = api.applyTextEdits(html, index.fontEdits(start, start + selected.length, font));
    assert.equal(revised, expected);
    assert.equal(new api.PdfConnections(locator, revised).raw, index.raw);
  }
});

test('font edits reuse source coordinates and preserve entities, attributes and inline structure', () => {
  const api = engine();
  const document = { createElement: () => ({ set innerHTML(text) { this.content = { textContent: text === '&amp;' ? '&' : text }; } }) };
  const locator = new api.PdfLocator({}, { document });
  const html = '<p id="keep"><i>A&amp;<a href="/keep">𠀀B</a>C</i></p>';
  const index = new api.PdfConnections(locator, html);
  document.createElement = () => { throw new Error('must reuse the existing source index'); };
  const edits = index.fontEdits(1, 5, { italic: false, bold: true });
  const revised = api.applyTextEdits(html, edits);
  assert.equal(revised, '<p id="keep"><i>A</i><span style="font-weight:bold">&amp;</span><a href="/keep"><span style="font-weight:bold">𠀀B</span></a><i>C</i></p>');
  assert.equal(index.fontEdits(0, 1, { italic: null, bold: null }).length, 0, 'unknown PDF styles never produce automatic edits');
  assert.throws(() => api.applyTextEdits(html.replace('𠀀B', 'changed'), edits), /原文已变化/);
});

test('normal PDF formatting removes surplus tags and preserves formatting outside a partial correction', () => {
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const [html, expected] of [
    ['<p><i>Vorträge über die Grundlagen</i></p>', '<p>Vorträge über die Grundlagen</p>'],
    ['<p><b><em>Vorträge über die Grundlagen</em></b></p>', '<p>Vorträge über die Grundlagen</p>'],
    ['<p><span style="font-style:italic;color:red">Vorträge über die Grundlagen</span></p>', '<p><span style="color:red">Vorträge über die Grundlagen</span></p>'],
    ['<p><i id="keep">Vorträge über die Grundlagen</i></p>', '<p><span id="keep">Vorträge über die Grundlagen</span></p>']
  ]) {
    const index = new api.PdfConnections(locator, html), end = index.raw.trimEnd().length;
    assert.equal(api.applyTextEdits(html, index.fontEdits(0, end, { italic: false, bold: false })), expected);
  }
  const html = '<p><i>A<a href="/keep">BC</a>D</i></p>', index = new api.PdfConnections(locator, html);
  const edits = index.fontEdits([
    { sourceStart: 1, sourceEnd: 2, font: { italic: false, bold: null } },
    { sourceStart: 3, sourceEnd: 4, font: { italic: false, bold: null } }
  ]);
  const revised = api.applyTextEdits(html, edits);
  assert.equal(revised, '<p><i>A</i><a href="/keep">B<i>C</i></a>D</p>');
  const corrected = new api.PdfConnections(locator, revised);
  assert.equal(corrected.raw, index.raw);
  assert.deepEqual(Array.from(corrected.formats.slice(0, 4), font => font.italic), [true, false, true, false]);
});

test('retained OCR font declarations participate in style comparison even when invisible or not embedded', async () => {
  const api = engine();
  const objects = new Map([
    ['hidden', { name: 'TimesNewRomanPS-BoldMT', italic: false, bold: true, missingFile: true }],
    ['hiddenItalic', { name: 'TimesNewRomanPS-BoldItalicMT', italic: true, bold: true, missingFile: false }],
    ['visible', { name: 'Helvetica-Bold', italic: false, bold: true, missingFile: true }],
    ['regular', { name: 'Helvetica', italic: false, bold: false }]
  ]);
  const items = [...objects.keys()].map(fontName => ({ fontName, str: fontName }));
  let calls = 0;
  const page = { commonObjs: objects, getOperatorList: async () => {
    calls++;
    return { fnArray: [10, 38, 37, 44, 37, 44, 11, 37, 44],
      argsArray: [[], [3], ['hidden', 8.5], [], ['hiddenItalic', 8.5], [], [], ['visible', 12], []] };
  } };
  page.getTextContent = async () => ({ items: items.map(item => ({ ...item, transform: [1, 0, 0, 1, 0, 100], height: 12, width: 50 })) });
  const fonts = await api.readPageFonts(page);
  assert.equal(fonts.get('hidden').bold, true);
  assert.equal(fonts.get('hidden').declaredBold, true);
  assert.match(fonts.get('hidden').reason, /OCR 字体/);
  assert.equal(fonts.get('hiddenItalic').italic, true);
  assert.equal(fonts.get('hiddenItalic').declaredItalic, true);
  assert.equal(fonts.get('hiddenItalic').bold, true);
  assert.equal(fonts.get('visible').bold, true);
  assert.equal(await api.readPageFonts(page), fonts);
  assert.equal(calls, 1);
});

test('mixed visibility retains font declarations but failed inspection remains unknown', async () => {
  const api = engine(), commonObjs = new Map([['f', { name: 'Helvetica-Bold', bold: true, italic: false }]]);
  for (const [i, getOperatorList] of [
    async () => ({ fnArray: [37, 44, 38, 44], argsArray: [['f', 12], [], [7], []] }),
    async () => { throw new Error('unavailable operators'); }
  ].entries()) {
    const fonts = await api.readPageFonts({ commonObjs, getOperatorList,
      getTextContent: async () => ({ items: [{ fontName: 'f', str: 'Word', transform: [1, 0, 0, 1, 0, 100], height: 12, width: 40 }] }) });
    assert.equal(fonts.get('f').bold, null, 'uniform bold is unknown regardless of visibility');
    assert.equal(fonts.get('f').italic, i === 0 ? false : null);
    assert.ok(fonts.get('f').reason);
  }
});

test('review font loading uses metadata without reading scan pixels', async () => {
  const api = engine();
  const items = Array.from({ length: 12 }, (_, i) => ({ str: 'abcdefghijklmnopqrst', fontName: i === 11 ? 'regular' : 'bold',
    transform: [24, 0, 0, 24, 50, 550 - i * 40], height: 24, width: 400 }));
  const page = { commonObjs: new Map([['bold', { name: 'Same-Bold', bold: true, italic: false }],
    ['regular', { name: 'Same-Regular', bold: false, italic: false }]]),
    objs: {},
    getOperatorList: async () => ({ fnArray: [10, 12, 85, 11, 37, 38, 44],
      argsArray: [[], [600, 0, 0, 600, 0, 0], ['scan'], [], ['bold', 24], [3], []] }),
    getTextContent: async () => ({ items }) };
  let scanReads = 0;
  page.objs.get = () => { scanReads++; throw new Error('Review must not read scan pixels'); };
  const pdf = { numPages: 1, getPage: async () => page };
  const baseFonts = await api.readPageFonts(page);
  assert.equal(baseFonts.get(items[2].fontName).bold, null, 'PDF loading alone never detects scan bold');
  const locator = new api.PdfLocator({}, { isCurrent: () => true, waitForIdle: async () => {} });
  const readPageFonts = api.readPageFonts;
  const index = await locator.indexFonts(pdf), fonts = await readPageFonts(page);
  assert.equal(await readPageFonts(page), fonts, 'provider shares cached PDF metadata');
  assert.equal(baseFonts.get(items[2].fontName).bold, null, 'review retains unknown bold metadata');
  assert.equal(fonts.get('bold').bold, null, 'character-weighted dominant declaration is not trusted');
  assert.equal(index.pages[0].parts[0].font.bold, null, 'baseline text is not guessed regular');
  assert.equal(index.pages[0].parts[11].font.bold, false, 'minority regular metadata survives');
  const spans = items.map(item => ({ textContent: item.str, ownerDocument: { defaultView: {
    getComputedStyle: () => ({ fontFamily: 'Same', fontStyle: 'normal', fontWeight: '400' })
  } } }));
  const view = { pdfPage: page, _textHighlighter: { textDivs: spans } };
  await new Promise(resolve => api.layerFonts(view, {}, resolve));
  const fontAt = api.layerFonts(view, {}, () => {});
  assert.deepEqual(Array.from(fontAt.spans.values()), spans, 'selection reuses the font lookup span list');
  assert.equal(fontAt.font(items[2]).bold, null, 'selection uses PDF metadata without scan estimates');
  assert.equal(fonts.get(items[2].fontName).bold, null);
  assert.equal(index.pages[0].parts[2].font.bold, null);
  assert.equal(scanReads, 0, 'review indexing and selection never access scan image data');
});

test('Tesseract placeholder fonts remain unknown and cannot produce surplus HTML style differences', async () => {
  const api = engine();
  for (const name of ['GlyphLessFont', 'ABCDEF+GlyphLessFont']) {
    const style = api.fontStyle({ name, bold: false, italic: false }, '', { fontWeight: '700', fontStyle: 'italic' });
    assert.equal(style.bold, null);
    assert.equal(style.italic, null);
    assert.match(style.reason, /占位字体/);
    const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const html = '<p><b><i>Word</i></b></p>';
    const index = new api.PdfConnections(locator, html);
    const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: index.raw, parts: [{ start: 0, end: index.raw.length, font: style }] });
    const connection = index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
    assert.equal(reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: [connection] }).length, 0);
  }
});

test('locator returns page targets and rendered/source ranges without the highlight script', async () => {
  const api = engine();
  const texts = ['First page heading. Repeated words end here.', 'Second page heading. Repeated words end here.'];
  let reads = 0, indexed = 0;
  const pdf = { numPages: 2, async getPage(number) {
    reads++;
    return { async getTextContent() { return { items: [{ str: texts[number - 1],
      transform: [1, 0, 0, 1, 0, 500], width: 800, height: 24 }] }; } };
  } };
  const locator = new api.PdfLocator({}, {
    document: { createElement: () => ({}) }, isCurrent: current => current === pdf,
    waitForIdle: async () => {}, onIndexed: () => indexed++
  });
  const source = new api.PdfConnections(locator, '<p>' + texts.join('</p><p>') + '</p>');
  const start = source.raw.lastIndexOf('Repeated'), end = start + 'Repeated words'.length;
  const entry = { index: source, start, end, text: source.raw.slice(start, end),
    before: 'Second page heading. ', after: ' end here.' };
  const [location] = await locator.findLocations(pdf, [entry]);
  assert.equal(location.targets.length, 1);
  assert.equal(location.targets[0].pageNumber, 2);
  const page = new api.PdfConnections(locator, texts[1]);
  const { hits, focusHit } = locator.locateLayer(page, [], location.targets);
  assert.equal(hits.length, 1);
  assert.equal(page.raw.slice(focusHit.start, focusHit.end), entry.text);
  const { hit, difference } = locator.locateSource(source, [{ index: page, start: focusHit.start, end: focusHit.end }]);
  assert.equal(hit.start, start, 'reverse search respects the second page scope');
  assert.equal(hit.end, end);
  assert.equal(difference, null);
  assert.ok(Array.isArray(locator.findLocations(pdf, [entry])), 'prepared locations are synchronous');
  assert.equal(reads, 2, 'the PDF index is reused');
  assert.equal(indexed, 1);
});

test('ME32-007 reverse selections reuse OCR alignment around Gewißheit', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me32.json', import.meta.url), 'utf8'));
  const api = engine();
  const pdf = { numPages: 1, async getPage() {
    return { getTextContent: async () => ({ items: fixture.pages[0].items }) };
  } };
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    isCurrent: () => true, waitForIdle: async () => {} });
  const source = new api.PdfConnections(locator, fixture.html), full = await locator.indexDocument(pdf);
  const page = new api.PdfConnections(locator, full.raw.trim());
  source.connect([page], pdf);
  for (const [word, expected] of [['hatte', 'hatte'], ['ihn', 'ihn'], ['GewiBheit', 'Gewißheit'], ['abzunehmen', 'abzunehmen']]) {
    const start = page.raw.indexOf(word, page.raw.indexOf('GewiBheit'));
    assert.ok(start >= 0);
    const { hit, difference } = locator.locateSource(source, [{ index: page, start, end: start + word.length }]);
    assert.ok(hit, `reverse selection of ${word} must survive neighbouring OCR errors`);
    assert.equal(source.raw.slice(hit.start, hit.end), expected);
    assert.equal(!!difference, word === 'GewiBheit');
    const forward = source.range(page, hit.start, hit.end);
    assert.equal(forward.start, start);
    assert.equal(forward.end, start + word.length);
  }
});

test('background document mapping retains page font highlights alongside text differences', async () => {
  const api = engine();
  const text = 'Und endlich kommt er doch. Wie Kinder unter dem großen Himmelssaal.';
  const later = 'Another independent passage follows on the next page with enough context.';
  const pdf = { numPages: 2, getPage: async number => ({ getTextContent: async () => ({ items: [{
    str: number === 1 ? text : later, transform: [1, 0, 0, 1, 0, 100], height: 12, width: 400
  }] }) }) };
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    isCurrent: () => true, waitForIdle: async () => {} });
  const index = new api.PdfConnections(locator, '<p>' + text.replace('Kinder', '<i>Kinder</i>').replace('endlich', '<b>endlich</b>').replace('unter', 'untex')
    + '</p><p>' + later + '</p>');
  const page = new api.PdfConnections(locator, text);
  page.parts = [{ start: 0, end: page.raw.length, font: { italic: false, bold: false } }];
  index.remember(0, text.length, page, { start: 0, end: page.raw.length });
  const documentModel = new FixtureDocument({ model: { getPositionAt: at => ({ lineNumber: 1, column: at + 1 }) } }), model = documentModel.model;
  const marks = targets => sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: targets.flatMap(target =>
    index.targetConnections(target)) }), documentModel);
  assert.equal(marks([page]).filter(mark => mark.options.description === 'PDF font difference').length, 2);
  const full = await locator.indexDocument(pdf);
  for (let refresh = 0; refresh < 2; refresh++) {
    index.connect([page, full], pdf);
    const refreshed = marks([page, full]);
    assert.ok(refreshed.some(mark => mark.options.description === 'PDF OCR text difference'));
    assert.equal(refreshed.filter(mark => mark.options.description === 'PDF font difference').length, 2,
      'the text-only document mapping must not discard the page font mapping');
  }
});

test('locator cancels obsolete extraction and keeps document caches per reader', async () => {
  const api = engine();
  let current = true, reads = 0;
  const pdf = { numPages: 1, async getPage() {
    reads++;
    return { async getTextContent() { return { items: [] }; } };
  } };
  const locator = new api.PdfLocator({}, {
    isCurrent: () => current, waitForIdle: async () => { current = false; }
  });
  assert.equal(await locator.indexDocument(pdf), null);
  assert.equal(reads, 0, 'a replaced PDF is not extracted after the idle wait');
  assert.equal(locator.getDocumentIndex(pdf), undefined);
  current = true;
  const other = new api.PdfLocator({}, { isCurrent: () => current, waitForIdle: async () => {} });
  const full = await other.indexDocument(pdf);
  assert.ok(full);
  assert.equal(full, other.getDocumentIndex(pdf), 'document extraction returns the published class cache');
  assert.equal(await other.indexDocument(pdf), full, 'cache hits return the same document index');
  assert.equal(reads, 1);
  assert.equal(locator.getDocumentIndex(pdf), undefined, 'another reader cannot populate this cache');
});

// Decision 77: markup-only edits keep the visible text alignment.
test('source/PDF pairs reuse text mappings across markup-only edits', () => {
  const api = engine();
  const firstPdf = {}, secondPdf = {};
  let pdf = firstPdf, source = '<p>First independent passage with enough unchanged words for mapping.</p>', version = 1;
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) }, getPdf: () => pdf });
  const documentModel = new FixtureDocument({ model: { getValue: () => source, getVersionId: () => version } }), model = documentModel.model;
  const target = new api.PdfConnections(locator, 'First independent passage with enough unchanged words for mapping.');
  const before = locator.editorSourceIndex(documentModel);
  assert.ok(before instanceof api.PdfConnections);
  assert.equal(before.source, source);
  before?.connect([target], pdf);
  assert.ok(before.targetConnections(target).length);
  assert.equal(locator.editorSourceIndex(documentModel), before);
  pdf = secondPdf;
  assert.notEqual(locator.editorSourceIndex(documentModel), before, 'PDF switches have independent owners');
  pdf = firstPdf;
  assert.equal(locator.editorSourceIndex(documentModel), before);
  source = source.replace('<p>', '<p><b>').replace('</p>', '</b></p>'); version++; documentModel.update(documentModel.content);
  const after = locator.editorSourceIndex(documentModel);
  assert.notEqual(after, before);
  assert.equal(after.targetConnections(target), before.targetConnections(target));
  after?.connect([target], pdf);
  assert.ok(after.targetConnections(target).length);
  assert.equal(after.formats[0].bold, true);
  assert.equal(before.formats[0].bold, false);
  assert.equal(locator.editorSourceIndex(documentModel), after, 'all consumers share the rebuilt snapshot');
});

test('ME23-109 regression: a repeated phrase does not turn an extra letter into missing text', async () => {
  const api = engine(), numbers = [1, 2], phrase = 'separate descriptions of price or';
  const body = 'The second object may be represented by different quantities of metals and therefore has several '
    + phrase + '\nappears alongside other descriptions that serve the same mathematical purpose. '
    + 'Later the text explains also why several measures are needed in force at the same time, and gives separate descriptions of price in silver.';
  const next = 'Another paragraph begins on the next page and describes a single unit of account.';
  const notes = ['A footnote explains the first example.', 'The second footnote identifies its source.'];
  const pdf = { getPage: async n => ({ getTextContent: async () => ({
    items: [[body, next][n - 1], notes[n - 1]].map((str, i) => ({
      str, height: 9, width: 400, transform: [9, 0, 0, 9, 20, 200 - i * 30], hasEOL: true
    }))
  }) }) };
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getPdf: () => pdf, getSourcePages: () => numbers, isCurrent: () => true, waitForIdle: async () => {} });
  const edited = 'separeate descriptions of price or';
  const html = body.replace(phrase, edited).replace('\nappears', ' apzpears');
  const index = new api.PdfConnections(locator, '<p>' + html + '</p><p>' + next + '</p><aside><p>' + notes.join('</p><p>') + '</p></aside>');
  const full = await locator.indexDocument(pdf, numbers);
  const { items } = index.getDifferences();
  assert.deepEqual(Array.from(items, item => [item.comparison.html, item.comparison.pdf, !!item.missing]),
    [['e', '', false], ['z', '', false]]);
  const at = full.raw.indexOf(phrase), hit = index.range(full, at, at + phrase.length, true);
  assert.ok(hit);
  assert.equal(index.raw.slice(hit.start, hit.end), edited);
});

test('MEW_BRIEF/23/ME23-316 prepares reusable mappings across five actual OCR pages', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me23.json', import.meta.url), 'utf8'));
  const api = engine();
  const pdf = { numPages: fixture.pages.length, async getPage(n) {
    return { getTextContent: async () => ({ items: fixture.pages[n - 1].items }) };
  } };
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    isCurrent: () => true, waitForIdle: async () => {} });
  const source = new api.PdfConnections(locator, fixture.html);
  const full = await locator.indexDocument(pdf, fixture.pages.map((_, i) => i + 1));
  for (const page of full.pages) for (const part of page.parts)
    assert.equal(full.raw.slice(part.start, part.end), part.item.str, 'page-local construction keeps global item offsets');
  source.connect([full]);
  const connections = source.targetConnections(full);
  assert.ok(connections.length >= 8, 'footnote ordering must not discard independently validated passages');
  source.connect([full]);
  assert.equal(source.targetConnections(full), connections, 'review initialization reuses prepared mappings');
  const touchedPages = new Set();
  let changed = 0, probes = 0;
  for (const item of connections) {
    const ranges = item.parts;
    for (const [position, span] of ranges.entries()) {
      if (span.html.length && span.pdf.length) {
        const start = item.start + span.start + (span.changed ? 0 : Math.floor(span.html.length / 2));
        const end = span.changed ? item.start + span.end : start + 1;
        const hit = source.range(full, start, end, false, item);
        assert.ok(hit);
        const insertions = (parts, offset) => parts.filter(part =>
          part.start === offset && part.end === offset && api.significantText(part.pdf)).map(part => part.pdf).join('');
        const before = insertions(ranges.slice(0, position), start - item.start);
        const after = insertions(ranges.slice(position + 1), end - item.start);
        assert.equal(api.significantText(full.raw.slice(hit.start, hit.end)),
          api.significantText(before + (span.changed ? span.pdf : source.raw.slice(start, end)) + after));
        const reverse = source.range(full, hit.start, hit.end, true, item);
        assert.ok(reverse.start <= start && reverse.end >= end, 'reverse selections include touching HTML-only text');
        const roundTrip = source.range(full, reverse.start, reverse.end, false, item);
        assert.equal(roundTrip.start, hit.start); assert.equal(roundTrip.end, hit.end);
        for (const page of full.pages) if (hit.start < page.end && hit.end > page.start) touchedPages.add(fixture.pages[page.number - 1].number);
        changed += Number(span.changed); probes++;
      }
    }
  }
  assert.equal(touchedPages.size, 5); assert.ok(changed > 0); assert.ok(probes > 20);
});

test('ME04-608 wrapped prose stays aligned across blank-line anchors', () => {
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const paragraph = "<p><i>Born</i> stattet Bericht ab über die Versammlung im Café l'Europe; ebenso <i>Sterbitzki</i>. Mit großer Mehrzahl beschlossen, nicht in dieses Café zu gehn, wo Decker und Venedey eine Versammlung halten.</p>";
  const pdf = "Born stattet Bericht ab über die Versammlung im Cafe l'Europe; ebenso\n\nSterhitzki' Mit großer Mehrzahl beschlossen, nicht in dieses Cafe zu gehn,\nwo Decker und Venedey eine Versammlung halten.\nEngler, Buchfink und Vogler (Weitlingianer) aufgenommen einstimmig.\n";
  for (const newline of ['\r\n', '\n']) {
    const html = paragraph + newline + '<p>Engler, Buchfink und Vogler (Weitlingianer) aufgenommen einstimmig.</p>';
    const index = locator.editorSourceIndex(new FixtureDocument({ model: { getValue: () => html, getVersionId: () => 1 } }));
    const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: pdf });
    index.remember(0, index.raw.length, target, { start: 0, end: pdf.length });
    const items = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    assert.deepEqual(Array.from(items, item => [item.comparison.html, item.comparison.pdf]),
      [['é', 'e'], ['b', 'h'], ['.', "'"], ['é', 'e']]);
    assert.equal(api.applyTextEdits(html, items.flatMap(item => item.options[0].edits)),
      html.replaceAll('Café', 'Cafe').replace('Sterbitzki</i>.', "Sterhitzki</i>'"));
  }
});

test('bounded local anchor checks reject impossible lengths and count Unicode code points', () => {
  const api = engine();
  const left = 'a'.repeat(80), right = 'b'.repeat(577854);
  assert.equal(api.textDiff(left, right, false, 12).distance, 13);
  const rejected = api.textDiff(right, left, true, 12);
  assert.equal(rejected.distance, 13);
  assert.deepEqual(Array.from(rejected.parts, part => [part.html, part.pdf, part.changed]), [[right, left, true]]);
  assert.equal(api.textDiff('a', 'a𠀀', false, 1).distance, 1);
  assert.equal(api.textDiff('a', 'ab', false, 1).distance, 1);
  const unbounded = api.textDiff('a', 'abc', true);
  assert.equal(unbounded.parts.map(part => part.pdf).join(''), 'abc');
});

// Decisions 7–10: punctuation has its own token and distinct numbers are changes.
test('word alignment isolates numbers and punctuation before character refinement', () => {
  const diff = pdfApi.diffIndex.words('Marx, 123 und Brot', 'Marz. 124 und Bier');
  assert.equal(diff.distance, 8);
  assert.deepEqual(Array.from(diff.parts, p => [p.html, p.pdf, p.changed]), [
    ['Marx, 123 ', 'Marz. 124 ', true], ['und ', 'und ', false], ['Brot', 'Bier', true]
  ]);
  assert.deepEqual(Array.from(diff.refine().parts.filter(p => p.changed), p => [p.html, p.pdf]), [
    ['x,', 'z.'], ['3', '4'], ['rot', 'ier']
  ]);
  const signs = pdfApi.diffIndex.words('Marx, 123', 'Marx. 124');
  assert.equal(signs.parts[0].html, 'Marx');
  assert.equal(signs.parts[0].changed, false);
  const reference = pdfApi.diffIndex.words('Mantua1271', 'Mantua1281');
  assert.deepEqual(Array.from(reference.parts, part => [part.html, part.pdf]),
    [['Mantua', 'Mantua'], ['1271', '1281']]);
});

test('local wavefront preserves bounded distances and traceback at short sequence edges', () => {
  const { localTextDiff } = engine();
  const values = ['', 'a', 'b', '𠀀', 'aa', 'ab', 'ba', 'a𠀀', '𠀀b', 'abbaab', 'baaba', '𠀀aaaaaab'];
  for (const left of values) for (const right of values) for (const substitutions of [false, true]) {
    const a = [...left], b = [...right];
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 0; i < a.length; i++) {
      const next = [i + 1];
      for (let j = 0; j < b.length; j++) next.push(Math.min(next[j] + 1, row[j + 1] + 1,
        row[j] + (a[i] === b[j] ? 0 : substitutions ? 1 : 2)));
      row = next;
    }
    for (const limit of [0, 1, 2, 5, 6, Infinity]) for (const details of [false, true]) {
      const diff = localTextDiff(a, b, details, limit, substitutions);
      // A token replacement needs both a deletion and an insertion when substitutions are off.
      assert.equal(diff.distance, Math.min(row[b.length], limit + 1));
      if (!details) continue;
      assert.equal(diff.parts.map(part => part.html).join(''), left);
      assert.equal(diff.parts.map(part => part.pdf).join(''), right);
      assert.ok(diff.parts.every(part => part.changed || part.html === part.pdf));
    }
  }
});

test('local diff preserves complete Unicode readings and maps source positions in both directions', () => {
  const api = engine();
  for (const [left, right] of [
    ['First line\nwork together\n中文𠀀 last', 'First line\nworks together\n中文𠀀 last'],
    ['a𠀀b', 'a𠀁b'], ['before\nend', 'before\nextra\nend'], ['', 'added'], ['deleted', ''],
    ['Die Straße', 'Die Strasse'], ['line\r\nnext', 'line\r\nnew next']
  ]) {
    const diff = api.textDiff(left, right, true);
    assert.equal(diff.parts.map(part => part.html).join(''), left);
    assert.equal(diff.parts.map(part => part.pdf).join(''), right);
    assert.equal(diff.distance, api.textDiff(left, right).distance);
    for (const part of diff.parts) if (!part.changed) assert.equal(part.html, part.pdf);
  }
  const normalized = api.normalized;
  const index = raw => (new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw, normalized: normalized(raw) }));
  const left = index('Before working together after.'), right = index('Before working nicely together after.');
  left.remember(0, left.raw.length, right, { start: 0, end: right.raw.length });
  const word = left.raw.indexOf('together'), mapped = left.range(right, word, word + 8);
  assert.equal(right.raw.slice(mapped.start, mapped.end), 'nicely together');
  const reverse = left.range(right, mapped.start, mapped.end, true);
  assert.equal(left.raw.slice(reverse.start, reverse.end), 'together');
});

test('native decorations split changes around tags, map entities, and mark missing HTML text', () => {
  const api = engine(), provider = reviewProvider(api);
  assert.equal(api.textDiff('a', 'b', true).parts[0].changed, true);
  assert.deepEqual([...sourceDecorations(null, [])], []);
  const markup = '<p>a<b>X</b>&amp;𠀀Z</p>', raw = 'aX&𠀀Z';
  const starts = [3, 7, 12, 17, 18, 19], ends = [4, 8, 17, 18, 19, 20];
  const index = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw, source: markup, starts, ends }), target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: 'aY!𠀀Z+' });
  const connection = index.remember(0, raw.length, target, 0, target.raw.length);
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  const hover = item => provider.sourceHover(item, model);
  const decorations = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [target], connections: [connection] }), documentModel, hover);
  const ordered = decorations.toSorted((a, b) => a.range.startColumn - b.range.startColumn);
  const ranges = ordered.map(({ range }) => markup.slice(range.startColumn - 1, range.endColumn - 1));
  assert.deepEqual([...ranges], ['X', '&amp;', '']);
  assert.ok(decorations.every(item => !('linesDecorationsClassName' in item.options) && !('linesDecorationsTooltip' in item.options)),
    'source decorations omit unused gutter marks at creation');
  assert.equal(ordered.at(-1).options.before?.inlineClassName, 'mew-ocr-diff-insert');
  assert.equal(ordered.at(-1).range.startColumn, 21, 'trailing insertion is anchored before the closing tag');
  assert.match(ordered.at(-1).options.hoverMessage.value, /PDF:.*\+/);
  const saved = connection.parts;
  sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: [connection] }), documentModel);
  assert.equal(connection.parts, saved);
  assert.equal(api.textDiff('a', 'b', true).parts[0].changed, true);
  assert.deepEqual([...sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [target], connections: [connection] }), documentModel, hover)], [...decorations]);
});

test('ME04-004 quote markers exclude matching paragraphs, PDF wrapping and the footnote', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me04.json', import.meta.url), 'utf8'));
  const api = engine();
  const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: fixture.layerRaw, parts: [] }), pdf = {};
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getVisiblePages: () => [{ number: 20, index: target }] });
  Object.assign(target, { normalized: api.normalized(target.raw) });
  const documentModel = new FixtureDocument({ model: { getValue: () => fixture.html, getVersionId: () => 1,
    getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  const index = locator.editorSourceIndex(documentModel);
  index.connect(target);
  const connections = index.targetConnections(target);
  const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: connections }), documentModel);
  const quote = fixture.html.indexOf('entwickeln.') + 'entwickeln.'.length;
  const mark = marks.find(({ range }) => range.startColumn - 1 <= quote && range.endColumn - 1 > quote);
  assert.equal(mark, undefined, 'normalized quote shapes are not reported as text differences');
  const start = index.raw.indexOf('entwickeln.') + 'entwickeln.'.length;
  const [location] = locator.findLocations(pdf, [{ index, marked: true, start, end: start + 1,
    text: '“', before: index.raw.slice(start - 160, start), after: index.raw.slice(start + 1, start + 161) }]);
  assert.equal(location.targets.length, 1);
  assert.equal(location.targets[0].difference.html, '“');
  assert.equal(location.targets[0].difference.pdf, '"');
  const { focusHit } = locator.locateLayer(target, [], location.targets);
  assert.equal(target.raw.slice(focusHit.start, focusHit.end), '"');
  for (const { range } of marks) {
    const text = fixture.html.slice(range.startColumn - 1, range.endColumn - 1);
    assert.doesNotMatch(text, /Kinder|Herzen|Gemeinschaft|entwickeln|Haschen|>1</,
      'matching words and the footnote must not receive difference markers');
  }
});

test('ME04-117 case-only differences survive selection mapping in both directions', () => {
  const html = '<p>Ein sozialer Vorteil, gleich 400, stellt für das Individuum, wenn die Gesellschaft nur aus einer Million Menschen besteht, <sup>4</sup>/<sub>10000</sub> dar.</p>';
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, html);
  const start = index.raw.indexOf('Gesellschaft nur') + 'Gesellsc'.length;
  const target = new api.PdfConnections(locator, index.raw.slice(0, start) + 'H' + index.raw.slice(start + 1));
  index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
  for (const reverse of [false, true]) {
    const hit = index.range(target, start, start + 1, reverse);
    assert.equal(hit.start, start);
    assert.equal(hit.end, start + 1);
    assert.equal(hit.approximate, true, 'case folding for locating must not erase a text difference');
  }
  const { difference } = locator.locateSource(index, [{ index: target, start, end: start + 1 }]);
  assert.equal(difference.html, 'h');
  assert.equal(difference.pdf, 'H');
});

test('ME07-073 and ME07-074 alignment excludes neighboring pages and preserves the final punctuation', async () => {
  const fixtures = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me07-073-074.json', import.meta.url), 'utf8'));
  for (const fixture of fixtures) for (const lf of [false, true]) {
    const api = engine();
    const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
      isCurrent: () => true, waitForIdle: async () => {} });
    const pdf = { numPages: fixture.pages.length, getPage: async n => ({
      getTextContent: async () => ({ items: [{ str: fixture.pages[n - 1],
        transform: [1, 0, 0, 1, 0, 100], width: 100, height: 10 }] })
    }) };
    const html = lf ? fixture.html.replace(/\r\n/g, '\n') : fixture.html;
    const index = new api.PdfConnections(locator, html), pages = fixture.pages.map(raw => new api.PdfConnections(locator, raw));
    index.connect(pages, pdf);
    const before = reviewCandidates(index, { fonts: false, text: true, targets: pages }).map(item => item.comparison);
    const full = await locator.indexDocument(pdf);
    index.connect(pages, pdf);
    const after = reviewCandidates(index, { fonts: false, text: true, targets: [...pages, full] }).map(item => item.comparison);
    assert.deepEqual(after, before, 'background alignment must not add neighboring text or delete final punctuation');
    const page = full.pages[fixture.number - 72];
    for (const connection of index.targetConnections(full) || []) {
      assert.equal(full.raw.slice(connection.targetStart, Math.max(connection.targetStart, page.start)).trim(), '',
        'previous page content stays outside the mapping');
      assert.equal(full.raw.slice(Math.min(connection.targetEnd, page.end), connection.targetEnd).trim(), '',
        'next page content stays outside the mapping');
    }
    const word = fixture.number === 73 ? 'Taten!' : 'Clichy!';
    const start = index.raw.indexOf(word);
    const hit = index.range(full, start, start + word.length, false, undefined, true);
    assert.ok(hit);
    assert.equal(full.raw.slice(hit.start, hit.end), word, 'final footnote punctuation survives alignment');
    const reverse = index.range(full, hit.start, hit.end, true);
    assert.equal(index.raw.slice(reverse.start, reverse.end), word, 'reverse selection uses the same boundary');
  }
});

test('ME07-066 missing page-end text maps before whole-document indexing', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me07-066.json', import.meta.url), 'utf8'));
  for (const html of [fixture.html, fixture.html.replace(/\r\n/g, '\n')]) {
    const api = engine();
    const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const index = new api.PdfConnections(locator, html), target = new api.PdfConnections(locator, { raw: fixture.layerRaw, parts: [] });
    const pdf = {};
    index.connect([target], pdf);
    assert.equal(locator.getDocumentIndex(pdf), undefined, 'only the visible page is available');
    const item = reviewCandidates(index, { fonts: false, text: true, targets: [target] }).find(item => item.comparison.pdf.includes('Delegierten'));
    assert.ok(item, 'the missing word is highlighted without waiting for the full PDF');
    assert.equal(item.sourceStart, item.sourceEnd, 'HTML has an insertion point, not selectable text');
    assert.equal(item.comparison.html, '');
    const hit = index.range(target, item.sourceStart, item.sourceEnd, false, undefined, true);
    assert.ok(hit, 'the same page mapping supplies the popup anchor');
    assert.equal(target.raw.slice(hit.start, hit.end).trim(), 'Delegierten');
    const edit = item.options[0].edits[0];
    assert.equal(edit.start, edit.end);
    assert.match(api.applyTextEdits(html, [edit]), /Montagne und Delegierten\s+der geheimen/);
  }
});

test('ME04-117 adjacent-page quotations cannot override a complete page mapping', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me04-117.json', import.meta.url), 'utf8'));
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) }, getTargets: () => pages });
  const index = new api.PdfConnections(locator, fixture.html);
  const pages = fixture.pages.map(page => new api.PdfConnections(locator, page.raw));
  index.connect(pages, {});
  // Font metadata can rebuild just the adjacent layer after the first preparation.
  pages[1] = new api.PdfConnections(locator, fixture.pages[1].raw);
  index.connect([pages[1]], {});
  const connections = pages.flatMap(page => index.targetConnections(page));
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: connections }), documentModel);
  const at = fixture.html.indexOf('Gesellschaft nur') + 8;
  assert.ok(!marks.some(({ range }) => range.startColumn - 1 <= at && range.endColumn - 1 > at),
    'the uppercase H in the next page quotation is not a difference in this page');
  assert.ok(reviewCandidates(index, { fonts: false, text: true, targets: pages }).some(item => /ooo/.test(item.comparison?.pdf)), 'actual OCR differences remain reviewable');
});

test('ME17-463/464 discard prepared font mappings to a shorter adjacent-page quotation', () => {
  const quote = 'Ein Delegierter oder mehrere Delegierte werden in den Generalrat entsandt';
  for (const italic of [false, true]) {
    const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const index = new api.PdfConnections(locator, `<p>Der Generalrat erklärte seinen Beschluß zu den Statuten.</p><p>${italic ? '<i>' + quote + '</i>' : quote}</p><p>Die Sektion antwortet auf diesen Beschluß.</p>`);
    const page = (raw, italic) => new api.PdfConnections(locator, {
      raw, parts: [{ start: 0, end: raw.length, font: { italic, bold: false } }]
    });
    const adjacent = page(quote, !italic), own = page(index.raw, italic), pdf = {};
    own.parts = index.formats.map((font, start) => ({ start, end: start + 1,
      font: { italic: font.italic, bold: font.bold } }));
    index.connect([adjacent], pdf);
    assert.ok(reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: index.targetConnections(adjacent) }).length,
      'the repeated quotation initially maps to the adjacent page with different formatting');
    index.remember(0, index.raw.length, own, { start: 0, end: own.raw.length });
    index.connect([adjacent, own], pdf);
    assert.deepEqual(index.targetConnections(adjacent), index.pairs.filter(pair => pair.target === adjacent),
      'the selection and review queues use identical page mappings');
    assert.equal(reviewCandidates(index, { items: [], fonts: ['italic', 'bold'], connections: index.pairs }).length, 0);
  }
});

test('ME04-037 keeps the matching heading out of deletion/reinsertion markers', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me04-037.json', import.meta.url), 'utf8'));
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const html of [fixture.html, fixture.html.replace(/\r\n/g, '\n')]) {
    const index = new api.PdfConnections(locator, html), target = new api.PdfConnections(locator, { raw: fixture.layerRaw, parts: [] });
    index.connect(target);
    const connections = index.targetConnections(target);
    assert.ok(connections.length);
    const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
    const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: connections }), documentModel);
    const start = html.indexOf('[Erklärung', html.indexOf('<h1>'));
    const end = start + '[Erklärung gegen Karl Grün'.length;
    assert.ok(marks.length, 'actual OCR differences still receive markers');
    for (const { range } of marks) {
      assert.ok(range.endColumn - 1 <= start || range.startColumn - 1 >= end,
        'the matching heading must not be marked as deleted');
      assert.doesNotMatch(html.slice(range.startColumn - 1, range.endColumn - 1), /<\/?h1>/,
        'the closing heading tag must not be highlighted');
    }
    const connection = connections[0];
    assert.equal(connection.parts.map(part => part.html).join(''), index.raw.slice(connection.start, connection.end));
    assert.equal(connection.parts.map(part => part.pdf).join(''), target.raw.slice(connection.targetStart, connection.targetEnd));
    const at = index.raw.indexOf('Erklärung');
    const hit = index.range(target, at, at + 'Erklärung'.length, false, connection, true);
    assert.equal(target.raw.slice(hit.start, hit.end), 'Erklärung', 'click mapping shares the refined alignment');
  }
});

test('ME32-169 word-ending noise maps past an overlapping connection ending at its insertion', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, '<p>durch ihre Organisation einen Hinterhalt gewähren.</p><p>Dein</p>');
  const target = new api.PdfConnections(locator, { raw: 'durch ihre Organisation einen Hinterhalt gewähren.,  , <\nDein', parts: [] });
  const at = index.raw.indexOf('gewähren.') + 'gewähren.'.length, end = target.raw.indexOf(',  , <');
  index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
  index.remember(0, at, target, { start: 0, end });
  const item = reviewCandidates(index, { fonts: false, text: true, targets: [target] }).find(item => item.sourceStart === at);
  assert.ok(item && item.sourceEnd === at, 'the extra OCR noise has an HTML insertion marker');
  const hit = index.range(target, at, at, false, undefined, true);
  assert.ok(hit, 'the insertion uses the overlapping connection that contains its diff');
  assert.equal(target.raw.slice(hit.start, hit.end), ',  , <');
  assert.equal(index.range(target, at, at, false, index.targetConnections(target)[0], true), null,
    'an explicitly supplied connection still limits lookup to its own diff');
});

test('ME07-261 missing prefixes use a caret before the term and retain their click mapping', () => {
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  for (const gap of [' ', '\n', '\r\n ', '\t']) {
    const html = `<p>Folgerung${gap}schließt</p>`, pdf = 'Folgerung\nanschließt';
    const index = new api.PdfConnections(locator, html), target = new api.PdfConnections(locator, { raw: pdf });
    index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
    const connections = index.targetConnections(target);
    const [mark, ...extra] = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: connections }), documentModel);
    assert.equal(extra.length, 0);
    assert.ok(mark, 'whitespace-only HTML changes must still mark missing PDF letters');
    const [item] = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    assert.equal(mark.range.startColumn, html.indexOf('schließt') + 1);
    assert.equal(html.slice(mark.range.startColumn - 1, mark.range.endColumn - 1), '');
    assert.equal(mark.options.before?.inlineClassName, 'mew-ocr-diff-insert');
    assert.equal(mark.options.inlineClassName, undefined);
    const at = index.raw.indexOf('schließt');
    const hit = index.range(target, at, at, false, undefined, true);
    assert.ok(hit, 'clicking the insertion caret maps back to the missing letters');
    assert.equal(target.raw.slice(hit.start, hit.end).trim(), 'an');
    const anchor = api.lowerBound(index.ends, mark.range.startColumn);
    const end = api.lowerBound(index.starts, mark.range.endColumn - 1);
    const clicked = index.range(target, anchor, end, false, undefined, true);
    assert.equal(target.raw.slice(clicked.start, clicked.end).trim(), 'an', 'the insertion start maps to the same missing letters');
    assert.equal(target.raw.slice(item.pdfRange.start, item.pdfRange.end).trim(), 'an');
    const patched = api.applyTextEdits(html, item.options[0].edits);
    assert.match(patched, /^<p>Folgerung\s+anschließt<\/p>$/, 'the correction respects the word boundary');
  }
});

test('space markers cover only changed spaces while prefixes use carets without changing replacement ranges', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({
    set innerHTML(text) { this.content = { textContent: text === '&nbsp;' ? '\u00a0' : text }; }
  }) } });
  for (const [html, pdf, space] of [
    ['So wenig', 'So’wenig', 2], ['So wenig', 'SoX wenig', null],
    ['So wenig', 'So Xwenig', null], ['So&nbsp;wenig', 'So’wenig', 2],
    ['Sowenig', 'SoXwenig', null]
  ]) {
    const markup = '<p>' + html + '</p>', index = new api.PdfConnections(locator, markup), target = new api.PdfConnections(locator, { raw: pdf });
    index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
    const [mark] = sourceDecorations(index, reviewCandidates(index, { targets: [target] }), new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }));
    const insertion = pdf === 'SoX wenig' ? markup.indexOf(' wenig') : markup.indexOf('wenig');
    assert.equal(mark.range.startColumn - 1, space === null ? insertion : index.starts[space]);
    assert.equal(mark.range.endColumn - 1, space === null ? insertion : index.ends[space]);
    assert.equal(mark.options.before?.inlineClassName, space === null ? 'mew-ocr-diff-insert' : undefined);
    const from = { start: api.lowerBound(index.ends, mark.range.startColumn),
      end: api.lowerBound(index.starts, mark.range.endColumn - 1) };
    const hit = index.range(target, from.start, from.end, false, undefined, true);
    assert.ok(hit?.approximate, 'the highlighted space still reaches the actual difference');
    const [item] = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    assert.equal(api.applyTextEdits(markup, item.options[0].edits), '<p>' + pdf + '</p>');
  }
});

test('ME07-316 missing heading text marks the insertion before the closing tag and remains clickable', async () => {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/pdf-selection-me07-316.json', import.meta.url), 'utf8'));
  const api = engine();
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const index = new api.PdfConnections(locator, fixture.html), target = new api.PdfConnections(locator, { raw: fixture.layerRaw, parts: [] });
  index.connect([target], {});
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  const marks = sourceDecorations(index, reviewCandidates(index, { fonts: true, text: true, targets: [], connections: index.targetConnections(target) }), documentModel);
  const marker = marks.find(mark => mark.options.before?.inlineClassName === 'mew-ocr-diff-insert');
  const offset = marker.range.startColumn - 1;
  assert.equal(offset, fixture.html.indexOf('</h1>'));
  const at = api.lowerBound(index.ends, offset + 1);
  const hit = index.range(target, at, at, false, undefined, true);
  assert.equal(target.raw.slice(hit.start, hit.end).trimEnd(), '12763');
  const item = reviewCandidates(index, { fonts: false, text: true, targets: [target] }).find(item => item.comparison.pdf === '12763');
  assert.equal(item.options[0].edits[0].start, offset);
  assert.equal(api.applyTextEdits(fixture.html, item.options[0].edits), fixture.html.replace('</h1>', '12763</h1>'));
});

test('source decorations ignore whitespace and hyphens while preserving subsequent character offsets', () => {
  const api = engine();
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  const decorate = (raw, pdf) => {
    const index = new api.PdfConnections(new api.PdfLocator(), { raw, source: raw, model,
      starts: Array.from({ length: raw.length }, (_, i) => i),
      ends: Array.from({ length: raw.length }, (_, i) => i + 1) });
    const target = new api.PdfConnections(index, { raw: pdf });
    const connection = index.remember(0, raw.length, target, 0, pdf.length);
    return sourceDecorations(index, reviewCandidates(index, { connections: [connection] }), documentModel);
  };
  for (const [html, pdf] of [
    ['word word', 'wordword'], ['wordword', 'word word'],
    ['word  word', 'word word'], ['word\tword', 'word word'],
    ['word\nword', 'word word'], ['word\u00a0word', 'word word'],
    [' word ', 'word'], ['word-word', 'wordword'], ['wordword', 'word-word'],
    ['word\u2010word', 'word-word'], ['word\u2011word', 'wordword'],
    ['word\u00adword', 'wordword'], ['word-\nword', 'wordword']
  ]) assert.equal(decorate(html, pdf).length, 0, JSON.stringify([html, pdf]));
  const html = 'word  word X end', pdf = 'word word Y end';
  const decorations = decorate(html, pdf);
  assert.deepEqual([...decorations.map(({ range }) => html.slice(range.startColumn - 1, range.endColumn - 1))], ['X']);
  const withHyphen = decorate('word- word X end', 'word word Y end');
  assert.deepEqual([...withHyphen.map(({ range }) => range.startColumn)], [12]);
  for (const [html, pdf, column] of [
    ['wordword', 'word word+', 9], ['wordword', 'word+word', 5],
    ['schöpliche', 'schöpfliche', 6], ['work', 'works', 5],
    ['word', 'sword', 1], ['', 'added', 1], ['a𠀀b', 'a𠀀𠀁b', 4]
  ]) {
    const [mark] = decorate(html, pdf);
    assert.equal(decorate(html, pdf).length, 1, JSON.stringify([html, pdf]));
    assert.equal(mark.range.startColumn, column);
    assert.equal(mark.range.endColumn, column);
    assert.equal(mark.options.before?.inlineClassName, 'mew-ocr-diff-insert');
    assert.equal(mark.options.inlineClassName, undefined);
  }
});

// Decision 48. Combining marks belong to the preceding glyph, including on the reverse path.
test('NFC maps an accent change to its complete raw glyph on each side', () => {
  const api = engine(), locator = new api.PdfLocator();
  const source = new api.PdfConnections(locator, 'cafe'), target = new api.PdfConnections(locator, { raw: 'cafe\u0301', sourcePages: [1] });
  const [item] = source.getDifferences([target]).items;
  assert.deepEqual([item.sourceStart, item.sourceEnd, item.comparison.html, item.comparison.pdf], [3, 4, 'e', 'e\u0301']);
  const back = source.range(target, 3, 5, true);
  assert.deepEqual([back.start, back.end], [3, 4]);
});

test('selection boundaries include meaningful missing text regardless of character type', () => {
  const api = engine();
  for (const [html, pdf, start, end, expected, at, missing] of [
    ['work', 'works', 0, 4, 'works', 4, 's'],
    ['word', 'sword', 0, 4, 'sword', 0, 's'],
    ['кот', 'коты', 0, 3, 'коты', 3, 'ы'],
    ['hello world', 'hello, world', 0, 5, 'hello,', 5, ','],
    ['hello world', 'hello new world', 6, 11, 'new world', 6, 'new '],
    ['中文', '中文字', 0, 2, '中文字', 2, '字'],
    ['work', 'work★', 0, 4, 'work★', 4, '★'],
    ['hello world', 'hello, world', 0, 11, 'hello, world', 5, ','],
    ['中文', '中间文', 0, 2, '中间文', 1, '间']
  ]) {
    const locator = new api.PdfLocator(), index = new api.PdfConnections(locator, { raw: html });
    const target = new api.PdfConnections(locator, { raw: pdf, parts: [] });
    index.remember(0, html.length, target, { start: 0, end: pdf.length });
    const hit = index.range(target, start, end);
    assert.equal(pdf.slice(hit.start, hit.end), expected, JSON.stringify([html, pdf]));
    target.remember(0, pdf.length, index, { start: 0, end: html.length });
    const reverse = target.range(index, start, end, true);
    assert.equal(pdf.slice(reverse.start, reverse.end), expected, 'reverse selections use the same boundary rule');
    const clicked = index.range(target, at, at, false, undefined, true);
    assert.equal(pdf.slice(clicked.start, clicked.end), missing, 'direct marker clicks retain every character type');
  }
});

test('source markers locate local diff changes at word boundaries, inside words and beside repeated characters', () => {
  const api = engine();
  for (const [html, pdf, at, missing] of [
    ['work', 'works', 4, 's'], ['word', 'sword', 0, 's'],
    ['Louis-Philippees den', 'Louis-Philippes\nden', 14, 's\n'],
    ['schöpliche', 'schöpfliche', 5, 'f'], ['a𠀀b', 'a𠀀𠀁b', 3, '𠀁']
  ]) {
    const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: pdf, parts: [] }), pdfDocument = {};
    const locator = new api.PdfLocator({}, { getVisiblePages: () => [{ number: 1, index: target }] });
    const index = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: html, starts: [...Array(html.length).keys()],
      ends: Array.from({ length: html.length }, (_, i) => i + 1),
      normalized: api.normalized(html), });
    target.normalized = api.normalized(pdf);
    index.remember(0, html.length, target, { start: 0, end: pdf.length });
    const end = html.includes('Philippees') ? at + 3 : at;
    const hit = index.range(target, at, end, false, undefined, true);
    assert.equal(pdf.slice(hit.start, hit.end), missing);
    const [location] = locator.findLocations(pdfDocument, [{ index, marked: true, start: at, end, text: html.slice(at, end), before: html.slice(0, at), after: html.slice(end) }], true);
    assert.equal(location.targets[0].difference.html, html.slice(at, end));
    assert.equal(location.targets[0].difference.pdf, missing);
    const { focusHit } = locator.locateLayer(target, [], location.targets);
    assert.equal(pdf.slice(focusHit.start, focusHit.end), missing);
    assert.equal(index.range(target, 1, 1), null, 'ordinary carets do not select PDF characters');
  }
});

test('concurrent page extraction is shared across locators and failures can retry', async () => {
  const api = engine();
  let calls = 0;
  const page = { getTextContent: async () => { calls++; return { items: [] }; } };
  const pdf = { numPages: 1, getPage: async () => page };
  const environment = { isCurrent: () => true, waitForIdle: async () => {} };
  await Promise.all([new api.PdfLocator({}, environment).indexDocument(pdf),
    new api.PdfLocator({}, environment).indexDocument(pdf), api.readPageText(page)]);
  assert.equal(calls, 1);
  let attempts = 0;
  const broken = { getTextContent: async () => {
    if (++attempts === 1) throw new Error('temporary failure');
    return { items: [] };
  } };
  await assert.rejects(api.readPageText(broken), /temporary failure/);
  await api.readPageText(broken);
  assert.equal(attempts, 2);
});

test('equal text stays unchanged and batch preview preserves all untouched text', () => {
  const api = engine();
  assert.equal(api.textDiff('same 𠀀', 'same 𠀀', true).parts[0].changed, false);
  const source = 'a𠀀bcdef';
  assert.equal(api.applyTextEdits(source, [{ start: 7, end: 8, text: 'Z' },
    { start: 1, end: 3, text: '&amp;' }, { start: 4, end: 4, text: 'X' }]), 'a&amp;bXcdeZ');
  assert.throws(() => api.applyTextEdits(source, [{ start: 1, end: 4, text: '' },
    { start: 3, end: 5, text: '' }]), /重叠/);
});

test('PDF replacement batches identical patterns and retains different text or formatting targets', () => {
  for (const format of [false, true]) {
    const api = engine(), providers = new Map();
    let source = format ? '<p>Word</p><p>Word</p><p>Word</p><p>Other</p>'
      : '<p>WRONG</p><p>WRONG</p><p>WRONG</p><p>OTHER</p>', version = 1, applications = 0, undoStops = 0;
    const documentModel = new FixtureDocument({ model: { getValue: () => source, getVersionId: () => version,
      getPositionAt: at => ({ lineNumber: 1, column: at + 1 }), getOffsetAt: position => position.column - 1 } }), model = documentModel.model;
    const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    // These candidates already have confirmed mappings from scanning.
    const index = locator.editorSourceIndex(documentModel);
    const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: format ? index.raw : index.raw.replace('WRONG', 'RIGHT𠀀').replace('WRONG', 'RIGHT𠀀')
      .replace('WRONG', 'DIFFERENT').replace('OTHER', 'RIGHT𠀀'), parts: [] });
    const starts = [...index.raw.matchAll(format ? /Word|Other/g : /WRONG|OTHER/g)].map(match => match.index);
    const items = starts.map((start, at) => {
      const end = start + (format ? at === 3 ? 5 : 4 : 5);
      const font = { italic: at === 2, bold: at !== 2 };
      if (format) target.parts.push({ start, end, font });
      return { id: String(at), sourceStart: start, sourceEnd: end,
        ...(format ? { text: index.raw.slice(start, end), font, htmlFont: index.formats[start] }
          : { comparison: { html: index.raw.slice(start, end), pdf: at === 2 ? 'DIFFERENT' : 'RIGHT𠀀' } }),
        options: [{ id: format ? 'format' : 'pdf', edits: format ? index.fontEdits(start, end, font)
          : index.textEdits(start, end, at === 2 ? 'DIFFERENT' : 'RIGHT𠀀') }] };
    });
    index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
    const editor = { document: documentModel, getModel: () => model, getOption: () => false, pushUndoStop() { undoStops++; },
      executeEdits(origin, edits) {
        applications++;
        for (const edit of [...edits].reverse()) source = source.slice(0, edit.range.startColumn - 1) + edit.text + source.slice(edit.range.endColumn - 1);
        version++; documentModel.update(documentModel.content); return true;
      } };
    let highlighted;
    index.reviewCandidates({ items });
    reviewProvider(api, providers, { locator, showReviewPointer(targetEditor, matches) {
      assert.equal(targetEditor, editor); highlighted = matches;
    } });
    editor.getDomNode = () => null;
    providers.get('pdf-ocr').onSelect(items[1], { editor }, items);
    assert.deepEqual(Array.from(highlighted, item => item.id), ['0', '1'],
      'one popup highlights every matching pattern and excludes other corrections or styles');
    const result = providers.get('pdf-ocr').apply({ item: items[1], items, position: 1,
      context: { editor, model, index, documentModel } }, false);
    result.apply();
    assert.equal(source, format ? '<p><b>Word</b></p><p><b>Word</b></p><p>Word</p><p>Other</p>'
      : '<p>RIGHT𠀀</p><p>RIGHT𠀀</p><p>WRONG</p><p>OTHER</p>');
    assert.equal(applications, 1);
    assert.equal(undoStops, 2, 'the entire batch uses one undo group');
  }
});

test('local textDiff serves review candidates and popup comparisons', () => {
  const api = engine(), providers = new Map();
  reviewProvider(api, providers);
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = '<p>中文𠀀 wrong end</p>';
  const index = locator.editorSourceIndex(new FixtureDocument({ model: { getValue: () => source, getVersionId: () => 1 } }));
  const target = new pdfApi.PdfConnections(new pdfApi.PdfLocator(), { raw: index.raw.replace('wrong', 'right') });
  index.remember(0, index.raw.length, target, { start: 0, end: target.raw.length });
  const localItems = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
  assert.ok(localItems.length);
  const item = { options: [{ id: 'pdf', edits: [] }], comparison: { html: index.raw, pdf: target.raw } };
  const provider = providers.get('pdf-ocr');
  const localRows = provider.content({ context: {}, items: [item], choices: new Map() }, item).comparison;
  assert.ok(localRows.every(row => row.parts.some(part => part.changed)));
  const [pair] = index.targetConnections(target), path = pair.parts;
  const refreshedItems = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
  assert.equal(pair.parts, path);
  for (const items of [localItems, refreshedItems])
    assert.equal(api.applyTextEdits(source, items.flatMap(item => item.options[0].edits)), source.replace('wrong', 'right'));
  const refreshedRows = provider.content({ context: {}, items: [item], choices: new Map() }, item).comparison;
  for (const rows of [localRows, refreshedRows]) {
    assert.equal(rows[0].parts.map(part => part.text).join(''), index.raw);
    assert.equal(rows[1].parts.map(part => part.text).join(''), target.raw);
    assert.ok(rows.every(row => row.parts.some(part => part.changed)));
  }
});

test('text replacement refreshes font differences for the existing second formatting step', () => {
  const api = engine(), locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  for (const [source, pdf, italic, bold] of [
    ['<i>bc</i>', 'abc', true, false],
    ['<i>bc</i>', 'abc', false, false],
    ['<em>ab</em>', 'abc', true, false],
    ['<em>ab</em>', 'abc', false, false],
    ['<b>bc</b>', 'abc', false, true],
    ['<b>bc</b>', 'abc', false, false],
    ['<strong>ab</strong>', 'abc', false, true],
    ['<strong>ab</strong>', 'abc', false, false],
    ['<i><b>bc</b></i>', 'abc', false, true],
    ['<i>ac</i>', 'abc', false, false],
    ['bc', 'abc', true, true],
    ['<i>bc</i>', 'abc', null, null]
  ]) {
    const index = new api.PdfConnections(locator, source);
    const target = new api.PdfConnections(locator, { raw: pdf,
      parts: [{ start: 0, end: pdf.length, font: { italic, bold } }] });
    index.remember(0, index.raw.length, target, 0, pdf.length);
    const items = reviewCandidates(index, { fonts: false, text: true, targets: [target] });
    const result = api.applyTextEdits(source, items.flatMap(item => item.options[0].edits));
    const refreshed = new api.PdfConnections(locator, result);
    assert.equal(refreshed.raw, pdf, 'first replacement restores the text');
    refreshed.remember(0, pdf.length, target, 0, pdf.length);
    const formats = reviewCandidates(refreshed, { fonts: true, text: false, targets: [target] });
    const final = new api.PdfConnections(locator, api.applyTextEdits(result, formats.flatMap(item => item.options[0].edits)));
    assert.equal(final.raw, pdf, 'format replacement retains the restored text');
    for (const key of ['italic', 'bold']) if (typeof ({ italic, bold })[key] === 'boolean')
      assert.ok(final.formats.every(style => style[key] === ({ italic, bold })[key]), `${source}: ${key}`);
  }
});
