import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchBrowser } from './support/browser.mjs';

const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], requests = [];
  page.on('pageerror', error => { console.error(error); errors.push(error.message); });
  const original = '<p>original</p>\n', text = '<p>校rig勘</p>\n';
  const tree = [{ name: 'doc.html', path: 'doc.html', type: 'file' }];
  let body, sha = 'abc';
  const current = () => ({ type: 'file', sha, last_commit_id: sha, content: btoa(original) });
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.host === 'gitlab.com') {
      requests.push(req);
      if (path.endsWith('/tree')) return route.fulfill({ json: [{ ...tree[0], type: 'blob' }] });
      if (path.endsWith('/doc.html') || path.endsWith('/other.html')) return route.fulfill({ json: current() });
      if (path.endsWith('/issues/9')) return route.fulfill({ json: { description: body } });
      return route.fulfill({ status: 404, json: {} });
    }
    if (url.host === 'api.github.com') {
      requests.push(req);
      if (path.endsWith('/issues/7')) return route.fulfill({ json: { body } });
      if (path.endsWith('/contents')) return route.fulfill({ json: tree });
      if (path.endsWith('/doc.html') || path.endsWith('/other.html')) return route.fulfill({ json: current() });
      return route.fulfill({ status: 404, json: {} });
    }
    if (path === '/api/tree') return route.fulfill({ json: { root: 'test', entries: tree } });
    if (path === '/api/file') return route.fulfill({ json: { path: 'doc.html', text: original, mtime: 1 } });
    if (path === '/api/reader/settings') return route.fulfill({ json: {} });
    if (process.argv[2] && path.startsWith('/project/')) {
      return route.fulfill({ path: process.argv[2] + '/' + (path.slice(9) || 'index.html') });
    }
    if (path === '/project/') return route.fulfill({ contentType: 'text/html', body: await readFile('git-editor.html', 'utf8') });
    const local = path.replace(/^\/project\//, '/').replace(/^\/monaco\//, '/node_modules/monaco-editor/');
    const asset = local.startsWith('/node_modules/') ? local.slice(1) : local.startsWith('/public/') ? local.slice(1) : 'public' + local;
    try { await route.fulfill({ path: asset }); }
    catch { await route.fulfill({ status: 404 }); }
  });
  await page.goto('https://editor.test/project/');
  await page.fill('#repository', 'owner/repo');
  assert.equal(await page.locator('#submission, #token').count(), 0);
  await page.click('button[type=submit]');
  await page.waitForFunction(() => window.mewWorkbench);
  await page.evaluate(() => {
    const config = JSON.parse(sessionStorage.getItem('mew.git.config'));
    sessionStorage.setItem('mew.git.config', JSON.stringify({ ...config, submission: 'pr' }));
    sessionStorage.setItem('mew.git.token', 'old-token');
  });
  await page.reload();
  await page.waitForFunction(() => window.mewWorkbench);
  assert.equal(await page.evaluate(() => MEWBackend.issueMode), true);
  await page.evaluate(async text => {
    await mewWorkbench.openFile('other.html');
    ReplacementReview.register({
      id: 'issue-test', label: 'Test',
      provide: () => [{ id: 'one', options: [{ id: 'fix', label: 'Fix', edits: [{ start: 3, end: 11, text: 'fixed' }] }] }],
      content: (state, item) => ({ options: item?.options || [], range: state.context.documentModel.rangeAt(3, 11) }),
      apply(state) {
        state.context.documentModel.applyEdits(state.item.options[0].edits, { editor: state.context.editor });
        return { items: [], position: 0 };
      }
    });
    await ReplacementReview.open('issue-test');
  }, text);
  await page.waitForSelector('.replacement-review [data-advance]');
  assert.equal(await page.isVisible('.replacement-review [data-save]'), false);
  await page.click('.replacement-review [data-advance]');
  await page.waitForFunction(() => mewWorkbench.editor.getValue().includes('fixed'));
  assert.equal(await page.evaluate(() => mewWorkbench.documents.get('other.html').dirty), true);
  await page.evaluate(async text => {
    ReplacementReview.close();
    mewWorkbench.editor.setValue('private draft');
    await mewWorkbench.save();
    await mewWorkbench.openFile('doc.html');
    mewWorkbench.editor.setValue(text);
  }, text);
  await page.click('#submitChangeBtn');
  await page.waitForSelector('#issueOpen[href]');
  body = await page.inputValue('#issuePreview');
  assert.deepEqual(await page.locator('#issueChanges del').allTextContents(), ['o', 'inal']);
  assert.deepEqual(await page.locator('#issueChanges ins').allTextContents(), ['校', '勘']);
  assert.equal(new URL(await page.getAttribute('#issueOpen', 'href')).searchParams.get('body'), body);
  assert.ok(body.includes('&lt;p&gt;<del>o</del><ins>校</ins>rig<del>inal</del><ins>勘</ins>&lt;/p&gt;'));
  assert.ok(!body.includes('```diff'));
  assert.ok(!body.includes('private draft'));
  assert.equal(await page.textContent('#saveBtn'), '保存到本地');
  const other = page.locator('#issueFiles label').filter({ hasText: 'other.html' }).locator('input');
  await other.check();
  await page.waitForSelector('#issueOpen[href]');
  assert.match(await page.inputValue('#issuePreview'), /other\.html/);
  await other.uncheck();
  assert.equal(await page.inputValue('#issuePreview'), body);
  await page.fill('#issueNote', '长'.repeat(1000));
  assert.equal(new URL(await page.getAttribute('#issueOpen', 'href')).searchParams.has('body'), false);
  await page.fill('#issueNote', 'x'.repeat(61000));
  assert.match(await page.textContent('#issueHint'), /下载补丁/);
  await page.keyboard.press('Escape');
  sha = 'updated';
  await page.click('#submitChangeBtn');
  await page.waitForFunction(() => document.querySelector('#issueSubmitError').textContent.includes('doc.html'));
  assert.equal(await page.getAttribute('#issueOpen', 'href'), null);
  page.once('dialog', dialog => dialog.accept());
  await page.click('#issueDiscard');
  await page.waitForSelector('#issueSubmit', { state: 'hidden' });
  assert.match(await page.textContent('#submitChangeBtn'), /[(]1[)]/);
  assert.equal(await page.evaluate(() => mewWorkbench.editor.getValue()), original);
  assert.equal(await page.evaluate(() => mewWorkbench.documents.get('other.html').content), 'private draft');
  await page.goto('https://editor.test/project/');
  await page.selectOption('#provider', 'gitlab');
  await page.fill('#repository', 'group/sub/repo');
  await page.click('button[type=submit]');
  await page.waitForFunction(() => window.mewWorkbench);
  await page.evaluate(async text => {
    await mewWorkbench.openFile('doc.html');
    mewWorkbench.editor.setValue(text);
  }, text);
  await page.click('#submitChangeBtn');
  await page.waitForSelector('#issueOpen[href]');
  const gitlab = new URL(await page.getAttribute('#issueOpen', 'href'));
  assert.equal(gitlab.pathname, '/group/sub/repo/-/work_items/new');
  assert.equal(gitlab.searchParams.get('issue[description]'), await page.inputValue('#issuePreview'));
  await page.goto('https://editor.test/index.html');
  await page.waitForFunction(() => window.mewWorkbench);
  await page.click('#fileMenu summary');
  await page.click('#importIssueBtn');
  await page.fill('#issueInput', 'https://github.com/owner/repo/issues/7');
  await page.click('#issueReview');
  await page.waitForSelector('#issueList del');
  assert.deepEqual(await page.locator('#issueList del').allTextContents(), ['o', 'inal']);
  assert.deepEqual(await page.locator('#issueList ins').allTextContents(), ['校', '勘']);
  await page.click('#issueApply');
  await page.waitForSelector('#issueImport', { state: 'hidden' });
  assert.equal(await page.evaluate(() => mewWorkbench.editor.getValue()), text);
  assert.equal(await page.evaluate(() => mewWorkbench.documents.get('doc.html').dirty), true);
  await page.evaluate(() => mewWorkbench.editor.getModel().undo());
  assert.equal(await page.evaluate(() => mewWorkbench.editor.getValue()), original);
  await page.evaluate(() => mewWorkbench.editor.setValue('unsaved'));
  await page.evaluate(() => document.querySelector('#importIssueBtn').click());
  await page.fill('#issueInput', 'https://gitlab.com/group/sub/repo/-/issues/9');
  await page.click('#issueReview');
  await page.click('#issueApply');
  await page.waitForFunction(() => document.querySelector('#issueImportError').textContent);
  assert.equal(await page.evaluate(() => mewWorkbench.editor.getValue()), 'unsaved');
  assert.ok(requests.every(req => req.method() === 'GET' && !req.headers().authorization));
  assert.deepEqual(errors, []);
  console.log('Issue submission, import and undo passed');
} finally { await browser.close(); }
