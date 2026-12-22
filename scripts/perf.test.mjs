// The budgets' one way to report (scripts/budget.mjs) and their numbers gathered and compared
// (scripts/perf.mjs), PEN-402.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { budget, median, p95 } from './budget.mjs';
import { collect, compare, eagerFiles, sizes, summary } from './perf.mjs';

const PERF = fileURLToPath(new URL('./perf.mjs', import.meta.url));
const scratch = () => mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'penmoss-perf-'));

describe('budget', () => {
  it('prints a [budget] line, appends to $PENMOSS_PERF_OUT, and passes under its limit', () => {
    const out = join(scratch(), 'perf.jsonl');
    const logged = [];
    const log = console.log;
    const before = process.env['PENMOSS_PERF_OUT'];
    console.log = (line) => logged.push(line);
    process.env['PENMOSS_PERF_OUT'] = out;
    try {
      assert.equal(budget('diff: a long note', 12.345, 200), 12.345);
      budget('size: dist JavaScript', 812.4, null, { unit: 'kB' });
    } finally {
      console.log = log;
      if (before === undefined) delete process.env['PENMOSS_PERF_OUT'];
      else process.env['PENMOSS_PERF_OUT'] = before;
    }
    assert.deepEqual(logged, [
      '[budget] diff: a long note: 12.35 ms (limit 200 ms, 6%)',
      '[budget] size: dist JavaScript: 812 kB',
    ]);
    assert.deepEqual(
      readFileSync(out, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
      [
        { name: 'diff: a long note', value: 12.345, limit: 200, unit: 'ms' },
        { name: 'size: dist JavaScript', value: 812.4, limit: null, unit: 'kB' },
      ],
    );
  });

  it('fails over its limit, saying by how much', () => {
    const log = console.log;
    console.log = () => undefined;
    try {
      assert.throws(() => budget('switch', 151, 150), /switch: 151 ms, over its 150 ms/);
      assert.throws(() => budget('switch', Number.NaN, 150), /not a number/);
    } finally {
      console.log = log;
    }
  });

  it('takes medians and p95s as the budgets do', () => {
    assert.equal(median([5, 1, 3]), 3);
    assert.equal(median([4, 1, 3, 2]), 3);
    assert.equal(p95(Array.from({ length: 100 }, (_, i) => i + 1)), 95);
  });
});

describe('perf', () => {
  it("collects the lines Android's instrumented tests log, with or without a limit", () => {
    assert.deepEqual(
      collect([
        '[budget] android: launch to the notes list, median of 5: 230 ms (limit 5000 ms) of [1, 2]',
        '[budget] android: page search (200 notes), p95 of 40: 21.4 ms (limit 60.0 ms); p50=9.0 ms',
        '[budget] android: typing in a 10,000-word note, p95 of 90: 48.2 ms (ceiling 400.0 ms); slowest',
        '[budget] android: page search (500 notes diagnostic), p95 of 40: 44.0 ms; p50=20.1 ms',
      ]),
      [
        {
          name: 'android: launch to the notes list, median of 5',
          value: 230,
          limit: 5000,
          unit: 'ms',
        },
        { name: 'android: page search (200 notes), p95 of 40', value: 21.4, limit: 60, unit: 'ms' },
        {
          name: 'android: typing in a 10,000-word note, p95 of 90',
          value: 48.2,
          limit: 400,
          unit: 'ms',
        },
        {
          name: 'android: page search (500 notes diagnostic), p95 of 40',
          value: 44,
          limit: null,
          unit: 'ms',
        },
      ],
    );
  });

  it('collects the last number of each budget, in first-seen order', () => {
    assert.deepEqual(
      collect([
        '{"name":"a","value":1,"limit":10,"unit":"ms"}',
        '',
        '{"name":"b","value":2,"limit":null}',
        '{"name":"a","value":3,"limit":10,"unit":"ms"}',
      ]),
      [
        { name: 'a', value: 3, limit: 10, unit: 'ms' },
        { name: 'b', value: 2, limit: null, unit: 'ms' },
      ],
    );
    assert.throws(() => collect(['{"name":"a"}']), /Not a budget/);
  });

  it('sizes a build: its JavaScript and CSS, gzipped too, and its largest script', () => {
    const dist = scratch();
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'assets', 'a.js'), 'x'.repeat(2048));
    writeFileSync(join(dist, 'assets', 'b.js'), 'y'.repeat(1024));
    writeFileSync(join(dist, 'assets', 'c.css'), 'z'.repeat(1024));
    writeFileSync(join(dist, 'index.html'), '<!doctype html>');
    const found = Object.fromEntries(sizes(dist, 'web').map((s) => [s.name, s.value]));
    assert.equal(found['size: web JavaScript'], 3);
    assert.equal(found['size: web CSS'], 1);
    assert.equal(found['size: web largest script'], 2);
    assert.ok(found['size: web JavaScript, gzipped'] < 1);
    assert.equal(found['size: web eager JavaScript and CSS, gzipped'], undefined);
  });

  it('sizes what index.html loads before the app starts, and counts .mjs as JavaScript', () => {
    const dist = scratch();
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'assets', 'main.js'), 'm'.repeat(4096));
    writeFileSync(join(dist, 'assets', 'pre.js'), 'p'.repeat(1024));
    writeFileSync(join(dist, 'assets', 'late.js'), 'l'.repeat(8192));
    writeFileSync(join(dist, 'assets', 'app.css'), 'c'.repeat(512));
    writeFileSync(join(dist, 'runner.mjs'), 'r'.repeat(1024));
    writeFileSync(
      join(dist, 'index.html'),
      '<link rel="icon" href="/favicon.svg" /><script type="module" crossorigin src="/assets/main.js"></script>' +
        '<link rel="modulepreload" crossorigin href="/assets/pre.js"><link rel="stylesheet" href="/assets/app.css">' +
        '<script src="https://example.com/x.js"></script>',
    );
    assert.deepEqual(eagerFiles(dist), ['assets/main.js', 'assets/pre.js', 'assets/app.css']);
    const found = Object.fromEntries(sizes(dist, 'web').map((s) => [s.name, s.value]));
    assert.equal(found['size: web JavaScript'], 14);
    assert.ok(found['size: web eager JavaScript and CSS, gzipped'] > 0);
  });

  const perf = (budgets) => ({ commit: 'abcdef1234', at: '', runner: 'Linux, 4 CPUs', budgets });

  it('summarises a perf.json as a table', () => {
    const table = summary(
      perf([
        { name: 'typing p95', value: 9.5, limit: 16, unit: 'ms' },
        { name: 'size: web JavaScript', value: 812.4, limit: null, unit: 'kB' },
      ]),
    );
    assert.match(table, /Linux, 4 CPUs, abcdef12/);
    assert.match(table, /\| typing p95 \| 9\.5 ms \| 16 ms \| 59% \|/);
    assert.match(table, /\| size: web JavaScript \| 812 kB \| {2}\| {2}\|/);
  });

  it('compares two runs: a change over the margin is a regression; new and gone ones are listed', () => {
    const { table, regressions } = compare(
      perf([
        { name: 'switch', value: 100, limit: 150, unit: 'ms' },
        { name: 'search', value: 50, limit: 150, unit: 'ms' },
        { name: 'old', value: 1, limit: null, unit: 'ms' },
      ]),
      perf([
        { name: 'switch', value: 120, limit: 150, unit: 'ms' },
        { name: 'search', value: 40, limit: 150, unit: 'ms' },
        { name: 'fresh', value: 7, limit: null, unit: 'ms' },
      ]),
      0.15,
    );
    assert.deepEqual(regressions, ['switch']);
    assert.match(table, /\| switch \| 100 ms \| 120 ms \| \+20% \*\*over the margin\*\* \|/);
    assert.match(table, /\| search \| 50 ms \| 40 ms \| −20% \|/);
    assert.match(table, /\| fresh \| \| 7 ms \| new \|/);
    assert.match(table, /\| old \| 1 ms \| \| gone \|/);
  });

  it('runs from the command line, and compare --fail exits 1 on a regression', () => {
    const dir = scratch();
    const jsonl = join(dir, 'out.jsonl');
    writeFileSync(jsonl, '{"name":"switch","value":100,"limit":150,"unit":"ms"}\n');
    const collected = spawnSync(process.execPath, [PERF, 'collect', jsonl], { encoding: 'utf8' });
    assert.equal(collected.status, 0, collected.stderr);
    const base = join(dir, 'base.json');
    writeFileSync(base, collected.stdout);
    assert.equal(JSON.parse(collected.stdout).budgets[0].value, 100);
    const dist = join(dir, 'dist');
    mkdirSync(dist);
    writeFileSync(join(dist, 'a.js'), 'x'.repeat(1024));
    const sized = spawnSync(process.execPath, [PERF, 'collect', jsonl, '--sizes', `web=${dist}`], {
      encoding: 'utf8',
    });
    assert.deepEqual(
      JSON.parse(sized.stdout)
        .budgets.map((b) => b.name)
        .slice(0, 2),
      ['switch', 'size: web JavaScript'],
    );
    const head = join(dir, 'head.json');
    writeFileSync(
      head,
      JSON.stringify(perf([{ name: 'switch', value: 130, limit: 150, unit: 'ms' }])),
    );
    const run = (...args) => spawnSync(process.execPath, [PERF, ...args], { encoding: 'utf8' });
    assert.equal(run('compare', base, head).status, 0);
    assert.equal(run('compare', base, head, '--fail').status, 1);
    assert.equal(run('compare', base, head, '--margin', '0.5', '--fail').status, 0);
    assert.equal(run('nonsense').status, 2);
  });
});
