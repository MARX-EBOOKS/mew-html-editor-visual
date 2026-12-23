import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { cases, replay, checkReading, checkSelection } from './support/pdf-cases.mjs';
import { sourceDecorations, DocumentModel } from './support/pdf-harness.mjs';

const iterations = Number(process.env.BENCH_ITERATIONS || 30);
assert.ok(Number.isInteger(iterations) && iterations >= 5, 'BENCH_ITERATIONS must be an integer >= 5');
const documentModel = new DocumentModel({ model: { getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }) } });
const rows = [];
for (const [name, data] of cases) {
  const samples = [];
  let counts;
  for (let i = -3; i < iterations; i++) {
    const start = performance.now();
    const run = replay(name);
    const { source, target, items } = run;
    const marks = sourceDecorations(source, items, false, true, undefined, documentModel);
    const elapsed = performance.now() - start;
    checkReading(run, name);
    checkSelection(run, name);
    const current = { ocrBytes: Buffer.byteLength(target.raw), mappings: source.pairs.length, candidates: items.length,
      missing: items.filter(item => item.missing).length, hunks: marks.length };
    counts ??= current;
    assert.deepEqual(current, counts, name);
    assert.ok(marks.length >= items.length && items.length > 0, name + ' expected review markers');
    if (i >= 0) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  rows.push({ fixture: name, htmlBytes: Buffer.byteLength(data.source), ...counts,
    p50Ms: +samples[Math.floor(iterations / 2)].toFixed(3),
    p95Ms: +samples[Math.ceil(iterations * .95) - 1].toFixed(3), maxMs: +samples.at(-1).toFixed(3) });
}
console.table(rows);
const report = { node: process.version, platform: process.platform, cpu: cpus()[0]?.model, iterations, warmup: 3, rows };
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n');
