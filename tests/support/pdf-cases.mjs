import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { engine } from './pdf-harness.mjs';

const api = engine();
const fixture = async name => JSON.parse(await readFile(new URL('../fixtures/pdf-' + name + '.json', import.meta.url), 'utf8'));
const cases = new Map(Object.entries(await fixture('regressions')));
export const capturedNames = [...cases.keys()];
for (const key of ['04-233', '08-385', '32-018', '32-099', '32-188', '32-198', '32-496', '32-524', '34-170']) {
  cases.set('ME' + key, await fixture('selection-me' + key));
}
for (const page of await fixture('selection-me32-noise')) cases.set('ME32-' + page.number, page);

// Captures store layout breaks relative to each physical page. Older fixtures
// already contain document offsets. Keep the OCR intact, including newlines.
function recording(name) {
  const data = cases.get(name);
  const numbers = data.physical ?? (name === 'ME04-233' ? [255, 256]
    : name === 'ME08-385' ? [408] : data.pages.map(page => page.number));
  let raw = data.raw ?? '';
  const seam = name === 'ME32-099' ? raw.indexOf('100 52') : -1;
  if (name === 'ME32-099') assert.ok(seam > 0);
  const pages = data.raw ? data.pages ?? (seam > 0
    ? [{ number: numbers[0], start: 0, end: seam }, { number: numbers[1], start: seam, end: raw.length }]
    : [{ number: numbers[0], start: 0, end: raw.trimEnd().length }])
    : data.pages.map((page, i) => {
      const start = raw.length;
      raw += (page.raw ?? page) + '\n';
      return { number: numbers[i], start, end: raw.length - 1, breaks: page.breaks?.map(at => start + at) };
    });
  return { source: data.source, raw, pages, numbers };
}

function replay(name) {
  const pdf = {}, { source: html, raw, pages, numbers } = recording(name);
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getPdf: () => pdf, getSourcePages: () => numbers });
  const source = new api.PdfConnections(locator, html);
  const target = new api.PdfConnections(locator, { raw, sourcePages: numbers, pages: pages.map(page => ({ parts: [], ...page })) });
  locator.documents.set(pdf, new Map([['pages:' + numbers.join(','), target]]));
  locator.index = source;
  const { items } = locator.completeReview();
  return { source, target, locator, items };
}

function checkReading({ source, target, items }, name) {
  assert.ok(source.pairs.length, name + ' has no mappings');
  for (const pair of source.pairs) {
    const { parts } = pair;
    assert.equal(parts.map(p => p.html).join(''), source.raw.slice(pair.start, pair.end), name);
    assert.equal(parts.map(p => p.pdf).join(''), target.raw.slice(pair.targetStart, pair.targetEnd), name);
  }
  const edits = [];
  for (const { missing, comparison, options, sourceStart, sourceEnd } of items) {
    assert.equal(source.raw.slice(sourceStart, sourceEnd), comparison.html, name);
    if (missing) assert.equal(options[0].edits.length, 0, name);
    edits.push(...options[0].edits);
  }
  api.validateEdits(source.source, edits);
}

export const readings = {
  'ME04-099': ['sent exists', 's e n t e x i s t s'], 'ME04-483': ['4 (1848) heilige', '- 2 (1848) heilige'],
  'ME04-158': ['sagt'], 'ME04-233': ['ganz einfach'], 'ME06-292': ['Also mehr als die gesetzlichen'],
  'ME08-094': ['August'], 'ME08-385': ['das Kabinett'],
  'ME08-449': ['Protokollbuch befindliche Unterschrift', 'Pro-\ntökollbuch befindliche Unterschrift'],
  'ME08-432': ['Man verstehe', '^ * ? ye r s ^e he'], 'ME08-457': ['Roten', 'p  ^ " ^ "'],
  'ME23-109': ['14 704 000'], 'ME23-694': ['Schornsteins'],
  'ME23-702': ['Geschichte der Preise'], 'ME32-018': ['Prokesch-Osten', 'Pro-\nkesch-Osten'],
  'ME32-099': ['in Manchester'], 'ME32-144': ['Salut.'], 'ME32-159': ['Isabella II.', 'Isabella IL-'],
  'ME32-162': ['Leiden'], 'ME32-188': ['hineinzuziehen', 'hin-,\neinzuziehen'],
  'ME32-198': ['Revolutions-Agitations-', 'Revolutions-\nAgitations-'],
  'ME32-496': ['Letzten Dienstag'], 'ME32-524': ['Beste Grüße an Euch alle.'],
  'ME33-006': ['etwas'], 'ME33-027': ['französischen Sektion'], 'ME33-036': ['Smith'],
  'ME33-049': ['Verteidigung'],
  'ME38-289': ['3 auf der Höhe\n\r\n4 des „Kapitals“', '3 auf der Höhe-* des „Kapitals*'],
  'ME39-048': ['Protegé Malons', 'Protegö\nMalons'], 'ME39-083': ['2 Sevlijevo'],
  'ME39-446': ['Zugangsmöglichkeit zu', 'Zugangsgelegenheit zu'],
  'ME34-170': ['uveličenie svojich naslaždenij... gotov byl dlja vysšago naslaždenija otrečsja',
    'uvelicenie svojich naslazdenij... gotoy byl dlja vyssago naslazdenija otrecsja']
};

function checkSelection({ source, target, locator, items }, name) {
  const [word, ocr = word] = readings[name];
  const start = source.raw.indexOf(word), end = start + word.length;
  assert.ok(start >= 0, name + ' missing source phrase ' + word);
  const marks = entry => Array.from(locator.findLocations(target.pdf, [entry]))
    .flatMap(location => Array.from(location.targets, hit => [hit.pageNumber, hit.text]));
  if (name === 'ME23-694') {
    // The rest of the first footer and the next page's body intervene.
    assert.deepEqual(marks(source.entry(start, end)), [[696, 'Schorn'], [697, 'stein']], name);
    return;
  }
  const repeated = ['ME08-094', 'ME33-027'].includes(name);
  if (repeated) {
    assert.notEqual(source.raw.lastIndexOf(word), start, name);
    assert.notEqual(target.raw.lastIndexOf(ocr), target.raw.indexOf(ocr), name);
  }
  const occurrences = repeated ? ['indexOf', 'lastIndexOf'] : ['indexOf'];
  for (const find of occurrences) {
    const from = source.raw[find](word), to = from + word.length, at = target.raw[find](ocr);
    assert.ok(at >= 0, name + ' missing OCR phrase ' + ocr);
    const forward = source.range(target, from, to);
    assert.deepEqual([forward?.start, forward?.end], [at, at + ocr.length], name + ' HTML to PDF');
    const back = source.locateSource([{ index: target, start: at, end: at + ocr.length }]);
    assert.deepEqual([back.hit?.start, back.hit?.end], [from, to], name + ' PDF to HTML');
  }
  if (name === 'ME06-292') {
    // The same amount occurs on several rows. Only this row ends at the page break.
    assert.equal(source.raw.slice(end + 1, end + 20), '.........50 863 150');
    const dots = source.range(target, end + 1, end + 10);
    const amount = source.range(target, end + 10, end + 20);
    assert.deepEqual([dots?.start, dots?.end], [1163, 1163]);
    assert.deepEqual([amount?.start, amount?.end], [1163, 1173]);
    assert.equal(target.raw.slice(amount.start, amount.end), '50 863 150');
  }
  if (name === 'ME32-188' || name === 'ME32-198') {
    const inside = items.filter(item => item.sourceStart < end && item.sourceEnd >= start);
    assert.equal(inside.length, name === 'ME32-188' ? 1 : 0, name + ' unexpected compound edits');
    if (inside.length) {
      const [item] = inside;
      assert.deepEqual([item.sourceStart, item.sourceEnd, api.significantText(item.comparison.pdf)], [start + 3, start + 3, ',']);
    }
  }
  if (name === 'ME34-170') {
    assert.equal(items.some(item => item.missing), false);
    const line = items.filter(item => item.sourceStart >= start && item.sourceStart < end);
    assert.deepEqual(Array.from(line, ({ comparison: c }) => c.html + '/' + c.pdf),
      ['č/c', 'ž/z', 'v/y', 'š/s', 'ž/z', 'č/c']);
  }
  if (name === 'ME33-049') {
    const caret = items.find(item => item.sourceStart === start && item.sourceEnd === start);
    assert.ok(caret, 'insert before Verteidigung');
    assert.deepEqual(marks(caret.pdfSource), [[81, '1']]);
    assert.deepEqual(marks(source.entry(start, end)), [[81, word]]);
    const hit = source.range(target, start, start, false, undefined, true);
    assert.deepEqual([hit?.start, hit?.end], [caret.pdfRange.start, caret.pdfRange.end]);
  }
  if (name === 'ME08-385') {
    const correction = items.find(item => item.comparison.html === 'a' && item.comparison.pdf === '• A');
    assert.ok(correction, 'the bullet and capitalization share a single correction');
    const edits = correction.options[0].edits;
    assert.equal(edits.length, 1);
    assert.deepEqual([edits[0].expected, edits[0].text], ['a', '• A']);
  }
  if (name === 'ME23-702') {
    const at = target.raw.indexOf('sagt');
    assert.ok(at >= 0);
    const result = source.locateSource([{ index: target, start: at, end: at + 4 }]);
    const missing = items.find(item => item.missing && item.comparison.html.includes('sagt gleichzeitig'));
    assert.ok(missing && result.difference?.missing, 'sagt must open the missing passage');
    assert.deepEqual([result.hit.start, result.hit.end], [missing.sourceStart, missing.sourceEnd]);
  }
  if (name === 'ME32-099') {
    for (const signature of ['Moore zeichnete.', 'Dein\nK.M.']) {
      const at = source.raw.indexOf(signature);
      assert.ok(at >= 0);
      const [location] = locator.findLocations(target.pdf, [source.entry(at, at + signature.length, true)], true);
      assert.ok(location.notice?.missing);
      assert.deepEqual(Array.from(location.targets, t => [t.pageNumber, t.range.end - t.range.start]), [[124, 0]]);
    }
  }
}
export { cases, recording, replay, checkReading, checkSelection };
