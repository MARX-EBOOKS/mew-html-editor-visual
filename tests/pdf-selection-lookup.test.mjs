import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';
import { cases, readings, replay, checkReading, checkSelection } from './support/pdf-cases.mjs';

for (const name of cases.keys()) test(name + ' maps “' + readings[name][0] + '” and validates review edits', () => {
  const run = replay(name);
  checkReading(run, name);
  checkSelection(run, name);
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
