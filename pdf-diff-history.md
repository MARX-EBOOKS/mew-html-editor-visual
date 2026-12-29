# PDF diff 会话索引与需求沿革

2026-10-26 至 2026-12-26，按北京时间。配套 [逐函数检查单](pdf-connection-checklist.html)。在本文件搜索 H 加三位数字，可查对应会话。编号沿用初筛顺序，排除无关会话后有跳号。

检索了本机 Codex 的 sessions 和 archived_sessions 可用记录。按项目、用户消息、回答和文件调用筛选，再按主题排除无关会话。保留 435 个相关会话（10 月 161、11 月 192、12 月 82），包括 Web、VS Code、复用同一映射的阅读器及相邻的审阅交互。包含讨论、实验、回退和重复排查，不能当作 435 次代码修改。11 月 9–17 日、21–25 日等日期在本机没有对应的日目录，不推断期间发生了什么。

表中摘录取首条请求，部分追加末轮意见，去除 IDE 上下文、路径并收拢空白，省略号表示截短。会话 ID 可在本机用来查找原始记录。下列判断结合多轮原话和当时答复，历史答复不等于现版本已通过验证。

## 决策沿革

| 议题 | 当时的要求及后续变化 | 检查单如何处理 |
|---|---|---|
| 顺序与版面 | 11/19 H328 提议默认按块，随后明确“那算了，还是按原来的办法来吧”。11/20 H337 要先做整组普通对齐。12/25 H462 以 ME34-170 明确“首先按顺序逐词、逐字母对齐，然后才fallback到非平常顺序，最终才判missing” | 先按序，未解决的区间才进入版面恢复。检查当前捷径是否等效，不能据此删除乱序恢复 |
| 多页组 | 10/30 H120 分窗报无对应。11/01 H185、11/02 H204、H206 中 ME32-496、524 的脚注可反选却报缺。11/18 H288、H292 有跨页断词和单字错导致后文丢失。12/24 H451 要保住真实尾页且不吸附后页引文 | 用单页、连续多页、尾页后附重复引文三组验证。已确认文字不重新分配，未占用的脚注允许异序 |
| 多栏和上标 | 10/31 H148 倾斜页上标串行。11/18 H295 从 ME22、ME04 提出多栏。H323、H324、H377 讨论 MECW 的遮挡、分栏归属及通用识别 | 读序和版面断点是输入条件。连接负责使用这些信息。保留横排短标签及重复末词，不写卷号分支 |
| 缺文与普通差异 | 10/27 H051、H056 受损 OCR 仍可能有词框。11/02 H218、H220 要首尾无对应才报缺。11/18 H292 多一个 e 不应使后文全缺。12/23 H427、12/25 H464、H467 和 H468 要保住行尾、括号错和块首公式 | 分开测试用词差异、可疑 OCR 区域和完全没有对应。不能以 PDF 侧为空这一条件直接判缺 |
| 缺文位置 | 10/28 H072 词首缺字落在词前。11/03 H229、H235、H238 强调跳转、弹窗、高亮一致。11/26 H363、H364 给 ME23-702 的 sagt 记录区域。12/01 H385、H386 纠正 August 脚注误点正文 | 可信区域、前后边界、无可靠锚点三种结果要区分。锚点只算一次，外部控制词框绘制 |
| 混合选区 | 10/30 H121 要缺文和普通差异分窗。12/25 H465 明确多段缺文同窗，混有普通文本或差异时展示整段 HTML。随后指定 missing 为 diffIndex 实例布尔值 | 默认按后来的展示要求，缺文本身不生成删除编辑。单独确认混选是否还允许处理其中普通差异 |
| 原文与规范化 | 11/08 H276、H282 选区原文差异要可见且不覆盖字体队列。12/25 H458 曾删专用分支。12/26 H476、H478 要选中范围原文不同时才默认弹文本对比，取消限跨行 | 选区自动弹窗与默认差异队列分开。两侧同为 berüchtigten preußischen 不自动弹文本对比。保留手动查看、字体和用户设置 |
| 批量替换 | 10/27 H050、10/29 H115、10/30 H134 从同模式扩展到文件中全文相同且改动相同的选区。11/02 H222、11/03 H227 保留词内上下文和大选区。11/08 H276 禁止误改别处的 e。12/25 H454 只在仅差标签分支放宽一个外侧标点 | 分开验单差异和整段选区。高亮、弹窗计数、实际编辑范围一致。不能普遍去标点，也不能只在当前选区内找 |
| 字体与原文 | 10/26 H016、10/28 H076 要粗斜独立。H090 尝试并入相邻标签。11/03 H224 要增量处理。12/24 H441、H445 两侧完整审阅，H461 反映普通文字全粗 | 字体晚到不移动文字候选。字体冲突按属性处理。原标签、空格、嵌套及实体均应在写回后验证 |
| 编辑后刷新 | 11/02 H204 局部与全文一致。11/03 H238 连改末词。11/05 H265 分窗替换高亮消失。12/25 H456、H457 和 12/26 H479 要避免队列循环及 PDF 高亮闪失 | 保留可见效果，不先锁死继承算法。增量和重建都对照真实落点。窗口生命周期需另测 |
| 归属和精简 | H173 不重复探测。H300–H315 合并连接和差异信息。H381 的 600 行旁路实验最后要求删除。H390、H391 为 TS 试验。H469 要在原脚本合并区间查询和候选生成。H474 最后允许 locator 持有 notice。H480 要从数据源整合 | 以当前 JS 为准，稳定数据在生成处准备一次。界面状态与定位结果分开。旧实验行数不作为本次硬指标 |

## 会话检索表


### 10 月 26 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H000 | Refactor replacement into review | Make big revise on current scripts: 1.Abolish simple 'replacement' buttom, make it become 'review'. 2.When press this 'review… <br>末轮　The reader side highlight for diffs should be set by default when the divided windows… | `01a17536-cf32-7ca1-ad88-fae4bc53c468` |
| H001 | Review preview behavior integration | Can current behavior triggered by 'preview' buttom be intergrated or simplified with other previously not changed behaviors? <br>末轮　So do it! | `01a1754d-0012-75c2-b363-411262e31e0d` |
| H002 | Fix PDF diff preview highlights | Revise current public\pdfdiff: 1.When I press 'preview', then all the differences can be red-highlighted, or other wise origi… <br>末轮　You shouldn't make that complicated addtion for revision! Please simplify your revisi… | `01a1755a-e328-7a92-b149-2b32312255c6` |
| H003 | Fix replacement review edit access | Revise public\pdfdiff\replacement-review.js and public\pdfdiff\pdf-selection-diff.js or public\pdfdiff\pdf-review-provider.js… <br>末轮　And also sourceDecoraction | `01a17564-9101-7c80-a39f-6eb6912e7715` |
| H004 | 修复分屏检查按钮和差异弹窗定位 | 1.Recover 'check PDF/HTML' buttom when windows is divided. 2.Make sure in preview mode, the pop up still around the exact pos… <br>末轮　Simplify the revision, especially revise on current flow! | `01a1757f-1c4a-71b2-886f-1f367385ee3d` |
| H005 | Fix preview popup selection behavior | Fix the problem that when selecting whole word like this when preview mode openning the pop up cannot close meanwhile the sel… | `01a17594-9656-71c2-92c7-d9db96cc599b` |
| H006 | Explain sourceDecorations merging | What does this: function sourceDecorations(model, edits) { return edits.map(edit =&gt; ({ range: rangeAt(model, edit.start, edit… <br>末轮　So maybe move and merge sourceDecorations back to public\pdfdiff\replacement-review.j… | `01a175a0-3e1c-75e2-829e-c6f250e7cf10` |
| H007 | Fix check PDF stacking order | Clicking on 'check PDF' can't trigger PDF on top but rather oppsite. | `01a175a7-19c3-7ef2-bcd6-873ab8548aa1` |
| H008 | Fix popup focus switching | Can you add a detect mechineism to make sure that when switching between windows of PDF and editor the pop up won't close at … | `01a175ae-767b-79f1-b7fe-ea8130940a84` |
| H009 | Simplify PDF review code | Try simplify the codes in public\pdfdiff\pdf-selection.js and public\pdfdiff\replacement-review.js, see what functions and lo… <br>末轮　So given this you can try to simplify further! | `01a175b2-9de1-79f1-a8de-77aa9405c04a` |
| H010 | Fix dual-window popup focus handling | In dual windows mode when both side have all pop up, can it make sure that pop up won't close when user click any where on re… <br>末轮　Try add as little code to revise that! | `01a175db-1892-74d0-a112-6ba8400dfd92` |
| H011 | Improve Monaco diff highlights | For diff highlight in preview mode on monaco side, can you come up with better styles to show the differences like deletion, … <br>末轮　And especially after clicking on the highlight like others. | `01a175e8-b6cc-7193-8132-78306a6b9447` |
| H012 | Make popup highlights clickable | When it comes to muti-selection mode which a sequence contains few diffs, can it make highlight inside pop-up clickable and t… <br>末轮　Can it only select on the exact one highlight user clicked? | `01a175fa-9fa7-7ac3-819d-67714e933902` |
| H013 | 检查 ME08-360 弹窗定位 | Check ME08-360 to see why some pop up miss the position that not right up or beneath the position in PDF? | `01a17607-ca57-7f00-af92-4f92c91e94f0` |
| H015 | Make nonexistent cursors clickable | Can you also make non-existent cursor on pop up also click able and trigger same behavior as oridinary diffs? | `01a1761d-d0a8-7ea3-88a4-ec43dae14384` |
| H016 | Diagnose ME08-366 font discrepancy | Check ME08-366, see why can't font discrepency work for &lt;p style="text-indent: 0;"&gt;&lt;b&gt;Aus dem Englischen.&lt;/b&gt;&lt;/p&gt;?… <br>末轮　So fix it! | `01a1765f-12c3-74c2-95c1-688e94ffab09` |
| H017 | Fix ME08-374 misalignment | Check ME08-374, see why firstly it misalignemt and even patched the 'Konsequenzen' to the end of the file. <br>末轮　Or you may not roll back but on current edition check what make the loding slow down … | `01a1766b-47d5-7543-988d-3cb510464fee` |
| H018 | Speed up cold-open highlights | 1.Simplify the codes to fasten the highlight rendering for a page from cold open! Still 50/100 ms! 2.Make sure that empty cou… <br>末轮　Still the highlights can't be loaded in time! | `01a17686-750d-73f3-aeff-6c3a5ca865d3` |
| H019 | Fix slow highlight rendering | Checkout what make current highlight take 10s above to render and fix it! <br>末轮　Checkout whether CSS is correct. And sometimes after minutes I scroll to other pages … | `01a176ab-1b16-7700-b74e-4f5a95b17b8e` |
| H020 | Delay highlights until PDF text is | Do the current highlight set to be work only after whole PDF's text is loaded? | `01a176c6-edf7-7682-a293-264b19701476` |
| H021 | Verify pageScopes scope usage | In public\pdfdiff\pdf-selection.js, does index.pageScopes.get(entry.index)?.scope exists in other code? or is it a wrong clai… | `01a176ce-fab8-7d02-8334-4e03b3c0c6f2` |
| H022 | 检查 pdfdiff 变量调用问题 | Check code in public\pdfdiff\, see what may cause wrong in calling variables. <br>末轮　Fix them and simplify them! | `01a176d1-ce9c-7b43-8dc1-2566beda17f9` |
| H023 | Fix delayed Monaco diff highlight | Check out why orange diff highlight on monaco editor side didn't render immediately and fix it, no need to test. <br>末轮　From cold open, I can't see the orange monaco text diff be rendered! | `01a176dc-76d6-71e3-87f5-b05e6e07e152` |
| H024 | Fix delayed Monaco diff highlight | Check out why orange diff highlight on monaco editor side didn't render immediately when newly opened and fix it, no need to … | `01a176e2-2ec7-7413-bbca-16d490cdf043` |
| H025 | Fix delayed Monaco diff highlight | Check out why orange diff highlight on monaco editor side didn't render immediately when newly opened and fix it, no need to … | `01a176e2-5937-7123-9e7c-0075b02604f2` |
| H026 | 加快 PDFdiff 文本高亮显示 | Fix the rendering of current PDFdiff, I wait for half minute to see the highlight ready, but I want it ready even before PDF … <br>末轮　For default highlights lie outside the visible pages, can it avoid when clicking it i… | `01a176e8-5c3b-75a1-90ab-e337f6261003` |
| H027 | 简化 PDF 选择与替换审核 | Simplify the logic and process in public\pdfdiff\pdf-selection.js and public\pdfdiff\replacement-review.js while keep the beh… | `01a176f3-d957-7622-be4c-663801d0941d` |
| H028 | Remove PdfSelection editor hooks | Delete window.PdfSelection?.attachEditor(source.editor); likewise codes in reader-ui and reader-app.js! <br>末轮　Make sure original attachEditor can still work. | `01a17713-cf3f-7a60-9467-253089efacc2` |
| H029 | Improve PDF diff highlights | Justify the default PDF side diff highlight css style to give better presantation to user, and try make it become a optional … <br>末轮　Divide PDF 与源码差异高亮 into two, one is PDF, the other is source, so that highlights can … | `01a17728-5a01-70d3-ad01-9c5f179b5740` |
| H030 | Make current PDF default highlight also clickable and activ… | Make current PDF default highlight also clickable and activate same event as others, or simply adding a condition in current … <br>末轮　Make your addition more simple that intergrated in original conditions and listeners.… | `01a17735-63ae-74d0-824c-f17ad2bf8981` |
| H031 | Improve PDF cursor highlighting | I mean CSS style of the cursor. <br>末轮　Or still in js if original style is controlled by js, since I tried for sometimes tha… | `01a1773e-cb12-7090-9e73-e822c2b652da` |
| H032 | Take ME08-411 as an example to fix problem of text highligh… | Take ME08-411 as an example to fix problem of text highlight/popup: 1.Let diffs behind some symbol or letter with blank forwa… <br>末轮　Can you add back copy clipboard fix? | `01a17774-3dfc-7692-822b-e38c1fbbdb30` |
| H033 | 诊断 ME08-423 高亮弹窗 | Check ME08-423, see why highlights like weißen,ab can't trigger popup. Make judgement wheher it's PDF side problem or Scripts… <br>末轮　So maybe unify these cases: all highlight on spaces after that word rather than simpl… | `01a177cd-ba70-7223-a5d0-bd8dc901ffa0` |
| H034 | Fix ME08-432 diff highlighting | I manually created a fault in ME08-432 to test highlighting but it turns out failed: I create sag Stiebe but these two both n… <br>末轮　Amd what about their relevant pop-up when selecting texts? Should or shouldn't these … | `01a177f5-327a-73f0-9fb6-bd563cef905b` |
| H035 | Research diff highlight pop-up UX | How should diff highlights' relevant pop-up when selecting texts be designed? Should or shouldn't these missing marker be inc… <br>末轮　Or just simplize it to make sure all boundary content can have pop up? Or cancel that… | `01a17803-bc90-7340-b967-2eaa3fbe06a1` |
| H036 | Improve diff highlight pop-ups | Make a reasonable and simple diff highlights' relevant pop-up configuraion when selecting texts as some main popular editors'… <br>末轮　No need to add what option! I only mean when dealt with border cases! | `01a1780a-6528-7a53-a4cd-5509b4b536ec` |
| H037 | Fix popup jumps beyond viewport | For some diff clicking popup, no matter same page conversion or those cross physical pages HTML conversion like ME08-429, it … <br>末轮　Make revision more compact and try merged with previous code. | `01a17825-a41a-7931-a3c3-dfa4bf645af6` |
| H038 | Diagnose same-file diff issue | Why current same file diff can <br>末轮　NONONO! I MEAN ONE FILE A LIST! NOT EACH DIFF EACH LIST! | `01a17843-cc03-7ae0-90cc-42bc052350ad` |
| H039 | 恢复原始弹出列表行为 | Reconver back original pop up lists back! And all other behavior such as same candidate replacement and highlight should reco… <br>末轮　Check current editor running on localhost:17000, see why the entries still keep in fa… | `01a17850-bb48-7711-958a-94777db4526d` |
| H040 | 恢复格式差异替换与高亮 | Recover same pattern diff replacement and highlight (including during selection). <br>末轮　When the PDF default highlight is off. | `01a17876-2903-70d0-a3a3-d2d6b5744840` |

### 10 月 27 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H041 | Restore PDF and editor revisions | Add these revisions back from commit 52d39a2b4ff56a1b7a02a20aa1202b91fe3ad5eb: 1.PDF independent diff highlight logic and sty… <br>末轮　Also you can restore marker's behavior back. | `01a17a53-c481-7c90-abda-65c289a32562` |
| H042 | Restore review list sequence | Add back review list sequence from commit &#96;652cc5a7&#96; which I stored in public\temp\pdfdiff | `01a17a84-1213-70f3-abba-9232598c4b03` |
| H043 | Fix ME08-411 review popups | Continue fix on ME08-411: 1.For Prahlerereien it still highlighted repeatedly with the other re highlight can't trigger pop u… <br>末轮　You still don't fix these problem! | `01a17a88-2594-72f0-923c-024acf0a9241` |
| H044 | Extract benchmarks and clean tmp | Extract some variable benchmarks from tmp/, write them into tests/. Then clean this folder. | `01a17a8b-ac7a-7e82-86e4-acf4f0830249` |
| H045 | 修复 ME08-412 对齐与高亮 | Check ME08-412's two misalignment: 1.des didn't posite to its place 2..The hythen didn't accruately highlight but after selec… <br>末轮　Still, it falls back to simple search. | `01a17a9a-478b-7130-ba6e-ffec2da56fc1` |
| H046 | Simplify sourcePageScope | Can current sourcePageScope in public\pdfdiff\pdf-selection-diff.js be simplified while keep its results the same? <br>末轮　Maybe let extend become a funcition? | `01a17aa9-27c8-7fc3-9924-5334d0025272` |
| H047 | Locate PDF diff highlighting | Tell me where to change the PDF side's highlight of diff? <br>末轮　Can two highlight style divided: I want default PDF highlight still has that kind of … | `01a17abe-5db7-7991-81a7-11131bf87b51` |
| H048 | Fix PDF same-pattern preview | Do a revision to same pattern highlight on PDF side: make sure they can highlight in .mew-pdf-review-pointer.mew-review-previ… <br>末轮　I still want the deep color as selection mode for all circustances and light color fo… | `01a17ad6-289f-7370-bfa0-4ee882cfd0ef` |
| H049 | Fix right-half highlight clicks | Why clicking the right half of a single text highlight can't trigger pop up? | `01a17b04-6903-7a52-b9f2-de7904c24de8` |
| H050 | Scope pattern actions to context | Make sure that only same context can trigger same pattern pop up, highlight, and further replacement in public\pdfdiff\pdf-se… <br>末轮　Why you move it to public\pdfdiff\pdf-selection-diff.js? It's data reading funciton?!… | `01a17b89-0ab7-7961-bc47-4b50d81f2ca9` |
| H051 | Improve OCR layer alignment fallback | Check ME08-241,ME08-247,ME08-432,ME08-446,ME08-449,ME08-457, check how can script be adapted to those OCR layer with shifting… <br>末轮　Simplify the revison, check and fix other existing patterns rather than adding more! | `01a17b93-cd6b-77e2-937b-eb66299a7851` |
| H052 | Fix PDF font difference selection | Make two revisions/fixes: 1.When selecting through the range cover the font discrepency, it can't select and pop up all range… | `01a17bf3-0347-7133-8045-6b6a5344c377` |
| H053 | Simplify PDF text normalization | Check ME08-241,ME08-247,ME08-432,ME08-446,ME08-449,ME08-457, see what may public\pdfdiff\pdf-selection-diff.js do to normaliz… <br>末轮　to track for its context! | `01a17bfc-8d2a-77a3-bac5-b2003c69a045` |
| H054 | Improve PDF selection context | Check and revise public\pdfdiff\pdf-selection-diff.js, make sure current text selection can use diff to locate the context ad… <br>末轮　Can this fall back be more simple? | `01a17c2b-4a1f-7e50-bdb7-849127ff875b` |
| H055 | Make a new mechenism for pop up fall back when corespond co… | Make a new mechenism for pop up fall back when corespond contexts are missing: 1.Add cursor marker highlight as missing text … <br>末轮　Check why ME08-385 have this contradictory behavior? | `01a17c81-15d9-7e52-a17c-5ef8f86aff03` |
| H056 | Fix ME08-385 behavior | Check why ME08-385 have this contradictory behavior and fix it. <br>末轮　If some words can be patched inside the missing context, which means the contexts are… | `01a17cef-06d2-7073-9c9c-b6c540c26d0c` |
| H057 | Fix OCR side text highlights | Can you make those HTML side text highlights that have no correspendent text on OCR layer fixed rather than variable when sel… <br>末轮　Check more for ME08-327, ME08-380, ME08-452, ME08-453, make it more universal. | `01a17d30-1131-7421-ac2c-ed269d7d0483` |
| H058 | Fix OCR highlight fallback | Try make a clean and normal fix and cut for non-existent OCR highlight behavior. 1.Only after diff can't locate the context s… | `01a17d68-139a-73f0-8a89-f923b07bb39b` |

### 10 月 28 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H059 | Simplify corrupted OCR handling | Make a thoughout clean and simplification on pdf-selection-diff.js's corrupted OCR handling and report: 1.Make sure intact Wo… <br>末轮　I need you simplify! Not adding more! | `01a17f83-9414-76a2-9599-4991a7fe4f64` |
| H060 | Integrate OCR gaps into textDiff | Can these OCR text corrupted/missing detection be merged into textDiff? And stop using carets to denote it, treat them as nor… <br>末轮　When I only select some of the text, can it pop up with only the text I selected? | `01a17f97-8f05-7b91-a9af-41db0fce2d04` |
| H061 | Simplify missing-text detection | Can current missing text detection be simplified in public\pdfdiff\pdf-selection-diff.js? | `01a17fb3-0761-7d90-b0ba-89f57391d302` |
| H062 | Fix ME08-452 missing text boundaries | I notice a very werid behavior for missing text report: in ME08-452, some were actually have relevant texts before the corrup… <br>末轮　Simplify these fixes. No need to test. | `01a17fbc-d9f1-73e0-9ac8-39d8c0fa2762` |
| H063 | Fix ME17 font diff popups | Check out ME17-463 and ME17-464, see why font diff highlights didn't be listed into entry and can't trigger pop up. | `01a17fca-2701-75b1-bb55-53d50e55feca` |
| H064 | Fix ME08-500 footnote diff popup | Check ME08-500, see why can't it pop up when clicking the footnote's diff? <br>末轮　Since it's mapped, there should be relevant highlight and anchor position? | `01a17fea-af45-7550-880f-671c4237cb82` |
| H065 | Locate ME08-511 trigger | Check ME08-511, see what trigger if (!Number.isInteger(start) &#124;&#124; !Number.isInteger(end) &#124;&#124; start &lt; 0 &#124;&#124; end &lt; start &#124;&#124; end &gt; … <br>末轮　I think you should fix that. Make sure both side can have same conductive dots. | `01a17ff3-b89c-7ab0-b09a-0fc83a40ffdd` |
| H069 | Simplify missing text detection | Make revision on public\pdfdiff, simplify all the logic of missing text detection. <br>末轮　So simpliy! | `01a18140-d143-7b50-a010-d3028fdaaa38` |
| H070 | Update preview diff highlights | Mkae a revision to current diff highlights' style in preview mode to make them more comfortable to user like modern editors. <br>末轮　I mean caret style by default. Not just preview highlights. | `01a18154-3e95-7fb1-9689-e28eb48ed4f6` |
| H071 | 修复第32卷OCR文本对齐 | Fix text alignment to fix the lost-alignment in volume 32's page 144, 159,162 where there actually exist text in OCR layer ca… <br>末轮　Make simple fixes in previous existing flow! Don't add that much! | `01a1816f-5d84-7830-b8f0-6aee8a01ccfb` |
| H072 | Fix leading missing-char highlights | Can you make missing chars at the start of a term can be highlighted as a caret before the term rather than on blank? Only if… | `01a18183-1e54-7903-bf77-bf3e733b392f` |
| H073 | Simplify font diff highlights | Simplify the style of font diff highlight: 1.if user select one range of the diff, then it only highlight that range, no need… <br>末轮　Text difference still keep orange highlight, and since the highlight is all independe… | `01a18194-3d74-7200-8df8-d01b0f2f1305` |
| H074 | Why in preview mode, the font insertion has a border line o… | Why in preview mode, the font insertion has a border line on the right? Can it be canceled? | `01a181a6-5e99-7492-a20d-fabcad6e1a9d` |
| H075 | Investigate ME32-150 highlighted 9 | Check out in ME32-150 to see why clicking on highlighted 9 have no reaction. | `01a181af-1165-7491-8e24-616855ad9bd5` |
| H076 | Add independent bold detection | Make detection of bold font an independent entry in checkbox to trigger relevant style addtion. <br>末轮　Also italic be independent of bold. And made them into reader.settings.json. | `01a181b3-7067-7563-a89f-5f4aa89dd524` |
| H078 | Fix missing ME32-151 carets | Check ME32-151, see why carets for Führern and Philipp aren't appear. | `01a1824a-d083-7dc1-af41-2b4ca645204e` |
| H079 | Brighten preview highlights | Can you have a more obvious color for preview mode's grean and red highlight? | `01a18257-659d-78a3-88ee-4ab57cac2364` |
| H080 | Fix Monaco highlight refresh | 1.Check ME32-153 and ME32-155, see why clicking on the highlight would trigger all other highlight (Monaco side) refreshing a… <br>末轮　When scrolling from page 152, apge 153 suddenly add more highlights when I roll back!… | `01a1825f-806c-78e2-993a-9c682a80039e` |
| H081 | 查找 ME32-154 PDF 插入符问题 | Check ME32-154, see why can't clicking caret after wieder can't trigger PDF side's caret? <br>末轮　Try fix on previous codes! Don't add new lines recklessly! | `01a1826f-cedd-7cd1-bc3d-e90aa9d10a8c` |
| H082 | Check why selecting on monaco editor is jammed? Or not rend… | Check why selecting on monaco editor is jammed? Or not rendered that fast? | `01a1827d-79c9-7323-bbb3-b4d75e1e5c80` |
| H083 | Fix ME32-168 PDF highlighting | Check ME32-168's problem: a text diff of html at the end of the word didn't trigger correspond PDF side highlight and fix tha… <br>末轮　Further more when the selection includes raison even only raiso, it can't highlight a… | `01a182b8-9112-7eb2-b86b-cfab3806156f` |

### 10 月 29 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H084 | Fix ME32-169 PDF highlighting | Check ME32-169's problem: a noisy text diff of html at the end of the word didn't trigger correspond PDF side highlight and f… | `01a1849f-08eb-7080-9a97-b8c152480098` |
| H085 | Fix range overlap popup blocking | Can you try a thoughout testing and cleaning to prevent range overlapping stop script to pop up normally? <br>末轮　Don't add that much! Try a simple fix incoperate inside current flow! | `01a184a4-2703-7602-ab82-ab9f97134189` |
| H086 | Simplify PDF diff mapping | Try simplify current diff mapping for selection and text/font diff. Make sure the texts can be mapped more simply and faster … <br>末轮　Meanwhile patterns in normalization shouldn't regarded as difference! | `01a184b6-0eb8-7661-ae6e-b1bcf8623a3b` |
| H087 | Fix ME32-186 replacement sequence | Check ME32-186, since salut can be normally patched, why it included in the replacement sequence? Try check and fix on curren… <br>末轮　In next page, check why diff alignment caused repetion. | `01a184e1-f9ef-76f0-8002-f3f407842ce3` |
| H088 | Refactor PDF selection diffs | Make simplify for public\pdfdiff\pdf-selection-diff.js and public\pdfdiff\pdf-review-provider.js: 1.I want a overall updateab… <br>末轮　Not only shares, but also auto update! | `01a184f3-339c-7321-9480-d39a01495979` |
| H089 | Share data across PDF review helpers | Can sourceDecorations,reviewCandidates,textEdits,fontEdits,rememberConnection,connectedRange try to share one data strcture e… <br>末轮　Alright, so can now can you simplify these funcitons while keep there overall output … | `01a1850c-04c3-78c2-905d-640e0b79d7af` |
| H090 | Adjust fontEdits text movement | For &#96;fontEdits&#96; , whether it can move text inside nearby tags rather than moving tags outside for those cases? | `01a18516-1928-74d1-b65a-453ab744aafa` |
| H091 | Integrate reviewCandidates and items | Can current reviewCandidates and reviewItems be intergrated? Further more can reviewCandidates moved and intergrated with pdf… <br>末轮　I mean roll back to the divided &#96;reviewCandidates&#96; and &#96;reviewItems&#96; | `01a18520-78ab-7630-a849-c470dbb9b5c7` |
| H092 | Share the Candidates list | Can the Candidates become a shared list for class? So that each may simply insert to the candidate list? Will it make the scr… <br>末轮　I mean in public\pdfdiff\pdf-selection-diff.js! | `01a185f3-01bc-76d2-90f4-965cc3ad2ee4` |
| H093 | Investigate divided-window settings | In divided windows mode, why the settings can't keep up with reader.settings.json? <br>末轮　I can't cancel italic detection and bold detection as well! | `01a18617-45e8-7ee3-a9db-cd1eec1c3599` |
| H094 | Update popup scrolling and layout | Make modification on pop up's style 1.Scroll bars' style. Make them as same as other VS code style scrolling bar as well. 2.M… | `01a18627-1526-7173-97be-17dcfe688ec9` |
| H095 | Fix divided-window revision saving | Fix one file saving logic: when user click save revision in divided windows mode, make sure it can be saved. <br>末轮　I mean in divided windows mode, the 'save revision' buttom can only wait for a while … | `01a18658-5f4c-7c42-86d8-1e5c87a3042c` |
| H096 | Enhance the diff's running on windows divided mode: 1.Make… | Enhance the diff's running on windows divided mode: 1.Make sure each page as independent file model as editors! So the scroll… <br>末轮　Can you try intergate your revision into current flow? Also, if in divided windows mo… | `01a18675-95a7-7e62-b530-6e49cfee9ffc` |
| H097 | Modify public\pdfdiff's behavior in divided windows mode to… | Modify public\pdfdiff\'s behavior in divided windows mode to fix: 1.Make sure pop up on both side can all use 'replace &amp; save… <br>末轮　Intergrate your revision into other existing flow! | `01a186c3-fbe3-7050-a84a-e0224cb525af` |
| H098 | Find split-window PDF page linkage | Why can't current reader.html's PDF in divided windows mode degraded to one-side linkage of PDF's scrolling to open HTML that… <br>末轮　No need, I will start myself, is all ended? | `01a186e3-d5a2-7552-8cf8-56f115fb28c0` |
| H099 | 恢复 PDF 同上下文高亮 | 把public\pdfdiff\pdf-selection.js中同上下文同时在PDF侧高亮的逻辑改回来。 <br>末轮　现在它也照样可以修改同上下文的候选吧？ | `01a1872a-1e7d-7c62-a290-c3c70eda7656` |
| H100 | 整合位置索引遍历与刷新 | 考虑pdf-selection-diff.js中，位置索引/mapping/connection的遍历、循环是否有整合的空间？可否保证不会多次重复遍历？可以让位置索引的主要处理统一收口到一个函数处理、各方运行时自动调用，或者由类函数触发刷新吗？ <br>末轮　从理论上分析，这样可以简化多少？运行时间会进一步下降吗？行数会减多少？ | `01a1872e-2fd0-7c12-a774-6d5e1115e8a3` |
| H101 | 整合位置索引遍历与刷新 | 考虑修改并整合pdf-selection-diff.js中，位置索引/mapping/connection的遍历、循环。让位置索引的主要处理统一收口到一个函数处理、各方运行时自动调用、刷新。同时使用利用目前的类变量由由函数共享索引。 <br>末轮　那到底可以不可以简化？ | `01a18733-b5b0-7313-92b9-c327138c128c` |
| H102 | 精简 pdf-selection-diff.js 薄封装 | pdf-selection-diff.js中insertionSegment这种类似的薄封装全都删掉。该放回原函数的就放回原函数。不然太抽象又占行。 <br>末轮　sourceRange不然拿掉吧。改成pdf-review-provider.js具体调用rangeAt吧 | `01a1873f-7a61-7601-a728-cd8c1c303c4c` |
| H103 | 简化 PDF 差异范围传递 | 可以把pdf-selection-diff.js里的sourceRange拿掉，同时让pdf-review-provider.js的调用方相应的写法也更简洁一些吗？ <br>末轮　或者给rangeAt加一个布尔值让它直接插？ | `01a18747-6b97-7202-874b-6df84b49e9dd` |
| H104 | 检查能否移除 loadMonaco | pdf-selection-diff.js的loadMonaco可以拿掉吗？ <br>末轮　那就这么写吧，也就是原来的写法。 | `01a1874c-1166-7e21-8d40-a1e22c0b1e59` |
| H105 | 评估整合 connectionDiff 与 localTextDiff | 如果connectionDiff大部分用的是localTextDiff，那么是不是把整个函数和localTextDiff整合起来会更好一些呢？这样本地引擎也增强、也不用再做太复杂的后续处理？先评估一下 <br>末轮　那路径细分可以继续保留，核心对齐算法可以利用这些修改进一步加强。同时以此进一步精简localTextDiff。 | `01a1875b-22f7-77f0-98f4-7c3ca49aaf2e` |
| H106 | 评估 approximateMatches 与 locate | 评估一下把approximateMatches和locate可以获得怎么样的收益吗？可以减少重复遍历吗？ <br>末轮　你刚才的意思是，sourcePageScope和locate有做整合的空间是吗 | `01a18765-93f7-7bc3-aad4-fab71f000024` |
| H107 | 精简 sourcePageScope 与 locate | 请考虑让sourcePageScope和locate形成两个闭环，同时进一步精简两个函数，并考虑让它们只需调用甚至直接共用一次matches <br>末轮　那就改成这种分阶段查询吧。这样代码更精简一些，然后大家再各自反复调用matches。 | `01a1876c-7cc1-7463-83a9-99dd744f9a58` |
| H108 | 整合 sourcePageScope 与 connectedRange | sourcePageScope可以和connectedRange打通吗？甚至整合？ <br>末轮　可以保证sourcePageScope里一些精度更高或者更低的逻辑直接给&#96;connectedRange()&#96; 用上，之后少调用或者只需增加调用一部分就行了吗？… | `01a1877a-7ec1-70a3-a713-8daec4209513` |
| H109 | 将 partsInRange 整合进 fontRuns | 把partsInRange整合进fontRuns里。 | `01a18793-b749-7412-8a66-160268eb4976` |
| H110 | 合并 PDF 解包循环 | 检查一下pdf-selection-diff.js里有没有什么重复解包是可以在生成阶段就做完、同时合并成一个解包循环的？ <br>末轮　精简了吗？不该是越加越多啊！ | `01a18796-5708-77c2-90cd-05116d2f5446` |
| H111 | 移除 rawRange 薄封装 | 把rawRange分回各个脚本吧。取消这个薄封装。 | `01a187a9-0136-7bd2-b346-b44552a4b043` |
| H112 | 修复同上下文 PDF 高亮遮挡 | 检查一下pdf-review-provider.js的同上下文候选PDF同时高亮，保证弹窗不会遮挡任何一个高亮。 <br>末轮　同时单个的高亮组弹窗检测也一样！ | `01a187ac-03fb-7022-9576-0a2a2b29447b` |
| H113 | Fix lingering PDF diff highlight | A very werid problem: when I click on PDF's diff highlight, and them I click else where in PDF, the pop up closed but highlig… | `01a187b9-d290-7b62-96f9-7d59f0b45268` |
| H114 | 保留切换窗口后的高亮 | Perserve the highlight preserving by first click back to current windows for selection if switch through different windows, l… <br>末轮　Don't add that much! using current flow and inmitate what pop up does! Only need to a… | `01a187c7-7d7e-70c2-895f-5f94d1f86caf` |
| H115 | 恢复同模式候选词批量替换 | Recover when selecting one term, all candidate with same pattern can be selected, highlighted and replaced as well! | `01a187d3-6ff8-7d93-b23e-93f08fdfdcd2` |

### 10 月 30 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H117 | Unify selection and connection diff | In ME32-018's Prokesch-Osten, it become so weird that kesch has highlight, meanwhile after hypthen it still have highlight, a… <br>末轮　Can you intergrate these hythen revison in other existing flow rather than adding mor… | `01a189bd-be9e-76c0-acc7-40dfa40a4e8b` |
| H118 | 精简 PDF review 数据流 | 精简、清理pdf-review-provider.js、pdf-selection.js、replacement-review.js，去除过度封装、重复遍历、同一数据重复解包，保证数据流读写快速、精简。 <br>末轮　可以让pdf-review-provider.js在生成高亮、候选时就一次性解决吗？或者分步解决也行。只要提高函数共用、复用率就可以。总归让整个脚本更精简一些。同时可以把… | `01a189d8-ae31-7903-9c73-32cb1573c704` |
| H120 | 排查 PDF diff 多页映射 | 检查一下pdfdiff里的脚本，看看为什么在处理多页组，尤其是分窗模式下处理多页HTML转换的时候，它会显示无对应文本。 <br>末轮　请保证：不论怎么拖，从后往前还是从前往后，不管是编辑器里还是PDF里选取，联动的选取结果都是一致的！因此请基于此修改当前逻辑，用最精简的方法去修改，不要再增加纠偏条件！ | `01a18a1a-a442-7723-994d-0f701669dc9d` |
| H121 | 分开缺失内容与文本差异弹窗 | Modify for seleciton: if it contains missing content and text diff at the same time, then these two should divided into diffe… <br>末轮　You should check revise on existing logic, adding no more additon to check or correct… | `01a18a3d-8dca-7553-85ef-ea486827cf87` |
| H122 | Simplify sourceDecorations logic | Can if (!items) { const shared = connections === this.preparation?.pairs &amp;&amp; this.differences; items = shared ? shared.items :… <br>末轮　Can it be more simple but still utilize cache? | `01a18a70-f25c-7530-88d2-633ac4e05ff4` |
| H123 | 为 Monaco hover 的 PDF 链接绑定点击事件 | 给monaco侧的利用monaco原生API进行的hover popup加个链接：让这个链接bind和点击highlight触发弹窗同样的事件，也就是弹窗、高亮等等，分窗模式时在这个事件基础上再多绑定一个切换到PDF的事件。链接加在'PDF:'上。 <br>末轮　还可能精简吗？ | `01a18a9c-5cac-7202-a04d-7b13648ce812` |
| H124 | 评估预览模式的 Diff 替换 | 目前可否在预览模式下，利用monaco API暴露的diff高亮替换按钮，对内容完成替换？这样将来也可以更好的移植到VS code上。 <br>末轮　我就是考虑给用户手改的时候提供一个更好的选项binding这样，Code Action就归Code Action了。那这样边界划分的话应该就合适了吧？ | `01a18af7-807d-70c3-afd8-e808097c4783` |
| H125 | Add replacement entry points | 给目前的replacement-review.js加几个入口，同时充分改造/复用pdf-review-provider.js生成的替换方案： 1.在预览模式打开时，调用monaco的code action，把拟议的替换变成一个灯泡放进去 2.在任何模… <br>末轮　不要把pdf-review-provider.js越改越复杂！请精简！该整合到现有的替换建议生成函数就整合！不要再多加！ | `01a18b01-7c69-7963-95e8-5459c70b0b42` |
| H126 | 修复预览模式灯泡关闭弹窗 | 可以保证预览模式下，点击monaco的那个灯泡，不会把弹窗关掉顺带把灯泡给弄没吗？弹窗和高亮取消固然是点击他处后的默认行为，但是否可以让monaco的灯泡和分窗模式一起作为一个例外的判断呢？ <br>末轮　那就干脆取消预览模式下才打开灯泡的限制吧，什么时候有选取了都行。 | `01a18b15-e11e-7fb2-8545-ecd43f73833a` |
| H129 | 将斜体替换与预览放入灯泡 | 1.可以把斜体的替换及预览也放到灯泡里吗？ 2.如果内容过多，可以参考VS code这样折叠起来，然后调用这种输入框吗？还是这种输入框不是monaco原生的？不是的话就算了。 <br>末轮　让它跟VS code对标就行。 | `01a18b3b-6d53-7860-b588-1660b22ffbe0` |
| H130 | 将 Monaco 弹窗改为 Content Widget | 把目前monaco一侧的弹窗改用Content Widget接入，保留目前的逻辑作为普通编辑器的fallback。 | `01a18b42-02ec-7293-a1b0-da2e7acc4575` |
| H131 | 支持拖拽 PDF 侧弹窗 | 可以让现有的PDF侧弹窗支持用户自行拖拽吗？ <br>末轮　加个双击回anchor住的位置的一行事件绑定可以吗？ | `01a18bbc-d847-7c72-a297-a482ac39f9f6` |
| H132 | 跳过 OCR 缺失项的 HTML 加粗 | 调整一个：如果报了OCR文本缺失，就不用对HTML侧的文本做加粗了。 <br>末轮　具体一点，是弹窗不用再用高亮类包裹了。反正PDF侧也没有对应文本。 | `01a18bc5-cceb-72c0-a081-2a1559452b8b` |
| H133 | 调整 replacement-review 配色 | 可以给目前replacement-review.css里弹窗和高亮重新设计一下配色吗？让它可以跟VS code/当前monaco的配色更搭一些。 <br>末轮　主流VS code插件里的文本diff高亮一般都是用什么色（变量） | `01a18bca-a22c-7b22-8c05-26292b259e71` |
| H134 | 修正同上下文批量替换 | 修改下public\pdfdiff\pdf-review-provider.js现有的框选后同上下文候选内批量替换逻辑：同上下文是指文件中与选中的内容一致、且包含同样替换pattern的内容。因此不要仅以词的开头序列匹配，而是任意选中序列。注意利用m… <br>末轮　可以再简化吗？ | `01a18be4-3987-7042-a73a-d561254b945b` |
| H135 | 精简 selectionCandidate 和 reviewItems | selectionCandidate可以精简或者直接删了吗？让reviewItems更简单一些？同时刷新机制可以也一并交给reviewItems管吗？这样让代码也更精简一些吧？ <br>末轮　它现在怎么没法直接调用reviewItems？ | `01a18c0d-5577-7613-ab1b-d5ad0d108162` |
| H136 | 整合 PdfLocator reviewItems 入口 | 把provide和reviewItems整合成reviewItems，放入PdfLocator作为整个类的入口，总控。顺便做做精简。 <br>末轮　if (!pdf &#124;&#124; !model &#124;&#124; context.signal?.aborted &#124;&#124; context.pdf &amp;&amp; context.pdf !== pdf &#124;… | `01a18c98-603e-75e3-9c00-72bd8e74c28f` |
| H137 | 精简 onDifference 刷新流程 | onDifference是不是可以复用整个PdfSourceIndex或者PdfLocator已有的类刷新、类控制函数以提高效率、精简流程？ <br>末轮　1.给diff.js那个修改做一下精简，优先使用既有的逻辑、在既有逻辑改。 2.窗口路由不能交给类变量来管理吗？一定要再写个lisener吗？ | `01a18cce-bcac-72a3-bcc4-6d3d0bed4fe4` |
| H138 | 整合 PdfLocator reviewItems 入口 (2) | 把provide和reviewItems整合成reviewItems，放入PdfLocator作为整个类的入口，总控。顺便做做精简。 <br>末轮　那就检查117还是116项吧。这次不要让内存再爆了。 | `01a18ceb-ccc1-7582-bddb-dee2304e159e` |
| H139 | 简化 pdf-review-provider.js | 对pdf-review-provider.js再做简化，保持行为不变。既然现在Listener已经绑定在类内了，看看是否有优化的空间。 | `01a18cf8-6a3d-7b72-b43d-d788ae64f4a0` |
| H140 | 移除 getLocator 并精简 sourceEntry | 做几个清理： 1.getLocator() 删了。 2.sourceEntry有无更好、更精简的替代方案？ | `01a18cfe-4d00-7873-91c6-58fba64391bc` |
| H141 | 简化 prepareReview 绑定 | fallbackLocator.prepareReview = fallbackLocator.prepareReview.bind(fallbackLocator);这行循环写法可以删了吗？把现有某一行调整成这个bind可以吗？ <br>末轮　那就保留吧，但也看看有没有别的行可以直接利用的。看看可不可以不用再把这行加回去，而是改别的行。 | `01a18d00-750d-7d82-b654-f731fb802eaf` |
| H142 | 精简连字符 diff 流程 | pdf-selection-diff.js的进一步加密diff中，为连字符专门准备的条件、判断、流程可以更精简一些吗？ | `01a18d0a-0086-7392-847f-00e061fafecf` |

### 10 月 31 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H143 | 调整 PdfLocator 启动职责 | 把bind从&#42;&#42;PdfLocator里移出来，把fallbackLocator和Locator启动的代码移到bind里，由它一次性启动。&#42;&#42; <br>末轮　那就不能收到类里吗？还是收到某个总的调用函数里 | `01a18edb-5755-7202-a562-5405e914adb8` |
| H144 | 精简 preview 候选展开调用 | 把previewEdits弄掉，让它的各调用方也用更精简些的写法来把preview的候选铺开。 <br>末轮　或者压根就不需要这么铺 | `01a18ee2-1cfa-7862-bead-6d618633acc4` |
| H145 | 精简 prepareReview 和 reviewItems | 考虑prepareReview和reviewItems可否精简 <br>末轮　我是要你精简！不是让你越写越多！ | `01a18ee5-7a1f-71e1-901f-2c57103cf855` |
| H146 | 精简 prepareReview 逻辑 | prepareReview里这一大串： if (context.notices) { if (context.pdf !== viewer()?.pdfDocument &#124;&#124; context.model &amp;&amp; context.model !== co… | `01a18eeb-032b-7ad2-8204-fb8778d0e4f4` |
| H147 | 精简 reviewItems 循环 | reviewItems里的几个循环：for (const anchor of change ? text : &#91;]) 和for (const item of items)、for (const value of data.items)可否考虑整合以精… <br>末轮　对啊，直接变成类变量或者利用本来的类变量（PdfSourceIndex）去操作不就行了？何必再搞这么多遍？ | `01a18efb-f000-7c42-b849-7c584497bd47` |
| H148 | 修复倾斜页面导致的上标错位 | 处理并修复一下pdf-selection-diff.js里，像ME32-391，ME32-393，ME32-402这种，因为页面本身自带倾斜会把下一行上标给带上来导致对齐失效的情况。注意不要再加太多代码，在目前原有逻辑上增删！ <br>末轮　textItemBaseline这个在diff脚本里也用不上，不然移到provider里作为读取脚本用吧。 | `01a18f02-e3c0-7d62-83c3-f0bf77add903` |
| H149 | 精简 onSources | onSources目前可以精简下来吗？ | `01a18f07-9011-7922-88ae-890bf4daf87b` |
| H150 | 合并 presentation() 减少重复 | presentation()可以跟别的函数合并以减少重复吗？ <br>末轮　那就稍微简化下吧。 | `01a18f09-2e46-7112-9420-bfd151c29f4c` |
| H151 | 检查 provider 和 diff 冗余变量 | 检查一下provider和diff里，有哪些是可以直接操作类变量而没必要在函数里重新建一个变量存储的。 <br>末轮　还有刚才你整理出的那些也一起删了！都改成直接读取类变量，或者取消封装、取消重新定义const/let。 | `01a18f0c-35f0-72c2-8653-95a5cd48313a` |
| H152 | 简化 PDF 索引与定位调用 | 可以让PdfSourceIndex和PdfLocator中一部分函数转变成往整个类上写最终结果变量、让其他后续调用它们的函数只需要再简单调用一遍就行吗？ | `01a18f29-c291-7190-a50e-f92569f91741` |
| H153 | 精简 provider 与 diff 状态传递 | 可以对provider和diff脚本里的一些涉及到PdfLocator和PdfSourceIndex的类函数调用以及类变量进行调整吗？让一些只接收类函数调用结果的变量变成直接读取整个类在函数调用后的结果（类变量），而不是在函数内又新建一个变量来存。同… <br>末轮　还可以再清吗？ | `01a18f32-8fa5-7e52-b591-f0949523817a` |
| H154 | 检查 PDF 选区与审阅重复遍历 | pdf-selection.js和replacement-review.js中，是否有与pdf-selection-diff.js和pdf-review-provider.js重复的遍历可以精简？亦或是其他步骤上有重复调用、过渡防御？ <br>末轮　你列的前四项都收了吧！ | `01a18f3e-6773-7100-805b-7884e837e012` |
| H155 | 精简 PDF 选区与替换审查 | pdf-selection.js和replacement-review.js中有没有什么代码、流程上可以精简的地方？有没有什么反复读写的变量可以精简？有没有什么其他脚本已经完成的过程可以删去？ | `01a18f43-aa20-7491-9768-2bd912c3a11d` |
| H156 | 迁移 pdfdiff 到 VS Code | 把当前public\pdfdiff无损、不做太多修改，搬入mew-html-reader-vscode内。 <br>末轮　打包我自己来，原来的public的replacement-review.js你帮我恢复就行。 | `01a19026-4780-7482-9b16-73bccbbb1eff` |
| H158 | 优化 replacement-review.css | 1请考虑如何让replacement-review.css <br>末轮　不然还是交给pdf-review-provider.js吧？它是实打实的有文件模型管理的。replacement-review.js照样只管弹窗、高亮等UI行为吧？ | `01a190ec-ead3-70d2-873d-a7667b491a24` |
| H160 | 复用 Monaco 模型管理 | 查看pdf-review-provider，不能利用之前monaco版本已经建立的模型管理吗？一定还要自己再建一遍吗？不能利用之前的文件状态管理等等函数吗？ <br>末轮　用得着写这么复杂吗？简单点。 | `01a19101-18fb-7472-b70c-392ee291b112` |
| H165 | 排查 PDF 另窗识别与编辑器弹窗 | 检查一下目前的VS code插件为何还是无法正确识别到PDF已经另窗打开从而在编辑器一侧也弹窗。 <br>末轮　或者注意一点：让VS code的PDF插件也可以通过那个悬浮条执行对应的事件。总归保证尽量简单地兼容。 | `01a19190-b8df-7131-956d-17b197a20089` |
| H166 | 修复分窗后编辑器侧弹窗 | 怎么回事？另外分窗了以后照旧没法在编辑器一侧弹窗。 <br>末轮　那起码按钮或者链接的绑定也做好吧？ | `01a191bf-7e40-7c53-af7f-eb92ef7075fc` |
| H167 | 排查 VS Code PDF 选字卡顿 | 有几个很古怪的事： 1.VS code插件读PDF的时候，有时竟然无法点选文字（主要是关弹窗以后，或者从前往后选OCR层文字），或者前半部分文字能选，后半就卡半天也没选着。 2.同时弹窗点击他处的关闭的判断也不如网页版灵敏。 因此请检查有关代码。 <br>末轮　检查后修改，不用做测试。 | `01a191c7-d93a-77c0-8eb7-03733e61e112` |
| H168 | 优化 PDF diff 替换后候选加载 | 观察一下，相较前面的几个commit，为何目前的pdfdiff在执行替换后重新diff加载候选的速度要慢上一截。如果找到原因就修改，不用测试，只修改。 <br>末轮　那现在不会再次调用difference生成整个候选吧？ | `01a191e7-7729-7640-a5b1-9a77cf6af855` |
| H169 | 核实 VS Code 文本旁弹窗 API | 核实一下目前VS code开放的文本旁弹窗API，有哪些是与monaco共享的？ <br>末轮　Hover可以有按钮吗 | `01a191eb-b72d-7ac2-8424-1d2637be2f19` |
| H170 | 迁移 sourceHover 管理 | 把sourceHover移给replacement-review.js管理可以精简流程、节省代码吗？如果可以就移吧。不用测试。 | `01a191f3-781a-73c0-9769-81a383116b0b` |
| H171 | 迁移字体候选缓存并改用悬停替换链接 | 对mew-html-reader-vscode\pdfdiff的代码做几个修正： 1.把public\pdfdiff\pdf-review-provider.js里的修改也就是字体候选缓存搬过去 2.在VS code模式下，取消点击高亮在monaco… <br>末轮　这个是原生的吗？那可以直接写替换和预览吗？ | `01a191fa-1a32-7162-9524-e8472cd0ab43` |
| H172 | 精简 PDF 高亮弹窗交互 | 在mew-html-reader-vscode\pdfdiff中， 1.把点击高亮后的行为交给那个弹窗函数管，只需生成链接。同时，不需要有前后条切换、预览等按钮。禁用provider里的hover。或者让provider改用这个弹窗。 2.有选区、点… | `01a19209-d35f-71c1-b9bc-b2a5f37811a5` |
| H173 | 移除 extension.cjs 中的 PdfReview | 把PdfReview从extension.cjs里去掉，全部使用当前pdfdiff探测！不要重复探测！不用测试！ <br>末轮　PDF侧的前后条按钮还是得保留！ | `01a1920c-b597-76f1-b6f9-4efe8e2a3b09` |
| H175 | 简化编辑器侧 hover 弹窗 | 编辑器侧弹窗（hover）简单一点， 1.不要有什么上一条、下一条，也不需要什么预览了！ 2.取消应用什么候选方案，本来不都是替换&amp;保存管的么？ 3.把条件放宽，变成hover就触发弹窗。 PDF侧弹窗不要变。不用测试。同时现在取消合窗分窗的分别，所… <br>末轮　另外点击高亮的时候顺便也让编辑器这边能hover吧。 | `01a1922a-aacf-7f01-8dae-e4f172fd8e8b` |
| H176 | 添加“替换&amp;保存”悬停链接 | 给public\pdfdiff\pdf-review-provider.js的hover也加个“替换&amp;保存”的链接。只用加这个链接就够了，不用测试。 <br>末轮　workspace不能精简？ | `01a19235-4323-7b13-ac3b-25bb08807360` |

### 11 月 01 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H177 | 统一 PDF diff 弹窗 | 对VS code插件的diff功能做几个修改： 1.在编辑器中的选取文本也可以触发hover式弹窗。格式同hover一致，即把原本的选区弹窗变为hover。 2.编辑器中点击高亮时也触发格式跟hover一致的弹窗。 3.因此可以考虑让hover完全由… <br>末轮　不然把所有hover都交给replacement-review.js管理吧，让它兼用弹窗的生成函数和控制逻辑。 | `01a1940b-f1d8-7bb3-9954-cd5af6393a93` |
| H178 | 统一管理 PDF review hover | 把public\pdfdiff\pdf-review-provider.js所有的hover逻辑交给public\pdfdiff\replacement-review.js管理，同时在合窗模式下，让hover变成阅读器上的默认弹窗，不论选取还是点击都… <br>末轮　Hover照样还是交public\pdfdiff\replacement-review.js管理。 | `01a1941b-b1fb-7db1-a9d9-f93483a67321` |
| H179 | 移植合窗模式联动 hover | 把网页版合窗模式的联动hover逻辑搬到VS code插件里。不用测试。 <br>末轮　恢复点击“查看HTML”时可以弹hover的逻辑。 | `01a1943f-fa43-7a20-bac6-27f4e6b74999` |
| H180 | 修复 PDF 链接弹窗文本 | 修复一下VS code插件和网页版中的一个问题：如果从浮窗的那个PDF链接点进去，弹窗会弹这么多出来。请让它的文本和普通高亮点击保持一致。 <br>末轮　有时网页版通过前后条切换也一样会把上下文带出来。 | `01a19456-a4e2-7e62-b6e0-ff4b5a7df1a1` |
| H181 | 添加点击外部关闭 PDF 弹窗 | 给VS code插件再加一个：点击任意一侧的别处时PDF侧弹窗自动关闭。 <br>末轮　那就改吧。不用测试。 | `01a1945e-8332-7250-85e1-e819996760c9` |
| H182 | 排查替换保存跳转延迟 | 检查一下网页版中点击“替换&amp;保存”后，是什么原因让它得花比较长的时间才弹到下一条？ <br>末轮　很奇怪，你这个改法反而：在diff条目很多的情况下要让provider拿到候选等待的时间更久。 | `01a1947d-edf2-74e0-9de2-5a363e0ddae7` |
| H183 | 整合 retainMappings 与 remember | diff脚本里retainMappings不能和rememberConnection整合吗？不用测试。 <br>末轮　那校验可以省一省或者直接调editorSourceIndex更新吗？ | `01a1949e-3a2d-7460-a876-6a148cb44b63` |
| H184 | 修复网页版 diff 弹窗跳转延迟 | 很奇怪，现在网页版中，diff组件中的弹窗反而要等好一会才能弹到下一条。请考虑修复造成等待的原因。不用测试。 <br>末轮　高亮也一样啊，PDF侧直接先跳再等不就可以了！ | `01a194af-99f3-7093-a2a3-7f0bf0c4e321` |
| H185 | Fix ME32-496 footnote boundaries | Check ME32-496, see why do first two footnote report and higlighted with ''missing texts' but actuallly have text and able be… | `01a1953f-8089-7521-b186-89fef1ddce49` |
| H186 | 修复编辑器点选卡顿 | 检查并修复现在一开编辑器以后进行点选选取操作会发生卡顿的问题。看看是那个函数在作怪？不用测试。 | `01a1954b-eaa2-7fd3-87ab-085db45bd7be` |
| H187 | 把网页版中diff、候选生成上做的更新和PD | 把网页版中diff、候选生成上做的更新和PDF侧弹窗的更新搬到VS code插件版里。 | `01a19562-c088-7683-acf8-aa564d033794` |
| H188 | 评估下这几个文件中，是否有与前几个commi | 评估下这几个文件中，是否有与前几个commit就有的其他代码做合并的空间。是不是把新写代码和其他既有代码整合？ <br>末轮　别的文件呢？另外整合的目的是精简，不是越加越多！ | `01a19570-8849-7341-875b-d075885ddab2` |
| H189 | 可以给replacement-review. | 可以给replacement-review.js加一个接入monaco右键菜单调整设置的逻辑吗？ <br>末轮　收了吗？收成这样的了吗？ | `01a19578-2d52-7301-980a-5833352ed1ad` |
| H190 | 关闭联动时跳过 PDF diff | 调整一下功能：如果PDF选区联动被关闭了，其他pdfdiff的功能也就不用调用了。 <br>末轮　这是怎么回事？ | `01a1958b-1039-7791-ad79-4c2cab7a9c4e` |
| H192 | 接入网页版差异审阅更新 | 全部搬到VS code插件里。 | `01a195a0-520c-7412-9483-5d686bafcb18` |
| H195 | 修复选区替换与行末弹窗定位 | 在现有代码基础上做几个修复，不要做太多添加，在现有条件上做调整： 1.保证通过选区替换同上下文同pattern，应该在选区超过待替换pattern的情况下触发。选区等于本pattren的时，除非这个pattern前后都是空格，否则选区仅替换该选区。 … | `01a1973f-e222-7e80-8c83-8af86943c1e9` |
| H196 | 加快弹窗下一处位置计算 | 评估一下可以直接简单修改现有代码，让弹窗计算下一条拟替换位置计算的更快一点，让它可以不用等完整diff太久吗？ <br>末轮　再做一次测试吧。 | `01a19744-03ee-72f3-a197-0dc3c494deb1` |
| H198 | 兼容插件与网页脚本 | 修改一下，让public\pdfdiff\pdf-review-provider.js和public\pdfdiff\pdf-selection-diff.js变成插件/网页双兼容的脚本吧。这样省改两份。sourceHover直接用当前环境判别ban… <br>末轮　if (nativeEditor &amp;&amp; data.side === 'html') return item &amp;&amp; host.showHover(review, { edi… | `01a19766-0e6f-7932-a9c0-ba9761c7b60d` |

### 11 月 02 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H199 | 优化 pdf-selection-diff 快速更新 | pdf-selection-diff.js可以实现：先把diff后某个位置后的前几个内容输出出来的快速更新吗？先让某位置后前几个结果先返回给前面用。这样会修改目前的大量代码吗？如果不会就做一下，在现有代码上做调整。 <br>末轮　return finish(fallback &amp;&amp; limit &gt;= 128 ? fallback : localTextDiff(left, right, detail… | `01a19968-ca4f-7641-a6a4-c04d3544c28f` |
| H200 | 精简 textDiff 写法 | 可以精简下textDiff的写法，让textDiff在功能不变、输出不变的情况下更精简一些么？ <br>末轮　if (update) {这个分支可以精简到几行内搞定吗？同时目前几个if可以考虑整合吗? | `01a199b7-6eae-7cb2-b25f-5ff8c2c5e34a` |
| H201 | 精简 reviewCandidates 循环逻辑 | 可以把reviewCandidates的一些中间变量压减吗？可以把循环中的if判断也压减或者提前到哪里去作为循环的初始变量设定吗？ <br>末轮　sourcePageScope呢？ | `01a199bd-454e-7a21-8040-c22bac4fa4f1` |
| H202 | 精简 textDiff 更新区间分支 | 可以让textDiff中由update触发的准备区间变得更紧凑一些吗？可以让结果用最终由一两个return返回而不是好几个分支都用好几个return吗？更进一步，可以让目前的分支只分为加细、移动吗？monaco、本地的区分可以放在最开始选定吗？ <br>末轮　11行就11行吧~ | `01a199c3-4df6-79c0-8764-99914e6fb526` |
| H203 | 查找审阅键重 diff 触发逻辑 | 现在按一次“审阅”键就会触发一次重diff是吗？ <br>末轮　那可以通过把被修改内容的部分上下文加入进去提升对齐准确率吗？ | `01a199d7-0663-7f91-9e24-db0916d52bf2` |
| H204 | 统一局部与全文 diff 结果 | 再做几个小修改，保证目前的局部diff和全文diff等效、结果可以一致。 <br>末轮　检查一下目前代码在处理跨页组上和前一个commit有什么区别。我在读32卷525-526的时候遇到了这个误missing报告。 | `01a199df-f952-7f83-b7e4-d0c1a5bb08e7` |
| H205 | 加快弹窗下一处位置计算 (2) | 我又做了些修改，帮我测试一下，我现在这个版本的速度如何。 <br>末轮　再做一次测试，用mew_band32o.pdf也就是之前用的PDF测。 | `01a199ee-2b65-7741-8b2b-86dcb1b39807` |
| H206 | 排查 ME32-524 跨页对齐问题 | 参考ME32-524，其中有一个注释 S.G.报缺失，但事实上选取时照样能找到且未弹窗。因此到底是什么情况导致这种跨页对齐出了问题？ <br>末轮　算了不强求了。这个属于是OCR也有些问题了。没必要太纠结了。 | `01a199f9-5306-7992-8513-c8ca2e6d0f8e` |
| H207 | 修正插件弹窗关闭行为 | 为VS code插件做一个小修正：保证点击PDF/编辑器任意一侧的其他位置时，PDF侧弹窗可以立马关闭。不用沿用网页版的配置。 <br>末轮　那你测试一下然后修改吧。 | `01a19a0f-3fed-7951-9c18-782cb178627c` |
| H208 | 修复 VS Code 插件弹窗 | VS code插件里有时会弹这个东西，分析一下为什么，然后修复。不用测试。 | `01a19a18-ea08-7fd3-91a1-7c7863666441` |
| H209 | 查询 VS Code Hover 点击保持接口 | VS code里，可以让hover被点击的时候让它不断保持住吗？有专门的接口吗？ <br>末轮　现在点击编辑器一侧的他处是可以关上了，但PDF的照样不行。 | `01a19a1c-9545-7012-8b16-a0ef29721cbd` |
| H210 | 理顺插件 HTML 与 PDF 切换 | 请考虑把vs code插件中通过查看HTML按钮和浮窗中PDF:链接来回切换的链路捋顺。保证不会让双方打架：明明通过命令切过去了，结果又被强行切回来。 <br>末轮　等等，现在的分窗判断变废了吗？那还是修复好吧。照样在分窗的时候弹！ | `01a19a2a-c538-7080-a394-7edf2d554867` |
| H211 | 确保 PDF 侧点击必弹出 HTML hover | 请保证VS code插件中，在PDF侧点击查看HTML时必弹出对应hover, no tests | `01a19a83-46e4-7e50-9284-4ad44b0296c6` |
| H212 | 精简插件版 replacement-review.js | 对VS code插件版的replacement-review.js做精简，保持其行为不变。 <br>末轮　还有能精简的吗？ | `01a19a9e-43c0-7c80-8eb5-76ddd48df7f5` |
| H213 | 修复 diff 高亮附近文字无法拖拽 | 解决目前长按一段包含diff高亮/在diff高亮附近的文字无法拖拽的问题。 | `01a19b1c-e57a-7f71-8b22-1e6ba24f0ade` |
| H214 | 修复 ME32-323 高亮指示 | 就该高亮的错误啊！ | `01a19b20-9caf-72f2-81a6-204f0fcfff83` |
| H215 | 修复 ME32-323 高亮异常 | 检查ME32-323，看看高亮为什么无法正常标出并修复。 <br>末轮　语法对了就行，刚才我自己试了，可以显示出来。 | `01a19b23-d321-7e30-8383-351f68f12bfd` |
| H218 | 修正替换队列和 OCR missing 判断 | 做几个修改： 1.保证替换队列中同上下文的内容（不单是同pattern）可以通过弹窗按钮一键替换。 2.如果diff发现内容在最开头或者最末尾，而并无任何实际可对应的OCR词框，就归入missing。 请在现有逻辑上做调整，不要增加代码！ | `01a19c17-be6a-7a52-87b3-910843082973` |
| H220 | 修复 diff 边界内容的 missing 判定 | 修复diff发现内容在最开头或者最末尾，而并无任何实际可对应的OCR词框，就归入missing的情况，保证弹窗都会有anchor。 <br>末轮　都缺少文字了就不要再做fontdiff了！ | `01a19c29-3bcf-79d0-89fa-47a7db6b008d` |
| H221 | Fix PDF reminder for missing text | made HTML's text look bigger at least as large as editor? <br>末轮　No need to enlarge the font. But maybe bolden the texts? | `01a19c5a-bade-7e72-840c-26b181197225` |
| H222 | 修正批量替换匹配条件 | 关于同pattern同上下文批量替换，请注意是pattern要一致且上下文一致，才触发同时高亮、弹窗、替换等一系列行为！ | `01a19c6c-c2c2-7902-ba98-6f59b0ca3340` |
| H223 | 修正映射高亮与字体补字 | 做几个修正： 1.当首尾词框与HTML有明确mapping时，就不要把整个有明确mapping的部分高亮了！只需要在词框最末尾或者最开始的位置做一个光标式的高亮。（Anchor也可以考虑同步。如果anchor加起来很麻烦就算了。） 2.保证在带斜体、… <br>末轮　这里顺带，文本差异目前可以做到增量更新了，那字体差异可不可以做到呢？ | `01a19c82-5ba1-7011-bc59-5d6f023220ed` |

### 11 月 03 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H224 | 为字体差异实现增量更新 | 文本差异目前可以做到增量更新了，那字体差异可不可以做到呢？请修改，先不做测试。尽可能在当前基础上小改。 | `01a19e4d-be2d-7662-9700-188ac576e53b` |
| H225 | 比较增量更新与 Monaco 全量重算 | 目前字体可以按照被更改区间重算的情况下，文字的增量更新是否还有必要保留，如果删去会不会提升速度？是否可以完全交给monaco的diff引擎做整体重算？那种方式更节省时间？可以做下测试然后做调整吗？ | `01a19e60-abbf-7573-a9d0-f9667e8d900c` |
| H226 | 修复 ME32-692 脚注高亮阻塞 | 观察ME32-692，为何下方脚注区有些missing高亮得要点击好几遍才能在PDF有对应高亮？是什么阻塞了？请做修改。修改后不必测试。 | `01a19e6e-921d-76b0-8f3c-3ef2191c926a` |
| H227 | 恢复大于 pattern 的同上下文批量替换 | 现在同（大于被替换pattern的）选区同上下文的批量替换怎么被废了？请恢复回来。不用测试。 <br>末轮　既然之前是收紧，那为什么不在之前基础上做简单修改呢？ | `01a19e9b-5a3b-7d32-87d4-70ef15cf4edb` |
| H228 | 精简 provider 和 diff 脚本 | 对provider和diff脚本中的判断、循环、缓存等等做一下系统性的精简、整合，以提高运行效率。 | `01a19ede-a345-72b0-af98-8d38a6c8b9a1` |
| H229 | 统一 missing 高亮与弹窗定位 | 以ME06-291为例，调整、精简missing高亮、弹窗的边界与位置的控制逻辑：默认在高亮无法匹配的词框或在最后可匹配的词框后（如果是文本最开头处则在词框前）做光标式高亮。保证不会再出现selection前后missing高亮位置不一致的情况。先不… <br>末轮　还包括高亮时的位置指示。 | `01a19f60-8b4a-76b3-90a0-236058aba809` |
| H230 | 评估 diff 与连接职责合并 | 考虑一下：把diff和selection的连接复用、连接管理的职责合并成一块难度大不大？边界变成：diff完成diff/增量diff计算过程,provider专管连接管理/缓存，diff的缓存归diff的缓存（localdiff/fontdiff），… | `01a19f9f-ed1b-79b2-967f-44e80f3934d4` |
| H231 | 优化 PdfConnections 增量连接 | 可以让目前的PdfConnections变成：初始形成类时搞一次大diff确定连接，后续各种修改时再局部调整那个大diff形成的连接吗？ <br>末轮　不用测试，只需分析并修改可否通过这种方式精简、让流程可读性提高。 | `01a19fd5-c2c8-76a1-93d3-2438dca7adc2` |
| H232 | 精简 diff 脚本与 PdfConnections | 目前的diff脚本有没有进一步精简的空间？PdfConnections是否有更多变量、函数可以共用、复用？请分析后做精简，不测试。 <br>末轮　比如像scope里存了一批connection、remember又存一个connection，range还有一个connection、candidates又来一个conn… | `01a19fde-842f-7ca2-bc8f-81742127e98f` |
| H233 | 检查网页版脚本的数据复用 | 检查一下网页版的provider、selection、review脚本目前是否有正确且充分复用diff脚本的数据、结构。selection、review又是否有复用provider的数据、结构。 | `01a19fe7-7b26-7ee3-94ee-65a277392f82` |
| H234 | 查明选区高亮独立计算原因 | 选区目前为什么要安排高亮区域独立计算？主要是针对什么？ <br>末轮　继续，注意精简。 | `01a1a003-18a0-7352-82a5-e5c284e8b19f` |
| H235 | 修复普通内容追加时的锚点位置 | 检查一下现在出现普通内容多加时，高亮、弹窗的锚点为何会强制出现在行末。请修改回来。 <br>末轮　我错了，其实也不需要。需要的是点击高亮后对跨页的内容实现立马跳转，而不是当做在本页没锚点。 | `01a1a079-d2d7-7873-9963-78720e0bfcb0` |
| H236 | 梳理 diff 和 provider 脚本封装 | 梳理一下diff和provider的脚本，分析一下是不是有的地方拿掉类封装、去掉类函数以后，代码、流程会更精简？有些地方是不是过分的为类而类了？ | `01a1a089-9dee-7750-a20b-1522d5ed1628` |
| H237 | 评估 diff 与 provider 分层 | 参考一下一般的diff脚本，整合、精简diff和provider的代码、数据流，让两个脚本都精简下来、运行速度也大大提升： 1.提高他们的可读性； 2.同时让他们更简洁； 3.减少来回引用、交叉引用，最好保证单向引用。是不是考虑：让diff脚本里的P… <br>末轮　其他的脚本也参考VS code去调整、精简！ | `01a1a0a7-4430-7602-9441-0047516e712d` |
| H238 | 修复 connection 缺失项锚点定位 | 修复下connection脚本，保证missing部分跳转、弹窗的锚点和高亮的位置可以精准指向最后一个有对应的/文档最前的词框。杜绝ME06-397和ME06-400目前弹窗、高亮的错误位置再次出现！ <br>末轮　这次恢复以后顺带也把高亮和弹窗坐标缓存弄得精简一些，甚至考虑合二为一。 | `01a1a194-7d18-7c12-ae99-056e452a7817` |

### 11 月 04 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H243 | 精简 PDF review provider | 清理一下pdf-review-provider.js，看看有那些类函数或函数中的内部变量是可以共享、直接在类函数上刷新的，然后集中用类函数或全局变量统一管理！同时一些中间变量、过度封装也做下清理，先不测试。 | `01a1a3cc-9c35-7570-b49b-e1fad966676f` |
| H245 | 修复PDF高亮点击不弹窗 | 修复PDF侧高亮点击后无法弹窗的问题。 <br>末轮　可以像HTML那样扩大PDF侧光标式高亮的可点击范围吗？ | `01a1a40d-95f5-7f52-a514-87cc51d9ba2c` |
| H247 | 修复 ME06-452 分离高亮问题 | 检查ME06-452的这种分离高亮是怎么形成的。为什么前面一个z没法点击？为什么明明能map到结果还是被高亮了？修复后不用测试。 | `01a1a44e-9dad-7ca3-9e3c-af36ecf83159` |
| H248 | 修复 ME06-463 missing 高亮缺失 | 分析并修复像ME06-463中missing文本弹窗、高亮位置缺失的问题。不用测试， <br>末轮　打住！问题不就在于渲染文字层和实际diff文本的索引需要有无谓的转换么？为什么不解决精简这种转换的问题，反而还让脚本变更复杂了？ | `01a1a458-920c-7f41-a41e-67cc25ce188b` |
| H249 | 修复 ME06-570 missing 弹窗定位 | 分析并修复像ME06-570中missing文本弹窗、高亮位置在上文有替换后缺失、导致无法弹窗的问题。保证这种文档索引变动会引发的问题不再重复！不用测试。 | `01a1a4a5-ba70-7fb1-b708-74289fd5532c` |
| H250 | 修复 diff 索引与缓存错配 | 修复各diff脚本中locator、缓存可能错配的问题，保证分合窗模式下都可以正常运行、正常读取内容。不用测试。 先参考这几个： 是，准确说是&#42;&#42;索引及其缓存的归属错配&#42;&#42;。 ME06-579 已复现的是：HTML 窗口生成的索引被 PDF 窗口采用… <br>末轮　总归不要让代码之间互相打架、错误流程弄出来以后又靠一遍判断来修正！ | `01a1a4c3-fe5c-7870-a7a2-95e9da00036a` |
| H251 | 修复行末 diff 弹窗锚点 | 以ME08-126为例，观察并修组造成刚好出现在行末的diff导致弹窗失去锚点（无法让弹窗在高亮位置上下锚定、不遮挡高亮）的问题。分合窗都是。请不要通过增加代码的方式修复，先不用测试。 | `01a1a53d-6316-7c00-8b18-565be0477043` |
| H252 | 精简 replacement-review.js | 可以对public\pdfdiff\replacement-review.js来一个系统性精简，让它来到800行上下吗？不用测试。 <br>末轮　测试吧。简单些。 | `01a1a540-22e6-70d1-8ac9-aef6c3e5d6ff` |
| H255 | 恢复 VS Code diff 浮窗行为 | 小修一下VS code插件的浮窗显示：恢复之前的点击diff高亮/选择包含diff的内容时弹出浮窗的行为。不用测试。 <br>末轮　还是没显示出选区！可以做实际测试找问题，以ME16-098为例，修改后就不用了。 | `01a1a5b6-480e-7bd3-a882-cab3c3f89cc8` |

### 11 月 05 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H256 | 修复 ME07-281 高亮与弹窗 | 1.分析并修复ME07-281中高亮、弹窗问题的成因。点击C之后触发整段高亮，而非单字高亮。 2.另外像有些页面，PDF中在正文前或后有文字而对应HTML没有的时候，考虑这种时候HTML侧的高亮应该怎么设置、放在什么位置。 <br>末轮　把目前的代码回退到你刚刚修改的状态。 | `01a1a8f8-9c80-7190-8f59-af868f827b2e` |
| H258 | 简化 provider diff 选区逻辑 | 对provider/diff/selection做一个系统性的简化：当选区跨多个diff时，不必重排diff队列。上方序数处请考虑做合适的处理。同时切换上下diff时，让上一个以选区第一个diff为准，下一个以选区最末diff为准。先不测试。 <br>末轮　测试吧。我照样要做到：词尾/词首的同选区同pattern可以批量高亮、替换。 另外顺便把matchingItems这种薄包装拿掉。 | `01a1a929-e726-7e40-8cb6-b351e9824d80` |
| H259 | 精简选区替换逻辑 | 请对目前新加进的选区替换逻辑进行精简，考虑更简单的写法 <br>末轮　我刚才一直说的是编辑器侧的选区！不知道为什么动不动一跳一跳的，不像VS code里一选就立马选过去了！ | `01a1a959-2acf-7db3-b4c2-3c3616dd8d00` |
| H260 | 评估 diff 映射表 | 目前的diff不能简单输出一个可供任意选区用简单查表即可查到的文本对应-差异diff的映射表吗？一定要让每个选区再做一次遍历吗？替换内容的表难道也一样要再一次遍历吗？ <br>末轮　这样相比于上个commit是更精简还是更复杂了？ | `01a1aa23-f165-7663-9788-ff9e689b08aa` |
| H261 | 修复 Monaco 选区跟随光标 | 保证现有代码的monaco编辑器一侧的选区操作可以顺畅，光标滑到哪选区就取到哪，不要出现选区追在光标后跑的情况。 <br>末轮　VS code一般有开吗？ | `01a1aa42-6fbb-7480-a16b-786eef507a93` |
| H262 | 评估 provider 和 selection 的简化空间 | 目前的provider和selection两个脚本有简化的空间吗？ <br>末轮　既然现在队列形成也简化了，可以给网页版的pdf-selection.js关于队列生成、读取的部分还有replacement-review.js的有关部分再做简化吗？同时p… | `01a1aa46-461c-7983-891f-10a21af743e7` |
| H263 | 评估共享状态与缓存机制 | 有些多处共享的变量、缓存，可否在editor-core或者provider形成某个listener存储，然后让其他各处接受、刷新这个listener？例如选区的index，connection的index,候选的列表、缓存等等。这样可以优化代码吗？或… <br>末轮　由审阅这边确定候选的话，那provider还叫provider吗？还是你的意思是选区的候选？如果是选区的话那确实应该由外面给定，可以考虑挂在PdfLocator整个类变量… | `01a1aa67-7402-7113-9965-eb0989c76dcc` |
| H264 | 理清候选来源与 PdfLocator 归属 | 由审阅这边确定候选的话，那provider还叫provider吗？还是你的意思是选区的候选？如果是选区的话那确实应该由外面给定，可以考虑挂在PdfLocator整个类变量上，这样后面也不需要再传变量进函数给函数加负担、函数内部的中间变量也可以省下来吧… | `01a1aa75-4bd5-7461-8db5-7dcc1b56c405` |
| H265 | 修复分窗替换后PDF高亮消失 | 做个静态分析并修复：为什么现在分窗模式下，点击HTML弹窗替换后，PDF侧的文字高亮先加载后又立马消失了？不要测试！ <br>末轮　它就不能直接调用和一般切下一条时弹窗+高亮同样的事件吗！非得这么绕！ | `01a1aaf2-ba37-74d1-94ad-069484650535` |

### 11 月 06 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H266 | 修复PDF文本探测与diff锚点 | 检查ME05-328，ME07-557实际运行中文本缺失的报告，修复一下对应的文本探测逻辑：明明有对应文本，甚至可以通过选区联动，结果却还报缺失，或者把diff标记到上行行末。ME05-328同样是在冷启动后从别页翻到时才报错，因此可参考ME06-3… | `01a1b0e7-a2de-7f53-bc3a-1f99ae2295ed` |
| H267 | 精简 pdf-connection.js 逻辑 | 请考虑对pdf-connection.js做几个精简、简化： 1.把文本缺失的整理给汇总到一个函数里，不要让scope/candidate也整理一次，missing又整理一次，看看可以不可以都收在missingrange里管理。 2.让fontEdi… <br>末轮　locateSource呢？ | `01a1b0f5-f5e3-79c2-8521-e5691f12cf03` |
| H268 | 将 fontTags 收进 fontEdits | 把fontTags收进fontEdits | `01a1b10a-10b0-7d50-b3ec-26e6192822a7` |
| H269 | 精简 missingRange 的候选遍历 | 考虑精简missingRange，让他减少遍历、复用addCandidate的遍历逻辑。 <br>末轮　那么整个脚本有精简吗？ | `01a1b10d-4027-73a2-82b9-f0c469aeae73` |
| H270 | 精简 PdfConnections 状态复用 | 考虑减少pdf-connection中一些函数的中间变量、传入变量，该直接调用的直接调用，该统一放在类变量中复用、刷新的就放类变量、该利用现有类变量的就做好利用！例如diff、connection、pages、index之类，不要好几个平行的函数都自… <br>末轮　再考虑能不能往下精简。消除更多无谓的中间变量。 | `01a1b110-782b-7dc3-9250-e7c5fe4043ab` |
| H271 | 精简 missingScan 与 missing 调用 | 可以不让missingScan和missing加在一块反复调用addCandidate吗？直接让const missing也走addCandidate可以吧？或者missingScan只找范围？ <br>末轮　把这个修改再精简一下吧。 | `01a1b11d-5f03-7561-964c-5add457e4c85` |

### 11 月 07 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H272 | 修复 PDF diff 映射与弹窗定位 | 请考虑对几个情况的diff做专门修复，让他们可以正常弹窗或者不被归入缺失文本： 1.PDF文本层的单词内部字母用空格间隔时，HTML对应无空格间隔单词也可以正常被map，而不是被归入missing，如ME04-187， 2.diff项开头为空白/回车… | `01a1b4bf-196f-7be3-a4c0-eb6640435c5a` |
| H273 | 请考虑对几个情况的diff做专门修复，让他们 | 请考虑对几个情况的diff做专门修复，让他们可以正常弹窗或者不被归入缺失文本： 1.PDF文本层的单词内部字母用空格间隔时，也可以正常被map到HTML对应无空格间隔单词，而不是被归入missing或者对应不上，如ME04-099，ME04-187等… <br>末轮　顺带，那一部分为何没有实现准确对齐？为什么还是因为字符间有空格而把diff割裂? | `01a1b4d2-b79d-7113-90c7-d01940a74357` |
| H274 | 评估有效字符与完整空白diff机制复杂度 | 评估一下：如果把目前主要的diff高亮、diff候选继续聚焦在有效字符上，而恢复之前仍然包括空格、换行等字符的diff的机制，在选区时照样可以显示，可以减少代码复杂度吗？ <br>末轮　它不会进到默认队列占默认队列编号、扩默认队列长度吧？ | `01a1b50f-a67e-76e1-8150-332de5f1e6c8` |
| H275 | 排查ME04-233脚注区对齐失败 | 检查ME04-233，为何233页跨页内容的脚注区对齐还是失败了？ <br>末轮　全部回退吧！都没用！还是老样子！脚注内容（不只是编号）还是映错了！ | `01a1b51b-5675-7ac3-b353-8b9e5f1b6e86` |

### 11 月 08 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H276 | 修复ME04-426的e替换误伤 | 检查ME04-426，请保证它在替换verschiedenen的e时，不会把别的e也给换掉！考虑是否增加HTML侧与PDF侧的同上下文校验，而不单单是以PDF侧；或者仅针对这种空格匹配增加校验。看看哪种方式更简单，就以哪种方式对现有同上下文逻辑做修改… <br>末轮　我现在这么选HTML侧他就没弹窗了！看看是哪里把条件弄复杂了！ | `01a1b861-f38f-7811-95f7-da493dc1f8c9` |
| H277 | 精简 scanCandidates 并保持输出 | 请对scanCandidates做系统性简化，让它保持输出不变。它内部的ranges看看可以不可以融到别的类似函数里去。 <br>末轮　可以改写一下 connections = targets === this.prepared?.pages ? this.pairs : targets.filter(B… | `01a1b897-1fd7-7a33-a03c-8e56ea9bf75a` |
| H278 | 移除 candidateEntry 薄封装 | 把candidateEntry这个薄封装取消了，改在provider里直接写明！ <br>末轮　刚才的&#96;candidateEntry&#96; 是selection也会用到吗？如果是的话还是恢复回来吧。 | `01a1b8a4-99bc-7ad1-a594-04b6569d57e7` |
| H279 | 评估 pdf-connection.js 可简化逻辑 | 观察一下public\pdfdiff\pdf-connection.js，在保证输出不变的情况下，有哪些重复流程、重复判断是可以取消的？有哪些逻辑是可以简化的？有哪些函数是可以整合的？ <br>末轮　它不能在for (const query of queries) 这个主循环里直接加吗？ | `01a1b8ae-b4ad-7993-b5f8-a4777d2f215f` |
| H280 | 评估字符对齐与筛选条件整合 | 评估一下一些字符对齐、字符判断、字符筛选的条件是否可以考虑等价整合？ | `01a1b8c1-5fd3-7ea1-bd8e-81eac682cf0b` |
| H281 | 修复 ME04-437 高亮弹窗锚点 | 检查一下ME04-437这里的高亮为什么失去弹窗锚点了。为什么点击PDF侧的可以正常弹出窗，而点击HTML侧的弹窗却变到默认位置去了。 <br>末轮　我照样要做到：先字符后字体！ | `01a1b8c9-2633-75d3-b559-80faf36c5073` |
| H282 | 修复选区字符差异覆盖字体队列 | 请保证：选区有normalized前的字符差异（空格、全角半角、连字符等）时，不会覆盖默认队列的字体差异，让点击前后条时无法看到默认队列。请做最简修改、对现有代码做调整，不要加更多条件纠偏。 | `01a1b96a-1dac-7712-b2f9-e00b8318c90d` |
| H283 | 修复ME04-472 ME04-474 ME04-475脚注对齐 | 沿ME04-472，ME04-474，ME04-475检查一下，看看是什么妨碍了脚注区数字的对齐，让PDF层的脚注数字被对齐到下一条前、让横线和HTML的脚注数字对应上了 <br>末轮　把刚才针对ME04-233这种跨页内容所做的修改做个回退吧。效果反正也不大。 | `01a1b970-dd6c-7ca1-869f-6adcfad69736` |
| H284 | 修复 ME04-233 高亮与 connection 路径 | 检查ME04-233，看看怎么让高亮和connection走一个路径，不至于在内容已经匹配上、选区也可以正常联动情况下，还是给PDF侧的对应文本加了高亮、把233页页脚的文本归入“文字有差异”。 <br>末轮　要不然都回退吧。 | `01a1b9a5-b2c4-70d2-918d-53cbe0138036` |
| H285 | 评估多页PDF逐页映射方案 | 考虑一个问题：在public\pdfdiff\pdf-connection.js和public\pdfdiff\pdf-selection-diff.js中，对于实际对应多个PDF页的HTML来说，如果改成让每个PDF页都同这个HTML来diff去建… <br>末轮　你试试ME23-380以后的几个， | `01a1b9f4-2082-7373-8487-c976a2665a54` |

### 11 月 18 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H286 | 评估跨页 PDF 文本对齐 | 针对HTML内容跨多个PDF页的处理，评估一下改成这种设计：\ 1.让对应页面的PDF文本层先按序机械拼接起来，与HTML直接diff找到两侧文本索引对齐；\ 2.检测到全HTML末尾有未匹配上的内容后，再把检测到的PDF各页页末未匹配的文本同HTM… <br>末轮　ME04-233这种情况可以考虑提高它对齐的准确度吗？让后续脚注不至于被一个连字符给吃掉？ | `01a1ec17-95ff-7df1-834f-d7b3398413d0` |
| H287 | 提高 ME04-233 脚注对齐准确度 | ME04-233这种情况可以考虑提高它对齐的准确度吗？让后续脚注不至于被一个连字符给吃掉？ <br>末轮　尝试更精简的修改，尽量利用现有函数现有判断现有流程。不要加太多重复判断。 | `01a1ec38-87f0-7493-92d7-4bddd29e42ef` |
| H288 | 排查 ME23-694 连字符对齐混乱 | 观察ME23-694，看看什么导致对齐发生和ME04-233同类的因连字符/dash产生的混乱 <br>末轮　可以用更精简一些的写法来修改吗？可以考虑下现有流程中有哪些是可以利用的吗？ | `01a1ec53-003d-77e3-ae41-32544f3c26d5` |
| H289 | 排查ME23-011脚注匹配异常 | 观察ME23-011，16页末尾的脚注为何无法按照脚注内容匹配，反而被脚注编号字符不对应干扰导致进入missing？ <br>末轮　为什么要第二轮？难道不是一次性的吗？匹配上的内容不就不用管了？ | `01a1ec7a-5839-74e2-81a9-4a40b98cb844` |
| H290 | 评估 connection 对齐逻辑 | connnection的一些对齐逻辑是不是应该搬到diff里在textDiff等函数里专门处理？例如跨页、字符处理等。这样会不会更精简、效率更高一些？同时现有的跨页匹配、fallback逻辑还能更精简吗？\ <br>末轮　拆分的目的是精简同时提高可读性！不是让代码变复杂！另外既然可以拆分成这么细，那么也请直接修改、使用其他已有的函数来完成同样的任务。 | `01a1eca2-8db7-7f90-886b-4dcdf9ba5be5` |
| H291 | 精简 PDF 匹配与 scope 逻辑 | 做一下优化： 1.layoutMatches和matches，connectAnchors和remember如果整合起来效率更高那就整合。 2.scopeFromAnchors合并回scope吧。 3.anchorBounds考虑是不是和extend… <br>末轮　我不是让你给extendPageRange做简单改名！而是在流程上真正让两个函数整合！如果整合不了就照样叫原名！ | `01a1ecec-c848-7551-9a6a-12c486fc192b` |
| H292 | 调查 ME23-109 后续内容变 missing | 评估ME23-109中为何因为verschiedene Preisausdrücke oder 多了一个e而导致后面内容全部变missing？ | `01a1ed04-28a1-71a1-b8c6-a9a85caec38d` |
| H293 | 排查 ME04-233 PDF 弹窗定位 | 查看ME04-233，为何在PDF滚动到234页时，ganz einfach仍会被弹窗而不是弹到对应的位置？ | `01a1ed33-0f60-78e1-a357-70898a17c35a` |
| H294 | 精简 pdfdiff 连接与 diff | 对pdfdiff里的connnection以及diff，考虑用以下方式精简现有代码：\ 1.基于目前的diff/compare，让函数、类在做遍历时同时给出两侧的索引、位置，供高亮、弹窗等直接使用，做到一次或尽量少的遍历，而非像现在这样分散到各个地方… <br>末轮　继续，抓紧收尾，如果实在做不到精简就算了。 | `01a1ed41-75b6-7592-9b2d-75839814f0bb` |
| H295 | 扩展正文匹配 fallback 的栏对齐支持 | 以ME22-164、ME22-181、ME04-144、ME04-158等为例，修改目前的正文fallback机制，利用现有的正文匹配fallback函数，增加它们对这种左右栏布局alignment的支持。不要搞得太复杂，尝试仅做简单修改。 <br>末轮　不只是两栏或三栏，更该支持所有可能的PDF左右布局与HTML前后文对应的fallback。 | `01a1ee48-a2c6-7562-9652-d201c0fddb36` |
| H296 | 检查 ME04-158 missing 区间错位 | 检查ME04-158因为上方某个空白把下方文字给align导致进入missing区间的问题。 <br>末轮　尝试做简单些的修改：考虑修改现有逻辑。 | `01a1ee5b-6279-7ef2-a3fc-fdb0fe8ee0fc` |
| H297 | 简化 findMatches 循环 | 把findMatches里的if (sample) 判断移回matches，或者修改page.matches以减少这种非常奇怪的循环调用。总归如果这么机械拼接是findMatches的最简写法，那么就把它移回connection的matches吧。不… <br>末轮　目前matches的for (const &#91;block, query] of (blocks ? blocks.slice(0, -1) : queries).entri… | `01a1ee66-6beb-72a0-8f5a-fba358b3c624` |
| H298 | 修复 ME23-697 注释误判 | 检查ME23-697，修复导致\&lt;sup&gt;\&lt;a id="ZM136" href="#M136"&gt;(136)\&lt;/a&gt;\&lt;/sup&gt; bis zur和以及最末尾的注135都被归入缺失的现有逻辑。 <br>末轮　现在我把注135改对了，结果因为和文本层差太多又匹配不上了。请考虑让这种字符有差异但可以align到的内容可以不被报missing。 | `01a1ee70-68b5-72d2-bdd8-85d8fa2cdc48` |
| H299 | 合并单页与跨页处理逻辑 | 处理单页/跨页内容的逻辑可以合并到一个函数、一个或其他现有的遍历里完成吗？例如都交给completePage来完成？同时如果让部分跨页内容处理适当交给update，是不是也可以减少你那里？ <br>末轮　这是精简？怎么还变复杂了？ | `01a1ee89-5ffd-70e0-9820-13a5dd487fca` |
| H300 | 评估并精简 PDF 连接结构 | 读一下draft.txt，看看可不可以用类似的结构，改造、精简当前public\pdfdiff\pdf-connection.js的现有类、函数，让更新的内容可以收口到这么一两个函数里，并且较现在东一个函数西一个函数这么复杂的结构有极大的优化。 <br>末轮　1.为什么update还得作为一个独立函数存在？ 2.我要你建立一个数据类就是为了：让遍历过程中的数据读写可以更简洁、清晰，而不是每次、每个函数都得要来一遍花括号、组一个… | `01a1eea8-a0bf-70d1-a2e3-b3bcbe90011b` |
| H301 | 改为遍历时直接改写 connection | 让脚本利用好ConnectionIndex，不要再对单个connection里的元素做重新组装，而应该是在遍历过程中根据条件直接改写单个connection对应属性值。 <br>末轮　那怎么没精简下来？ | `01a1eed5-3cfb-7ce2-82ee-18d23520df81` |

### 11 月 19 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H302 | 精简 ConnectionIndex 值包装 | 确认一下还有没有函数的值读写可以挪到ConnectionIndex里，以免函数重新包装。或者ConnectionIndex应该做怎么样的改造以减少各个函数不统一、重复的值包装。如果确认了就修改。注意修改的目的是精简代码、简化逻辑、提高可读性。 <br>末轮　还有没有{}这种临时对象、return的最终值可以删去、简化的？ | `01a1f0d9-9aa6-7a83-bba5-3e5c316132eb` |
| H303 | 精简 ConnectionIndex 方法 | 可以把ConnectionIndex内置的rangeKeys、between等等函数用目前现有的其他函数代替吗？可以让它直接作为类数据的方法而不需要再次从外界读入吗？ | `01a1f0f1-4210-7d71-9b06-3ab521e7e646` |
| H304 | 精简 pdf-connection.js 中间变量 | 清理pdf-connection.js中不必要的、可以直接在类变量上操作的中间变量。 | `01a1f0f6-7f5d-7cd0-8cf5-c72482bac793` |
| H305 | 简化 previous 处理循环 | if (previous &amp;&amp; !this.change)这个不可以融到下面的循环里吗？为什么需要单独写一个分支+循环？ <br>末轮　还有没有类似的循环是可以合并的？ | `01a1f0fd-0f3a-76e3-9cba-872eb4f74bef` |
| H306 | 合并 previous 分支逻辑 | 为了精简代码，if (previous)整个分支可以和别的函数合并吗？ | `01a1f104-3e77-7680-a0ab-0c25f5b7cf8f` |
| H307 | 精简 pdf-connection.js 的 connect | 考虑精简pdf-connection.js里的connect，把重复分支去除、把completion、notes这种抽象写法摘除、考虑在某几个循环内做到对各分支条件的统一处理、对各分支数据的统一记录，而非每个分支都来一次循环。 | `01a1f108-3a9b-7f92-8a35-9dd488adf8fb` |
| H308 | 重构 candidates 中的 add | candidates里的const add要么删了，把内部的循环变成主循环，要么就照样把它作为一个独立函数！这种内嵌闭包本就不该反复传数据！ | `01a1f112-2c89-7a43-93fd-27da03434ca4` |
| H309 | 精简 PdfConnections.connect | 与上个commit做比较，PdfConnections.connect是否有把散落在各个函数的循环、遍历精简、集中到一个或几个循环内？同时connect本身是否有精简的空间？如果有，那就做精简！先不测试。 | `01a1f11d-0122-7ad2-966a-2df45e2800e4` |
| H310 | 精简复杂判断条件 | 把一些需要写的很长的判断条件、函数变量传入给精简下来。例如 const merged = previous &amp;&amp; (blocks\ ? previous.targetStart &gt;= blocks&#91;block] &amp;&amp; previous.start &lt;… <br>末轮　不是要你收回，是要你搞清楚这些表达式是否有等效的更简单的写法！同时之前那些长表达式看看是否可以合并成几个分支 | `01a1f126-b934-7700-a140-919daacded97` |
| H311 | 精简 candidate 和 connect | 可以把candidate和connect的一部分反复的根据索引大小判断位置的逻辑移给别的函数去处理吗？例如remember、compare、range等。这样能不能让candidate和connect精简下来？ | `01a1f131-c43a-7690-a5ad-7d0fb8d010eb` |
| H312 | 精简条件与合并逻辑 | if (scope &amp;&amp; (delta !== null &#124;&#124; retained.length &amp;&amp; retained.length === original.length\ &amp;&amp; covers(scope, start, oldEnd) &amp;&amp; (p… <br>末轮　用不着提&#96;sameRanges&#96; ，其余就按你说的改 | `01a1f13a-59ab-7c73-892c-33f0d2e2b70d` |
| H313 | 精简 PDF review provider | 精简pdf-review-provider.js，把一些重复遍历、不必要的中间变量、重复判断都整合、合并，把整份文件精简回710行上下。 <br>末轮　我是说直接改public\pdfdiff\pdf-review-provider.js啊！让它像diff、conneciton一样两边都直接支持啊！ | `01a1f13f-f219-7632-aa45-6e69b93da17d` |
| H314 | 让 ConnectionIndex 存储字体差异和替换方案 | 可以让ConnectionIndex也存储字体差异、替换方案以减少重复封装吗？也就是让函数直接读写ConnectionIndex的对象。 <br>末轮　没法再压了吗？ | `01a1f15d-9e6c-7af3-a13a-b768700e0032` |
| H315 | 重命名 ConnectionIndex 为 diffIndex | 把ConnectionIndex更名为diffIndex，并检查其他各脚本函数是否可以直接读写diffIndex、把数据存在diffIndex里以减少重复解包、封装 <br>末轮　不要让connection里的代码不降反增！再考虑connection里是否还有可以利用类属性存取数据进行精简的。 | `01a1f16d-0fde-7812-a883-929fb7e8bce9` |
| H316 | 评估脚本归并与精简空间 | 按照diff脚本管字符串级别的mapping，connection管页级的mapping，provider管函数控制和UI通信的切分，目前各个脚本是否还有归并、精简的空间？ <br>末轮　1.class HtmlIndex这个有必要放在core里吗？ 2.作为类封装时，应该让各个函数直接读写类的属性，而不是再调用一遍类函数来获得中间变量。否则大可以把类拆掉… | `01a1f213-0720-7491-8014-edafbbcde5a9` |
| H317 | 精简 diff、connection 和 provider | 继续对diff、connection、provider做精简。保证各个函数可以利用类属性、类值读写，而不必再次封装、再次用const存储中间变量！ | `01a1f236-a3e1-7d21-902b-e82fdb76496a` |
| H318 | 重构 static locations 到 locator | static locations为什么只作为静态方法使用？是不是更该移到locator里？或者和其他函数合并起来、利用现有函数的现有逻辑在locator里组一个findLocations？否则别说把它放在conneciton这个类里了，就是放在任何类… <br>末轮　继续优化、精简： 1.它本身以及其他函数中，有没有什么字段是值得统一到类函数统一管理统一读写的？比如const { index: source, start: from,… | `01a1f23f-3c05-7492-bd43-e67fa5fc57df` |
| H319 | 整理 PdfConnections.addCandidate | 把PdfConnections.candidates的const addCandidate去掉，要么融合进循环里，要么干脆提为类方法！ | `01a1f258-1972-7430-b2ec-bf55dcdc5524` |
| H320 | 清理单次调用的过渡封装 | 系统清理一些仅被调用一次的过渡封装函数。 | `01a1f25a-c023-7053-b287-57fdbcce5815` |
| H321 | 清理 PDF diff 过渡封装 | 系统清理pdfdiff里connection/provider/diff中一些仅被调用一次的过渡封装函数。 <br>末轮　整个extendAnchorRange不能合并进&#96;connect&#96; 吗？ | `01a1f25d-a72a-7883-a4a4-8944389cb749` |
| H322 | 精简 connection 和 provider | 检查connection、provider里有多少{ start: 0, end: pageEnd }、{ sample: size, step: 8, anchors: !this.options.wholeWords, page, blocks,… | `01a1f26f-7a8f-7aa3-8e88-3e49b9942291` |
| H323 | 排查 MECW22-016 和 MECW20-009 缺失标记 | 检查MECW22-016和MECW20-009，为什么有些文字明明是可以对应的（”almost incredible”、”be ready and“）结果却被报了missing？难道是因为词框相互遮挡？还是因为别的什么原因？ <br>末轮　分栏应该是在正常匹配没法匹配上才fallback的！ | `01a1f280-f886-7160-971f-b1224466747b` |
| H324 | 确定PDF版面处理归属 | 如果要精简代码逻辑，PDF页版面文本处理（跨页、分栏等）是应该放在provider里处理还是该放在connection里处理？ <br>末轮　这是简化吗？请再尝试做精简！ | `01a1f28c-527d-72e3-ade1-406af91ab1a2` |
| H325 | 精简 PdfConnections.connect | 参考VS code管理diff项mapping的脚本，考虑对PdfConnections.connect拆分到现有的工具函数，让它直接调用现有工具函数完成跨页/版面对齐、字符fallback处理、根据字符index判断归属等功能。该交给diff函数的… | `01a1f359-8335-7f02-b50b-dc98179f0ba1` |
| H326 | 移除 alignFootnotes 的链接特判 | 把#alignFootnotes中专门针对链接进行处理的内容删掉！它应该是一个通用的处理页脚内容的函数！而不该单为了aside、a等等内容做任何例外处理！ | `01a1f363-8d3b-7ed0-bdf8-4a04a580d5e2` |
| H327 | 评估 textDiff 对齐职责 | 目前的diff是不是应该做到一次性由textDiff根据条件完成所有判断，消除diff后再做封装的繁复逻辑？例如让anchorRanges、expand、inherit、alignPage、alignFootnotes、&#42;&#42;choosePageTex… <br>末轮　不要做这种无意义的搬家！应该把对应的复杂判断、遍历逻辑彻底从任何脚本里删除，同时保持输出不变！不然太复杂了！ | `01a1f36b-12e6-70d3-9002-69f361229811` |
| H328 | 默认使用按块对齐 | connection脚本里，如果按块对齐是最优的话，就干脆把按块对齐作为默认吧。找不到任何块时再fallback到普通文本diff，反正也简单。 <br>末轮　那算了，还是按原来的办法来吧。 | `01a1f391-a003-7552-8567-5356dd56d0ba` |
| H329 | 重构 connectPage 多页模型 | 把connectPage单独拆出去新立一个脚本吧，让它转变成继承diffIndex的一个页面组模型类和它们配套的函数，或者让diffIndex也支持多页的数据输入！ <br>末轮　先都恢复回去吧。 | `01a1f397-4edb-76b0-8dc7-e14d470f7f43` |
| H330 | 精简 #connectPage | 请考虑#connectPage如何精简。 <br>末轮　为了可读性，一些该换行的还是照样换行吧。 | `01a1f3a2-966b-7683-a414-002738048a28` |
| H331 | 评估 PDF diff 脚本迁移收益 | 如果用typescript改写public\pdfdiff\中diff、provider、connection三个脚本，收益大吗？ | `01a1f3c0-f581-71e2-8b83-c24599659b73` |
| H332 | 精简 remember 至约 60 行 | 压缩remember，把它压到60行上下。 <br>末轮　移过去的这部分，也就是const retain这个闭包，可以直接解除吗？后续的migrated可以再少一遍map吗？ | `01a1f3c2-a8ff-7e31-9992-c3dc9c867e75` |
| H333 | 精简 PdfConnections.connect 分支 | 调整PdfConnections.connect，让它的if (previous)分支不要这么长，尝试让后面的代码也可以复用这个循环，也就是看看能不能把if (previous) 这个大包裹变成循环中的某个附加条件。 <br>末轮　我是说connections、snapshots这些。他们可以写的更简单一些吗？为什么还要用一个闭包、一个filter再过滤？ | `01a1f3ce-0cce-76b3-bc8a-3e2086b64552` |
| H334 | 精简 provider 至约 750 行 | 考虑精简provider，把它压缩到750行上下。 <br>末轮　那把它砍个50-100行呢？比如中间变量、重复判断、重复遍历？ | `01a1f3d5-cdef-7f20-a7c4-181cca0c2e84` |
| H335 | 修正页尾差异项自动翻页 | 解决：当点击或选择某些页尾的缺失文字/diff项时，PDF会因为锚点自动聚焦而自动翻页的问题，例如ME23-109.仅对现有代码做小调整，对现有代码有关纠偏机制做修改，不要加太多行来解决。 | `01a1f3f3-cdb8-7b50-ab99-e64715a8664b` |

### 11 月 20 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H336 | 解释 PdfConnections.#connectPage 流程 | 请解释一下PdfConnections.#connectPage的流程。 <br>末轮　那它现在不光管跨页的，还管本页的连接了？ | `01a1f62a-d2c8-7c53-b34f-cc6698a1a8c8` |
| H337 | 重构 connectPage 对齐流程 | 把#connectPage拆分成两个环节，同时减少内部不必要的重复遍历，并精简整个代码：先对整个文件同整组文档做普通对齐，然后把匹配不上的内容传给另一个函数处理。如果这两部分有共用函数的部分，也可以提取出来供反复使用。 <br>末轮　为什么要用这种const connectRange = range =&gt;闭包包裹？另外既然它可以这么分拆出来，那是不是该让它和remember、addCandidate、… | `01a1f636-b45a-7a72-95e6-3df02aa357ee` |
| H338 | 精简 connection 和 provider 中间变量 | 系统清理connection和provider各个函数中一些不必要的作为中间变量的常量存储。例如{model}、{text}、{start, end}、start、end、target之类！可以直接读取的就直接读取！不要再做无谓的转存！ <br>末轮　函数间变量传递也清理一下，该交给类变量的就交给类变量。 | `01a1f64d-e27c-71c3-a880-66149674771d` |
| H339 | 整合 alignAnchors 循环 | alignAnchors里的这段for (let i = 0, count = anchors.length - Number(!blocks); i &lt;= count; i++)可以和ranges或remember整合然后调用它们吗？ <br>末轮　locate呢？ | `01a1f65d-4fc5-7881-ada0-b1f2d11c3047` |
| H340 | 解释锚点循环步骤 | 整个for (let i = 0, count = anchors.length - Number(!blocks); i &lt;= count; i++)大概是什么步骤？ | `01a1f65f-c40b-76e0-901f-4f7f7e2c11b3` |
| H341 | 查找成熟 PDF diff 方案 | 搜一搜目前网上有没有类似public\pdfdiff\里的成熟方案。 | `01a1f661-93a1-7950-9b2f-545080a8c382` |
| H342 | 优化 alignAnchors 跨区段检索 | 有没有更好、更简洁的算法可以完成#alignAnchors的跨区段检索、对齐功能？ | `01a1f666-68a3-7d51-93eb-53d0513bb458` |
| H343 | 精简 alignAnchors 跨区段对齐 | 设计一个更好的、更简洁的算法完成#alignAnchors的跨区段检索、对齐遍历，缩短流程、链路。 <br>末轮　不能把alignAnchors的一些判断移到anchorPassages里吗？一些跨页的检索、一些分栏的检索不能也使用同样的逻辑吗？这样也从源头保证selection和m… | `01a1f669-d9ae-7de3-b56c-8f897dac2860` |
| H344 | 简化 anchorPassages 变量传入 | 简化#anchorPassages的变量传入，考虑在PdfConnections类头提前给一个临时anchor对象的规范元组，这样后续变量仅需对照该格式填入这个临时变量即可，不必反复组装、缓存。 | `01a1f680-9962-7581-bbbb-e700784ff111` |
| H345 | 将 anchorPassages 整合回 matches | 把\&#42;#anchorPassages整合回matches，让alignAnchors直接调用matches。 <br>末轮　this.matches(undefined, html, { page, blocks, contextual: horizontal, onRange: range … | `01a1f684-e298-7e33-993c-261a37e1c16f` |
| H346 | 精简 connectPage 和 alignAnchors | 把#connectPage和#alignAnchors整合起来，让整个函数不超过100行。考虑把最开头的检查交给connect完成，明明它的唯一调用方就是connect，为什么又要调用一遍connect？ <br>末轮　connnect里的const reverse 、const delta 不能给后面几个函数用吗？ | `01a1f68b-79e1-7e92-915e-87890f0abee6` |
| H347 | 精简 PdfConnections.connect | 压缩一下PdfConnections.connect，让它少于80行。不要把代码移到别的函数！要做切实的精简！ <br>末轮　不能再找找那些步骤是重复的然后把它压到95行以下吗？ | `01a1f693-9c19-7453-9b5c-5daf4aed115b` |
| H348 | 简化 noConnections 条件遍历 | 1.noConnections这个变量是否有必要存在？ 2.给 for (const range of scope ? noConnections : this.matches(&#91;pdf.text], html, { page, blocks, co… <br>末轮　我可以接受：用一个变量来指定要遍历的对象。但不要让整个遍历都被if (!scope) {包裹！ | `01a1f6a3-d302-7e62-a78c-657c973da613` |
| H349 | 精简 PdfConnections.matches 流程 | 请考虑在不把代码移到别处、不删换行的情况下，从流程上精简PdfConnections.matches，减少它的中间变量转储、减少重复判断、减少遍历。 <br>末轮　注意压缩时保证代码可读性，不要写过长的判断、抽象的闭包。 | `01a1f6a8-8a2d-7130-a77d-cc0edd4a04d4` |
| H350 | 精简 diff 脚本边缘匹配 | 把diff脚本里的closestEdge、matchingChanges用最精简的写法，分回connection和provider的对应片段里！应该考虑利用已有的循环遍历来完成记录，而不是再新加变量用于判断、存储！ <br>末轮　overlapsDifference这个也弄到provider里吧。 | `01a1f6b7-c1c3-7302-a64b-02cd3dc94638` |
| H351 | 精简并同步网页版 provider | 把provider压缩到850行上下，不要用删换行、删空白的方式，不要写太复杂的闭包、多元判断变量、冗长判断，保证流程上充分精简。只修改网页版一侧的，然后再把网页版的三个脚本全部同步到VS code去。 <br>末轮　刚才你是怎么让文件压到930行的？就按照这个压法吧！ | `01a1f6c1-f636-7080-9180-a13ef9a4fd46` |
| H352 | 精简 PDF review provider | 把public\pdfdiff\pdf-review-provider.js精简到930行以下。 <br>末轮　const fragments = &#91;...connections, ...missing.get(source)]\ .map(range =&gt; &#91;Math.max(e… | `01a1f741-1f23-7142-93a7-04f8ead70ba8` |
| H353 | 简化 cacheReview 候选选择 | cachereview里的 const result = { ...data, selection: this.makeSelection(notice, span.start, &#91;first, last ?? first]) };\ const s… | `01a1f750-ea8e-73d1-a458-411937b583fb` |
| H354 | 精简 PdfLocator 状态传递 | 请把PdfLocator里上下文context、当前所需的PDF页面（pdf）和HTML、来自PdfSelectionDiff的函数、文件索引this.environment.getSourceIndex等等变量全部成类变量，让各函数直接读写类变量，… <br>末轮　难道你不敢改的原因是：原先的暂存写法更合理？如果是最最开始的更合理的话那就恢复回去吧。 | `01a1f7bc-a3ea-7500-9b7a-759955ac35a7` |
| H355 | 精简 reviewItems 候选生成 | 系统精简、调整reviewItems的一些写法，把一些嵌套闭包、复杂判断、重复判断、重复循环改掉、删掉。考虑用尽量少的遍历和判断就完成全部候选项的生成，同时考虑让它不要再重复完成其他函数已经完成的筛选、判断。 <br>末轮　继续精简，顺带把candidate: 这个写法拿掉。 | `01a1f7cf-56b9-73f0-a9dc-cb9374bf654a` |
| H356 | 同步网页版 PDF 脚本到插件 | 请保证网页版的connection、provider、diff脚本在VS code插件中照样可用。同时给provider脚本加上仅在网页版中调用sourceHover的判断。 | `01a1f7f7-3e69-7110-b47a-ebcbf268c253` |

### 11 月 26 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H357 | 评估 pdfdiff 脚本拆分 | 评估pdfdiff里的connection、provider、diff三个脚本，是否可以通过合理拆分实现代码与流程的精简、可读性增强？ | `01a2178b-604c-7203-80ea-1faba1dd8def` |
| H358 | 评估整合 inherit 与 remember | inherit可以让它和remember之类的现有函数整合吗 <br>末轮　那&#96;inherit&#96; 这么写不就很尴尬了？只被provider调用一次。 | `01a2179b-0058-72e1-be52-de5c575a6532` |
| H359 | 精简并合并候选评审遍历 | 考虑有没有其他现有方法可以直接接管completeReview和reviewResult这两个函数的功能。如果没有的话，就用更直接的遍历来写，并把这两个函数合并起来，不要用复杂的闭包、变量传递、筛选条件、冗长判断等等，但仍然保持代码精简，同时考虑这部… | `01a217a0-5bd9-7cc1-98ec-dfc57c8011cc` |
| H360 | 优化 provider 和 connection 的 diffIndex | 请修改代码，让provider和connection两个脚本更好的利用diffIndex，把一些需要反复调取的数据存储到diffIndex里，同时让各个代码利用好目前diffIndex的数据结构，该直接读写的就直接读写，不要再存任何不必要的中间变量、… <br>末轮　那就不要让get inconsistent和它重名。 | `01a217ab-d3d4-7850-8ec5-bcbc57b0de30` |
| H361 | 复用 provider、connection 和 diff 数据 | 检查并修改provider、connection、diff三个脚本里对可复用数据结构利用不充分的地方。该复用就复用。 <br>末轮　代码要有实质意义的精简！不要越写越多！ | `01a217bd-dd92-7f12-8d18-71608646a9d7` |
| H362 | 简化 occurrence 遍历 | 把occurrence改掉，改成更直接的循环遍历。 | `01a217c9-274f-7603-ae2e-488e3bc0acd8` |
| H363 | 为 missingRanges 添加区域锚点 | 参看ME23-702，既然有一部分missingparts用选取PDF文字层时单独走matches可以对应到HTML侧的内容，那是不是可以给missingRanges加类似的查找区域的功能，让它也可以准确存储区域锚点？ <br>末轮　精简的不够！缩回原来的870行左右！connect是怎么处理的就接到同样的处理上去！ | `01a217ce-bd64-7100-9d06-dd3ede67f262` |
| H364 | 将missingRange存入diffIndex | 可以让目前的missingrange直接往diffIndex里存储吗？ | `01a217e2-df9c-7322-848b-58b33c113a9e` |
| H365 | 修复 HTML 选区未触发 PDF 弹窗 | 检查VS code插件里为什么点击HTML侧高亮、选取包括diff的内容，无法同步触发PDF侧弹窗并修复。 | `01a217ec-a78a-7421-8226-7a5a9b40bc78` |

### 11 月 28 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H366 | 精简 readPageFonts | readPageText和readPageFonts可不可以合并？或者让readPageFonts变薄一些？ | `01a220d5-b552-76e3-ac27-74fe3af5b567` |
| H367 | 精简 provider 后的控制逻辑 | provider后的控制逻辑（689行后内容）可否进行流程和代码上的精简？可否减少遍历、减少重复调用、减少重复判断？ <br>末轮　一些中间变量传递也考虑砍掉吧。 | `01a220d8-ff43-7b21-81e8-61d249fb5d70` |
| H368 | 精简 Provider 后控制逻辑 | 保证可读性的前提下，从流程和代码上精简provider后的控制逻辑（689行后内容），尽量压缩到200行以内。不要靠冗长判断、冗长行数的方式删减！要做事实上的流程精简，减少事件重复注册、减少数据重复读写、传入、遍历。 | `01a220f9-2084-7ba3-8889-891d7cf09a57` |
| H369 | 精简 provider 后的控制逻辑 | 保证可读性的前提下，从流程和代码上精简provider后的控制逻辑（689行后内容），尽量压缩到200行以内。不要靠冗长判断、冗长行数的方式删减！要做事实上的流程精简，减少事件重复注册、减少数据重复读写、传入、遍历、减少重复判断。该在前面就完成的就让… | `01a2210a-d7cb-7741-ba45-8d38ec01171b` |
| H370 | 精简 locator 查询逻辑 | 把locator里相较上几个commit新增的代码收进现有的代码，例如让它们直接使用completeReview、reviewItems来查询，而不再单独新写函数查询。 <br>末轮　不要搞代码搬家，请让这些代码实质上实现整合、统一使用类的数据结构！让整份代码精简到880行以下。 | `01a2211d-2328-7f71-aec7-d8846823d6da` |
| H371 | 精简 PDF review 代码 | 用以下几个方向精简代码： 1.provider里的openDifference能不能打薄？让locator里的reviewItems之类的承担一部分候选项读取、遍历的判断、逻辑？ 2.replacement是不是应该和connection乃至diff… <br>末轮　那if (notices) {这个有必要存在吗？有必要写的这么麻烦吗？不然干脆还是单拆一个函数得了，反正事实上也形成了一个块。 | `01a22130-794a-7342-8e02-db704cf07c86` |
| H372 | 评估删除 reviewAnchor | locator.reviewAnchor考虑删掉 | `01a22140-316a-7e13-803f-171c2b1dd89b` |
| H373 | 评估 missing 内容处理归属 | locator.cacheReview 这段处理missing内容的： let missingAt = 0, missingEnd = -Infinity, previous, nearby; for (const item of &#91;...byRan… | `01a22148-afdb-7ff3-b893-b3ad1f7fe6c3` |
| H374 | 精简 connect.candidates | 把connect.candidates精简到50行左右。注意保持代码可读性，不要把代码移到别处，要做到遍历、判断、流程上的简化。 <br>末轮　不能让for (const item of collectFonts ? connection.fontItems : noConnections) {直接在字符后再做遍… | `01a221e7-9302-7a33-bd38-5297cd2063d2` |
| H375 | 精简 connect.candidates | 把connect.candidates精简到50行左右。考虑循环遍历过程尽可能共用代码。例如把review:项拆成一个函数内新函数。addCandidate也一样。都考虑让后续二次筛查共用这些遍历循环的代码，不要再写一遍for。 <br>末轮　刚才忘了说了，不要乱拆函数！不要把代码移出去！如果没得精简，那就彻底删掉字体合并这段代码并保持输出等效即可。 | `01a221f4-2a71-7193-8dce-d0c50d521e69` |
| H376 | 评估 diff 数据流重构 | 考虑如果重构diff脚本的数据读写流： 1.让字体数据在diff函数里直接存储到diffIndex中 2.后面connection只需要负责解包、判断，保留目前conneciton对齐时的计算机制，然后传递候选，让候选项生成不需要再做过多的数据重包装… <br>末轮　注意我要的是重构，是让provider、connection都可以瘦身到800行以下，同时其余各脚本规模保持不变！也不要新拆分脚本！请直接重新编写相关代码！不要再做任何大… | `01a221ff-053e-7e60-8d85-2e2977bcae85` |
| H377 | 检查 MECW10 分栏文本处理 | 检查MECW10-004和MECW10-006，看看如何正确处理这里的分栏文本。 <br>末轮　这很有问题啊！为什么不能做通用化的分栏识别？ | `01a22219-a3e4-7522-9dd8-166e8a324cea` |
| H378 | 评估拆分不规则文本对齐脚本 | 可以考虑把conneciton里的几个对齐操作：跨页mapping的fallback、分栏的fallback单独拆成一个专门用于这种不规则文本的对齐脚本吗？这样让其他脚本的边界也更清晰一些。 <br>末轮　connect还是留下来 | `01a22225-59eb-79b1-8e8a-90af0a40a89b` |
| H379 | 评估 PDF diff 边界 | 考虑改造当前代码的边界：是不是该把connectPage、recoverPageGaps这俩函数改造成某种diff的fallback函数然后搬到diff脚本里，在textDiff等环节自动作为fallback触发呢？更广地说，是不是该让PDF读取文本… <br>末轮　也就是目前的就是最优的写法了？ | `01a2222c-23c8-7ee3-abc2-e8429c8bf7d2` |
| H380 | 优化分栏候选生成与遍历 | 优化一下分栏候选的生成与遍历机制。不要重复生成候选。 | `01a2222f-b62b-7dc2-9bfb-994d3447421f` |
| H381 | 编写替代 connection 和 provider 的脚本 | 帮我按以下草稿，从旁新写一个可以彻底取代connection和provider的脚本，让它们最终的数据等效，且新脚本总计不高于600行： connect {\ this.difflist=&#91;]\ if ......\ difflist+=&#91;{text… | `01a2223d-5e15-7610-9ef8-b10c9804c374` |
| H382 | 查找类似 pdfdiff 的项目 | 有没有那些和pdfdiff/很类似的项目？ | `01a2224a-acbf-7fd3-be3d-639c9f9ecec5` |
| H383 | 寻找双文档同步阅读脚本 | 有没有什么成熟的双份文档/代码对照阅读同步选取的前端脚本可以供pdfdiff/做数据结构和处理逻辑上的参考的？ <br>末轮　等于网上开源项目里，这种文档与文档的联动/映射、文档与json数据结构的联动/映射的方案几乎没多少？ | `01a22257-1b8e-7401-aa43-a5faa299e8cc` |

### 11 月 29 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H384 | 简化字符对齐判断机制 | 可以考虑整合、简化一下字符对齐的判断机制，让对齐过程尽可能做最少的判断吗？ <br>末轮　中断一下刚才你开的服务、给文件加的lock | `01a224df-eef8-7223-ab1e-cf342f3b9a6c` |

### 12 月 01 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H385 | 修正 ME08-094 脚注匹配 | 按我目前在17110端口上打开的实例，解决一个问题：ME08-094（对应mew_band08o.pdf的94页）目前缺失内容的匹配发生混乱，明明是脚注区的文本August缺了，结果却给正文里的内容加高亮了。请修改、删减现有匹配逻辑，保证类似状况不再… | `01a22eef-3ec0-7d20-b472-9f74c7144021` |
| H386 | 统一 missingRange 选区锚点 | missingrange的锚点修改一下：还是让它存储整个缺失区间的信息，同时简化并保证HTML选取和PDF选取时都能对到同样的区间、弹同样的提示，用同样的锚点数据源，而不是让PDF选区和HTML选取走两个数据流。在高亮的时候可以再考虑单独做一个分支。… <br>末轮　说错了，不是高亮区域，是单纯的点击范围以及锚点范围，但用某个更精细的只对左侧高亮的样式，保证整个缺文区间都被包裹，以让HTML侧的选取可以完整匹配到PDF对应序列。 | `01a22f09-c965-7e92-950f-cf3a9afd630e` |
| H387 | 简化 missingRange 锚点处理 | missingrange的锚点修改一下：如ME08-475，现在从HTML侧的选取无法直接让PDF侧对应的missing内容也选取，PDF侧的选取也无法触发HTML侧和PDF侧的弹窗。请重新设计并简化missingrange的探测与处理流程，确保在候… | `01a22f1d-67d3-79f2-aacf-4c058c682947` |
| H388 | 修复行末 diff 候选高亮范围 | 对脚本做一个修复：检查为什么会出现这种行末diff候选会出现把整个行末的词都高亮、而点击高亮时仅显示其中某个词？ | `01a22f2d-a6c3-7e10-92fd-9f46a04ec644` |
| H389 | 统一 missing 高亮样式 | 可以让missing部分的高亮用上普通正文diff的这种单字符的css样式吗？ <br>末轮　还是算了吧，照样左侧吧。 | `01a22f34-8b96-7a61-8218-4cd0f338cc07` |

### 12 月 02 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H390 | 用typescript试重构pdfdiff的三大主业务脚本。在总目录里新建一个文件夹，命名为pdfdiffts。请在重… | 用typescript试重构pdfdiff的三大主业务脚本。在总目录里新建一个文件夹，命名为pdfdiffts。请在重构时保证效果等价的同时精简代码、优化流程、减少无谓的变量转储。同时增强各个功能、判断、遍历的模块化、高度复用。最终编译输出的js代码… <br>末轮　继续，注意要保证代码较之前JS版本精简、可读性提高，且各模块功能明确。 | `01a235d8-d49b-75b2-a4d8-655eb48be487` |
| H391 | 重写并合理拆分 pdfdiffts\pdf-connection.tspdfdiffts\pdf-review-pro… | 重写并合理拆分 pdfdiffts\pdf-connection.ts\ pdfdiffts\pdf-review-provider.ts\ pdfdiffts\pdf-selection-diff.ts 这几个脚本，把各个轮子合理分配到各个ts脚本… <br>末轮　那些成熟的ts项目有让一大堆函数相互传入变量的吗？！怎么还是到处都语法错误！ | `01a235f8-57e8-7ff1-aaeb-7e98fa548b99` |

### 12 月 04 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H392 | 精简 PdfConnections.candidates | 考虑PdfConnections.candidates可否在不分拆、不写过长判断、不用抽象写法、不简单删换行的前提下，缩减到80行上下。同时考虑是否有部分功能应该在前面的函数就完成过滤。 <br>末轮　&#42;&#42;addCandidate不要传入了！改成类函数吧！&#42;&#42; | `01a23f5a-5996-7c20-9b09-bbc8196a8c54` |
| H393 | 评估候选类的归属 | 可以考虑在connection脚本里新立一个候选类吗？或者是在PdfConnections增加更多的供候选函数读写的类变量？ <br>末轮　顺便考虑：保证边界清晰的情况下，是否可以让compare这种靠前的函数直接先用addCandidate。 | `01a23f6a-d6a1-72e3-b760-6fcc98813745` |

### 12 月 12 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H394 | 精简 pdf-connection.js 流程 | 精简public\pdfdiff\pdf-connection.js，把它压缩到850行上下。不要用简单的删除换行、抽象闭包、过长判断，要做到实际的流程整合、判断减少、遍历减少、数据结构共用。 | `01a2679e-98af-73c0-a9af-094603e1e3c4` |
| H395 | 精简 PDF review provider | 对public\pdfdiff\pdf-review-provider.js做精简，压缩到800行上下。不要用简单的删除换行、抽象闭包、过长判断，要做到实际的流程整合、判断减少、遍历减少、数据结构共用，同时提高可读性。 | `01a267b4-6adc-7731-ab79-f67e5f146e1d` |
| H396 | 修复 VS Code PDF review hover | 对provider做几个小修复： 1.让它在VS code分窗模式时可以让review的hover来接管，以保证点击PDF链接时PDF窗口可以被顶上来。 2.VS code中PDF阅读器侧的选区操作也应该触发弹窗/hover才对。 <br>末轮　刚才说错了，是得要保证选择PDF中包含diff的内容时，起码PDF侧可以弹窗。 | `01a267d7-c896-7482-972f-85dc128cd086` |
| H397 | 检查PDF分窗hover置前问题 | 检查VS code插件的review脚本，以及整个provider脚本，为何点击hover里的PDF还是无法把分窗打开的PDF弹到最前面，或者说会被源码窗口顶在前面抵消掉？ <br>末轮　说错了，是打开PDF或把已经打开的PDF窗口顶到前面 | `01a267e0-1c8e-7e72-8027-75c2d5664d72` |
| H398 | 排查PDF选区后HTML hover异常 | 检查VS code插件的review脚本，以及整个provider脚本，为何在PDF中有选区操作时，点击“查看HTML”后有时无法看到源码侧的hover？ | `01a267ea-c0b5-77f2-a401-593dea6ce2c7` |
| H399 | 修复分窗 PDF 窗口切换焦点 | 修复vs code插件中分窗模式下唤起PDF图窗的一个问题：当原本光标的焦点放在PDF上时，在翻页后源码窗口被顶到前面之后，再点击PDF窗口时无法立马把PDF窗口顶到前面。 | `01a267f7-2dda-7ca3-9e0b-1c8808e05d58` |
| H400 | 精简 PDF 连接流程 | 精简public\pdfdiff\pdf-connection.js，把它压缩到850行上下。不要用简单的删除换行、抽象闭包、过渡封装、过长判断，要做到实际的流程整合、判断减少、遍历减少、数据结构共用，并保证提高代码可读性。 | `01a26a26-f133-78c2-a805-1fea0975226b` |
| H401 | 精简 PDF review provider | 对public\pdfdiff\pdf-review-provider.js做精简，不要用简单的删除换行、抽象闭包、过长判断，要做到实际的流程整合、判断减少、遍历减少、数据结构共用，同时提高可读性。 | `01a26a38-2aa7-7bf0-b619-272ec5f545a4` |
| H402 | 精简 replacement-review.js 流程 | 压缩精简下mew-html-reader-vscode\pdfdiff\replacement-review\.js，不要用简单的删除换行、抽象闭包、过渡封装、过长判断，要做到实际的流程整合、判断减少、遍历减少、数据结构共用，并保证提高代码可读性。 | `01a26a46-9d6a-7580-8112-e1ab341517bf` |

### 12 月 14 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H403 | 整合精简 connection 和 provider | 继续优化精简connection和provider。不要用简单的删除换行、抽象闭包、过长判断，要做到实际的流程整合、判断减少、遍历减少、数据结构共用，同时提高可读性。尽量把过长的函数缩短，同时不要把代码搬到别处。 <br>末轮　我是说让两个文件都直接回退，不用管我现在文件的未提交更改。回退到上个文件的未提交更改，除非现在文件的写法更精简。 | `01a27237-0282-76c2-ae70-9081d1721d4f` |
| H404 | 精简 connection 和 provider | 继续优化精简connection和provider。找找有没有在保证可读性的前提下，值得抽出来共用的遍历、分支。同时对于那些比较少调用的分支，例如跨页、多栏内容的匹配，看看是否还有优化的空间。不要用简单的删除换行、抽象闭包、过长判断，要做到实际的流程… | `01a27242-482d-7d32-880c-20b8fac96065` |
| H405 | 精简 connection 和 provider | 继续优化精简connection和provider。找找有没有在保证可读性的前提下，值得抽出来共用的遍历、分支，以及一些不必要的中间变量转储、传递（例如用const先存储一遍然后又传递一遍，这种该抽到类变量、类结构就应该抽到类结构里完成！）。看看是否… | `01a27251-2f3c-7dc1-8884-6a42d0ff035b` |

### 12 月 21 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H413 | 检查网页与PDF选区联动 | 检查一下： 1.目前网页-PDF选区联动的机制为何无法覆盖跨页组、乱序匹配？ 2.可以在PDF阅览打开时，点击注释区域即可自动联动高亮对应PDF区域吗？ <br>末轮　那都解决了吧。 | `01a2974e-333d-7d63-942d-e21add3e7ce6` |
| H414 | 修复连续选区被 diff 打断 | 在目前的条件下，不要让pdfdiff\replacement-review\.js触发！完全不该因为有diff就让正常连续选区打断！ <br>末轮　那你就专门针对这种情况做进一步处理吧，范围因此也不局限于连字符的差异。 | `01a29762-b54d-7691-88aa-e6f14e34f764` |

### 12 月 22 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H419 | 修复 unbefang 选区联动 | 检查目前17100端口上serve的MEW，在&#91;… unbefangener的unbefang时，因为有文字差异而无法实现完整选区联动？请考虑修复这个问题。 <br>末轮　还有match | `01a29b20-b3ed-7d71-a85b-ea948c0aa98e` |
| H422 | 补全 PDFdiff 脚本运行条件 | 检查下pdfdiff脚本现在为何运行出错了，补全PDFdiff脚本所需的条件。仅针对pdfdiff目录外的内容做修改。 | `01a29c27-fea4-7b22-b10a-b3c7c71c840d` |
| H423 | 精简公共脚本逻辑 | 系统清理、精简public\editor-core.js\ public\app.js\ public\reader-ui.js\ public\reader-app.js\ public\tag-panel.js\ public\ui.js\ pu… | `01a29d7d-28a2-7281-9339-b3b9e3d12e7a` |

### 12 月 23 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H424 | 修复 ME33-006 missingrange | 检查ME33-006中，这个etwas为何被错误并入missingrange并修复。请做最小修复、同时移除现有错误逻辑。 <br>末轮　needle.length &lt; 8这可以缩到4吗？ | `01a2a01c-3bed-7d43-b119-7084173b4e41` |
| H426 | 查明问题成因 | 这又是怎么造成的？ <br>末轮　为什么仅仅因为有额外文字就导致误匹配？怎么会仅仅是数字的问题？难道不是更广的匹配范式有问题吗？ | `01a2a039-c4de-7172-ad87-2e494bf77cda` |
| H427 | 重写 PDF diff fallback 流程 | 请检索历史记录中实际遭遇的diff脚本匹配失效的案例，彻底重写public\pdfdiff\pdf-connection.js里的各个fallback分支，让整个流程精简、清晰、易读，不要再像现在这样复杂！原则上避免靠字符串长度、规定特定patter… <br>末轮　继续，同时进一步增强并精简字符对齐，保证ME33-036这种仅仅因为个别字符有差异就被判missing的情况不会再发生。请考虑不要用字符串长短作为判别指标，而是参考成熟d… | `01a2a056-6baf-7973-9337-5f0faa74ec47` |
| H428 | 修复 ME33-049 PDF 弹窗光标问题 | 修复ME33-049中点击Verteidigung前光标无法在PDF侧弹窗的问题 | `01a2a114-a015-7f32-8eda-dbcd93b70de0` |
| H429 | 重写 PDF connection 对齐流程 | 梳理聊天记录中实际场景diff的问题反馈，参考成熟项目的操作，彻底重写pdfdiff\pdf-connection.js的connection类，做到流程简洁、精简，同时增强用户体验，减少各种渠道对齐结果——如选区与默认对齐、跨页和本页对齐等等——不… | `01a2a122-1d0c-77c3-940e-564d72ef9c22` |
| H430 | 更新并清理实际问题测试用例 | 结合聊天记录，系统更新并清理一下tests/里的测试用例，让测试可以贴合实际遇到的情况，而不是强行虚构一些脱离实际的问题，最好用实际遇到的问题作为benchmark。 <br>末轮　继续，考虑从tmp和temp里提取一些典型的实际案例作为benchmark | `01a2a146-483e-7072-a165-10464a58167c` |
| H431 | 修复脚注对齐错位 | 修复ME33-156和ME33-332这种脚注对齐错位的问题。从源头：即pdf文本层json读取开始，一直到connection各函数为止都检查一遍是怎么造成的并系统修复、精简，避免类似错误再次发生。 <br>末轮　只改网页版和VS code的就行，TS就当彻底归档了！ | `01a2a26a-3e38-7ea0-813b-c559e96e5497` |
| H432 | 精简 cacheReview 和 completeReview | 考虑对cacheReview和completeReview做系统精简，让候选生成更直接更简单更快一些。 | `01a2a278-91ed-7af1-a5b6-c150dd217ffb` |
| H433 | 精简 PdfLocator.findLocations | 考虑精简PdfLocator.findLocations | `01a2a27b-b30f-7671-9109-587e4fb98bff` |
| H434 | 修复查看 HTML 后 hover 消失 | 调整VS code的一个小功能：当点击PDF侧弹窗“查看HTML”时，应该在切回HTML窗口时让hover保持一段时间，防止用户从PDF切回HTML时光标会放在远离高亮的位置hover立马消失掉。 <br>末轮　那就这么写吧。 | `01a2a292-0339-7053-82f0-b3af94a7236f` |
| H435 | 排查文本选择后对齐偏移 | 按pdfdiff现在的版本，document.js、reader-app.js等脚本是否有需要调整的地方？为什么我这么选择文本以后它对齐就歪了呢？ <br>末轮　不要动provider！我要它和编辑器的provider保持一致！ | `01a2a2a2-b1aa-7b62-a30d-d60a6b179289` |

### 12 月 24 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H436 | 修复批量替换后的自动弹窗 | 修复：当批量替换位于差异候选队尾的几个候选时，接下来自动的弹窗仍然保持原来队尾弹窗的问题 <br>末轮　难道不能沿用原来队尾的提示吗？ | `01a2a584-3870-79c3-bc7e-cd036c61d9b3` |
| H437 | 精简并解耦选区弹窗 | 对弹窗做修改： 1.让所有弹窗的文本均带上对应斜/粗体 2.当斜体/粗体有差异时，HTML和PDF的提示文本，直接改成文字本身，带上对应格式 3.把选区的弹窗和候选的弹窗独立开： a.如果选区包含多个diff，那就改为调用对应替换函数进行批量替换并保… <br>末轮　如果仅仅是普通选区（不包含diff），那么只要显示HTML侧的文字就行了，没必要显示PDF侧的。 | `01a2a58d-e2cc-74e2-9404-0a15fad45074` |
| H438 | 评估 HTML 侧 PDF OCR 选区弹窗 | 考虑在所有选区均弹窗的情况下，在HTML侧仅弹PDF OCR文本层即可，或者只需弹出一个按钮提示切换即可。 <br>末轮　在这不然考虑也加一个吧。 | `01a2a5a7-fe7a-77f2-adcc-6d218a885023` |
| H439 | 精简 comparisonRows 等逻辑 | 精简comparisonRows、includeFormats、selectionReview，找找它们可以复用的骨干代码。保证总代码削减回900行以下的同时，保持各功能解耦、结构清晰，复用率高。 | `01a2a5b1-3f7c-7190-a835-b738fc6282c5` |
| H440 | 修复选区弹窗与设置保存 | 1.在选择所有选区都弹窗时，点菜单的查看PDF时未弹窗 2.灯泡没弹出来 3.应该把所有选区都弹窗的选项保存到json里 | `01a2a5bd-53cd-76a2-bf64-ff67568281f9` |
| H441 | 修复选区弹窗的 diff 信息 | 弹窗修复一下： 1.选区包含diff时不论HTML侧还是PDF侧应该包含完整diff信息和前后条切换、替换按钮等等。 2.把弹窗内的底色高亮做的明显一些。 | `01a2a5ca-05a0-7281-b446-95c1d52637cb` |
| H442 | 修复选区查看 PDF 弹窗 | 再修改一下：如果包含选区，点击菜单或灯泡里的“查看PDF”，不论是否勾选“选区弹窗”，一律都弹窗。 <br>末轮　怎么锚点丢了？ | `01a2a5cf-c385-7d82-936a-2cc88e3f333b` |
| H443 | 精简 PDF review 查询流程 | 精简、重写pdf-review-provider.js的各个候选生成/选区查询/区域查询流程及函数，请让它们统一从connection里整理出的数据中取值，彻底杜绝繁复的flapmap、变量内部闭包、函数内部抽象闭包、冗长判断、过分复杂的多元变量，用… <br>末轮　filter、map这种也尽量减少甚至杜绝。 | `01a2a6b5-83c5-7173-a6f7-417cdf7242e9` |
| H444 | 重构 PDF review 与 connection 模块 | 参考成熟的diff模块和类似的文档对比模块，彻底重写pdf-review-provider.js和pdf-connection.js，对标它们的数据流控制、数据结构，把目前两个脚本精简下来。 | `01a2a6cd-4250-70d0-a56b-ab43e6bf8762` |
| H445 | 高亮斜粗体差异并调整 diff 样式 | 1.给弹窗中有斜粗体差异的部分也加高亮，沿用目前的高亮点击聚焦逻辑。 2.有diff的内容不然还是照样用粗体吧，如果遇到粗体那就用其他一些更稳妥的样式吧。 | `01a2a6e8-8c74-7230-afdf-498e6267a81c` |
| H446 | 检查字体差异显示路径 | 检查一下：现在选区的字体/missing/diff差异显示是不是另走别的路径了？为什么字体有差异时竟然不会显示斜/粗体有差异？ <br>末轮　继续，注意：选区替换完以后，应该要让弹窗自动切到下一条！ | `01a2a6f5-2422-7c00-b2c8-8c4639362fe1` |
| H447 | 评估候选函数处理选区包含 | 从函数的简洁性来看，是否应该按照上个commit的版本，照旧让候选函数处理选区的包含操作？ <br>末轮　那就改回去吧。 | `01a2a7e5-e878-7c23-8a05-7314a4144948` |
| H448 | 精简 includeFormats 记录逻辑 | includeFormats可以拆解到别的函数，或者在一开始就让connection类完成记录吗？ <br>末轮　那更广一点吧，如果紧邻的是标签，那就应该当做同词pattern替换。 | `01a2a7eb-2d65-78a2-bf92-b2e0fa0172b7` |
| H449 | 精简 provider 和 connection 流程 | 精简、合并、重构provider、connecion的各个流程、重复步骤、重复判断，在保证可读性（应换行则换行、应展开写遍历就展开写遍历、应该分为多步骤存变量就分为多步骤存变量、应该分解不同判断就分解不同判断）、不把代码移到别处的情况下，让两份代码压… | `01a2a7fb-ecfd-7e93-8172-ae65294d1e27` |
| H450 | 精简 PDF review provider | 参考同类软件、程序、模块的逻辑，优化、重构、精简pdf-review-provider.js，让它更好处理候选、弹窗生成 | `01a2a811-07d9-7930-9f4c-c20951bd5854` |
| H451 | 修复并简化多页组匹配 | ME33-705，明明是最末尾，结果却匹配到了其他页。请修复：一边要保证最末尾是多页组是可以准确匹配，一边要保证不要出现过度匹配！起码文字区间对应上了就不该再乱序匹配了！借此机会顺带对匹配的代码做简化！ | `01a2a833-93cd-7910-94f2-6b5303ee291d` |

### 12 月 25 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H452 | 评估 provider 函数精简度 | 评估provider的当前状态和上个commit，相同功能的各函数哪个写法更精简？ <br>末轮　那就把旧版更优的部分的恢复回来吧。然后新增功能的这些函数考虑做下精简。 | `01a2aa70-458e-78f2-93cd-da57f060c3d3` |
| H453 | 整理 candidateEdits 的 formats 分支 | 可以把connection.candidateEdits的if (formats)分支融合到整个函数里吗？不然不如把它单独拆成一个函数。 | `01a2aa7d-56b3-7482-839e-677008c57db2` |
| H454 | 扩展同pattern标点替换 | 扩展一下单diff同pattern替换：如果仅仅是词尾/词前差一个标点符号，那照样执行同pattern替换。请把这个加在仅差标签的分支上。 | `01a2aa92-1063-7ca2-bdad-e974211b3730` |
| H455 | 评估 provider 函数职责 | 评估：如果让provider专注diff数据源和ui层的通信与控制的话，是否有一些与此无关的函数适合移到别的脚本里？ <br>末轮　新加的这两个函数不能和原来的函数整合吗？！非得新加？ | `01a2aa98-3e5e-7161-b62b-a7718588e540` |
| H456 | 评估编辑后自动移动各个 index | 可以考虑：让connection里的编辑函数在完成编辑后，顺手把各个index自动移动吗？这样会精简流程吗？ | `01a2aaa7-db01-7ef0-9e05-f631b70657fb` |
| H457 | 修复候选切换循环 | 修改候选切换：切到最后一个时，点击下一个回到队首。 <br>末轮　那还是算了，恢复回来吧 | `01a2aab9-9d1e-7b12-898d-bed813be0998` |
| H458 | 删除正则化差异弹窗分支 | 把选到与正则化前的文本有差异的弹窗这个分支删掉。 | `01a2aabf-356f-74b3-858a-d3e15004311b` |
| H459 | 清理 provider 和 connection | 系统梳理并删除provider和connection里一些完全用不到的分支、逻辑、变量转储。 | `01a2aacc-75a0-7721-b584-a0ea23614ae2` |
| H460 | 修复 VS Code PDF 选区交互 | 1.考虑把provider的sourceHover和onSources移给review/selection脚本处理是否合适 2.VS code侧选区不应该触发弹窗，而应该触发hover，且不带“上一条下一条” 3.VS code普通选区弹窗的PDF侧… | `01a2aad8-b54f-7352-b577-bbf25cfa6617` |
| H461 | 为什么VS code侧的普通选区弹窗中，所有 | 为什么VS code侧的普通选区弹窗中，所有字符都变粗体了？ | `01a2aae4-f88b-7df0-aacf-eb2f548e903b` |
| H462 | 修复 ME34-170 逐词逐字母对齐 | ME34-170。不要再搞大修小补了！一律首先按顺序逐词、逐字母对齐，然后才fallback到非平常顺序，最终才判missing！ | `01a2ab71-8dec-7930-8261-172680cd0667` |
| H463 | 评估跨页与非常规版面对齐合并 | 跨页对齐是否可以考虑和非常规版面对齐合并？ <br>末轮　目前脚注是怎么判断的？ | `01a2ab8a-229d-7590-abcd-d3c6e9427c5a` |
| H464 | 修复行尾差异缺文判定 | 检查目前文字有差别（尤其是行尾的）的情况会不会被判别为缺文。如果会就修复。并且保证把现有错误机制精简下来。 | `01a2ab98-d98d-76b3-8fda-9e0bb710375b` |
| H465 | 修复多个 missing 选区弹窗 | 如果选区内包含多个missing的内容，请让它们可以同时被弹窗，而不单单只弹选区中包含的第一个missing内容。如果是missing和普通文本或普通diff的混合，那就把整段HTML文本都展示出来即可。 <br>末轮　继续想怎么利用这个新类变量实现代码精简。 | `01a2abfd-8fea-7e63-a627-688dc0b92ad0` |
| H466 | 精简多候选弹窗生成逻辑 | 考虑进一步精简选区及多候选弹窗的生成逻辑，该在diffIndex/connection就记录的值就应该在一开始就记录，该充分利用两个类统一生成候选的就充分利用。减少在provider里执行的再次判断、遍历 <br>末轮　在addCandidate的时候不能一次性做好吗？ | `01a2ac16-35bf-7ee3-bd1e-7bb151ecd5f8` |
| H467 | 修复 ME34-401 页尾 missing 误判 | ME34-401的这一处靠近页尾的明明对应的上的文字为何被判为missing？难道就因为开头的方尖括号导致后面全被判missing吗？如果是就请修改并精简有关错误机制！ | `01a2ac28-70c0-7d53-a2aa-ff0c9de1812c` |

### 12 月 26 日

| 编号 | 会话 | 用户请求摘录 | 会话 ID |
|---|---|---|---|
| H468 | 修复ME35-017和ME35-023误对齐 | 检查脚本对ME35-017和ME35-023的误匹配、误对齐并修复代码。 | `01a2af78-722c-7963-8daa-53b3c9c7da9c` |
| H469 | 重写 connection 和 provider | 系统重写connection和provider，做到： 1.把一些不合理的缓存层删掉 2.把一些区间查询功能，例如选区、候选的查询功能，收口到个别函数用很简单的、更通用的方式完成 3.彻底重写候选机制，让review的候选项尽量做到只在某个地方完成，… <br>末轮　抓紧收尾吧。另外reviewRanges、overlapsDifference、differencesIn、missingDiff这些是不是该作为某个类的函数更合适些？而… | `01a2af89-7fd0-7000-ba31-f69ec5ef95f1` |
| H470 | 简化 reviewRanges 的 diff 传递 | static reviewRanges(diff) {已经在diffIndex里的情况下，还需要用static方法吗？还要从外面传入diff吗？不能直接写入类变量吗？ | `01a2afad-5e26-7b63-879a-f093a41d62d7` |
| H471 | 评估 comparisonIndex 并入 diffIndex | comparisonIndex是不是该收入diffIndex，直接操作类变量？ <br>末轮　fromNotice不能作为某种类变量存储吗？不能直接操作类变量类函数吗？非要作为一个静态方法还重新在类内创建一遍本类？ | `01a2afbc-88ef-7541-a6f1-1ac7e37686d3` |
| H472 | 梳理 provider notice 的状态归属 | 系统梳理provider的各个notice是否应该作为connection或diffIndex类的类变量管理。 <br>末轮　那该做归并的就全都做归并吧。保证代码最终精简下来。 | `01a2b090-1088-76a0-b645-9ed6df5e6550` |
| H473 | 修复跨行差异高亮与弹窗 | 修复选区包含整块的斜/粗体差异时无法整体对文本进行高亮和选区选到跨行（包含跨行连字符）的文字差异时无法弹窗的问题 | `01a2b098-1cbf-73f3-8329-e3fc668d5244` |
| H474 | provider中的各个notice是不是不 | provider中的各个notice是不是不该走这么长、这么复杂的传递链路？是不是该让connection存储notice? <br>末轮　继续清理，像const { notice } = locator;这种反复暂存完全就没必要！把代码都写的简单一些！ | `01a2b09f-a5f1-7e63-83fc-d51507707914` |
| H475 | 改为直接读写类变量 | 修改下diffIndex.between，让它直接读写类变量！不要再当静态方法在类内新建一遍类变量！ | `01a2b0b6-71fd-7171-b9c9-91a24cd19b35` |
| H476 | 为正则化文本不匹配时弹窗 | 像现在跨行遇到连字符时会默认弹窗一样，如果遇到与正则化前文本不对应的情况，不然干脆也弹窗吧。 <br>末轮　在点击弹窗中的高亮处后，顺带也给HTML侧形成临时高亮吧。 | `01a2b0bc-f679-79d1-8186-77f51a733c89` |
| H477 | 解除PDF弹窗的diff高亮限制 | 解除PDF侧弹窗时仅高亮本diff的限制。 <br>末轮　如果是选区一整个都包含diff的时候也一样啊！也该把选区包含的默认diff高亮关了啊？！ | `01a2b0d0-0f93-7b31-9fc9-e3c2f04d7398` |
| H478 | 修正差异弹窗触发条件 | 这也不该是什么都弹窗吧？只有规范化前有差异了才弹窗吧？ | `01a2b0df-5090-73a0-afd7-dc3bdb843c05` |
| H479 | 修复替换后 PDF 高亮消失 | 修复替换后PDF侧高亮暂时消失（重新刷新）的问题。PDF侧的高亮锚点不是最该缓存住的吗？ | `01a2b122-76b3-70d1-931e-79a5f2605086` |
| H480 | 梳理 PDF review 逻辑归属 | openDifference、content、review、onSources是不是有一部分逻辑应该在数据处理环节就完成，或者只交给数据处理环节即locator和更早前的函数完成即可？ | `01a2b133-bdbd-7183-a4d0-3a8d45efd2bb` |
