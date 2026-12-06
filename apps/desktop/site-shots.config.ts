import base from './playwright.config';
import { defineConfig } from '@playwright/test';

/**
 * penmoss.app's Mac screenshots (A1797): only test/e2e/site-shots.spec.ts, which the suite's own
 * config leaves out. Run by site/scripts/screenshots.mjs in the test VM, never on this screen (W10).
 */
export default defineConfig({
  ...base,
  testDir: './test/e2e',
  testIgnore: [],
  testMatch: 'site-shots.spec.ts',
});
