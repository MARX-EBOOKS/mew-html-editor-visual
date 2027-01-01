import { localTextDiff } from './pdfdiff/pdf-selection-diff.js';

const t = globalThis.MewTranslate || String.raw;
const lines = text => text.replace(/\r\n?/g, '\n').match(/[^\n]*\n|[^\n]+$/g) || [];
const noEol = '\\ No newline at end of file';
const invalid = () => { throw new Error(t`补丁格式无效或不完整`); };

function checkPath(path) {
  if (!path || /[\\:\x00-\x1f\x7f]/.test(path) || path.split('/').some(p => !p || /[. ]$/.test(p) || /^\.git$/i.test(p))) invalid();
  return path;
}

// Compare complete lines, retaining the final newline as part of the last token.
export function createPatch({ path, original, text }) {
  checkPath(path);
  const before = lines(original), after = lines(text);
  const ranges = [];
  let a = 0, b = 0;
  for (const part of localTextDiff(before, after, true, 1024, false).parts) {
    const start = a, target = b;
    a += lines(part.html).length;
    b += lines(part.pdf).length;
    if (!part.changed) continue;
    const last = ranges.at(-1);
    if (last && start - last.end <= 4) last.changes.push({ start, target, a, b });
    else ranges.push({ start, target, changes: [{ start, target, a, b }] });
    ranges.at(-1).end = a;
  }
  if (!ranges.length) return '';
  let patch = `--- a/${path}\n+++ b/${path}\n`;
  const range = (pos, count) => `${pos + (count ? 1 : 0)},${count}`;
  function emit(prefix, rows) {
    for (const row of rows) patch += prefix + row + (row.endsWith('\n') ? '' : '\n' + noEol + '\n');
  }
  for (const { start, target, changes, end } of ranges) {
    let pos = Math.max(0, start - 2);
    const dest = target - (start - pos), stop = Math.min(before.length, end + 2);
    const size = changes.at(-1).b + stop - end - dest;
    patch += `@@ -${range(pos, stop - pos)} +${range(dest, size)} @@\n`;
    for (const change of changes) {
      emit(' ', before.slice(pos, change.start));
      emit('-', before.slice(change.start, change.a));
      emit('+', after.slice(change.target, change.b));
      pos = change.a;
    }
    emit(' ', before.slice(pos, stop));
  }
  return patch;
}

export function parsePatch(body) {
  const payload = /^<!-- mew-patch ([A-Za-z0-9+/=]+) -->\r?$/m.exec(body);
  const source = payload ? new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(atob(payload[1]), c => c.charCodeAt(0))
  ) : body.replace(/\r\n?/g, '\n');
  const block = /^```diff\n([\s\S]*?)^```[ \t]*$/m.exec(source);
  // Trailing spaces in the last patch line are significant.
  const raw = (block?.[1] ?? source).replace(/\n+$/, '').split('\n');
  const files = new Map();
  let i = 0;
  while (i < raw.length) {
    if (!raw[i].startsWith('--- a/')) invalid();
    const path = checkPath(raw[i++].slice(6));
    if (files.has(path) || raw[i++] !== '+++ b/' + path) invalid();
    const hunks = [];
    files.set(path, hunks);
    let end = 0, delta = 0;
    while (raw[i]?.startsWith('@@ ')) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/.exec(raw[i++]);
      if (!header) invalid();
      const n = Number(header[2] ?? 1), m = Number(header[4] ?? 1);
      const start = Number(header[1]) - (n ? 1 : 0);
      if (!Number.isSafeInteger(start) || start < end || Number(header[3]) !== start + delta + (m ? 1 : 0)) invalid();
      const old = [], next = [];
      while (old.length < n || next.length < m) {
        const row = raw[i++];
        if (!row || !' +-'.includes(row[0])) invalid();
        let line = row.slice(1) + '\n';
        if (raw[i] === noEol) { i++; line = line.slice(0, -1); }
        if (row[0] !== '+') old.push(line);
        if (row[0] !== '-') next.push(line);
      }
      if (old.length !== n || next.length !== m || old.join('') === next.join('')) invalid();
      hunks.push({ start, old, next });
      end = start + n;
      delta += m - n;
    }
    if (!hunks.length) invalid();
  }
  return files;
}

export function applyPatch(path, text, hunks) {
  const rows = lines(text);
  const output = [];
  let pos = 0;
  for (const { start, old, next } of hunks) {
    if ((!old.length && rows.length) || old.some((line, i) => rows[start + i] !== line))
      throw new Error(t`${path} 第 ${start + 1} 行原文不匹配`);
    output.push(rows.slice(pos, start).join(''), next.join(''));
    pos = start + old.length;
  }
  output.push(rows.slice(pos).join(''));
  return output.join('').replaceAll('\n', text.includes('\r\n') ? '\r\n' : '\n');
}

function previewHunk({ start, old, next }) {
  const pre = document.createElement('pre');
  let first = 0;
  while (first < old.length && old[first] === next[first]) first++;
  pre.append(`L${start + first + 1}  `);
  const parts = localTextDiff(old.join(''), next.join(''), true, 1024, false).parts;
  for (const [i, part] of parts.entries()) {
    if (!part.changed) {
      const chars = Array.from(part.html);
      const left = i ? 32 : 0, right = i < parts.length - 1 ? 32 : 0;
      pre.append(chars.length <= left + right ? part.html :
        chars.slice(0, left).join('') + '…' + chars.slice(chars.length - right).join(''));
      continue;
    }
    for (const [tag, value] of [['del', part.html], ['ins', part.pdf]]) {
      if (!value) continue;
      const mark = document.createElement(tag);
      mark.textContent = value.replaceAll('\n', '↵\n');
      pre.append(mark);
    }
  }
  return pre;
}

const field = name => document.getElementById('issue' + name);
function show(mode) {
  const dialog = field(mode);
  field(mode + 'Error').textContent = '';
  dialog.showModal();
  return dialog;
}

export async function submitIssue(config, drafts, activePath, verify, discard) {
  const dialog = show('Submit'), files = field('Files'), error = field('SubmitError');
  const open = field('Open'), remove = field('Discard');
  files.replaceChildren();
  drafts.sort((a, b) => Number(b.path === activePath) - Number(a.path === activePath));
  for (const draft of drafts) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = draft.path === activePath;
    draft.box = box;
    label.append(box, draft.path);
    files.append(label);
  }
  const github = config.provider === 'github';
  const host = config.apiUrl === 'https://api.github.com' ? 'https://github.com' : config.apiUrl.replace(/\/api\/v[34]$/, '');
  const repo = config.repository.split('/').map(encodeURIComponent).join('/');
  const url = new URL(config.issueUrl || host + '/' + repo + (github ? '/issues/new' : '/-/work_items/new'));
  const title = field('Title'), note = field('Note'), preview = field('Preview');
  const changes = field('Changes');
  let patch, info, automaticTitle = '', generation = 0;
  title.value = note.value = '';
  const selected = () => drafts.filter(d => d.box.checked);
  async function choose() {
    const selection = selected();
    const revision = ++generation;
    open.removeAttribute('href');
    field('Copy').disabled = field('Download').disabled = true;
    remove.disabled = !selection.length;
    preview.value = error.textContent = field('Hint').textContent = '';
    changes.replaceChildren();
    if (!selection.length) {
      field('Hint').textContent = t`请选择要投稿的本地草稿`;
      return;
    }
    field('Hint').textContent = t`正在核对原文…`;
    try {
      for (const draft of selection) {
        if (draft.patch === undefined) {
          await verify(draft);
          draft.patch = createPatch(config.issueRoot ? { ...draft, path: config.issueRoot + '/' + draft.path } : draft);
        }
      }
      if (generation !== revision || files.onchange !== choose || !dialog.open) return;
      patch = selection.map(d => d.patch).join('');
      if (!patch) throw new Error(t`没有可提交的差异`);
      for (const [path, hunks] of parsePatch(patch)) {
        const heading = document.createElement('strong');
        heading.textContent = path;
        changes.append(heading, ...hunks.map(previewHunk));
      }
      const bases = selection.map(d => `- ${d.path} @ ${d.baseVersion}`).join('\n');
      info = config.issueUrl ? `${config.repository} /${config.issueRoot}\n${bases}` :
        `${config.repository}@${config.branch} /${config.root}\n${bases}`;
      info += '\n\n' + Array.from(changes.children, el => el.outerHTML.replaceAll('\n', '<br>')).join('\n\n');
      // Keep the exact unified patch for import without rendering the lines twice.
      const bytes = new TextEncoder().encode(patch);
      info += '\n\n<!-- mew-patch ' + btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')) + ' -->';
      if (!title.value || title.value === automaticTitle) {
        automaticTitle = t`[校勘] ${selection[0].path}（共 ${selection.length} 个文件）`;
        title.value = automaticTitle;
      }
      field('Copy').disabled = field('Download').disabled = false;
      update();
    } catch (e) {
      if (generation !== revision || files.onchange !== choose) return;
      field('Hint').textContent = '';
      error.textContent = e.message;
    }
  }
  function update() {
    if (field('Copy').disabled) return;
    const body = `${info}\n\n${note.value}`;
    preview.value = body;
    url.searchParams.set(github ? 'title' : 'issue[title]', title.value);
    const key = github ? 'body' : 'issue[description]';
    const attach = body.length > 60000;
    if (!attach) url.searchParams.set(key, body);
    const long = attach || url.href.length > 7500;
    if (long) url.searchParams.delete(key);
    field('Hint').textContent = attach ? t`请下载补丁并在投稿页面附加，另填说明。` :
      long ? t`请复制正文，在投稿页面粘贴。` : t`已预填正文，请在投稿页面确认发布。草稿将保留。`;
    field('Open').href = url.href;
  }
  title.oninput = note.oninput = update;
  files.onchange = choose;
  remove.onclick = async () => {
    const selection = selected();
    const paths = selection.map(d => d.path).join('\n');
    if (!selection.length || !confirm(t`放弃以下本地草稿并重新加载原文？\n${paths}`)) return;
    ++generation;
    files.inert = remove.disabled = field('Copy').disabled = field('Download').disabled = true;
    open.removeAttribute('href');
    try {
      await discard(selection);
      if (files.onchange === choose) dialog.close();
    } catch (e) {
      if (files.onchange === choose) { await choose(); error.textContent = e.message; }
    } finally { files.inert = false; }
  };
  field('Copy').onclick = async () => {
    try { await navigator.clipboard.writeText(preview.value); field('SubmitError').textContent = t`已复制`; }
    catch { preview.parentElement.open = true; preview.select(); field('SubmitError').textContent = t`请手动复制选中的正文`; }
  };
  field('Download').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([patch], { type: 'text/plain;charset=utf-8' }));
    link.download = 'mew.patch';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  };
  await choose();
}

async function readIssue(input) {
  const match = /^https:\/\/(github\.com|gitlab\.com)\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:-\/)?(?:issues|work_items)\/(\d+)\/?$/.exec(input.trim());
  if (!match) return input;
  const [, host, repo, id] = match;
  const github = host === 'github.com';
  const response = await fetch(github ? `https://api.github.com/repos/${repo}/issues/${id}` :
    `https://gitlab.com/api/v4/projects/${encodeURIComponent(repo)}/issues/${id}`, { credentials: 'omit' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const issue = await response.json();
  return (github ? issue.body : issue.description) || '';
}

export function importIssue(docs, openFile, root = '') {
  const dialog = show('Import'), input = field('Input'), file = field('File'), list = field('List');
  const error = field('ImportError'), apply = field('Apply'), review = field('Review');
  function reset() {
    list.replaceChildren();
    error.textContent = '';
    apply.disabled = true;
  }
  input.value = file.value = '';
  input.oninput = reset;
  reset();
  file.onchange = async () => {
    if (!file.files[0]) return;
    reset();
    try { input.value = await file.files[0].text(); reset(); } catch (e) { error.textContent = e.message; }
  };
  review.onclick = async () => {
    reset();
    review.disabled = true;
    try {
      const source = input.value;
      const body = await readIssue(source);
      if (!dialog.open || input.value !== source) return;
      const files = new Map();
      for (const [name, hunks] of parsePatch(body)) {
        const path = root && name.startsWith(root + '/') ? name.slice(root.length + 1) : name;
        if (files.has(path)) invalid();
        files.set(path, hunks);
      }
      for (const [path, hunks] of files) {
        const heading = document.createElement('strong');
        heading.textContent = path;
        list.append(heading);
        for (const hunk of hunks) {
          const label = document.createElement('label');
          const box = document.createElement('input');
          box.type = 'checkbox';
          box.checked = true;
          hunk.box = box;
          label.append(box, previewHunk(hunk));
          list.append(label);
        }
      }
      apply.disabled = false;
      apply.onclick = async () => {
        apply.disabled = review.disabled = input.disabled = file.disabled = true;
        try {
          const selected = [...files].map(([path, hunks]) => [path, hunks.filter(h => h.box.checked)]).filter(([, h]) => h.length);
          if (!selected.length) throw new Error(t`请勾选要应用的修改`);
          for (const [path] of selected) if (!docs.has(path)) await openFile(path);
          if (!dialog.open || input.value !== source) return;
          const edits = selected.map(([path, hunks]) => {
            const doc = docs.get(path);
            if (!doc?.editable || doc.dirty) throw new Error(t`请先检查文件是否存在、可编辑且已保存：${path}`);
            return [doc.model, applyPatch(path, doc.content, hunks)];
          });
          for (const [model, text] of edits) {
            model.pushStackElement();
            model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => []);
            model.pushStackElement();
          }
          dialog.close();
          await openFile(selected[0][0]);
        } catch (e) { error.textContent = e.message; }
        finally { apply.disabled = review.disabled = input.disabled = file.disabled = false; }
      };
    } catch (e) { error.textContent = e.message; }
    finally { review.disabled = false; }
  };
}
