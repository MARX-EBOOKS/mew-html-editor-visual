import type { Match, MatchOptions, TextSearch, TextView } from './model.js';
import { normalized, lowerBound } from './text-normalization.js';
import { textDiff } from './text-diff.js';

function extendPageRange(from: string, to: string, a: number, x: number, step: number, exact = false, word = /^[\p{L}\p{N}\p{Pd}]{2}$/u) {
  const offset = step < 0 ? -1 : 0;
  // The first pass can also align standalone separators and cross unmatched layout spaces.
  const separator = (text, at) => /^[-–—]$/.test(text[at]) && text[at - 1] === ' ' && text[at + 1] === ' ';
  while (a + offset >= 0 && a + offset < from.length && x + offset >= 0 && x + offset < to.length) {
    const left = from[a + offset], right = to[x + offset];
    let same = left === right;
    if (!exact && !same) {
      const leftSeparator = separator(from, a + offset), rightSeparator = separator(to, x + offset);
      if (leftSeparator && rightSeparator) same = true;
      else if (leftSeparator && from[a + offset + step * 2] === right) { a += step * 2; continue; }
      else if (rightSeparator && to[x + offset + step * 2] === left) { x += step * 2; continue; }
    }
    const moveFrom = same || !exact && left === ' ' && from[a + offset + step] === right;
    const moveTo = same || !exact && right === ' ' && to[x + offset + step] === left;
    if (!moveFrom && !moveTo) break;
    a += moveFrom ? step : 0;
    x += moveTo ? step : 0;
  }
  if (exact || !word) return [a, x];
  // Keep OCR errors, dotted initials and wrapped compounds inside the same confirmed word.
  const aa = wordEdge(from, a, step, word), xx = wordEdge(to, x, step, word);
  if ((a !== aa || x !== xx) && !/[\p{L}\p{N}\p{Pd}]/u.test(from[aa + offset] || '')
    && !/[\p{L}\p{N}\p{Pd}]/u.test(to[xx + offset] || '')) { a = aa; x = xx; }
  return extendPageRange(from, to, a, x, step, true);
}
function wordEdge(text: string, start: number, step: number, word: RegExp) {
  let end = start;
  while (end > 0 && end < text.length && Math.abs(start - end) < 32 && word.test(text.slice(end - 1, end + 1))) end += step;
  return end;
}

const anchorBlocks = new WeakMap<TextView, { text: string; positions: Map<string, number[]> }>();
function* matchPositions(needle: string, haystack: TextView, anchors?: boolean) {
  const { text } = haystack;
  if (!anchors || text.length < 65536) {
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) yield at;
    return;
  }
  // Index aligned 8-character blocks so short anchors also avoid full-volume rescans.
  let blocks = anchorBlocks.get(haystack);
  if (blocks?.text !== text) anchorBlocks.set(haystack, blocks = { text,
    positions: Map.groupBy(Array.from({ length: Math.floor(text.length / 8) }, (_, i) => i * 8), at => text.slice(at, at + 8)) });
  for (let offset = 0; offset < 8 && offset + 8 <= needle.length; offset++) {
    for (const position of blocks.positions.get(needle.slice(offset, offset + 8)) || []) {
      const at = position - offset;
      if (at >= 0 && text.startsWith(needle, at)) yield at;
    }
  }
}
function findMatches(index: TextSearch, queries: readonly string[], haystack: TextView, options: MatchOptions & { best: true }): Match | null;
function findMatches(index: TextSearch, queries: readonly string[], haystack?: TextView, options?: MatchOptions & { best?: false }): Match[];
function findMatches(index: TextSearch, queries: readonly string[], haystack: TextView, options: MatchOptions): Match | Match[] | null;
function findMatches(index: TextSearch, queries: readonly string[], haystack = index.normalized, {
  anchors = false, fuzzy = false, before = '', after = '', wholeWords = index.options?.wholeWords,
  best = false, limit = Infinity, contextual = false
}: MatchOptions = {}): Match | Match[] | null {
  const found = new Map<string, Match>(), word = char => !!char && /[\p{L}\p{N}_]/u.test(char);
  let bestHit: Match | null = null, bestTied = false;
  const consider = (match: Match) => {
    const key = `${match.start}:${match.end}`;
    if (found.has(key)) return;
    found.set(key, match);
    if (!best) return;
    const begin = lowerBound(haystack.starts, match.start), end = lowerBound(haystack.starts, match.end);
    let score;
    if (contextual) {
      // Score the whole short passage around its exact anchor, allowing one OCR substitution.
      const from = begin - before.length, to = end + after.length;
      if (from < 0 || to > haystack.text.length || word(haystack.text[from - 1]) && word(haystack.text[from])
        || word(haystack.text[to - 1]) && word(haystack.text[to])) return;
      score = before.length + after.length
        - textDiff(before + after, haystack.text.slice(from, begin) + haystack.text.slice(end, to), false, 1).distance;
    } else {
      const left = haystack.text.slice(Math.max(0, begin - 400), begin).trim(), right = haystack.text.slice(end, end + 400).trim();
      let a = 0, b = 0;
      while (a < before.length && a < left.length && before.at(-a - 1) === left.at(-a - 1)) a++;
      while (b < after.length && b < right.length && after[b] === right[b]) b++;
      score = a + b;
    }
    if (score === bestHit?.score) bestTied = true;
    else if (!bestHit || score > bestHit.score) { bestHit = { ...match, score }; bestTied = false; }
  };
  for (const query of queries) {
    const needle = anchors ? query : normalized(query).text.trim();
    if (fuzzy) {
      const size = [...needle].length, long = needle.length > 128;
      if (size && size < 3 || !size && (before.length < 4 || after.length < 4) || needle.length > 2048
        || before.length + after.length < 8 || (long && (before.length < 12 || after.length < 12))) return best ? null : [];
      const limit = !size ? 0 : long ? Math.min(32, Math.max(3, Math.floor(size * 0.05)))
        : Math.min(3, Math.max(1, Math.floor(size * 0.2)));
      const starts = new Set<number>(), ends = new Set<number>(), text = haystack.text;
      for (const [context, left] of [[before, true], [after, false]] as const) {
        if (context.length < 4) continue;
        for (const size of long ? [24, 12] : [24, 12, 4]) {
          const anchor = left ? context.slice(-size) : context.slice(0, size);
          let anchored = false;
          for (const at of matchPositions(anchor, haystack)) {
            anchored = true;
            let boundary = left ? at + anchor.length : at;
            if (left) {
              while (text[boundary] === ' ') boundary++;
              starts.add(boundary);
            } else {
              while (boundary && text[boundary - 1] === ' ') boundary--;
              if (long) ends.add(boundary);
              else for (let delta = -limit; delta <= limit; delta++) starts.add(boundary - needle.length + delta);
            }
            if (starts.size > 200 || ends.size > 200) return best ? null : [];
          }
          if (anchored) break;
        }
      }
      for (const begin of starts) for (const end of long ? ends : Array.from({ length: limit * 2 + 1 }, (_, i) => begin + needle.length - limit + i)) {
        if (Math.abs(end - begin - needle.length) > limit
          || begin < 0 || end > text.length || text[begin] === ' ' || text[end - 1] === ' ') continue;
        // Never cut a normalized glyph (e.g. a ligature or a surrogate pair).
        if ((begin && haystack.starts[begin] === haystack.starts[begin - 1]) || (end < text.length && haystack.starts[end] === haystack.starts[end - 1])) continue;
        const distance = textDiff(needle, text.slice(begin, end), false, limit).distance;
        if (size && !distance || distance > limit) continue;
        const start = haystack.starts[begin], stop = size ? haystack.ends[end - 1] : start;
        consider({ start, end: stop, approximate: true, distance });
      }
      continue;
    }
    if (!needle) continue;
    for (const at of matchPositions(needle, haystack, anchors)) {
      const end = at + needle.length;
      if (wholeWords && (word(needle[0]) && /[\p{L}\p{N}_]$/u.test(haystack.text.slice(Math.max(0, at - 2), at))
        || word([...needle].at(-1)) && /^[\p{L}\p{N}_]/u.test(haystack.text.slice(end, end + 2)))) continue;
      consider({ start: haystack.starts[at], end: haystack.ends[end - 1] });
      if (found.size >= limit || anchors && !best && found.size > 1) return [...found.values()];
    }
  }
  if (!best) return [...found.values()];
  if (bestHit?.score >= (contextual ? before.length + after.length - 1 : Math.min(24, before.length + after.length)))
    return bestTied ? null : bestHit;
  return !fuzzy && !anchors && !contextual
    ? findMatches(index, queries, haystack, { fuzzy: true, before, after, wholeWords, best }) : null;
}

export { extendPageRange, findMatches };
