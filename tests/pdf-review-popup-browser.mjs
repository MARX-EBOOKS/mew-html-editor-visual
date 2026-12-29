import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchBrowser, startServer, stopServer } from './support/browser.mjs';

for (const newline of [true, false]) {
const fixture = await mkdtemp(path.join(tmpdir(), 'mew-review-'));
const original = '<p>WRONG</p>';
const servers = [];
let browser;
async function start(script, port, args) {
  servers.push(await startServer(script, port, args));
}
try {
  await writeFile(path.join(fixture, 'a.html'), original);
  await start('server.js', 41881, ['-r', fixture]);
  browser = await launchBrowser();
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
  page.on('console', event => { if (event.type() === 'error') console.error(event.text()); });
  await page.route('**/api/reader/settings', route => route.fulfill({ json: { diffHighlight: true, selectionHighlight: true } }));
  await page.goto('http://127.0.0.1:41881/?file=a.html');
  await page.waitForFunction(() => (window.mewWorkbench || window.readerMonaco)?.editor.getValue().includes('WRONG'));
  await page.evaluate(() => {
    window.testEditor = (window.mewWorkbench || window.readerMonaco).editor;
  });
  const popup = page.locator('.replacement-review');
  // Attach the real PDF integration to a controlled native-text layer.
  await page.evaluate(async newline => {
    let passage = 'A lengthy introductory passage establishes the source location with unique words. The reading has an X character in the middle. A second lengthy passage completes the unique context for this comparison. The ending contains a Q character for another comparison.';
    if (newline) passage = passage.replace('an X character', 'anXcharacter');
    testEditor.getModel().setValue('<p>' + passage + '</p>');
    const stage = document.createElement('div'); stage.id = 'testStage';
    stage.style.cssText = 'position:fixed;right:10px;top:400px;width:400px;height:300px;overflow:auto';
    stage.innerHTML = '<div class="pdfViewer"><div class="page" data-page-number="1" style="position:relative;width:400px;height:300px"><div class="textLayer"><span role="presentation"></span></div></div></div>';
    stage.querySelector('span').textContent = newline ? 'Unrelated rendered OCR text.' : passage.replace('an X', 'an YYYYY').replace('a Q', 'a Z');
    document.body.append(stage);
    const div = stage.querySelector('.page'), text = newline ? passage.replace('anX', 'an\n') : div.textContent;
    window.mockViewer = { container: stage, viewer: stage.firstChild, currentPageNumber: 1,
      scrollPageIntoView() {}, _getVisiblePages: () => ({ views: [{ id: 1 }] }), getPageView: () => ({ div, viewport: { width: 400, height: 300, scale: 1, convertToViewportPoint: () => [40, 150] } }), eventBus: { on() {}, off() {} },
      pdfDocument: { numPages: 1, async getPage() { return { async getTextContent() { return { items: [{ str: text, transform: [1,0,0,1,0,500], width: 400, height: 20 }] }; } }; } } };
    const pdfPage = await mockViewer.pdfDocument.getPage(1);
    const view = mockViewer.getPageView(0);
    mockViewer.pdfDocument.getPage = async () => pdfPage;
    mockViewer.getPageView = () => ({ ...view, pdfPage });
    window.ReaderUI = { getPdfViewer: () => mockViewer, getPdfSourcePages: () => [1] };
  }, newline);
  await page.addScriptTag({ url: '/pdfdiff/pdf-selection.js' });
  await page.waitForFunction(() => window.PdfSelection);
  await page.evaluate(() => { PdfSelection.attachViewer(mockViewer); PdfSelection.attachEditor(testEditor); });
  await page.waitForSelector('.mew-ocr-diff-text', {timeout:7000});
  if (newline) {
    await page.locator('.mew-ocr-diff-text').first().click();
    await popup.waitFor({state: 'visible', timeout: 5000});
    assert.deepEqual(await popup.locator('[data-comparison] mark').allTextContents(), ['X', '\n']);
    const newlineMark = popup.locator('[data-blank="break"]');
    assert.equal(await newlineMark.evaluate(node => getComputedStyle(node, '::before').content), '"¶"');
    assert.equal(await popup.locator('[data-save]').textContent(), '替换&保存');
    assert.equal(await page.locator('.mew-pdf-selection-highlight').count(), 0,
      'a confirmed change opens even without a measurable PDF counterpart');
    const before = await page.evaluate(() => testEditor.getValue());
    await popup.locator('[data-save]').click();
    await page.waitForFunction(() => !testEditor.getValue().includes('anX'));
    assert.equal((await page.evaluate(() => testEditor.getValue())).replace(/\r\n/g, '\n'), before.replace(/\r\n/g, '\n').replace('anX', 'an\n'),
      'replacement preserves the PDF line break');
    await page.evaluate(() => testEditor.trigger('test', 'undo', null));
    assert.equal(await page.evaluate(() => testEditor.getValue()), before);
    console.log('newline counterpart: highlight click, popup, replacement and undo passed');
    assert.deepEqual(errors, []);
    continue;
  }
  for (const linked of [true, false]) {
    await page.evaluate(linked => { ReplacementReview.close(); PdfSelection.setDiffHighlight(linked); }, linked);
    await page.locator('.mew-ocr-diff-text').first().click();
    await popup.waitFor({state:'visible', timeout:5000});
    assert.deepEqual(await popup.locator('[data-comparison] mark').allTextContents(), ['X', 'YYYYY']);
    await page.evaluate(() => { ReplacementReview.close(); testEditor.setPosition({lineNumber:1,column:1}); });
    const drag = await page.evaluate(() => {
      const model = testEditor.getModel(), at = model.getValue().indexOf('an X') + 3;
      const box = testEditor.getDomNode().getBoundingClientRect();
      const point = offset => { const pos = testEditor.getScrolledVisiblePosition(model.getPositionAt(offset));
        return {x:box.left+pos.left,y:box.top+pos.top+pos.height/2}; };
      return {start:point(at-12),end:point(at+12),text:model.getValue().slice(at-12,at+12)};
    });
    const start = linked ? drag.start : drag.end, end = linked ? drag.end : drag.start;
    await page.mouse.move(start.x,start.y); await page.mouse.down();
    await page.mouse.move(end.x,end.y,{steps:12});
    await page.waitForTimeout(150);
    assert.equal(await popup.isHidden(),true,'review must wait until drag release');
    await page.mouse.up();
    await popup.waitFor({state:'visible',timeout:5000});
    assert.equal(await page.evaluate(() => testEditor.getModel().getValueInRange(testEditor.getSelection())),drag.text);
    assert.deepEqual(await popup.locator('[data-comparison] mark').allTextContents(),['X','YYYYY']);
    if (!linked) assert.equal(await page.locator('.mew-pdf-default-highlight').count(),0,'default colours stay off');
    console.log(`highlight click and discrepancy drag: default highlight ${linked ? 'on' : 'off'} passed`);
  }
  await page.keyboard.press('Escape');
  assert.equal(await popup.isHidden(), true, 'Escape closes review from the source editor');
  const popupSetting = page.locator('input[aria-label="启用选取时默认弹窗"]');
  assert.equal(await popupSetting.isChecked(), false);
  await page.evaluate(() => PdfSelection.setSelectionHighlight(false));
  await page.waitForFunction(() => !document.querySelector('.mew-ocr-diff-text'));
  assert.equal(await popup.isHidden(), true);
  await page.evaluate(() => PdfSelection.setSelectionHighlight(true));
  await page.waitForSelector('.mew-ocr-diff-text');
  for (const linked of [true, false]) {
    for (const [at, expected] of [[3, ['Q', 'Z']], [0, ['X', 'YYYYY']]]) {
      await page.evaluate(async linked => {
        ReplacementReview.close(); PdfSelection.setDiffHighlight(linked);
        const locator = PdfSelection.locator, index = locator.editorSourceIndex(testEditor.document);
        const target = await locator.indexDocument(mockViewer.pdfDocument);
        const notice = { html: index.raw, pdf: target.raw, source: { index, start: 0, end: index.raw.length }, target: { index: target, start: 0, end: target.raw.length } };
        await PdfReviewProvider.openDifference({ editor: testEditor, model: testEditor.getModel(),
          pdf: mockViewer.pdfDocument, notice, side: 'pdf' });
      }, linked);
      await popup.waitFor({ state: 'visible', timeout: 5000 });
      assert.deepEqual(await popup.locator('[data-comparison] mark').allTextContents(), ['X', 'Q', 'YYYYY', 'Z']);
      const before = await page.evaluate(() => testEditor.getValue());
      const marks = () => page.evaluate(() => testEditor.getModel().getAllDecorations()
        .filter(mark => mark.options.inlineClassName === 'mew-ocr-diff-text')
        .map(mark => testEditor.getModel().getValueInRange(mark.range)).sort());
      const baseline = await marks();
      await popup.locator('[data-comparison] mark').nth(at).click();
      await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('[data-comparison] mark')].map(mark => mark.textContent)) === JSON.stringify(expected), expected);
      assert.equal(await page.evaluate(() => testEditor.getValue()), before, 'popup highlight selects a fault without editing');
      assert.equal(await page.evaluate(() => testEditor.getModel().getValueInRange(testEditor.getSelection())), expected[0], 'only the clicked fault is selected in Monaco');
      assert.deepEqual(await marks(), [...baseline, expected[0]].sort());
      await page.evaluate(() => ReplacementReview.close());
      assert.deepEqual(await marks(), baseline);
    }
  }
  console.log('multiple diffs: HTML/PDF popup highlights select individual faults with default highlight on/off');
  await page.evaluate(() => {
    ReplacementReview.close();
    const stage = document.getElementById('testStage');
    stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    const text = stage.querySelector('span').firstChild, at = text.textContent.indexOf('an Y') + 3;
    const range = document.createRange(); range.setStart(text, at - 12); range.setEnd(text, at + 16);
    const selected = document.getSelection(); selected.removeAllRanges(); selected.addRange(range);
    stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
  });
  await popup.waitFor({ state: 'visible', timeout: 5000 });
  assert.deepEqual(await popup.locator('[data-comparison] mark').allTextContents(), ['X', 'YYYYY']);
  assert.equal(await page.locator('.mew-pdf-default-highlight').count(), 0);
  console.log('native PDF selection with default highlight off passed');
  await page.evaluate(async () => {
    document.getSelection().removeAllRanges();
    ReplacementReview.close(); PdfSelection.setSelectionHighlight(true);
    await PdfSelection.locator.indexDocument(mockViewer.pdfDocument);
    document.querySelector('#testStage .textLayer').remove();
    testEditor.setPosition({lineNumber:1,column:1});
  });
  await page.waitForTimeout(400);
  await page.locator('.mew-ocr-diff-text').first().click();
  await popup.waitFor({state:'visible',timeout:5000});
  assert.deepEqual(await popup.locator('[data-comparison] mark').allTextContents(),['X','YYYYY']);
  console.log('highlight click without rendered PDF text layer passed');
  await page.evaluate(async () => {
    ReplacementReview.close();
    const before = 'Die Privatwaffen waren in den Händen der verschied', after = 'nen Bürgerwehren. Man konnte mindestens verlangen, daß die Privatwaffen abgegeben würden.';
    const raw = before + after, markup = '<p>' + before + 'e' + after + '</p>';
    testEditor.getModel().setValue(markup);
    const div = document.querySelector('#testStage .page');
    div.innerHTML = '<div class="textLayer"><span role="presentation"></span></div>';
    div.querySelector('span').textContent = raw;
    const page = { async getTextContent() { return { items: [{ str: raw, transform: [1,0,0,1,0,500], width: 400, height: 20 }] }; } };
    const view = mockViewer.getPageView(0);
    mockViewer.pdfDocument = { numPages: 1, getPage: async () => page };
    mockViewer.getPageView = () => ({ ...view, pdfPage: page });
    PdfSelection.setSelectionHighlight(true);
    await PdfSelection.locator.indexDocument(mockViewer.pdfDocument, [1]);
  });
  await page.waitForSelector('.mew-ocr-diff-text');
  await page.locator('.mew-ocr-diff-text').first().click();
  await page.evaluate(() => {
    window.emptyTargetItem = PdfSelection.locator.completeReview().items[0];
  });
  await page.waitForSelector('.mew-pdf-selection-highlight .mew-pdf-selection-caret', { timeout: 4000 });
  await page.waitForFunction(() => {
    const anchor = PdfSelection.locator.reviewAnchors([emptyTargetItem.pdfSource]).get(emptyTargetItem.pdfSource);
    const mark = document.querySelector('.mew-pdf-selection-highlight .mew-pdf-selection-caret')?.getBoundingClientRect();
    return anchor && mark && Math.abs(anchor.left - (mark.left + mark.width / 2)) < 1 && Math.abs(anchor.top - mark.top) < 1;
  }, null, { timeout: 4000 });
  assert.deepEqual(await popup.locator('[data-comparison] mark').allTextContents(), ['e', '']);
  console.log('empty PDF counterpart after layer rebuild: caret and popup anchor passed');
  await page.close();
  assert.deepEqual(errors,[]);
} finally { await browser?.close(); await Promise.all(servers.map(stopServer)); await rm(fixture, {recursive:true, force:true}); }

}
