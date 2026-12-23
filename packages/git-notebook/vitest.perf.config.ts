import { defineConfig } from 'vitest/config';

// Measurements of big notebooks, never part of `task check`: the Scale workflow (docs/ci.md, section 1).
export default defineConfig({
  test: {
    include: ['perf/**/*.perf.ts'],
    environment: 'node',
    maxWorkers: 1,
    testTimeout: 60 * 60_000,
    hookTimeout: 60 * 60_000,
  },
});
