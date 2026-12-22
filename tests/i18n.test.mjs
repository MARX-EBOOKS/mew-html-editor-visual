import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../public/i18n.js', import.meta.url), 'utf8');

function load(language) {
  const node = { data: '  审阅  ' };
  const element = {
    title: '查找',
    getAttribute(name) { return this[name] ?? null; },
    setAttribute(name, value) { this[name] = value; }
  };
  const document = {
    documentElement: {},
    createTreeWalker: () => ({ currentNode: node, nextNode() { return this.done ? null : this.done = node; } }),
    querySelectorAll: () => [element]
  };
  const window = {};
  vm.runInNewContext(source.replace(/const language = "[^"]+"/, `const language = "${language}"`),
    { window, document, NodeFilter: { SHOW_TEXT: 4 } });
  return { t: window.MewTranslate, lang: document.documentElement.lang, node, element };
}

test('English translates shell labels and interpolates values only once', () => {
  const { t, lang, node, element } = load('en');
  assert.equal(lang, 'en');
  assert.equal(node.data, '  Review  ');
  assert.equal(element.title, 'Find');
  assert.equal(t`无法恢复 ${'文件{1}'}: ${'$&'}`, 'Could not restore 文件{1}: $&');
  assert.equal(t`未翻译 ${42}`, '未翻译 42');
});

test('Chinese and unsupported languages preserve source messages', () => {
  for (const language of ['zh-CN', 'unknown']) {
    const { t, lang, node } = load(language);
    assert.equal(lang, 'zh-CN');
    assert.equal(node.data, '  审阅  ');
    assert.equal(t`已创建 ${'PR'}：\n${'url'}`, '已创建 PR：\nurl');
  }
});

test('VS Code host uses the display language and passes the resolved locale to webviews', () => {
  for (const [language, locale, expected] of [
    ['en', 'en', 'Restoring PDF…'], ['zh-cn', 'zh-cn', '正在恢复 PDF…'], ['fr', 'en', 'Restoring PDF…']
  ]) {
    const module = { exports: {} };
    vm.runInNewContext(source, { module, require: () => ({ env: { language } }) });
    const t = module.exports;
    assert.equal(t.language, locale);
    assert.equal(t`正在恢复 PDF…`, expected);
  }
});
