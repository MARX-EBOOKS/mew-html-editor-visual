# MEW HTML Editor Visual

[中文](#中文) · [English](#english)

## 中文

在浏览器里对照扫描版 PDF 校对逐页 HTML。按卷、页浏览原文，在 Monaco 中编辑源码并查看排版预览。PDF 有文字层时，可以双向定位选区、审阅文字和字体差异，并批量替换相同模式的错误。

### 快速上手

已有依赖和书籍配置时，在项目根目录任选一条命令启动。

**Node.js**

```sh
node reader-server.js
```

**Python**

```sh
python reader-server.py
```

打开 [http://127.0.0.1:49100](http://127.0.0.1:49100)，选择卷和页，修改 HTML 后按 **Ctrl+S** 写回原文件。按 **Ctrl+C** 停止服务。同一份配置一次只能启动一个实例。

### 首次自部署

1. 下载并解压本仓库，进入项目根目录。安装 Node.js 22.13+ 和 npm，运行 `npm ci` 安装 Monaco、PDF.js 等前端依赖。使用 Python 服务也需要这些资源，另运行 `python -m pip install fastapi uvicorn watchfiles`。
2. 单独建立书籍目录，例如在项目旁建一个 `books` 文件夹。将 `book.pdf` 和逐页 HTML（`001.html`、`002.html` 等）放入其中，在同一目录创建 `.mew-reader.json`。

```json
{
  "title": "示例卷",
  "pagePattern": "^([0-9]+)[.]html$",
  "pdf": "book.pdf"
}
```

3. 在项目根目录任选一条命令，指定配置路径并限制为本机访问。

```sh
node reader-server.js --config ../books/.mew-reader.json --host 127.0.0.1 --port 49100
```

```sh
python reader-server.py --config ../books/.mew-reader.json --host 127.0.0.1 --port 49100
```

### 配置书籍与页码

单卷可直接在顶层填写字段。多卷用 `volumes` 数组，每卷使用唯一的 `id`。下面的配置从第 4 卷读取 `html/4/ME04-001.html` 等页面，从第 5 卷只读取 `html/5/` 下的第 1、3、12 页（如 `003.html`）。请把示例网址换成实际 PDF 地址。

```json
{
  "title": "MEW",
  "editorRoot": "html",
  "pagePattern": "^ME[0-9]+-(?<page>[0-9]+)[.]html?$",
  "settings": { "brightness": 95, "diffHighlight": true },
  "volumes": [
    {
      "id": "4",
      "title": "MEW 4",
      "htmlRoot": "html/4",
      "pdf": "scans/04.pdf",
      "toc": [{ "page": 1, "title": "Vorwort" }]
    },
    {
      "id": "5",
      "title": "MEW 5",
      "pages": {
        "directory": "html/5",
        "pattern": "^([0-9]+)[.]html$",
        "list": [1, 3, 12]
      },
      "pdf": "https://example.org/scans/05.pdf"
    }
  ]
}
```

- **目录与文件**　相对路径从 JSON 所在目录算起。每卷可覆盖顶层的 `htmlRoot`、`pagePattern` 和 `pdf`。每卷最终都需要页码规则和 PDF 路径或网址。`htmlRoot` 默认为 `.`，只扫描当前层。`editorRoot` 指定编辑器文件树的根目录，默认也是 `.`，应包含要编辑的 HTML。
- **页码提取**　正则表达式匹配文件名，忽略大小写。优先使用命名组 `(?<page>...)`，否则取第一个捕获组。`001` 会转为页码 `1`。文件名含卷号时，把卷号放在页码组外。页码应与 PDF 页码标签一致。
- **限定页码**　卷内的 `pages.directory` 和 `pages.pattern` 优先于 `htmlRoot` 和 `pagePattern`。只需筛选时可直接写 `"pages": [1, 3, 12]`。省略列表或传空列表会载入全部匹配文件。数字页按数值排序，找不到的页会跳过。若没有任何卷可加载，先检查目录、文件名和捕获组。
- **导航与显示**　`shortTitle` 设置卷名简称，`toc` 用 `page` 和 `title` 定义目录跳转。顶层 `settings` 可设置亮度（`brightness`，50–160）、分窗（`splitView`）和差异高亮（`diffHighlight`）。界面保存设置会写回该 JSON。

另见[多卷配置示例](examples/mew_reader_git.json)。修改卷册或路径后重启服务。

### 服务参数

两条启动命令都支持以下选项。命令行参数优先于环境变量，最后使用默认值。

| 参数 | 环境变量 | 用途与默认值 |
| --- | --- | --- |
| `-c`, `--config` | `CONFIG` | 指定 JSON 文件，相对路径从启动目录算起。省略时自动查找。 |
| `-p`, `--port` | `PORT` | 监听端口，默认 `49100`。 |
| `--host` | `HOST` | Python 默认 `127.0.0.1`。Node.js 默认监听所有可用接口，仅本机使用时请显式传 `--host 127.0.0.1`。 |
| `--lang` | `MEW_LANG` | 界面语言，默认 `zh-CN`，英文用 `--lang en`。 |
| `--legacy` | — | 不带值，启用 `public_legacy` 旧版界面，默认使用 `public`。 |

自动查找从启动目录逐级向上，每层先找 `.mew-reader.json`，再找 `mew-reader.json`。仍未找到时，依次尝试脚本目录的 `.mew-reader.json` 和相邻的 `MEW_BRIEF`、`MECW_reconv` 目录中的同名文件。

**远程访问**　服务可以读写书籍目录，未内置登录验证。部署在服务器上时，保留 `--host 127.0.0.1`，通过 SSH 隧道或带身份验证的 HTTPS 反向代理访问。公开征集校改可使用[静态站点部署指南](GIT_PAGES.md)，草稿保存在浏览器中，通过 Issue 提交建议。

## English

Proofread page-by-page HTML against scanned PDFs in your browser. Browse by volume and page, edit HTML in Monaco, and check the rendered preview. With a PDF text layer, you can locate selections in either direction, review text and formatting differences, and replace recurring errors in batches.

### Quick start

If dependencies and a book configuration are already in place, run either command from the project root.

**Node.js**

```sh
node reader-server.js
```

**Python**

```sh
python reader-server.py
```

Open [http://127.0.0.1:49100](http://127.0.0.1:49100), choose a volume and page, edit the HTML, and press **Ctrl+S** to save to the original file. Press **Ctrl+C** to stop the server. Only one instance can use a given configuration at a time.

### Self-hosting

1. Download and extract this repository, then open a terminal in the project root. Install Node.js 22.13+ and npm. Run `npm ci` to install Monaco, PDF.js, and other frontend dependencies. The Python server uses the same assets and also requires `python -m pip install fastapi uvicorn watchfiles`.
2. Create a separate book directory, such as `books` next to the project directory. Put `book.pdf` and your HTML pages (`001.html`, `002.html`, etc.) there. Create `.mew-reader.json` alongside them.

```json
{
  "title": "Sample volume",
  "pagePattern": "^([0-9]+)[.]html$",
  "pdf": "book.pdf"
}
```

3. From the project root, run either command to select the configuration and bind to the local machine.

```sh
node reader-server.js --config ../books/.mew-reader.json --host 127.0.0.1 --port 49100
```

```sh
python reader-server.py --config ../books/.mew-reader.json --host 127.0.0.1 --port 49100
```

### Books and page numbering

For one volume, put the fields at the top level. For multiple volumes, use a `volumes` array with a unique `id` per volume. This example loads files such as `html/4/ME04-001.html` for volume 4. For volume 5 it selects only pages 1, 3, and 12 from `html/5/` (for example, `003.html`). Replace the example URL with your PDF URL.

```json
{
  "title": "MEW",
  "editorRoot": "html",
  "pagePattern": "^ME[0-9]+-(?<page>[0-9]+)[.]html?$",
  "settings": { "brightness": 95, "diffHighlight": true },
  "volumes": [
    {
      "id": "4",
      "title": "MEW 4",
      "htmlRoot": "html/4",
      "pdf": "scans/04.pdf",
      "toc": [{ "page": 1, "title": "Vorwort" }]
    },
    {
      "id": "5",
      "title": "MEW 5",
      "pages": {
        "directory": "html/5",
        "pattern": "^([0-9]+)[.]html$",
        "list": [1, 3, 12]
      },
      "pdf": "https://example.org/scans/05.pdf"
    }
  ]
}
```

- **Files and paths**　Relative paths start at the directory containing the JSON file. Each volume can override the top-level `htmlRoot`, `pagePattern`, and `pdf`. Each needs a page pattern and a PDF path or URL after inheritance. The server scans only the immediate contents of `htmlRoot` (default `.`). The editor file tree starts at `editorRoot` (also `.` by default), which should contain the HTML files you want to edit.
- **Page numbers**　The filename regex is case-insensitive. The server takes the named group `(?<page>...)` if present, otherwise the first capture group. It converts `001` to page `1`. Keep volume numbers outside the page group. Match the page numbers to the PDF page labels.
- **Page selection**　Within a volume, `pages.directory` and `pages.pattern` take precedence over `htmlRoot` and `pagePattern`. To filter pages alone, use `"pages": [1, 3, 12]`. An absent or empty list loads all matching files. Numeric pages sort by number. Missing pages are skipped. If no volumes load, check the directory, filenames, and capture group.
- **Navigation and display**　Use `shortTitle` for a compact volume name and `toc` for chapter links with a `page` and `title`. Top-level `settings` can control brightness (`brightness`, 50–160), separate windows (`splitView`), and difference highlighting (`diffHighlight`). Saving preferences in the interface updates this JSON file.

See another [multi-volume example](examples/mew_reader_git.json). Restart the server after changing volumes or paths.

### Server options

Both commands accept the following options. Command-line values take precedence over environment variables, then defaults.

| Option | Environment variable | Purpose and default |
| --- | --- | --- |
| `-c`, `--config` | `CONFIG` | JSON file path relative to the working directory. Omit for automatic discovery. |
| `-p`, `--port` | `PORT` | Listening port, default `49100`. |
| `--host` | `HOST` | Python defaults to `127.0.0.1`. Node.js listens on all available interfaces by default. Pass `--host 127.0.0.1` for local use. |
| `--lang` | `MEW_LANG` | Interface language, default `zh-CN`. Use `--lang en` for English. |
| `--legacy` | — | Flag that serves `public_legacy` instead of the default `public` interface. |

Discovery starts in the working directory and walks up its parents, checking `.mew-reader.json` before `mew-reader.json` at each level. The server then tries `.mew-reader.json` in the script directory, followed by the same filename in its sibling directories `MEW_BRIEF` and `MECW_reconv`, in that order.

**Remote access**
The server can read and write files in the book directory and has no built-in authentication. Keep `--host 127.0.0.1` and use an SSH tunnel or an authenticated HTTPS reverse proxy. To accept public corrections, follow the [static deployment guide](GIT_PAGES.md). Visitors save drafts in their browser and propose changes through issues.
