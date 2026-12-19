// What each package's stryker.config.mjs starts from (PEN-402): mutation testing of the critical
// files, run by hand (`task mutation -- <package>`), never in CI. Incremental, so a second run
// tests only the mutants of code or tests that changed; two at a time, as the heavy-job slots
// allow on a shared Mac (W12). Each package names the files it mutates.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * @param {readonly string[]} mutate the package's critical files, relative to it
 * @returns {Record<string, unknown>}
 */
export function strykerConfig(mutate) {
  return {
    // Resolved here: under pnpm, Stryker's core cannot find the runner from its own folder.
    plugins: [require.resolve('@stryker-mutator/vitest-runner')],
    testRunner: 'vitest',
    vitest: { configFile: 'vitest.config.ts' },
    coverageAnalysis: 'perTest',
    mutate: [...mutate],
    concurrency: 2,
    incremental: true,
    incrementalFile: 'coverage/mutation/incremental.json',
    reporters: ['clear-text', 'progress', 'html', 'json'],
    htmlReporter: { fileName: 'coverage/mutation/index.html' },
    jsonReporter: { fileName: 'coverage/mutation/report.json' },
    // A test that times itself is a budget and runs alone (A1244); here it would only be slow.
    timeoutMS: 60_000,
    // In the package itself, not a sandbox copy: a copy breaks the configs' ../../ paths (the
    // shared vitest and TypeScript configs). Stryker puts each file back when it ends, and on
    // Ctrl-C; `git status` shows any it could not.
    inPlace: true,
  };
}
