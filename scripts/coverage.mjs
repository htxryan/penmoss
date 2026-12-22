#!/usr/bin/env node
// Line and branch coverage per package, and two runs compared (PEN-402). The refactor may not
// lower a touched package's coverage by more than a point; this is how that is read.
//
//   node scripts/coverage.mjs run [<package>…] [--kover <name>=<report.xml>]… [--out <file>]
//       Each package's unit tests under `vitest run --coverage` (scripts/vitest-shared.mjs turns
//       on v8 coverage of its src/), one after another, every package with a vitest config when
//       none is named (names without @penmoss/). --kover adds an Android engine's Kover XML
//       report. Writes coverage/packages.json (or --out) and prints its table.
//   node scripts/coverage.mjs summary <coverage.json>
//   node scripts/coverage.mjs compare <base.json> <head.json> [--margin 1] [--fail]
//       A package's line or branch percentage more than the margin (points) under the base's is
//       a drop; with --fail, any drop exits 1.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ lines: number, branches: number, statements?: number, functions?: number }} Totals */
/** @typedef {{ commit: string | null, at: string, packages: Record<string, Totals | { failed: true }> }} Coverage */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Every workspace package with a vitest config: its name without @penmoss/, its folder, and its
 * primary vitest config file (`vitest.config.ts` or `vitest.workers.config.ts`).
 *
 * @param {string} [base]
 * @returns {{ name: string, dir: string, config: string }[]}
 */
export function vitestPackages(base = root) {
  const dirs = ['apps', 'packages', 'plugins']
    .flatMap((top) =>
      readdirSync(join(base, top), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(base, top, entry.name)),
    )
    .concat(join(base, 'apps/android/editor'));
  /** @type {{ name: string, dir: string, config: string }[]} */
  const out = [];
  for (const dir of dirs) {
    if (!existsSync(join(dir, 'package.json'))) continue;
    const config = existsSync(join(dir, 'vitest.config.ts'))
      ? 'vitest.config.ts'
      : existsSync(join(dir, 'vitest.workers.config.ts'))
        ? 'vitest.workers.config.ts'
        : null;
    if (!config) continue;
    out.push({
      name: String(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name).replace(
        /^@penmoss\//,
        '',
      ),
      dir,
      config,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The totals of vitest's coverage-summary.json.
 *
 * @param {{ total: Record<string, { pct: number }> }} summary
 * @returns {Totals}
 */
export function fromVitest(summary) {
  const pct = (/** @type {string} */ key) => Number(summary.total[key]?.pct ?? 0);
  return {
    lines: pct('lines'),
    branches: pct('branches'),
    statements: pct('statements'),
    functions: pct('functions'),
  };
}

/**
 * The report-level totals of a Kover (JaCoCo-format) XML report: its last LINE and BRANCH
 * counters, which are the report's own.
 *
 * @param {string} xml
 * @returns {Totals}
 */
export function fromKover(xml) {
  /** @type {(type: string) => number} */
  const pct = (type) => {
    const all = [
      ...xml.matchAll(
        new RegExp(`<counter type="${type}" missed="(\\d+)" covered="(\\d+)"\\s*/>`, 'g'),
      ),
    ];
    const last = all.at(-1);
    if (!last) return 0;
    const missed = Number(last[1]);
    const covered = Number(last[2]);
    return missed + covered === 0 ? 100 : Math.round((covered / (missed + covered)) * 10000) / 100;
  };
  return { lines: pct('LINE'), branches: pct('BRANCH') };
}

/**
 * A Markdown table of one coverage file.
 *
 * @param {Coverage} coverage
 */
export function summary(coverage) {
  const rows = Object.entries(coverage.packages).map(([name, totals]) =>
    'failed' in totals
      ? `| ${name} | tests failed | |`
      : `| ${name} | ${totals.lines}% | ${totals.branches}% |`,
  );
  return [
    `**Coverage** (${coverage.commit?.slice(0, 8) ?? 'no commit'})`,
    '',
    '| Package | Lines | Branches |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

/**
 * Each package of `head` beside `base`'s, and those whose lines or branches fell more than
 * `margin` points.
 *
 * @param {Coverage} base
 * @param {Coverage} head
 * @param {number} [margin]
 */
export function compare(base, head, margin = 1) {
  /** @type {string[]} */
  const rows = [];
  /** @type {string[]} */
  const drops = [];
  for (const [name, now] of Object.entries(head.packages)) {
    const was = base.packages[name];
    if (!was || 'failed' in was || 'failed' in now) {
      rows.push(
        `| ${name} | ${was && !('failed' in was) ? `${was.lines}% / ${was.branches}%` : ''} | ${'failed' in now ? 'tests failed' : `${now.lines}% / ${now.branches}%`} | |`,
      );
      if ('failed' in now) drops.push(name);
      continue;
    }
    const lines = Math.round((now.lines - was.lines) * 100) / 100;
    const branches = Math.round((now.branches - was.branches) * 100) / 100;
    const dropped = lines < -margin || branches < -margin;
    if (dropped) drops.push(name);
    rows.push(
      `| ${name} | ${was.lines}% / ${was.branches}% | ${now.lines}% / ${now.branches}% | ${lines >= 0 ? '+' : ''}${lines} / ${branches >= 0 ? '+' : ''}${branches}${dropped ? ' **dropped**' : ''} |`,
    );
  }
  const table = [
    `**Coverage compared** (lines / branches): a fall of more than ${margin} point is a drop`,
    '',
    '| Package | Base | Head | Change |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  return { table, drops };
}

const commit = () => {
  const out = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return out.status === 0 ? out.stdout.trim() : null;
};

/**
 * Runs one package's unit tests with coverage and reads its summary.
 *
 * @param {{ name: string, dir: string, config?: string }} pkg
 * @returns {Totals | { failed: true }}
 */
function measure(pkg) {
  const configArgs =
    pkg.config && pkg.config !== 'vitest.config.ts' ? ['--config', pkg.config] : [];
  const run = spawnSync(
    'pnpm',
    [
      '--filter',
      `@penmoss/${pkg.name}`,
      'exec',
      'vitest',
      'run',
      ...configArgs,
      '--coverage',
      '--coverage.reportOnFailure',
    ],
    { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] },
  );
  const file = join(pkg.dir, 'coverage', 'coverage-summary.json');
  if (run.status !== 0 || !existsSync(file)) return { failed: true };
  return fromVitest(JSON.parse(readFileSync(file, 'utf8')));
}

/** @param {string[]} argv */
function main(argv) {
  const [command, ...rest] = argv;
  /** @type {(name: string) => string | null} */
  const flag = (name) => {
    const at = rest.indexOf(name);
    if (at < 0) return null;
    const [, value] = rest.splice(at, 2);
    return value ?? null;
  };
  /** @type {(file: string | undefined) => Coverage} */
  const read = (file) => {
    if (file === undefined) throw new Error('coverage.mjs: a coverage file is missing');
    return JSON.parse(readFileSync(file, 'utf8'));
  };
  if (command === 'run') {
    /** @type {string[]} */
    const kover = [];
    for (let next = flag('--kover'); next !== null; next = flag('--kover')) kover.push(next);
    const out = flag('--out') ?? join(root, 'coverage', 'packages.json');
    const all = vitestPackages();
    const unknown = rest.filter((name) => !all.some((pkg) => pkg.name === name));
    if (unknown.length) throw new Error(`coverage.mjs: no vitest package ${unknown.join(', ')}`);
    /** @type {Coverage} */
    const coverage = {
      commit: process.env['GITHUB_SHA'] ?? commit(),
      at: new Date().toISOString(),
      packages: {},
    };
    for (const pkg of rest.length ? all.filter((p) => rest.includes(p.name)) : all) {
      coverage.packages[pkg.name] = measure(pkg);
    }
    for (const entry of kover) {
      const at = entry.indexOf('=');
      if (at < 1) throw new Error(`coverage.mjs: --kover <name>=<report.xml>, not ${entry}`);
      coverage.packages[entry.slice(0, at)] = fromKover(readFileSync(entry.slice(at + 1), 'utf8'));
    }
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(coverage, null, 2)}\n`);
    process.stdout.write(summary(coverage));
    return Object.values(coverage.packages).some((totals) => 'failed' in totals) ? 1 : 0;
  }
  if (command === 'summary') {
    process.stdout.write(summary(read(rest[0])));
    return 0;
  }
  if (command === 'compare') {
    const margin = Number(flag('--margin') ?? '1');
    const fail = rest.includes('--fail');
    const [base, head] = rest.filter((arg) => arg !== '--fail');
    const result = compare(read(base), read(head), margin);
    process.stdout.write(result.table);
    return fail && result.drops.length > 0 ? 1 : 0;
  }
  process.stderr.write(
    'node scripts/coverage.mjs run [<package>…] [--kover <name>=<report.xml>] [--out <file>] | summary <coverage.json> | compare <base.json> <head.json> [--margin 1] [--fail]\n',
  );
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
