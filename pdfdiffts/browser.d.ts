import * as diff from './pdf-selection-diff.js';
import type { PdfConnections, documentIndex, shiftRanges } from './pdf-connection.js';

import type { PdfReviewContext } from './review-model.js';

interface ReviewHost {
  register(provider: Record<string, unknown>): () => void;
  invalidate(id: string, filter?: (context: PdfReviewContext) => boolean): void;
  refreshMenu(): void;
  isOpenFor(id: string, editor: object): boolean;
  openForSelection(id: string, editor: object, item: string, request: object): unknown;
  showNotice(options: object): unknown;
  showHover(...args: unknown[]): unknown;
  hoverContent(...args: unknown[]): unknown;
  bindSuggestions(...args: unknown[]): void;
}

interface ReviewHighlights {
  clearMarks(): void;
  dispose(): void;
  updateSource(editor: object, key: readonly unknown[], create: () => unknown): void;
  measureHighlights(page: HTMLElement, index: PdfConnections, hits: unknown[], focus: unknown):
    { notices: { box?: { x: number; y: number; h: number; caret?: boolean } }[] };
}

declare global {
  interface Window {
    PdfSelectionOptions?: { nativeEditor?: boolean };
    PdfSelectionDiff: typeof diff & Partial<{ PdfConnections: typeof PdfConnections; documentIndex: typeof documentIndex; shiftRanges: typeof shiftRanges }>;
    MewEditorCore: any;
    ReaderUI: any;
    PdfSelection: any;
    PdfReviewProvider: any;
    PdfReviewReady: Promise<unknown>;
    ReplacementReview: ReviewHost;
    ReviewHighlights: { create(options: { document: Document; classes: Record<string, string> }): ReviewHighlights };
    pdfjsLib: any;
  }
}
