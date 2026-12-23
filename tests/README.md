# 测试与实页基准

在仓库根目录执行 `npm ci`。快速检查 PDF 选区和审阅时，先跑下面两条命令。它们只读仓库里的样本，无需本地书库或浏览器。

```sh
node --test tests/pdf-selection-lookup.test.mjs
npm run bench
```

## 案例来源

`support/pdf-cases.mjs` 让单元测试、首次审阅和重复审阅共用 23 个实页案例。ME 编号是原文页或文件名，PDF 页是从 1 开始的物理页。新增案例时保留原始换行、OCR 噪声、相邻页和确切的选区。用原文、页码、替换结果或当时核实过的位置来判断对错。历史脚本输出的整套候选列表可能也带有当时的错误。

| 案例 | PDF 页 | 复现的行为 |
| --- | --- | --- |
| ME04-158、ME04-233 | 178–179、255–256 | 跨页定位 `sagt` 和脚注中的 `ganz einfach` |
| ME06-292 | 320 | 多行重复金额。选中 `Also mehr als die gesetzlichen` 后的九个点时，光标应落在 `50 863 150` 之前 |
| ME08-094、ME33-027 | 119、59–60 | 分别检查 `August` 和 `französischen Sektion` 首次、末次出现的位置 |
| ME08-385 | 408 | 历史 OCR 中的 `a → • A` 应合并为一次可应用的编辑 |
| ME08-432、ME08-457 | 454、479 | 在严重受损的文本层中，双向定位 `Man verstehe` 和 `Roten` |
| ME23-109、ME23-694、ME23-702 | 111–115、696–697、704 | 五页内定位数字，分两页高亮 `Schorn` 和 `stein`，从 PDF 的 `sagt` 回到缺文 |
| ME32-018、ME32-188、ME32-198 | 见各样本的 `physical` | 断行复合词，区分多出的逗号和原有的连字符 |
| ME32-099、144、159、162、496、524 | 见各样本的 `pages` 或 `physical` | 缺失签名、透印噪声、姓名误识和书信末段选区 |
| ME33-006、ME33-036、ME33-049 | 38、68、81 | 定位 `etwas`、`Smith`，区分 `Verteidigung` 及其前面缺少的 `1` |

`fixtures/pdf-regressions.json` 中的九份书库记录来自 `MEW_BRIEF` 原始 HTML 和对应的 `mew_bandVV.pdf`，使用 PDF.js 和 `PdfLocator.indexDocument` 读取文本。每页的 `breaks` 相对于该页起点。另三份来自历史诊断。运行时无需保留临时目录。

- `temp/diag-me06-292-fixed.json` 保存了物理页 320 的文本和光标位置。第 292 页属于 `6/ME06-291.html`。将 `&nbsp;` 解码为不换行空格后，解析的全文与诊断记录逐字一致。这里只回放当时加载的单页。
- `tmp/ocr-pages/432.json` 和 `457.json` 取原始 `source`、`layerRaw` 和 `pdfPage`。旧的归一化测试另有不同版本的 OCR 文本。
- `tmp/hyphen-188-before.json` 和 `hyphen-198-before.json` 的 HTML、OCR 与已有 `pdf-selection-me32-*.json` 对应样本相同，直接复用。其余历史案例也沿用 `fixtures/pdf-selection-*.json`。

## 测试入口

| 命令 | 范围 |
| --- | --- |
| `npm test` | Node 单元测试，排除浏览器文件 |
| `npm run test:backend` | Python 阅读器 HTTP、进程和 OCR 缓存 |
| `npm run test:browser` | 依次运行 `*.browser.test.mjs` 和 `*-browser.mjs`，部分脚本依赖本地书库或服务 |
| `npm run test:monaco` | Monaco 专项测试 |
| `node tests/run.mjs all --report=tmp/results.json` | 与 `npm run test:all` 相同，另存每个执行单元的退出码和耗时。失败后继续，最终以非零退出码报告失败 |

浏览器专项可以单独串行运行。

```sh
node --test --test-concurrency=1 tests/pdf-mapping-boundaries.browser.test.mjs tests/pdf-empty-highlight.browser.test.mjs
```

第一组在浏览器里分别加载网页版和 VS Code 扩展目录的脚本，检查高亮是否落在正确的页和文字上。它不启动 VS Code。第二组覆盖空白光标和实际阅读器中的 ME33-049 点击、替换、撤销。后者默认读取 `../MEW_BRIEF/.mew-reader.json`，可用 `MEW_TEST_CONFIG` 指向含卷号 `"33"` 和 PDF 路径的配置。测试用临时目录保存 HTML 和配置，读取原 PDF，使用端口 41881。

浏览器使用 Playwright 和 Edge 或 Chromium，可用 `EDGE_PATH`、`PLAYWRIGHT_MODULE` 指定路径。后端使用 `PYTHON` 指定的解释器或 `python`，需安装 PyMuPDF、FastAPI、Uvicorn 和 watchfiles。OCR 浏览器脚本还依赖 `pdf_text_backend.py` 和 `html_pattern_scripts` 对应环境。

## 基准与报告

先建好报告目录。单独运行各项基准，避免争用 CPU。前三项默认每例预热 3 次、测量 30 次，`BENCH_ITERATIONS` 可设为至少 5 的整数。比较性能时使用相同机器、样本和迭代次数。

| 命令 | 计时与校验 |
| --- | --- |
| `npm run bench -- tmp/ocr.json` | 从已提取的文本重建索引、映射、候选和源码高亮。计时外校验原文与 OCR 可重建、编辑可应用和关键选区。输出 p50、p95、最大值及数量 |
| `node tests/pdf-review-performance.mjs tmp/review.json` | 同一批页面重复审阅，检查复用结果、候选坐标和编辑内容 |
| `node tests/pdf-mapping-profile.mjs [fixture.json] [report.json]` | 默认用 ME23-316 的五页 PDF 文本项。记录方法调用次数和耗时，嵌套调用的时间不能相加 |
| `node tests/pdf-highlight-performance.mjs [--cold] [--report=path]` | 浏览器中加载 Monaco 并渲染实页高亮。`--cold` 包含新建编辑器、模型和 PDF 文本索引 |
| `node tests/pdf-text-update-benchmark.mjs` | 浏览器中对 ME33-049、ME08-385、ME04-233、ME33-006 各应用一次真实编辑，比较增量更新和用编辑后的 HTML 重建索引。预热 2 次，取 7 次中位数。候选不同时打印首个差异并以非零退出，可用 `PDF_BENCH_OUTPUT` 保存 JSON |

选区回放和浏览器交互分开判断。例如 ME06-292 的底层选区可正确定位，最终高亮另由 `pdf-selection-highlight.test.mjs` 检查。Node 计时不包含 PDF 解码、网络和浏览器渲染。
