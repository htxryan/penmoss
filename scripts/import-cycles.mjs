#!/usr/bin/env node
/**
 * No import cycles in the Mac app's main process (`task lint`, PEN-411): a cycle there runs a
 * module before what it needs is ready, which shows only at launch. Follows each file's relative
 * imports and exports and names every group of files that reach each other.
 *
 *   node scripts/import-cycles.mjs [folder…]     (apps/desktop/src when none is named)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {string} dir
 * @returns {string[]}
 */
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * The files `file` imports or re-exports by a relative path.
 *
 * @param {string} file
 * @returns {string[]}
 */
function localImports(file) {
  return ts
    .preProcessFile(readFileSync(file, 'utf8'), true, true)
    .importedFiles.filter((each) => each.fileName.startsWith('.'))
    .flatMap((each) => {
      const base = resolve(dirname(file), each.fileName);
      const found = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(existsSync);
      return found ? [found] : [];
    });
}

/**
 * Every group of files under `dir` that import each other, each a sorted list of paths in `dir`.
 *
 * @param {string} dir
 * @returns {string[][]}
 */
export function importCycles(dir) {
  const graph = new Map(sources(dir).map((file) => [file, localImports(file)]));
  /** @param {string} start */
  const reachedFrom = (start) => {
    const seen = new Set(/** @type {string[]} */ ([]));
    const next = [...(graph.get(start) ?? [])];
    for (let file = next.pop(); file !== undefined; file = next.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      next.push(...(graph.get(file) ?? []));
    }
    return seen;
  };
  const reached = new Map([...graph.keys()].map((file) => [file, reachedFrom(file)]));
  const placed = new Set(/** @type {string[]} */ ([]));
  /** @type {string[][]} */
  const cycles = [];
  for (const [file, seen] of reached) {
    if (placed.has(file) || !seen.has(file)) continue;
    const group = [...seen].filter((other) => reached.get(other)?.has(file));
    for (const each of group) placed.add(each);
    cycles.push(group.map((each) => relative(dir, each)).sort());
  }
  return cycles;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dirs = process.argv.length > 2 ? process.argv.slice(2) : ['apps/desktop/src'];
  const problems = dirs.flatMap((dir) =>
    importCycles(resolve(ROOT, dir)).map((files) => `${dir}: ${files.join(' ↔ ')}`),
  );
  if (problems.length > 0) {
    console.error(`Import cycles (${problems.length}):\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log('No import cycles.');
}
