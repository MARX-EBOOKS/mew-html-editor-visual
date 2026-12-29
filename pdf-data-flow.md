# PDF 校对的数据流与主要运算

本文基于 2026-12-29 工作区源码，包含未提交修改。Web 和 VS Code 的三个核心文件内容一致。

主要涉及以下文件：

| 模块 | 文件 | 当前主要职责 |
|---|---|---|
| diff | [pdf-selection-diff.js](public/pdfdiff/pdf-selection-diff.js) | 文本规范化、编辑距离、差异路径、坐标投影 |
| connection | [pdf-connection.js](public/pdfdiff/pdf-connection.js) | 建立连接、双向映射、差异提取、候选分组、生成编辑操作 |
| provider | [pdf-review-provider.js](public/pdfdiff/pdf-review-provider.js) | PDF 数据准备、索引管理、审阅组织、选区处理、定位及展示 |
| selection | [pdf-selection.js](public/pdfdiff/pdf-selection.js) | 实际选区事件、页面文字层、高亮绘制、刷新调度 |
| review | [replacement-review.js](public/pdfdiff/replacement-review.js) | 通用审阅弹窗、切换、预览、执行替换 |
| editor | [editor-core.js](public/editor-core.js) | HTML 解析、源码坐标、文档快照、编辑验证及应用 |

下面重点分析前三个模块，同时把上下游衔接起来。

---

## 一、整体数据流

目前整个系统可以分成三个阶段。

```mermaid
flowchart TD
    A[HTML 源码] --> B[DocumentModel.parse]
    B --> C[HTML PdfConnections]

    D[PDF 文档] --> E[readPageText]
    E --> F[PDF 页组 PdfConnections]
    G[PDF 可见文字层] --> H[页面 PdfConnections]

    C --> I[connect]
    F --> I
    H --> I

    I --> J[整组对齐 / 局部锚点 / 缺口恢复]
    J --> K[diffIndex.words / align]
    K --> L[project]
    L --> M[pairs 和 parts]

    M --> N[双向坐标映射]
    M --> O[文字差异及缺文]
    M --> P[字体差异]

    Q[PDF 字体数据] --> P

    O --> R[reviewCandidates]
    P --> R

    R --> S[审阅队列及分组]
    S --> T[默认高亮]
    S --> U[选区审阅]
    S --> V[逐项审阅]

    N --> T
    N --> U
    N --> W[HTML / PDF 双向选区]

    U --> X[生成编辑操作]
    V --> X
    X --> Y[DocumentModel.applyEdits]
    Y --> A
```

其中最重要的中间结果有三个：

- **`pairs`**：HTML 与 PDF 已经建立的连接及完整字符路径。
- **`differences`**：从连接中提取出的文字差异、缺文、字体差异基础数据。
- **`review`**：根据当前探测设置组织起来的审阅队列及批量替换关系。

后续各种功能基本都围绕这三份数据展开。

---

## 二、基础数据结构与坐标体系

理解目前的数据流，首先要区分不同的坐标。

### 2.1 五种主要坐标

假设 HTML 为：

```html
<p>Das <i>Wort</i> ist gut.</p>
```

PDF 提取为：

```text
Das W0rt ist gut.
```

系统中会同时存在以下坐标。

| 坐标 | 示例或含义 | 主要用途 |
|---|---|---|
| HTML 源码坐标 | 包含 `<p>`、`<i>` 等标签 | 编辑器选区、实际替换 |
| HTML raw 坐标 | `Das Wort ist gut.` | 连接、差异、字体、选区 |
| PDF raw 坐标 | `Das W0rt ist gut.` | PDF 连接、定位 |
| normalized 坐标 | `das wort ist gut.` | 寻找锚点、计算对齐 |
| pair 内部相对坐标 | 相对于某条连接的起点 | 保存字符差异路径 |

另外，PDF 还有页组坐标、单页坐标和文字层 DOM 坐标之间的转换。

整体关系如下。

```text
HTML source
    ↕ starts / ends
HTML raw
    ↕ normalized.starts / ends
HTML normalized
    ↕ diff 运算
PDF normalized
    ↕ normalized.starts / ends
PDF raw（页组）
    ↕ page.start
PDF raw（单页）
    ↕ parts / DOM
PDF 文字层
```

对齐完成后，主要工作直接在两侧 raw 坐标之间进行。

---

### 2.2 HTML 索引

入口为 [DocumentModel.parse()](public/editor-core.js#L140)。

解析完成后的核心数据可以简化为：

```js
{
  source,       // HTML 源码
  raw,          // 可见文字
  starts,       // raw 每个字符对应的源码起点
  ends,         // raw 每个字符对应的源码终点
  formats,      // 每个字符的 HTML 格式信息
  model,
  version
}
```

然后由 provider 的 `editorSourceIndex()` 构造：

```js
new PdfConnections(this, parsed)
```

补充：

```js
{
  normalized,
  connections,
  prepared,
  sourcePageKey
}
```

所以 HTML 的 `PdfConnections` 实例同时拥有：

- 原始源码。
- 可见文字。
- 源码映射。
- 字体格式。
- 规范化文字。
- PDF 连接及差异结果。

这也是目前大部分业务运算的实际中心。

---

### 2.3 PDF 索引

PDF 侧也使用 `PdfConnections`，但保存的数据不同。

```js
{
  raw,
  normalized,
  sourcePages,
  pages: [
    {
      number,
      start,
      end,
      parts,
      breaks,
      horizontal,
      columnText,
      pdfPage
    }
  ],
  fontVersion
}
```

其中：

| 字段 | 用途 |
|---|---|
| `raw` | 整个页组拼接后的文字 |
| `normalized` | 用于对齐的规范化文字 |
| `pages` | 各页在页组中的范围 |
| `parts` | PDF 文字片段与字体等信息 |
| `breaks` | 版面分隔位置 |
| `columnText` | 采用分栏顺序时的页面数据 |
| `pdfPage` | 尚待读取字体的 PDF 页面对象 |
| `fontVersion` | 字体数据更新版本 |

这里要特别注意，**PDF 页面中的 `parts` 和 diffIndex 中的 `parts` 是两种不同的数据**。

前者表示 PDF 提取的文字片段，后者表示两段文字的编辑路径。

---

### 2.4 连接 pair

目前一条连接本身就是一个 `diffIndex` 实例。

```js
{
  html,
  pdf,

  start,
  end,

  targetStart,
  targetEnd,

  changed,
  distance,
  parts,

  target,
  missing
}
```

其中：

```text
start / end             HTML raw 绝对坐标
targetStart / targetEnd PDF raw 绝对坐标
target                  PDF 索引
parts                   本连接内部的字符对齐路径
```

而 `parts` 内部使用相对坐标。

```js
{
  start,
  end,
  targetStart,
  targetEnd,
  html,
  pdf,
  changed
}
```

例如：

```text
HTML   Das Wort
PDF    Das W0rt
```

其路径可以表示为：

| HTML 范围 | PDF 范围 | HTML | PDF | changed |
|---|---|---|---|---|
| 0–5 | 0–5 | `Das W` | `Das W` | false |
| 5–6 | 5–6 | `o` | `0` | true |
| 6–8 | 6–8 | `rt` | `rt` | false |

后续映射、差异提取、字体投影、选区比较都可以利用这条路径。

---

## 三、diff 层的完整运算流程

文件为 [pdf-selection-diff.js](public/pdfdiff/pdf-selection-diff.js)。

这一层负责解决一个核心问题：

**给定两段已经确定需要比较的文字，计算它们之间的对应关系。**

它不负责决定应该选择哪一页 PDF、哪一段 HTML。

### 3.1 主要函数关系

```mermaid
flowchart TD
    A[两段 raw 文字] --> B[normalized]
    B --> C{对齐方式}

    C --> D[diffIndex.words]
    C --> E[new diffIndex]

    D --> F[词级 localTextDiff]
    F --> G[align]
    E --> G

    G --> H[refine]
    G --> I[字符级 localTextDiff]
    H --> I

    I --> J[parts + distance]
    J --> K[可靠性判断]
    K --> L[project 回原始文字]

    L --> M[mapRange]
    L --> N[reviewRanges]
    L --> O[selection]
```

### 3.2 文本规范化 `normalized()`

位置：[第 359 行](public/pdfdiff/pdf-selection-diff.js#L359)。

主要运算有：

- 转小写。
- 合并连续空白。
- 消除软连字符。
- 消除词内断行连字符。
- 处理 Unicode 组合字符。
- 将 `ſ` 等字形转换为统一形式。
- 统一部分引号。
- 保存每个规范化字符对应的原始范围。

例如：

```text
原始文字     Die Ver-
            hältnisse

规范化文字   die verhältnisse
```

返回：

```js
{
  text,
  starts,
  ends
}
```

这里的 `starts`、`ends` 用于后续恢复原始文字坐标。

#### 另外还有 `significantText()`

它和 `normalized()` 的用途不同。

| 函数 | 主要用途 |
|---|---|
| `normalized()` | 降低对齐难度、寻找对应位置 |
| `significantText()` | 判断两段文字是否存在需要关注的实质差异 |
| `compact()` | 在已有规范化结果上进一步压缩文字，用于部分匹配 |

例如大小写在规范化对齐时会被统一，但回到原始文字后仍可以成为审阅差异。

---

### 3.3 词级对齐 `diffIndex.words()`

位置：[第 21 行](public/pdfdiff/pdf-selection-diff.js#L21)。

主要流程：

```text
HTML / PDF
    ↓
分词
    ↓
localTextDiff(tokensA, tokensB, ...)
    ↓
生成词级 parts
```

分词主要按：

- 字母及组合字符。
- 数字。
- 标点等独立非空白字符。
- 后续空白。

当前词级搜索预算为 **1024**，不直接使用替换操作，主要通过插入、删除建立词级路径。

例如：

```text
HTML   Die politische Ökonomie
PDF    Die politlsche Ökonomie
```

词级结果大致为：

```text
相同    Die
变化    politische → politlsche
相同    Ökonomie
```

随后再细化中间的变化部分。

---

### 3.4 字符级编辑距离 `localTextDiff()`

位置：[第 260 行](public/pdfdiff/pdf-selection-diff.js#L260)。

这是 diff 层最主要的计算函数。

当前使用的是基于编辑距离的对角线波前搜索（wavefront）。

主要步骤：

1. 切除两侧相同的前缀和后缀。
2. 判断是否为纯插入、纯删除或长度差已经超过预算。
3. 词级比较时估算可用的编辑距离上界。
4. 按编辑代价逐层搜索。
5. 每条对角线选择能够向前推进最远的位置。
6. 向前跳过连续相同字符。
7. 需要详细结果时保存回溯信息。
8. 回溯生成 `parts`。

允许的基本字符运算：

| 运算 | 例子 |
|---|---|
| 保留 | `abc → abc` |
| 插入 | `abc → abxc` |
| 删除 | `abxc → abc` |
| 替换 | `abc → axc` |

对空白与字母之间的替换还有额外限制，避免出现不合适的字符配对。

#### 运算量

设：

- `N` 为参与比较的文字长度规模。
- `D` 为需要搜索的编辑距离。

一般可按以下规模理解：

| 项目 | 运算规模 |
|---|---|
| 相同前后缀扫描 | O(N) |
| 波前搜索 | 通常按 O(ND) 估计 |
| 仅计算距离的波前空间 | O(D) |
| 保存详细回溯路径的额外空间 | 最坏 O(D²) |

具体实现中有预算限制、对角线剪枝、直接返回等优化。

因此，文字很长但差异很少时，计算通常比较快；大量错位、顺序变化、OCR 严重错误会明显增加这部分工作。

---

### 3.5 `align()` 与 `refine()`

位置：

- [align()](public/pdfdiff/pdf-selection-diff.js#L27)
- [refine()](public/pdfdiff/pdf-selection-diff.js#L178)

`align()` 有两种主要入口。

```js
diffIndex.words(html, pdf).align(...)
```

以及：

```js
new diffIndex(html, pdf).align(...)
```

前者已经拥有词级路径，进入 `refine()`。

后者直接做字符级比较。

#### refine 的主要运算

```text
词级 parts
    ↓
识别可保留的词级锚点
    ↓
合并不可靠的短锚点及邻近变化
    ↓
对局部变化进行字符级 diff
    ↓
拼接为完整字符路径
```

例如：

```text
politische → politlsche
```

细化后：

```text
polit    相同
i → l    变化
sche     相同
```

`align()` 同时还承担可靠性判断，包括：

- 编辑距离是否过大。
- 共享的有效文字是否足够。
- 是否为已确认范围。
- 是否涉及特殊版面。
- 是否属于允许保留的局部独立变化。

所以 `align()` 的结果可能是当前实例，也可能是 `null`。

---

### 3.6 `project()` 恢复原始坐标

位置：[第 143 行](public/pdfdiff/pdf-selection-diff.js#L143)。

这是目前非常关键的一步。

此前计算的是：

```text
HTML normalized ↔ PDF normalized
```

现在需要恢复成：

```text
HTML raw ↔ PDF raw
```

主要运算包括：

- 遍历规范化后的 `parts`。
- 通过两侧 `starts`、`ends` 还原坐标。
- 检查规范化时被消除的区别。
- 保留原始空白、大小写、断行等信息。
- 避免切开一个原始字形展开出来的多个字符。
- 重新切分原始文字路径。

我用当前代码实际跑了一个小例子：

```text
HTML   Das Wort
PDF    das W0rt
```

规范化后：

```text
das wort
das w0rt
```

正式对齐得到的 `distance` 为 1。

经过 `project()` 后得到：

| HTML | PDF | changed |
|---|---|---|
| `D` | `d` | true |
| `as W` | `as W` | false |
| `o` | `0` | true |
| `rt` | `rt` | false |

最终 `reviewRanges` 包含两处差异。

这也说明：

**`distance`、原始 `parts` 中的变化数量、最终审阅候选数量是三个不同的概念。**

---

### 3.7 `reviewRanges` 提取需要审阅的范围

位置：[第 92 行附近](public/pdfdiff/pdf-selection-diff.js#L92)。

这一层开始在完整路径基础上筛选差异。

主要运算：

- 排除没有实质变化的片段。
- 合并同一起点的相关变化。
- 保留必要的插入空格。
- 判断部分首尾缺文。
- 判断 OCR 噪声覆盖的疑似缺文。
- 建立 `omission` 和 `anchor`。
- 缓存处理结果。

关系为：

```text
parts
  ↓
reviewRanges
  ├── 普通文字变化
  └── 带 omission 的缺文变化
```

注意，这里只处理**已经建立连接的路径内部**能够识别的缺文。

连接之间完全没有覆盖的 HTML 范围，之后由 connection 处理。

---

### 3.8 `mapRange()` 双向映射

位置：[第 229 行](public/pdfdiff/pdf-selection-diff.js#L229)。

输入：

```js
mapRange(start, end, reverse, marked)
```

主要运算：

1. 根据 `reverse` 切换两侧坐标字段。
2. 将绝对坐标转成 pair 内部相对坐标。
3. 二分查找涉及的首尾 `part`。
4. 排除未实际接触的边界。
5. 对相同片段按字符偏移映射。
6. 对变化片段按变化边界映射。
7. 处理插入、删除等零宽位置。
8. 转回目标绝对坐标。

这里使用已经计算完成的字符路径，通常无需重新执行编辑距离算法。

---

### 3.9 `selection()` 生成选区专用 diff

位置：[第 54 行](public/pdfdiff/pdf-selection-diff.js#L54)。

选区审阅时会构造：

```js
new diffIndex(html, pdf).selection(...)
```

其主要流程：

```text
查找覆盖选区的 pair
    ↓
验证 PDF 对应文字
    ↓
截取已有 parts 的边界
    ↓
生成选区自己的 parts
```

如果不能直接复用一条完整的 pair，就利用选区涉及的具体变化范围切分。

缺文选区另按缺文范围切分。

因此这里虽然创建了新的 `diffIndex`，一般执行的是路径截取与组合，没有重新做一遍完整的字符搜索。

---

## 四、connection 层的完整运算流程

文件为 [pdf-connection.js](public/pdfdiff/pdf-connection.js)。

connection 目前承担的责任最多，可以分成五部分：

1. 建立 HTML 与 PDF 之间的连接。
2. 双向坐标映射。
3. 生成文字、缺文、字体候选。
4. 组织审阅队列和批量替换分组。
5. 将候选转换成实际源码编辑。

---

### 4.1 建立连接 `connect()`

位置：[第 353 行](public/pdfdiff/pdf-connection.js#L353)。

```text
connect(pages)
    ↓
确定 full 页组索引
    ↓
合并传入页面及当前可用文字层
    ↓
检查 prepared 是否仍然有效
    ↓
逐个 #connectPage
    ↓
汇总 pairs
    ↓
保存 prepared
```

最终形成：

```js
this.prepared = {
  pdf,
  full,
  pages,
  pairs
}
```

同时另有：

```js
this.connections = new WeakMap()
```

以 PDF 目标索引为键，保存：

```js
{
  full,
  entry,
  ranges,
  prepared,
  bySource,
  byTarget
}
```

其中：

- `ranges` 保存该目标实际建立的连接。
- `bySource` 是按 HTML 坐标排序的连接。
- `byTarget` 是按 PDF 坐标排序的连接。
- `entry` 表示当前页面可以作为完整页组中的一个视图。

如果单页文字层能对应已有页组中的页面，就可以直接利用页组连接，通过加减页面起点转换坐标。

这一机制避免每个可见页面都独立重新 diff。

---

### 4.2 页面及页组对齐 `#alignPage()`

位置：[第 380 行附近](public/pdfdiff/pdf-connection.js#L380)。

这是 connection 最核心、运算分支最多的地方。

```mermaid
flowchart TD
    A[HTML 与 PDF 目标] --> B{原始文字完全相同}
    B -->|是| C[直接 remember]
    B -->|否| D[检查页组、版面、断行]

    D --> E{允许整组对齐}
    E -->|是| F[整组 remember]
    F -->|成功| G[保存连接]
    F -->|失败| H[局部锚点搜索]
    E -->|否| H

    H --> I[passages]
    I --> J[向前向后扩展]
    J --> K[补齐行首行尾]
    K --> L[连接锚点之间的范围]
    L --> M[remember 局部范围]

    M --> N[检查未覆盖区域]
    N --> O[recoverPageGaps]
    O --> G
```

#### 第一条路径：整组对齐

当条件允许时，直接尝试：

```js
this.remember(
  0,
  this.raw.length,
  page,
  ...,
  pageEnd,
  { recover, layout }
)
```

这条路径试图一次性解决整个 HTML 与整个 PDF 页组的对应关系。

若成功，就可以跳过后续大量局部锚点搜索和缺口恢复。

#### 第二条路径：局部对齐

当整组对齐失败，或者当前页面不适合整组对齐时，才进入局部处理。

主要考虑：

- PDF 页眉。
- 版面分隔。
- 多栏。
- 页组中的单页视图。
- 跨页断词。
- 段落次序变化。
- 重复文字。
- 大块 OCR 缺失或噪声。

---

### 4.3 局部锚点搜索 `#passages()`

位置：[第 727 行附近](public/pdfdiff/pdf-connection.js#L727)。

主要思路是从 PDF 规范化文字中抽取样本，在 HTML 规范化文字中寻找唯一出现的位置。

当前主要参数：

| 情况 | 样本长度 |
|---|---:|
| 普通连续文字 | 24 |
| 有版面分隔 | 16 |
| 横向分栏等情况 | 12 |
| 短版面块 | 8 |

普通采样步长为 8，短块为 4。

当：

```js
source.length >= 4096
text.length >= 512
```

会预先建立 HTML 子串位置索引：

```js
Map<sample, position>
```

重复出现的样本标成不可直接采用。

随后：

```text
PDF 抽样
    ↓
查找 HTML 唯一位置
    ↓
检查前后锚点是否顺序一致
    ↓
必要时对锚点之间执行局部 align
    ↓
合并连续可信锚点
```

相邻锚点如果在同一条对角线上重叠，可以直接确认中间文字，无需再做局部 diff。

这部分主要运算包括：

- 子串构造。
- Map 查找或 `indexOf`。
- 唯一性判断。
- 局部编辑距离。
- 连续范围合并。

---

### 4.4 范围扩展

获得锚点后，调用 diff 中的：

```js
extendPageRange(...)
commonRun(...)
```

向前和向后寻找还能可靠延伸的文字。

然后由 connection 继续处理：

- 是否能补上同一行的前缀。
- 是否能补上同一行的后缀。
- 是否跨过了段落边界。
- 是否存在错误吸附的单词。
- 两个锚点之间的空隙能否连接。

某些边界需要额外执行：

```js
new diffIndex(prefix, before).align()
```

或：

```js
new diffIndex(margin, after).align()
```

这里已经出现了额外的局部 diff 运算。

---

### 4.5 创建正式连接 `remember()`

位置：[第 502 行](public/pdfdiff/pdf-connection.js#L502)。

整组对齐和局部对齐最终都汇集到这里。

```text
HTML 范围 + PDF 范围
    ↓
检查范围和已有连接
    ↓
获得两侧规范化范围
    ↓
选择词级或字符级路径
    ↓
align
    ↓
检查可靠性
    ↓
project
    ↓
保存 pair
```

核心代码关系：

```js
const path = wordwise
  ? diffIndex.words(html, pdf)
  : new diffIndex(html, pdf);

path.align(...);

const pair = path.project(...);
```

这里还负责：

- 对齐失败后尝试保留可信的子范围。
- 排除错位的页眉页尾。
- 避免末尾未匹配段落被错误吸收。
- 更新连接列表。
- 使旧排序缓存失效。

最终保存的是已经恢复到原始文字坐标的 `diffIndex` 实例。

---

### 4.6 缺口恢复 `#recoverPageGaps()`

位置：[第 453 行附近](public/pdfdiff/pdf-connection.js#L453)。

当现有连接没有完整覆盖 HTML 时，需要进一步判断未覆盖部分是否还能在 PDF 中找到。

大致顺序为：

```text
按 HTML 坐标寻找连接缺口
    ↓
尝试直接连接两侧锚点之间的空白区域
    ↓
提取尚未连接的 HTML 行
    ↓
获取 PDF 未占用范围
    ↓
优先寻找完整相同短语
    ↓
再寻找唯一共享单词
    ↓
局部 align 或词级 diff
    ↓
补充可信连接
```

主要使用：

- `connectionGaps()`
- `gapLines()`
- `normalizedRange()`
- `compact()`
- `matchPositions()`
- `commonRun()`
- `diffIndex.align()`
- `diffIndex.words()`

这一步非常重要，因为未连接的范围之后可能被归为 OCR 缺文。

如果恢复不足，就可能把实际存在于 PDF 中的文字判成缺文；如果恢复过度，就可能把不相关的 PDF 文字错误连接起来。

---

## 五、从连接生成差异

统一入口为 [getDifferences()](public/pdfdiff/pdf-connection.js#L298)。

这是目前连接计算和审阅业务之间最主要的分界点。

```mermaid
flowchart TD
    A[getDifferences] --> B[connect]
    B --> C{已有有效 differences}

    C -->|否| D[candidates]
    C -->|是| E[复用文字候选]

    D --> F[shared differences]
    E --> F

    F --> G{mappingOnly}
    G -->|是| H[返回基础结果]
    G -->|否| I{需要字体}

    I -->|是| J[fontSpans]
    I -->|否| K[reviewCandidates]
    J --> K

    K --> L[审阅队列 review]
```

有三个主要调用形式。

| 调用方式 | 返回内容 |
|---|---|
| `getDifferences(pages, { mappingOnly: true })` | 连接、文字候选、缺文等基础数据 |
| `getDifferences(pages)` | 基础数据及按需计算的字体范围 |
| `getDifferences(pages, { text, fonts })` | 当前设置下的完整审阅队列 |

**值得注意的是，`mappingOnly` 首次调用仍可能执行 `candidates()`。**

因此，首次双向定位也可能伴随文字差异和缺文候选的生成。

---

### 5.1 文字候选 `candidates()`

位置：[第 600 行](public/pdfdiff/pdf-connection.js#L600)。

输入：

```js
targets
pairs
```

输出：

```js
items
items.missing
```

主要有两条数据来源。

#### 来源一：连接中的变化

```text
pair
  ↓
pair.reviewRanges
  ↓
相对坐标转绝对坐标
  ↓
处理重叠连接
  ↓
#addCandidate
```

生成：

```js
{
  sourceStart,
  sourceEnd,

  comparison: {
    html,
    pdf,
    ...
  },

  pdfRange: {
    index,
    start,
    end
  }
}
```

#### 来源二：连接未覆盖范围

```text
按 HTML 坐标排列的 pairs
    ↓
connectionGaps
    ↓
检查缺口是否存在有效文字
    ↓
寻找前后 PDF 锚点
    ↓
markMissing
    ↓
#addCandidate
```

生成：

```js
{
  sourceStart,
  sourceEnd,
  comparison,
  missing: true
}
```

缺文的 `comparison` 内还可能有：

```js
anchor: {
  start,
  end,
  endBias
}
```

用于 PDF 侧绘制缺文位置，以及从 PDF 反向定位缺文。

---

### 5.2 重叠连接的处理

目前可能同时存在：

- 完整页组连接。
- 单页独立连接。
- 局部恢复连接。
- 重叠边界连接。

因此 `candidates()` 还要处理多个连接对同一段 HTML 给出不同结果的情况。

主要运算：

- 排序。
- 建立累计最大终点。
- 二分查找可能覆盖当前差异的其他连接。
- 检查其他连接是否提供了更可靠的等价映射。
- 排除重复候选。
- 保持候选按源码范围有序。

这部分的开销取决于连接数量以及连接重叠程度。

---

### 5.3 `#addCandidate()` 与 `candidateEntry()`

位置：

- [#addCandidate()](public/pdfdiff/pdf-connection.js#L644)
- [candidateEntry()](public/pdfdiff/pdf-connection.js#L111)

添加候选时会做：

1. 确定插入位置。
2. 检查前后候选重叠。
3. 写入 `comparison`。
4. 写入 `pdfRange` 或缺文标志。
5. 生成 `id`。
6. 生成 `pdfSource`。

例如：

```js
{
  id: "125:126",
  sourceStart: 125,
  sourceEnd: 126,

  comparison: {
    html: "o",
    pdf: "0"
  },

  pdfRange: {
    index: pdfIndex,
    start: 143,
    end: 144
  },

  pdfSource: {
    index: htmlIndex,
    start: 125,
    end: 126,
    marked: true,
    text: "o",
    difference: comparison,
    pdfRange
  }
}
```

`pdfSource` 是后续定位和高亮使用的入口数据。

虽然名字叫 `pdfSource`，它当中的 `index` 一般指向 HTML 索引。

---

## 六、字体差异的独立流程

字体差异依赖文字连接，但拥有独立的数据准备和候选生成过程。

```mermaid
flowchart TD
    A[HTML parse] --> B[formats]
    C[PDF getPage] --> D[readPageFonts]
    D --> E[PDF parts.font]

    F[文字连接 pairs] --> G[fontSpans]
    B --> G
    E --> G

    G --> H[原始字体差异范围]
    H --> I[fontCandidates]
    J[粗体、斜体开关] --> I
    K[文字缺文范围] --> I

    I --> L[字体审阅候选]
    L --> M[合并到 review 队列]
```

### 6.1 provider 读取 PDF 字体

位置：[indexFonts()](public/pdfdiff/pdf-review-provider.js#L590)。

主要步骤：

1. 等待 PDF 文字索引建立。
2. 调用 `source.connect()`。
3. 取得按目标位置排序的连接。
4. 跳过没有相关连接的 PDF 页面。
5. 调用 `readPageFonts()`。
6. 将获取的字体数据写入 PDF 页面 `parts`。
7. 更新 `fontVersion`。
8. 释放用于等待字体读取的 `pdfPage` 引用。

这里允许文字连接先完成，字体稍后发布。

---

### 6.2 connection 投影字体 `fontSpans()`

位置：[第 314 行](public/pdfdiff/pdf-connection.js#L314)。

主要流程：

```text
遍历 pairs
    ↓
取 PDF fontRuns
    ↓
遍历 pair.parts
    ↓
计算 PDF 字体范围对应的 HTML 范围
    ↓
和 HTML formats 比较
    ↓
生成 fontSpans
```

对于相同文字片段，可以直接按偏移对应。

对于变化文字片段，需要检查对应 PDF 区间内字体是否一致。

如果同一变化片段中存在互相冲突的字体状态，相应属性可能被设为 `null`，避免给出未经确认的字体判断。

生成结果大致为：

```js
{
  sourceStart,
  sourceEnd,

  font: {
    bold,
    italic
  },

  htmlFont,
  target
}
```

---

### 6.3 字体候选 `#fontCandidates()`

位置：[第 701 行附近](public/pdfdiff/pdf-connection.js#L701)。

将原始 `fontSpans` 转为实际审阅项。

主要运算：

- 根据粗体、斜体开关过滤。
- 排除重复范围。
- 排除与缺文重叠的范围。
- 尝试合并连续且格式一致的范围。
- 判断中间空白和标点是否允许合并。
- 保留 HTML 原有标签关系。
- 确定与文字候选的队列顺序。

因此：

```text
fontSpans 数量
    ≠
最终字体候选数量
```

---

## 七、审阅队列与批量替换分组

统一由 [reviewCandidates()](public/pdfdiff/pdf-connection.js#L685) 组织。

### 7.1 队列生成

输入：

```js
shared = {
  index,
  connections,
  items,
  missing,
  fontSpans
}
```

根据当前开关：

```js
text
fonts
```

生成：

```js
{
  index,
  shared,
  items,
  text,
  fonts,
  endsInQueue,
  differencesIn
}
```

其中最核心的三步：

```text
文字候选 + 字体候选
    ↓
按审阅位置排序
    ↓
按 pattern 分组
    ↓
建立选区查询辅助数据
```

文字与字体允许范围重叠，所以混合队列还需要 `endsInQueue` 保存累计最大终点，以支持后续范围查询。

---

### 7.2 普通候选分组 `pattern()`

位置：[第 270 行](public/pdfdiff/pdf-connection.js#L270)。

文字候选的分组依据主要包括：

```js
[
  false,
  [原文字, 替换文字],
  prefix,
  suffix
]
```

字体候选则主要包括：

```js
[
  true,
  [
    文字,
    原斜体,
    目标斜体,
    原粗体,
    目标粗体
  ],
  prefix,
  suffix
]
```

然后：

```js
Map.groupBy(items, item => this.pattern(item))
```

获得：

```js
group = {
  items: [...]
}
```

每个成员共享同一个 `group`。

寻找上下文时，还会考虑：

- 单词边界。
- HTML 标签边界。
- 单字符变化。
- 邻近标点。
- 缺文或无效范围不进行普通合并。

因此批量替换的范围由 pattern 和组成员决定。

---

### 7.3 `reviewItem()` 延迟生成编辑操作

位置：[第 261 行](public/pdfdiff/pdf-connection.js#L261)。

每个审阅项还会获得：

```js
options: [{
  id,
  range,
  get edits() {
    ...
  }
}]
```

实际 `candidateEdits()` 是延迟计算的，并缓存结果。

因此，生成几百上千个审阅候选，并不意味着立即对每一个候选执行完整的源码替换计算。

---

## 八、provider 层的主要数据流

文件为 [pdf-review-provider.js](public/pdfdiff/pdf-review-provider.js)。

provider 目前可以再分成四个部分：

| 部分 | 主要职责 |
|---|---|
| PDF 数据读取 | `readPageText`、`readPageFonts`、`layerFonts` |
| `PdfLocator` | 管理索引、获取审阅结果、定位及选区 |
| 审阅适配 | `reviewRequest`、`presentation`、`content`、`groupEdits` |
| 事件及界面衔接 | `onSources`、`openDifference`、`refreshReview` |

### 8.1 HTML 索引入口 `editorSourceIndex()`

位置：[第 410 行](public/pdfdiff/pdf-review-provider.js#L410)。

```text
DocumentModel
    ↓
parse()
    ↓
检查 parsed.pdfIndexes
    ↓
检查 PDF、version、sourcePageKey
    ↓
返回已有 HTML index
    或
创建新的 PdfConnections
    ↓
尝试 inherit(previous)
```

索引缓存实际保存在：

```js
parsed.pdfIndexes
```

以 PDF 文档对象为键。

---

### 8.2 PDF 页组入口 `indexDocument()`

位置：[第 539 行](public/pdfdiff/pdf-review-provider.js#L539)。

```text
PDF 文档 + 页码组
    ↓
检查 documents 缓存
    ↓
创建或复用异步 task
    ↓
逐页 getPage
    ↓
readPageText
    ↓
必要时比较普通顺序和分栏顺序
    ↓
拼接 raw、parts、breaks
    ↓
normalized
    ↓
发布页组索引
```

缓存结构为：

```js
documents: WeakMap<
  pdf,
  Map<pageKey, index>
>
```

#### 分栏顺序判断的额外运算

这里有一处比较值得注意。

当 PDF 存在普通顺序和分栏顺序两种候选时，会分别构造临时 PDF 目标：

```js
const target = new PdfConnections(source, {
  ...layout,
  sourcePages: [number]
});

source.connect(target);
```

然后遍历连接和 `parts`，统计能够匹配的 HTML 有效字符位置数量。

```js
matched = new Set()
```

选择覆盖更多有效文字的顺序。

所以 PDF 索引准备过程中，已经可能发生实际的 connection 和 diff 运算。

之后，最终页组仍然需要进行正式连接。

---

### 8.3 正式审阅入口 `reviewItems()`

位置：[第 297 行](public/pdfdiff/pdf-review-provider.js#L297)。

```text
reviewItems(context)
    ↓
prepareReview(context)
    ↓
检查 PDF、model、version、snapshot
    ↓
复用已有 request.snapshot
    或
等待 indexDocument / indexFonts
    ↓
再次检查上下文
    ↓
completeReview()
```

而 `completeReview()` 本身相当简单：

```js
const data = this.index.getDifferences([], {
  text: this.textEnabled,
  fonts: this.fontStyles
});
```

需要聚焦具体候选时，再根据 `candidateId` 找到对应 item。

因此正式审阅中的差异生成已经基本集中在 connection。

---

## 九、HTML → PDF 的正向选区流程

主要经过：

- [pdf-selection.js](public/pdfdiff/pdf-selection.js#L618)
- [findLocations()](public/pdfdiff/pdf-review-provider.js#L425)
- [range()](public/pdfdiff/pdf-connection.js#L552)
- [locateLayer()](public/pdfdiff/pdf-connection.js#L874)

```mermaid
flowchart TD
    A[HTML 编辑器选区] --> B[源码坐标转 raw 坐标]
    B --> C[生成 entry]
    C --> D[findLocations]

    D --> E{已有 pdfRange}
    E -->|有| F[直接使用 PDF 范围]
    E -->|无| G[getDifferences mappingOnly]

    G --> H{涉及缺文}
    H -->|是| I[使用 missing anchor]
    H -->|否| J[range 正向映射]

    J --> K[mapRange]
    F --> L[分解成页面位置]
    I --> L
    K --> L

    L --> M[locateLayer]
    M --> N[PDF DOM 高亮]
    N --> O[生成 notice]
```

### 9.1 `findLocations()` 的定位优先级

主要分为以下几种情况。

| 输入情况 | 定位方式 |
|---|---|
| 候选已有可靠 `pdfRange` | 直接取现成范围 |
| 已知缺文 | 使用 `comparison.anchor` |
| 拥有 HTML index 和选区范围 | 使用已有连接 `range()` |
| 只有一般搜索文字 | 使用 `search()` |
| 跨越多条不连续连接 | 必要时拆分为多个 fragment |

当存在完整页组和可见单页时，还需要在多个目标之间挑选可靠结果，并将页组范围拆成单页范围。

---

### 9.2 connection 的 `range()`

在单条 pair 的 `mapRange()` 之上，它还要处理：

- 已知单页是否属于完整页组。
- 是否存在一条覆盖整个选区的连接。
- 是否需要多条连接共同完成映射。
- 中间是否有未覆盖缺口。
- 是否包含不应该吸收的前缀。
- 映射结果是否为近似匹配。

最终返回：

```js
{
  start,
  end,
  connection,
  approximate
}
```

其中 `approximate` 还会结合两侧实际文字及 `significantText()` 判断。

---

### 9.3 PDF 文字层 `locateLayer()`

最后将 PDF 索引结果落实到实际可见文字层。

优先使用已经给定的页面范围。

必要时执行：

```js
index.range(this, ...)
```

或者针对没有连接索引的一般文字执行：

```js
this.search(...)
```

最终得到：

```js
{
  hits,
  focusHit
}
```

交给 selection 绘制具体高亮。

---

## 十、PDF → HTML 的反向选区流程

入口：

- [pdf-selection.js 第 478 行](public/pdfdiff/pdf-selection.js#L478)
- [locateSource()](public/pdfdiff/pdf-connection.js#L853)

```text
PDF 原生选区
    ↓
生成 chunks
    ↓
locateSource(chunks)
    ↓
getDifferences(mappingOnly)
    ↓
将各页坐标统一到页组坐标
    ↓
检查是否命中缺文 anchor
    ↓
range(..., reverse = true)
    ↓
HTML raw 范围
    ↓
HTML 源码范围
    ↓
编辑器定位、高亮、notice
```

PDF 选区通常可表示为：

```js
[
  {
    index: pageIndex,
    start,
    end
  }
]
```

跨页时有多个 chunk。

`locateSource()` 会额外处理：

- 单页与跨页坐标转换。
- 多页选中文字是否与页组文字一致。
- 是否落在已知缺文位置。
- 选区是否包含缺文及其附近的正常文字。
- 是否能得到可靠的 HTML 对应范围。

当映射失败时返回相应的无法可靠匹配提示。

正向和反向在核心字符映射上共用同一个：

```js
pair.mapRange(...)
```

通过 `reverse` 参数决定方向。

---

## 十一、默认差异高亮流程

这一条路径与用户主动选区相互独立，又共享同一套审阅数据。

主要入口为 [onSources()](public/pdfdiff/pdf-review-provider.js#L760)。

```text
PDF 或 HTML 状态更新
    ↓
prepareReview
    ↓
completeReview
    ↓
getDifferences
    ↓
获得 review.items
    ├── sourceDecorations
    │       ↓
    │   HTML 源码高亮
    │
    ├── suggestions
    │       ↓
    │   菜单、灯泡、Hover
    │
    └── showReviewPointer
            ↓
        PDF 侧默认差异高亮
```

PDF 侧默认高亮还要经过：

```text
candidate.pdfSource
    ↓
findLocations
    ↓
locateLayer
    ↓
绘制
```

由于文字候选一般已经带有 `pdfRange`，这条路径可以直接利用既有范围。

字体候选也会在 `candidateEntry()` 中尝试取得自己的 PDF 映射。

如果字体尚未准备完成，`onSources()` 会触发后台 `indexFonts()`，完成后再刷新。

---

## 十二、选区审阅流程

这是目前 provider 中业务运算最集中的部分。

核心位置为 [selectionReview()](public/pdfdiff/pdf-review-provider.js#L316)。

### 12.1 输入数据

主要输入是 selection 同步过程中产生的 `notice`：

```js
{
  source: {
    index,
    start,
    end
  },

  target: {
    index,
    start,
    end
  },

  html,
  pdf,
  missing,
  review
}
```

无论从 HTML 侧还是 PDF 侧发起，最后都会尽量统一成这一结构。

---

### 12.2 完整流程

```mermaid
flowchart TD
    A[notice] --> B[completeReview]
    B --> C[验证 source 和 HTML 内容]
    C --> D{已有可复用 review}
    D -->|是| E[直接返回]
    D -->|否| F[differencesIn]

    F --> G[收集文字差异]
    F --> H[收集字体差异]
    F --> I[检查缺文]

    G --> J[必要时扩展文字范围]
    H --> K[裁剪到实际选区]
    I --> L[保持原始选区并只读]

    J --> M[clippedChange]
    M --> N[确定 PDF 对应范围]
    K --> N
    L --> N

    N --> O[diffIndex.selection]
    O --> P[生成 selection item]

    P --> Q{是否可替换}
    Q -->|否| R[只读对照]
    Q -->|是| S[selectionReview: members]
    S --> T[合并字体分组]
    T --> U[选区批量替换组]
```

---

### 12.3 查找涉及的候选 `differencesIn()`

位置：[connection 第 80 行](public/pdfdiff/pdf-connection.js#L80)。

使用二分查找定位第一个可能相交的候选，然后向后遍历。

```js
for (const at of data.differencesIn(start, end)) {
  const item = items[at];
}
```

对于包含 `K` 个相关候选的普通选区，通常可理解为：

```text
O(log C + K)
```

`C` 为候选总数。存在大量重叠字体范围时，还会扫描额外候选。

---

### 12.4 各类范围处理规则

当前实现中，各类范围的处理方式不同。

| 类型 | 选区处理 |
|---|---|
| 等长文字变化 | 可以裁剪到实际选区 |
| 非等长文字变化且 PDF 有对应文字 | 必要时扩大到完整变化范围 |
| 删除类文字变化 | 可以按实际范围处理 |
| 字体差异 | 始终裁剪到实际选区 |
| OCR 缺文 | 保留原始选区，只读 |
| 无可审阅差异 | 显式查看时可显示只读对照 |

文字变化通过：

```js
clippedChange(item, start, end)
```

得到：

```js
{
  start,
  end,
  raw,
  pdf
}
```

这里的坐标已经是相对于选区的坐标。

`raw` 保留原始 PDF 文字，`pdf` 保存用于替换的文字，并处理特定断行连字符。

---

### 12.5 生成选区 comparison

根据具体情况确定目标范围：

- 单一候选完整对应选区时，优先使用其 `pdfRange`。
- 选区发生扩大时，通过 `index.range()` 重新取得对应范围。
- 页面局部范围必要时统一转换到完整页组范围。

然后：

```js
const comparison = new diffIndex(html, pdf)
  .selection(
    { index, start, end },
    target,
    changes,
    missing
  );
```

最终形成：

```js
{
  sourceStart,
  sourceEnd,

  selection: true,
  changes,
  textChanged,
  queueRange,

  comparison,
  fontRanges,
  missing,

  count,
  readOnly,
  showRaw,
  showAll,

  pdfRange
}
```

这是弹窗实际使用的选区审阅对象。

---

## 十三、选区批量替换流程

核心位置为 [selectionReview()](public/pdfdiff/pdf-review-provider.js#L382)。

根据选区内容分为三类。

### 13.1 没有文字变化

```js
if (!changes.length) members.push(selection);
```

之后由 provider 补入需要替换的字体分组。

### 13.2 单一文字候选

当选区完整对应单一变化时，优先复用原来的：

```js
single.group.items
```

如果只截取了该变化的一部分，则利用选区在原候选中的偏移，构造其他同组成员的对应范围。

无需重新全文搜索整个 pattern。

### 13.3 多处文字变化组成的选区

这一种会执行额外的全文查找。

例如选择：

```text
HTML   Das W0rt ist gvt
PDF    Das Wort ist gut
```

对应两个相对变化：

```js
[
  { start: 5, end: 6, raw: "o" },
  { start: 14, end: 15, raw: "u" }
]
```

运算流程：

```text
在 HTML raw 中寻找完整选区文字
    ↓
对每个出现位置调用 matchesChanges
    ↓
获取该范围内所有文字差异
    ↓
验证变化数量
    ↓
验证相对起止位置
    ↓
验证对应 PDF 文字
    ↓
加入选区组
```

所以多变化选区确实按照**整个选区共同构成的 pattern** 判断。

字体部分由 provider 单独处理：

```js
const formats = [
  ...new Set(
    fontRanges.map(range => range.group?.items ?? range)
  )
].flat();
```

完整字体范围可以共享原分组，裁剪后的字体范围仅保留实际选中部分。

最终：

```js
selection.group = {
  items: members,
  formats
}
```

---

## 十四、弹窗展示与差异点击

这一阶段主要回到 provider 和通用 replacement-review。

### 14.1 弹窗请求

主要入口：

```text
点击差异
选中文字
菜单查看 PDF
灯泡
Hover
逐项审阅
```

汇集到：

```text
reviewRequest
    ↓
prepareReview
    ↓
completeReview 或 selectionReview
    ↓
request.snapshot
    ↓
host.openForSelection
```

VS Code 原生 HTML 编辑侧还会走：

```js
host.showHover(...)
```

`request.snapshot` 保存当前审阅队列、选区及上下文，用于后续复用和验证。

---

### 14.2 `comparisonRows()`

位置：[第 59 行](public/pdfdiff/pdf-review-provider.js#L59)。

输入来自：

```js
item.comparison
item.pdfSource.difference
item.fontRanges
item.pdfRange
```

主要运算包括：

- 遍历 comparison 的 `parts`。
- 读取 HTML `formats`。
- 取得 PDF `fontRuns()`。
- 按变化、字体、样式边界切分。
- 给每个显示片段附上两侧定位范围。
- 标记粗体、斜体、上下标和变化状态。
- 缓存生成的 rows。

最终可理解为：

```js
{
  html: [
    {
      text,
      changed,
      bold,
      italic,
      source,
      target
    }
  ],

  pdf: [
    ...
  ]
}
```

这也是弹窗内点击某个差异能够定位双方具体位置的数据基础。

`rows` 缓存会结合 PDF `fontVersion` 判断是否仍然有效。

---

## 十五、实际替换流程

这里由三个模块共同完成。

```mermaid
flowchart TD
    A[点击替换] --> B[provider.replacement]
    B --> C[检查 index 和只读状态]
    C --> D[groupEdits]

    D --> E[文字 candidateEdits]
    D --> F[字体 fontEdits]

    E --> G[textEdits]
    G --> H[sourceSegments]

    F --> I[标签范围及格式修改]
    H --> J[mergeFontEdits]
    I --> J

    J --> K[DocumentModel.validateEdits]
    K --> L[计算下一审阅位置]
    L --> M[DocumentModel.applyEdits]
    M --> N[产生新文档快照]
```

### 15.1 文字替换

位置：

- [candidateEdits()](public/pdfdiff/pdf-connection.js#L254)
- [textEdits()](public/pdfdiff/pdf-connection.js#L236)
- [sourceSegments()](public/pdfdiff/pdf-connection.js#L222)

主要运算：

```text
HTML raw 范围
    ↓
通过 starts / ends 找到源码
    ↓
按标签及源码连续性拆成 segments
    ↓
对替换文字执行 HTML 转义
    ↓
生成 edits
```

生成：

```js
{
  start,
  end,
  text,
  expected
}
```

普通候选使用：

```js
comparison.pdf
```

选区复合候选则遍历：

```js
changes
```

分别生成修改，因此选区中原本相同的文字可以保留。

---

### 15.2 字体替换

位置：[fontEdits()](public/pdfdiff/pdf-connection.js#L148)。

主要涉及：

- 识别 HTML 原有格式。
- 确定需要改变的粗体、斜体属性。
- 确定受影响的标签范围。
- 处理已有标签的保留、拆分、移除及补充。
- 将多个字体范围转换成源码编辑。

相比普通文字替换，字体替换需要更多 HTML 结构方面的判断。

---

### 15.3 文字和字体重叠时的合并

位置：[mergeFontEdits()](public/pdfdiff/pdf-connection.js#L242)。

如果两类编辑不重叠：

```js
return edits.concat(formats);
```

如果发生重叠，则需要：

```text
先应用字体修改生成临时源码
    ↓
创建临时 DocumentModel
    ↓
重新 parse
    ↓
将原文字编辑重映射到新源码
    ↓
应用文字编辑
    ↓
changedRange 找出最终变化范围
    ↓
输出合并后的 edit
```

这是实际替换过程中一处明显较重的计算。

因为涉及完整源码生成、重新解析及坐标重映射。

---

### 15.4 批量替换及恢复位置

provider 中：

- [groupEdits()](public/pdfdiff/pdf-review-provider.js#L266)
- [replacement()](public/pdfdiff/pdf-review-provider.js#L392)

主要负责：

1. 获取整个分组成员的编辑。
2. 合并文字和字体编辑。
3. 缓存 `group.edits`。
4. 调用 `validateEdits()`。
5. 找到下一条尚未被本次替换覆盖的候选。
6. 计算修改后的恢复偏移。
7. 返回实际执行函数。

最终执行：

```js
documentModel.applyEdits(edits, { editor })
```

注意，通用 `replacement-review.js` 在绘制部分源码替换预览时，还会额外调用一次 `textDiff()`，用于比较源码修改前后的局部内容。

---

## 十六、编辑后的刷新及缓存机制

这是理解当前性能的另一个关键部分。

### 16.1 缓存分布

| 所属位置 | 缓存内容 |
|---|---|
| `DocumentModel.index` | HTML 解析结果 |
| `parsed.pdfIndexes` | 当前 HTML 快照对应的 PDF connection |
| `PdfLocator.documents` | PDF 文档及页组索引 |
| provider 页面 WeakMap | PDF 页面文字、版面、字体等 |
| `connections` | 每个 PDF 目标对应的连接 |
| `bySource / byTarget` | 两种排序后的连接 |
| `prepared` | 当前目标集合及连接汇总 |
| `prepared.differences` | 基础差异 |
| `prepared.review` | 当前审阅队列 |
| `diffIndex.#changes` | `reviewRanges` |
| `notice.review` | 当前选区审阅结果 |
| `item.rows` | 弹窗展示行 |
| `options.edits` | 单项源码编辑 |
| `group.edits` | 分组源码编辑 |
| `request.snapshot` | 弹窗会话结果 |

---

### 16.2 文字编辑后的流程

```text
HTML 源码变化
    ↓
DocumentModel 新快照
    ↓
重新 parse
    ↓
editorSourceIndex
    ↓
创建新 PdfConnections
    ↓
inherit(previous)
    ↓
比较 previous.raw 和 this.raw
```

当前 `inherit()` 非常简单：

[第 348 行](public/pdfdiff/pdf-connection.js#L348)

```js
inherit(previous) {
  if (previous.raw !== this.raw) return;

  for (const page of previous.prepared?.pages || [])
    this.connections.set(
      page,
      previous.connections.get(page)
    );
}
```

因此：

#### 仅修改 HTML 标签或字体

如果可见文字 `raw` 没有变化，而且 model、PDF、页组等条件一致：

- 可以继承原来的字符连接。
- 可以继续使用原来的 pair 路径。
- 根据新的 HTML 格式重新生成相关字体及审阅数据。

#### 修改可见文字

如果 `raw` 发生改变：

- 原来的连接不会继承。
- HTML 新索引需要重新建立连接。
- 已经读取的 PDF 文字及字体索引通常可以复用。
- 随后重新生成候选和审阅队列。

**当前没有对发生文字变化的旧 pair 进行局部增量迁移。**

---

### 16.3 字体异步到达后的流程

```text
PDF fontVersion 更新
    ↓
fontsCurrent 失效
    ↓
getDifferences
    ↓
复用已有文字 items
    ↓
重新建立字体差异数据
    ↓
重新组织 review
    ↓
刷新高亮和弹窗
```

字体发布时，原有文字候选及其锚点可以保留。

文字分组对于已经完成分组的候选也可以复用。

---

### 16.4 常见操作与重新运算范围

以下假设相应缓存仍有效，PDF 目标集合没有额外变化。

| 用户操作 | 字符对齐 | 文字候选 | 字体候选 | 审阅/展示 |
|---|---|---|---|---|
| 首次打开 PDF | 计算 | 计算 | 按需计算 | 计算 |
| HTML 选择一段文字 | 复用 | 复用 | 复用 | 生成选区结果 |
| PDF 选择一段文字 | 复用 | 复用 | 复用 | 生成选区结果 |
| 点击已有差异 | 复用 | 复用 | 复用 | 定位、展示 |
| 切换上一条/下一条 | 复用 | 复用 | 复用 | 更新展示 |
| 开关文字探测 | 复用 | 复用 | 视设置处理 | 重组队列 |
| 开关粗体、斜体 | 复用 | 复用 | 按需计算或过滤 | 重组队列 |
| PDF 字体加载完成 | 复用 | 复用 | 重新投影 | 重组队列 |
| 仅修改 HTML 格式 | 可继承 | 重新组织 | 重新计算 | 重建 |
| 修改 HTML 可见文字 | 重新计算 | 重新计算 | 重新投影 | 重建 |
| 更换 PDF 页组 | 重新准备 | 重新计算 | 重新准备 | 重建 |
| 出现新文字层 | 能对应页组时复用 | 可能重新汇总 | 可能刷新 | 更新 |

---

## 十七、目前各环节主要运算量汇总

为了便于后续分析性能，设：

| 符号 | 含义 |
|---|---|
| N | HTML 与 PDF 文字总规模 |
| D | 编辑距离 |
| P | 连接 pair 数量 |
| S | 所有 pair 内部 part 总数 |
| C | 文字及字体审阅候选数量 |
| F | 字体片段数量 |
| K | 当前选区涉及的候选数量 |
| M | 某一选区文字在全文中的出现次数 |

以下是根据代码结构做的运算规模分析，未进行实际耗时排名。

| 环节 | 主要运算 | 大致规模或影响因素 |
|---|---|---|
| HTML parse | 扫描源码、标签栈、生成字符索引 | 通常随源码长度线性增长 |
| PDF readPageText | PDF.js 提取、文字排列 | 页面及文字片段数量 |
| normalized | 正则、字形处理、建立坐标数组 | O(N) |
| 词级 diff | 波前搜索 | 与词数、词级编辑距离相关 |
| 字符级 diff | 波前搜索、回溯 | 通常按 O(ND) 估计 |
| project | 扫描路径及原始字符 | O(N + S) 量级 |
| passages | 采样、唯一性搜索、局部验证 | 与文字长度和重复度相关 |
| recoverPageGaps | 缺口搜索、短语匹配、局部 diff | 与缺口数量和未占用范围相关 |
| 连接排序 | `toSorted` | O(P log P) |
| 单 pair 映射 | 二分查找路径 | 通常 O(log S) 加边界处理 |
| 多 pair 映射 | 查找覆盖连接、合并范围 | 最坏需遍历 P 条连接 |
| reviewRanges | 遍历字符路径 | O(S) 量级 |
| candidates | 连接竞争、缺文、去重、排序插入 | 受 P、C 和重叠程度影响 |
| fontSpans | 字体范围与字符路径交叉投影 | 受 S、F 和字符扫描影响 |
| reviewCandidates | 排序、pattern、分组 | 通常包含 O(C log C) 排序 |
| differencesIn | 二分与局部扫描 | 通常 O(log C + K) |
| 多变化选区分组 | 全文查找及逐个验证 | 全文搜索加 M 次候选验证 |
| comparisonRows | 路径和字体切分 | 随选区长度、字体片段增长 |
| mergeFontEdits | 临时文档、重新解析、重映射 | 可能涉及完整源码 |
| 默认高亮 | 遍历候选、页面映射、DOM 绘制 | 候选数量及可见页面数量 |

---

## 十八、目前哪些地方会真正重复执行 diff

这一点可以单独拎出来。

### 18.1 会进行编辑距离或词级路径计算的地方

| 位置 | 原因 |
|---|---|
| provider `indexDocument()` | 比较不同 PDF 阅读顺序 |
| connection `remember()` | 正式建立文字连接 |
| connection `#passages()` | 验证相邻锚点间的内容 |
| connection `#alignPage()` | 判断行首、行尾扩展是否可靠 |
| connection `#recoverPageGaps()` | 恢复未连接文字 |
| connection `#fuzzyRanges()` | 一般搜索的模糊匹配 |
| diff `refine()` | 将词级路径细化为字符路径 |
| replacement-review 预览 | 比较编辑前后的局部源码 |

其中 `remember()` 里面还可能对失败路径中的子范围再次验证。

### 18.2 通常不需要重新执行 diff 的地方

- `mapRange()`
- `range()` 查询已有连接
- `reviewRanges` 缓存命中
- `differencesIn()`
- `fontSpans()`
- `reviewCandidates()`
- `selection()` 截取已有路径
- `comparisonRows()`
- 已有候选的 `pdfRange` 定位
- 普通审阅项切换

不过这些操作仍可能涉及大量遍历、字符串切片、范围判断、对象创建及 DOM 操作。

所以即使 diff 已经很快，也不能直接推断整个审阅流程同样很快。

---

## 十九、从当前职责分布看，几个值得关注的地方

以下是基于现有代码的结构判断，尚未提出具体改动。

### 19.1 connection 已经成为最主要的业务层

目前实际职责可以概括为：

| 功能 | diff | connection | provider |
|---|:---:|:---:|:---:|
| 规范化文字 | 主 | 调用 | 调用 |
| 编辑距离 | 主 | 调用 | 间接调用 |
| 词级、字符级对齐 | 主 | 决定范围 | 选择版面时调用 |
| 原始坐标恢复 | 主 | 调用 | |
| 确定连接范围 | | 主 | |
| 缺口恢复 | | 主 | |
| 单连接坐标投影 | 主 | 调用 | |
| 多连接坐标投影 | | 主 | 组织页面 |
| 缺文识别 | 路径内部 | 连接之间及汇总 | 消费 |
| 字体读取 | | | 主 |
| 字体差异计算 | | 主 | |
| 文字候选 | 基础范围 | 主 | 消费 |
| 普通候选分组 | | 主 | |
| 选区候选分组 | | 主 | 组织 |
| 选区范围确定 | | 辅助 | 主 |
| 实际源码编辑生成 | | 主 | 组合 |
| 审阅会话 | | | 主 |
| 高亮与展示 | | 提供数据 | 主 |

connection 目前已经同时管理了映射、候选、分组和编辑转换。后续再考虑职责调整时，需要注意避免继续扩大它的业务范围。

### 19.2 provider 中还有几块比较实质性的运算

尤其是：

- `selectionReview()` 的范围收集、扩展、裁剪、分组组合。
- `findLocations()` 的页面拆分、缺文判断和多目标选择。
- `comparisonRows()` 的字体及路径再次切分。
- `indexDocument()` 的版面顺序试算。
- `replacement()` 的队列恢复位置计算。

这些地方远比单纯调用 connection 复杂。

但其中不少判断依赖当前选区、异步状态、窗口、弹窗和显示需求，需要逐项判断是否能够提前确定。

### 19.3 当前路径中存在多个层次的范围转换

同一处变化可能依次表现为：

```text
diff part
    ↓
reviewRange
    ↓
candidate
    ↓
pdfSource / pdfRange
    ↓
notice
    ↓
selection comparison
    ↓
comparisonRows segment
    ↓
sourceSegments
    ↓
edit
```

其中有的步骤只是在已有对象上增加信息，有的步骤会重新创建范围对象或者重新遍历。

如果后续要精简实现，这条数据链值得重点逐字段检查。

### 19.4 性能分析最值得分开考察的五条路径

| 路径 | 重点观察 |
|---|---|
| 首次打开页组 | PDF 提取、版面试算、整组 diff、局部恢复 |
| 修改可见文字后刷新 | 整组重新连接、候选重新生成 |
| 普通双向选择 | 多连接遍历、范围转换、页面定位 |
| 大范围选区审阅 | 候选收集、全文 pattern 查找、字体切分 |
| 默认差异全量显示 | 全候选定位、字体投影、高亮绘制 |

尤其是前两条，直接受到整组对齐算法的影响；后三条更多取决于已有结果的查询和复用效率。

---

## 二十、总结

把当前整个系统压缩到最核心的数据关系，可以表示为：

```text
HTML source
    ↓ parse
HTML index ────────────────── PDF index
    │                            │
    └──────── connect ───────────┘
                  ↓
            diffIndex pair
                  ↓
                parts
                  │
        ┌─────────┼──────────┐
        ↓         ↓          ↓
     mapRange  reviewRanges  fontSpans
        ↓         ↓          ↓
     双向定位   文字及缺文    字体差异
                  └────┬─────┘
                       ↓
                 reviewCandidates
                       ↓
                 items + groups
                       │
           ┌───────────┼───────────┐
           ↓           ↓           ↓
        默认高亮     选区审阅     逐项审阅
                       │           │
                       └─────┬─────┘
                             ↓
                         groupEdits
                             ↓
                         applyEdits
                             ↓
                         新 HTML index
```

**当前整个架构最核心的计算成果是经过 `project()` 的 `diffIndex pair`。** 它既是两侧文字的对应关系，也是后续差异审阅、双向选区和字体投影的共同基础。

而 `getDifferences()` 是从这些基础计算成果进入实际审阅业务的统一入口。

如果接下来要继续分析精简和性能，我认为最有价值的是沿着 `pair → candidate → selection → edit` 这条链，逐个检查哪些数据已经存在、哪些数据被重新计算、哪些遍历可以避免，以及哪些数据确实必须等到用户选择后才能确定。

本次只做了源码梳理、两套文件一致性核对及一个实际 diff 路径验证，没有修改代码，也没有运行完整回归或性能基准测试。
