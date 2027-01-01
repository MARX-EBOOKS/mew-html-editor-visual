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
  ['ME04-099', 6, 196, 0, 254],
  ['ME04-099', 1857, 1907, 1951, 2009],
  ['ME08-449', 558, 2550, 585, 2563],
  ['ME08-449', 2560, 2632, 2573, 2640],
  ['ME04-158', 65, 79, 39, 53],
  ['ME08-457', 202, 223, 235, 256],
  ['ME23-109', 5200, 5255, 8353, 8419],
  ['ME39-048', 1639, 1678, 1680, 1719],
  ['ME39-048', 2611, 2617, 2657, 2663],
]) test(name + ' recovers the matching phrase at ' + start + ' across damaged or reordered passages', () => {
  const { source, target } = replay(name);
  assert.equal(source.missingRange(target, start, end), null);
  const hit = source.range(target, start, end);
  assert.deepEqual([hit.start, hit.end], [from, to]);
  const back = source.range(target, from, to, true);
  assert.deepEqual([back.start, back.end], [start, end]);
});

for (const [name, edits] of [
  ['ME04-099', []], ['ME04-483', [['4', '- 2']]], ['ME08-449', [['o', 'ö']]],
  ['ME38-289', [['4', '*'], ['“', '*']]], ['ME39-048', [['é', 'ö']]]
]) test(name + ' selection distinguishes mapped text from a read-only omission', () => {
  const { source, target, locator, items } = replay(name), [html, pdf] = readings[name];
  const start = source.raw.indexOf(html), at = target.raw.indexOf(pdf);
  assert.ok(!items.some(item => item.missing));
  const { selection } = locator.selectionReview({ html, pdf, source: source.entry(start, start + html.length),
    target: { index: target, start: at, end: at + pdf.length } }, true);
  assert.ok(!selection.missing);
  assert.equal(selection.readOnly, !edits.length);
  assert.deepEqual(Array.from(selection.options[0].edits, e => [e.expected, e.text]), edits);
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
    const original = source.pairs.flatMap(pair => pair.parts).find(part => part.anchor === anchor);
    assert.deepEqual([original.pdf, item.comparison.pdf], [noise, '']);
    const back = source.locateSource([{ index: target, ...anchor }]);
    assert.equal(back.missing, item.comparison);
    assert.deepEqual([back.hit.start, back.hit.end], [start, item.sourceEnd]);
    assert.equal(item.options[0].edits.length, 0);
  }
});

test('ME39-048 keeps the word-ending edit separate from a wrapped or genuinely absent word', () => {
  const api = engine(), data = cases.get('ME39-048'), [page] = data.pages;
  for (const [reading, expected] of [['Protegö\nMalons', ['é', 'ö']], ['Proteg\nMalons', ['é', '']],
    ['Protegéx\nMalons', ['', 'x']], ['Protegö', ['é', 'ö']]]) {
    const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
    const source = new api.PdfConnections(locator, data.source), raw = page.raw.replace('Protegö\nMalons', reading);
    const target = new api.PdfConnections(locator, { raw: raw + '\n', sourcePages: data.physical,
      pages: [{ number: 78, start: 0, end: raw.length, parts: [], breaks: page.breaks }] });
    const { items, missing } = source.getDifferences([target]);
    const tail = items.filter(i => !i.missing && i.sourceStart >= source.raw.indexOf('Protegé Malons'));
    assert.deepEqual(Array.from(tail, i => [i.comparison.html, i.comparison.pdf]), [expected], reading);
    assert.deepEqual(Array.from(source.candidateEdits(tail[0]), e => [e.expected, e.text]), [expected]);
    assert.deepEqual(Array.from(missing, i => i.comparison.html), reading.includes('Malons') ? [] : ['Malons']);
    if (missing.length) {
      assert.equal(source.candidateEdits(missing[0]).length, 0);
      assert.deepEqual({ ...missing[0].comparison.anchor }, { start: raw.length, end: raw.length, endBias: true });
    }
  }
});
