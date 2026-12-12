# PDF diff TypeScript

- `pdf-selection-diff.ts` 是差异引擎入口。文本规整、差异区间、字符比较和匹配各有自己的模块。
- `pdf-connection.ts` 的 `PdfConnections` 管理区间连接、页匹配、增量复用和差异候选。`source-text.ts` 管理源码偏移和文字、格式编辑。
- `pdf-review-provider.ts` 的控制器管理审阅宿主、事件和清理。`pdf-locator.ts` 管理文档索引与审阅结果，`pdf-page.ts` 按 PDF 页面缓存文本和字体，`review-presentation.ts` 生成显示内容。

在仓库根目录运行以下命令。构建会先检查整个 TypeScript 项目，再组装入口依赖。

```powershell
npm ci --prefix pdfdiffts
npm run --prefix pdfdiffts build
```

`dist/` 输出 `pdf-selection-diff.js`、`pdf-connection.js` 和 `pdf-review-provider.js`。试用时将三份文件一同映射到宿主的 `pdfdiff/` 路径。审阅入口兼容网页普通脚本和 VS Code Webview 的模块加载，`replacement-review.js` 与 `editor-core.js` 仍由宿主提供。仓库默认入口使用 `public/pdfdiff/` 和扩展中的现有脚本。
