// ESLint over the repository, one workspace at a time (A1785). Type-aware linting keeps a
// TypeScript program for each tsconfig it meets until the run ends: across the whole repository
// that was 22 programs and about 4 GB of heap, and `eslint .` ran out of memory now and then.
// Each workspace in its own process holds only its own programs, and the rest of the repository
// (root scripts, .github) goes last, in one more.
// `node scripts/eslint-split.mjs [eslint args…]`: the args go to every run.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const parents = ['apps', 'packages', 'tools'];
const workspaces = [
  ...parents.flatMap((parent) =>
    readdirSync(join(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}`),
  ),
  'site',
].filter((dir) => existsSync(join(root, dir)));

const extra = process.argv.slice(2);
const heap = `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=4096`.trim();
const runs = [
  ...workspaces.map((dir) => [dir]),
  // Everything else: what no workspace holds.
  ['.', ...[...parents, 'site'].flatMap((dir) => ['--ignore-pattern', `${dir}/`])],
];

let failed = false;
for (const args of runs) {
  const result = spawnSync(
    'pnpm',
    ['exec', 'eslint', '--no-error-on-unmatched-pattern', ...args, ...extra],
    { cwd: root, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: heap } },
  );
  if (result.status !== 0) {
    failed = true;
    console.error(`eslint-split: eslint ${args[0]} failed (${result.status ?? result.signal})`);
  }
}
process.exit(failed ? 1 : 0);
