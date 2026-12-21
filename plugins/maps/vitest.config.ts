import { defineConfig } from 'vitest/config';
import { sharedTest } from '../../scripts/vitest-shared.mjs';

// The plugin's own tests, apart from its build (vite.config.ts builds `src/` into `app/`).
export default defineConfig({
  test: {
    ...sharedTest({ include: ['test/**/*.test.ts'] }),
    environment: 'happy-dom',
  },
});
