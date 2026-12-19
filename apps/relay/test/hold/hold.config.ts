import { defineConfig } from '@playwright/test';
// Local manual testing only (not committed): the browser app's e2e world, held open.
export default defineConfig({
  testDir: '.',
  globalSetup: '../e2e/global-setup.ts',
  timeout: 0,
  workers: 1,
  reporter: 'list',
});
