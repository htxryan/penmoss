// Coverage per package (scripts/coverage.mjs, PEN-402): which packages it measures, how it reads
// vitest's and Kover's reports, and when a run counts as a drop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compare, fromKover, fromVitest, summary, vitestPackages } from './coverage.mjs';

test('measures every package whose tests run under vitest', () => {
  const names = vitestPackages().map((pkg) => pkg.name);
  for (const name of [
    'core',
    'model',
    'editor',
    'git-notebook',
    'web',
    'desktop',
    'relay',
    'telemetry',
    'telemetry-dashboard',
    'android-editor',
  ]) {
    assert.ok(names.includes(name), `${name} is measured`);
  }
  for (const { dir, config } of vitestPackages()) {
    assert.match(
      readFileSync(`${dir}/${config}`, 'utf8'),
      /sharedTest\(/,
      `${dir}/${config} turns coverage on through sharedTest`,
    );
  }
});

test("reads vitest's summary and Kover's report-level counters", () => {
  assert.deepEqual(
    fromVitest({
      total: {
        lines: { pct: 86.19 },
        branches: { pct: 71.86 },
        statements: { pct: 82 },
        functions: { pct: 85.7 },
      },
    }),
    { lines: 86.19, branches: 71.86, statements: 82, functions: 85.7 },
  );
  const xml =
    '<report name="engine-git"><package name="a"><counter type="LINE" missed="9" covered="1"/></package>' +
    '<counter type="INSTRUCTION" missed="10" covered="30"/><counter type="BRANCH" missed="1" covered="3"/>' +
    '<counter type="LINE" missed="25" covered="75"/></report>';
  assert.deepEqual(fromKover(xml), { lines: 75, branches: 75 });
});

test('a fall of more than the margin in lines or branches is a drop, and a failed run too', () => {
  const base = {
    commit: 'a',
    at: '',
    packages: {
      core: { lines: 90, branches: 80 },
      model: { lines: 86, branches: 72 },
      ui: { lines: 50, branches: 40 },
    },
  };
  const head = {
    commit: 'b',
    at: '',
    packages: {
      core: { lines: 89.5, branches: 80 },
      model: { lines: 86, branches: 70.5 },
      ui: /** @type {const} */ ({ failed: true }),
    },
  };
  const { drops, table } = compare(base, head);
  assert.deepEqual(drops, ['model', 'ui']);
  assert.match(table, /\| model \| 86% \/ 72% \| 86% \/ 70\.5% \| \+0 \/ -1\.5 \*\*dropped\*\* \|/);
  assert.match(summary(head), /\| ui \| tests failed \| \|/);
});
