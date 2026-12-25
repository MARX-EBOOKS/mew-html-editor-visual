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
    index.candidates = index.formatDifferences = index.compare = () => { throw new Error('selection rebuilt the document diff'); };
    const { item, data, state } = fixture.select(query, replacement);
    assert.ok(item);
    assert.equal(provider.matchingItems, undefined, 'the forwarding API is removed');
    assert.equal(data.items, base.items, 'selection keeps the original queue and its order');
    for (const field of ['entries', 'edits', 'plans']) assert.equal(data[field], base[field], `selection reuses ${field}`);
    const group = locator.reviewLists.get(item);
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
  assert.deepEqual(Array.from(fixture.locator.reviewLists.get(item).items, value => value.sourceStart),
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
  assert.equal(fixture.locator.reviewLists.get(item).items.length, 3);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, cases.map(({ text }, i) =>
    `<p>${markup(text).replace('W', i < 3 ? 'V' : 'W')}</p>`).join(''));
});

test('a selection cutting into one cached diff only replaces the selected characters', async () => {
  const fixture = selectionFixture([{ text: 'aaabcd', pdf: 'aaWXYZ' }, { text: 'abcdtail', pdf: 'WXYZtail' },
    { text: 'abcdcorrect', pdf: 'abcdcorrect' }, { text: 'abcddifferent', pdf: 'QRSTdifferent' }]);
  const { item, state } = fixture.select('bc', 'XY');
  assert.ok(item);
  assert.equal(fixture.locator.reviewLists.get(item).items.length, 2);
  fixture.provider.onSelect(item, fixture.context, state.items);
  assert.equal(fixture.highlighted.length, 2);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, '<p>aaaXYd</p><p>aXYdtail</p><p>abcdcorrect</p><p>abcddifferent</p>');
});

test('ME04-426: selecting e in verschiedenen does not remove e in der', async () => {
  const html = 'Die Vereinigung der Demokraten der verschiedenen Nationen.';
  const pdf = 'Die Vereinigung der Demokraten dr verschiednen Nationen.';
  const fixture = selectionFixture([{ text: html, pdf }]), at = html.lastIndexOf('verschiedenen') + 9;
  const { data, item, state } = fixture.select('e', '', 0, at);
  assert.ok(item);
  assert.deepEqual(Array.from(fixture.locator.reviewLists.get(item).items, value => value.sourceStart), [at]);
  await fixture.provider.apply(state, false).apply();
  assert.equal(fixture.source, `<p>${html.slice(0, at) + html.slice(at + 1)}</p>`);
});

test('normalization-only differences do not open selection review', () => {
  for (const [html, pdf, query, replacement] of [
    ['A B', 'A  B', ' ', '  '],
    ['A B', 'A\nB', ' ', '\n'],
    ['A\nB', 'A B', '\n', ' '],
    ['word-word', 'wordword', '-', ''],
    ['word\u2010word', 'wordword', '\u2010', ''],
    ['word\u2011word', 'wordword', '\u2011', ''],
    ['word\u00adword', 'wordword', '\u00ad', ''],
    ['Prokesch-Osten', 'Prokesch-\nOsten', '-', '-\n'],
    ['Ａ', 'A', 'Ａ', 'A'],
    ['ﬁ', 'fi', 'ﬁ', 'fi'],
    ['So’wenig', "So'wenig", '’', "'"],
    ['café', 'cafe\u0301', 'é', 'e\u0301'],
    ['A\u030A', 'Å', 'A\u030A', 'Å']
  ]) {
    const fixture = selectionFixture([{ text: html, pdf }]);
    assert.equal(fixture.base.items.length, 0, `normalized-only difference entered the queue: ${JSON.stringify([html, pdf])}`);
    const { data, item } = fixture.select(query, replacement);
    assert.equal(item, undefined, JSON.stringify([html, pdf]));
    assert.equal(data.items, fixture.base.items);
  }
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
    assert.equal(item, undefined);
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
  assert.equal('reviewNotice' in fixture.locator, false);
  assert.notEqual(data, fixture.locator.review);
  assert.equal(state.item, item);
  fixture.index.textEdits = () => { throw new Error('selection edits were rebuilt'); };
  assert.equal(fixture.locator.reviewItems({ request: { notice: item.comparison } }), data);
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
  assert.equal('reviewNotice' in fixture.locator, false);
  assert.equal(next.selection, undefined);
});

test('switching documents clears selection even when returning to a cached source index', () => {
  const fixture = selectionFixture([{ text: 'preW xx Z', pdf: 'preV xx Y' }]);
  const { state } = fixture.select('W xx Z', 'V xx Y');
  const other = new fixture.window.MewEditorCore.DocumentModel({ model: {
    getValue: () => '<p>another document</p>', getVersionId: () => 1
  } });
  fixture.locator.editorSourceIndex(other);
  assert.equal('reviewNotice' in fixture.locator, false);
  assert.equal(fixture.locator.reviewItems().selection, undefined);
  fixture.locator.editorSourceIndex(fixture.documentModel);
  assert.equal(fixture.locator.index, fixture.index);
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
  assert.equal(fixture.locator.review.selection, undefined, 'ordinary cache holds no active selection');
  assert.equal(fixture.locator.reviewItems({ request: { notice: item.comparison } }).selection, item);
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

test('selecting a later occurrence keeps original ordinals and ordered batch entries', async () => {
  const fixture = selectionFixture([{ text: 'lead Q', pdf: 'lead R' },
    { text: 'preW xx Z', pdf: 'preV xx Y' }, { text: 'W xx Ztail', pdf: 'V xx Ytail' },
    { text: 'tail S', pdf: 'tail T' }]);
  const { data, item, state } = fixture.select('W xx Z', 'V xx Y', 2);
  assert.equal(data.items, fixture.base.items);
  const covered = data.items.flatMap((value, at) => !value.font && value.sourceStart >= item.sourceStart
    && value.sourceEnd <= item.sourceEnd ? [at] : []);
  assert.deepEqual(Array.from(item.queueRange), [covered[0], covered.at(-1)]);
  const group = fixture.locator.reviewLists.get(item);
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
  const { locator } = selectionFixture([{ text: 'abcdef', pdf: 'abcdef' }]);
  const text = [{ sourceStart: 2, sourceEnd: 5 }, { sourceStart: 2, sourceEnd: 2 }];
  const overlaps = (start, end) => text.filter(item => locator.overlapsDifference(item, start, end));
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
  const { readFile } = await import('node:fs/promises'), { runInNewContext } = await import('node:vm');
  for (const folder of ['public', 'mew-html-reader-vscode']) {
    const source = await readFile(new URL(`../${folder}/pdfdiff/pdf-selection.js`, import.meta.url), 'utf8');
    const handlers = {}, published = [], index = { starts: Array.from({ length: 1001 }, (_, i) => i), ends: Array.from({ length: 1001 }, (_, i) => i + 1),
      entry: (start, end) => ({ start, end }) };
    let start = 0, end = 1;
    const editor = { onDidChangeCursorSelection: callback => { handlers.selection = callback; },
      getModel: () => ({ getOffsetAt: position => position }),
      getSelections: () => [{ getStartPosition: () => start, getEndPosition: () => end }], hasTextFocus: () => true };
    const state = { window: { PdfSelectionDiff: selectionFixture([{ text: 'a', pdf: 'a' }]).window.PdfSelectionDiff },
      document: {}, editors: new WeakSet(), cleanup: [], syncingPdf: false, readTimer: null, selectionHighlight: true, viewer: null,
      performance: { now: () => 0 }, clearTimeout() {}, setTimeout() { throw new Error('selection must not wait for a timer'); },
      review: { highlights: { selectionRange: () => null }, locator: { index, editorSourceIndex() { return index; } } },
      select: entries => published.push(entries), currentEditor: () => editor };
    const begin = source.indexOf('  function attachEditor('), finish = source.indexOf('\n  function ', begin + 10);
    assert.ok(begin >= 0 && finish > begin);
    runInNewContext(source.slice(begin, finish), state);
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
    assert.equal(item.fontRanges[0], state.items[0]);
    assert.equal(fixture.provider.content(state, item).message, '斜体不一致；粗体不一致');
  }
});

test('mixed text and font selection previews and applies repeated patterns in one undo step', async () => {
  const fixture = selectionFixture(Array.from({ length: 2 }, () => ({ text: 'W xx Z', pdf: 'V xx Y' })));
  const { target, provider, documentModel } = fixture;
  target.parts = [{ start: 0, end: target.raw.length, font: { italic: true, bold: true } }];
  const { item, state } = fixture.select('W xx Z', 'V xx Y');
  const content = provider.content(state, item);
  assert.match(content.message, /选区内有 \d+ 处差异\n文字不一致；斜体不一致；粗体不一致/);
  assert.equal(content.all, false);
  const expected = '<p><b><i>V xx Y</i></b></p>'.repeat(2);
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
      assert.equal(provider.content({ context, items }, selection, true).comparison.length, 0);
      window.PdfSelection.selectionNotice = selection.comparison;
      assert.equal(provider.menuRequest(editor).snapshot.selection.comparison, selection.comparison);
    }
    for (const side of ['html', 'pdf']) for (const end of [1, 6]) {
      await show(0, end, side);
      const { items, selection } = opened.pop();
      assert.equal(items, fixture.locator.currentReview.items);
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
  const notice = { html: 'same', pdf: 'same', source: { index, start: 0, end: 4 }, showAll: true };
  const { items, selection } = locator.completeReview({}, notice);
  assert.equal(provider.content({ context, items }, selection, true).comparison.length, 0);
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
  const { base, locator, select, provider, window, model } = selectionFixture(
    Array.from({ length: 64 }, (_, i) => ({ text: `word${i}X`, pdf: `word${i}Y` })));
  assert.equal(base.items.length, 64);
  const overlaps = locator.overlapsDifference;
  let checks = 0;
  locator.overlapsDifference = function (...args) { checks++; return overlaps.apply(this, args); };
  const { item, state } = select('X', 'Y', 63);
  assert.equal(item.queueRange[0], 63);
  assert.ok(checks < 5, `checked ${checks} ranges`);
  window.PdfReviewProvider.sourceHover(item, model);
  const rows = provider.content(state, item).comparison;
  assert.equal(rows, window.PdfReviewProvider.comparisonRows(item));
  assert.notEqual(rows, window.PdfReviewProvider.comparisonRows(item, true));
});

test('View PDF menu and quick fix open current selections with either popup setting', async () => {
  const { window, editor, model, listeners, index, target, locator, provider } = selectionFixture([{ text: 'same', pdf: 'same' }]);
  const range = {}, opened = [];
  let action;
  model.uri = 'file:///book.html';
  editor.getSelection = () => ({ equalsRange: other => range === other });
  editor.addAction = value => { action = value; };
  editor.onDidDispose = () => {};
  editor.createDecorationsCollection = () => ({ set() {}, clear() {} });
  window.ReplacementReview.bindSuggestions = () => {};
  window.ReplacementReview.openForSelection = (id, owner, focus, request) => opened.push(request);
  listeners.get('pdf-selection-sources')({ detail: { editor, pdf: target.pdf } });
  let top = 10;
  const page = { isConnected: true, getBoundingClientRect: () => ({ left: 20, top, width: 400, height: 800 }) };
  locator.textEnabled = false;
  const notice = window.PdfSelection.selectionNotice = { source: { index, start: 0, end: 4 }, target: { index: target, start: 0, end: 4 } };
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
      window.PdfSelection.selectionNotice.source.candidateId = candidateId;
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
  window.PdfSelection.selectionNotice = null;
  assert.equal(await action.run(editor), false);
});
