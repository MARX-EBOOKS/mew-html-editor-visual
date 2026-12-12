import type { Differences, Edit, ReviewItem, ReviewOption, SourceEntry } from './model.js';
import type { PdfConnections } from './pdf-connection.js';

export type PdfReviewOptions = { wholeWords?: boolean };
export interface PdfReviewEnvironment {
  document?: Document;
  getPdf?(): PdfConnections['pdf'];
  getSourcePages?(): number[];
  getTargets?(): PdfConnections[];
  getSourceIndex?(): PdfConnections;
  getVisiblePages?(): { number: number; index: PdfConnections }[];
  isCurrent?(pdf: PdfConnections['pdf']): boolean;
  waitForIdle?(pdf: PdfConnections['pdf']): Promise<unknown>;
  onIndexed?(): void;
}
export interface PdfReviewContext {
  editor?: any;
  model?: any;
  documentModel?: any;
  snapshot?: { source?: string; version?: number };
  pdf?: PdfConnections['pdf'];
  source?: string;
  version?: number;
  signal?: AbortSignal;
  priority?: { offset: number };
  onProgress?(data: PdfReviewData): unknown;
  request?: any;
}
export interface PdfReviewGroup {
  index: PdfConnections;
  items: ReviewItem[];
  entries: SourceEntry[];
  edits: Edit[];
}
export interface PdfReviewData extends Partial<PdfReviewGroup> {
  model?: object;
  enabled?: boolean;
  fontKey?: string;
  shared?: Differences;
  partial?: boolean;
  plans?: ReviewOption[];
  item?: ReviewItem;
  selection?: ReviewItem;
}
