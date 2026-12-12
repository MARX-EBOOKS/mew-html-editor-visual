import { diffIndex, mapDiffRange, forwardRangeKeys, reverseRangeKeys } from './diff-range.js';
import { textDiff, localTextDiff, changedRange, comparisonIndex, ready } from './text-diff.js';
import { normalized, lowerBound, significantText } from './text-normalization.js';
import { extendPageRange, findMatches } from './text-match.js';

const fontKeys = ['italic', 'bold'] as const;
window.PdfSelectionDiff = { diffIndex, fontKeys, mapDiffRange, forwardRangeKeys, reverseRangeKeys, textDiff, localTextDiff, changedRange, normalized, lowerBound, significantText, extendPageRange, comparisonIndex, findMatches, ready };
export { diffIndex, fontKeys, mapDiffRange, forwardRangeKeys, reverseRangeKeys, textDiff, localTextDiff, changedRange, normalized, lowerBound, significantText, extendPageRange, comparisonIndex, findMatches, ready };
