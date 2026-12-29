import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';
import { cases, readings, replay, checkReading, checkSelection } from './support/pdf-cases.mjs';

for (const name of cases.keys()) test(name + ' maps “' + readings[name][0] + '” and validates review edits', () => {
  const run = replay(name);
  checkReading(run, name);
  checkSelection(run, name);
});

for (const [name, start, end, from, to] of [
  ['ME04-158', 65, 79, 39, 53],
  ['ME08-457', 202, 223, 235, 256],
  ['ME23-109', 5200, 5255, 8353, 8419],
]) test(name + ' recovers the matching phrase between damaged or reordered passages', () => {
  const { source, target } = replay(name);
  assert.equal(source.missingRange(target, start, end), null);
  const hit = source.range(target, start, end);
  assert.deepEqual([hit.start, hit.end], [from, to]);
  const back = source.range(target, from, to, true);
  assert.deepEqual([back.start, back.end], [start, end]);
});

test('ME06-292 only the dot leaders are missing before the intact amount', () => {
  const { source, target, items } = replay('ME06-292');
  const row = source.raw.indexOf('Also mehr als die gesetzlichen');
  const start = source.raw.indexOf('.........50 863 150', row), end = start + 9;
  assert.ok(row >= 0 && start > row);
  const item = items.find(item => item.sourceStart === start);
  assert.equal(item.comparison.html, '.........');
  assert.equal(item.sourceEnd, end);
  assert.deepEqual(Array.from(item.options[0].edits), []);
  assert.equal(source.missingRange(target, end, end + 2), null);
  const hit = source.range(target, end, end + 2);
  assert.equal(target.raw.slice(hit.start, hit.end), '50');
});

test('ME23-694 an omitted footnote label stays with its reordered PDF footnote', () => {
  const { source, target, items, locator } = replay('ME23-694');
  const start = source.raw.indexOf('(1*) Gesundheitspolizeilichen Komitees');
  const at = target.raw.indexOf('Gesundheitspohzeilichen Komitees');
  assert.ok(start >= 0 && at >= 0);
  const item = items.find(item => item.sourceStart === start && item.missing);
  assert.deepEqual({ ...item.comparison.anchor }, { start: at, end: at, endBias: false });
  const [location] = locator.findLocations(target.pdf, [item.pdfSource], true);
  assert.deepEqual(Array.from(location.targets, hit => hit.pageNumber), [696]);
});

test('real diff lookup retains inserted characters, missing tails and Unicode in both directions', () => {
  const api = engine(), locator = new api.PdfLocator();
  for (const [html, pdf] of [['work', 'works'], ['word', 'sword'], ['中文', '中间文'],
    ['a𠀀b', 'a𠀀𠀁b'], ['Alpha wrong omega', 'Alpha right omega'], ['Before lost after', 'Before after']]) {
    const source = new api.PdfConnections(locator, { raw: html });
    const target = new api.PdfConnections(locator, { raw: pdf });
    const connection = source.remember(0, html.length, target, { start: 0, end: pdf.length });
    assert.ok(connection);
    const hit = source.range(target, 0, html.length);
    assert.equal(pdf.slice(hit.start, hit.end), pdf);
    const reverse = source.range(target, 0, pdf.length, true);
    assert.equal(html.slice(reverse.start, reverse.end), html);
  }
});

test('ME32-524 keeps a damaged footnote number in one reversible replacement', () => {
  const { source, target, items } = replay('ME32-524');
  const start = source.raw.indexOf('9 „Bemerkungen für');
  assert.ok(start >= 0);
  const [item] = items.filter(row => row.sourceStart === start);
  assert.deepEqual([item.comparison.html, item.comparison.pdf], ['9', '- *']);
  const hit = source.range(target, start, start + 1);
  assert.equal(target.raw.slice(hit.start, hit.end), '- *');
  const back = source.range(target, hit.start, hit.end, true);
  assert.deepEqual([back.start, back.end], [start, start + 1]);
  assert.deepEqual(Array.from(item.options[0].edits, edit => [edit.expected, edit.text]), [['9', '- *']]);
});

test('ME08-385 isolated OCR symbols cannot replace whole phrases in the damaged footer', () => {
  const { source, target, items } = replay('ME08-385');
  for (const [phrase, noise] of [['Sir R. Peel betrieb, würde unweigerlich fehl', '^'], ['liberalen Führer unter-', '^^']]) {
    const start = source.raw.indexOf(phrase), item = items.find(row => row.sourceStart === start);
    assert.ok(item.missing && item.comparison.html.startsWith(phrase));
    const anchor = source.missingRange(target, start, item.sourceEnd);
    assert.equal(target.raw.slice(anchor.start, anchor.end), noise);
    const back = source.locateSource([{ index: target, ...anchor }]);
    assert.equal(back.missing, item.comparison);
    assert.deepEqual([back.hit.start, back.hit.end], [start, item.sourceEnd]);
    assert.equal(item.options[0].edits.length, 0);
  }
});
