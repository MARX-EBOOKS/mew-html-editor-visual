import { PdfConnections as FixtureConnections } from './support/pdf-harness.mjs';
import { DocumentModel as FixtureDocument } from './support/pdf-harness.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import { engine, locator } from './support/pdf-harness.mjs';

const source = await readFile(new URL('../public/pdfdiff/pdf-selection.js', import.meta.url), 'utf8');
const start = source.indexOf('  function queueWarm('), end = source.indexOf('  function warm(', start);
assert.ok(start >= 0 && end > start);
function scheduler(interaction = 0, edit = -Infinity) {
  const state = { now: 1000, calls: [], tasks: [], stopped: false, selecting: false, diffHighlight: true, sourceDiffHighlight: true, selectionHighlight: true,
    lastInteraction: interaction, lastEdit: edit, editIdleDelay: 350, preparationPages: new Set(), preparationTask: null,
    viewer: null, sourcePages: () => [], currentEditor: () => null, contexts: [], reviewPointer: null, visiblePages: () => [2,3], schedule() {},
    performance: { now: () => state.now }, warm: numbers => state.calls.push([...numbers]),
    setTimeout: (run, delay) => { state.tasks.push({ run, delay }); return state.tasks.length; } };
  vm.runInNewContext(source.slice(start, end), state);
  return state;
}

test('idle highlight preparation runs on the next task and coalesces pages', () => {
  const state = scheduler();
  state.queueWarm(); state.queueWarm(4); state.queueWarm(4);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].delay, 0);
  state.tasks[0].run();
  assert.deepEqual(Array.from(state.calls[0]), [4,2,3]);
});

test('a burst checks the latest source pages once when preparation runs', () => {
  const state = scheduler(), model = {}, checked = [];
  state.viewer = { pdfDocument: {} };
  state.currentEditor = () => ({ getModel: () => model });
  state.sourcePages = () => [state.page];
  state.review = { locator: { getDocumentIndex(pdf, pages) { checked.push(pages); return { model }; } } };
  for (state.page of [2, 3, 4, 4]) state.queueWarm(state.page);
  state.tasks[0].run();
  assert.deepEqual(checked, [[4]]);
  assert.deepEqual(Array.from(state.calls[0]), [2, 3, 4]);
});

test('highlight preparation retains interaction and editing idle guards', () => {
  for (const [interaction, edit, delay] of [[980,-Infinity,80],[0,900,250],[980,990,340]]) {
    const state = scheduler(interaction, edit);
    state.queueWarm(2);
    assert.equal(state.tasks[0].delay, delay);
    state.now += delay - 1; state.tasks[0].run();
    assert.equal(state.calls.length, 0, 'never prepare before idle');
    state.now++; state.tasks[1].run();
    assert.deepEqual(Array.from(state.calls[0]), [2]);
  }
});

test('stopped and fully disabled highlight preparation does not schedule work', () => {
  for (const flags of [{ stopped:true }, { diffHighlight:false, sourceDiffHighlight:false, selectionHighlight:false }]) {
    const state = Object.assign(scheduler(), flags);
    state.queueWarm(2);
    assert.equal(state.tasks.length, 0);
  }
});

test('disabled selection linkage suppresses source highlighting preparation', () => {
  const state = Object.assign(scheduler(), { diffHighlight: false, selectionHighlight: false });
  state.queueWarm(2);
  assert.equal(state.tasks.length, 0);
});

test('queued preparation stops when selection linkage is disabled', () => {
  const state = scheduler();
  state.queueWarm(2);
  state.selectionHighlight = false;
  state.tasks[0].run();
  assert.equal(state.calls.length, 0);
});

test('drag events postpone preparation until the last interaction settles', () => {
  const state = scheduler(1000);
  state.queueWarm(2);
  state.lastInteraction = state.now += 90;
  state.now += 10;
  state.tasks[0].run();
  assert.equal(state.calls.length, 0);
  assert.equal(state.tasks[1].delay, 90);
  state.now += 90;
  state.tasks[1].run();
  assert.deepEqual(Array.from(state.calls[0]), [2]);
});

test('PDF and source highlight switches persist independently and clear only PDF pointers', () => {
  const state = { diffHighlight: true, sourceDiffHighlight: true, defaultPointer: {}, diffButton: null,
    reviewPointer: null, review: { highlights: { clearHighlights() { state.cleared++; } } },
    writes: [], cleared: 0, published: [], savePreference(key, value) { state.writes.push([key, value]); },
    t: String.raw, queueWarm() {}, publishSources() { state.published.push([state.diffHighlight, state.sourceDiffHighlight]); } };
  vm.runInNewContext(`this.api = { clearReviewPointer() { cleared++; },
    ${section('    setDiffHighlight(', '    setSelectionHighlight(')}
  };`, state);
  state.api.setDiffHighlight(false, 'source');
  assert.equal(state.cleared, 0);
  assert.ok(state.defaultPointer);
  state.api.setDiffHighlight(false);
  assert.equal(state.cleared, 1);
  assert.equal(state.defaultPointer, null);
  state.api.setDiffHighlight(true, 'source');
  assert.deepEqual(state.published, [[true, false], [false, false], [false, true]]);
  assert.deepEqual(state.writes, [['sourceDiffHighlight', false], ['diffHighlight', false], ['sourceDiffHighlight', true]]);
});

function section(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end);
}
test('PDF selection chrome keeps the OCR index while content and font changes invalidate it', () => {
  const layer = { textContent: 'OCR' }, sentinel = { textContent: '' }, span = { textContent: 'word' }, div = {};
  const state = { layers: new Map(), review: { highlights: { paintHighlight() {} } }, options: { color: 'yellow' } };
  vm.runInNewContext(section('  function clearLayer(div,', '  function currentPointer('), state);
  const invalidate = records => {
    state.layers.set(div, { layer, observer: { disconnect() {} } });
    return state.clearLayer(div, records);
  };
  const change = (target, addedNodes = [], removedNodes = []) => ({ type: 'childList', target, addedNodes, removedNodes });
  assert.equal(invalidate([change(layer, [sentinel], [sentinel]),
    { type: 'attributes', attributeName: 'class', target: layer }, { type: 'attributes', target: sentinel }]), false);
  for (const record of [change(layer, [span]), change(layer, [], [span]),
    { type: 'characterData', target: { textContent: '' } }, { type: 'attributes', target: span },
    { type: 'attributes', attributeName: 'style', target: layer }])
    assert.equal(invalidate([record]), true);
});
function pointers() {
  const documentModel = new FixtureDocument({ model: { getVersionId: () => 1 } }), model = documentModel.model, editor = { document: documentModel, getModel: () => model }, pdf = {};
  const index = new FixtureConnections(locator(), { raw: 'abcdef' });
  const state = {
    candidate: (sourceStart, sourceEnd) => ({ sourceStart, sourceEnd, pdfSource: index.entry(sourceStart, sourceEnd, true) }),
    ...scheduler(), viewer: { pdfDocument: pdf }, activeEditor: editor, layers: new Map(),
    defaultPointer: null, reviewPointer: null, revision: 0, timer: null,
    currentEditor: () => editor, select() {}, contexts: [], locationSearch: null, visiblePages: () => [], layerIndex() {},
    review: { highlights: { clearHighlights() {} }, locator: { reviewLists: new Map(), editorSourceIndex: () => index,
      findLocations(pdf, entries, visibleOnly) { state.painted = entries; state.visibleOnly = visibleOnly; return []; }
    } },
    clearTimeout() {}, report() {}
  };
  vm.runInNewContext(`const api = {
    ${section('    showReviewPointer(', '    setDiffHighlight(')}
  }; this.api = api;
  ${section('  function currentPointer(', '  function resetPdf(')}
  ${section('  function schedule(', '  function attachEditor(')}
  ${section('  function publishSources(', '  attachEditor(currentEditor()')}
  this.refreshReviewPointer = () => paintPages(revision);
  ${section('  async function refresh(run)', '\n})().catch')}`, state);
  return state;
}

test('default highlights cache populated and empty pointers before deferred refresh', async () => {
  for (const empty of [false, true]) {
    const state = pointers(), items = empty ? [] : [state.candidate(0, 1)];
    state.api.showReviewPointer(state.activeEditor, items, items);
    assert.equal(state.tasks.length, 1, 'publication must not synchronously re-enter refresh');
    assert.equal(state.defaultPointer.entries.length, items.length);
    await state.tasks[0].run();
    assert.equal(state.tasks.length, 1, 'unchanged publication must not keep scheduling itself');
  }
});

test('source edits retain painted PDF markers until fresh differences arrive', async () => {
  const state = pointers(), editor = state.activeEditor;
  state.api.showReviewPointer(editor, [state.candidate(0, 1)], 'before');
  await state.refreshReviewPointer();
  let clears = 0;
  state.review.highlights.clearHighlights = () => clears++;
  editor.getModel().getVersionId = () => 2;
  state.painted = null;
  state.api.clearReviewPointer(editor);
  await state.refreshReviewPointer();
  assert.equal(clears, 0);
  assert.equal(state.painted, null, 'never resolve stale source offsets');
  state.api.showReviewPointer(editor, [], 'after');
  await state.refreshReviewPointer();
  assert.equal(state.painted.length, 0);
  assert.equal(clears, 1);
});

test('PDF review keeps default differences visible alongside the selected difference', async () => {
  const state = pointers();
  state.api.showReviewPointer(state.activeEditor, [state.candidate(0, 1)], 'default');
  const fallback = state.defaultPointer;
  state.api.showReviewPointer(state.activeEditor, [state.candidate(3, 5)]);
  state.contexts = state.reviewPointer.entries;
  assert.equal(state.contexts[0].text, 'de');
  await state.refreshReviewPointer();
  assert.equal(state.painted[0].text, 'a');
  assert.equal(state.visibleOnly, true);
  assert.equal(state.defaultPointer, fallback);
  state.api.clearReviewPointer(state.activeEditor);
  await state.refreshReviewPointer();
  assert.equal(state.painted[0].text, 'a');
  assert.equal(state.visibleOnly, true, 'default pointers must not wait for offscreen pages');
  state.viewer = { pdfDocument: {} };
  await state.refreshReviewPointer();
  assert.equal(state.defaultPointer, null, 'a pointer for the previous PDF must be discarded');
  assert.equal(state.reviewPointer, null);
});

test('only the active PDF difference loses its blue marker, even within one pattern group', async () => {
  const state = pointers(), items = [state.candidate(0, 1), state.candidate(3, 5)];
  state.visiblePages = () => [1];
  state.viewer.getPageView = () => ({ div: {} });
  state.options = {};
  state.review.highlights.paintHighlight = () => {};
  state.review.locator.findLocations = (_, entries) => entries.map(entry => ({
    targets: [{ pageNumber: 1, source: { ...entry, candidateId: entry.start + ':' + entry.end } }]
  }));
  state.nativeBoxes = (_, queries, targets) => ({ boxes: state.markers = Array.from(targets, t => t.source.candidateId) });
  state.api.showReviewPointer(state.activeEditor, items, items);
  state.contexts = state.defaultPointer.entries;
  for (const [active, other] of [['0:1', '3:5'], ['3:5', '0:1']]) {
    state.api.showReviewPointer(state.activeEditor, items, undefined, { id: active });
    await state.refreshReviewPointer();
    assert.deepEqual(state.markers, [other]);
  }
  for (const [end, expected] of [[4, ['3:5']], [5, []]]) {
    state.api.showReviewPointer(state.activeEditor, items, undefined, { selection: true, sourceStart: 0, sourceEnd: end });
    await state.refreshReviewPointer();
    assert.deepEqual(state.markers, expected, 'only fully enclosed differences lose their markers');
  }
  state.api.clearReviewPointer(state.activeEditor);
  await state.refreshReviewPointer();
  assert.deepEqual(state.markers, ['0:1', '3:5']);
});

test('visible-only pointers return available locations without extracting the volume', async () => {
  const pdf = {}, diff = locator({}, { getVisiblePages: () => [] });
  let reads = 0;
  diff.indexDocument = async () => { reads++; return null; };
  const entries = [{ text: 'offscreen passage', before: '', after: '' }];
  const locations = diff.findLocations(pdf, entries, true);
  assert.ok(Array.isArray(locations), 'painting visible pointers stays synchronous');
  assert.equal(locations[0].targets.length, 0);
  assert.equal(reads, 0);
  await diff.findLocations(pdf, entries);
  assert.equal(reads, 1, 'explicit searches retain full-document fallback');
  diff.getDocumentIndex = () => ({ locate() { throw new Error('visible-only lookup searched offscreen text'); } });
  assert.equal(diff.findLocations(pdf, entries, true)[0].targets.length, 0,
    'an already indexed volume must not redirect a default highlight');
});

test('a diff mark checks the visible page first while an ordinary selection can navigate', async () => {
  for (const marked of [true, false]) {
    const state = {
      selectionHighlight: true, contexts: [{ marked }], viewer: { currentPageNumber: 2, pdfDocument: {}, getPageView: () => null,
        scrollPageIntoView: () => { state.jumps++; } },
      stopped: false, revision: 1, locationSearch: null, positioned: false, scrolled: false, jumps: 0, defaultPointer: null,
      report() {}, publishSources() {}, publishDifferences() {}, visiblePages: () => [], review: { highlights: { clearHighlights() {} } },
      findLocations(pdf, entries, visibleOnly) {
        state.visibleOnly = visibleOnly;
        return [{ targets: [{ pageNumber: marked ? 2 : 5 }] }];
      }
    };
    state.review.locator = state;
    vm.runInNewContext(section('  async function refresh(run)', '\n})().catch'), state);
    await state.refresh(1);
    assert.equal(state.visibleOnly, marked);
    assert.equal(state.jumps, marked ? 0 : 1);
  }
});

test('repainting a selection reuses its page groups and visits each visible page once', async () => {
  const state = pointers(), target = { pageNumber: 1, difference: { html: 'X', pdf: 'Y' } };
  let lookups = 0, reads = 0, pages = 0, layers = 0;
  const groups = [];
  Object.assign(state, {
    contexts: [{ marked: false }], positioned: true, visiblePages: () => [1, 2], options: {},
    publishSources() {}, publishDifferences() {}, paint() {}, layerIndex() { layers++; },
    nativeBoxes(div, queries, targets, markers) { if (!markers) groups.push(targets); return { count: targets?.length || 0 }; },
    report(status, detail) { state.result = detail; }
  });
  state.viewer.getPageView = () => { pages++; return { div: {} }; };
  state.api.showReviewPointer(state.activeEditor, [state.candidate(1, 2)], 'default');
  state.review.highlights.paintHighlight = () => {};
  state.review.locator.findLocations = (_, entries, visibleOnly) => {
    if (visibleOnly) return [{ targets: [target] }];
    lookups++;
    return [{ get targets() { reads++; return [target]; } }];
  };
  await state.refresh(state.revision);
  await state.refresh(state.revision);
  assert.deepEqual([lookups, reads, pages, layers], [1, 1, 4, 4]);
  assert.equal(groups[0], groups[2]);
  assert.equal(state.result.matches, 1);
  assert.equal(state.result.differences[0].pdf, 'Y');
});

test('highlight preparation and visible-page lookup tolerate an unattached PDF', () => {
  for (const viewer of [null, { pdfDocument: null }]) {
    const state = Object.assign(pointers(), { viewer });
    vm.runInNewContext(section('  function visiblePages(', '  function layerIndex(')
      + section('  function warm(', '  function publishSources('), state);
    assert.equal(state.visiblePages().length, 0);
    assert.doesNotThrow(() => state.warm());
    assert.doesNotThrow(() => state.warm([1]));
    state.api.showReviewPointer(state.activeEditor, [state.candidate(0, 1)]);
    assert.equal(state.tasks.length, 0, 'an editor without a PDF must not start pointer mapping');
  }
});

test('empty source ranges remain collapsed across tags and at document boundaries', () => {
  const index = new FixtureConnections(locator(), '<p>one</p><p>two</p>');
  const documentModel = new FixtureDocument({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } }), model = documentModel.model;
  for (let at = 0; at <= index.raw.length; at++) {
    const range = documentModel.rangeAt(index.starts[at] ?? index.source.length,
      index.starts[at] ?? index.source.length);
    assert.equal(range.startColumn, range.endColumn);
  }
  const range = documentModel.rangeAt(index.starts[4] ?? index.source.length,
    (7 > 4 ? index.ends[(7) - 1] : index.starts[4]) ?? index.source.length);
  assert.equal(range.startColumn, 14);
  assert.equal(range.endColumn, 17);
});
