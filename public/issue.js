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
function lineChanges({ original, text }) {
  const changes = [];
  let start = 0, target = 0;
  for (const part of localTextDiff(lines(original), lines(text), true, 1024, false).parts) {
    const old = lines(part.html), next = lines(part.pdf);
    if (part.changed) {
      // Keep splits and joins together when there is no one-to-one correspondence.
      if (old.length && next.length && old.length !== next.length) {
        changes.push({ start, target, old, next });
      } else {
        for (let i = 0; i < Math.max(old.length, next.length); i++) {
          changes.push({ start: start + (old.length ? i : 0), target: target + (next.length ? i : 0),
            old: old.slice(i, i + 1), next: next.slice(i, i + 1) });
        }
      }
    }
    start += old.length;
    target += next.length;
  }
  return changes;
}

function splitLine(line) {
  const { start, old, next } = line;
  if (old.length !== 1 || next.length !== 1) return [];
  const parts = localTextDiff(old[0], next[0], true, 1024, false).parts.filter(p => p.changed);
  if (!parts.length || (parts.length === 1 && old[0].length <= 256)) return [];
  return parts.map((part, i) => {
    const left = old[0].slice(Math.max(parts[i - 1]?.end ?? 0, part.start - 64), part.start);
    const right = old[0].slice(part.end, Math.min(parts[i + 1]?.start ?? old[0].length, part.end + 64));
    return { start, column: part.start, left: Array.from(left).slice(-24).join(''),
      right: Array.from(right).slice(0, 24).join(''), before: part.html, after: part.pdf };
  });
}

function selectedPatch(path, draft) {
  const chosen = draft.changes.filter(c => c.box.checked || c.box.indeterminate);
  const insertions = chosen.some(c => !c.old.length);
  const changes = [];
  for (const line of chosen) {
    if (!line.items.length || (line.box.checked && line.items.length > 1)) {
      changes.push(line);
      continue;
    }
    const items = line.items.filter(c => c.box.checked);
    // Unified insertion hunks need context, which can include this row.
    if (insertions) changes.push({ ...line, next: [applyInline(path, line.old[0], items)] });
    else changes.push(...items);
  }
  const context = insertions || (draft.changes.length === 1 && changes[0]?.column === undefined) ? 2 : 0;
  return writePatch(path, draft.original, changes, context);
}

export function createPatch(draft) {
  return writePatch(draft.path, draft.original, lineChanges(draft), 2);
}

function writePatch(path, original, changes, context) {
  checkPath(path);
  if (!changes.length) return '';
  const before = lines(original);
  let patch = `--- a/${path}\n+++ b/${path}\n`, delta = 0;
  const range = (pos, count) => `${pos + (count ? 1 : 0)},${count}`;
  function emit(prefix, rows) {
    for (const row of rows) patch += prefix + row + (row.endsWith('\n') ? '' : '\n' + noEol + '\n');
  }
  for (let i = 0; i < changes.length;) {
    if (changes[i].column !== undefined) {
      const { start, column, left, before, after, right } = changes[i++];
      patch += '@@ mew-inline ' + JSON.stringify([start, column, left, before, after, right]) + '\n';
      continue;
    }
    const start = Math.max(0, changes[i].start - context), dest = start + delta;
    let pos = start, end = start;
    const first = i;
    do {
      const change = changes[i++];
      end = Math.min(before.length, change.start + change.old.length + context);
      delta += change.next.length - change.old.length;
    } while (context && i < changes.length && changes[i].start - context <= end);
    patch += `@@ -${range(start, end - start)} +${range(dest, end + delta - dest)} @@\n`;
    for (const change of changes.slice(first, i)) {
      emit(' ', before.slice(pos, change.start));
      emit('-', change.old);
      emit('+', change.next);
      pos = change.start + change.old.length;
    }
    emit(' ', before.slice(pos, end));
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
      if (raw[i].startsWith('@@ mew-inline ')) {
        const data = JSON.parse(raw[i++].slice('@@ mew-inline '.length));
        if (!Array.isArray(data) || data.length !== 6) invalid();
        const [start, column, left, before, after, right] = data;
        if (!Number.isSafeInteger(start) || start < end || !Number.isSafeInteger(column) ||
            data.slice(2).some(s => typeof s !== 'string' || s.includes('\r')) ||
            column < left.length || left.includes('\n') || [before, after, right].some(s => /\n[\s\S]/.test(s)) ||
            before === after || !(left || before || right)) invalid();
        const previous = hunks.at(-1);
        if (previous?.start === start && column < previous.column + previous.before.length) invalid();
        hunks.push({ start, column, left, before, after, right });
        end = start;
        continue;
      }
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/.exec(raw[i++]);
      if (!header) invalid();
      const n = Number(header[2] ?? 1), m = Number(header[4] ?? 1);
      const start = Number(header[1]) - (n ? 1 : 0);
      if (hunks.at(-1)?.column !== undefined && start === end) invalid();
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

function applyInline(path, row, items) {
  let pos = 0, output = '';
  for (const { start, column, left, before, after, right } of items) {
    const expected = left + before + right;
    let at = column;
    if (!row?.startsWith(expected, at - left.length)) {
      // An earlier accepted correction may have shifted a unique match.
      const match = row?.indexOf(expected) ?? -1;
      if (match < 0 || column === 0 || match !== row.lastIndexOf(expected)) at = -1;
      else at = match + left.length;
    }
    if (at < pos || (!right && at + before.length !== row.length) ||
        ((before + after).includes('\n') && at + before.length !== row.length))
      throw new Error(t`${path} 第 ${start + 1} 行原文不匹配`);
    output += row.slice(pos, at) + after;
    pos = at + before.length;
  }
  return output + row.slice(pos);
}

export function applyPatch(path, text, hunks) {
  const rows = lines(text);
  const output = [];
  let pos = 0;
  for (let i = 0; i < hunks.length;) {
    const { start, old, next, column } = hunks[i++];
    if (column !== undefined) {
      const first = i - 1;
      while (hunks[i]?.start === start) i++;
      output.push(rows.slice(pos, start).join(''), applyInline(path, rows[start], hunks.slice(first, i)));
      pos = start + 1;
      continue;
    }
    if ((!old.length && rows.length) || old.some((line, i) => rows[start + i] !== line))
      throw new Error(t`${path} 第 ${start + 1} 行原文不匹配`);
    output.push(rows.slice(pos, start).join(''), next.join(''));
    pos = start + old.length;
  }
  output.push(rows.slice(pos).join(''));
  return output.join('').replaceAll('\n', text.includes('\r\n') ? '\r\n' : '\n');
}

function previewHunk({ start, old, next, column, left, before, after, right }) {
  const pre = document.createElement('pre');
  let parts;
  if (column !== undefined) {
    pre.append(`L${start + 1} · C${column + 1}  `);
    parts = [{ html: left }, { changed: true, html: before, pdf: after }, { html: right }];
  } else {
    let first = 0;
    while (first < old.length && old[first] === next[first]) first++;
    pre.append(`L${start + first + 1}  `);
    parts = localTextDiff(old.join(''), next.join(''), true, 1024, false).parts;
  }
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

// Keep source HTML and Markdown literal while allowing the paragraph to wrap.
function issueMarkdown(block, format) {
  const diff = format === 'diff';
  return Array.from(block.childNodes, node => {
    const tag = node.localName;
    let text = node.textContent;
    if (diff) return (tag === 'ins' ? '+ ' : tag === 'del' ? '- ' : '  ') + text;
    text = text.replace(/[&<>\\`*_~[\]{}$|]/g, c => `&#${c.charCodeAt(0)};`);
    if (block.localName === 'strong') return `<strong>${text}</strong>`;
    if (!tag) return text;
    if (format === 'gitlab') return tag === 'ins' ? `{+${text}+}` : `{-${text}-}`;
    return `<${tag}><code>${text}</code></${tag}>`;
  }).join(diff ? '\n' : '');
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
    draft.changes = null;
    addChoice(files, draft, draft.path);
    draft.box.checked = draft.path === activePath;
  }
  const gitlab = config.provider === 'gitlab';
  const host = config.apiUrl === 'https://api.github.com' ? 'https://github.com' : config.apiUrl.replace(/\/api\/v[34]$/, '');
  const repo = config.repository.split('/').map(encodeURIComponent).join('/');
  const url = new URL(config.issueUrl || host + '/' + repo + (gitlab ? '/-/work_items/new' : '/issues/new'));
  const title = field('Title'), note = field('Note'), preview = field('Preview');
  const changes = field('Changes'), format = field('Format');
  const blocks = [], repository = document.createElement('div'), bases = document.createElement('ul');
  const description = document.createElement('div');
  let patch, info, summary, payload, automaticTitle = '', generation = 0;
  title.value = note.value = '';
  const selected = () => drafts.filter(d => d.box.checked || d.box.indeterminate);
  function addChoice(parent, entry, caption) {
    const group = document.createElement('div'), button = document.createElement('button');
    const box = entry.box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    button.type = 'button';
    button.append(caption);
    box.setAttribute('aria-label', button.textContent.slice(0, 120));
    group.append(box, button);
    parent.append(group);
    box.onchange = () => {
      for (const child of group.querySelectorAll('input')) {
        child.checked = box.checked;
        child.indeterminate = false;
      }
      for (let node = parent; node !== files; node = node.parentElement) {
        const children = Array.from(node.querySelectorAll(':scope > div > input'));
        const owner = node.firstElementChild;
        owner.checked = children.every(c => c.checked);
        owner.indeterminate = !owner.checked && children.some(c => c.checked || c.indeterminate);
      }
    };
    button.onclick = () => {
      for (const other of files.querySelectorAll('input')) other.checked = other.indeterminate = false;
      box.checked = true;
      box.onchange();
      choose(entry);
    };
    return group;
  }
  async function choose(focus) {
    const selection = selected();
    const revision = ++generation;
    open.removeAttribute('href');
    field('Copy').disabled = field('Download').disabled = true;
    remove.disabled = !selection.length || selection.some(d => d.box.indeterminate);
    preview.value = error.textContent = field('Hint').textContent = '';
    changes.replaceChildren();
    blocks.length = 0;
    if (!selection.length) {
      field('Hint').textContent = t`请选择要投稿的本地草稿`;
      return;
    }
    field('Hint').textContent = t`正在核对原文…`;
    try {
      for (const draft of selection) {
        if (draft.changes) continue;
        await verify(draft);
        if (generation !== revision || files.onchange !== choose || !dialog.open) return;
        draft.changes = lineChanges(draft);
        for (const line of draft.changes) {
          const pre = previewHunk(line);
          if (!line.old.length) pre.firstChild.textContent = `+L${line.target + 1}  `;
          const group = addChoice(draft.box.parentElement, line, pre);
          line.items = splitLine(line);
          if (line.items.length > 1) {
            for (const item of line.items) addChoice(group, item, previewHunk(item));
          } else if (line.items.length) line.items[0].box = line.box;
        }
      }
      const source = selection.map(d => {
        const path = config.issueRoot ? config.issueRoot + '/' + d.path : d.path;
        return selectedPatch(path, d);
      }).join('');
      if (!source) throw new Error(t`没有可提交的差异`);
      const bytes = new TextEncoder().encode(source);
      const compressed = bytes.length > 2048 && typeof CompressionStream !== 'undefined'
        ? await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer() : null;
      if (generation !== revision || files.onchange !== choose || !dialog.open) return;
      patch = source;
      const data = compressed ? new Uint8Array(compressed) : bytes;
      payload = `<!-- mew-patch${compressed ? '-gzip' : ''} ${btoa(Array.from(data, b => String.fromCharCode(b)).join(''))} -->`;
      for (const [path, hunks] of parsePatch(patch)) {
        const heading = document.createElement('strong');
        heading.textContent = path;
        blocks.push(heading);
        for (const hunk of hunks) {
          const pre = previewHunk(hunk);
          for (const node of pre.childNodes) {
            node.textContent = node.localName ? node.textContent.replaceAll('\n', '').replaceAll(' ', '·').replaceAll('\t', '⇥')
              : node.textContent.replaceAll('\n', ' ');
          }
          blocks.push(pre);
        }
      }
      repository.textContent = config.issueUrl ? `${config.repository} /${config.issueRoot}` :
        `${config.repository}@${config.branch} /${config.root}`;
      bases.replaceChildren();
      info = repository.textContent;
      for (const draft of selection) {
        const item = document.createElement('li');
        item.textContent = `${draft.path} @ ${draft.baseVersion}`;
        bases.append(item);
        info += '\n- ' + item.textContent;
      }
      if (!title.value || title.value === automaticTitle) {
        const draft = selection[0];
        const rows = selection.length === 1 && draft.changes.filter(c => c.box.checked || c.box.indeterminate);
        const line = rows.length === 1 && (draft.box.indeterminate || focus === rows[0]) && rows[0];
        automaticTitle = line
          ? t`[校勘] ${draft.path} L${(line.old.length ? line.start : line.target) + 1}`
          : t`[校勘] ${draft.path}（共 ${selection.length} 个文件）`;
        if (line && line.box.indeterminate) {
          const items = line.items.filter(c => c.box.checked);
          if (items.length === 1) automaticTitle += ` C${items[0].column + 1}`;
        }
        title.value = automaticTitle;
      }
      field('Copy').disabled = field('Download').disabled = false;
      render();
    } catch (e) {
      if (generation !== revision || files.onchange !== choose) return;
      field('Hint').textContent = '';
      error.textContent = e.message;
    }
  }
  function render() {
    if (field('Copy').disabled) return;
    const diff = format?.value === 'diff';
    summary = blocks.map(block => issueMarkdown(block, diff ? 'diff' : config.provider)).join(diff ? '\n' : '\n\n');
    changes.replaceChildren(repository, bases);
    changes.dataset.format = diff ? 'diff' : config.provider;
    if (diff) {
      const pre = document.createElement('pre');
      for (const line of summary.split('\n')) {
        if (pre.hasChildNodes()) pre.append('\n');
        if (/^[+-] /.test(line)) {
          const mark = document.createElement(line[0] === '+' ? 'ins' : 'del');
          mark.textContent = line;
          pre.append(mark);
        } else pre.append(line);
      }
      changes.append(pre);
      const fence = '`'.repeat((summary.match(/`{3,}/g) || []).reduce((n, run) => Math.max(n, run.length + 1), 3));
      summary = `${fence}diff\n${summary}\n${fence}`;
    } else changes.append(...blocks);
    changes.append(description);
    changes.scrollTop = 0;
    update();
  }
  function update() {
    if (field('Copy').disabled) return;
    description.textContent = note.value;
    description.hidden = !note.value;
    const body = `${info}\n\n${summary}\n\n${payload}\n\n${note.value}`;
    preview.value = body;
    url.searchParams.set(gitlab ? 'issue[title]' : 'title', title.value);
    const key = gitlab ? 'issue[description]' : 'body';
    url.searchParams.set(key, body);
    field('Hint').textContent = url.href.length > 7500 ?
      t`链接已包含完整正文。若平台拒绝长链接，请减少勾选的修改或缩短说明。` : t`已预填正文，请在投稿页面确认发布。草稿将保留。`;
    field('Open').href = url.href;
  }
  title.oninput = note.oninput = update;
  if (format) format.onchange = render;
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
      let body = await readIssue(source);
      const gzip = /^<!-- mew-patch-gzip ([A-Za-z0-9+/=]+) -->\r?$/m.exec(body);
      if (gzip) {
        const bytes = Uint8Array.from(atob(gzip[1]), c => c.charCodeAt(0));
        body = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      }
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
