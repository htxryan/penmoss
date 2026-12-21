// ESLint over the repository, one workspace at a time (A1785). Type-aware linting keeps a
// TypeScript program for each tsconfig it meets until the run ends: across the whole repository
// that was 22 programs and about 4 GB of heap, and `eslint .` ran out of memory now and then.
// Each workspace in its own process holds only its own programs, and the rest of the repository
// (root scripts, .github) goes last, in one more.
//
// In CI, two workspaces lint at once (2 × 4 GB heap fits the 16 GB ubuntu-latest runner); locally
// concurrency defaults to 1 so several sessions share this Mac calmly (W12). Override with
// `PENMOSS_ESLINT_CONCURRENCY=<n>`.
//
// `node scripts/eslint-split.mjs [eslint args…]`: the args go to every run.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PARENTS = ['apps', 'packages'];

/**
 * Discovers the workspace argument lists to pass to ESLint, ending with the root catch-all run.
 * @param {string} root
 * @returns {string[][]}
 */
export function discoverRuns(root) {
  const workspaces = [
    ...PARENTS.flatMap((parent) => {
      const parentDir = join(root, parent);
      if (!existsSync(parentDir)) return [];
      return readdirSync(parentDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${parent}/${entry.name}`);
    }),
    'site',
  ].filter((dir) => existsSync(join(root, dir)));

  return [
    ...workspaces.map((dir) => [dir]),
    // Everything else: what no workspace holds.
    ['.', ...[...PARENTS, 'site'].flatMap((dir) => ['--ignore-pattern', `${dir}/`])],
  ];
}

/**
 * Picks how many ESLint processes run at once: explicit `PENMOSS_ESLINT_CONCURRENCY`, else 2 in CI
 * and 1 locally.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {number}
 */
export function eslintConcurrency(env = process.env) {
  const raw = env.PENMOSS_ESLINT_CONCURRENCY;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  }
  return env.CI ? 2 : 1;
}

/**
 * Runs `items` through `worker` with at most `concurrency` in flight at once, returning results
 * in input order.
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
export async function runPool(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  /** @type {R[]} */
  const results = new Array(items.length);
  let next = 0;

  async function pull() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(/** @type {T} */ (items[index]), index);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => pull()));
  return results;
}

/**
 * Runs one ESLint child process and buffers its stdout/stderr so concurrent runs never interleave.
 * @param {string} root
 * @param {readonly string[]} args
 * @param {readonly string[]} extra
 * @param {string} heap
 * @returns {Promise<{ label: string; code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>}
 */
function runEslint(root, args, extra, heap) {
  const label = args[0] ?? '.';
  return new Promise((resolve, reject) => {
    const child = spawn(
      'pnpm',
      ['exec', 'eslint', '--no-error-on-unmatched-pattern', ...args, ...extra],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_OPTIONS: heap } },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      resolve({ label, code, signal, stdout, stderr });
    });
  });
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const extra = process.argv.slice(2);
  const heap = `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=4096`.trim();
  const runs = discoverRuns(root);
  const concurrency = eslintConcurrency();

  let failed = false;
  await runPool(runs, concurrency, async (args) => {
    const result = await runEslint(root, args, extra, heap);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.code !== 0) {
      failed = true;
      console.error(
        `eslint-split: eslint ${result.label} failed (${result.code ?? result.signal})`,
      );
    }
    return result;
  });

  process.exit(failed ? 1 : 0);
}

const isEntry =
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (isEntry) {
  await main();
}
