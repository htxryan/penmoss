/**
 * Compile-time flag replaced by esbuild: `false` in store builds (`dist/chrome`, `dist/firefox`)
 * so fake backends and `penmoss:test:*` hooks are tree-shaken out; `true` in `dist/e2e/chrome`
 * and Vitest runs (PEN-407 / T5).
 */
declare const __PENMOSS_TEST_HOOKS__: boolean;
