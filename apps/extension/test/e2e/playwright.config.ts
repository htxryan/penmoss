import { execFileSync } from 'node:child_process';
import { defineConfig } from '@playwright/test';

/**
 * Headless only on a Mac's own screen (W10, A1174): a headed, UI or debug run opens browser
 * windows on top of whatever Ryan is doing. Inside the test VM (`kern.hv_vmm_present` is 1) or
 * on Linux they may open.
 */
function refuseWindowsOnMacHost(): void {
  if (process.platform !== 'darwin') return;
  const windowed =
    ['--headed', '--ui', '--debug'].some((flag) => process.argv.includes(flag)) ||
    Boolean(process.env['PWDEBUG']) ||
    process.env['HEADED'] === '1';
  if (!windowed) return;
  let vm: boolean;
  try {
    vm =
      execFileSync('sysctl', ['-n', 'kern.hv_vmm_present'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() === '1';
  } catch {
    vm = false;
  }
  if (!vm) {
    throw new Error(
      'A headed, UI or debug Playwright run opens windows, which on a Mac happens only in the test ' +
        'VM, never on this screen (W10, docs/ci.md §8). Run it headless (`task extension:e2e`).',
    );
  }
}
refuseWindowsOnMacHost();

const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  outputDir: '../../test-results/e2e',
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  // A test that passes only on its retry fails the run (PEN-402): the retry keeps its trace, and
  // the flake gets fixed, not hidden.
  failOnFlakyTests: isCI,
  workers: 1,
  timeout: 60_000,
  reporter: isCI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'on-first-retry',
  },
});
