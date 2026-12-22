// index.html UI: layout, tree, tabs, preview, theme and workbench controls.
(() => {
  const t = globalThis.MewTranslate || String.raw;
  const byId = id => document.getElementById(id);
  const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const fileLabel = path => path.split('/').pop() || path || 'Untitled';

  const footer = window.MewEditorCore.footer;
  const { notify, setLanguage, setPosition } = footer;

  function setupLayout() {
    const key = 'mew-editor-layout-v1';
    const root = document.documentElement;
    const main = document.querySelector('main');
    const defaults = { tree: 220, preview: 340, treeOpen: true, previewOpen: true };
    const closeAt = 24;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
    const layout = { ...defaults };
    for (const name of ['tree', 'preview']) {
      if (Number.isFinite(saved?.[name])) layout[name] = saved[name];
    }
    for (const name of ['treeOpen', 'previewOpen']) {
      if (typeof saved?.[name] === 'boolean') layout[name] = saved[name];
    }
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const persist = () => {
      try { localStorage.setItem(key, JSON.stringify(layout)); } catch {}
    };
    const limits = name => {
      const otherName = name === 'tree' ? 'preview' : 'tree';
      const other = layout[`${otherName}Open`] ? layout[otherName] : 0;
      const min = name === 'tree' ? 140 : 200;
      return [min, Math.max(min, main.clientWidth - 332 - other)];
    };
    function render() {
      for (const name of ['tree', 'preview']) {
        const [min, max] = limits(name);
        layout[name] = clamp(layout[name], min, max);
        root.style.setProperty(`--${name}-width`, `${layout[name]}px`);
        const splitter = byId(`${name}Splitter`);
        const pane = byId(name === 'tree' ? 'explorerPane' : 'previewPane');
        const toggle = byId(`${name}PaneToggle`);
        const open = layout[`${name}Open`];
        root.classList.toggle(`${name}-pane-closed`, !open);
        pane.hidden = !open;
        splitter.hidden = !open;
        toggle.textContent = t`${open ? t`隐藏` : t`显示`}${name === 'tree' ? t`文件树` : t`预览`}`;
        toggle.setAttribute('aria-pressed', String(open));
        splitter.setAttribute('aria-valuemin', min);
        splitter.setAttribute('aria-valuemax', max);
        splitter.setAttribute('aria-valuenow', Math.round(layout[name]));
      }
    }
    function setPaneOpen(name, open) {
      layout[`${name}Open`] = open;
      render();
      persist();
    }
    for (const name of ['tree', 'preview']) {
      const splitter = byId(`${name}Splitter`);
      const direction = name === 'tree' ? 1 : -1;
      byId(`${name}PaneToggle`).addEventListener('click', () => setPaneOpen(name, !layout[`${name}Open`]));
      splitter.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const x = event.clientX;
        const width = layout[name];
        let requested = width;
        splitter.setPointerCapture(event.pointerId);
        splitter.focus();
        splitter.classList.add('dragging');
        document.body.classList.add('resizing');
        const move = moveEvent => {
          requested = width + direction * (moveEvent.clientX - x);
          layout[name] = requested;
          render();
        };
        const end = () => {
          splitter.removeEventListener('pointermove', move);
          for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) splitter.removeEventListener(type, end);
          if (splitter.hasPointerCapture(event.pointerId)) splitter.releasePointerCapture(event.pointerId);
          splitter.classList.remove('dragging');
          document.body.classList.remove('resizing');
          if (requested <= closeAt) {
            layout[name] = width;
            layout[`${name}Open`] = false;
          }
          render();
          persist();
        };
        splitter.addEventListener('pointermove', move);
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) splitter.addEventListener(type, end);
      });
      splitter.addEventListener('dblclick', () => {
        layout[name] = defaults[name];
        render();
        persist();
      });
      splitter.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const [min, max] = limits(name);
        layout[name] = event.key === 'Home' ? min : event.key === 'End' ? max
          : layout[name] + (event.key === 'ArrowRight' ? 1 : -1) * direction * (event.shiftKey ? 40 : 10);
        render();
        persist();
      });
    }
    window.addEventListener('mew-monaco-ready', ({ detail: { editor } }) => {
      for (const [index, name] of ['tree', 'preview'].entries()) {
        const toggle = byId(`${name}PaneToggle`);
        editor.addAction({
          id: `mew.view.${name}`, label: toggle.textContent,
          contextMenuGroupId: 'mew.view', contextMenuOrder: index + 1,
          run: () => setPaneOpen(name, !layout[`${name}Open`])
        });
      }
    });
    byId('layoutReset').addEventListener('click', () => {
      Object.assign(layout, defaults);
      render();
      persist();
      window.dispatchEvent(new Event('mew-tag-panel-reset'));
    });
    new ResizeObserver(render).observe(main);
    render();
  }

  const tree = (() => {
    let options;
    let checking = false;
    let renderedText = '';
    let refreshTimer = 0;
    let retryDelay = 1000;
    let selectedPath = null;
    let selectedType = null;

    function configure(nextOptions) {
      options = nextOptions;
      byId('tree').addEventListener('click', event => {
        if (!event.target.closest('.item')) select('', 'dir');
      });
    }

    function select(path, type) {
      selectedPath = path;
      selectedType = type;
      document.querySelectorAll('#tree .item').forEach(row => {
        const selected = row.dataset.path === path;
        row.classList.toggle('selected', selected);
        row.setAttribute('aria-selected', String(selected));
      });
    }

    function creationDirectory() {
      if (selectedPath === null) return options.activePath().split('/').slice(0, -1).join('/');
      return selectedType === 'dir' ? selectedPath : selectedPath.split('/').slice(0, -1).join('/');
    }

    async function load(rel = '', host = byId('tree'), open = new Set()) {
      const data = await options.read(rel);
      byId('rootPath').textContent = data.root;
      const box = rel ? document.createElement('div') : host;
      if (rel) box.className = 'indent';
      box.innerHTML = '';
      for (const entry of data.entries) {
        const row = document.createElement('div');
        row.className = 'item';
        row.dataset.path = entry.path;
        row.dataset.type = entry.type;
        row.title = entry.type === 'file' ? 'Click to open in this window.' : 'Click to expand.';
        row.innerHTML = `<span>${entry.type === 'dir' ? '+' : '-'}</span><span class="name">${escapeHtml(entry.name)}</span>`;
        row.tabIndex = 0;
        row.setAttribute('role', 'treeitem');
        row.classList.toggle('selected', entry.path === selectedPath);
        row.setAttribute('aria-selected', String(entry.path === selectedPath));
        if (entry.type === 'dir') row.setAttribute('aria-expanded', String(open.has(entry.path)));
        row.onfocus = () => select(entry.path, entry.type);
        row.onkeydown = event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            row.click();
          }
        };
        row.onclick = event => {
          event.stopPropagation();
          select(entry.path, entry.type);
          if (entry.type === 'dir') return toggle(row, entry.path).catch(error => notify(error.message));
          options.open(entry.path);
        };
        box.append(row);
        if (entry.type === 'dir' && open.has(entry.path)) {
          row.firstChild.textContent = '-';
          await load(entry.path, row, open);
        }
      }
      if (rel) host.after(box);
      box.querySelector(`.item[data-path="${CSS.escape(options.activePath())}"]`)?.classList.add('active');
    }

    async function toggle(row, rel) {
      const next = row.nextElementSibling;
      if (next?.classList.contains('indent')) {
        next.remove();
        row.setAttribute('aria-expanded', 'false');
        row.firstChild.textContent = '+';
        return;
      }
      row.firstChild.textContent = '-';
      row.setAttribute('aria-expanded', 'true');
      await load(rel, row);
      filter();
    }

    function openDirectories() {
      return new Set([...document.querySelectorAll(".item[data-type='dir']")]
        .filter(row => row.nextElementSibling?.classList.contains('indent'))
        .map(row => row.dataset.path));
    }

    async function refresh() {
      if (checking) {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refresh, 80);
        return;
      }
      checking = true;
      try {
        const nextTree = document.createElement('div');
        await load('', nextTree, openDirectories());
        const nextText = nextTree.textContent;
        // Restore the DOM even when a prior render was cleared without changing
        // the directory contents (for example while replacing application UI).
        if (renderedText !== nextText || !byId('tree').childElementCount) {
          byId('tree').replaceChildren(...nextTree.childNodes);
          if (renderedText) notify('File tree updated');
          filter();
        }
        renderedText = nextText;
        retryDelay = 1000;
      } catch (error) {
        notify(t`文件树加载失败：${error.message}`);
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refresh, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10000);
      } finally {
        checking = false;
      }
    }

    function scheduleRefresh() {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refresh, 80);
    }

    function filter() {
      const query = byId('treeFilter').value.toLowerCase();
      document.querySelectorAll('#tree .item').forEach(row => {
        row.hidden = row.dataset.type !== 'dir' && !row.dataset.path.toLowerCase().includes(query);
      });
    }

    function setActive(path = '') {
      select(path, 'file');
      document.querySelectorAll('#tree .item').forEach(row => {
        row.classList.toggle('active', row.dataset.path === path);
      });
    }

    function collapse() {
      document.querySelectorAll('#tree > .indent').forEach(element => element.remove());
      document.querySelectorAll('#tree .item[data-type="dir"]').forEach(row => {
        row.firstChild.textContent = '+';
        row.setAttribute('aria-expanded', 'false');
      });
    }

    async function reveal(path) {
      const parts = path.split('/');
      parts.pop();
      let parent = '';
      for (const part of parts) {
        parent += (parent ? '/' : '') + part;
        const row = document.querySelector(`#tree .item[data-path="${CSS.escape(parent)}"]`);
        if (row && !row.nextElementSibling?.classList.contains('indent')) await toggle(row, parent);
      }
      byId('treeFilter').value = '';
      filter();
      setActive(path);
      document.querySelector('#tree .active')?.scrollIntoView({ block: 'nearest' });
    }

    return { configure, refresh, scheduleRefresh, filter, setActive, collapse, reveal, creationDirectory };
  })();

  async function mountTagPanel({ tags, attrs, storageKey, onTag, onAttr, onNavigate, onEditorScale }) {
    byId('tagBar').innerHTML = [
      ...tags.map((tag, index) => `<button class="tag" data-i="${index}" title="${escapeHtml(tag.title)}">${escapeHtml(tag.label)}</button>`),
      '<span class="spacer"></span>',
      ...attrs.map((attr, index) => `<button class="tag attrTag" data-attr="${index}" title="${escapeHtml(attr.title)}">${escapeHtml(attr.label)}</button>`),
      '<span class="spacer"></span>',
      `<button id="tagPrevFileBtn" class="tag attrTag tagFileNav" data-nav="-1" title="${t`上一文件 · 自动保存`}">←</button>`,
      `<button id="tagNextFileBtn" class="tag attrTag tagFileNav" data-nav="1" title="${t`下一文件 · 自动保存`}">→</button>`
    ].join('');
    byId('tagBar').onclick = event => {
      const tag = event.target.closest('button[data-i]');
      const attr = event.target.closest('button[data-attr]');
      const nav = event.target.closest('button[data-nav]');
      if (tag) onTag(tags[Number(tag.dataset.i)]);
      if (attr) onAttr(attrs[Number(attr.dataset.attr)]);
      if (nav) onNavigate(Number(nav.dataset.nav));
    };
    let oldLayout = {};
    try { oldLayout = JSON.parse(localStorage.getItem('mew-editor-layout-v1') || '{}'); } catch {}
    const readerLinked = new URLSearchParams(location.search).has('readerSession');
    let settingsLoaded = false;
    const tagPanel = window.MewTagPanel.mount({
      content: '#tagBar',
      host: '.editorPane',
      keepFloatingInViewport: true,
      storageKey,
      initialEditorScale: oldLayout.editorScale,
      initialTagScale: oldLayout.scale,
      setEditorScale(scale) {
        document.documentElement.style.setProperty('--editor-scale', scale);
        onEditorScale(scale);
      },
      onScaleChange(patch) {
        if (settingsLoaded) fetch('/api/reader/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => notify(t`无法保存缩放设置`, true));
      },
      editorSelector: '#monacoEditor'
    });
    if (readerLinked) {
      try {
        const response = await fetch('/api/reader/settings');
        if (!response.ok) throw new Error(t`无法读取缩放设置`);
        const settings = await response.json();
        tagPanel.restoreScales(settings);
        settingsLoaded = true;
      } catch { notify(t`无法读取缩放设置`, true); }
    }
  }

  function editorScale() {
    return Math.min(1.6, Math.max(.8,
      Number.parseFloat(document.documentElement.style.getPropertyValue('--editor-scale')) || 1));
  }

  function renderTabs(documents, active) {
    const tabs = byId('tabs');
    tabs.innerHTML = [...documents].map(document => `<button draggable="true" class="tab${document === active ? ' active' : ''}" data-path="${escapeHtml(document.path)}" title="${escapeHtml(document.path)}"><span class="tabName">${escapeHtml(fileLabel(document.path))}${document.dirty ? ' *' : ''}</span><span class="tabClose" data-close="${escapeHtml(document.path)}" title="Close">×</span></button>`).join('');
    tabs.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function renderDocumentState(document, documents) {
    footer.setAvailable(Boolean(document), Boolean(document));
    const tagTitle = byId('tagPanelTitle');
    tagTitle.textContent = document ? t`标签 · ${fileLabel(document.path)}` : t`标签`;
    tagTitle.title = document?.path || '';
    byId('tagPrevFileBtn').disabled = !document;
    byId('tagNextFileBtn').disabled = !document;
    renderTabs(documents, document);
  }

  function themeColors() {
    const style = getComputedStyle(document.body);
    return { bg: style.getPropertyValue('--bg').trim(), ink: style.getPropertyValue('--ink').trim() };
  }

  function renderPreview({ path, cssText, html, rawUrl }) {
    const preview = byId('preview');
    preview.hidden = false;
    const dir = path.split('/').slice(0, -1).join('/');
    const { bg, ink } = themeColors();
    const css = `${cssText ? `<style>${cssText}</style>` : '<link rel="stylesheet" href="/mewde.css">'}<style>body{background:${bg};color:${ink}}</style>`;
    const baseUrl = rawUrl?.(dir, true) || `/raw/${encodeURI(dir)}${dir ? '/' : ''}`;
    preview.srcdoc = `<base href="${baseUrl}">` + css + html;
  }

  function clearPreview() {
    byId('preview').hidden = true;
    byId('preview').srcdoc = '';
  }

  function setTheme(dark) {
    document.body.classList.toggle('dark', dark);
    localStorage.setItem('mewDark', dark ? '1' : '0');
    byId('darkBtn').textContent = dark ? 'Light' : 'Dark';
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  }

  function closeMenus(except) {
    document.querySelectorAll('.menu[open]').forEach(menu => {
      if (menu !== except) menu.open = false;
    });
  }

  function askClose(document) {
    byId('closeMessage').textContent = t`${document.path} 有未保存的修改，是否保存？`;
    const dialog = byId('closeDialog');
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
      dialog.returnValue = 'cancel';
      dialog.showModal();
    });
  }

  function askFileName({ mode, directory, initialName = '' }) {
    const dialog = byId('fileDialog');
    const form = byId('fileDialogForm');
    const input = byId('fileNameInput');
    byId('fileDialogTitle').textContent = mode === 'new' ? t`新建文件` : t`另存为`;
    byId('fileDialogSubmit').textContent = mode === 'new' ? t`创建` : t`保存`;
    byId('fileDialogDirectory').textContent = directory || t`工作区根目录`;
    byId('fileDialogError').textContent = '';
    input.value = initialName;
    return new Promise(resolve => {
      const finish = value => {
        form.removeEventListener('submit', submit);
        dialog.querySelector('[data-cancel]').removeEventListener('click', cancel);
        dialog.removeEventListener('cancel', onCancel);
        resolve(value);
      };
      const cancel = () => { dialog.close(); finish(null); };
      const onCancel = event => { event.preventDefault(); cancel(); };
      const submit = event => {
        event.preventDefault();
        const name = input.value.trim();
        let error = '';
        if (!name) error = t`请输入文件名。`;
        else if (name === '.' || name === '..' || /[\\/:*?"<>|\u0000-\u001f]/.test(name)) error = t`文件名不能包含路径或 Windows 保留字符。`;
        else if (/[. ]$/.test(name)) error = t`文件名不能以空格或句点结尾。`;
        else if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) error = t`这是 Windows 保留文件名。`;
        if (error) { byId('fileDialogError').textContent = error; input.focus(); return; }
        dialog.close();
        finish(name);
      };
      form.addEventListener('submit', submit);
      dialog.querySelector('[data-cancel]').addEventListener('click', cancel);
      dialog.addEventListener('cancel', onCancel);
      dialog.showModal();
      input.focus();
      input.select();
    });
  }

  function bindWorkbench(actions) {
    byId('newFileBtn').onclick = () => actions.newFile(tree.creationDirectory());
    byId('saveBtn').onclick = actions.save;
    byId('saveAsBtn').onclick = actions.saveAs;
    byId('saveAllBtn').onclick = actions.saveAll;
    byId('undoBtn').onclick = actions.undo;
    byId('redoBtn').onclick = actions.redo;
    byId('findBtn').onclick = actions.find;
    footer.setNavigation(actions.navigate);
    byId('newWinBtn').onclick = actions.openWindow;
    byId('closeSavedBtn').onclick = () => actions.closeAll(true);
    byId('closeAllBtn').onclick = () => actions.closeAll(false);
    byId('darkBtn').onclick = actions.toggleDark;
    byId('fullBtn').onclick = toggleFullscreen;
    byId('refreshBtn').onclick = actions.refreshPreview;
    byId('openRawBtn').onclick = actions.openRaw;
    byId('treeRefreshBtn').onclick = tree.refresh;
    byId('treeCollapseBtn').onclick = tree.collapse;
    byId('treeRevealBtn').onclick = () => tree.reveal(actions.activePath()).catch(error => notify(error.message));
    byId('treeFilter').oninput = tree.filter;
    const tabs = byId('tabs');
    let draggedPath = null, dropMarker = null;
    const clearDropMarker = () => {
      if (dropMarker) dropMarker.style.boxShadow = '';
      dropMarker = null;
    };
    tabs.ondragstart = event => {
      const tab = event.target.closest('.tab');
      if (!tab || event.target.closest('[data-close]')) { event.preventDefault(); return; }
      draggedPath = tab.dataset.path;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', draggedPath);
    };
    tabs.ondragover = event => {
      if (draggedPath === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      clearDropMarker();
      const tab = event.target.closest('.tab');
      if (tab && tab.dataset.path !== draggedPath) {
        const rect = tab.getBoundingClientRect();
        dropMarker = tab;
        tab.style.boxShadow = `inset ${event.clientX < rect.left + rect.width / 2 ? 2 : -2}px 0 var(--ink)`;
      }
      const rect = tabs.getBoundingClientRect();
      if (event.clientX < rect.left + 28) tabs.scrollLeft -= 20;
      else if (event.clientX > rect.right - 28) tabs.scrollLeft += 20;
    };
    tabs.ondragleave = event => {
      if (!tabs.contains(event.relatedTarget)) clearDropMarker();
    };
    tabs.ondrop = event => {
      if (draggedPath === null) return;
      event.preventDefault();
      const tab = event.target.closest('.tab');
      const rect = tab?.getBoundingClientRect();
      const path = draggedPath;
      draggedPath = null;
      clearDropMarker();
      actions.moveTab(path, tab?.dataset.path, rect ? event.clientX >= rect.left + rect.width / 2 : true);
    };
    tabs.ondragend = () => { draggedPath = null; clearDropMarker(); };
    tabs.onclick = event => {
      const close = event.target.closest('[data-close]');
      if (close) return actions.closeDocuments([close.dataset.close]);
      const tab = event.target.closest('[data-path]');
      if (tab) actions.activateDocument(tab.dataset.path);
    };
    document.querySelectorAll('header details.menu').forEach(menu => {
      menu.onclick = event => {
        if (event.target.closest('button')) menu.open = false;
      };
      menu.addEventListener('keydown', event => {
        if (event.key === 'Escape') { menu.open = false; menu.querySelector('summary').focus(); }
      });
    });
    document.addEventListener('pointerdown', event => closeMenus(event.target.closest('.menu')));
    if (actions.submitChanges) {
      byId('newFileBtn').hidden = byId('saveAsBtn').hidden = true;
      byId('submitChangeBtn').hidden = byId('gitConfigBtn').hidden = false;
      byId('submitChangeBtn').onclick = actions.submitChanges;
      byId('gitConfigBtn').onclick = actions.configureGit;
    }
  }

  function setupHeaderActions() {
    const header = document.querySelector('body > header');
    const menu = header.querySelector('.topActions');
    const inline = header.querySelector('.inlineActions');
    if (!menu || !inline) return;
    const panel = menu.querySelector('.menuPanel');
    const windowActions = [...panel.children];
    const optionalActions = [...header.children].filter(node =>
      (node.matches('button') && node.id !== 'findBtn') || node.matches('label') || node.id === 'replacementMenu');
    const slots = optionalActions.map(node => {
      const slot = document.createComment('header action');
      node.before(slot);
      return slot;
    });
    let scheduled = false;
    const observer = new MutationObserver(schedule);
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        observer.disconnect();
        const focus = document.activeElement;
        optionalActions.forEach((node, index) => slots[index].after(node));
        inline.append(...windowActions);
        inline.hidden = false;
        menu.hidden = true;
        const style = getComputedStyle(header);
        const available = header.clientWidth - parseFloat(style.paddingRight);
        const fits = node => node.getBoundingClientRect().right - header.getBoundingClientRect().left <= available + 1;
        if (!fits(inline)) {
          panel.append(...inline.children);
          inline.hidden = true;
          menu.hidden = false;
          for (const node of [...optionalActions].reverse()) {
            if (fits(menu)) break;
            panel.prepend(node);
          }
        } else {
          menu.open = false;
        }
        if (focus instanceof HTMLElement && focus !== document.activeElement) {
          const target = menu.hidden && focus === menu.querySelector('summary')
            ? inline.querySelector('button')
            : !menu.open && panel.contains(focus) ? menu.querySelector('summary') : focus;
          target?.focus({ preventScroll: true });
        }
        observer.observe(header, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
      });
    }
    new ResizeObserver(schedule).observe(header);
    document.fonts.ready.then(schedule);
    schedule();
  }
  setupHeaderActions();
  setupLayout();
  window.MewEditorUI = {
    byId, notify, tree, mountTagPanel, editorScale, renderTabs, renderDocumentState,
    themeColors, renderPreview, clearPreview, setTheme, askClose, askFileName, bindWorkbench,
    isDark() { return document.body.classList.contains('dark'); },
    setReaderLinkedTitle() { document.title = t`MEW Monaco Editor · 阅读器联控`; },
    setLanguage, setPosition,
    showMonacoError(error) { notify(t`Monaco 加载失败：${error.message || error}`, true); }
  };
})();
