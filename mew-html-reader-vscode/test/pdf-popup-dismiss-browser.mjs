import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchBrowser } from '../../tests/support/browser.mjs';

// Exercise the extension's real dismissal handler and selection handler with native
// browser event ordering; no VS Code host or PDF rendering is needed here.
const popupSource = await readFile(new URL('../pdfdiff/replacement-review.js', import.meta.url), 'utf8');
const selectionSource = await readFile(new URL('../pdfdiff/pdf-selection.js', import.meta.url), 'utf8');
const start = popupSource.indexOf("  window.addEventListener('pointerdown', event => {");
const end = popupSource.indexOf('  new ResizeObserver', start);
assert.ok(start >= 0 && end > start);
const handler = popupSource.slice(start, end);
const track = selectionSource.slice(selectionSource.indexOf('function trackSelection(doc)'), selectionSource.indexOf('function selectFromPdf(event)'));
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<div id="viewer"><div id="passage">PDF passage</div></div><section id="panel"><button>Popup action</button></section>');
  await page.evaluate(({ handler, track }) => {
    const panel = document.querySelector('#panel'), viewer = { container: document.querySelector('#viewer') };
    const selectionDocuments = new Set(), selectionHighlight = true;
    let returningToWindow = false, selecting = false, pendingDifference, notified;
    const listen = (target, type, callback, options) => target.addEventListener(type, callback, options);
    const close = () => { panel.hidden = true; };
    const selectFromPdf = () => {};
    eval(handler);
    eval(track + '; trackSelection(document)');
    window.prepare = () => {
      document.getSelection().selectAllChildren(document.querySelector('#passage'));
      returningToWindow = true;
    };
  }, { handler, track });
  await page.locator('button').click();
  assert.equal(await page.locator('#panel').isVisible(), true);
  await page.evaluate(() => window.prepare());
  await page.locator('#passage').click();
  assert.equal(await page.evaluate(() => String(document.getSelection())), 'PDF passage');
  assert.equal(await page.locator('#panel').isVisible(), true);
  await page.locator('#passage').click();
  assert.equal(await page.evaluate(() => String(document.getSelection())), '');
  assert.equal(await page.locator('#panel').isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('PDF return click preserves selection and popup once');
} finally {
  await browser.close();
}
