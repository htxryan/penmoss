#!/usr/bin/env node
// One place for the three Cloudflare Workers' Wrangler types (PEN-411):
//   - verifies all three wrangler.jsonc files declare the same compatibility_date and
//     compatibility_flags so they can share types/workers-runtime.d.ts;
//   - generates or checks types/workers-runtime.d.ts once (from apps/relay);
//   - generates or checks each Worker's own worker-configuration.d.ts.
//
//   node scripts/workers-types.mjs                 # write runtime + all 3 Env files
//   node scripts/workers-types.mjs --check         # check agreement + runtime + all 3 Env files
//   node scripts/workers-types.mjs --check --runtime-only
//                                                  # check agreement + shared runtime once
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The three Workers that share types/workers-runtime.d.ts.
 *
 * @typedef {{ dir: string, filter: string, extraArgs: readonly string[] }} WorkerSpec
 */
/** @type {readonly WorkerSpec[]} */
const WORKERS = [
  { dir: 'apps/relay', filter: '@penmoss/relay', extraArgs: [] },
  { dir: 'apps/telemetry', filter: '@penmoss/telemetry', extraArgs: [] },
  {
    dir: 'apps/telemetry-dashboard',
    filter: '@penmoss/telemetry-dashboard',
    extraArgs: ['--strict-vars', 'false'],
  },
];

/**
 * Strip line comments, block comments, and trailing commas from JSONC while leaving strings intact.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripJsonc(text) {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * Read a Worker's compatibility settings from its wrangler.jsonc.
 *
 * @param {string} file
 * @returns {{ compatibilityDate: string, compatibilityFlags: string[] }}
 */
function readCompatibility(file) {
  const parsed = /** @type {{ compatibility_date?: unknown, compatibility_flags?: unknown }} */ (
    JSON.parse(stripJsonc(readFileSync(file, 'utf8')))
  );
  const compatibilityDate =
    typeof parsed.compatibility_date === 'string' ? parsed.compatibility_date : '';
  const compatibilityFlags = Array.isArray(parsed.compatibility_flags)
    ? parsed.compatibility_flags.map(String).sort()
    : [];
  return { compatibilityDate, compatibilityFlags };
}

/**
 * Ensure every Worker declares the same compatibility_date and compatibility_flags so the shared
 * types/workers-runtime.d.ts stays valid for all of them.
 *
 * @param {string} [base]
 * @param {readonly { dir: string }[]} [workers]
 * @returns {{ compatibilityDate: string, compatibilityFlags: string[] }}
 */
export function checkCompatibilityAgreement(base = root, workers = WORKERS) {
  const first = workers[0];
  if (!first) throw new Error('workers-types: no Workers configured');
  const expected = readCompatibility(join(base, first.dir, 'wrangler.jsonc'));
  if (!expected.compatibilityDate) {
    throw new Error(`workers-types: ${first.dir}/wrangler.jsonc is missing compatibility_date`);
  }
  for (const worker of workers.slice(1)) {
    const actual = readCompatibility(join(base, worker.dir, 'wrangler.jsonc'));
    if (
      actual.compatibilityDate !== expected.compatibilityDate ||
      actual.compatibilityFlags.join(',') !== expected.compatibilityFlags.join(',')
    ) {
      throw new Error(
        `workers-types: ${worker.dir}/wrangler.jsonc (${actual.compatibilityDate} [${actual.compatibilityFlags.join(', ')}]) ` +
          `differs from ${first.dir}/wrangler.jsonc (${expected.compatibilityDate} [${expected.compatibilityFlags.join(', ')}])`,
      );
    }
  }
  return expected;
}

/**
 * @param {string} filter
 * @param {readonly string[]} args
 */
function runWrangler(filter, args) {
  const result = spawnSync('pnpm', ['--filter', filter, 'exec', 'wrangler', ...args], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/** @param {readonly string[]} argv */
function main(argv) {
  const check = argv.includes('--check');
  const runtimeOnly = argv.includes('--runtime-only');
  checkCompatibilityAgreement();

  const runtimeArgs = [
    'types',
    '--include-env=false',
    ...(check ? ['--check'] : []),
    '../../types/workers-runtime.d.ts',
  ];
  const first = WORKERS[0];
  if (!first) throw new Error('workers-types: no Workers configured');
  runWrangler(first.filter, runtimeArgs);

  if (runtimeOnly) return;

  for (const worker of WORKERS) {
    runWrangler(worker.filter, [
      'types',
      '--include-runtime=false',
      ...worker.extraArgs,
      '--env-file',
      '/dev/null',
      ...(check ? ['--check'] : []),
    ]);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
