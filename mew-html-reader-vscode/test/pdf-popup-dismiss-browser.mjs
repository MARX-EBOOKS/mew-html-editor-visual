import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchBrowser } from '../../tests/support/browser.mjs';

// Exercise the extension's real dismissal handler and selection handler with native
// browser event ordering; no VS Code host or PDF rendering is needed here.
const popupSource = await readFile(new URL('../pdfdiff/replacement-review.js', import.meta.url), 'utf8');
const selectionSource = await readFile(new URL('../pdfdiff/pdf-selection.js', import.meta.url), 'utf8');
const track = selectionSource.slice(selectionSource.indexOf('function trackSelection(doc)'), selectionSource.indexOf('function selectFromPdf(event)'));
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<div id="stage"><div id="viewer"><div id="passage">PDF passage</div></div></div>');
  await page.evaluate(() => {
    window.readerMonaco = { onDidChangeModelContent() {} };
  });
  await page.addScriptTag({ content: popupSource });
  await page.evaluate(track => {
    const panel = document.querySelector('.replacement-review'), viewer = { container: document.querySelector('#viewer') };
    panel.id = 'panel';
    panel.hidden = false;
    let selecting = false, pendingDifference, notified;
    const listen = (target, type, callback, options) => target.addEventListener(type, callback, options);
    const selectFromPdf = () => { window.highlight = false; };
    eval(track + '; trackSelection(document)');
    window.prepare = () => {
      window.highlight = true;
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'reviewSourceFocus' } }));
      document.getSelection().selectAllChildren(document.querySelector('#passage'));
    };
  }, track);
  await page.locator('[data-prev]').click();
  assert.equal(await page.locator('#panel').isVisible(), true);
  await page.evaluate(() => window.prepare());
  await page.locator('#passage').click();
  assert.equal(await page.locator('#panel').isVisible(), true);
  assert.equal(await page.evaluate(() => window.highlight), true);
  await page.locator('#passage').click();
  assert.equal(await page.evaluate(() => window.highlight), false);
  assert.equal(await page.locator('#panel').isVisible(), false);
  await page.evaluate(() => window.prepare());
  await page.locator('#passage').click();
  assert.equal(await page.evaluate(() => String(document.getSelection())), '');
  assert.equal(await page.locator('#panel').isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('Return click protects only an open review and skips PDF pointerup once');
} finally {
  await browser.close();
}
