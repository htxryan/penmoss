// `task decision:next` (A1253): numbers follow main's, this checkout's and the ones already
// given out on this machine.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { maxDecision, parseCount, reserve } from './decision-next.mjs';

test('finds the highest A-number, whole words only', () => {
  assert.equal(maxDecision('| A12 | x (A7, amends A130) |\n| D66 | y |\nPA999 A1x'), 130);
  assert.equal(maxDecision('none'), 0);
});

test('takes one number, or --count from 1 to 20', () => {
  assert.equal(parseCount([]), 1);
  assert.equal(parseCount(['--count', '3']), 3);
  assert.equal(parseCount(['--count', '0']), null);
  assert.equal(parseCount(['--count', '21']), null);
  assert.equal(parseCount(['--count']), null);
});

test('a second session never gets the number the first one took', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'decisions-')), 'penmoss-dev', 'decision-numbers');
  const main = '| A1800 | on main |';
  assert.deepEqual(reserve(1, main, file), ['A1801']);
  // Main hasn't moved: the counter keeps the second session clear of the first.
  assert.deepEqual(reserve(2, main, file), ['A1802', 'A1803']);
  assert.equal(readFileSync(file, 'utf8'), '1803\n');
  // Main got ahead of the counter: numbers follow main.
  assert.deepEqual(reserve(1, '| A1900 |', file), ['A1901']);
  // A counter that isn't a number counts as none.
  writeFileSync(file, 'junk\n');
  assert.deepEqual(reserve(1, main, file), ['A1801']);
});
