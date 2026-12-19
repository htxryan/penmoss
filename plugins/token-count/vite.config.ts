import { defineConfig } from 'vite';

/**
 * The plugin's service frame (API 2, PEN-392): `app/service.html` and its script, every
 * reference relative, so it loads from wherever the app serves the plugin's folder (P11);
 * the encoding’s tables load the first time a count is wanted, in a chunk of their own.
 */
export default defineConfig({
  root: 'src',
  base: './',
  build: {
    outDir: '../app',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 3000,
    rollupOptions: { input: 'src/service.html' },
  },
});
