import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

globalThis.window = globalThis;
const { createPatch, parsePatch, applyPatch } = await import('../public/issue.js');

test('Issue Markdown and raw multi-file patch round-trip with Unicode, blank lines and EOF', () => {
  const drafts = [
    { path: '卷 1/文.html', original: 'a\r\n<b>旧</b>\r\n\r\n', text: 'a\r\n<i>新</i>\r\n\r\n' },
    { path: 'empty.html', original: '', text: 'first\nlast  ' },
    { path: 'removed.html', original: 'x', text: '' },
    { path: 'newline.html', original: '--- a/file\n+++ b/file\n', text: '--- a/file\n+++ b/file' }
  ];
  const patch = drafts.map(createPatch).join('');
  for (const source of [patch, '说明\n\n```diff\n' + patch + '```\n\n注释']) {
    const files = parsePatch(source);
    assert.equal(files.size, drafts.length);
    for (const { path, original, text } of drafts) assert.equal(applyPatch(path, original, files.get(path)), text);
  }
  const result = spawnSync('git', ['apply', '--numstat'], { input: patch, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('Selected hunks use original line offsets and preserve untouched edits', () => {
  const path = 'book.html', original = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj';
  const text = 'new\n' + original.replace('i\n', '');
  const hunks = parsePatch(createPatch({ path, original, text })).get(path);
  assert.equal(hunks.length, 2);
  assert.equal(applyPatch(path, original, hunks), text);
  assert.equal(applyPatch(path, original, hunks.slice(1)), original.replace('i\n', ''));
  assert.throws(() => applyPatch(path, 'other' + original, hunks));
  assert.equal(createPatch({ path, original, text: original }), '');
});

test('Reject traversal, renames, incomplete patches and duplicate files', () => {
  const patch = createPatch({ path: 'doc.html', original: 'before\n', text: 'after\n' });
  for (const path of ['../secret', '/etc/data', 'x/../a', 'C:/bad', 'x\\y', '.git/config', 'x/.. /a'])
    assert.throws(() => parsePatch(patch.replaceAll('doc.html', path)));
  for (const bad of [patch + patch, patch.replace('doc.html', 'rename'), patch.slice(0, -7), 'no patch', patch.replace('+1,1', '+2,1')])
    assert.throws(() => parsePatch(bad));
});

test('Inline corrections check original text, column order and ambiguous shifts', () => {
  const path = 'book.html';
  const patch = (...items) => parsePatch('--- a/book.html\n+++ b/book.html\n' +
    items.map(item => '@@ mew-inline ' + JSON.stringify(item)).join('\n')).get(path);
  const first = [0, 1, 'a', 'b', 'BB', 'c'], last = [0, 3, 'c', 'd', 'D', '\n'];
  assert.equal(applyPatch(path, 'abcd\r\n', patch(first, last)), 'aBBcD\r\n');
  assert.equal(applyPatch(path, 'aBBcd\r\n', patch(last)), 'aBBcD\r\n');
  assert.throws(() => applyPatch(path, 'axcd\n', patch(first)));
  assert.throws(() => applyPatch(path, 'xabcabc\n', patch(first)));
  assert.throws(() => patch(last, first));
  assert.throws(() => patch(first, first));
  assert.throws(() => patch([0, 1, 'a', 'b', 'B']));
});
