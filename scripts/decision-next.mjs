#!/usr/bin/env node
// `task decision:next`: the next decision number for a row added to docs/decisions.md (A1253).
// It follows the highest A-number on origin/main (fetched now), in this checkout, and already
// given out on this machine, which a counter file keeps: several sessions share one Mac (W12),
// and two of them reading main alone would both take the same number.
//
//   node scripts/decision-next.mjs [--count n]     prints n numbers (1 to 20), one per line
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DECISIONS = 'docs/decisions.md';

/** The highest `A<n>` decision number in a text. */
export function maxDecision(/** @type {string} */ text) {
  let max = 0;
  for (const m of text.matchAll(/\bA(\d{1,5})\b/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** `--count n`: how many numbers to reserve (1 to 20), or null for a bad one. */
export function parseCount(/** @type {readonly string[]} */ args) {
  if (!args.includes('--count')) return 1;
  const n = Number(args[args.indexOf('--count') + 1]);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : null;
}

/**
 * Reserves `count` numbers after the highest in `known` and in the counter file, and records
 * the new highest there.
 * @param {number} count
 * @param {string} known the decision logs to follow: main's and this checkout's
 * @param {string} counterFile
 */
export function reserve(count, known, counterFile) {
  const reserved = existsSync(counterFile) ? Number(readFileSync(counterFile, 'utf8').trim()) : 0;
  const start = Math.max(maxDecision(known), Number.isInteger(reserved) ? reserved : 0);
  mkdirSync(dirname(counterFile), { recursive: true });
  writeFileSync(counterFile, `${start + count}\n`);
  return Array.from({ length: count }, (_, i) => `A${start + i + 1}`);
}

/** The counter every checkout on this machine shares. */
const counterFile = (home = homedir()) => join(home, '.config', 'penmoss-dev', 'decision-numbers');

function main() {
  const count = parseCount(process.argv.slice(2));
  if (count === null) {
    console.error('decision:next: --count takes a whole number from 1 to 20');
    process.exit(2);
  }
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  git('fetch', '--quiet', '--no-tags', 'origin', 'main');
  const own = join(repo, DECISIONS);
  const known = `${git('show', `origin/main:${DECISIONS}`)}\n${existsSync(own) ? readFileSync(own, 'utf8') : ''}`;
  for (const number of reserve(count, known, counterFile())) console.log(number);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`decision:next: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
