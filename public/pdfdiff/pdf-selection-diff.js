const forwardRangeKeys = ['start', 'end', 'targetStart', 'targetEnd'];
const reverseRangeKeys = ['targetStart', 'targetEnd', 'start', 'end'];
// Text comparison and normalization; independent of document and review state.
const sourceEdge = part => part.start + part.html.trimEnd().length;
const targetEdge = part => part.targetStart + part.pdf.trimEnd().length;
const fontKeys = ['italic', 'bold'];
const foldGlyphs = text => /^[\x00-\x7f]*$/.test(text) ? text : text.normalize('NFC').replace(/ſ/g, 's')
  .replace(/[‘’‚]/g, "'").replace(/[“”„]/g, '"');
const ignored = /[\s\-\u00ad\u2010\u2011]/g;
const significantText = text => foldGlyphs(text).replace(ignored, '');
// An aligned interval: text, coordinates and discrepancy metadata travel together.
class diffIndex {
  missing = false;
  parts = [];
  distance = 0;
  constructor(html, pdf, start = 0, targetStart = 0, changed = html !== pdf) {
    this.html = html; this.pdf = pdf; this.changed = changed;
    this.start = start; this.end = start + html.length;
    this.targetStart = targetStart; this.targetEnd = targetStart + pdf.length;
  }
  static words(html, pdf, into = new diffIndex(html, pdf)) {
    const tokens = text => text.match(/(?:[\p{L}\p{M}]+|\p{N}+|\S)\s*|\s+/gu) || [];
    if (html === pdf) { into.appendPart(html); return into; }
    return localTextDiff(tokens(html), tokens(pdf), true, 1024, false, into);
  }
  // Refine an existing word path or build the character path directly.
  align(budget = 128, confirmed = false, layout = false) {
    const { html, pdf } = this, wordwise = this.parts.length > 0;
    if (wordwise) this.refine();
    else localTextDiff(html, pdf, true, budget, true, this);
    const { parts } = this;
    // Independent word edits do not share a character-search budget.
    if (wordwise && confirmed && (layout || this.distance > 128)) {
      const last = parts.at(-1), end = pdf.trimEnd().length;
      if (layout && last?.changed && !last.html && parts.length > 2 && /^\s\p{L}{1,2}$/u.test(parts.at(-2).html)) return null;
      // With layout breaks, confirm longer edits against the block anchors below.
      const local = parts.every((p, i) => !p.changed || !layout && this.localEdit(i) ||
        Math.max(significantText(p.html).length, significantText(p.pdf).length) <= 2 ||
        layout && !p.html && p.end < html.length && !/\s/u.test(p.pdf) && /\S/u.test(html[p.start - 1] || '') ||
        layout && end && !p.pdf && (!p.targetStart || p.targetEnd >= end));
      if (local) return this;
      if (layout) return null;
    }
    if (this.distance > Math.min(budget, 128)) {
      const [first, gap, last] = parts;
      if (!confirmed && budget !== Infinity || parts.length !== 3 || first.changed || last.changed || gap.html && gap.pdf) return null;
      this.distance = gap.html.length + gap.pdf.length;
      return this;
    }
    if (confirmed) return this;
    const shared = parts.reduce((n, part) => n + (part.changed ? 0 : significantText(part.html).length), 0);
    return shared > (budget === Infinity ? 0 : this.distance) ? this : null;
  }
  // Keep edits attached to a shared word, not a coincidental letter in OCR noise.
  localEdit(i) {
    const { html, pdf } = this.parts[i], before = this.parts[i - 1], after = this.parts[i + 1];
    const left = before?.changed ? '' : before?.html || '', right = after?.changed ? '' : after?.html || '';
    // Punctuation must lead back into shared text, not consume a detached label.
    if (/^\p{P}+$/u.test(pdf.trim()) && /^\p{P}*$/u.test(html))
      return !!left.trim() && (html && /\p{L}/u.test(right) || /^\p{P}/u.test(right));
    // A changed label needs shared text on both sides, not just a matching number.
    if (/^\p{N}+$/u.test(html) && /^\p{N}+$/u.test(significantText(pdf)))
      return /\p{L}/u.test(left) && /\p{L}/u.test(right);
    const word = html && pdf ? /^[\p{L}\p{M}\p{N}]+$/u : /^[\p{L}\p{M}]+$/u;
    return word.test(html + pdf) && (/\p{L}$/u.test(left) || /^\p{L}/u.test(right))
      && (/\p{L}/u.test(left) && /\p{L}/u.test(right) || /\p{L}\s+\p{L}/u.test(left) || /\p{L}\s+\p{L}/u.test(right));
  }
  // Reuse the aligned path, including normalized-only changes between review candidates.
  selection(source, target, items, missing = false) {
    const { html, pdf } = this;
    this.source = source; this.target = target; this.missing = missing;
    if (missing) {
      for (const item of items) {
        this.cut(Math.max(0, item.sourceStart - source.start), 0, false);
        this.cut(Math.min(html.length, item.sourceEnd - source.start), 0, !item.missing);
        if (this.parts.length) this.parts.at(-1).candidateId = item.id;
      }
      this.cut(html.length, 0, false);
      return this;
    }
    const pair = source.index.pairs.find(p => p.start <= source.start && p.end >= source.end
      && (!target || p.target === target.index));
    if (pair) {
      const a = source.start - pair.start, b = source.end - pair.start;
      const x = (target?.start ?? pair.mapRange(source.start, source.end)?.start) - pair.targetStart;
      if (pair.pdf.slice(x, x + pdf.length) === pdf) {
        for (let i = lowerBound(pair.parts, a, p => p.end); i < pair.parts.length; i++) {
          const p = pair.parts[i];
          if (p.end > b || p.end === b && p.targetEnd > x + pdf.length) break;
          this.cut(p.end - a, Math.min(pdf.length, Math.max(0, p.targetEnd - x)));
        }
      }
    }
    if (!this.parts.length) for (const { start, end, raw } of items) {
      const last = this.parts.at(-1);
      const at = start + (last ? last.targetEnd - last.end : 0);
      if (at + raw.length > pdf.length) break;
      this.cut(start, at);
      this.cut(end, at + raw.length);
    }
    this.cut(html.length, pdf.length);
    return this;
  }
  static inconsistent({ changed, html, pdf }) {
    return changed && significantText(html) !== significantText(pdf);
  }
  #changes;
  get reviewRanges() {
    if (this.#changes) return this.#changes;
    const value = [], word = /[\p{L}\p{N}]/u, first = this.pdf.search(word), end = this.pdf.trimEnd().length;
    const inside = at => /\p{L}{2}|\p{N}{2}/u.test(this.html.slice(at - 1, at + 1));
    for (let part of this.parts) {
      const last = value.at(-1), joins = last?.start === part.start;
      // Preserve the separator after a word inserted before another word.
      const space = joins && !part.html && /^[ \t]+$/u.test(part.pdf) && /\p{L}$/u.test(last.pdf) && /\p{L}/u.test(this.html[part.start] || '');
      if (!space && !diffIndex.inconsistent(part)) continue;
      if (joins) {
        value.pop();
        part = { ...part, pdf: this.pdf.slice(last.targetStart, part.targetEnd), targetStart: last.targetStart };
      }
      const { html, pdf, targetStart, targetEnd } = part;
      const edge = first < 0 || targetStart <= first || targetEnd >= end;
      const noise = pdf.trim() && !word.test(pdf) && /\p{L}\s+\p{L}/u.test(html);
      if (!end || noise || edge && !pdf.trim() && word.test(html) && !inside(part.start) && !inside(part.end)) {
        const at = this.targetStart + (noise ? targetStart : Math.min(targetStart, end));
        const omission = new diffIndex(html, '', this.start + part.start, at).markMissing(!!targetStart && targetEnd >= end);
        if (noise) omission.anchor = { start: at, end: at + pdf.length };
        part = { ...part, omission };
      }
      value.push(part);
    }
    return this.#changes = value;
  }
  cut(end, targetEnd, changed) {
    const last = this.parts.at(-1), start = last?.end ?? 0, targetStart = last?.targetEnd ?? 0;
    if (start === end && targetStart === targetEnd) return;
    const html = this.html.slice(start, end), pdf = this.pdf.slice(targetStart, targetEnd);
    // A collapsed whitespace run can still have a shared prefix and suffix in a raw selection.
    if (this.source && changed === undefined && html !== pdf && html && pdf && !html.trim() && !pdf.trim()) {
      const { start: prefix, oldEnd, newEnd } = changedRange(html, pdf);
      this.cut(start + prefix, targetStart + prefix, false);
      this.cut(start + oldEnd, targetStart + newEnd, true);
      return this.cut(end, targetEnd, false);
    }
    // Prefer the exact separator over a normalized space between two insertions.
    if (!html && last?.changed && last.html && !last.html.trim() && pdf.endsWith(last.html)) {
      const before = this.parts.at(-2);
      if (before?.html === '') {
        before.targetEnd = last.targetStart = targetEnd - last.html.length;
        before.pdf = this.pdf.slice(before.targetStart, before.targetEnd);
        last.pdf = last.html; last.targetEnd = targetEnd; last.changed = false;
        return;
      }
    }
    this.parts.push({ start, end, targetStart, targetEnd, html, pdf, changed: changed ?? html !== pdf });
  }
  // Convert this path to the original UTF-16 coordinates before publishing it.
  project(html, pdf, start, targetStart, left, right) {
    this.start = start; this.end = start + html.length;
    this.targetStart = targetStart; this.targetEnd = targetStart + pdf.length;
    if (html === this.html && pdf === this.pdf) return this;
    this.html = html; this.pdf = pdf; this.changed = html !== pdf;
    const path = this.parts;
    this.parts = []; this.#changes = undefined;
    let delta = 0;
    // Never split an expanded glyph, even across a change boundary.
    const boundary = (i, j, x, y) => {
      if (left.starts[i] < left.ends[i - 1] || right.starts[j] < right.ends[j - 1]) return;
      this.cut(x, y);
      delta = x - y;
    };
    if (this.changed) for (const span of path) {
      const { start: l, targetStart: r, end, targetEnd } = span;
      const h = (left.starts[l] ?? this.end) - start, p = (right.starts[r] ?? this.targetEnd) - targetStart;
      boundary(l, r, h, p);
      for (let i = l, j = r; !span.changed && i < end; i++, j++) {
        const x = left.starts[i] - start, y = right.starts[j] - targetStart;
        if (x - y === delta && html[x] === pdf[y] && left.ends[i] - left.starts[i] === right.ends[j] - right.starts[j]) continue;
        if (i > l) boundary(i, j, left.ends[i - 1] - start, right.ends[j - 1] - targetStart);
        boundary(i, j, x, y);
        boundary(i + 1, j + 1, left.ends[i] - start, right.ends[j] - targetStart);
      }
      boundary(end, targetEnd, end === l ? h : left.ends[end - 1] - start, targetEnd === r ? p : right.ends[targetEnd - 1] - targetStart);
    }
    this.cut(html.length, pdf.length);
    return this;
  }
  markMissing(endBias) {
    this.missing = true; this.#changes = [];
    this.anchor = endBias == null ? null : { start: this.targetStart, end: this.targetStart, endBias };
    return this;
  }
  refine() {
    const parts = this.parts;
    this.distance = 0; this.parts = []; this.#changes = undefined;
    let a = 0, b = 0;
    for (let i = 0; i <= parts.length; i++) {
      const span = parts[i], anchor = span?.changed ? parts[i + 1] : span;
      // A short match between larger edits may pin a token to the wrong occurrence.
      // Let the character diff place it together with both neighbouring edits.
      const next = parts[i + 2];
      if (span?.changed && next?.changed && next.end - a + next.targetEnd - b <= 128
        && anchor.html.trim().length < Math.abs(span.html.length - span.pdf.length)) {
        const joint = localTextDiff(this.html.slice(a, next.end), this.pdf.slice(b, next.targetEnd), true, 128);
        const size = anchor.html.trim().length;
        if (joint.parts.some(p => !p.changed && p.html.trim().length > size &&
          (a + p.start < span.end && b + p.targetEnd > next.targetStart ||
           b + p.targetStart < span.targetEnd && a + p.end > next.start))) {
          for (const p of joint.parts) this.appendPart(p.html, p.pdf, p.changed);
          this.distance += joint.distance;
          a = next.end; b = next.targetEnd;
          i += 2;
          continue;
        }
      }
      // An insertion may share its first punctuation with the next token.
      if (span?.changed && !span.html && (a < span.start && span.pdf.endsWith(parts[i - 1].html) || span.pdf[0] === anchor?.html[0])) continue;
      // A number attached to a word on only one side cannot pin the character path.
      if (span && !/[\p{L}\p{N}]/u.test(anchor?.html || '')) continue;
      if (anchor && /^\p{N}+\s*$/u.test(anchor.html) && /\p{L}/u.test(this.html[anchor.start - 1] || '')
        !== /\p{L}/u.test(this.pdf[anchor.targetStart - 1] || '')) continue;
      const html = this.html.slice(a, span?.changed ? sourceEdge(span) : span?.end);
      const pdf = this.pdf.slice(b, span?.changed ? targetEdge(span) : span?.targetEnd);
      a += html.length; b += pdf.length;
      if (html === pdf) this.appendPart(html);
      else localTextDiff(html, pdf, true, 128, true, this, true);
    }
    return this;
  }
  appendPart(html, pdf = html, changed = false, joinSpaces = false) {
    const last = this.parts.at(-1), previous = this.parts.at(-2);
    const blank = (html, pdf) => (html || pdf) && !html.trim() && !pdf.trim();
    const lettered = /[\p{L}\p{N}]/u;
    // A substitution between ignored separators is not part of the next correction.
    const separator = (a, b) => !a.trim() && !significantText(b);
    // Once OCR ends, a deleted word separator starts an omission, not a longer substitution.
    const separate = changed && last?.changed && (
      !pdf && html === ' ' && last.pdf && last.html && !this.pdf.slice(last.targetEnd).trim()
      || html && pdf && last.html && last.pdf && separator(last.html, last.pdf) !== separator(html, pdf)
      || !joinSpaces && (blank(last.html, last.pdf) && lettered.test(html + pdf)
        || blank(html, pdf) && lettered.test(last.html + last.pdf)));
    if (changed && !pdf && last?.changed === false && previous?.changed && !previous.pdf && /^[\p{L}\p{N}]+$/u.test(last.html) && html.endsWith(last.html)) {
      previous.end += html.length; previous.html = this.html.slice(previous.start, previous.end);
      last.start += html.length; last.end += html.length;
    } else if (last?.changed === changed && !separate) {
      last.html += html; last.pdf += pdf;
      last.end += html.length; last.targetEnd += pdf.length;
    } else this.cut((last?.end ?? 0) + html.length, (last?.targetEnd ?? 0) + pdf.length, changed);
  }
  mapRange(start, end, reverse, marked, sharedOnly = false) {
    const [begin, stop, mappedBegin, mappedEnd] = reverse ? reverseRangeKeys : forwardRangeKeys;
    const a = start - this[begin], b = end - this[begin], base = this[mappedBegin], ranges = this.parts;
    if (!reverse && (marked || a === b)) {
      const changes = this.reviewRanges, part = changes[lowerBound(changes, a, span => span.start)];
      if (part?.start === a && part.end === b) return { start: base + part.targetStart, end: base + part.targetEnd };
    }
    let low = lowerBound(ranges, a, span => span[stop]), high = lowerBound(ranges, b + 1, span => span[begin]) - 1;
    const touches = span => {
      if (sharedOnly) return !span.changed && /[\p{L}\p{N}]/u.test(this.html.slice(Math.max(a, span.start), Math.min(b, span.end)));
      const empty = span[begin] === span[stop];
      if (a === b) return span.changed && (empty || marked && !(reverse ? span.pdf : span.html).trim());
      return span[stop] > a && span[begin] < b || empty && significantText(reverse ? span.html : span.pdf);
    };
    while (low <= high && !touches(ranges[low])) low++;
    while (low <= high && !touches(ranges[high])) high--;
    if (low > high) return null;
    const left = ranges[low], right = ranges[high];
    return { start: base + left[mappedBegin] + (left.changed ? 0 : Math.max(0, a - left[begin])),
      end: base + (right.changed ? right[mappedEnd] : right[mappedBegin] + Math.min(b, right[stop]) - right[begin]) };
  }
}

function textDiff(left, right, details = false, limit = Infinity) {
  const result = localTextDiff(left, right, details, details ? Math.min(limit, 128) : limit);
  return details && result.distance > 128 && limit === Infinity ? diffIndex.words(left, right).refine() : result;
}
const mixedWhitespace = (left, right) => !!left && !!right
  && /\s/u.test(left) !== /\s/u.test(right) && /[\p{L}\p{N}]/u.test(left + right);
const units = text => typeof text === 'string' && /[\uD800-\uDBFF]/.test(text) ? [...text] : text;
const joined = text => typeof text === 'string' ? text : text.join('');
// Detailed unbounded text uses word alignment; bounded/token checks use the edit wavefront.
function localTextDiff(left, right, details = false, limit = Infinity, substitutions = true, into, refining = false) {
  if (!details && left === right) return { distance: 0 };
  if (details && typeof left === 'string' && !Number.isFinite(limit)) return diffIndex.words(left, right, into).refine();
  const originalA = units(left), originalB = units(right);
  const { start, oldEnd: endA, newEnd: endB } = changedRange(originalA, originalB);
  // Keep BMP strings intact. Only surrogate pairs require code point arrays.
  const a = originalA.slice(start, endA), b = originalB.slice(start, endB), n = a.length, m = b.length;
  let direct = (!n || !m) && (!substitutions || !/\s/u.test(joined(n ? a : b)));
  if (!substitutions && n && m && Math.abs(n - m) <= limit) {
    // Any common subsequence bounds the insertion/deletion cost, even when it is not optimal.
    const positions = Map.groupBy((typeof b === 'string' ? Array(m) : b).keys(), i => b[i]);
    let at = 0, cost = n + m;
    for (const word of a) {
      const hits = positions.get(word);
      if (!hits) continue;
      const next = hits[lowerBound(hits, at)];
      if (next !== undefined) { at = next + 1; cost -= 2; }
    }
    direct = cost === n + m;
    limit = Math.min(limit, cost);
  }
  const bound = Math.min(limit, details && typeof left === 'string' ? 128 : Infinity, n + m);
  // A pure gap or impossible length needs no search. Keep the same distance cap.
  const budget = direct || Math.abs(n - m) > bound ? 0 : bound;
  const origin = budget + 1, goal = origin + n - m, step = substitutions ? 1 : 2;
  let previous = new Int32Array(2 * budget + 3).fill(-1), row = previous.slice();
  previous[origin] = 0;
  const waves = details ? [] : null;
  let distance = 0;
  while (distance < budget && previous[goal] !== n) {
    const score = ++distance, remaining = bound - score;
    // Keep only diagonals that can still reach the goal, with one sentinel on each side.
    const first = Math.max(-score, -m, n - m - remaining), last = Math.min(score, n, n - m + remaining);
    const begin = first + (substitutions ? 0 : (first + score) & 1);
    row.fill(-1, origin + first - 1, origin + last + 2);
    const trace = details ? new Int32Array(Math.ceil((last - begin + 1) / step)) : null;
    if (trace) waves.push({ begin, trace });
    for (let k = begin; k <= last; k += step) {
      const at = origin + k, end = k < n - m ? m + k : n;
      const replace = previous[at], remove = previous[at - 1], insert = previous[at + 1];
      let x = remove >= 0 && remove < n ? remove + 1 : -1, move = 1;
      if (insert >= 0 && insert >= x && insert <= end) { x = insert; move = 2; }
      if (substitutions && replace >= 0 && replace >= x && replace < end
        && !mixedWhitespace(a[replace], b[replace - k])) { x = replace + 1; move = 0; }
      if (x < 0) continue;
      // Store the edit endpoint and move together. Equal runs need no traceback storage.
      if (trace) trace[(k - begin) / step] = x * 3 + move;
      while (x < end && a[x] === b[x - k]) x++;
      row[at] = x;
    }
    [previous, row] = [row, previous];
  }
  const unmatched = previous[goal] !== n;
  if (unmatched) distance = Math.min(bound + 1, n + m);
  if (!details) return { distance };
  const diff = into ?? new diffIndex(joined(left), joined(right));
  const { end: from = 0, targetEnd: at = 0 } = diff.parts.at(-1) ?? {};
  if (start) diff.appendPart(joined(originalA.slice(0, start)));
  diff.distance += distance;
  // Prefer adjacent swaps to an equally cheap insertion and deletion.
  let swaps = 0;
  if (!unmatched && substitutions && n === m) for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) continue;
    if (a[i] === b[i - 1] && a[i - 1] === b[i] || a[i] === b[i + 1] && a[i + 1] === b[i]) swaps++;
    else { swaps = -1; break; }
  }
  if (unmatched) diff.appendPart(joined(a), joined(b), true);
  else if (swaps === distance) {
    for (let i = 0; i < n; i++) diff.appendPart(a[i], b[i], a[i] !== b[i]);
  } else {
    const reversed = [];
    let x = n, k = n - m;
    for (let score = distance; score > 0; score--) {
      const { begin, trace } = waves[score - 1], edit = trace[(k - begin) / step];
      const move = edit % 3, fromX = Math.floor(edit / 3), fromY = fromX - k;
      const previousX = fromX - (move !== 2), previousY = fromY - (move !== 1);
      if (x > fromX) reversed.push({ html: joined(a.slice(fromX, x)), changed: false });
      reversed.push({ html: move === 2 ? '' : a[previousX], pdf: move === 1 ? '' : b[previousY], changed: true });
      x = previousX; k = previousX - previousY;
    }
    for (let i = reversed.length - 1; i >= 0; i--) {
      const part = reversed[i], last = diff.parts.at(-1);
      // Keep spaces inside a refined replacement, apart from its leading padding.
      const inside = refining && last?.end > from && last.targetEnd > at && (last.html || reversed[i - 1]?.changed);
      const padding = part.pdf === ' ' && !part.html && last?.changed && reversed[i - 1]?.changed &&
        (!significantText(last.pdf) && last.pdf || reversed[i - 1].html === '' &&
          /\s/u.test(diff.html[last.start - 1] || '') && /\s/u.test(diff.html[last.end] || ''));
      diff.appendPart(part.html, part.pdf, part.changed, !substitutions || inside || padding ||
        part.html === ' ' && !part.pdf && reversed[i + 1]?.changed && reversed[i - 1]?.changed);
    }
  }
  diff.appendPart(joined(originalA.slice(endA)));
  return diff;
}
function changedRange(before, after) {
  const start = commonRun(before, after, 0, 0, 1);
  const tail = commonRun(before, after, before.length, after.length, -1, Math.min(before.length, after.length) - start);
  return { start, oldEnd: before.length - tail, newEnd: after.length - tail };
}
function normalized(raw, base = 0) {
  const units = [], starts = [], ends = [];
  // Keep base characters with their combining marks. ASCII runs have one offset per unit.
  const tokens = /((?<=[\p{L}\p{N}])[-\u2010\u2011]\s*\n\s*(?=[\p{L}\p{N}])|\u00ad)|([A-Za-z0-9]+)(?!\p{M})|(\s+)|[\s\S]\p{M}*/gu;
  for (let match; (match = tokens.exec(raw));) {
    const [rawToken, skip, ascii, space] = match, start = base + match.index, end = start + rawToken.length;
    if (skip) continue;
    if (space && units.at(-1) === ' ') {
      if (base !== null) ends[ends.length - 1] = end;
      continue;
    }
    const value = space ? ' ' : (ascii || foldGlyphs(rawToken)).toLowerCase();
    units.push(value);
    if (base !== null) for (let i = 0; i < value.length; i++) {
      starts.push(ascii ? start + i : start);
      ends.push(ascii ? start + i + 1 : end);
    }
  }
  const text = units.join('');
  return base === null ? text.trim() : { text, starts, ends };
}
function compact(view) {
  const text = view.text.replace(ignored, ''), starts = [], ends = [];
  if (text.length === view.text.length) return view;
  for (let i = 0; i < view.text.length; i++) if (view.text[i] === text[starts.length]) {
    starts.push(view.starts[i]); ends.push(view.ends[i]);
  }
  return { text, starts, ends };
}
function lowerBound(values, value, key = entry => entry) {
  let low = 0, high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (key(values[mid], mid) < value) low = mid + 1; else high = mid;
  }
  return low;
}
// Count equal tokens or UTF-16 units on either side of a boundary.
function commonRun(from, to, a, x, step, limit = step < 0 ? Math.min(a, x) : Math.min(from.length - a, to.length - x)) {
  let n = 0;
  if (step < 0) { a--; x--; }
  while (n < limit && from[a] === to[x]) { n++; a += step; x += step; }
  return n;
}
function extendPageRange(from, to, a, x, step, word = /^[\p{L}\p{N}\p{Pd}]{2}$/u, path, base = 0) {
  if (step < 0 ? !a : a === from.length) return [a, x];
  const offset = step < 0 ? -1 : 0;
  // The first pass can also align standalone separators and cross unmatched layout spaces.
  const dash = ch => ch === '-' || ch === '–' || ch === '—';
  const same = (a, b) => a === b || dash(a) && dash(b);
  const separator = (text, at) => dash(text[at]) && text[at - 1] === ' ' && text[at + 1] === ' ';
  for (;;) {
    const delta = step * commonRun(from, to, a, x, step);
    a += delta; x += delta;
    const i = a + offset, j = x + offset, left = from[i], right = to[j];
    if (!left || !right) break;
    const l = separator(from, i), r = separator(to, j);
    if (same(left, right)) { a += step; x += step; }
    else if (l && from[i + step * 2] === right) a += step * 2;
    else if (r && to[j + step * 2] === left) x += step * 2;
    else if (left === ' ' && same(from[i + step], right)) a += step;
    else if (right === ' ' && same(to[j + step], left)) x += step;
    else if (path) {
      // A rejected page can still have an ordered path at this exact pair of offsets.
      const k = step > 0 ? lowerBound(path.parts, x, p => p.start) : lowerBound(path.parts, x + 1, p => p.end) - 1;
      const part = path.parts[k];
      if (!part?.changed || part.targetStart < base || part.targetEnd > base + from.length
        || (step > 0 ? part.start !== x || part.targetStart !== base + a : part.end !== x || part.targetEnd !== base + a)
        || !path.localEdit(k)) break;
      a += step * part.pdf.length; x += step * part.html.length;
    } else break;
  }
  if (!word) {
    // At a layout boundary, bridge a single OCR substitution only inside a shared word.
    const i = a + offset, j = x + offset;
    if (from[i + step] !== to[j + step] || !/\p{L}{3}/u.test(from.slice(i - 1, i + 2))
      || !/\p{L}{3}/u.test(to.slice(j - 1, j + 2))) return [a, x];
    a += step; x += step;
  } else {
    // Keep OCR errors, dotted initials and wrapped compounds inside the same confirmed word.
    let aa = a, xx = x;
    while (aa > 0 && aa < from.length && Math.abs(a - aa) < 32 && word.test(from.slice(aa - 1, aa + 1))) aa += step;
    while (xx > 0 && xx < to.length && Math.abs(x - xx) < 32 && word.test(to.slice(xx - 1, xx + 1))) xx += step;
    if ((a !== aa || x !== xx) && !/[\p{L}\p{N}\p{Pd}]/u.test(from[aa + offset] || '')
      && !/[\p{L}\p{N}\p{Pd}]/u.test(to[xx + offset] || '')) { a = aa; x = xx; }
  }
  const delta = step * commonRun(from, to, a, x, step);
  return [a + delta, x + delta];
}
window.PdfSelectionDiff = { diffIndex, sourceEdge, targetEdge, fontKeys, forwardRangeKeys, reverseRangeKeys, textDiff, localTextDiff, changedRange, normalized, lowerBound, significantText, extendPageRange, commonRun, compact };
export { diffIndex, sourceEdge, targetEdge, fontKeys, forwardRangeKeys, reverseRangeKeys, textDiff, localTextDiff, changedRange, normalized, lowerBound, significantText, extendPageRange, commonRun, compact };
