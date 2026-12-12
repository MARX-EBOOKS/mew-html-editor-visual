import type { diffIndex } from './pdf-selection-diff.js';
import type { PdfConnections } from './pdf-connection.js';

export interface Range {
  start: number;
  end: number;
  endBias?: boolean;
}

export interface TextView {
  text: string;
  starts: number[];
  ends: number[];
}

export interface Match extends Range {
  approximate?: boolean;
  distance?: number;
  score?: number;
  connection?: diffIndex;
}

export interface MatchOptions {
  anchors?: boolean;
  fuzzy?: boolean;
  before?: string;
  after?: string;
  wholeWords?: boolean;
  best?: boolean;
  limit?: number;
  contextual?: boolean;
}

export interface TextSearch {
  normalized: TextView;
  options?: { wholeWords?: boolean };
}

export interface Change {
  start: number;
  oldEnd: number;
  newEnd: number;
}

export interface DiffUpdate {
  start: number;
  newEnd: number;
  previous?: DetailedDiff;
}

export interface DiffPart extends Range {
  html: string;
  pdf: string;
  changed: boolean;
}

export type DetailedDiff = diffIndex & { distance: number; parts: diffIndex[] };
export interface Distance {
  distance: number;
  parts?: undefined;
}

export interface Comparison {
  html: string;
  pdf: string;
  comparisonDiff?: DetailedDiff;
  source?: IndexedRange;
  missing?: boolean;
  selection?: boolean;
  fonts?: FontStyle[];
  anchor?: Range;
}

export interface IndexedRange extends Range {
  index: PdfConnections;
}

export interface SourceEntry extends Range {
  index?: PdfConnections;
  marked?: boolean;
  text: string;
  before: string;
  after: string;
  range?: Range;
  pdfRange?: IndexedRange;
  difference?: Comparison;
  originalEntry?: SourceEntry;
}

export type FontKey = 'italic' | 'bold';

export interface FontStyle {
  name: string;
  italic: boolean | null;
  bold: boolean | null;
  reason?: string;
  declaredBold?: boolean;
  declaredItalic?: boolean;
  scanBoldRatio?: number;
}

export interface HtmlTag extends Range {
  name: string;
  open: string;
  openEnd: number;
  closeStart?: number;
  closeEnd?: number;
  closing?: string;
  rawStart?: number;
  rawEnd?: number;
  fontCloseStart?: number;
  italic?: boolean;
  bold?: boolean;
}

export interface HtmlStyle extends FontStyle {
  tags?: HtmlTag[];
  definition?: HtmlTag;
}

export interface PdfTextItem {
  str: string;
  width: number;
  height: number;
  transform: number[];
  fontName: string;
  hasEOL: boolean;
}

export interface PagePart extends Range {
  item?: PdfTextItem;
  font?: FontStyle;
}

export interface PageText {
  raw: string;
  parts: PagePart[];
  breaks: number[];
  horizontal: boolean;
}

export interface PageRange extends Range {
  number?: number;
  parts?: PagePart[];
  breaks?: number[];
  horizontal?: boolean;
  columnText?: PageText;
  fontTask?: Promise<void>;
}

export interface Edit extends Range {
  text: string;
  expected?: string;
}

export interface ReviewOption {
  id: string;
  label?: string;
  title?: string;
  range?: Range;
  edits: Edit[];
}

export interface SourceRange {
  sourceStart: number;
  sourceEnd: number;
}

export interface FontSpan extends SourceRange {
  font: FontStyle;
}

export interface ReviewItem extends SourceRange {
  id?: string;
  text?: string;
  reviewStart?: number;
  comparison?: Comparison;
  missing?: boolean;
  selection?: boolean;
  font?: FontStyle;
  htmlFont?: FontStyle;
  formats?: { font: FontStyle; htmlFont: FontStyle }[];
  pdfSource?: SourceEntry;
  pdfRange?: IndexedRange;
  options?: ReviewOption[];
  queueRange?: [number, number];
  range?: unknown;
  previewDecorations?: unknown[];
}

export interface MissingRange extends SourceRange {
  resolved?: boolean;
  anchor?: Range;
}

export type ReviewItems = ReviewItem[] & { missingRanges?: MissingRange[] & { index?: PdfConnections } };

export interface Differences {
  index: PdfConnections;
  connections: readonly diffIndex[];
  items: ReviewItems;
  fontSpans: FontSpan[];
}

export interface FontContext {
  parts?: PagePart[];
  pages?: PageRange[];
  fontVersion?: number;
}

export interface ConnectionState {
  ranges?: diffIndex[];
  preparedRanges?: readonly diffIndex[];
  scope?: Range;
  prepared?: boolean;
}

export interface PreparedConnections {
  pdf: object;
  full?: PdfConnections;
  pages: PdfConnections[];
  connections: (readonly diffIndex[])[];
  pairs: readonly diffIndex[];
  differences?: Differences;
  fonts?: FontContext[];
}
