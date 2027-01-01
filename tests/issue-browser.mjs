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
  const diff = 'L1  &#60;p&#62;<del><code>o</code></del><ins><code>校</code></ins>rig<del><code>inal</code></del><ins><code>勘</code></ins>&#60;/p&#62;';
  assert.ok(body.includes(diff), body);
  assert.ok(!body.includes('```diff') && !body.includes('<br>'));
  assert.ok(!body.includes('private draft'));
  await page.selectOption('#issueFormat', 'diff');
  const redGreen = await page.inputValue('#issuePreview');
  assert.equal(await page.textContent('#issueChanges pre'), redGreen.split('```diff\n')[1].split('\n```')[0]);
  assert.deepEqual(await page.locator('#issueChanges del').allTextContents(), ['- o', '- inal']);
  assert.deepEqual(await page.locator('#issueChanges ins').allTextContents(), ['+ 校', '+ 勘']);
  assert.notEqual(await page.locator('#issueChanges ins').first().evaluate(el => getComputedStyle(el).backgroundColor),
    await page.locator('#issueChanges del').first().evaluate(el => getComputedStyle(el).backgroundColor));
  await page.fill('#issueNote', '校改说明 <b>原样</b>');
  assert.equal(await page.textContent('#issueChanges > div:last-child'), '校改说明 <b>原样</b>');
  await page.fill('#issueNote', '');
  assert.ok(redGreen.includes('```diff\n') && redGreen.includes('\n- o\n+ 校\n') && !redGreen.includes('<ins>'));
  assert.equal(new URL(await page.getAttribute('#issueOpen', 'href')).searchParams.get('body'), redGreen);
  await page.selectOption('#issueFormat', 'inline');
  assert.equal(await page.textContent('#issueChanges pre'), 'L1  <p>o校riginal勘</p> ');
  assert.equal(await page.inputValue('#issuePreview'), body);
  assert.equal(await page.textContent('#saveBtn'), '保存到本地');
  const corrections = page.locator('#issueFiles > div > div > div > button');
  assert.equal(await corrections.count(), 2);
  await corrections.last().click();
  const later = await page.inputValue('#issuePreview');
  assert.equal(await page.textContent('#issueChanges ins'), '勘');
  assert.match(await page.inputValue('#issueTitle'), /L1 C8/);
  await corrections.first().click();
  const first = await page.inputValue('#issuePreview');
  assert.equal(await page.textContent('#issueChanges ins'), '校');
  assert.deepEqual(await page.evaluate(async ({ first, later, original }) => {
    const { applyPatch, parsePatch } = await import('./issue.js');
    const apply = (text, body) => applyPatch('doc.html', text, parsePatch(body).get('doc.html'));
    return [apply(original, later), apply(apply(original, later), first)];
  }, { first, later, original }), ['<p>orig勘</p>\n', text]);
  await page.locator('#issueFiles > div > div > button').first().click();
  assert.match(await page.inputValue('#issueTitle'), /doc.html L1$/);
  assert.equal(await page.inputValue('#issuePreview'), body);
  await page.locator('#issueFiles > div > button').first().click();
  assert.doesNotMatch(await page.inputValue('#issueTitle'), / L1/);
  assert.equal(await page.inputValue('#issuePreview'), body);
  const other = page.locator('#issueFiles > div').filter({ hasText: 'other.html' }).locator(':scope > input');
  await other.check();
  await page.waitForSelector('#issueOpen[href]');
  assert.match(await page.inputValue('#issuePreview'), /other\.html/);
  await other.uncheck();
  assert.equal(await page.inputValue('#issuePreview'), body);
  for (const note of ['长'.repeat(1000), 'x'.repeat(61000)]) {
    await page.fill('#issueNote', note);
    assert.equal(new URL(await page.getAttribute('#issueOpen', 'href')).searchParams.get('body'), body + note);
    assert.match(await page.textContent('#issueHint'), /完整正文/);
  }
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
  assert.ok(gitlab.searchParams.get('issue[description]').includes('L1  &#60;p&#62;{-o-}{+校+}rig{-inal-}{+勘+}&#60;/p&#62;'));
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
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const { submitIssue } = await import('./issue.js');
    await submitIssue({ provider: 'github', apiUrl: 'https://api.github.com', repository: 'org/books', branch: 'main', root: '' },
      [{ path: 'rows.html', original: 'a\nb\nc\n', text: 'FIRST\nSECOND\nTHIRD\n', baseVersion: 'v1' }],
      'rows.html', async () => {});
  });
  const lineButtons = page.locator('#issueFiles > div > div > button');
  assert.equal(await lineButtons.count(), 3);
  await lineButtons.nth(1).click();
  const second = new URL(await page.getAttribute('#issueOpen', 'href'));
  assert.match(second.searchParams.get('title'), /rows.html L2/);
  assert.equal(second.searchParams.get('body'), await page.inputValue('#issuePreview'));
  assert.equal(await page.textContent('#issueChanges ins'), 'SECOND');
  assert.ok(await page.isDisabled('#issueDiscard'));
  const downloading = page.waitForEvent('download');
  await page.click('#issueDownload');
  const patch = await readFile(await (await downloading).path(), 'utf8');
  assert.equal(patch, '--- a/rows.html\n+++ b/rows.html\n@@ -2,1 +2,1 @@\n-b\n+SECOND\n');
  assert.ok(second.searchParams.get('body').includes(Buffer.from(patch).toString('base64')));
  await page.locator('#issueFiles > div > div > input').last().check();
  assert.deepEqual(await page.locator('#issueChanges ins').allTextContents(), ['SECOND', 'THIRD']);
  await lineButtons.last().click();
  assert.equal(await page.textContent('#issueChanges ins'), 'THIRD');
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const { submitIssue } = await import('./issue.js');
    await submitIssue({ provider: 'gitea', apiUrl: 'https://git.test', repository: 'org/books', issueRoot: 'books' },
      [{ path: 'rows.html', original: 'a\nb\nc\nd\n', text: 'new\na\nc\nlast\n', baseVersion: 'v1' }],
      'rows.html', async () => {});
  });
  await lineButtons.last().click();
  const applySelected = () => page.evaluate(async () => {
    const { parsePatch, applyPatch } = await import('./issue.js');
    const path = 'books/rows.html';
    return applyPatch(path, 'a\nb\nc\nd\n', parsePatch(document.querySelector('#issuePreview').value).get(path));
  });
  assert.equal(await applySelected(), 'a\nb\nc\nlast\n');
  const rows = page.locator('#issueFiles > div > div > input');
  await rows.nth(1).check();
  assert.equal(await applySelected(), 'a\nc\nlast\n');
  await page.locator('#issueFiles > div > input').click();
  assert.equal(await applySelected(), 'new\na\nc\nlast\n');
  assert.ok(await page.isEnabled('#issueDiscard'));
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const { submitIssue } = await import('./issue.js');
    await submitIssue({ provider: 'gitea', apiUrl: 'https://git.test', repository: 'org/books', issueRoot: 'books' },
      [{ path: 'rows.html', original: 'a\nb\nc\nd\n', text: 'X\nYbZ\nc\nd\n', baseVersion: 'v1' }],
      'rows.html', async () => {});
  });
  await corrections.last().click();
  assert.equal(await applySelected(), 'a\nbZ\nc\nd\n');
  await rows.first().check();
  assert.equal(await applySelected(), 'X\nbZ\nc\nd\n');
  await lineButtons.last().click();
  assert.equal(await applySelected(), 'a\nYbZ\nc\nd\n');
  await page.locator('#issueFiles > div > button').click();
  assert.equal(await applySelected(), 'X\nYbZ\nc\nd\n');
  await page.keyboard.press('Escape');
  const gitea = new URL(await page.evaluate(async () => {
    const { submitIssue } = await import('./issue.js');
    const config = { provider: 'gitea', apiUrl: 'https://git.test', repository: 'org/books',
      issueUrl: 'https://git.test/org/books/issues/new', issueRoot: 'MEW_BRIEF' };
    const suffix = ' unchanged'.repeat(500);
    await submitIssue(config, [{ path: '22.html', original: 'Bismarcks z' + suffix, text: '<b>Bismarcks</b> ' + suffix }],
      '22.html', async () => {});
    return document.querySelector('#issueOpen').href;
  }));
  assert.equal(await corrections.count(), 3);
  await corrections.first().click();
  const opening = await page.inputValue('#issuePreview');
  await corrections.nth(1).click();
  const closing = await page.inputValue('#issuePreview');
  assert.ok(closing.length < 500 && !closing.includes('unchanged'));
  assert.equal(await page.evaluate(async ({ opening, closing }) => {
    const { applyPatch, parsePatch } = await import('./issue.js');
    const path = 'MEW_BRIEF/22.html';
    const apply = (text, body) => applyPatch(path, text, parsePatch(body).get(path));
    return apply(apply('Bismarcks z', opening), closing);
  }, { opening, closing }), '<b>Bismarcks</b> z');
  assert.equal(gitea.pathname, '/org/books/issues/new');
  assert.ok(gitea.href.length < 7500 && gitea.searchParams.get('body').includes('mew-patch-gzip'));
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('#importIssueBtn').click());
  await page.fill('#issueInput', gitea.searchParams.get('body'));
  await page.click('#issueReview');
  await page.waitForSelector('#issueList ins');
  assert.deepEqual(await page.locator('#issueList ins').allTextContents(), ['<b>', '</b>']);
  assert.ok(gitea.searchParams.get('body').includes('<ins><code>&#60;b&#62;</code></ins>Bismarcks<ins><code>&#60;/b&#62;</code></ins> <del><code>z</code></del>'));
  assert.ok(requests.every(req => req.method() === 'GET' && !req.headers().authorization));
  assert.deepEqual(errors, []);
  console.log('Issue submission, import and undo passed');
} finally { await browser.close(); }
