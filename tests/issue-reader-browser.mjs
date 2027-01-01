import { launchBrowser } from './support/browser.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const source = await mkdtemp(join(tmpdir(), 'reader-issue-'));
const out = join(source, 'dist');
const browser = await launchBrowser();
try {
  await mkdir(join(source, 'series', '1'), {recursive:true});
  const original = '<p>Original</p>';
  await writeFile(join(source, 'series', '1', '01.html'), original);
  await writeFile(join(source, 'series', '.mew-reader.json'), JSON.stringify({
    volumes: [{ id:'1', pdf:'../outside/卷 1.pdf' }, { id:'2' }, { id:'3', pdf:'https://scans.test/special.pdf' }],
    htmlRoot:'1', pagePattern:'^(?<page>\\d+)\\.html$'
  }));
  execFileSync(process.execPath, ['build-reader.mjs','--source',source,'--root','series','--repo','org/books','--out',out,'--pdf-base','https://scans.test/pdf']);
  assert.deepEqual((await readdir(out)).filter(name => name.endsWith('.html')), ['reader.html']);
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R 6 0 R] /Count 3 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Contents 4 0 R >>', '<< /Length 0 >>\nstream\n\nendstream'];
  objects.push(objects[2], objects[2]);
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  for (const [i, object] of objects.entries()) { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const page = await browser.newPage({viewport:{width:1680,height:960}});
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => { console.error(error); errors.push(error.message); });
  page.on('console', msg => { if (msg.type() !== 'debug') console.error(msg.text()); });
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    const headers = {'Access-Control-Allow-Origin':'*'};
    if (url.host === 'scans.test') {
      assert.equal(decodeURI(url.pathname), '/pdf/卷 1.pdf');
      return route.fulfill({body:pdf,contentType:'application/pdf',headers});
    }
    if (url.host === 'api.github.com') {
      assert.equal(url.pathname, '/repos/org/books/contents/series/1/01.html');
      assert.equal(req.method(), 'GET');
      assert.ok(!req.headers().authorization);
      return route.fulfill({json:{type:'file',sha:'abc',content:btoa(original)},headers});
    }
    if (url.host === 'books.test' && url.pathname.startsWith('/sub/')) {
      return route.fulfill({path:join(out,url.pathname.slice(5))});
    }
    errors.push(url.href);
    return route.abort();
  });
  await page.goto('https://books.test/sub/reader.html?view=reader&mode=source');
  await page.waitForFunction(() => window.readerMonaco?.editor.getValue().includes('Original'));
  await page.waitForSelector('.pdfViewer canvas').catch(async e => { console.log(errors, (await page.locator('body').innerText()).slice(-400)); throw e; });
  assert.equal(await page.isVisible('#splitViewBtn'),false);
  await page.evaluate(() => readerMonaco.editor.setValue('<p>Correction</p>'));
  await page.click('#submitChangeBtn');
  await page.waitForSelector('#issueOpen[href]');
  assert.equal(await page.locator('#issueChanges pre').evaluate(pre => {
    const copy = pre.cloneNode(true);
    copy.querySelectorAll('del').forEach(el => el.remove());
    return copy.textContent.includes('Correction');
  }), true);
  assert.match(await page.getAttribute('#issueOpen','href'), /^https:\/\/github.com\/org\/books\/issues\/new/);
  await page.selectOption('#issueFormat', 'diff');
  assert.equal(await page.textContent('#issueChanges pre'), (await page.inputValue('#issuePreview')).split('```diff\n')[1].split('\n```')[0]);
  await page.selectOption('#issueFormat', 'inline');
  assert.ok(!(await page.textContent('#issueChanges pre')).includes('\n'));
  await page.reload();
  await page.waitForFunction(() => window.readerMonaco?.editor.getValue().includes('Correction'));
  assert.equal(await page.evaluate(() => MewIssueReader.volumes[2].pdfUrl), 'https://scans.test/special.pdf');
  await page.selectOption('#volumeSelect', '2');
  await page.waitForSelector('.scan-pane', {state:'hidden'});
  assert.ok(await page.evaluate(() => document.querySelector('.text-pane').clientWidth >= innerWidth - 5));
  assert.deepEqual(errors, []);
  console.log('Issue reader OK');
} finally {
  await browser.close();
  await rm(source,{recursive:true, force:true});
}
