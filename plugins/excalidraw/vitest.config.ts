import { defineConfig } from 'vitest/config';

// The plug-in's own tests, apart from its build (vite.config.ts builds `src/` into `app/`).
export default defineConfig({
  test: { environment: 'happy-dom', include: ['test/**/*.test.ts'] },
});
