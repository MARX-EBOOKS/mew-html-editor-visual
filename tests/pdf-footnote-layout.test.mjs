import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './support/pdf-harness.mjs';

const api = engine();

test('ME39-465 keeps a shared line opening before a damaged title in both directions', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const head = 'Nehmen Sie meine aufrichtigen Grüße entgegen.\nIhr\nF. Engels\n';
  const tail = 'Aus dem Bulgarischen.\n1 Siehe vorl. Band, S.453\n';
  const source = new api.PdfConnections(locator, head + 'Nach: „Социалистъ“ Nr. 54 und 55\nvom 19. April 1895.\n' + tail);
  const raw = head + 'Nach: „ConHauHCTT." Nr. 54 und 55\nvom 19. A p n ! \' 8 9 5 -\n' + tail + '30 Marx/Engels, Werke, Bd. 39\n';
  const target = new api.PdfConnections(locator, { raw, sourcePages: [499], pages: [{ number: 499, start: 0,
    end: raw.length - 1, breaks: [head.length, raw.indexOf(tail), raw.indexOf('1 Siehe')], parts: [] }] });
  const { items } = source.getDifferences([target]);
  const start = head.length, end = start + 'Nach: „'.length;
  for (const reverse of [false, true]) {
    const hit = source.range(target, start, end, reverse);
    assert.deepEqual([hit.start, hit.end, hit.approximate], [start, end, false]);
  }
  assert.equal(source.missingRange(target, start, end), null);
  const title = items.find(i => i.sourceStart === end);
  assert.deepEqual(Array.from(source.candidateEdits(title), e => [e.expected, e.text]), [['Социалистъ', 'ConHauHCTT.']]);
  assert.ok(items.some(i => i.missing && i.comparison.html.trim() === 'ril 1895.'));
});

test('ME36-429 aligns the numbered title across the layout break and skips the repeated running head', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const header = '226 • Engels an Edward R.Pease • 27. Januar 1886 429\n';
  const title = '226\nEngels an Edward R. Pease', printed = '226\nEngels an Edward R.Pease';
  const tail = '\n(Entwurf)\n[London] 27. Jan. 86\nWerter Herr,\nIn Beantwortung Ihres freundlichen Schreibens von gestern muß ich Ihnen leider mitteilen,';
  const source = new api.PdfConnections(locator, { raw: '\n' + title + '\nin London ' + tail });
  const raw = header + printed + '\nin London15551' + tail;
  const target = new api.PdfConnections(locator, { raw, sourcePages: [459],
    pages: [{ number: 459, start: 0, end: raw.length, breaks: [header.length + 4, raw.indexOf('[London]')], parts: [] }] });
  const { items } = source.getDifferences([target]);
  assert.deepEqual(Array.from(items, i => [i.comparison.html, i.comparison.pdf]), [['', '15551']]);
  const hit = source.range(target, 1, 1 + title.length);
  assert.deepEqual([hit.start, hit.end], [header.length, header.length + printed.length]);
  const back = source.range(target, hit.start, hit.end, true);
  assert.deepEqual([back.start, back.end], [1, 1 + title.length]);
  assert.equal(source.range(target, 0, 3, true), null);
});

test('ME36-197 keeps repeated footnotes aligned across page-range dashes', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const body = 'anstatt ihn auf einen einzigen zu konzen-\n';
  const note = ' siehe Band 23 unserer Ausgabe, S.';
  const source = new api.PdfConnections(locator, { raw: body + `2${note}617–625\n3${note}205–208\n4${note}335–340` });
  const raw = body + `2${note} 617-625 - 3${note} 205 - 2 0 8 -\n4${note} 335-340\n`;
  const target = new api.PdfConnections(locator, { raw, sourcePages: [227],
    pages: [{ number: 227, start: 0, end: raw.length - 1, breaks: [body.length], parts: [] }] });
  const { items, missing } = source.getDifferences([target]);
  assert.equal(missing.length, 0);
  assert.deepEqual(Array.from(items, ({ comparison: c }) => [c.html, c.pdf]), [['–', '-'], ['–', ' - '], ['–', '-']]);
});

test('detached punctuation does not split a word or hide a missing passage', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const body = 'Hier endet der vorherige Absatz.\n';
  const raw = body + 'X ,Neae Rheinische Zeitung\n';
  const target = new api.PdfConnections(locator, { raw, sourcePages: [1],
    pages: [{ number: 1, start: 0, end: raw.length, breaks: [body.length], parts: [] }] });
  for (const prefix of ['Alt „', 'Eine lange fehlende Passage „']) {
    const source = new api.PdfConnections(locator, { raw: body + prefix + 'Neue Rheinische Zeitung' });
    const { items, missing } = source.getDifferences([target]);
    assert.deepEqual(Array.from(missing, item => item.comparison.html), prefix === 'Alt „' ? [] : [prefix]);
    if (!missing.length) assert.equal(items[0].comparison.pdf, 'X');
  }
});

test('ME36-055 keeps the damaged footnote prefix separate from the body reference', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const body = 'dürfte heute kaum mehr ein Gemüt irgendwie erregen.';
  const html = '<p>' + body + '“<a id="A81"></a></p>\r\n<aside>\r\n'
    + '<p><a id="F7" href="#ZF7">7</a> ‚<i>Neue Rheinische Zeitung</i>‘</p>\r\n</aside>';
  const source = new api.PdfConnections(locator, html);
  const raw = body + '"[811\n' + "' ,Neae Rheinische Zeitung'\n";
  const target = new api.PdfConnections(locator, { raw, sourcePages: [85],
    pages: [{ number: 85, start: 0, end: raw.length, breaks: [raw.indexOf("'")], parts: [] }] });
  const { items, missing } = source.getDifferences([target]);
  assert.equal(missing.length, 0);
  const start = source.raw.indexOf('7 ‚Neue'), end = start + '7 ‚Neue'.length;
  assert.deepEqual(Array.from(items.filter(i => i.sourceStart >= start), i => [i.comparison.html, i.comparison.pdf]),
    [['7', "'"], ['‚', ','], ['u', 'a']]);
  const hit = source.range(target, start, end);
  assert.equal(raw.slice(hit.start, hit.end), "' ,Neae");
  const back = source.range(target, hit.start, hit.end, true);
  assert.deepEqual([back.start, back.end], [start, end]);
});

test('ME36-019 separates the attached reference from the OCR error before a layout break', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const title = '12\nEngels an Achille Loria\nin Mantua';
  const body = '[London, Ende April 1883]\nProf. Achille Loria.\nSehr geehrter Herr,';
  const html = '<h1>' + title + '<a id="A271"></a><br><b>(Entwurf)</b></h1>\r\n<p>' + body + '</p>';
  const source = new api.PdfConnections(locator, html);
  const raw = title + '1271\n(Entwarf)\n' + body + '\n2*\n';
  const target = new api.PdfConnections(locator, { raw, sourcePages: [49],
    pages: [{ number: 49, start: 0, end: raw.length, breaks: [raw.indexOf(body)], parts: [] }] });
  const shared = source.getDifferences([target]);
  const { items } = source.reviewCandidates(shared);
  assert.deepEqual(Array.from(items, item => [item.comparison.html, item.comparison.pdf]),
    [['', '1271'], ['u', 'a']]);
  assert.equal(shared.missing.length, 0);
  const start = source.raw.indexOf('(Entwurf)'), end = start + 9;
  const hit = source.range(target, start, end);
  assert.equal(raw.slice(hit.start, hit.end), '(Entwarf)');
  const back = source.locateSource([{ index: target, start: hit.start, end: hit.end }]);
  assert.deepEqual([back.hit.start, back.hit.end], [start, end]);
  assert.equal(api.applyTextEdits(html, items[1].options[0].edits), html.replace('Entwurf', 'Entwarf'));
});

test('an unrelated line between two mapped blocks stays read-only', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const head = 'Eine längere Überschrift ohne Ziffern', tail = 'Hier beginnt der erste vollständige Absatz.';
  const source = new api.PdfConnections(locator, head + '\n(Entwurf)\n' + tail);
  const raw = head + '1271\n(Anhang)\n' + tail + '\n2*\n';
  const target = new api.PdfConnections(locator, { raw, sourcePages: [1],
    pages: [{ number: 1, start: 0, end: raw.length, breaks: [raw.indexOf(tail)], parts: [] }] });
  const shared = source.getDifferences([target]);
  const { items } = source.reviewCandidates(shared);
  const missing = items.find(item => item.missing && item.comparison.html.includes('Entwurf'));
  assert.ok(missing);
  assert.equal(missing.options[0].edits.length, 0);
});

test('ME34-401 maps the footnote across a bracket error even when its last word recurs', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const body = 'Charakter als Klassenkampf der Industriearbeiter gegen die Bourgeoisie vertiefte. Ferner wird ihm vorgeworfen seine Zurückweisung der bürgerlichen Demokratie.';
  const first = 'Schweitzer war ein großer Lump, aber ein sehr talentvoller Kopf. ';
  const rest = 'bestand grade darin, daß er den ursprünglichen engen Lassalleanismus durchbrach. So hat er doch das Verdienst, den Gesichtskreis erweitert zu haben.';
  const source = new api.PdfConnections(locator, { raw: body + '\n' + first + '<Sein Verdienst ' + rest });
  const page = first + '(Sein Verdienst\n26 Marx/Engels, Werke, Bd. 34\n', raw = page + body + '\n' + rest;
  const target = new api.PdfConnections(locator, { raw, sourcePages: [433, 434], pages: [
    { number: 433, start: 0, end: page.length - 1, parts: [] },
    { number: 434, start: page.length, end: raw.length, breaks: [page.length + body.length + 1], parts: [] }
  ] });
  const { items } = source.getDifferences([target]);
  assert.equal(items.length, 1);
  assert.equal(items[0].comparison.html, '<');
  assert.equal(items[0].comparison.pdf, '(');
  const text = 'Sein Verdienst', start = source.raw.indexOf(text), end = start + text.length;
  const hit = source.range(target, start, end);
  assert.equal(raw.slice(hit.start, hit.end), text);
  const reverse = source.range(target, hit.start, hit.end, true);
  assert.deepEqual([reverse.start, reverse.end], [start, end]);
});
const item = (str, x, baseline, height = 7.5, width = str.length * 4) => ({
  str, width, height, hasEOL: false, transform: [7.425, 0, 0, height, x, baseline]
});
const superscript = (str, x, baseline) => item(str, x, baseline, 4.875, 2.413125);
const space = (x, baseline, width = 3) => item(' ', x, baseline, 0, width);

test('ME33-156 keeps raised numbers and zero-height spaces in reading order', async () => {
  const y = 89.04, raised = 92.438;
  const items = [
    ...Array.from({ length: 40 }, (_, i) => item('Text', 44, 590 - i * 12, 9.5)),
    superscript('1', 44, 90.728), space(46, 90.728), item('nächsten', 50, y), space(70, y),
    item('Montag', 78, y), space(97, y), item('-', 104, y), space(106, y),
    superscript('2', 110, raised), space(113, raised), item('gerade -', 116, y), space(141, y),
    superscript('3', 144, raised), space(147, raised), item('ganz entschieden -', 149, y), space(208, y),
    superscript('4', 210, raised), space(212, raised), item('allen Ernstes -', 215, y), space(261, y),
    superscript('5', 263, raised), space(266, raised), item('so in der maschinen-', 269, y),
    item('geschriebenen Abschrift', 44, 79.68)
  ];
  const { raw, parts } = await api.readPageText({ getTextContent: () => ({ items }) });
  assert.equal(raw.slice(raw.indexOf('1')).replace(/ +/g, ' '), '1 nächsten Montag - 2 gerade - 3 ganz entschieden - 4 allen Ernstes - 5 so in der maschinen-\ngeschriebenen Abschrift');
  for (const { item, start, end } of parts) assert.equal(raw.slice(start, end), item.str);
});

test('ME33 PDF 347 keeps the raised fragment separate from the line below', async () => {
  const items = [item('w', 48, 193.44), item('pas .', 34.8, 188.4, 9.7)];
  const { raw } = await api.readPageText({ getTextContent: () => ({ items }) });
  assert.equal(raw, 'w\npas .');
});

test('ME33-332 extends an anchor inside ß back to a split OCR label', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const body = 'Und in dieser Weise wächst überall eine politische Bewegung hervor.\n';
  const note = 'Gruß und Brüderlichkeit', next = 'Bemerkungen zur politischen Bewegung';
  const source = new api.PdfConnections(locator, body + '(14) ' + note + '\n(15) ' + next);
  const raw = body + '1 1 ' + note + ' - 1 5 ' + next;
  const page = new api.PdfConnections(locator, { raw, sourcePages: [368],
    pages: [{ start: 0, end: raw.length, breaks: [body.length], parts: [] }] });
  const { items } = source.getDifferences([page]);
  assert.ok(!items.some(item => item.missing));
  // Decision 30: retain punctuation and spacing inside the OCR change.
  assert.ok(items.some(({ comparison }) => comparison.html === '4)' && comparison.pdf === ' 1'));
  const start = source.raw.indexOf(note), end = start + note.length;
  const hit = source.range(page, start, end);
  assert.equal(raw.slice(hit.start, hit.end), note);
  const back = source.range(page, hit.start, hit.end, true);
  assert.deepEqual([back.start, back.end], [start, end]);
});

const longInsertion = 'extra'.repeat(60);
for (const extra of ['1231', 'abcd', '****', '[23]', 'additional text longer than the previous fragment limit', longInsertion])
for (const leading of [true, false]) test(`ME33-027 keeps the ${leading ? 'first' : 'last'} word aligned around ${extra === longInsertion ? 'a long insertion' : extra}`, () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const name = 'W[illiams]', rest = 'have declared „they should seize upon these first spoils of war';
  const html = leading ? name + '<a id="A23"></a> ' + rest : rest + ' ' + name;
  const source = new api.PdfConnections(locator, '<p>' + html + '</p>');
  const raw = leading ? name + extra + ' ' + rest : rest + ' ' + extra + name;
  const page = new api.PdfConnections(locator, { raw, sourcePages: [59], parts: [],
    pages: [{ start: 0, end: raw.length, breaks: [0] }] });
  source.getDifferences([page]);
  const start = source.raw.indexOf(name);
  assert.equal(source.missingRange(page, start, start + name.length), null);
  const hit = source.range(page, start, start + name.length);
  // Forward selection includes insertions touching the end of the selected text.
  assert.equal(raw.slice(hit.start, hit.end), leading ? name + extra : extra + name);
  const at = raw.indexOf(name);
  const reverse = source.range(page, at, at + name.length, true);
  assert.equal(source.raw.slice(reverse.start, reverse.end), name);
  const items = source.candidates([page]);
  assert.equal(items.length, 1);
  const { comparison, pdfRange } = items[0];
  assert.deepEqual([comparison.html, comparison.pdf], ['', extra]);
  assert.equal(raw.slice(pdfRange.start, pdfRange.end), extra);
});

test('a short note needs an unambiguous free span, independent of its label', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const main = 'Hier beginnt der erste vollständige Absatz.';
  for (const [notes, expected] of [[['‡ ab'], 'ab'], [['‡ ab', 'Q ab'], null], [['‡ abc'], null]]) {
    const source = new api.PdfConnections(locator, main + '\n* ab');
    const raw = [main, ...notes].join('\n');
    const target = new api.PdfConnections(locator, { raw, sourcePages: [1],
      pages: [{ start: 0, end: raw.length, breaks: [main.length + 1] }] });
    source.connect([target]);
    const start = source.raw.indexOf('ab'), hit = source.range(target, start, start + 2);
    assert.equal(hit && raw.slice(hit.start, hit.end), expected, notes.join(', '));
  }
});

test('unmapped passages retry selection search without reusing occupied PDF text', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const left = 'Der erste Absatz endet mit diesem Satz.\n', note = '1 soweit';
  const right = '\nDer nächste Absatz enthält einen Fehler.';
  const extra = ' Additional PDF text separating the note from the next paragraph.';
  for (const [prefix, suffix, missing] of [['', right, false], ['', '', false], [left + note + '\n', right, true]]) {
    const source = new api.PdfConnections(locator, prefix + left + note + suffix);
    const raw = prefix + left + (missing ? '' : note) + extra + right;
    const start = prefix.length + left.length, end = start + note.length;
    const page = new api.PdfConnections(locator, { raw, sourcePages: [1], parts: [],
      pages: [{ start: 0, end: raw.length, breaks: [left.length, missing ? start : end] }] });
    const selected = page.search(source.entry(start, end));
    assert.equal(selected.start, left.length);
    source.getDifferences([page]);
    if (missing) {
      assert.ok(!source.pairs.some(pair => pair.start <= start && pair.end >= end));
      assert.ok(source.missingRange(page, start, end));
    } else {
      const hit = source.range(page, start, end);
      assert.deepEqual([hit.start, hit.end], [selected.start, selected.end]);
      assert.equal(source.missingRange(page, start, end), null);
    }
  }
});

test('ME33-014 maps the first note before a later anchor on the same PDF line', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const body = 'Jedenfalls ist nichts in den Weg gekommen.\nSalut.\nDein\nK.M.\n';
  const notes = ['1 soweit', '2 „Über den Krieg – I“', '3 nebenbei bemerkt', '4 Bedingungen',
    '5 meinem ersten Brief an ihn', '6 Verabschiedung', '7 fortzufahren', '8 Hauswirt', '9 Besitz'];
  const source = new api.PdfConnections(locator, body + notes.map(note => `<p>${note}</p>`).join('\n'));
  const raw = body + notes.join(' - ').replace(' – I“', '-1"');
  const page = new api.PdfConnections(locator, { raw, sourcePages: [46], parts: [],
    pages: [{ start: 0, end: raw.length, breaks: [body.length] }] });
  source.getDifferences([page]);
  const start = source.raw.indexOf(notes[0]), end = start + notes[0].length;
  assert.equal(source.missingRange(page, start, end), null);
  const hit = source.range(page, start, end);
  assert.equal(raw.slice(hit.start, hit.end), notes[0]);
  const reverse = source.range(page, hit.start, hit.end, true);
  assert.equal(source.raw.slice(reverse.start, reverse.end), notes[0]);
});

test('ME33-036 keeps character edits in a note sharing its PDF line with Smith', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const main = 'ich warte noch ein paar Tage, bis ich dem Kerl7 schreibe.';
  const note = '6 siehe vorl. Band, S. 14 und 17', ocr = "' «iehe vorl. Band\", S. 14 und 17";
  const source = new api.PdfConnections(locator, [main, note, '7 Smith'].join('\n'));
  const raw = main + '\n' + ocr + " - ' Smith\n";
  const page = new api.PdfConnections(locator, { raw, sourcePages: [68], parts: [],
    pages: [{ start: 0, end: raw.length, breaks: [main.length + 1] }] });
  const { items } = source.getDifferences([page]);
  assert.ok(!items.some(item => item.missing));
  for (const [html, pdf] of [[note, ocr], ['siehe', '«iehe'], ['Smith', 'Smith']]) {
    const start = source.raw.indexOf(html), end = start + html.length, hit = source.range(page, start, end);
    assert.equal(raw.slice(hit?.start, hit?.end), pdf);
    const back = source.range(page, hit.start, hit.end, true);
    assert.deepEqual([back?.start, back?.end], [start, end]);
  }
  assert.ok(items.some(({ comparison }) => comparison.html === 's' && comparison.pdf === '«'));
  assert.ok(items.some(({ comparison }) => comparison.html === '' && comparison.pdf === '"'));
});

test('a changed word can align without an exact word, but tied or unrelated readings stay missing', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const main = 'Hier beginnt der erste vollständige Absatz.\n';
  for (const [reading, missing] of [['‡ Lescn', false], ['‡ Lescn\nQ Lescn', true], ['‡ Haus', true]]) {
    const source = new api.PdfConnections(locator, main + '* Lesen'), raw = main + reading;
    const page = new api.PdfConnections(locator, { raw, sourcePages: [1], parts: [],
      pages: [{ start: 0, end: raw.length, breaks: [main.length] }] });
    const { items } = source.getDifferences([page]);
    assert.equal(items.some(item => item.missing), missing, reading);
    if (!missing) assert.ok(items.some(({ comparison }) => comparison.html === 'e' && comparison.pdf === 'c'));
  }
});

test('ME33-006 keeps footnote 16 aligned after a wrapped footnote with an OCR number error', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator,
    '12 Gebrauchswert, daher\n13 Nicolas Léon Thiéblin\n14 in einer Droschke\n15 soweit\n16 etwas\n17 obendrein');
  const raw = '12 Gebrauchswert, daher - 13 Nicolas Leon Thieblin - 1 4 in einer Dr-osehke - 1 6 so-\nweit - 16 etwas - 1 7 obendrein';
  const page = new api.PdfConnections(locator, { raw, sourcePages: [38], parts: [],
    pages: [{ start: 0, end: raw.length, breaks: [0] }] });
  source.getDifferences([page]);
  for (const [html, pdf] of [['Léon Thiéblin', 'Leon Thieblin'], ['Droschke', 'Dr-osehke'],
    ['soweit', 'so-\nweit'], ['16 etwas', '16 etwas'], ['etwas', 'etwas']]) {
    const at = source.raw.indexOf(html), end = at + html.length;
    assert.equal(source.missingRange(page, at, end), null, html);
    const hit = source.range(page, at, end);
    assert.equal(raw.slice(hit?.start, hit?.end), pdf, html);
    if (html === pdf) assert.equal(hit.approximate, false);
  }
});

test('a cross-page PDF selection uses the connection prepared for OCR review', async () => {
  const numbers = [1, 2];
  const text = ['Der erste Absatz endet mit diesem Satz.', 'Der nächste Absatz enthält einen Fehier.'];
  const pdf = { getPage: async number => ({
    getTextContent: async () => ({ items: [{ ...item(text[number - 1], 20, 120), hasEOL: true }] })
  }) };
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) }, getPdf: () => pdf,
    getSourcePages: () => numbers, isCurrent: () => true, waitForIdle: async () => {} });
  const source = new api.PdfConnections(locator, text.join('\n').replace('Fehier', 'Fehler'));
  const full = await locator.indexDocument(pdf, numbers);
  const layers = full.pages.map(page => new api.PdfConnections(locator, {
    raw: full.raw.slice(page.start, page.end), layer: { closest: () => ({ dataset: { pageNumber: page.number } }) }
  }));
  const review = source.getDifferences(layers);
  assert.ok(review.items.some(item => item.comparison.html === 'l' && item.comparison.pdf === 'i' && !item.missing));
  const chunks = layers.map(index => ({ index, start: 0, end: index.raw.length }));
  const { hit, difference } = source.locateSource(chunks);
  assert.deepEqual([hit?.start, hit?.end], [0, source.raw.length]);
  assert.ok(review.connections.includes(hit.connection) && hit.connection.target === full);
  assert.match(difference.html, /Fehler/);
  assert.match(difference.pdf, /Fehier/);
});

for (const { name, items, expected } of [
  {
    name: 'ME04-472',
    items: [
      superscript('1', 109, 68.018), space(111, 68.018), item('(1848,1872,1883)', 114, 64.62),
      space(167, 64.62), item('eingefügt: denn -', 176, 64.62), space(231, 64.62),
      superscript('2', 234, 68.018), space(236, 68.018), item('(1848,1872,1883)', 239, 64.62),
      space(293, 64.62), item('bisherige Privatsicherheit', 303, 64.62)
    ],
    expected: '1 (1848,1872,1883) eingefügt: denn - 2 (1848,1872,1883) bisherige Privatsicherheit'
  },
  {
    name: 'ME04-474',
    items: [
      superscript('1', 109, 77.018), item('(1848, 1872)', 114, 73.62),
      item('weggezogen -', 163, 73.62), superscript('2', 208, 77.018),
      item('(1848, 1872)', 214, 73.62), item('ihre -', 259, 73.62),
      superscript('3', 281, 77.018), item('(1888)', 287, 73.62),
      item('sektiererischen -', 312, 73.62), superscript('4', 370, 77.018),
      item('(1848, 1872, 1883)', 375, 73.62), item('einerseits sie', 101, 63.36)
    ],
    expected: '1 (1848, 1872)weggezogen -2 (1848, 1872)ihre -3 (1888)sektiererischen -4 (1848, 1872, 1883)\neinerseits sie'
  },
  {
    name: 'ME04-475',
    items: [
      superscript('1', 36, 74.498), item('(1872,1883)', 39, 71.1),
      item('dem-', 85, 71.1), superscript('2', 100, 74.498),
      item('(1848,1872,1883)', 102, 71.1), item('eingefügt: die-', 175, 71.1),
      superscript('3', 221, 74.498), item('(1888)', 223, 71.1),
      item('Mehrheit-*(1888)', 257, 71.1), item('Minderheit', 24, 61.92)
    ],
    expected: '1(1872,1883)dem-2(1848,1872,1883)eingefügt: die-3(1888)Mehrheit-*(1888)\nMinderheit'
  }
]) test(`${name} keeps superscript note numbers inside their visual line`, async () => {
  const page = { getTextContent: async () => ({ items }) };
  const lines = (await api.readPageText(page)).raw.split('\n').map(line => line.replace(/\s+/g, ''));
  assert.deepEqual(lines, expected.split('\n').map(line => line.replace(/\s+/g, '')));
});

test('a footnote after a page turn keeps the split body word in one connection', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const left = 'Die Arbeits-', right = 'zeit bestimmt den Wert der Ware.';
  const note = 'Diese Anmerkung steht am unteren Rand der Seite.';
  const source = new api.PdfConnections(locator, `<p>${note}</p><p>Die Arbeits${right}</p>`);
  const raw = `${left}\n${right}\n${note}\n`;
  const target = new api.PdfConnections(locator, { raw, sourcePages: [1, 2], pages: [
    { number: 1, start: 0, end: left.length, parts: [] },
    { number: 2, start: left.length + 1, end: raw.length - 1, breaks: [raw.indexOf(note)], parts: [] }
  ] });
  source.getDifferences([target]);
  const start = source.raw.indexOf('Arbeitszeit'), end = start + 'Arbeitszeit'.length;
  const hit = source.range(target, start, end);
  assert.equal(raw.slice(hit.start, hit.end), 'Arbeits-\nzeit');
  assert.ok(hit.connection && hit.connection.targetEnd <= raw.indexOf(note));
  const reverse = source.range(target, hit.start, hit.end, true);
  assert.equal(reverse.connection, hit.connection);
  assert.deepEqual([reverse.start, reverse.end], [start, end]);
});

test('ME23 footnotes follow their text through page and layout breaks', async () => {
  const rows = [
    [
      ['Die Preise der Waren richten sich nach ihrer Arbeitszeit.50', 200, 9],
      ['52 Die Frage, warum das Geld nicht unmittelbar die Arbeitszeit selbst repräsentiert,', 170, 8],
      ['und warum Privatarbeit nicht unmittelbar gesellschaftlich sein kann, endet mit Schorn-', 159, 8],
      ['Gesundheitspohzeilichen Komitees', 135, 7],
    ],
    [
      ['Die Arbeiter in Kohlen- und anderen Bergwerken wohnen neben der Grube.', 202, 9],
      ['Sie arbeiten für den Pächter oder Eigentümer des Berg-', 189, 9],
      ['stein dient. Die Pocken wüten und haben schon verschiedne Todesfälle verursacht.', 178, 9],
      ['2. bis 4. Auflage: 14 704 000 - 2* siehe Band 13 unserer Ausgabe, S,58/59', 151, 7],
      ['v* kleine Sünde', 120, 7],
    ]
  ];
  const pages = rows.map(lines => ({
    getTextContent: async () => ({
      items: lines.map(([text, y, height]) => ({ ...item(text, 20, y, height), hasEOL: true }))
    })
  }));
  const numbers = [1, 2], pdf = { getPage: async n => pages[n - 1] };
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getPdf: () => pdf, getSourcePages: () => numbers, isCurrent: () => true, waitForIdle: async () => {} });
  const source = new api.PdfConnections(locator, [
    '<p>Die Preise der Waren richten sich nach ihrer Arbeitszeit.(50)</p>',
    '<p>Die Arbeiter in Kohlen- und anderen Bergwerken wohnen neben der Grube. Sie arbeiten für den Pächter oder Eigentümer des Berg-</p>',
    '<aside><p>(50) Die Frage, warum das Geld nicht unmittelbar die Arbeitszeit selbst repräsentiert, und warum Privatarbeit nicht unmittelbar gesellschaftlich sein kann, endet mit Schornsteins dient. Die Pocken wüten und haben schon verschiedne Todesfälle verursacht.</p></aside>',
    '<aside><p>Gesundheitspolizeilichen Komitees</p><p>1* 2. bis 4. Auflage: 14 704 000</p><p>2* siehe Band 13 unserer Ausgabe, S.58/59</p>',
    '<p><a id="F2" href="#ZF2">(1*)</a> kleine Sünde</p></aside>'
  ].join('\n'));
  const layerText = await api.readPageText(pages[0]);
  const layer = new api.PdfConnections(locator, { ...layerText, layer: { closest: () => ({ dataset: { pageNumber: 1 } }) } });
  const remember = source.remember;
  source.remember = function (start, end, target, ...args) {
    const alignment = args.at(-1);
    assert.ok(!(target === layer && alignment?.recover && start === 0 && end === source.raw.length),
      'a layer ready before the document index must avoid whole-HTML recovery');
    return remember.call(this, start, end, target, ...args);
  };
  source.connect([layer]);
  const full = await locator.indexDocument(pdf, numbers);
  const { items } = source.getDifferences([layer]);
  const match = (html, expected, page) => {
    const start = source.raw.indexOf(html);
    const hit = source.range(full, start, start + html.length);
    assert.equal(hit && full.raw.slice(hit.start, hit.end), expected, html);
    assert.ok(hit.start >= full.pages[page].start && hit.end <= full.pages[page].end);
  };
  match('Die Frage, warum', 'Die Frage, warum', 0);
  match('Schorn', 'Schorn', 0);
  match('steins dient', 'stein dient', 1);
  match('des Berg-', 'des Berg-', 1);
  match('Gesundheitspolizeilichen Komitees', 'Gesundheitspohzeilichen Komitees', 0);
  match('14 704 000', '14 704 000', 1);
  match('S.58/59', 'S,58/59', 1);
  match('kleine Sünde', 'kleine Sünde', 1);
  const note = source.raw.indexOf('kleine Sünde');
  assert.ok(!items.some(item => item.missing && item.sourceStart < note + 12 && item.sourceEnd > note));
  const onSecondPage = await api.readPageText(pages[1]);
  const secondLayer = new api.PdfConnections(locator, { ...onSecondPage, layer: { closest: () => ({ dataset: { pageNumber: 2 } }) } });
  source.connect([layer, secondLayer]);
  const local = source.range(secondLayer, note, note + 12);
  assert.equal(secondLayer.raw.slice(local?.start, local?.end), 'kleine Sünde');
  assert.ok(!items.some(({ comparison }) => comparison.html === '-' && comparison.pdf.includes('stein')));
});

test('chapter HTML maps independent PDF passages without an aside and rejects ambiguous short text', async () => {
  const main = [
    'Der erste Absatz beschreibt den geschichtlichen Zusammenhang.',
    'Danach folgt eine ausführliche Darstellung der politischen Verhältnisse.',
    'Das letzte Beispiel schließt die zusammenhängende Darstellung ab.'
  ];
  const lines = [
    [main[0], 'v* Kleine Sünde', '** Gleicher Vermerk'],
    [main[1], '2* Gleicher Vermerk'],
    [main[2]]
  ];
  const numbers = [1, 2, 3], pdf = {
    getPage: async n => ({ getTextContent: async () => ({
      items: lines[n - 1].map((str, i) => ({ ...item(str, 20, 220 - i * 32), hasEOL: true }))
    }) })
  };
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getPdf: () => pdf, getSourcePages: () => numbers, isCurrent: () => true, waitForIdle: async () => {} });
  const source = new api.PdfConnections(locator, '<section>' + [
    ...main, '(1*) Kleine Sünde', '(2*) Gleicher Vermerk', 'Ein vollständig fehlender Absatz.'
  ].map(line => `<p>${line}</p>`).join('') + '</section>');
  const full = await locator.indexDocument(pdf, numbers);
  const { items } = source.getDifferences();
  for (const [text, page] of [...main.map((line, i) => [line, i]), ['Kleine Sünde', 0]]) {
    const start = source.raw.indexOf(text);
    const hit = source.range(full, start, start + text.length);
    assert.ok(hit && hit.start >= full.pages[page].start && hit.end <= full.pages[page].end, text);
    assert.equal(full.raw.slice(hit.start, hit.end), text);
  }
  for (const text of ['Gleicher Vermerk', 'Ein vollständig fehlender Absatz.']) {
    const start = source.raw.indexOf(text);
    assert.ok(!source.range(full, start, start + text.length), text);
    assert.ok(items.some(item => item.missing && item.sourceStart <= start && item.sourceEnd >= start + text.length), text);
  }
});

for (const [markup, format] of [
  ['with note links', html => html],
  ['with paragraphs alone', html => html.replace(/<\/?(?:aside|a)\b[^>]*>/g, '')],
  ['with section and span tags', html => html.replace(/<\/?aside>/g, tag => tag.replace('aside', 'section'))
    .replace(/<(\/?)a\b[^>]*>/g, '<$1span>')]
]) test(`ME23-697 maps the last body line and an abbreviated footer note ${markup}`, () => {
  const api = engine(), pdf = {}, sourcePages = [699, 700];
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
    getPdf: () => pdf, getSourcePages: () => sourcePages });
  const body = 'Jetzt trat eine furchtbare Reaktion ein, die auch in andren Londoner Industrien';
  const continuation = 'Stunde, Ende März 1867, fortdauert. Zur Charakteristik der Lage der Arbeiter.';
  const longNote = 'Massenhafte Verhungerung der Londoner Armen während der letzten Tage.';
  const source = new api.PdfConnections(locator,
    `<p>${body}<sup><a href="#M136">(136)</a></sup> bis zur<a id="S698"></a> ${continuation}</p>
     ${format(`<aside><p><a id="M135" href="#ZM135">(135)</a> l. c. p. 16.</p>
     <p><a id="M136" href="#ZM136">(136)</a> ${longNote}</p>
     <p><a id="M140" href="#ZM140">(140)</a> l. c. p. 17.</p></aside>`)}`);
  const footer = '139 I.e. p.16.';
  const first = `${body}138 bis zur\n${footer}\n`;
  const page = first + '136 ' + longNote + '\n', raw = page + '\n' + continuation;
  const full = new api.PdfConnections(locator, { raw, sourcePages, pages: [
    { number: 699, start: 0, end: page.length, breaks: [first.length], parts: [] },
    { number: 700, start: page.length + 1, end: raw.length, breaks: [], parts: [] }
  ] });
  locator.documents.set(pdf, new Map([['pages:699,700', full]]));
  const { items } = source.getDifferences();
  for (const [html, target] of [['Industrien(136) bis zur', 'Industrien138 bis zur'], ['(135) l. c. p. 16.', footer]]) {
    const start = source.raw.indexOf(html), end = start + html.length, hit = source.range(full, start, end);
    assert.ok(hit && hit.end <= page.length, html);
    assert.equal(raw.slice(hit.start, hit.end), target);
    assert.ok(!items.some(item => item.missing && item.sourceStart < end && item.sourceEnd > start), html);
  }
  for (const [html, pdf] of [['l', 'I'], ['c', 'e']])
    assert.ok(items.some(({ comparison, missing }) => comparison.html === html && comparison.pdf === pdf && !missing));
  assert.ok(items.some(({ comparison, missing }) => missing && comparison.html.includes('l. c. p. 17.')));
});

test('ME04-483 matches both notes in one PDF footer by their complete bodies', async () => {
  const body = [
    'Wie der Pfaffe immer Hand in Hand ging mit dem Feudalen, so der pfäffische Sozialismus mit dem feudalistischen.',
    'Nichts leichter, als dem christlichen Asketismus einen sozialistischen Anstrich zu geben.'
  ];
  for (const [first, second] of [['1', '2'], ['‡', 'Q?']]) {
    const rows = [[body[0]], [body[1], `${first} (1848) ihre - ${second}`, '  (1848) heilige']];
    const numbers = [483, 484], pdf = { getPage: async number => ({
      getTextContent: async () => ({ items: rows[numbers.indexOf(number)].map((str, i) => ({
        ...item(str, 20, [120, 75, 65][i]), hasEOL: true
      })) })
    }) };
    const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) },
      getPdf: () => pdf, getSourcePages: () => numbers, isCurrent: () => true, waitForIdle: async () => {} });
    const source = new api.PdfConnections(locator, body.map(text => `<p>${text}</p>`).join('') +
      '<aside><p><a href="#ZF3">3</a> (1848) ihre</p><p><a href="#ZF4">4</a> (1848) heilige</p></aside>');
    const full = await locator.indexDocument(pdf, numbers), { items } = source.getDifferences();
    for (const text of ['(1848) ihre', '(1848) heilige']) {
      const start = source.raw.indexOf(text), end = start + text.length;
      const hit = source.range(full, start, end);
      assert.ok(hit && hit.start >= full.pages[1].start, text);
      assert.equal(full.raw.slice(hit.start, hit.end), text);
      const reverse = source.range(full, hit.start, hit.end, true);
      assert.deepEqual([reverse?.start, reverse?.end], [start, end]);
      assert.ok(!items.some(item => item.missing && item.sourceStart < end && item.sourceEnd > start), text);
    }
  }
});



for (const [file, before, html, pdf, word, error, ocr] of [
  ['ME35-017', 'müssen für die Ausgaben, die wir ihr aufbürden.\n',
    '7 A.W.Korwin-Krukowskaja\n8 Vorstellung\n9 selbstverständlich\n10 Sie haben sie im Stich gelassen!',
    "'A.W.Korwin-Krukowskaja- 8 Vorstellung- 9 selbstverständlich - 1 0 Sie haben sie im Stich gelassen!\n2 Marx/Engels, Werke, Bd. 35",
    'Vorstellung', '7', "'"],
  ['ME35-023', 'Aber das kommt von der vereinseitigten Denkweise der ',
    'Herren. dydx resolut und ohne Umschweife = 00 zu setzen, will ihnen nicht in den Schädel.',
    'Herren. ^ resolut und ohne Umschweife — zu setzen, will ihnen nicht\ndx U\nin den Schädel.',
    'Herren.', 'dydx', '^']
]) test(`${file} aligns the start of a layout block despite OCR errors`, () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const source = new api.PdfConnections(locator, { raw: before + html });
  const raw = before.trimEnd() + '\n' + pdf;
  const target = new api.PdfConnections(locator, { raw, sourcePages: [1],
    pages: [{ number: 1, start: 0, end: raw.length, breaks: [before.length], parts: [] }] });
  const { items } = source.getDifferences([target]);
  assert.ok(!items.some(({ comparison }) => comparison.html.includes(word) || comparison.pdf.includes(word)));
  assert.ok(items.some(({ comparison }) => comparison.html === error && comparison.pdf === ocr));
  const start = source.raw.indexOf(word), end = start + word.length;
  const hit = source.range(target, start, end);
  assert.equal(raw.slice(hit.start, hit.end), word);
  const reverse = source.range(target, hit.start, hit.end, true);
  assert.deepEqual([reverse.start, reverse.end], [start, end]);
});

for (const [page, heading, date, noise, scanned, letter] of [
  [214, '115\nEngels an August Bebel\nin Plauen bei Dresden', '11. Okt. 84', '. . . „ . , ', '1 l.Okt. 84', 'l'],
  [268, '141\nEngels an Hermann Schlüter\nin Hottingen-Zürich', '1. Jan. 1885', 'o w < b c Li«.. ', 'I.Jan. 1885', 'I'],
]) test(`ME36-${page} aligns the date after OCR debris at a layout break`, () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const tail = '\nIch erhielt Ihre werten Zeilen vom 10. sowie auch das Ms. der Frau Kelley-Wischnewetzky';
  const source = new api.PdfConnections(locator, { raw: heading + '\nLondon, ' + date + tail });
  const raw = heading + '\n' + noise + 'London, ' + scanned + tail;
  const number = page + 30;
  const target = new api.PdfConnections(locator, { raw, sourcePages: [number],
    pages: [{ number, start: 0, end: raw.length, breaks: [heading.length + 1], parts: [] }] });
  const { items, missing } = source.getDifferences([target]);
  assert.equal(missing.length, 0);
  assert.deepEqual(Array.from(items, ({ comparison: c }) => [c.html, c.pdf]), [['1', letter]]);
});

test('ME38-105 keeps short OCR errors local at either edge and between passages', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const head = 'Bei seiner Schwäche und seinen 75 Jahren wäre das sehr ernst.\n';
  const tail = '\nHier beginnt der nächste vollständige Absatz.';
  for (const [left, right] of [['', tail], [head, tail], [head, '']]) {
    for (const [html, pdf] of [
      ['5 Kellergeschoß\n6 Abflußrohre', '- 6 Kellergeschoß - eAbflußrohre'],
      ['A Kellergeschoß\nB Abflußrohre', '- B Kellergeschoß - eAbflußrohre'],
      ['Kellergeschoß\nAbflußrohre', 'Keilergeschoß Abfiußrohre'],
      ['Kellergeschoß\nAbflußrohre', '']
    ]) {
      const source = new api.PdfConnections(locator, left + html + right), raw = left + pdf + right;
      const page = new api.PdfConnections(locator, { raw, sourcePages: [135],
        pages: [{ start: 0, end: raw.length, parts: [], breaks: [left.length, left.length + pdf.length] }] });
      const { items, missing } = source.getDifferences([page]);
      assert.deepEqual(Array.from(missing, i => i.comparison.html), pdf ? [] : [html], raw);
      if (!pdf) continue;
      assert.ok(items.length && items.every(i => source.candidateEdits(i).length), raw);
      for (const word of ['Kellergeschoß', 'Abflußrohre']) {
        const start = source.raw.indexOf(word), end = start + word.length;
        const hit = source.range(page, start, end);
        assert.ok(hit, raw);
        const back = source.range(page, hit.start, hit.end, true);
        assert.deepEqual([back.start, back.end], [start, end], raw);
      }
    }
  }
});

test('unrelated PDF blocks leave only the absent paragraph missing beside a joined OCR line', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const main = 'Diese vollständige Zeile enthält genug gemeinsame Zeichen.\n';
  const absent = 'Tatsächlich fehlender Absatz';
  const source = new api.PdfConnections(locator, main + 'Kellergeschoß\nAbflußrohre\n' + absent);
  const printed = main + 'Keilergeschoß Abfiußrohre\n', raw = printed + 'XXXXXXXXXXXX';
  const page = new api.PdfConnections(locator, { raw, sourcePages: [1],
    pages: [{ parts: [], start: 0, end: raw.length, breaks: [main.length, printed.length] }] });
  const { items, missing } = source.getDifferences([page]);
  assert.deepEqual(Array.from(missing, i => i.comparison.html.trim()), [absent]);
  assert.equal(source.candidateEdits(missing[0]).length, 0);
  assert.equal(items.filter(i => !i.missing && i.comparison.pdf === 'i').length, 2);
});

test('word refinement releases a displaced token when a longer match crosses it', () => {
  for (const [html, pdf] of [
    ['5 kellergeschoß 6 abflußrohre', '- 6 kellergeschoß - eabflußrohre'],
    ['a kellergeschoß b abflußrohre', '- b keilergeschoß - eabflußrohre']
  ]) {
    const path = api.diffIndex.words(html, pdf);
    assert.ok(path.align(128, true, true));
    assert.equal(path.parts.map(p => p.html).join(''), html);
    assert.equal(path.parts.map(p => p.pdf).join(''), pdf);
    assert.ok(path.parts.some(p => !p.changed && p.html.includes('lergeschoß')));
    assert.ok(path.parts.some(p => !p.changed && p.html.includes('abflußrohre')));
  }
});

test('ME38-289 and ME08-385 keep local errors and real omissions separate on a shared OCR row', () => {
  const locator = new api.PdfLocator({}, { document: { createElement: () => ({}) } });
  const body = 'Sehr gut ist, daß Constans vom Ministerium des Innern fortgejagt, der Kerl wollte';
  const first = '1 Stanislaw Padlewski', second = '2 gute, schlechte oder unbedeutende';
  const notes = ['<a id="F3" href="#ZF3">3</a> auf der Höhe', '<a id="F4" href="#ZF4">4</a> des „Kapitals“'];
  const scan = '-3 auf der Höhe-* des „Kapitals*';
  for (const [lines, ocr, changes, absent, newRow] of [
    [notes, scan, [['4', '*'], ['“', '*']]],
    [[...notes, '5 von der Höhe'], '-3 auf der Höhc-* dcs „KapitaIs*',
      [['e', 'c'], ['4', '*'], ['e', 'c'], ['l', 'I'], ['“', '*']], '5 von der Höhe'],
    [['1 Schrecken vor der Leere', '2 siehe vorl. Band, S. 176–193'], 'Strecken vor der Leere —a siehe vorl. Band, S» 176” 193',
      [['ch', 't'], ['2', '—a'], ['.', '»'], ['–', '” ']], '1', true],
    [['Alpha Beta Omega', 'Gamma Delta Theta'], ' Aipha Bcta Omcga Gcmma Deita Thetx',
      [['l', 'i'], ['e', 'c'], ['e', 'c'], ['a', 'c'], ['l', 'i'], ['a', 'x']]],
    [notes, '-3 auf der Höhe', [], '4 des „Kapitals“'],
    [notes, '', [], '3 auf der Höhe\n\r\n4 des „Kapitals“'],
    [notes, scan + '\n' + scan, [], '3 auf der Höhe\n\r\n4 des „Kapitals“']
  ]) {
    const html = [body, first, second, ...lines].map(line => '<p>' + line + '</p>').join('\r\n');
    const source = new api.PdfConnections(locator, html);
    const raw = body + '\n' + first + '-' + second + (newRow ? '\n' : '') + ocr + '\n19 Marx/Engel». Werke, Bd. 38\n';
    const breaks = [body.length + 1];
    if (newRow) breaks.push(raw.indexOf(ocr));
    const page = new api.PdfConnections(locator, { raw, sourcePages: [319],
      pages: [{ number: 319, start: 0, end: raw.length - 1, breaks, parts: [] }] });
    const { items, missing } = source.getDifferences([page]);
    assert.deepEqual(Array.from(missing, i => i.comparison.html.trim()), absent ? [absent] : [], ocr);
    const edits = items.filter(i => !i.missing);
    assert.deepEqual(Array.from(edits, i => [i.comparison.html, i.comparison.pdf]), changes, ocr);
    for (const item of missing) assert.equal(source.candidateEdits(item).length, 0);
    if (ocr !== scan) continue;
    const start = source.raw.indexOf('3 auf'), end = source.raw.trimEnd().length;
    const hit = source.range(page, start, end), back = source.range(page, hit.start, hit.end, true);
    assert.equal(raw.slice(hit.start, hit.end), scan.slice(1));
    assert.deepEqual([back.start, back.end], [start, end]);
    assert.equal(api.applyTextEdits(html, edits.flatMap(item => source.candidateEdits(item))),
      html.replace('>4</a>', '>*</a>').replace('Kapitals“', 'Kapitals*'));
  }
});
