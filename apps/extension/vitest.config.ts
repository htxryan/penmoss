import { defineConfig } from 'vitest/config';
import { sharedTest } from '../../scripts/vitest-shared.mjs';

export default defineConfig({
  define: {
    __PENMOSS_TEST_HOOKS__: 'true',
  },
  test: sharedTest({
    include: ['test/**/*.test.ts'],
  }),
});
