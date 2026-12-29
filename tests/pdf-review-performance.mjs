// Warm review cost on the same recorded passages as npm run bench.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { cases, replay, checkReading, checkSelection } from './support/pdf-cases.mjs';

const iterations = Number(process.env.BENCH_ITERATIONS || 30);
assert.ok(Number.isInteger(iterations) && iterations >= 5, 'BENCH_ITERATIONS must be an integer >= 5');
const rows = [];
for (const name of cases.keys()) {
  const run = replay(name), { source, locator, items } = run;
  checkReading(run, name);
  const prepared = source.getDifferences(), samples = [];
  const signature = list => Array.from(list, item => [item.sourceStart, item.sourceEnd, item.comparison, item.options[0].edits]);
  const expected = signature(items);
  for (let i = -3; i < iterations; i++) {
    const start = performance.now();
    const shared = source.getDifferences();
    const review = locator.completeReview();
    if (i >= 0) samples.push(performance.now() - start);
    assert.equal(shared === prepared, true, name + ' lost its prepared review');
    assert.equal(review.items === items, true, name + ' rebuilt the review queue');
    assert.deepEqual(signature(review.items), expected, name);
  }
  checkSelection(run, name);
  samples.sort((a, b) => a - b);
  rows.push({ fixture: name, candidates: items.length, p50Ms: +samples[Math.floor(iterations / 2)].toFixed(3),
    p95Ms: +samples[Math.ceil(iterations * .95) - 1].toFixed(3), maxMs: +samples.at(-1).toFixed(3) });
}
console.table(rows);
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify({ node: process.version, iterations, rows }, null, 2) + '\n');
