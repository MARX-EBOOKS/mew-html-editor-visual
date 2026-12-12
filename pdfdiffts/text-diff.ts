import type { Comparison, DetailedDiff, DiffUpdate, Distance } from './model.js';
import { diffIndex } from './diff-range.js';
import { hasLetterOrNumber } from './text-normalization.js';

interface MonacoRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

interface DiffComputer {
  computeDiff(original: string[], modified: string[], options: {
    ignoreTrimWhitespace: boolean;
    maxComputationTimeMs: number;
    computeMoves: boolean;
    extendToSubwords: boolean;
  }): {
    hitTimeout: boolean;
    changes: { innerChanges?: { originalRange: MonacoRange; modifiedRange: MonacoRange }[] }[];
  };
}

let diffComputer: DiffComputer | null = null;

function textDiff(left: string, right: string, details: true, limit?: number, condense?: boolean, update?: DiffUpdate): DetailedDiff;
function textDiff(left: string, right: string, details?: false, limit?: number, condense?: boolean, update?: DiffUpdate): Distance;
function textDiff(left: string, right: string, details = false, limit = Infinity, condense = false, update?: DiffUpdate): DetailedDiff | Distance {
  // A bounded match cannot span more extra characters than its edit limit.
  if (left === right || Number.isFinite(limit) && Math.abs(left.length - right.length) > limit && Math.abs(Array.from(left).length - Array.from(right).length) > limit) {
    const distance = left === right ? 0 : limit + 1;
    if (!details) return { distance, parts: undefined };
    return Object.assign(new diffIndex(left, right), {
      distance, parts: left || right ? [new diffIndex(left, right)] : []
    });
  }
  // Connections condense word runs before the same character refinement used by selections.
  if (condense || !diffComputer || !details && Number.isFinite(limit))
    return localTextDiff(left, right, details, condense ? limit : details ? Math.min(limit, 128) : limit, undefined, true, update);
  const fallback = details ? localTextDiff(left, right, true, 128) : null;
  if (fallback?.distance <= 128) return fallback;
  try {
    const linesA = left.split("\n"), linesB = right.split("\n");
    const alignment = diffComputer.computeDiff(linesA, linesB, {
      ignoreTrimWhitespace: false, maxComputationTimeMs: 1000,
      computeMoves: false, extendToSubwords: false
    });
    if (alignment.hitTimeout) throw new Error("Monaco diff timed out");
    const offsets = (lines: string[]) => {
      const starts = [0];
      for (let i = 0; i < lines.length - 1; i++) starts.push(starts[i] + lines[i].length + 1);
      return (range: MonacoRange) => [starts[range.startLineNumber - 1] + range.startColumn - 1,
        starts[range.endLineNumber - 1] + range.endColumn - 1];
    };
    const offsetA = offsets(linesA), offsetB = offsets(linesB);
    const diff: DetailedDiff | Distance = details
      ? Object.assign(new diffIndex(left, right), { distance: 0, parts: [] }) : { distance: 0, parts: undefined };
    let a = 0, b = 0;
    for (const change of alignment.changes) {
      if (!change.innerChanges?.length) throw new Error("Missing Monaco character ranges");
      for (const { originalRange: x, modifiedRange: y } of change.innerChanges) {
        const [startA, endA] = offsetA(x), [startB, endB] = offsetB(y);
        if (![startA, endA, startB, endB].every(Number.isInteger) || startA < a || startB < b
          || endA < startA || endB < startB || endA > left.length || endB > right.length
          || left.slice(a, startA) !== right.slice(b, startB)) throw new Error("Invalid Monaco ranges");
        const html = left.slice(startA, endA), pdf = right.slice(startB, endB);
        // Refine each hunk even when the whole passage exceeds the edit budget.
        const refined = details ? localTextDiff(html, pdf, true, 128) : null;
        diff.distance += refined?.distance <= 128 ? refined.distance : Math.max([...html].length, [...pdf].length);
        if (diff instanceof diffIndex) {
          diff.appendPart(left.slice(a, startA), right.slice(b, startB), false);
          diff.appendParts(refined.parts);
        }
        a = endA; b = endB;
      }
    }
    if (left.slice(a) !== right.slice(b)) throw new Error("Incomplete Monaco ranges");
    if (diff instanceof diffIndex) diff.appendPart(left.slice(a), right.slice(b), false);
    return diff;
  } catch { /* Retry Monaco on the next comparison. */ }
  return fallback && limit >= 128 ? fallback : localTextDiff(left, right, details, limit);
}
const mixedWhitespace = (left, right) => !!left && !!right
  && /\s/u.test(left) !== /\s/u.test(right) && hasLetterOrNumber.test(left + right);
// Detailed unbounded text uses word alignment; bounded/token checks use the edit wavefront.
function localTextDiff(left: string | string[], right: string | string[], details: true, limit?: number,
  equal?: (a: string, b: string) => boolean, substitutions?: boolean, update?: DiffUpdate): DetailedDiff;
function localTextDiff(left: string | string[], right: string | string[], details?: boolean, limit?: number,
  equal?: (a: string, b: string) => boolean, substitutions?: boolean, update?: DiffUpdate): DetailedDiff | Distance;
function localTextDiff(left: string | string[], right: string | string[], details = false, limit = Infinity,
  equal = (a: string, b: string) => a === b, substitutions = true, update?: DiffUpdate): DetailedDiff | Distance {
  const wordwise = details && typeof left === 'string' && !Number.isFinite(limit);
  const words = (text: string) => text.match(/[\p{L}\p{N}]+(?:[-\u2010\u2011][\p{L}\p{N}]+)*\s*|[^\s]\s*|\s+/gu) || [];
  const units = (text: string | string[]) => Array.isArray(text) ? text : wordwise ? words(text) : [...text];
  const originalA = units(left), originalB = units(right);
  if (wordwise) {
    limit = 1024;
    equal = (a, b) => a.trimEnd() === b.trimEnd() || /^[.,\s]+$/u.test(a + b)
      || /^\d+\s*$/u.test(a) && /^\d+\s*$/u.test(b);
  }
  const { start, oldEnd: endA, newEnd: endB } = changedRange(originalA, originalB, equal);
  const n = endA - start, m = endB - start;
  const bound = Math.min(limit, details && typeof left === 'string' && !wordwise ? 128 : Infinity, Math.max(n, m));
  let previous = new Int32Array([0]), distance = Math.abs(n - m) > bound ? bound + 1 : 0;
  const waves = details ? [{ row: previous, trace: null }] : null;
  while (distance < bound && previous[n - m + distance] !== n) {
    const score = ++distance, row = new Int32Array(2 * score + 1).fill(-1);
    const trace = details ? new Uint8Array(row.length) : null;
    for (let k = Math.max(-score, -m); k <= Math.min(score, n); k++) {
      // On this diagonal y = x - k, so one stopping point covers both sequence bounds.
      const at = k + score - 1, end = Math.min(n, m + k);
      const replace = previous[at], remove = previous[at - 1], insert = previous[at + 1];
      // At equal cost, retain the insertion/deletion path and its exact character matches.
      let x = remove >= 0 && remove < n ? remove + 1 : -1, move = 1;
      if (insert >= 0 && insert >= x && insert <= end) { x = insert; move = 2; }
      if (substitutions && replace >= 0 && replace >= x && replace < end
        && !mixedWhitespace(originalA[start + replace], originalB[start + replace - k])) { x = replace + 1; move = 0; }
      if (x < 0) continue;
      while (x < end && equal(originalA[start + x], originalB[start + x - k])) x++;
      row[k + score] = x;
      if (trace) trace[k + score] = move;
    }
    previous = row;
    waves?.push({ row, trace });
  }
  const failed = distance > bound || previous[n - m + distance] !== n;
  if (failed) distance = bound + 1;
  if (!details) return { distance };
  const diff = new diffIndex(typeof left === 'string' ? left : originalA.join(''), typeof right === 'string' ? right : originalB.join(''));
  diff.parts = failed ? [new diffIndex(diff.html, diff.pdf, 0, 0, true)] : [];
  diff.distance = distance;
  if (!failed) {
    const reversed = [];
    let x = n, k = n - m;
    for (let score = distance; score > 0; score--) {
      const move = waves[score].trace[k + score], previousK = k + (move === 1 ? -1 : move === 2 ? 1 : 0);
      const previousX = waves[score - 1].row[previousK + score - 1], previousY = previousX - previousK;
      const fromX = previousX + Number(move !== 2), fromY = previousY + Number(move !== 1);
      if (x > fromX) reversed.push({ html: originalA.slice(start + fromX, start + x).join(''), pdf: originalB.slice(start + fromY, start + x - k).join(''), changed: false });
      reversed.push({ html: move === 2 ? '' : originalA[start + previousX], pdf: move === 1 ? '' : originalB[start + previousY], changed: true });
      x = previousX; k = previousK;
    }
    diff.appendPart(originalA.slice(0, start).join(''), originalB.slice(0, start).join(''), false);
    diff.appendParts(reversed.reverse());
    diff.appendPart(originalA.slice(endA).join(''), originalB.slice(endB).join(''), false);
  }
  if (!wordwise) return diff;
  const parts = diff.parts;
  diff.distance = 0; diff.parts = []; diff.hunks = new Map();
  let html = '', pdf = '';
  for (let i = 0; i <= parts.length; i++) {
    const span = parts[i];
    html += span?.html || ''; pdf += span?.pdf || '';
    // Refine through punctuation-only matches instead of using them as word boundaries.
    if (span && !hasLetterOrNumber.test((span.changed ? parts[i + 1] : span)?.html || '')) continue;
    const leftText = span ? html.trimEnd() : html, rightText = span ? pdf.trimEnd() : pdf;
    if (leftText === rightText) diff.appendPart(leftText, rightText, false);
    else {
      const last = diff.parts.at(-1), start = last?.end ?? 0, targetStart = last?.targetEnd ?? 0;
      const outside = update && (start + leftText.length <= update.start || start >= update.newEnd);
      const old = outside && update.previous?.hunks?.get(targetStart);
      const result = old && old.html === leftText && old.pdf === rightText ? old : localTextDiff(leftText, rightText, true, 128);
      diff.hunks.set(targetStart, result);
      diff.distance += result.distance;
      diff.appendParts(result.parts);
    }
    html = html.slice(leftText.length); pdf = pdf.slice(rightText.length);
    if (!span || span.changed) continue;
    let end = 0;
    while (end < html.length && end < pdf.length && html[end] === pdf[end]) end++;
    diff.appendPart(html.slice(0, end), pdf.slice(0, end), false);
    html = html.slice(end); pdf = pdf.slice(end);
  }
  return diff;
}
function changedRange<T>(before: ArrayLike<T>, after: ArrayLike<T>, equal = (a: T, b: T) => a === b) {
  let start = 0, oldEnd = before.length, newEnd = after.length;
  while (start < oldEnd && start < newEnd && equal(before[start], after[start])) start++;
  while (oldEnd > start && newEnd > start && equal(before[oldEnd - 1], after[newEnd - 1])) { oldEnd--; newEnd--; }
  return { start, oldEnd, newEnd };
}

function comparisonIndex(value: Comparison) {
  if (!value.comparisonDiff || value.comparisonDiff.html !== value.html || value.comparisonDiff.pdf !== value.pdf)
    value.comparisonDiff = textDiff(value.html, value.pdf, true);
  return value.comparisonDiff;
}
const monacoDiffPath = '/monaco/esm/vs/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer.js';
const ready = window.PdfSelectionOptions?.nativeEditor ? Promise.resolve() : import(monacoDiffPath)
    .then(({ DefaultLinesDiffComputer }) => diffComputer = new DefaultLinesDiffComputer())
    .catch(() => null);

export { textDiff, localTextDiff, changedRange, comparisonIndex, ready };
