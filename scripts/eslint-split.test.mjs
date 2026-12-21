// Concurrent ESLint workspace runner (PEN-411, A1785).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { discoverRuns, eslintConcurrency, runPool } from './eslint-split.mjs';

test('eslintConcurrency defaults to 2 in CI, 1 locally, and honours explicit override', () => {
  assert.equal(eslintConcurrency({}), 1);
  assert.equal(eslintConcurrency({ CI: 'true' }), 2);
  assert.equal(eslintConcurrency({ CI: 'true', PENMOSS_ESLINT_CONCURRENCY: '3' }), 3);
  assert.equal(eslintConcurrency({ PENMOSS_ESLINT_CONCURRENCY: '2' }), 2);
  assert.equal(eslintConcurrency({ CI: 'true', PENMOSS_ESLINT_CONCURRENCY: '0' }), 2);
  assert.equal(eslintConcurrency({ PENMOSS_ESLINT_CONCURRENCY: 'bogus' }), 1);
});

test('discoverRuns lists workspace folders and ends with the ignored-workspace root run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eslint-split-'));
  try {
    mkdirSync(join(dir, 'apps/web'), { recursive: true });
    mkdirSync(join(dir, 'packages/core'), { recursive: true });
    mkdirSync(join(dir, 'site'), { recursive: true });
    const runs = discoverRuns(dir);
    assert.deepEqual(runs, [
      ['apps/web'],
      ['packages/core'],
      ['site'],
      [
        '.',
        '--ignore-pattern',
        'apps/',
        '--ignore-pattern',
        'packages/',
        '--ignore-pattern',
        'site/',
      ],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runPool bounds in-flight workers and preserves result order', async () => {
  let active = 0;
  let peak = 0;
  const delays = [30, 5, 20, 10, 15];
  const results = await runPool(delays, 2, async (ms, index) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, ms));
    active -= 1;
    return index * 10;
  });
  assert.equal(peak, 2);
  assert.deepEqual(results, [0, 10, 20, 30, 40]);
});
