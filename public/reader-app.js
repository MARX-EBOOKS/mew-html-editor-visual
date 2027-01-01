(() => {
  "use strict";
  const t = globalThis.MewTranslate || String.raw;
  const core = window.MewEditorCore;
  if (!core) throw new Error(t`MewEditorCore 未载入`);
  const tagPanel = window.MewTagPanel;
  if (!tagPanel) throw new Error(t`MewTagPanel 未载入`);
  const { DocumentModel, MonacoController, createChannel } = core;
  let monaco = null, source = null, tagEditor = null;
  const { tagMap, blockTagNames } = tagPanel;
  const blockSelector = [...blockTagNames].join(",");

  const ui = window.ReaderUI;
  if (!ui) throw new Error(t`ReaderUI 未载入`);
  const { byId, notify } = ui;
  const initialParams = new URLSearchParams(location.search);
  const issueReader = window.MewIssueReader;
  const git = window.MEWBackend;
  const LAST_VOLUME_KEY = "readerLastVolume";
  const LAST_PAGE_KEY = "readerLastPage";
  const requestedSession = /^[\w-]{1,128}$/.test(initialParams.get("sync") || "") ? initialParams.get("sync") : "";

  const state = {
    config: null,
    volume: null,
    page: null,
    pdfPage: null,
    document: new DocumentModel({ editable: false }),
    mode: "source",
    workspaceMode: !issueReader && (document.body.classList.contains("reader-only") || initialParams.get("view") === "reader") ? "reader" : "combined",
    syncSession: requestedSession,
    navigationRevision: 0,
    pendingPdfNavigation: null
  };
  let currentPdfPage = null, reviewPdfReady = Promise.resolve();
  let directoryRefreshTimer;
  let directoryRefreshRevision = 0;
  let syncChannel = null;
  let pairedWindow = null;
  let locateRevision = 0;
  let combineRequest = null;
  const editorPathCache = new Map();
  const documents = new Map();


  async function api(url, options) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }

  async function editorPathForPage(volume, page) {
    const key = `${volume}:${page}`;
    if (editorPathCache.has(key)) return editorPathCache.get(key);
    const link = await api(`/api/reader/link/${encodeURIComponent(volume)}/${encodeURIComponent(page)}`);
    editorPathCache.set(key, link.path);
    return link.path;
  }

  async function announceReaderPage() {
    if (!syncChannel || state.workspaceMode !== "reader" || state.page == null) return;
    const volume = state.volume;
    const page = state.page;
    try {
      const editorPath = await editorPathForPage(volume, page);
      if (volume !== state.volume || page !== state.page || !syncChannel) return;
      window.PdfSelection?.attachEditor(ui.getSourceEditor());
      syncChannel.postMessage({
        source: "reader", type: "reader-page", volume, page, path: editorPath
      });
    } catch (error) {
      notify(t`当前页无法在独立编辑器中打开：${error.message}`, true);
    }
  }

  async function receiveSyncMessage(message) {
    if (!message || message.source !== "editor" || state.workspaceMode !== "reader") return;
    if (combineRequest) {
      if (message.requestId === combineRequest.id) {
        if (message.type === "editor-combined") combineRequest.resolve();
        else if (message.type === "editor-combine-failed") combineRequest.reject(new Error(message.error));
      }
      return;
    }
    if (message.type === "editor-ready" || message.type === "editor-page") {
      if (!pairedWindow || pairedWindow.closed) pairedWindow = openEditorWindow();
      window.PdfSelection?.attachEditor(ui.getSourceEditor());
    }
    if (message.type === "editor-ready") return announceReaderPage();
    if (message.type !== "editor-page" || !message.path) return;
    const revision = ++locateRevision;
    if (message.path === editorPathCache.get(`${state.volume}:${state.page}`)) return;
    try {
      const target = await api(`/api/reader/locate?path=${encodeURIComponent(message.path)}`);
      if (revision !== locateRevision || combineRequest) return;
      if (target.volume !== state.volume || target.page !== state.page) await navigate(target.volume, target.page);
    } catch {
      // Ordinary files may remain open in index.html without moving the PDF.
    }
  }

  function openSyncChannel() {
    syncChannel?.close();
    syncChannel = state.syncSession ? createChannel(state.syncSession, receiveSyncMessage) : null;
    syncChannel?.postMessage({ source: "reader", type: "reader-ready" });
  }

  function newSession() {
    return (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^\w-]/g, "");
  }

  async function initMonaco() {
    monaco = await core.loadMonaco(issueReader ? "./monaco/min/vs" : undefined);
    source = new MonacoController(monaco, byId("monacoEditor"), {
      scale: ui.editorScale(), dark: ui.isDark(), readOnly: true
    });
    tagEditor = new tagPanel.TagEditor(source);
    ui.initEditor(source.editor, insertTool);
    source.editor.onDidChangeCursorSelection(({ selection }) => {
      ui.setPosition(selection.positionLineNumber, selection.positionColumn);
      updateHistoryButtons();
    });
    ui.setPosition(1, 1);
    source.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => toggleFind(false, false));
    source.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyH, () => toggleFind(true, false));
    const findOptionCommands = new Map([
      ["c", "toggleFindCaseSensitive"], ["w", "toggleFindWholeWord"],
      ["r", "toggleFindRegex"], ["p", "togglePreserveCase"]
    ]);
    for (const [shortcut, command] of findOptionCommands) {
      source.editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode[`Key${shortcut.toUpperCase()}`], () => {
        const findVisible = source.editor.getDomNode()?.querySelector(".find-widget")?.classList.contains("visible");
        if (findVisible) source.editor.trigger("reader.find", command);
        else if (tagMap.has(shortcut)) editTag(tagMap.get(shortcut));
      });
    }
    window.readerMonaco = { editor: source.editor, save, showSource: () => setMode('source'),
      reviewFiles() {
        const pages = currentVolume()?.pages || [], volume = state.volume;
        return { current: state.page, files: [...pages], async open(page) {
          const opened = await navigate(volume, page);
          await reviewPdfReady;
          return opened && state.volume === volume && state.page === page;
        } };
      } };
    window.PdfSelection?.attachEditor(source.editor);
    updateHistoryButtons();
  }

  function normalizePage(value) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const number = Number(text);
    return Number.isSafeInteger(number) ? number : text;
  }

  function matchesPage(page, target) {
    return typeof target === "number" ? typeof page === "number" && page <= target : page === target;
  }

  function previousPage(pages, target) {
    return pages.findLast(page => matchesPage(page, target));
  }

  function currentVolume() {
    return state.config?.volumes.find((item) => item.id === state.volume);
  }

  function rememberPdfPage(pageLabel) {
    const page = normalizePage(pageLabel);
    if (page == null || state.volume == null) return null;
    state.pdfPage = page;
    localStorage.setItem(LAST_VOLUME_KEY, state.volume);
    localStorage.setItem(LAST_PAGE_KEY, String(page));
    return page;
  }

  function markDirty() {
    ui.setDirty(state.document.dirty);
  }

  function updateHistoryButtons() {
    ui.setHistoryButtons(source?.canUndo() || false, source?.canRedo() || false);
  }

  function currentSource() {
    if (state.mode !== "visual") return source?.editor.getValue() || "";
    const live = ui.getVisualDocument();
    if (!live?.body) return state.document.content;
    const parsed = new DOMParser().parseFromString(state.document.content, "text/html");
    // Parsing changes source formatting even without an edit. Compare bodies
    // in the same DOM representation before serializing a visual change.
    const html = live.body.innerHTML;
    if (parsed.body.innerHTML === html) return state.document.content;
    parsed.body.innerHTML = html;
    parsed.head.querySelectorAll("[data-reader-editor]").forEach((node) => node.remove());
    const doctype = parsed.doctype ? `<!DOCTYPE ${parsed.doctype.name}>` : "<!doctype html>";
    return `${doctype}\n${parsed.documentElement.outerHTML}`;
  }

  function updateWorkingCopy(text) {
    if (state.workspaceMode === "reader") return state.document.content;
    text = state.document.textFromEditor(text ?? currentSource());
    state.document.update(text);
    if (state.mode === "visual") source.setValue(text, true, "reader.visual");
    markDirty();
    updateHistoryButtons();
    return text;
  }

  function restoreHistory(method, action) {
    const visual = ui.getVisualDocument();
    const scroll = state.mode === "visual"
      ? { top: visual?.scrollingElement?.scrollTop || 0, left: visual?.scrollingElement?.scrollLeft || 0 }
      : null;
    source?.[method]();
    updateWorkingCopy(source?.editor.getValue() || "");
    if (state.mode === "visual") renderVisual(scroll);
    else source?.focus();
    notify(t`已${action}`);
  }

  const undo = () => restoreHistory("undo", t`撤销`);
  const redo = () => restoreHistory("redo", t`重做`);

  function injectEditorDocument(text) {
    const href = issueReader ? git.rawUrl(state.document.path) : `/api/reader/resource/${encodeURIComponent(state.volume)}/`;
    const base = `<base href="${href}"><style data-reader-editor>::highlight(linked){background:#569cff66}</style>`;
    const style = '<style data-reader-editor>html{background:var(--reader-bg,#fff)}body{max-width:760px;margin:0 auto;padding:40px 48px 80px;background:var(--reader-bg,#fff);color:var(--reader-ink,#251f1b);caret-color:currentColor;font:18px/1.75 Georgia,"Noto Serif SC","SimSun",serif;outline:none}img{max-width:100%;height:auto}a{color:var(--reader-link,#8f2923)}.reader-ctrl-link a[href]{text-decoration:underline;cursor:pointer}body:focus{box-shadow:inset 0 0 0 2px #9d2b2430}</style>';
    if (/<head\b[^>]*>/i.test(text)) return text.replace(/<head\b[^>]*>/i, (head) => `${head}${base}${style}`);
    if (/<html\b[^>]*>/i.test(text)) return text.replace(/<html\b[^>]*>/i, (html) => `${html}<head>${base}${style}</head>`);
    return `<!doctype html><html><head>${base}${style}</head><body>${text}</body></html>`;
  }

  function renderVisual(scroll = null) {
    ui.showVisual(injectEditorDocument(state.document.content), { editable: state.document.editable, scroll });
  }

  function setMode(mode = state.mode === "visual" ? "source" : "visual", { resetSourceScroll = false } = {}) {
    if (state.page == null || state.workspaceMode === "reader") return;
    const next = mode === "visual" ? "visual" : "source";
    if (next !== state.mode) updateWorkingCopy();
    state.mode = next;
    ui.setMode(next);
    if (next === "source") {
      source.setValue(state.document.content);
      if (resetSourceScroll) source.editor.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
      source?.focus();
      const selection = source.editor.getSelection();
      if (!selection.isEmpty()) source.editor.revealRangeInCenterIfOutsideViewport(selection);
    } else {
      renderVisual();
    }
    updateHistoryButtons();
    syncUrl();
  }

  function syncUrl() {
    if (state.volume == null || state.page == null) return;
    const params = new URLSearchParams(location.search);
    const paired = state.workspaceMode === "reader" && state.syncSession;
    for (const [key, value] of Object.entries({ volume: state.volume, page: state.pdfPage ?? state.page, mode: state.mode,
      view: paired ? "reader" : null, sync: paired || null })) {
      if (value == null) params.delete(key);
      else params.set(key, value);
    }
    history.replaceState(null, "", `${location.pathname}?${params}`);
  }

  async function loadPageOrPrevious(volume, requestedPage) {
    for (let i = volume.pages.length - 1; i >= 0; i--) {
      const page = volume.pages[i];
      if (!matchesPage(page, requestedPage)) continue;
      try {
        const url = `/api/reader/page/${encodeURIComponent(volume.id)}/${encodeURIComponent(page)}`;
        const key = `${volume.id}:${page}`;
        let document = documents.get(key);
        if (document) {
          await document.refresh();
          if (document.model && document.textFromEditor(document.model.getValue()) !== document.content)
            document.model.setValue(document.content);
          return { page, document, editorPath: editorPathCache.get(key) };
        }
        const path = issueReader && volume.files[page];
        document = await DocumentModel.load({
          api: monaco, uri: monaco.Uri.from({ scheme: "mew-reader", path: `/${volume.id}/${page}.html` }),
          onChange: current => { if (state.document === current) { markDirty(); updateHistoryButtons(); } },
          read: () => issueReader ? git.readFile(path) : api(url),
          write: snapshot => issueReader ? git.stageFile({ path, ...snapshot }) : api(url, {
            method: "PUT", headers: { "content-type": "application/json" },
            body: JSON.stringify(snapshot)
          })
        });
        documents.set(key, document);
        return { page, document, editorPath: document.path || null };
      } catch (error) {
        // Missing local/remote files fall back to the previous available page.
        if (!/(ENOENT|no such file|远程页面读取失败)/i.test(error?.message || "")) throw error;
      }
    }
    return null;
  }

  function renderNavigation() {
    const volume = currentVolume();
    if (!volume) return;
    const index = volume.pages.indexOf(state.page);
    const chapter = volume.toc?.findLast(item => matchesPage(normalizePage(item.page), state.page));
    ui.renderNavigation({
      filePath: editorPathCache.get(`${state.volume}:${state.page}`) || "",
      chapterTitle: chapter?.title || volume.title,
      chapterPage: chapter?.page,
      pageContext: t`${volume.shortTitle} · 第 ${state.page} 页`,
      pageTotal: volume.pages.at(-1) ?? 0,
      page: state.page,
      nextPage: volume.pages[index + 1],
      pdfPage: state.pdfPage ?? state.page,
      volume: state.volume,
      hasPrevious: index > 0,
      hasNext: index < volume.pages.length - 1,
      editable: state.workspaceMode !== "reader" && state.document.editable
    });
  }

  async function navigate(targetVolume, targetPage, force = false, pdfOrigin = null) {
    // Any local/PDF navigation supersedes an older editor-path lookup that may
    // still be in flight; otherwise a late dirty-state announcement can jump back.
    ++locateRevision;
    if (!pdfOrigin) state.pendingPdfNavigation = null;
    if (state.workspaceMode !== "reader" && !force && !(await core.saveBeforeNavigation(() => state.document.dirty, save))) return false;
    const volume = state.config.volumes.find((item) => item.id === String(targetVolume));
    if (!volume) return false;
    const requestedPage = normalizePage(targetPage);
    if (requestedPage == null) return false;
    const revision = ++state.navigationRevision;
    const readerOnly = state.workspaceMode === "reader";
    const previousDocument = state.document;
    const workingCopyRevision = previousDocument.revision;
    try {
      let loaded;
      if (readerOnly) {
        const page = previousPage(volume.pages, requestedPage);
        if (page != null) loaded = { page, document: new DocumentModel({ editable: false }) };
      } else loaded = await loadPageOrPrevious(volume, requestedPage);
      if (!loaded) throw new Error(t`第 ${requestedPage} 页及之前没有可用的网页文件`);
      if (revision !== state.navigationRevision) return true;
      if (!readerOnly && (previousDocument !== state.document || workingCopyRevision !== state.document.revision || state.document.dirty)) {
        if (!(await save())) return false;
        if (revision !== state.navigationRevision) return true;
        return navigate(volume.id, requestedPage, true, pdfOrigin);
      }

      const { page, document, editorPath } = loaded;
      const volumeChanged = state.volume !== volume.id;
      state.volume = volume.id;
      state.page = page;
      if (!pdfOrigin) state.pdfPage = requestedPage;
      // With a PDF, persist its confirmed position in pdfPageChange, not the
      // HTML fallback page. Volumes without a PDF retain navigation memory.
      if (!volume.pdfUrl) rememberPdfPage(state.pdfPage);
      if (editorPath) editorPathCache.set(`${volume.id}:${page}`, editorPath);
      if (!readerOnly && source.editor.getModel()) previousDocument.viewState = source.editor.saveViewState();
      state.document = document;
      if (!readerOnly) {
        source.setDocument(document);
        source.setEditable(document.editable);
        markDirty();
        setMode(state.mode, { resetSourceScroll: !document.viewState });
        if (document.viewState) source.editor.restoreViewState(document.viewState);
      } else syncUrl();
      if (volumeChanged) ui.renderToc(volume.shortTitle, volume.toc);
      renderNavigation();

      // PDF 发起的翻页已经处于正确的物理页，不反向驱动 PDF。
      // 左侧网页发起导航时才定位 PDF；UI 会在重复标签中选择离当前物理页最近的一项。
      if (!pdfOrigin) {
        currentPdfPage = { volume: volume.id, pageLabel: String(requestedPage) };
        reviewPdfReady = ui.setPdf({ url: volume.pdfUrl, textUrl: volume.pdfTextUrl, pageLabel: String(requestedPage) })
          .catch((error) => notify(t`PDF 载入失败：${error.message}`, true));
      }
      if (page !== requestedPage) notify(readerOnly ? t`第 ${requestedPage} 页暂无网页文件，已定位上一可用页 ${page}` : t`第 ${requestedPage} 页暂无网页文件，已显示上一可用页 ${page}`);
      else if (!readerOnly && !document.editable) notify(t`远程页面：只读`);
      if (readerOnly) announceReaderPage();
      return true;
    } catch (error) {
      if (revision === state.navigationRevision) notify(error.message, true);
      return false;
    }
  }

  async function save(options = {}) {
    if (state.workspaceMode === "reader") return false;
    const followPdf = options.followPdf !== false;
    if (state.page == null) return true;
    updateWorkingCopy();
    const document = state.document;
    try {
      await document.saveUntilClean();
      if (document === state.document) markDirty();
      notify(issueReader ? t`已保存到本地` : t`已保存`);
      const pending = followPdf && document === state.document && !document.dirty
        ? state.pendingPdfNavigation : null;
      if (pending) {
        state.pendingPdfNavigation = null;
        if (pending.volume === state.volume && pending.page !== state.page) {
          return navigate(pending.volume, pending.page, true, pending.pdfOrigin);
        }
      }
      return true;
    } catch (error) {
      notify(t`保存失败：${error.message}`, true);
      return false;
    }
  }

  function editorUrl(path) {
    const url = new URL("index.html", location.href);
    url.search = "";
    url.searchParams.set("readerSession", state.syncSession);
    if (path) url.searchParams.set("file", path);
    return url.href;
  }

  function openEditorWindow() {
    const brands = navigator.userAgentData?.brands || [];
    const chromium = brands.some(({ brand }) => /Chromium|Google Chrome|Microsoft Edge/i.test(brand))
      || /\b(?:Chrome|Chromium|Edg|OPR)\/\d/i.test(navigator.userAgent);
    const name = `mew-editor-${state.syncSession}`;
    // Chromium honors the `popup` feature as a minimal-chrome, app-style
    // window. Other engines keep their normal named-window behavior.
    return chromium ? window.open("", name, "popup=yes") : window.open("", name);
  }

  async function openPairedEditor(popup) {
    try {
      const volume = state.volume;
      const page = state.page;
      const editorPath = await editorPathForPage(volume, page);
      if (volume !== state.volume || page !== state.page) return openPairedEditor(popup);
      const url = editorUrl(editorPath);
      const params = new URL(popup.location.href).searchParams;
      if (popup.location.pathname.endsWith("/index.html") && params.get("readerSession") === state.syncSession) popup.focus();
      else popup.location.replace(url);
      pairedWindow = popup;
      announceReaderPage();
      await api("/api/reader/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ splitView: true }) })
        .catch(error => notify(t`无法保存分窗设置：${error.message}`, true));
      return true;
    } catch (error) {
      popup.close();
      notify(t`无法打开独立编辑器：${error.message}`, true);
      return false;
    }
  }

  async function enterSplitView() {
    if (combineRequest) return;
    if (!state.config?.editorAvailable) return notify(t`当前阅读器配置没有可用的本地编辑目录`, true);
    if (!state.syncSession) state.syncSession = newSession();
    const popup = pairedWindow && !pairedWindow.closed
      ? pairedWindow
      : openEditorWindow();
    if (!popup) return notify(t`浏览器阻止了编辑器窗口，请允许此站点打开弹出窗口`, true);
    if (state.workspaceMode === "reader") return openPairedEditor(popup);
    if (state.document.dirty && !(await save({ followPdf: false }))) {
      popup.close();
      return false;
    }
    state.workspaceMode = "reader";
    state.document = new DocumentModel({ editable: false });
    state.pendingPdfNavigation = null;
    ui.setWorkspaceMode("reader", true);
    openSyncChannel();
    renderNavigation();
    syncUrl();
    if (!(await openPairedEditor(popup))) return false;
    // Keep the PDF and its subscriptions alive while selection moves to the paired editor.
    window.PdfSelection?.refresh();
    return true;
  }

  async function restoreCombinedView() {
    if (combineRequest || state.workspaceMode !== "reader") return;
    // Splitting reloads the reader and loses its WindowProxy. Reacquire the
    // named window; a blank window means the original editor is already gone.
    if (!pairedWindow && state.syncSession) {
      pairedWindow = openEditorWindow();
      if (pairedWindow?.location.href === "about:blank") pairedWindow.close();
    }
    if (state.syncSession && !pairedWindow?.closed) {
      notify(t`正在保存独立编辑器的全部文件并关闭窗口…`);
      let timer;
      try {
        await new Promise((resolve, reject) => {
          combineRequest = { id: newSession(), resolve, reject };
          timer = setTimeout(() => reject(new Error(t`独立编辑器未确认关闭，请检查该窗口后重试`)), 60000);
          syncChannel?.postMessage({ source: "reader", type: "reader-combine", requestId: combineRequest.id });
        });
      } catch (error) {
        notify(t`未合窗：${error.message}`, true);
        return;
      } finally {
        clearTimeout(timer);
        combineRequest = null;
      }
    }
    syncChannel?.close();
    syncChannel = null;
    pairedWindow = null;
    state.syncSession = "";
    state.workspaceMode = "combined";
    ui.setWorkspaceMode("combined", state.config?.editorAvailable);
    syncUrl();
    await api("/api/reader/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ splitView: false }) })
      .catch(error => notify(t`无法保存分窗设置：${error.message}`, true));
    location.reload();
  }

  let refreshing = false;
  let refreshPending = false;
  async function refreshLocalFile() {
    if (state.workspaceMode === "reader" || state.page == null || !state.document.editable) return;
    if (refreshing) { refreshPending = true; return; }
    refreshing = true;
    const current = state.document;
    try {
      const result = await current.refresh();
      if (current !== state.document) return;
      if (result === "conflict") notify(t`文件已在外部修改；本地未保存内容已保留，请保存副本后重新载入`, true);
      else if (result === "updated") {
        source.setValue(current.content);
        if (state.mode === "visual") renderVisual();
        markDirty();
        updateHistoryButtons();
        notify(t`已从本地文件刷新`);
      } else if (result === "saved") markDirty();
    } catch (error) {
      notify(t`本地文件刷新失败：${error.message}`, true);
    } finally {
      refreshing = false;
      if (refreshPending) { refreshPending = false; refreshLocalFile(); }
    }
  }

  function openVisualLink(event, doc) {
    const link = event.target.closest?.("a[href]");
    if (!link || !(event.ctrlKey || event.metaKey)) return;
    const href = link.getAttribute("href");
    event.preventDefault();
    if (href.startsWith("#")) {
      const id = decodeURIComponent(href.slice(1));
      const target = doc.getElementById(id) || doc.getElementsByName(id)[0];
      if (target) {
        target.scrollIntoView({ block: "center", inline: "nearest" });
        notify(t`已跳转到 ${href}`);
      } else notify(t`未找到锚点：${href}`);
      return;
    }
    window.open(new URL(href, doc.baseURI).href, "_blank", "noopener");
  }

  function trimVisualWordSelection(doc) {
    const selection = doc.getSelection();
    if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const text = range.toString();
    if (!text || !text.trim()) return;
    const leading = text.length - text.trimStart().length;
    const trailing = text.length - text.trimEnd().length;
    if (!leading && !trailing) return;
    const root = range.commonAncestorContainer;
    const nodes = root.nodeType === doc.defaultView.Node.TEXT_NODE ? [root] : [];
    if (!nodes.length) {
      const walker = doc.createTreeWalker(root, doc.defaultView.NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (range.intersectsNode(node)) nodes.push(node);
      }
    }
    for (const [edge, count, ordered] of [["Start", leading, nodes], ["End", trailing, [...nodes].reverse()]]) {
      let remaining = count;
      const start = edge === "Start";
      for (const node of ordered) {
        if (!remaining) break;
        const offset = start
          ? node === range.startContainer ? range.startOffset : 0
          : node === range.endContainer ? range.endOffset : node.textContent.length;
        const cut = Math.min(remaining, start ? node.textContent.length - offset : offset);
        range[`set${edge}`](node, offset + (start ? cut : -cut));
        remaining -= cut;
      }
    }
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function elementTagInfo(element) {
    if (!element) return null;
    const name = element.tagName.toLowerCase();
    const align = (element.getAttribute("align") || "").toLowerCase();
    return { name, kind: name === "p" && align ? `p:${align}` : name, block: blockTagNames.has(name) };
  }

  function selectVisualNodes(first, last, doc, contents = false) {
    if (!first || !last) return;
    const range = doc.createRange();
    if (contents) range.selectNodeContents(first);
    else {
      range.setStartBefore(first);
      range.setEndAfter(last);
    }
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function insertVisual(tag) {
    const doc = ui.getVisualDocument();
    if (!doc?.body || !state.document.editable) return;
    const template = doc.createElement("template");
    template.innerHTML = tag.open;
    const info = elementTagInfo(template.content.firstElementChild);
    const selection = doc.getSelection();
    const anchor = selection?.anchorNode?.nodeType === doc.defaultView.Node.ELEMENT_NODE
      ? selection.anchorNode : selection?.anchorNode?.parentElement;
    const container = info && anchor?.closest?.(info.block ? blockSelector : info.name);
    let action = t`已插入`;
    if (container && doc.body.contains(container)) {
      const remove = elementTagInfo(container).kind === info.kind;
      const replacement = remove ? doc.createDocumentFragment() : template.content.firstElementChild;
      if (!replacement) return;
      const first = container.firstChild, last = container.lastChild;
      replacement.append(...container.childNodes);
      container.replaceWith(replacement);
      if (remove) selectVisualNodes(first, last, doc);
      else selectVisualNodes(replacement, replacement, doc, true);
      action = remove ? t`已移除` : t`已替换`;
    } else {
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (!range) return;
      const holder = doc.createElement("div");
      holder.append(range.cloneContents());
      template.innerHTML = tag.open + holder.innerHTML + tag.close;
      const fragment = template.content;
      const inserted = [...fragment.childNodes];
      range.deleteContents();
      range.insertNode(fragment);
      selectVisualNodes(inserted[0], inserted.at(-1), doc);
    }
    updateWorkingCopy();
    doc.body.focus();
    return action;
  }

  function insertSourceTag(tag) {
    const { start, end } = source.selection();
    const text = state.document.snapshot.source;
    const operation = tagEditor.applyTag(tag);
    const removed = operation.text.length < operation.end - operation.start;
    const wrapped = tag.open + text.slice(start, end) + tag.close;
    const replaced = !removed && operation.text !== wrapped;
    return removed ? t`已移除` : replaced ? t`已替换` : t`已插入`;
  }

  function insertTool(item) {
    if (item.open !== undefined) return editTag(item);
    if (state.mode === "visual") return notify(t`属性按钮请在源代码模式使用`);
    const { start, end } = source.selection();
    const text = item.text + source.editor.getValue().slice(start, end);
    state.document.applyEdits([{ start, end, text }], { editor: source.editor, origin: "reader.edit", selections: [{ start, end: start }] });
    const cursor = start + (item.cursorOffset ?? text.length);
    source.setSelection(cursor);
    source.focus();
  }

  function editTag(tag) {
    const action = state.mode === "visual" ? insertVisual(tag) : insertSourceTag(tag);
    if (action) notify(`${action} ${tag.label}`);
  }

  function toggleFind(replace = true, toggleIfVisible = true) {
    if (state.mode !== "source") setMode("source");
    source?.focus();
    return source?.toggleFind({ replace, toggleIfVisible, readClipboard: true });
  }

  function adjacent(direction) {
    const pages = currentVolume()?.pages || [];
    const index = pages.indexOf(state.page);
    if (pages[index + direction] != null) navigate(state.volume, pages[index + direction]);
  }

  function handleKeyDown(event) {
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    const formField = event.target.matches?.("input, textarea, select");
    const commandAction = command && state.workspaceMode !== "reader" && (
      key === "s" ? save
        : (key === "f" || key === "h") && state.mode !== "source" ? toggleFind
          : !formField && !source?.hasTextFocus() && (key === "z" || key === "y")
            ? (key === "y" || event.shiftKey ? redo : undo) : null);
    if (commandAction) {
      event.preventDefault();
      return commandAction();
    }
    if (event.key === "Escape") ui.setToc(false);
    if (formField) return;
    const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    const editableTarget = event.target.matches?.("textarea,[contenteditable]") || event.target.isContentEditable || event.target.closest?.(".monaco-editor");
    if (event.altKey && !command) {
      const tag = tagPanel.tagForKeyEvent(event);
      if (direction || tag) event.preventDefault();
      if (direction) adjacent(direction);
      else if (tag) editTag(tag);
    } else if (direction && !editableTarget) adjacent(direction);
  }

  async function changeVolume(id) {
    const volume = state.config.volumes.find((item) => item.id === id);
    if (!volume || !(await navigate(volume.id, volume.pages[0]))) renderNavigation();
  }

  async function init() {
    const settingsReady = issueReader ? Promise.resolve(issueReader.settings()) : api("/api/reader/settings").catch(() => ({}));
    ui.init({
      theme: dark => { if (monaco) core.setMonacoTheme(monaco, dark); },
      editorScale: value => source?.setScale(value),
      sourceEditor: () => {
        if (state.workspaceMode !== "reader") return source?.editor;
        const workbench = pairedWindow?.closed ? null : pairedWindow?.mewWorkbench;
        const model = workbench?.documents.get(editorPathCache.get(`${state.volume}:${state.page}`))?.model;
        return model && workbench.editor.getModel() === model ? workbench.editor : null;
      },
      mode: () => setMode(), save, undo, redo, volume: changeVolume,
      splitView: enterSplitView, combinedView: restoreCombinedView,
      page: (page) => navigate(state.volume, page), adjacent,
      beforePdfToc: async () => {
        updateWorkingCopy();
        return !state.document.dirty || await save();
      },
      visualInput: () => updateWorkingCopy(),
      visualDoubleClick: trimVisualWordSelection,
      visualClick: openVisualLink,
      pdfPageChange: ({ pageNumber, pageLabel, url }) => {
        const volume = currentVolume();
        if (!volume || (url && url !== volume.pdfUrl)) return;
        const pageChanged = currentPdfPage?.volume !== volume.id || (currentPdfPage?.pageNumber != null
          ? currentPdfPage.pageNumber !== pageNumber : currentPdfPage?.pageLabel !== pageLabel);
        currentPdfPage = { volume: volume.id, pageNumber, pageLabel };
        const page = rememberPdfPage(pageLabel);
        if (page == null) return;
        renderNavigation();
        syncUrl();
        updateWorkingCopy();
        // Several PDF pages can map to the same HTML file. Keep its working
        // copy instead of starting a redundant asynchronous reload.
        if (previousPage(volume.pages, page) === state.page) {
          if (pageChanged) {
            ++state.navigationRevision;
            ++locateRevision;
          }
          state.pendingPdfNavigation = null;
          return;
        }
        if (state.document.dirty) {
          state.pendingPdfNavigation = {
            volume: volume.id,
            page,
            pdfOrigin: { pageNumber, pageLabel }
          };
          notify(t`网页有未保存修改；保存后将切换到当前 PDF 页`);
          return;
        }
        state.pendingPdfNavigation = null;
        navigate(volume.id, page, false, { pageNumber, pageLabel });
      },
      find: toggleFind,
      keyDown: handleKeyDown,
      workspace: () => state.workspaceMode === "reader" ? restoreCombinedView() : enterSplitView(),
      beforeUnload: (event) => {
        if (state.workspaceMode === "reader" || !state.document.dirty) return;
        event.preventDefault();
        event.returnValue = "";
      }
    }, settingsReady);
    try {
      const [config, settings] = await Promise.all([issueReader || api("/api/reader/config"), settingsReady]);
      state.config = config;
      if (!issueReader && !initialParams.has("view")) state.workspaceMode = settings.splitView === true ? "reader" : "combined";
      if (state.workspaceMode !== "reader") await initMonaco();
      const requestedMode = initialParams.get("mode");
      if (requestedMode === "source" || requestedMode === "visual") state.mode = requestedMode;
      if (state.workspaceMode === "reader" && !state.syncSession) state.syncSession = newSession();
      ui.setWorkspaceMode(state.workspaceMode, state.config.editorAvailable);
      if (state.workspaceMode === "reader") openSyncChannel();
      const rememberedVolume = localStorage.getItem(LAST_VOLUME_KEY);
      const rememberedPage = normalizePage(localStorage.getItem(LAST_PAGE_KEY));
      const initialVolume = initialParams.get("volume") || rememberedVolume;
      const firstVolume = state.config.volumes.find((item) => item.id === initialVolume) || state.config.volumes[0];
      if (!firstVolume) throw new Error(t`配置中没有找到包含 HTML 页面的卷册`);
      ui.renderVolumes(state.config.volumes, firstVolume.id);
      const initialPage = normalizePage(initialParams.get("page")) ??
        (firstVolume.id === rememberedVolume && rememberedPage != null ? rememberedPage : firstVolume.pages[0]);
      await navigate(firstVolume.id, initialPage, true);
      if (state.workspaceMode === "reader" && state.config.editorAvailable) await enterSplitView();
    } catch (error) {
      ui.renderNavigation({
        chapterTitle: t`载入失败`, chapterPage: null, pageContext: "", pageTotal: "",
        page: "", volume: "", hasPrevious: false, hasNext: false, editable: false
      });
      notify(error.message, true);
    }
  }

  async function refreshDirectory() {
    const revision = ++directoryRefreshRevision;
    const config = await api("/api/reader/config");
    if (revision !== directoryRefreshRevision || !state.config) return;
    state.config = config;
    editorPathCache.clear();
    if (state.workspaceMode === "reader") await announceReaderPage();
    if (revision !== directoryRefreshRevision) return;
    window.PdfSelection?.refresh();
    ui.renderVolumes(config.volumes, state.volume);
    renderNavigation();
    const origin = currentPdfPage;
    if (!origin || origin.volume !== state.volume) return;
    const requested = normalizePage(origin.pageLabel);
    if (requested == null) return;
    const page = previousPage(currentVolume()?.pages || [], requested);
    if (page === state.page) return;
    updateWorkingCopy();
    if (state.document.dirty) {
      state.pendingPdfNavigation = { volume: state.volume, page: requested, pdfOrigin: origin };
      notify(t`目录已变化；网页有未保存修改，保存后将匹配当前 PDF 页`);
      return;
    }
    if (page == null) {
      notify(t`当前 PDF 页及之前没有可用的网页文件`, true);
      return;
    }
    await navigate(state.volume, requested, false, origin);
  }

  if (issueReader) {
    byId("submitChangeBtn").onclick = async () => {
      if (!state.document.path || !(await save({ followPdf: false }))) return;
      await git.submitChanges(state.document.path, path => {
        if (path === state.document.path) return refreshLocalFile();
      }).catch(error => notify(error.message, true));
    };
    init();
    return;
  }
  const directoryEvents = new EventSource("/api/events");
  directoryEvents.onmessage = event => {
    const change = JSON.parse(event.data);
    if (change.event === "change" || change.event === "rename" || change.event === "ready") refreshLocalFile();
    if (change.event !== "rename" && change.event !== "ready") return;
    clearTimeout(directoryRefreshTimer);
    directoryRefreshTimer = setTimeout(() => refreshDirectory().catch(error => notify(error.message, true)), 120);
  };
  window.addEventListener("pagehide", () => directoryEvents.close());

  window.addEventListener("focus", refreshLocalFile);
  document.addEventListener("visibilitychange", refreshLocalFile);
  init();
})();
