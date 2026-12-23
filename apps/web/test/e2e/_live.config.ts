import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: /_live\.spec\.ts/,
  workers: 1,
  reporter: 'list',
  outputDir: process.env['LIVE_OUT'] + '/pw',
  use: { ...devices['Desktop Chrome'], baseURL: process.env['LIVE_URL'], trace: 'off' },
});
