#!/usr/bin/env node
// The budgets' numbers as one file, and two such files compared (PEN-402).
//
//   node scripts/perf.mjs collect <out.jsonl>… [--sizes [<label>=]<dist>] > perf.json
//       What scripts/budget.mjs appended to $PENMOSS_PERF_OUT, or the `[budget]` lines of a log
//       (Android's instrumented tests), one entry a budget (a budget reported twice keeps its
//       last number), and with --sizes each built bundle's size: the
//       JavaScript and CSS under <dist>, raw and gzipped, and the largest script.
//   node scripts/perf.mjs summary <perf.json>
//       A Markdown table of it, for a job's step summary.
//   node scripts/perf.mjs compare <base.json> <head.json> [--margin 0.15] [--fail]
//       Each budget's change. A number more than the margin (a fraction) over the base's is a
//       regression; with --fail, any regression exits 1. Budgets only one side has are listed.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { cpus, platform } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** @typedef {{ name: string, value: number, limit: number | null, unit: string }} Budget */
/** @typedef {{ commit: string | null, at: string, runner: string, budgets: Budget[] }} Perf */

/** `[budget] <name>: 230 ms (limit 5000 ms) …`, as an Android instrumented test logs it. */
const LOGGED =
  /^\[budget\] (.+?): (\d+(?:\.\d+)?) (\S+?)(?=[\s;,]|$)(?: \((?:limit|ceiling) (\d+(?:\.\d+)?) )?/;

/**
 * One line's budget: a JSON object, or a logged `[budget]` line.
 *
 * @param {string} line
 * @returns {{ name?: unknown, value?: unknown, limit?: number | null, unit?: string | undefined }}
 */
function entryOf(line) {
  const logged = LOGGED.exec(line);
  if (!logged) return JSON.parse(line);
  const [, name, value, unit, limit] = logged;
  return { name, value: Number(value), limit: limit === undefined ? null : Number(limit), unit };
}

/**
 * The entries of JSON-lines files and logs, the last of each name kept, in first-seen order.
 *
 * @param {Iterable<string>} lines
 * @returns {Budget[]}
 */
export function collect(lines) {
  /** @type {Map<string, Budget>} */
  const byName = new Map();
  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = entryOf(line);
    if (
      typeof entry.name !== 'string' ||
      typeof entry.value !== 'number' ||
      !Number.isFinite(entry.value)
    ) {
      throw new Error(`Not a budget: ${line}`);
    }
    byName.set(entry.name, {
      name: entry.name,
      value: entry.value,
      limit: entry.limit ?? null,
      unit: entry.unit ?? 'ms',
    });
  }
  return [...byName.values()];
}

/**
 * Every file under `dir`, as paths relative to it.
 *
 * @param {string} dir
 * @param {string} [base]
 * @returns {string[]}
 */
function filesUnder(dir, base = dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path, base) : [relative(base, path)];
  });
}

/**
 * The files a built app's index.html loads before it starts: its scripts, module preloads and
 * stylesheets, as paths under `dist`. None when it has no index.html.
 *
 * @param {string} dist
 * @returns {string[]}
 */
export function eagerFiles(dist) {
  let html;
  try {
    html = readFileSync(join(dist, 'index.html'), 'utf8');
  } catch {
    return [];
  }
  const tags = html.match(/<(?:script|link)\b[^>]*>/g) ?? [];
  return tags.flatMap((tag) => {
    const isScript = tag.startsWith('<script');
    if (!isScript && !/rel="(?:modulepreload|stylesheet)"/.test(tag)) return [];
    const url = /(?:src|href)="([^"]+)"/.exec(tag)?.[1];
    if (!url || /^[a-z]+:/i.test(url)) return [];
    return [url.replace(/^\//, '')];
  });
}

/**
 * A built app's bundle sizes in kB: its JavaScript and CSS, raw and gzipped, its largest script,
 * and, for an app with an index.html, what loads before it starts (eager), gzipped.
 *
 * @param {string} dist
 * @param {string} [label]
 * @returns {Budget[]}
 */
export function sizes(dist, label = relative(process.cwd(), dist) || dist) {
  const kb = (/** @type {number} */ bytes) => Math.round(bytes / 102.4) / 10;
  const totals = { js: 0, jsGzip: 0, css: 0, cssGzip: 0 };
  let largest = { path: '', bytes: 0 };
  for (const path of filesUnder(dist)) {
    const ext = extname(path);
    const type = ext === '.mjs' ? '.js' : ext;
    if (type !== '.js' && type !== '.css') continue;
    const bytes = readFileSync(join(dist, path));
    const key = type === '.js' ? 'js' : 'css';
    totals[key] += bytes.length;
    totals[`${key}Gzip`] += gzipSync(bytes).length;
    if (type === '.js' && bytes.length > largest.bytes) largest = { path, bytes: bytes.length };
  }
  const eager = eagerFiles(dist).reduce(
    (sum, path) => sum + gzipSync(readFileSync(join(dist, path))).length,
    0,
  );
  /** @type {(what: string, bytes: number) => Budget} */
  const entry = (what, bytes) => ({
    name: `size: ${label} ${what}`,
    value: kb(bytes),
    limit: null,
    unit: 'kB',
  });
  return [
    entry('JavaScript', totals.js),
    entry('JavaScript, gzipped', totals.jsGzip),
    entry('CSS', totals.css),
    entry('CSS, gzipped', totals.cssGzip),
    entry('largest script', largest.bytes),
    ...(eager > 0 ? [entry('eager JavaScript and CSS, gzipped', eager)] : []),
  ];
}

const commit = () => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};

/**
 * perf.json: where and when, and the budgets.
 *
 * @param {Budget[]} budgets
 * @returns {Perf}
 */
function perfFile(budgets) {
  return {
    commit: process.env['GITHUB_SHA'] ?? commit(),
    at: new Date().toISOString(),
    runner: `${process.env['RUNNER_OS'] ?? platform()}, ${cpus().length} CPUs`,
    budgets,
  };
}

/** @type {(value: number, unit: string) => string} */
const show = (value, unit) =>
  `${Math.abs(value) >= 100 ? Math.round(value) : Number(value.toFixed(2))} ${unit}`;

/**
 * A Markdown table of one perf.json.
 *
 * @param {Perf} perf
 */
export function summary(perf) {
  const rows = perf.budgets.map(
    (b) =>
      `| ${b.name} | ${show(b.value, b.unit)} | ${b.limit === null ? '' : show(b.limit, b.unit)} | ${
        b.limit === null ? '' : `${Math.round((b.value / b.limit) * 100)}%`
      } |`,
  );
  return [
    `**Budgets** (${perf.runner}, ${perf.commit?.slice(0, 8) ?? 'no commit'})`,
    '',
    '| Budget | Now | Limit | Of limit |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

/**
 * Each budget of `head` beside `base`'s, and the ones over `base` by more than `margin`.
 *
 * @param {Perf} base
 * @param {Perf} head
 * @param {number} [margin]
 */
export function compare(base, head, margin = 0.15) {
  const before = new Map(base.budgets.map((b) => [b.name, b]));
  const after = new Map(head.budgets.map((b) => [b.name, b]));
  /** @type {string[]} */
  const rows = [];
  /** @type {string[]} */
  const regressions = [];
  for (const b of head.budgets) {
    const was = before.get(b.name);
    if (!was) {
      rows.push(`| ${b.name} | | ${show(b.value, b.unit)} | new |`);
      continue;
    }
    const change = was.value === 0 ? 0 : (b.value - was.value) / was.value;
    const worse = change > margin;
    if (worse) regressions.push(b.name);
    const sign = change >= 0 ? '+' : '−';
    rows.push(
      `| ${b.name} | ${show(was.value, was.unit)} | ${show(b.value, b.unit)} | ${sign}${Math.abs(
        Math.round(change * 100),
      )}%${worse ? ' **over the margin**' : ''} |`,
    );
  }
  for (const b of base.budgets) {
    if (!after.has(b.name)) rows.push(`| ${b.name} | ${show(b.value, b.unit)} | | gone |`);
  }
  const table = [
    `**Budgets compared**: a change over ${Math.round(margin * 100)}% is a regression`,
    '',
    '| Budget | Base | Head | Change |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  return { table, regressions };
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
  if (command === 'collect') {
    /** @type {string[]} */
    const dists = [];
    for (let dist = flag('--sizes'); dist !== null; dist = flag('--sizes')) dists.push(dist);
    const budgets = collect(rest.flatMap((file) => readFileSync(file, 'utf8').split('\n')));
    for (const dist of dists) {
      const at = dist.indexOf('=');
      budgets.push(...(at > 0 ? sizes(dist.slice(at + 1), dist.slice(0, at)) : sizes(dist)));
    }
    process.stdout.write(`${JSON.stringify(perfFile(budgets), null, 2)}\n`);
    return 0;
  }
  /** @type {(file: string | undefined) => Perf} */
  const read = (file) => {
    if (file === undefined) throw new Error('perf.mjs: a perf.json is missing');
    return JSON.parse(readFileSync(file, 'utf8'));
  };
  if (command === 'summary') {
    process.stdout.write(summary(read(rest[0])));
    return 0;
  }
  if (command === 'compare') {
    const margin = Number(flag('--margin') ?? '0.15');
    const fail = rest.includes('--fail');
    const [base, head] = rest.filter((arg) => arg !== '--fail');
    const result = compare(read(base), read(head), margin);
    process.stdout.write(result.table);
    return fail && result.regressions.length > 0 ? 1 : 0;
  }
  process.stderr.write(
    'node scripts/perf.mjs collect <out.jsonl>… [--sizes [<label>=]<dist>] | summary <perf.json> | compare <base.json> <head.json> [--margin 0.15] [--fail]\n',
  );
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
