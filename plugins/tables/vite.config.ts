import { defineConfig } from 'vite';

/**
 * The plugin's service frame (API 2): `app/service.html` and its script, every reference
 * relative, so it loads from wherever the app serves the plugin's folder (P11).
 */
export default defineConfig({
  root: 'src',
  base: './',
  build: {
    outDir: '../app',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: { input: 'src/service.html' },
  },
});
