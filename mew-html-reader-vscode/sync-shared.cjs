// Copy shared sources into the standalone VSIX.
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const check = process.argv.includes('--check');
function sync(file, source) {
  const target = path.join(__dirname, file);
  if (check) {
    if (!readFileSync(target).equals(source)) throw new Error(`${file} 已过期，请运行 npm run sync。`);
  } else writeFileSync(target, source);
}
for (const file of ['i18n.js', 'tag-panel.js', 'pdfdiff/pdf-connection.js', 'pdfdiff/pdf-review-provider.js', 'pdfdiff/pdf-selection-diff.js'])
  sync(file, readFileSync(path.join(__dirname, '..', 'public', file)));

// The native editor bridge and event listeners differ. Share only the selection handlers.
const selection = 'pdfdiff/pdf-selection.js';
const web = readFileSync(path.join(__dirname, '..', 'public', selection), 'utf8');
let native = readFileSync(path.join(__dirname, selection), 'utf8');
for (const block of [
  /^      const model = editor\.getModel\(\), entries =[\s\S]*?(?=^      if \(viewer && entries)/m,
  /^    const \{ locator \} = review, index = locator\.editorSourceIndex[\s\S]*?(?=^    if \(!target\))/m
]) {
  if (!block.test(web) || !block.test(native)) throw new Error('Missing shared PDF selection code');
  native = native.replace(block, () => web.match(block)[0].replace(/\r?\n/g, native.includes('\r\n') ? '\r\n' : '\n'));
}
sync(selection, Buffer.from(native));
