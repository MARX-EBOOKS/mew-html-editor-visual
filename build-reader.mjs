import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exists, normalizedVolumes, pageOrder, scanPageFiles } from './reader-library.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: Object.fromEntries(['repo', 'provider', 'branch', 'source', 'root', 'out', 'pdf-base']
    .map(key => [key, { type: 'string' }]))
});
const { repo: repository, provider = 'github', branch = 'main', root = '' } = args;
if (!['github', 'gitlab'].includes(provider) || !/^[^/?#\s]+(?:\/[^/?#\s]+)+$/.test(repository || '') || !branch)
  throw Error('Usage: node build-reader.mjs --repo owner/repo [--source checkout] [--root series] [--pdf-base https://host/] [--out dist-reader]');
if (root && (root.includes('\\') || root.split('/').some(part => !part || part === '.' || part === '..')))
  throw Error('Use a repository-relative series directory for --root');
const base = resolve(args.source || '.', root);
const out = resolve(args.out || 'dist-reader');
const configFile = join(base, await exists(join(base, '.mew-reader.json')) ? '.mew-reader.json' : 'mew-reader.json');
const config = JSON.parse((await readFile(configFile, 'utf8')).replace(/^\uFEFF/, ''));
function external(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('Expected a public HTTP(S) PDF URL');
  return url.href;
}
const pdfBase = args['pdf-base'] && external(args['pdf-base'].replace(/\/?$/, '/'));
const volumes = [];
for (const { id, title, shortTitle, directory, pattern, explicitPages, toc, pdf } of normalizedVolumes(config, { requirePdf: false })) {
  const path = resolve(base, directory);
  const dir = relative(base, path).split(sep).join('/');
  if (dir.startsWith('../') || dir === '..' || resolve(base, dir) !== path || dir.includes(':'))
    throw Error('Volume outside series: ' + id);
  const entries = await scanPageFiles({ kind: 'file', path }, pattern, explicitPages);
  if (!entries.size) continue;
  if (volumes.some(volume => volume.id === id)) throw Error('Duplicate volume ' + id);
  const pages = [...entries.keys()].sort(pageOrder);
  const files = Object.fromEntries(pages.map(page => [page, [dir, entries.get(page)].filter(Boolean).join('/')]));
  const pdfUrl = /^https?:\/\//i.test(pdf) ? external(pdf) :
    pdf && pdfBase ? new URL(encodeURIComponent(basename(pdf.replaceAll('\\', '/'))), pdfBase).href : '';
  volumes.push({ id, title, shortTitle, toc, pages, files, pdfUrl });
}
if (!volumes.length) throw Error('No HTML pages found in ' + base);

await mkdir(out);
const asset = name => readFile(join(here, 'public', name), 'utf8');
const write = (name, data) => writeFile(join(out, name), data);
const copy = (src, dest) => cp(join(here, src), join(out, dest), { recursive: true });
for (const name of ['reader.css', 'reader-app.js', 'editor-core.js', 'tag-panel.js', 'i18n.js',
  'titlebar-test.js', 'titlebar-test-reader.json', 'git-platform.js', 'issue.js', 'pdfdiff'])
  await copy('public/' + name, name);
await copy('node_modules/monaco-editor/min', 'monaco/min');
for (const name of ['cmaps', 'standard_fonts', 'wasm', 'web/images', 'web/pdf_viewer.css',
  'build/pdf.mjs', 'build/pdf.worker.mjs', 'web/pdf_viewer.mjs', 'LICENSE'])
  await copy('node_modules/pdfjs-dist/' + name, 'vendor/pdfjs/' + name.replace(/\.mjs$/, '.js'));
await write('reader-ui.js', (await asset('reader-ui.js')).replaceAll('"/vendor/pdfjs/', '"./vendor/pdfjs/').replaceAll('.mjs"', '.js"'));

const library = { git: { repository, branch, provider, root }, volumes };
await write('library.js', `window.MewIssueReader = ${JSON.stringify(library)};
window.MewIssueReader.settings = patch => {
  const key = 'mew.reader.settings';
  const settings = JSON.parse(localStorage.getItem(key) || '{}');
  if (patch) localStorage.setItem(key, JSON.stringify(Object.assign(settings, patch)));
  return settings;
};
`);
const dialog = (await asset('index.html')).match(/<dialog [^>]*id="issueSubmit"[\s\S]*?<\/dialog>/)[0];
const styles = (await asset('styles.css')).split(/\r?\n/).filter(line => /^(?:\.issueDialog|#issue|\.dialogActions|dialog\b)/.test(line));
await write('reader.html', (await asset('reader.html'))
  .replace('href="/vendor/', 'href="./vendor/').replace('src="/monaco/', 'src="./monaco/')
  .replace('</head>', `<style>
${styles.join('\n')}
#splitViewBtn, .no-pdf :is(.scan-pane,.pane-splitter,#reviewBtn,#replacementMenu){display:none!important}
.no-pdf .reader-grid{grid-template-columns:minmax(0,1fr)}
.no-pdf .text-pane{height:100%}
</style></head>`)
  .replace(/<button id="saveBtn"[^>]*>.*?<\/button>/, '<button id="saveBtn" title="Ctrl+S">保存到本地</button><button id="submitChangeBtn">提出修改</button>')
  .replace('<script src="i18n.js"></script>', () => dialog + '\n<script src="i18n.js"></script><script src="library.js"></script><script src="git-platform.js"></script>'));
console.log(out, volumes.length, 'volumes,', volumes.reduce((n, v) => n + v.pages.length, 0), 'pages,', volumes.filter(v => v.pdfUrl).length, 'external PDFs');
