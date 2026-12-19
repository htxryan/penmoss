import { defineConfig, devices } from '@playwright/test';

import { relayE2ePort } from '../../../../scripts/checkout-ports.mjs';

/**
 * The browser app end to end (PEN-20): this relay under `wrangler dev`, signed in through a fake
 * GitHub that holds one notebook, and the app it serves at `/app` in headless Chromium, at a
 * phone's size and a laptop's. `global-setup.ts` builds the app, starts both servers and
 * sets the relay up. Run by `task relay:e2e`. Headless only (W10).
 */
const port = relayE2ePort();
const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: '.',
  outputDir: `../../test-results/relay-e2e-${port}`,
  globalSetup: './global-setup.ts',
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  // A test that passes only on its retry fails the run (PEN-402): the retry keeps its trace, and
  // the flake gets fixed, not hidden.
  failOnFlakyTests: isCI,
  // One relay, one notebook: the tests share them, one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  reporter: isCI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://localhost:${port}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } } },
    {
      name: 'laptop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
});
