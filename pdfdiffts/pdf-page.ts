import type { FontStyle, PageText, PdfTextItem } from './model.js';

interface PdfPage {
  getTextContent(): Promise<{ items: (PdfTextItem | { type: string })[] }>;
  getOperatorList?(): Promise<{ fnArray: number[]; argsArray: any[][] }>;
  commonObjs?: { has(id: string): boolean; get(id: string): FontStyle & { black?: boolean } };
}

type PdfPageRow = { item: PdfTextItem; height: number; x: number; end: number; y: number; text: string; wide: boolean; word: boolean };
function pdfFontStyle(font, fallback = '', css: { fontStyle?: string; fontWeight?: string } = {}): FontStyle {
  const name = font?.name || fallback;
  // Tesseract placeholder flags do not describe the recognized text.
  if (/glyphlessfont/i.test(name)) return { name, italic: null, bold: null,
    reason: 'GlyphLessFont 占位字体未保留 OCR 粗斜体信息' };
  const italic = /italic|oblique/i.test(css.fontStyle || '')
    || (typeof font?.italic === 'boolean' ? font.italic : /italic|oblique|kursiv/i.test(name) ? true : null);
  const bold = /bold/i.test(css.fontWeight || '') || Number(css.fontWeight) >= 600 || font?.black === true
    || (typeof font?.bold === 'boolean' ? font.bold : /bold|black|heavy|demi|semibold|fett/i.test(name) ? true : null);
  return { name, italic, bold };
}
function pdfTextBaseline(item) {
  const [a, b, , , x, y] = item.transform; // Compare baselines at the same horizontal origin on tilted scans.
  return y - (a ? x * b / a : 0);
}
// Start with continuous gutters, then look for short columns between vertical gaps.
function columnPassages(items: PdfPageRow[]) {
  const rows: (Pick<PdfPageRow, "x" | "y" | "end" | "height"> & Partial<PdfPageRow>)[] = items.filter(row => row.text && row.height).sort((a, b) => b.y - a.y);
  if (rows.length < 2) return [items];
  const gutters = new Set(rows.map(({ x, height }) => Math.floor(x - height * .5)));
  rows.push({ x: NaN, y: -Infinity, end: NaN, height: 1 });
  let gutter = findGutter(false);
  if (!gutter && rows.length >= 4) {
    for (let i = rows.length - 2; i > 0; i--) {
      const upper = rows[i - 1], lower = rows[i];
      if (upper.y - lower.y > 1.8 * Math.max(upper.height, lower.height))
        rows.splice(i, 0, { x: NaN, y: (upper.y + lower.y) / 2, end: NaN, height: 1 });
    }
    gutter = findGutter(true);
  }
  if (!gutter) return [items];
  const passages = [[], [], [], []];
  for (const row of items)
    passages[row.y >= gutter.top ? 0 : row.y <= gutter.bottom ? 3 : row.x < gutter.x ? 1 : 2].push(row);
  return passages[1].length && passages[2].length ? passages.flatMap(part => part.length ? columnPassages(part) : []) : [items];

  function findGutter(local) {
    let gutter, score = 0;
    const countLines = values => new Set(values.map(({ y }) => Math.round(y / 3))).size;
    const beside = (side, other) => countLines(side.filter(({ y, height }) =>
      y <= other[0].y + height * 2 && y >= other.at(-1).y - height * 2));
    for (const x of gutters) {
      let left = [], right = [], top = Infinity;
      for (const row of rows) {
        const margin = row.height * .35;
        const side = row.end <= x + margin && row.x < x ? left : row.x >= x - margin && row.end > x ? right : null;
        if (side) { side.push(row); continue; }
        const count = left.length > score && right.length > score && left.some(line => line.wide) && right.some(line => line.wide)
          ? Math.min(beside(left, right), beside(right, left)) : 0;
        if (count > score) {
          const height = Math.max(left[0].height, right[0].height);
          const starts = countLines(right.filter(line => line.x < x + height * 1.25));
          const tall = count >= 6 && starts >= 3;
          const gap = tall ? 0 : right.reduce((edge, line) => Math.min(edge, line.x), Infinity)
            - left.reduce((edge, line) => Math.max(edge, line.end), -Infinity);
          const aligned = gap < height * 2.5 ? 0 : countLines(left.filter(a => a.word
            && right.some(b => b.word && Math.abs(a.y - b.y) <= height * .5)));
          if (tall || aligned >= 2 && starts >= 2 || aligned === 1 && gap >= height * 4
            && (local || Math.max(left[0].y, right[0].y) - Math.min(left.at(-1).y, right.at(-1).y) <= height * .5)) {
            gutter = { x, top, bottom: row.y };
            score = count;
          }
        }
        left = []; right = []; top = row.y;
      }
    }
    return gutter;
  }
}
class PdfPageData {
  private static readonly pages = new WeakMap<PdfPage, PdfPageData>();
  private text?: Promise<PageText>;
  private fonts?: Promise<Map<string, FontStyle>>;
  private items: PdfTextItem[];
  private layer?: { fonts?: Map<string, FontStyle>; text?: PageText };
  columnText?(): PageText;

  private constructor(private readonly page: PdfPage) {}

  static for(page: PdfPage) {
    const cached = this.pages.get(page);
    if (cached) return cached;
    const data = new PdfPageData(page);
    this.pages.set(page, data);
    return data;
  }

  readText(): Promise<PageText> {
    return this.text ||= Promise.resolve().then(() => this.page.getTextContent()).then(content => {
      const items: PdfPageRow[] = [];
      this.items = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str?.length) continue;
        const { height, width, str, transform: [, , , , x] } = item;
        this.items.push(item);
        items.push({ item, height, x, end: x + width, y: pdfTextBaseline(item),
          text: str.trim(), wide: width >= height * 4, word: /\p{L}{2}/u.test(str) });
      }
      const sorted = [...items].sort((a, b) => Math.round((b.y - a.y) / Math.max(a.height, b.height)) || a.x - b.x);
      const misaligned = sorted.some((row, i) => i && row.x < sorted[i - 1].x
        && Math.abs(row.y - sorted[i - 1].y) <= Math.max(row.height, sorted[i - 1].height) * .75);
      const rows = misaligned ? items : sorted;
      let columns;
      this.columnText = () => {
        if (columns === undefined) columns = assemble(columnPassages(rows), true);
        return columns;
      };
      return assemble([rows]);
      function assemble(passages: PdfPageRow[][], columnOnly = false): PageText {
        const horizontal = passages.length > 1;
        if (columnOnly && !horizontal) return null;
        let raw = '', previous, line;
        const parts = [], breaks = [];
        for (const passage of passages) for (const [i, row] of passage.entries()) {
          if (!i && parts.length) {
            if (!raw.endsWith('\n')) raw += '\n';
            breaks.push(raw.length);
            previous = line = undefined;
          }
          const { item, y, height: size } = row;
          if (previous && !raw.endsWith('\n')) {
            const height = Math.max(size, previous.height);
            if (Math.abs(y - previous.y) > height * (misaligned ? .75 : .5)) raw += '\n';
            else if (row.x - previous.x - previous.item.width > height * .08) raw += ' ';
          }
          if (size && row.word) {
            const gap = line && y - line.y, height = Math.max(line?.height ?? 0, size);
            const start = gap < -height * 1.8 ? raw.lastIndexOf('\n') + 1 : 0;
            if (start > (breaks.at(-1) ?? 0)) breaks.push(start);
            if (!line || Math.abs(gap) > height * .6 || size > line.height) line = row;
          }
          parts.push({ start: raw.length, end: raw.length + item.str.length, item });
          raw += item.str + (item.hasEOL ? '\n' : '');
          previous = row;
        }
        return { ...content, raw, parts, breaks, horizontal };
      }
    }).catch(error => { delete this.text; throw error; });
  }

  readFonts() {
    const { page } = this;
    return this.fonts ||= this.readText().then(async ({ parts }) => {
      const ops = window.pdfjsLib?.OPS || { save: 10, restore: 11, setFont: 37, setTextRenderingMode: 38,
        showText: 44, showSpacedText: 45, nextLineShowText: 46, nextLineSetSpacingShowText: 47 };
      const textOps = new Set([ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText]);
      const invisibleFonts = new Set<string>(), stack: [string, number][] = [];
      let fontId: string | null = null, mode = 0, failed = false;
      try {
        const list = await page.getOperatorList?.();
        for (const [i, fn] of (list?.fnArray || []).entries()) {
          if (fn === ops.save) stack.push([fontId, mode]);
          else if (fn === ops.restore && stack.length) [fontId, mode] = stack.pop();
          else if (fn === ops.setFont) fontId = list.argsArray[i][0];
          else if (fn === ops.setTextRenderingMode) mode = list.argsArray[i][0];
          else if ((mode & 3) === 3 && textOps.has(fn)) invisibleFonts.add(fontId);
        }
      } catch { failed = true; }
      const counts = new Map<string, number>();
      for (const { item } of parts) counts.set(item.fontName, (counts.get(item.fontName) ?? 0) + item.str.replace(/\s/g, '').length);
      const fonts = new Map<string, FontStyle>();
      let letters = 0, boldLetters = 0, italic = true;
      for (const [id, count] of counts) {
        const style = pdfFontStyle(id && page.commonObjs?.has(id) ? page.commonObjs.get(id) : null, id || '');
        if (failed) Object.assign(style, { bold: null, italic: null, reason: '字体读取失败' });
        // Invisible OCR retains declarations, not scan-derived style evidence.
        else if (invisibleFonts.has(id)) Object.assign(style,
          { declaredBold: style.bold, declaredItalic: style.italic, reason: style.reason || 'OCR 字体' });
        fonts.set(id, style);
        if (!count) continue;
        letters += count;
        if (style.bold === true) boldLetters += count;
        italic &&= style.italic === true;
      }
      const reasons = { bold: boldLetters / letters >= .8 && (boldLetters < letters ? '大部分文字声明为粗体' : '均为粗体'),
        italic: italic && '均为斜体' };
      for (const [id, font] of fonts) for (const key of ['bold', 'italic'] as const) if (counts.get(id) && reasons[key] && font[key] === true) {
        if (key === 'bold') font.declaredBold = true;
        font[key] = null;
        font.reason = font.reason ? `${font.reason}：${reasons[key]}` : reasons[key];
      }
      return fonts;
    }).catch(error => { delete this.fonts; throw error; });
  }

  static layerFonts(view, layer, refresh) {
    const page = view?.pdfPage, cached = page && PdfPageData.for(page);
    if (page?.getTextContent && !cached.layer) {
      const layer = cached.layer = {};
      cached.readFonts().then(async fonts => {
        Object.assign(layer, { fonts, text: await cached.text });
        refresh();
      }).catch(() => { delete cached.layer; });
    }
    const data = cached?.layer, items = data?.text ? cached.items : [];
    const spans = Array.from<HTMLElement>(view?._textHighlighter?.textDivs || layer.querySelectorAll('span[role="presentation"]'))
      .filter(span => span.textContent);
    const names = spans.length === items.length && spans.every((span, i) => span.textContent === items[i].str)
      ? new Map(spans.map((span, i) => [span, items[i]])) : new Map();
    return Object.assign(element => data?.fonts?.get(names.get(element)?.fontName), { items: names, text: data?.text });
  }
}

export { PdfPageData, pdfFontStyle, pdfTextBaseline };
