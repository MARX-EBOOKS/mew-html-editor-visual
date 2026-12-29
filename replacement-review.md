# 编辑器审阅弹窗与前后条导航

Monaco 一侧通过 Content Widget 挂载共用弹窗，由编辑器管理锚点和滚动定位，布局变化时更新尺寸，关闭、切换模型或释放编辑器时移除控件。普通编辑器未提供完整 Content Widget API 时，继续使用原有固定定位与滚动跟随逻辑；PDF 一侧保留现有定位方式。

PDF 审阅使用原有紧凑弹窗，每次显示一个候选，通过前后条按钮切换差异；候选列表中文字差异排在格式差异之前。替换并保存沿用同模式候选替换规则；预览和差异高亮保持原有行为。

打开差异后，PDF 侧会标出同组位置。Monaco 预览只展示当前项的修改。“替换&保存”一次提交同组修改，按钮不显示批量总数。关闭弹窗后恢复默认差异高亮。

关闭 PDF 默认差异高亮时，点击差异或选择文字仍显示当前同模式组的 PDF 高亮；关闭弹窗后清除该组高亮。

选区对照复用选中范围内的字体候选。提示中的数量只统计选区内的差异。点击“替换&保存”后，弹窗自动切换到下一条未处理的差异。没有下一条时，弹窗保留并显示末尾或无差异提示。

仅规范化前原文不同的选区只读，弹窗只标出实际不同的字符。空格和换行分别以淡色中点和段落符号显示，复制时保留原文。确认缺文时保留完整 HTML 和缺文提示，缺文本身不加下划线。混合选区中的其他文字或格式差异仍单独标出。

`index.html` 和 `reader.html` 共用“审阅”按钮及“审阅选项”菜单。按钮直接打开 PDF 差异审阅；双窗口时使用当前配对编辑器，同时显示源码与 PDF 弹窗。

- `public/pdfdiff/pdf-review-provider.js` 提供统一的审阅请求入口、对照行、源码标记和替换操作。`PdfLocator` 管理页组索引、字体读取和跨页定位。
- `public/editor-core.js`：`DocumentModel` 持有编辑器 model、版本快照和 HTML 解析结果，负责编辑校验和提交。PDF 流程使用的源码分段、文字替换和格式替换直接由 `PdfConnections` 读取自身的源码、坐标和标签属性生成，不增加中间基类。
- `public/pdfdiff/pdf-selection-diff.js` 负责文本归一化、字符路径、双向坐标和选区裁切。
- `public/pdfdiff/pdf-connection.js` 维护 HTML 与 PDF 的连接。`getDifferences()` 提供原始差异，传入检测设置时提供筛选后的队列和普通分组。`selectionCandidates()` 复用已有候选匹配选区总 pattern。
- `public/pdfdiff/replacement-review.js`：共用弹窗、会话、前后条导航、保存和分窗切换，以及通用文字范围测量、叠层绘制、Monaco 标记缓存、选区命中与清理；提供 `ReplacementReview` 注册接口和 `ReviewHighlights.create()`，每个高亮调用方创建独立实例。
- `public/pdfdiff/pdf-selection.js`：PDF 与源码选区的双向定位、选区跟踪和滚动；发布已准备好的映射数据，不创建弹窗或判断字体差异。

`PdfLocator.reviewAnchors()` 复用可见页已绘制的高亮框。当前项缺少可用坐标时才单独测量，优先采用实际点击位置。`ReviewHighlights` 负责范围测量、绘制与清理。

`documentModel.snapshot` 直接保存当前 `{ source, version }`；`update` 随模型内容事件统一维护正文、快照和保存确认信息。`documentModel.index` 是公开的 HTML 派生索引；`parse(document)` 按需生成它，正文或版本变化时由 `update` 清空。索引中的 `tags` 保存标签配对 `pairs/byStart`，由同一次扫描生成；`parse` 开头的 `rules` 集中控制标签分类、换行及字体规则，pair 保留开标签节点，格式索引引用该节点的同一份 `definition`；`TagEditor.detect` 优先复用同一正文的这份结果，缺少索引时保留原有独立检测。TagEditor 可接收原生 Monaco editor 或现有 Controller；没有 DocumentModel 时通过 Monaco 原生接口提交编辑，不同 PDF 的连接缓存保留在 provider。编辑统一进入 `documentModel.applyEdits(edits, options)`：不传 `editor` 时返回编辑后的文本；传入 `{ editor, selections, origin }` 时检查文档归属、编辑数组的版本和只读状态；异步提交先通过 `validateEdits` 生成携带不可枚举 `versionId` 的编辑数组，再按一次撤销操作提交并恢复选择区。独立文本通过 `new DocumentModel({ text })` 处理。审阅会话等待异步提交完成后再刷新队列。

其他功能可以载入 `replacement-review.js`，调用 `ReviewHighlights.create({ document, lowerBound, classes })`。
`lowerBound(values, value, key)` 是调用方已有的有序索引查找函数；`classes` 可配置 `selection/pointer/caret` 类名。
`measureHighlights(container, index, hits, focusHit)` 接收 `index.raw`、按文字顺序排列的 `index.parts: [{ node, start, end }]` 和文字范围，返回相对坐标。
实例提供 `paintHighlight/clearHighlights/getHighlight`；`updateSource(editor, key, decorations, css)` 按调用方的版本键缓存 Monaco 标记，`decorations` 只在缓存失效时调用。
`selectionRange(editor, event, range)` 查询当前标记，`dispose()` 清理该实例的叠层、样式和订阅。

各功能只提交展示数据与操作回调，不创建自己的弹窗。PDF 紧凑弹窗保留对照、预览、替换并保存和前后条；“预览”是开关，开启或关闭 Monaco 修改预览，不修改正文；按钮按下状态与两个窗口同步。分窗时两个弹窗共享候选快照，同步导航、预览、保存状态与关闭，不抢焦点。Monaco 使用字符范围红色背景和绿色 injected text 预览，不修改模型、不标记整行。输入后清除过期预览，空闲 350ms 后重算；保留光标、选区与 IME 输入。进入分窗时自动开启 PDF 差异高亮；全部已映射的文字和格式差异默认显示，不受“预览”或选区联动开关影响，仍可通过独立的差异高亮开关关闭。

## 注册接口

```javascript
ReplacementReview.register({
  id: 'format-rule', label: '格式替换',
  provide(context) {
    // 由功能脚本发现候选、校验编辑坐标。
    return [{ id: 'example', options: [{ id: 'fix', label: '修正' }] }];
  },
  content(state, item) {
    return {
      message: item ? '检查本条格式' : '没有候选。',
      options: item?.options || [],
      comparison: [{ label: '说明', parts: [{ text: '由功能脚本生成的内容', changed: false }] }],
      range: item?.range,
      applyLabel: '修正', expanded: false, advance: false
    };
  },
  apply(state, all) {
    // 功能脚本调用编辑器或 context.documentModel.applyEdits，负责校验、撤销与剩余候选。
    // 返回更新后的 items、choices、position；原文与版本由宿主从 context.model 更新。
    return state;
  }
});
```

调用前等待 `window.PdfReviewReady`。`PdfLocator.prepareReview(context)` 校验 PDF、编辑器和文档版本。`editorSourceIndex(documentModel)` 复用当前文档的解析结果，并核对 PDF 与页组。分窗共用阅读器的 locator。

`locator.findLocations(pdf, entries, visibleOnly)` 使用候选自带的双向范围，临时选区通过 `range()` 查询已有映射。locator 按页切分范围，缺文复用 `missingRange()` 的锚点。批量定位只测量当前项和已有标记。

PDF 注册一个 `pdf-ocr` provider。`reviewRequest()` 统一处理自动弹窗、菜单、灯泡和 Hover。宿主优先使用请求的有效快照，需要准备索引时调用 `locator.reviewItems(context)`。其他 provider 使用 `provide(context)`。`PdfSelection` 通过 `onSources()` 更新标记，`onClose()` 负责弹窗临时状态清理。

`provide(context)` 接收 `editor/model/documentModel/source/version/signal/request`，返回候选数组或 `{ items }`。每个候选有唯一字符串 `id`，每个选项有唯一字符串 `id`。首项默认选中，选择保存于 `state.choices`。

`selection` 保留选区对照，`items` 保持原始队列顺序。`differencesIn()` 查询覆盖项，`selection.queueRange` 记录首末下标。覆盖第 3 至 5 条时，上一条到第 2 条，下一条到第 6 条。普通候选按词上下文分组。主动选取的额外上下文参与完整匹配，内部变化的数量、相对位置及两侧原文均须相同。可拆分的单项局部变化按同组相对范围替换。文字和格式分开匹配，部分选中的格式只修改本处选中范围。含缺文的混合选区整段只读，可以点具体差异查看该项。

“PDF 校对”控制联动和审阅。文字、斜体、粗体探测独立设置，源码和 PDF 默认高亮分别控制。启用联动时就开始建立页组索引，先发布文字差异，随后读取与 HTML 有连接的页面字体。切换探测设置和字体到达均复用已有字符路径。

`content(state, item)` 定义弹窗内容；没有当前候选时 `item` 为 `undefined`。`comparison` 是行数组，每行包含 `label` 和 `parts: [{ text, changed, italic, bold }]`。弹窗用文本节点显示原文。文字、斜体和粗体差异均加底色，点击任一行的选区高亮可聚焦对应片段。默认加粗差异文字。对照中任一行含粗体时，两行都保留原字重，改用下划线强调差异。`range` 控制源码选区。`options` 定义显示的单选项；`applyLabel` 定义操作文字；`advance/expanded/all: false` 可隐藏对应操作。`title` 可覆盖注册名称。公共模块不推导 HTML/PDF 对照、替换范围或裁剪方式。

`apply(state, all)` 可以同步或异步返回更新后的会话字段。`state` 包含候选数组、当前 `position`、选项 `choices` 和发现上下文 `context`；`editor/model/source/version` 统一从 `state.context` 读取，不在会话顶层重复保存。`content/preview/apply` 使用同一结构。功能脚本负责实际修改、只读与冲突检查，以及候选移除和坐标维护；公共模块更新 `context` 的原文与版本、渲染结果或显示错误。`all` 仅表示当前文件全部候选，不批量改写其他文件。

行内预览与展开 diff 共用当前所选方案的 `edits`，装饰缓存和清理由 `ReviewHighlights` 管理；展开 diff 默认由独立的 `DocumentModel` 对预览文本应用所选 `edits`，再创建 Monaco 预览模型，勾选整个文件时使用全部候选的所选方案。特殊展示仍可提供 `preview(state, wholeFile)`，返回 `{ before, after, language }` 覆盖默认结果。`onSelect(item, context, items, previewEnabled)` 同步当前 PDF 指针；切换预览不触发 PDF 索引准备，默认差异高亮保持独立。

预览开启时，Monaco 灯泡提供当前拟议方案的 quick fix，复用预览的所选 `edits`（包括同组替换），并携带模型版本；应用后可撤销。`ReplacementReview.bindSuggestions(editor, provide)` 接收返回 `{ label, edits }[]` 的同步回调，让差异处的参考建议在弹窗关闭或预览关闭时仍然可用。PDF provider 复用当前索引、候选缓存和 pattern 词边界，保留原始替换方案中的标签位置；缺失 OCR 与格式差异不生成输入补全。仅手动输入、粘贴后自动打开 Monaco 建议列表，移动光标及程序修改不触发；输入法组合期间等待组合结束。单行 pattern 以可接受的补全项显示，接受后替换当前位置的完整 pattern；跨行方案仍通过灯泡或审阅操作处理。两类入口都检查当前模型、只读状态和原文；编辑器释放时注销 provider。验证：`node tests/replacement-suggestions-browser.mjs`。

点击差异标记打开候选队列。仅规范化前原文不同的选区自动显示只读对照。“选取时默认弹窗”还允许完全一致的选区自动弹窗。主动查看时有选区就优先显示选区。VS Code 保留原生 Hover，查看 PDF 与替换保存共用当前文档版本校验。

双窗口切回阅读器或编辑器时，以 `document.hasFocus()` 配合窗口 `blur` 判断是否离开窗口：首次点击保留两边弹窗，随后点击其他位置才关闭。弹窗在后台打开或刷新也保留此状态；焦点进入内嵌 iframe 不算切换窗口。键盘开始操作后恢复普通关闭行为，窗口切换用的修饰键及 Alt+Tab 不消耗首次点击保护；关闭按钮始终生效。

## 当前文件前后条

差异命中使用左闭右开的字符范围：点击高亮后方的普通文字不命中前一条差异；空字符差异仍可点击其插入位置。拖选期间不打开弹窗，取消拖选或切出窗口不提交待显示的弹窗。编辑器中按 Escape 关闭弹窗并保留当前选区。

公共弹窗仅在当前文件的候选中移动，到首尾后禁用对应方向；没有候选时禁用前后条。不读取全局文件列表，也不自动打开其他文件。

切换模型时关闭旧会话。同一文件内手动编辑会使旧候选失效，待输入暂停后重新计算并保留光标位置。替换前校验版本和各处原文，替换成功后保存。按已提交编辑的长度变化修正导航偏移，保留末尾返回操作。

独立 `html_pattern_review/` 页面及其 Python 保存接口保持原有工作流。

验证入口：`node tests/replacement-review-browser.mjs`（编辑器、阅读器、当前文件前后条及边界、换文件关闭弹窗、共享弹窗、PDF 替换及分窗）；`node --test tests/pdf-selection-diff.test.mjs tests/pdf-selection-highlight.test.mjs`（定位与高亮）。浏览器 PDF 差异测试使用受控文字层，不代表整卷扫描 PDF 验证。

`PdfSelection.notice` 持有当前选区。打开的会话持有自己的选区与文档快照。普通候选通过 `item.group` 访问分组。预览或替换时按需生成编辑，PDF 不提供全队列替换。
