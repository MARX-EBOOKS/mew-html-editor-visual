import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { selectionFixture } from './support/pdf-selection-group-fixture.mjs';

for (const markup of [false, true]) for (const [name, query, replacement, texts] of [
  ['word start', 'WRoot', 'VRoot', ['WRooting', 'WRooter', 'preWRooting']],
  ['word end', 'RootW', 'RootV', ['aaRootW', 'bbRootW', 'RootWtail']],
  ['two patterns', 'W aa Z', 'V aa Y', ['preW aa Z', 'W aa Ztail', 'otherW aa Zend']],
  ['non-BMP context', '𠀀W', '𠀀V', ['aa𠀀W', '𠀀Wtail', 'other𠀀W']]
]) {
  test(`${name}: selected context batches across other word parts${markup ? ' and inline tags' : ''}`, async () => {
    const cases = texts.map(text => ({ text, pdf: text.replace(query, replacement) }));
    cases.push({ text: `correct${query}`, pdf: `correct${query}` },
      { text: `different${query}`, pdf: `different${query.replace('W', 'Q')}` });
    if (name === 'two patterns') cases.push({ text: `extra${query}`, pdf: `extra${replacement.replace('aa', 'ab')}` });
    const fixture = selectionFixture(cases, { markup: markup ? text => text.replaceAll('W', '<i>W</i>') : undefined });
    const { provider, locator, index, base } = fixture;
    assert.ok(base.items.length, 'the comparison is prepared before selection');
    index.candidates = index.fontSpans = () => { throw new Error('selection rebuilt the document diff'); };
    const { item, data, state } = fixture.select(query, replacement);
    assert.ok(item);
    assert.equal(provider.matchingItems, undefined, 'the forwarding API is removed');
    assert.equal(data.items, base.items, 'selection keeps the original queue and its order');
    assert.equal(data.shared, base.shared, 'selection reuses the prepared differences');
    assert.equal('plans' in base, false, 'selection does not prepare suggestions');
    const group = item.group;
    assert.ok(group.items.every(match => match.comparison === item.comparison && match.pdfSource.start === match.sourceStart));
    assert.deepEqual(Array.from(group.items, value => value.sourceStart), texts.map((text, at) => fixture.starts[at] + text.indexOf(query)));
    provider.onSelect(item, fixture.context, data.items);
    assert.equal(fixture.highlighted, group.items, 'highlighting uses the exact replacement group');
    const content = provider.content(state, item);
    const preview = fixture.documentModel.applyEdits(content.edits).source;
    provider.onSelect(item, fixture.context, data.items, true);
    assert.equal(fixture.highlighted, group.items, 'preview keeps the same highlighted group');
    await provider.apply(state, false).apply();
    assert.equal(fixture.source, preview, 'the preview and committed replacement are identical');
    const expected = cases.map(({ text }, at) => {
      let value = markup ? text.replaceAll('W', '<i>W</i>') : text;
      if (at < texts.length) value = value.replace(markup ? query.replaceAll('W', '<i>W</i>') : query,
        markup ? replacement.replaceAll('V', '<i>V</i>') : replacement);
      return `<p>${value}</p>`;
    }).join('');
    assert.equal(fixture.source, expected, 'only identical selected text and internal patterns are replaced');
    assert.equal(fixture.undoStops, 2, 'the whole group is one undo operation');
  });
}

for (const markup of [false, true]) test(`single-character selections require the same whole word${markup ? ' with inline tags' : ''}`, async () => {
  const cases = ['teWrm', 'teWrm', 'otWrm', 'teWrd'].map(text => ({ text, pdf: text.replace('W', 'V') }));
  const fixture = selectionFixture(cases, { markup: markup ? text => text.replace('W', '<i>W</i>') : undefined });
  const { item, state } = fixture.select('W', 'V');
  assert.ok(item);
  assert.equal(item.group.items[1], state.items[1], 'a whole match reuses the queued candidate and its lazy option');
  assert.deepEqual(Array.from(item.group.items, value => value.sourceStart),
    [fixture.starts[0] + 2, fixture.starts[1] + 2]);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, cases.map(({ text }, at) => {
    let value = markup ? text.replace('W', '<i>W</i>') : text;
    if (at < 2) value = value.replace('W', 'V');
    return `<p>${value}</p>`;
  }).join(''));
});

test('a tagged single diff ignores one outer punctuation mark and preserves it on apply', async () => {
  const cases = ['teWrm', '“teWrm', 'teWrm,', 'teWrm!!', 'te-Wrm', 'otWrm']
    .map(text => ({ text, pdf: text.replace('W', 'V') }));
  const markup = text => text.replace('W', '<i>W</i>');
  const fixture = selectionFixture(cases, { markup });
  const { item, state } = fixture.select('W', 'V');
  assert.equal(item.group.items.length, 3);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, cases.map(({ text }, i) =>
    `<p>${markup(text).replace('W', i < 3 ? 'V' : 'W')}</p>`).join(''));
});

test('an emphasis boundary inside the word does not split the text group', async () => {
  let i = 0;
  const fixture = selectionFixture(Array.from({ length: 3 }, () => ({ text: 'one word', pdf: 'one ward' })), {
    markup: () => ['one word', 'one wo<i>r</i>d', 'one <strong>wo</strong>rd'][i++]
  });
  const { item, state } = fixture.select('o', 'a', 1, 4);
  assert.equal(item.group.items.length, 3);
  await fixture.provider.apply(state).apply();
  assert.equal(fixture.source, '<p>one ward</p><p>one wa<i>r</i>d</p><p>one <strong>wa</strong>rd</p>');
  assert.equal(fixture.undoStops, 2);
});

test('cross-tag replacement distributes characters, not escaped bytes, in preview and on apply', async () => {
  const fixture = selectionFixture([{ text: 'abcde', pdf: 'aXYZe' }], { markup: () => 'ab<i id="keep">c</i>de' });
  const { item, state } = fixture.select('bcd', 'XYZ');
  const { provider, documentModel, index } = fixture;
  const content = provider.content(state, item);
  assert.equal(content.edits, item.options[0].edits);
  assert.equal(content.previewEdits, content.edits);
  assert.equal(documentModel.applyEdits(content.edits).source, '<p>aX<i id="keep">Y</i>Ze</p>');
  assert.equal(documentModel.applyEdits(index.textEdits(1, 4, '&𠀀<>')).source,
    '<p>a&amp;<i id="keep">𠀀</i>&lt;&gt;e</p>');
  await provider.apply(state).apply();
  assert.equal(fixture.source, '<p>aX<i id="keep">Y</i>Ze</p>');
  assert.equal(fixture.undoStops, 2);
});

test('a new format boundary inside a replacement keeps the corresponding escaped character', () => {
  const { index, documentModel } = selectionFixture([{ text: 'abcde', pdf: 'aXYZe' }]);
  const edits = index.mergeFontEdits(index.textEdits(1, 4, 'X&Z'), index.fontEdits(2, 3, { italic: true }), documentModel);
  assert.equal(documentModel.applyEdits(edits).source, '<p>aX<i>&amp;</i>Ze</p>');
});

test('adding italic groups plain and already-bold words without changing bold', async () => {
  const fixture = selectionFixture([{ text: 'word word', pdf: 'word word' }], { markup: () => 'word <b>word</b>' });
  fixture.target.parts = [{ start: 0, end: 4, font: { italic: true, bold: false } },
    { start: 5, end: 9, font: { italic: true, bold: true } }];
  const { items } = fixture.locator.completeReview();
  assert.equal(items[0].group, items[1].group);
  await fixture.provider.apply({ context: fixture.context, item: items[1], items, position: 1 }).apply();
  assert.equal(fixture.source, '<p><i>word</i> <b><i>word</i></b></p>');
});

test('advancing over consecutive batches visits each text member a bounded number of times', () => {
  const fixture = selectionFixture(Array.from({ length: 40 }, () => ({ text: 'W aa Z', pdf: 'V aa Y' })));
  const { item, state } = fixture.select('W aa Z', 'V aa Y');
  assert.equal(item.group.items.length, 40);
  const edits = fixture.provider.content(state, item).edits;
  assert.equal(edits.length, 80);
  let reads = 0;
  for (const member of item.group.items) {
    const { sourceStart } = member;
    Object.defineProperty(member, 'sourceStart', { get() { reads++; return sourceStart; } });
  }
  assert.equal(fixture.provider.apply(state).position, state.items.length);
  assert.ok(reads <= state.items.length * 2, 'navigation rescanned earlier matches');
});

test('a selection cutting into one cached diff only replaces the selected characters', async () => {
  const fixture = selectionFixture([{ text: 'aaabcd', pdf: 'aaWXYZ' }, { text: 'aaabcd', pdf: 'aaWXYZ' }, { text: 'abcdtail', pdf: 'WXYZtail' },
    { text: 'abcdcorrect', pdf: 'abcdcorrect' }, { text: 'abcddifferent', pdf: 'QRSTdifferent' }]);
  const { item, state } = fixture.select('bc', 'XY');
  assert.ok(item);
  assert.equal(item.group.items.length, 2);
  fixture.provider.onSelect(item, fixture.context, state.items);
  assert.equal(fixture.highlighted.length, 2);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, '<p>aaaXYd</p><p>aaaXYd</p><p>abcdtail</p><p>abcdcorrect</p><p>abcddifferent</p>');
});

test('ME04-426: selecting e in verschiedenen does not remove e in der', async () => {
  const html = 'Die Vereinigung der Demokraten der verschiedenen Nationen.';
  const pdf = 'Die Vereinigung der Demokraten dr verschiednen Nationen.';
  const fixture = selectionFixture([{ text: html, pdf }]), at = html.lastIndexOf('verschiedenen') + 9;
  const { data, item, state } = fixture.select('e', '', 0, at);
  assert.ok(item);
  assert.deepEqual(Array.from(item.group.items, value => value.sourceStart), [at]);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, `<p>${html.slice(0, at) + html.slice(at + 1)}</p>`);
});

test('identical raw selections stay closed even when normalization changes the text', () => {
  for (const text of ['Abc ﬁ Text', 'berüchtigten preußischen']) {
    const { select } = selectionFixture([{ text, pdf: text }]);
    assert.equal(select(text, text).item, undefined);
  }
});

test('raw differences ignored by OCR review open read-only selection review', () => {
  for (const [html, pdf, query, replacement] of [
    ['A B', 'A  B', ' ', '  '],
    ['A B', 'A\nB', ' ', '\n'],
    ['A\nB', 'A B', '\n', ' '],
    ['word-word', 'wordword', '-', ''],
    ['word\u2010word', 'wordword', '\u2010', ''],
    ['word\u2011word', 'wordword', '\u2011', ''],
    ['word\u00adword', 'wordword', '\u00ad', ''],
    ['Prokesch-Osten', 'Prokesch-\nOsten', '-', '-\n'],
    ['So’wenig', "So'wenig", '’', "'"],
    ['café', 'cafe\u0301', 'é', 'e\u0301'],
    ['A\u030A', 'Å', 'A\u030A', 'Å']
  ]) {
    const fixture = selectionFixture([{ text: html, pdf }]);
    assert.equal(fixture.base.items.length, 0, `normalized-only difference entered the queue: ${JSON.stringify([html, pdf])}`);
    const { data, item } = fixture.select(query, replacement);
    assert.equal(item.readOnly, true, JSON.stringify([html, pdf]));
    assert.equal(data.items, fixture.base.items);
  }
});

// Provider 8, 19 and 66. Keep raw offsets, including the empty side of a space insertion.
test('protected selections mark only excess whitespace and keep missing notices in native Hover', () => {
  const fixture = selectionFixture([{ text: 'A B', pdf: 'A  B' }]);
  const { item, state } = fixture.select('A B', 'A  B');
  const content = fixture.provider.content(state, item);
  assert.equal(content.apply, false);
  assert.deepEqual(Array.from(content.comparison, row => row.parts.map(p => p.text).join('')), ['A B', 'A  B']);
  for (const [i, row] of content.comparison.entries()) {
    const changed = row.parts.filter(p => p.changed);
    assert.equal(changed.length, 1);
    assert.equal(changed[0].text, i ? ' ' : '');
    assert.deepEqual([changed[0].source.start, changed[0].source.end], [2, 2]);
  }
  const hover = fixture.window.PdfReviewProvider.sourceHover({ ...item, missing: true }, fixture.model, 'review');
  assert.match(hover.value, /OCR 层缺少相关文字/);
  assert.doesNotMatch(hover.value, /替换/);
});

test('ME36-650 page-local selection marks only the two original line breaks and spaces', async () => {
  const text = 'les zu erfahren und ohne alles Aufsehn. Also nicht nur, daß Du uns durch Dein Wegbleiben um eine Freude bringst, sondern Du ';
  const pdf = text.replace(' Aufsehn', '\nAufsehn').replace(' Freude', '\nFreude');
  const { index, target, locator, window, starts } = selectionFixture([{ text: 'previous page', pdf: 'previous page' }, { text, pdf }]);
  const start = starts[1], end = start + text.length;
  target.pages = [{ number: 682, start, end, parts: [] }];
  target.sourcePages = [682];
  index.connect([target]);
  const layer = new window.PdfSelectionDiff.PdfConnections(locator, { raw: pdf, layer: { closest: () => ({ dataset: { pageNumber: 682 } }) } });
  const chunks = [{ index: layer, start: 0, end: pdf.length }];
  const script = await readFile(new URL('../public/pdfdiff/pdf-selection.js', import.meta.url), 'utf8');
  let hit;
  const context = { review: { locator, highlights: { measureHighlights(div, page, marks) {
    assert.equal(page, layer);
    [hit] = marks;
    return {};
  } } }, options: {}, select() {}, paint() {}, report() {} };
  const begin = script.indexOf('    if (!chunks.length) return;', script.indexOf('  function selectFromPdf('));
  const finish = script.indexOf('    if (!target)', begin);
  const editor = { document: locator.editorDocument, getModel: () => locator.model, setSelection() {} };
  const sourceRange = vm.runInNewContext(`(() => { ${script.slice(begin, finish)} return target; })()`,
    { ...context, chunks, currentEditor: () => editor });
  assert.deepEqual([hit.source.start, hit.source.end], [start, end]);
  assert.deepEqual([hit.start, hit.end], [0, pdf.length]);
  assert.deepEqual(sourceRange, locator.editorDocument.rangeAt(start, end, true));
  const { selection } = locator.selectionReview({ html: text, pdf, source: { index, start, end },
    target: { index: layer, start: 0, end: pdf.length } });
  assert.equal(selection.readOnly, true);
  const rows = window.PdfReviewProvider.comparisonRows(selection);
  assert.deepEqual(Array.from(rows, row => Array.from(row.parts.filter(p => p.changed), p => p.text)), [[' ', ' '], ['\n', '\n']]);
  assert.deepEqual(Array.from(rows[0].parts.filter(p => p.changed), p => p.source.start - start), [30, 96]);
});

test('normalization-only selections leave an existing default queue unchanged', () => {
  for (const [html, pdf, query, replacement] of [
    ['word-word X', 'wordword Y', '-', ''],
    ['A B X', 'A  B Y', ' ', '  '],
    ['café X', 'cafe\u0301 Y', 'é', 'e\u0301']
  ]) {
    const fixture = selectionFixture([{ text: html, pdf }]), ids = Array.from(fixture.base.items, item => item.id);
    assert.equal(ids.length, 1);
    const { data, item } = fixture.select(query, replacement);
    assert.equal(item.readOnly, true);
    assert.equal(data.items, fixture.base.items);
    assert.equal(data.items.length, 1);
    assert.deepEqual(Array.from(data.items, value => value.id), ids);
  }
});

test('ordinary faults still require the same whole-word context', () => {
  const fixture = selectionFixture([{ text: 'teWrm', pdf: 'teVrm' }, { text: 'teWrm', pdf: 'teVrm' },
    { text: 'otWrm', pdf: 'otVrm' }, { text: 'teWrd', pdf: 'teVrd' }]);
  const [item] = fixture.base.items;
  fixture.provider.onSelect(item, fixture.context, fixture.base.items);
  assert.equal(fixture.highlighted.length, 2);
});

for (const selected of [false, true]) test(`isolated letter batches only in matching context from ${selected ? 'a selection' : 'an ordinary diff'}`, async () => {
  const cases = ['before W after', 'before W after', 'other W after', 'before W elsewhere', 'before W after']
    .map((text, i) => ({ text, pdf: text.replace('W', i === 4 ? 'X' : 'V') }));
  const fixture = selectionFixture(cases, { markup: text => text.replace('W', '<i>W</i>') });
  const { base, context, provider, documentModel } = fixture;
  const state = selected ? fixture.select('W', 'V').state : { context, items: base.items, item: base.items[0], position: 0 };
  provider.onSelect(state.item, context, state.items);
  assert.deepEqual(Array.from(fixture.highlighted, item => item.sourceStart), fixture.starts.slice(0, 2).map(start => start + 7));
  const expected = cases.map(({ text }, i) => '<p>' + text.replace('W', i < 2 ? '<i>V</i>' : '<i>W</i>') + '</p>').join('');
  assert.equal(documentModel.applyEdits(provider.content(state, state.item).edits).source, expected);
  await provider.apply(state, false).apply();
  assert.equal(fixture.source, expected);
  assert.equal(fixture.undoStops, 2);
});

test('ME33-658 groups insertions at the same word despite adjacent markup', async () => {
  const markup = ['métyers<sup><a id="ZF10" href="#F10">10</a></sup>', 'métyers,', 'métyers<span>ABC</span>',
    '<small>12</small>métyers', 'métyers10', 'métyersABC', '12métyers'];
  const cases = markup.map(html => {
    const text = html.replace(/<[^>]+>/g, '');
    return { text, pdf: text.replace('métyers', 'métayers') };
  });
  let at = 0;
  const fixture = selectionFixture(cases, { markup: () => markup[at++] });
  const { base, context, provider, documentModel } = fixture;
  const state = { context, items: base.items, item: base.items[1], position: 1 };
  provider.onSelect(state.item, context, state.items);
  assert.deepEqual(Array.from(fixture.highlighted, item => item.id), Array.from(base.items.slice(0, 4), item => item.id));
  const expected = markup.map((html, i) => '<p>' + (i < 4 ? html.replace('métyers', 'métayers') : html) + '</p>').join('');
  assert.equal(documentModel.applyEdits(provider.content(state, state.item).edits).source, expected);
  await provider.apply(state, false).apply();
  assert.equal(fixture.source, expected);
  assert.equal(fixture.undoStops, 2);
});

test('selection results reuse the queue without changing ordinary review or another session', () => {
  const fixture = selectionFixture([{ text: 'preW xx Z', pdf: 'preV xx Y' }]);
  const { data, item, state } = fixture.select('W xx Z', 'V xx Y');
  assert.equal(fixture.locator.currentItem, undefined);
  assert.equal(fixture.locator.selectionReview(), data);
  assert.notEqual(data, fixture.locator.completeReview());
  assert.equal(state.item, item);
  const newer = fixture.select('W', 'V');
  fixture.index.textEdits = () => { throw new Error('selection edits were rebuilt'); };
  assert.equal(state.item.comparison, item.comparison);
  assert.equal(fixture.locator.selectionReview(), newer.data, 'reading an earlier session leaves the current notice alone');
  assert.equal(data.selection, item);
  const ordinary = fixture.locator.reviewItems({ request: null });
  assert.equal(ordinary.items, data.items);
  assert.equal(ordinary.selection, undefined);
  assert.equal(state.item, item, 'an ordinary read does not change the session candidate');
  assert.equal(data.selection, item, 'the selected result remains stable');
});

test('source edits invalidate selected results before the next queue is read', async () => {
  const fixture = selectionFixture([{ text: 'preW xx Z', pdf: 'preV xx Y' }]);
  const { state } = fixture.select('W xx Z', 'V xx Y');
  await fixture.provider.apply(state, false).apply();
  const next = fixture.locator.reviewItems();
  assert.equal(fixture.window.PdfSelection.notice, null);
  assert.equal(next.selection, undefined);
});

test('switching documents clears selection even when returning to a cached source index', () => {
  const fixture = selectionFixture([{ text: 'preW xx Z', pdf: 'preV xx Y' }]);
  const { state } = fixture.select('W xx Z', 'V xx Y');
  const other = new fixture.window.MewEditorCore.DocumentModel({ model: {
    getValue: () => '<p>another document</p>', getVersionId: () => 1
  } });
  fixture.locator.editorSourceIndex(other);
  assert.equal(fixture.window.PdfSelection.notice, null);
  assert.equal(fixture.locator.reviewItems().selection, undefined);
  fixture.locator.editorSourceIndex(fixture.documentModel);
  assert.equal(fixture.locator.index, fixture.index);
  assert.equal(fixture.window.PdfSelection.notice, null);
  assert.equal(fixture.locator.reviewItems().selection, undefined);
});

test('an older asynchronous queue request cannot restore a previous selection', async () => {
  const fixture = selectionFixture([{ text: 'preW xx Z', pdf: 'preV xx Y' }]);
  let finish;
  fixture.locator.indexFonts = () => new Promise(resolve => { finish = resolve; });
  const pending = fixture.locator.reviewItems({ ...fixture.context, request: null });
  const { item } = fixture.select('W xx Z', 'V xx Y');
  finish(fixture.target);
  assert.equal((await pending).selection, undefined);
  assert.equal(fixture.locator.completeReview().selection, undefined, 'ordinary cache holds no active selection');
  assert.equal(fixture.locator.selectionReview().selection, item);
});

test('an asynchronous selection notice cannot reopen review after the native selection changes', async () => {
  const fixture = selectionFixture([{ text: 'preW xx Z', pdf: 'preV xx Y' }]);
  const { item } = fixture.select('W xx Z', 'V xx Y');
  let opened = 0;
  fixture.window.ReplacementReview.openForSelection = () => { opened++; };
  const pending = fixture.listeners.get('pdf-selection-difference')({ detail: {
    editor: fixture.editor, model: fixture.model, pdf: fixture.target.pdf, notices: [item.comparison], side: 'pdf'
  } });
  fixture.select('W', 'V');
  await pending;
  assert.equal(opened, 0, 'a stale notice must not overwrite the current native selection');
});

test('a newer notice wins even when the editor range stays the same', async () => {
  const { window, editor, model, target, locator, index } = selectionFixture([{ text: 'W', pdf: 'V' }]);
  const opened = [], source = { index, start: 0, end: 1 };
  window.ReplacementReview.openForSelection = (_, __, ___, request) => opened.push(request.notice);
  const show = notice => window.PdfReviewProvider.openDifference({ editor, model, pdf: target.pdf, notices: [notice] });
  const latest = { html: 'W', pdf: 'V', source };
  await Promise.all([show({ ...latest }), show(latest)]);
  assert.equal(window.PdfSelection.notice, latest);
  assert.equal(opened.length, 1);
  assert.equal(opened[0], latest);
});

test('selecting a later occurrence keeps original ordinals and ordered batch entries', async () => {
  const fixture = selectionFixture([{ text: 'lead Q', pdf: 'lead R' },
    { text: 'preW xx Z', pdf: 'preV xx Y' }, { text: 'W xx Ztail', pdf: 'V xx Ytail' },
    { text: 'tail S', pdf: 'tail T' }]);
  const { data, item, state } = fixture.select('W xx Z', 'V xx Y', 2);
  assert.equal(data.items, fixture.base.items);
  const covered = data.items.flatMap((value, at) => !value.font && value.sourceStart >= item.sourceStart
    && value.sourceEnd <= item.sourceEnd ? [at] : []);
  assert.deepEqual(Array.from(item.queueRange), [covered[0], covered.at(-1)]);
  const group = item.group;
  assert.deepEqual(Array.from(group.items, value => value.sourceStart), [fixture.starts[1] + 3, fixture.starts[2]]);
  // Navigating beyond the selection must apply the ordinary fault at that ordinal.
  state.position = data.items.length - 1;
  state.item = data.items[state.position];
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, '<p>lead Q</p><p>preW xx Z</p><p>W xx Ztail</p><p>tail T</p>');
});

test('native Hover includes a selected multi-diff passage outside the original queue', async () => {
  const { readFile } = await import('node:fs/promises'), { runInNewContext } = await import('node:vm');
  const fixture = selectionFixture([{ text: 'preW xx Z', pdf: 'preV xx Y' }, { text: 'W xx Ztail', pdf: 'V xx Ytail' }]);
  const { item, data } = fixture.select('W xx Z', 'V xx Y');
  fixture.model.uri = { toString: () => 'fixture.html' };
  fixture.editor.getId = () => 'fixture';
  let hover;
  fixture.editor.showReviewHover = (range, value) => { hover = value; };
  const source = await readFile(new URL('../mew-html-reader-vscode/pdfdiff/replacement-review.js', import.meta.url), 'utf8');
  const scope = { window: fixture.window };
  runInNewContext(source.slice(source.indexOf('  function showHover('), source.indexOf('  function comparison(')), scope);
  scope.showHover(fixture.provider, fixture.context, item, data.items);
  assert.equal(hover.length, 1);
  assert.ok(hover[0].value.includes('W xx Z'));
  assert.doesNotMatch(hover[0].value, /上一条|下一条/);
  const command = hover[0].value.match(/command:[^?]+\?([^)]*)/)[1];
  assert.deepEqual(JSON.parse(decodeURIComponent(command))[0].selection,
    { html: 'W xx Z', pdf: 'V xx Y', start: item.sourceStart, end: item.sourceEnd });
});

test('identical diff counts and readings at different offsets do not join the selection group', async () => {
  const fixture = selectionFixture([{ text: 'xxaba', pdf: 'xxXba' }, { text: 'abatail', pdf: 'Xbatail' },
    { text: 'otheraba', pdf: 'otherabX' }]);
  const { item, state } = fixture.select('aba', 'Xba');
  fixture.provider.onSelect(item, fixture.context, state.items);
  assert.equal(fixture.highlighted.length, 2);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, '<p>xxXba</p><p>Xbatail</p><p>otheraba</p>');
});

for (const edge of ['start', 'end']) test(`an insertion on the selected ${edge} boundary batches across different words`, async () => {
  const replacement = edge === 'start' ? 'XRoot' : 'RootX';
  const cases = ['Rooting', 'preRoot'].map(text => ({ text, pdf: text.replace('Root', replacement) }));
  cases.push({ text: 'correctRoot', pdf: 'correctRoot' },
    { text: 'otherRoot', pdf: edge === 'start' ? 'otherYRoot' : 'otherRootY' });
  const fixture = selectionFixture(cases), { item, state } = fixture.select('Root', replacement);
  fixture.provider.onSelect(item, fixture.context, state.items);
  assert.equal(fixture.highlighted.length, 2);
  assert.equal(fixture.provider.content(state, item).edits.length, 2);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, cases.map(({ text }, at) => `<p>${at < 2 ? text.replace('Root', replacement) : text}</p>`).join(''));
});

test('review focus includes a collapsed insertion next to a changed word', () => {
  const { base } = selectionFixture([{ text: 'abcdef', pdf: 'abcdef' }]);
  const text = base.items = [{ sourceStart: 2, sourceEnd: 5 }, { sourceStart: 2, sourceEnd: 2, reviewEnd: 5 }];
  const overlaps = (start, end) => Array.from(base.differencesIn(start, end), i => text[i]);
  assert.deepEqual(overlaps(3, 4), [text[0]]);
  assert.deepEqual(overlaps(2, 2), [text[1]]);
  assert.deepEqual(overlaps(2, 5), text);
  assert.deepEqual(overlaps(5, 6), []);
});

test('a cold PDF selection maps its scope without preparing replacement edits', () => {
  const fixture = selectionFixture([{ text: 'ready', pdf: 'ready' }]);
  const { PdfConnections } = fixture.window.PdfSelectionDiff;
  const source = new PdfConnections(fixture.locator, '<p>case h</p>');
  const target = new PdfConnections(fixture.locator, { raw: source.raw.replace('h', 'H') });
  source.remember(0, source.raw.length, target, { start: 0, end: target.raw.length });
  source.textEdits = () => { throw new Error('mapping prepared replacement edits'); };
  const start = target.raw.indexOf('H'), result = source.locateSource([{ index: target, start, end: start + 1 }]);
  assert.equal(result.difference.html, 'h');
  assert.equal(result.difference.pdf, 'H');
});


test('mouse selection jumps to the full current range synchronously in both shared copies', async () => {
  for (const folder of ['public', 'mew-html-reader-vscode']) {
    const source = await readFile(new URL(`../${folder}/pdfdiff/pdf-selection.js`, import.meta.url), 'utf8');
    const handlers = {}, published = [], index = { starts: Array.from({ length: 1001 }, (_, i) => i), ends: Array.from({ length: 1001 }, (_, i) => i + 1),
      entry: (start, end) => ({ start, end }) };
    let start = 0, end = 1;
    const editor = { onDidChangeCursorSelection: callback => { handlers.selection = callback; },
      getModel: () => ({ getOffsetAt: position => position }),
      getSelections: () => [{ getStartPosition: () => start, getEndPosition: () => end }], hasTextFocus: () => true };
    const { window, locator } = selectionFixture([{ text: 'a', pdf: 'a' }]);
    locator.editorSourceIndex = () => index;
    const state = { window,
      document: {}, editors: new WeakSet(), cleanup: [], syncingPdf: false, readTimer: null, selectionHighlight: true, viewer: null,
      performance: { now: () => 0 }, clearTimeout() {}, setTimeout() { throw new Error('selection must not wait for a timer'); },
      review: { locator, highlights: window.PdfReviewProvider.highlights },
      select: entries => published.push(entries), currentEditor: () => editor };
    const begin = source.indexOf('  function attachEditor('), finish = source.indexOf('\n  function ', begin + 10);
    assert.ok(begin >= 0 && finish > begin);
    vm.runInNewContext(source.slice(begin, finish), state);
    state.attachEditor(editor);
    for ([start, end] of [[0, 900], [500, 501], [20, 850]]) {
      handlers.selection({ source: 'mouse' });
      assert.deepEqual(Array.from(published.at(-1), entry => [entry.start, entry.end]), [[start, end]]);
    }
  }
});

test('partial, exact and wider selections use the queued font candidate for the status', () => {
  const fixture = selectionFixture([{ text: 'abcde', pdf: 'abcde' }]);
  fixture.target.parts = [{ start: 1, end: 4, font: { italic: true, bold: true } }];
  for (const query of ['c', 'bcd', 'abcde']) {
    const { item, state } = fixture.select(query, query);
    const [range] = item.fontRanges, [queued] = state.items;
    assert.equal(range.id, queued.id);
    assert.deepEqual([queued.sourceStart, queued.sourceEnd], [1, 4]);
    if (query === 'c') assert.deepEqual([range.sourceStart, range.sourceEnd], [2, 3]);
    else assert.equal(range, queued);
    for (const row of fixture.provider.content(state, item).comparison)
      assert.equal(row.parts.filter(part => part.changed).map(part => part.text).join(''), query === 'abcde' ? 'bcd' : query);
    assert.equal(fixture.provider.content(state, item).message, '选区有 1 处差异\n斜体不一致；粗体不一致');
  }
});

for (const side of ['html', 'pdf']) test(side + ' selection opens both rows for raw text differences', async () => {
  for (const [text, pdf, corrected] of [
    ['chorl[emmer]', 'chorl[em-mer]', 'chorl[emmer]'],
    ['chorl[emmer]', 'chorl[em\u00admer]', 'chorl[emmer]'],
    // Decision 48 uses NFC. Compatibility forms are reviewable.
    ['office', 'oﬃce', 'oﬃce'],
    ['Ａ', 'A', 'A'],
    ['ﬁ', 'fi', 'fi'],
    ['Straße', 'Strasse', 'Strasse'],
    ['ein Wort', 'ein  Wort', 'ein Wort'],
    ['erste Zeile', 'erste\nZeile', 'erste Zeile'],
    ['Arbeiter', 'Arbei-\nter', 'Arbeiter'],
    ['Arbeiter', 'Arbei-\nTer', 'ArbeiTer'],
    ['Arbeiter', 'ArbeX-\nter', 'ArbeXter'],
    ['Arbeiter', 'Arbei-\ntor', 'Arbeitor']
  ]) {
    const { window, provider, context, editor, model, index, target } = selectionFixture([{ text, pdf }]);
    let snapshot;
    window.ReplacementReview.openForSelection = (id, owner, focus, request) => { snapshot = request.snapshot; };
    const notice = { source: { index, start: 0, end: text.length }, target: { index: target, start: 0, end: pdf.length } };
    await window.PdfReviewProvider.openDifference({ editor, model, pdf: target.pdf, notices: [notice], side });
    assert.ok(snapshot?.selection, pdf);
    const { comparison, edits } = provider.content({ context, items: snapshot.items }, snapshot.selection);
    assert.deepEqual(Array.from(comparison, row => row.parts.map(part => part.text).join('')), [text, pdf]);
    assert.ok(comparison[1].parts.some(part => part.changed && (!pdf.includes('\n') || part.text.includes('\n'))), pdf);
    if (text === corrected) assert.equal(edits.length, 0);
    else assert.equal(context.documentModel.applyEdits(edits).source, '<p>' + corrected + '</p>');
  }
});

test('mixed text and font selection previews and applies repeated patterns in one undo step', async () => {
  const fixture = selectionFixture(Array.from({ length: 2 }, () => ({ text: 'W xx Z', pdf: 'V xx Y' })));
  const { target, provider, documentModel } = fixture;
  target.parts = [{ start: 0, end: target.raw.length, font: { italic: true, bold: true } }];
  const { item, state } = fixture.select('W xx Z', 'V xx Y');
  const content = provider.content(state, item);
  assert.match(content.message, /选区有 \d+ 处差异\n文字不一致；斜体不一致；粗体不一致/);
  assert.equal(content.all, false);
  const expected = '<p><b><i>V xx Y</i></b></p>'.repeat(2);
  assert.equal(documentModel.applyEdits(content.previewEdits).source, '<p><b><i>V xx Y</i></b></p><p>W xx Z</p>');
  assert.equal(item.group.edits, undefined, 'current preview leaves other occurrences unprepared');
  assert.equal(documentModel.applyEdits(content.edits).source, expected);
  await provider.apply(state, false).apply();
  assert.equal(fixture.source, expected);
  assert.equal(fixture.undoStops, 2);
});

test('mixed replacements reuse escaped text across moved tags', () => {
  const fixture = selectionFixture([{ text: 'abcde', pdf: 'a&<e' }]);
  fixture.target.parts = [{ start: 2, end: 3, font: { italic: true, bold: false } }];
  const { item, state } = fixture.select('abcde', 'a&<e');
  const { edits } = fixture.provider.content(state, item);
  assert.equal(fixture.documentModel.applyEdits(item.options[0].edits).source, '<p>a&amp;&lt;e</p>');
  assert.equal(fixture.documentModel.applyEdits(edits).source, '<p>a<i>&amp;&lt;</i>e</p>');
});

for (const side of ['html', 'pdf']) test(side + ' read-only hyphen review retains the PDF highlight or caret', async () => {
  for (const [text, pdf] of [['a-b', 'ab'], ['ab', 'a-b']]) {
    const fixture = selectionFixture([{ text, pdf }]);
    const { window, provider, context, editor, model, index, target } = fixture;
    const source = { index, start: 1, end: text.length - 1 };
    const range = { index: target, start: 1, end: pdf.length - 1 };
    window.ReplacementReview.openForSelection = (id, owner, focus, { snapshot }) =>
      provider.onSelect(snapshot.selection, context, snapshot.items);
    await window.PdfReviewProvider.openDifference({ editor, model, pdf: target.pdf, side, notice: { source, target: range } });
    const [item] = fixture.highlighted;
    assert.equal(item.readOnly, true);
    assert.equal(item.pdfSource.pdfRange, range);
    const [location] = fixture.locator.findLocations(target.pdf, [item.pdfSource], true, [{ number: 1, index: target }]);
    const { focusHit } = target.locateLayer([], location.targets);
    assert.equal(focusHit.start, range.start);
    assert.equal(focusHit.end, range.end);
    assert.equal(fixture.base.items.length, 0);
  }
});

test('all selections adds read-only identical text without changing difference popups', async () => {
  const fixture = selectionFixture([{ text: 'W xx Z', pdf: 'V xx Y' }]);
  const { window, editor, model, index, target, provider, context } = fixture;
  const opened = [];
  window.ReplacementReview.openForSelection = (id, editor, focus, request) => opened.push(request.snapshot);
  const show = (start, end, side = 'pdf') => window.PdfReviewProvider.openDifference({
    editor, model, pdf: target.pdf, side, notices: [{ source: { index, start, end }, target: { index: target, start, end } }]
  });
  for (const enabled of [false, true]) {
    window.PdfSelection.allSelectionPopups = enabled;
    await show(2, 4);
    assert.equal(opened.length, Number(enabled));
    if (enabled) {
      const { items, selection } = opened.pop();
      const content = provider.content({ context, items }, selection);
      assert.equal(content.apply, false);
      assert.deepEqual(Array.from(content.comparison, row => row.label), ['HTML']);
      assert.equal(content.comparison[0].parts.map(part => part.text).join(''), 'xx');
      assert.match(window.PdfReviewProvider.sourceHover(selection, model, 'review').value, /^\[查看PDF\]\(command:review.*\)$/);
      assert.equal(provider.content({ context, items }, selection, true).comparison, content.comparison);
      assert.equal(fixture.window.PdfSelection.notice.source.index, index);
      assert.equal(provider.menuRequest(editor).snapshot.selection.comparison, selection.comparison);
    }
    for (const side of ['html', 'pdf']) for (const end of [1, 6]) {
      await show(0, end, side);
      const { items, selection } = opened.pop();
      assert.equal(items, fixture.locator.completeReview().items);
      assert.equal(items.length, 2);
      assert.match(window.PdfReviewProvider.sourceHover(selection, model, 'review').value, /替换&保存/);
      const html = provider.content({ context, items }, selection, true);
      assert.equal(html.readOnly, false);
      assert.equal(html.apply, true);
      assert.deepEqual(Array.from(html.comparison, row => row.label), ['HTML', 'PDF']);
      const content = provider.content({ context, items }, selection);
      assert.equal(content.apply, true);
      assert.deepEqual(Array.from(content.comparison, row => row.label), ['HTML', 'PDF']);
    }
  }
});

test('ordinary selections keep inline formatting in the HTML row and native hover', () => {
  const fixture = selectionFixture([{ text: 'same', pdf: 'same' }], { markup: () => '<i>sa</i><b>me</b>' });
  const { index, locator, provider, context, window, model } = fixture;
  window.PdfSelection.notice = { html: 'same', pdf: 'same', source: { index, start: 0, end: 4 }, showAll: true };
  const { items, selection } = locator.selectionReview();
  assert.match(window.PdfReviewProvider.sourceHover(selection, model, 'review').value, /^\[查看PDF\]/);
  assert.equal(selection.rows, undefined, 'link-only presentations skip row generation');
  const { comparison } = provider.content({ context, items }, selection);
  assert.equal(provider.content({ context, items }, selection).comparison, comparison);
  assert.equal(comparison.length, 1);
  assert.deepEqual(Array.from(comparison[0].parts, part => [part.text, part.italic, part.bold]),
    [['sa', true, false], ['me', false, true]]);
  assert.equal(window.PdfReviewProvider.sourceHover(selection, model).value, '*sa***me**');
});

test('a late text selection skips unrelated earlier candidates and reuses its full comparison', () => {
  const { base, select, provider, window, model } = selectionFixture(
    Array.from({ length: 64 }, (_, i) => ({ text: `word${i}X`, pdf: `word${i}Y` })));
  assert.equal(base.items.length, 64);
  let checks = 0;
  for (const item of base.items.slice(0, 60)) {
    const { sourceStart } = item;
    Object.defineProperty(item, 'sourceStart', { get() { checks++; return sourceStart; } });
  }
  const { item, state } = select('X', 'Y', 63);
  assert.equal(item.queueRange[0], 63);
  assert.ok(checks < 5, `checked ${checks} ranges`);
  window.PdfReviewProvider.sourceHover(item, model);
  const rows = provider.content(state, item).comparison;
  assert.equal(rows, window.PdfReviewProvider.comparisonRows(item));
  assert.equal(rows, window.PdfReviewProvider.comparisonRows(item, true));
});

test('mixed queues skip earlier differences without losing a font range spanning shorter text changes', () => {
  const cases = Array.from({ length: 64 }, (_, i) => ({ text: `word${i}X`, pdf: `word${i}Y` }));
  cases.push({ text: 'X a X b X tail', pdf: 'Y a Y b Y tail' });
  const { base, starts, target, select } = selectionFixture(cases);
  target.parts = [{ start: starts[64], end: target.raw.length, font: { italic: true } }];
  let checks = 0;
  for (const item of base.items.slice(0, 60)) {
    const { sourceStart } = item;
    Object.defineProperty(item, 'sourceStart', { get() { checks++; return sourceStart; } });
  }
  const { item, data } = select('tail', 'tail', 64);
  const queued = data.items[item.queueRange[0]];
  assert.equal(queued.sourceStart, starts[64]);
  assert.equal(queued.id, item.fontRanges[0].id);
  assert.equal(item.fontRanges[0].sourceStart, starts[64] + 10);
  assert.ok(checks < 5, `checked ${checks} ranges`);
});

test('View PDF menu and quick fix open current selections with either popup setting', async () => {
  const { window, editor, model, index, target, locator, provider } = selectionFixture([{ text: 'same', pdf: 'same' }]);
  const range = {}, opened = [];
  let action;
  model.uri = 'file:///book.html';
  editor.getSelection = () => ({ equalsRange: other => range === other });
  editor.addAction = value => { action = value; };
  editor.onDidDispose = () => {};
  editor.createDecorationsCollection = () => ({ set() {}, clear() {} });
  window.ReplacementReview.bindSuggestions = () => {};
  window.ReplacementReview.openForSelection = (id, owner, focus, request) => opened.push(request);
  window.PdfReviewProvider.onSources(editor, target.pdf);
  let top = 10;
  const page = { isConnected: true, getBoundingClientRect: () => ({ left: 20, top, width: 400, height: 800 }) };
  locator.textEnabled = false;
  const notice = { source: { index, start: 0, end: 4 }, target: { index: target, start: 0, end: 4 } };
  notice.anchorElement = page;
  notice.box = { x: 0.25, y: 0.5, h: 0.125 };
  await window.PdfReviewProvider.openDifference({ editor, model, pdf: target.pdf, side: 'html', notices: [notice] });
  const request = { model: model.uri, version: model.getVersionId(), range };
  await action.run(editor, { ...request, range: {} });
  await action.run(editor, { ...request, version: request.version + 1 });
  assert.equal(opened.length, 0);
  for (const enabled of [false, true]) {
    window.PdfSelection.allSelectionPopups = enabled;
    for (const candidateId of [undefined, '0:4']) {
      window.PdfSelection.notice.source.candidateId = candidateId;
      for (const args of [undefined, request]) {
        assert.equal(await action.run(editor, args), true);
        const current = opened.pop(), item = current.snapshot.selection;
        assert.equal(item.readOnly, true);
        const anchor = () => provider.presentation({ editor, request: current }, item).anchor;
        assert.deepEqual({ ...anchor() }, { left: 120, top: top + 400, bottom: top + 500 });
        top -= 10;
        assert.equal(anchor().top, top + 400);
        assert.equal(window.PdfSelection.allSelectionPopups, enabled);
      }
    }
  }
  window.PdfSelection.notice = null;
  assert.equal(locator.selectionReview().selection, undefined);
  assert.equal(await action.run(editor), false);
});

test('missing selections share one HTML row across omissions, normal text and ordinary changes', () => {
  const text = 'first middle last';
  const { locator, index, target, provider, context, window } = selectionFixture([{ text, pdf: text }],
    { markup: () => '<i>first</i> middle <b>last</b>' });
  const { diffIndex } = window.PdfSelectionDiff;
  const ranges = [0, 13].map(at => Object.assign(new diffIndex(text.slice(at, at ? 17 : 5), '', at),
    { missing: true, anchor: { start: at, end: at ? 17 : 5 } }));
  const items = ranges.map(comparison => ({ comparison, sourceStart: comparison.start, sourceEnd: comparison.end, missing: true }));
  items.splice(1, 0, { sourceStart: 7, sourceEnd: 8, comparison: { html: 'i', pdf: 'j' } });
  items.missing = Object.assign(items.filter(item => item.missing), { index: target });
  const shared = { items, index, fontSpans: [] };
  const queueData = index.reviewCandidates(shared);
  index.getDifferences = (_, filter) => filter ? queueData : shared;
  index.prepared = { full: target, differences: shared };
  for (const end of [7, 12, 17]) {
    window.PdfSelection.notice = locator.findLocations(target.pdf, [index.entry(0, end)], true)[0].notice;
    const { selection, items } = locator.selectionReview();
    const { comparison } = provider.content({ context, items }, selection);
    assert.equal(comparison.length, 1);
    assert.equal(comparison[0].parts.map(part => part.text).join(''), text.slice(0, end));
    assert.equal(selection.options[0].edits.length, 0);
  }
  assert.equal(index.locateSource([{ index: target, start: 0, end: 17 }]).difference.html, text);
  const mixed = { html: text, pdf: 'mjddle', source: { index, start: 0, end: text.length } };
  assert.ok(window.PdfSelectionDiff.textDiff(text, mixed.pdf, true).reviewRanges.length);
  window.PdfSelection.notice = mixed;
  const { selection, items: queue } = locator.selectionReview();
  const { comparison } = provider.content({ context, items: queue }, selection);
  assert.equal(comparison.length, 1);
  assert.equal(selection.comparison.missing, true);
  assert.equal(mixed.missing, undefined, 'queue overlap leaves the original notice intact');
  assert.equal(selection.readOnly, true);
  assert.equal(selection.textChanged, true);
  assert.deepEqual(Array.from(comparison[0].parts, p => [p.text, p.italic, p.bold, p.changed, p.source.candidateId]),
    [['first', true, false, false, '0:5'], [' m', false, false, false, undefined], ['i', false, false, true, '7:8'],
      ['ddle ', false, false, false, undefined], ['last', false, true, false, '13:17']]);
  assert.equal(selection.options[0].edits.length, 0);
});

test('a complete multi-character change uses the ordinary whole-word group', async () => {
  const cases = ['konterre', 'konterre', 'andere'].map(text => ({ text, pdf: text.replace('er', 're') }));
  const fixture = selectionFixture(cases);
  const { item, state } = fixture.select('er', 're');
  const group = item.group;
  assert.deepEqual(Array.from(group.items, row => row.sourceStart), fixture.starts.slice(0, 2).map(at => at + 4));
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, '<p>kontrere</p><p>kontrere</p><p>andere</p>');
});

test('a partial font selection clips edits to c and keeps disabled styles and surrounding attributes', async () => {
  for (const [markup, styles, expected] of [
    [text => text, ['italic', 'bold'], '<p>ab<b><i>c</i></b>de</p>'],
    [text => `<b id="keep">${text}</b>`, ['italic'], '<p><b id="keep">ab<i>c</i>de</b></p>']
  ]) {
    const fixture = selectionFixture([{ text: 'abcde', pdf: 'abcde' }], { markup });
    fixture.locator.fontStyles = styles;
    fixture.target.parts = [{ start: 1, end: 4, font: { italic: true, bold: styles.includes('bold') } }];
    const { item, state } = fixture.select('c', 'c');
    const content = fixture.provider.content(state, item);
    assert.equal(item.count, 1);
    assert.equal(fixture.documentModel.applyEdits(content.edits).source, expected);
    await fixture.provider.apply(state).apply();
    assert.equal(fixture.source, expected);
    assert.equal(fixture.undoStops, 2);
  }
});

test('Die Arbeit ist gut only batches identical combinations and prepares edits on demand', () => {
  const text = 'Die Arbeit ist gut', pdf = 'Die Arheit ist güt';
  const fixture = selectionFixture([pdf, 'Die Arbeit ist güt', 'Die Arheit ist gut', pdf].map(pdf => ({ text, pdf })));
  const { index, provider, documentModel } = fixture;
  const edit = index.textEdits;
  let calls = 0;
  index.textEdits = (...args) => { calls++; return edit.apply(index, args); };
  const { item, state } = fixture.select(text, pdf);
  const content = provider.content(state, item);
  assert.equal(item.count, 2);
  assert.equal(content.message, '选区有 2 处差异\n文字不一致');
  assert.equal(calls, 0);
  assert.equal(content.previewEdits.length, 2);
  assert.equal(calls, 2);
  assert.equal(documentModel.applyEdits(content.edits).source, [pdf, text, text, pdf].map(value => `<p>${value}</p>`).join(''));
  assert.equal(content.edits.length, 4);
  assert.equal(calls, 4);
});

test('long selections reuse their full comparison and keep superscript and subscript inert', () => {
  const left = 'alpha '.repeat(80), right = ' omega'.repeat(80);
  const text = left + 'X' + right, pdf = left + 'Y' + right;
  const fixture = selectionFixture([{ text, pdf }], { markup: () => `<sup>${left}</sup>X<sub>${right}</sub>` });
  const { item, state } = fixture.select(text, pdf);
  const rows = fixture.provider.content(state, item).comparison;
  assert.equal(rows, fixture.provider.content(state, item).comparison);
  assert.equal(rows[0].parts.map(part => part.text).join(''), text);
  assert.equal(rows[1].parts.map(part => part.text).join(''), pdf);
  assert.equal(rows[0].parts[0].vertical, 'sup');
  assert.equal(rows[0].parts.at(-1).vertical, 'sub');
  assert.deepEqual(Array.from(rows[0].parts.filter(p => p.changed), p => p.text), ['X']);
});

test('an indivisible text change expands without stretching the selected font preview', () => {
  const fixture = selectionFixture([{ text: 'abcde', pdf: 'aXYe' }]);
  fixture.target.parts = [{ start: 1, end: 3, font: { italic: true } }];
  const { item, state } = fixture.select('c', 'XY');
  assert.equal(item.comparison.html, 'bcd');
  assert.equal(item.comparison.pdf, 'XY');
  const { previewDecorations, previewEdits, edits } = fixture.provider.content(state, item);
  assert.deepEqual(Array.from(previewDecorations, ({ range }) => [range.startColumn, range.endColumn]), [[6, 7]]);
  assert.deepEqual(previewEdits, edits);
  assert.deepEqual(Array.from(item.group.formats, f => [f.sourceStart, f.sourceEnd]), [[2, 3]]);
});

test('ME38-105 selection shows and marks a detached insertion before the selected word', () => {
  const text = 'als Ferry 5 Kellergeschoß 6 Abflußrohre';
  const { select, window, target, index } = selectionFixture([{ text, pdf: 'als Ferry - 6 Kellergeschoß - eAbflußrohre' }]);
  for (const [word, prefix] of [['Kellergeschoß', '6 '], ['Abflußrohre', 'e']]) {
    const start = index.raw.indexOf(word), hit = index.range(target, start, start + word.length);
    const { item } = select(word, target.raw.slice(hit.start, hit.end));
    assert.equal(item.count, 1);
    const [html, pdf] = window.PdfReviewProvider.comparisonRows(item);
    assert.equal(pdf.parts.map(p => p.text).join(''), prefix + word);
    assert.equal(pdf.parts.filter(p => p.changed).map(p => p.text).join(''), prefix);
    assert.ok(html.parts.some(p => p.changed && p.text === '' && p.source.start === item.sourceStart));
    assert.equal(target.raw.slice(item.pdfRange.start, item.pdfRange.end), prefix + word);
    assert.equal(item.options[0].edits[0].text, prefix.trim());
  }
});
