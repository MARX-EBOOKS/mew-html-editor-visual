import type { Comparison, FontKey, FontStyle, ReviewItem } from './model.js';
import type { PdfConnections } from './pdf-connection.js';
import type { diffIndex } from './pdf-selection-diff.js';

const fontKeys = ['italic', 'bold'] as const;
const reviewIds = ['pdf-ocr', 'pdf-font', 'pdf-bold'];

function sourceDecorations(index: PdfConnections, items: ReviewItem[] = [], fonts: boolean | readonly FontKey[] = true, text = true, hover?, documentModel?, highlighted = true) {
  return items.flatMap(item => {
    if (!(item.font ? fonts : text)) return [];
    const font = !item.comparison, html = item.comparison?.html.trim();
    const start = !font && !html && /^\s/u.test(item.comparison.pdf) ? item.sourceEnd : item.sourceStart;
    const edits = !font && !item.selection && start === item.sourceStart && (html || item.comparison.pdf.trim()) && item.options?.[0]?.edits;
    const segments = edits?.length ? edits : index.sourceSegments(start, item.sourceEnd, font);
    const collapsed = !font && segments.every(segment => segment.start === segment.end);
    const options: { description: string; stickiness: number; hoverMessage: unknown; inlineClassName?: string; showIfCollapsed?: boolean; before?: { content: string; inlineClassName: string; inlineClassNameAffectsLetterSpacing: boolean } } = { description: font ? 'PDF font difference' : 'PDF OCR text difference', stickiness: 1, hoverMessage: hover?.(item),
      inlineClassName: !highlighted ? '' : collapsed ? undefined : font ? 'mew-font-diff-text' : 'mew-ocr-diff-text' };
    if (collapsed) options.showIfCollapsed = true;
    if (!highlighted || collapsed) options.before = highlighted
      ? { content: '\u200b', inlineClassName: 'mew-ocr-diff-insert', inlineClassNameAffectsLetterSpacing: true } : undefined;
    return segments.map(({ start, end }) => ({ range: documentModel.rangeAt(start, end), options, reviewItem: item }));
  }).sort((a, b) => size(a.range) - size(b.range));
  function size({ startLineNumber, startColumn, endLineNumber, endColumn }) {
    return documentModel.model.getOffsetAt({ lineNumber: endLineNumber, column: endColumn })
      - documentModel.model.getOffsetAt({ lineNumber: startLineNumber, column: startColumn });
  }
}
function sourceHover(item, model, command) {
  const request = { model: model.uri?.toString(), version: model.getVersionId?.(), id: item.id };
  const link = (label, data) => `[${label}](command:${command}?${encodeURIComponent(JSON.stringify([data]))})`;
  const text = side => {
    if (item.font) return fontSummary(item.formats, side === 'html' ? 'htmlFont' : 'font');
    const value = item.comparison[side];
    return JSON.stringify(value.trim() ? value : '').replace(/[\\`*_{}\[\]()#+.!<>|~-]/g, '\\$&');
  };
  const pdf = command ? link('PDF:', request) : 'PDF:';
  const save = command && !item.missing ? `\n\n${link('替换&保存', { ...request, save: true })}` : '';
  return { value: (item.missing ? `${pdf} PDF OCR 缺少相关文字。` : `HTML: ${text('html')}\n\n${pdf} ${text('pdf')}`) + save,
    isTrusted: command ? { enabledCommands: [command] } : false };
}
function fontSummary(runs: { font: FontStyle; htmlFont: FontStyle }[], field?: 'font' | 'htmlFont') {
  const labels = { italic: '斜体', bold: '粗体' };
  const states = fontKeys.map(key => [key, labels[key], new Set<string | boolean>()] as const), reasons = new Set();
  for (const value of runs) {
    const run = value[field || 'font'];
    if (field && run.reason) reasons.add(run.reason);
    for (const [key, label, values] of states) {
      if (field) values.add(run[key]);
      else if (typeof run[key] === 'boolean' && run[key] !== value.htmlFont[key])
        values.add(`${label}不一致（HTML ${value.htmlFont[key] ? '是' : '否'} / PDF ${run[key] ? '是' : '否'}${key === 'bold' && run.scanBoldRatio ? '，扫描估计' : ''}）`);
    }
  }
  return states.map(([, label, values]) => field ? `${label}：${!values.size || values.has(null) ? '未知' : values.size > 1 ? '混合' : values.has(true) ? '是' : '否'}` : [...values].join('；')).filter(Boolean).join('；')
    + (reasons.size ? `（${[...reasons].join('；')}）` : '');
}
function comparisonRows(value: Comparison, compact = true, missing = value?.missing, full = value?.selection === true) {
  if (typeof value?.html !== 'string' || typeof value?.pdf !== 'string') return [];
  const change = full ? 'changed' : 'inconsistent', key = 1 + 2 * Number(!!missing) + 4 * Number(!!full);
  const diff = window.PdfSelectionDiff.comparisonIndex(value);
  // Expanded rows carry live source indices and offsets; only compact rows are reusable.
  const rows = compact && (diff.rows ||= []);
  if (rows?.[key]) return rows[key];
  let parts: (Pick<diffIndex, 'html' | 'pdf' | 'changed'> & Partial<Pick<diffIndex, 'start' | 'end' | 'inconsistent'>>)[] = diff.parts;
  const first = compact ? parts.findIndex(part => part[change]) : -1;
  if (first >= 0) {
    parts = parts.slice(first, parts.findLastIndex(part => part[change]) + 1);
    const { start } = parts[0], { end } = parts.at(-1);
    const context = text => ({ html: text, pdf: text, changed: false });
    if (start) parts.unshift(context((start > 45 ? '…' : '') + value.html.slice(Math.max(0, start - 45), start)));
    if (end < value.html.length) parts.push(context(value.html.slice(end, end + 45) + (value.html.length - end > 45 ? '…' : '')));
  }
  const sides: ('html' | 'pdf')[] = missing && !value.pdf.trim() ? ['html'] : ['html', 'pdf'], source = !compact && value.source;
  const result = sides.map(side => ({ label: side.toUpperCase(), parts: parts.map(part => ({
    ...part, changed: !!part[change] && !missing,
    text: part[change] && !part[side].trim() && part[side === 'html' ? 'pdf' : 'html'].trim() ? '' : part[side],
    source: source ? { index: source.index, start: source.start + part.start, end: source.start + part.end } : undefined
  })) }));
  return rows ? rows[key] = result : result;
}

export { sourceDecorations, sourceHover, fontSummary, comparisonRows, fontKeys, reviewIds };
