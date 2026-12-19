// One way for every wall-clock budget to report (PEN-402). A budget test measures as it always
// did (A1244) and hands the number here: it prints a `[budget]` line, so CI's log shows every
// number and not only a failure, appends it to $PENMOSS_PERF_OUT (one JSON object a line) for
// `scripts/perf.mjs` to gather into perf.json, and fails the test when the number is over its
// limit. The Playwright budgets, the packages' *.budget.test.ts files and the Mac app's start all
// use it.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';

/**
 * Reports `value` (in `unit`) as the budget `name` and asserts it is under `limit`. A null limit
 * records a number that has no bound of its own (a bundle's size, the cold side of a ratio).
 * Returns `value`.
 *
 * @param {string} name
 * @param {number} value
 * @param {number | null} limit
 * @param {{ unit?: string }} [options]
 * @returns {number}
 */
export function budget(name, value, limit, { unit = 'ms' } = {}) {
  assert.ok(Number.isFinite(value), `${name}: ${value} is not a number`);
  const shown = `${round(value)} ${unit}`;
  const of =
    limit === null ? '' : ` (limit ${round(limit)} ${unit}, ${Math.round((value / limit) * 100)}%)`;
  console.log(`[budget] ${name}: ${shown}${of}`);
  const out = process.env['PENMOSS_PERF_OUT'];
  if (out) appendFileSync(out, `${JSON.stringify({ name, value, limit, unit })}\n`);
  if (limit !== null)
    assert.ok(value < limit, `${name}: ${shown}, over its ${round(limit)} ${unit}`);
  return value;
}

/**
 * The middle sample (the upper middle of an even count).
 *
 * @param {readonly number[]} samples
 */
export function median(samples) {
  assert.ok(samples.length > 0, 'a median of no samples');
  return [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)];
}

/**
 * The sample 95% of the others are at or under.
 *
 * @param {readonly number[]} samples
 */
export function p95(samples) {
  assert.ok(samples.length > 0, 'a p95 of no samples');
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

const round = (/** @type {number} */ value) =>
  Math.abs(value) >= 100 ? Math.round(value) : Number(value.toFixed(2));
