// The critical-scenario register (scripts/critical.mjs, PEN-402): every listed test still exists
// and runs, and the check catches one that is gone, renamed or skipped.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCENARIOS, check, problem } from './critical.mjs';

test('the register lists S1 to S14, each named once', () => {
  assert.deepEqual(
    SCENARIOS.map((scenario) => scenario.id),
    Array.from({ length: 14 }, (_, i) => `S${i + 1}`),
  );
});

test('every listed test still exists and is not skipped', () => {
  const { broken } = check();
  assert.deepEqual(
    broken.map(({ id, guard, why }) => `${id}: ${guard.file} › ${guard.title}: ${why}`),
    [],
    'restore the test, or name the test that now guards the scenario in scripts/critical.mjs',
  );
});

test('a scenario with no test says what will add one', () => {
  for (const scenario of SCENARIOS.filter((s) => s.tests.length === 0)) {
    assert.ok(scenario.pending, `${scenario.id} has no test and names no work that adds one`);
  }
});

test('a guard is broken when its file, its title or its running is gone', () => {
  const files = /** @type {Record<string, string>} */ ({
    'a.spec.ts': "test('keeps the text', async () => {});\ntest.skip('was skipped', () => {});",
    'B.kt': '@Test\nfun keepsTheText() {}\n@Ignore\n@Test\nfun wasIgnored() {}',
  });
  /** @param {string} path */
  const read = (path) => files[path] ?? null;
  assert.equal(problem({ file: 'a.spec.ts', title: 'keeps the text' }, read), null);
  assert.equal(
    problem({ file: 'gone.spec.ts', title: 'keeps the text' }, read),
    'its file is gone',
  );
  assert.equal(problem({ file: 'a.spec.ts', title: 'keeps text' }, read), 'no test has this title');
  assert.equal(problem({ file: 'a.spec.ts', title: 'was skipped' }, read), 'it is skipped');
  assert.equal(problem({ file: 'B.kt', title: 'keepsTheText' }, read), null);
  assert.equal(problem({ file: 'B.kt', title: 'keepsText' }, read), 'no test has this name');
  assert.equal(problem({ file: 'B.kt', title: 'wasIgnored' }, read), 'it is ignored');
});
