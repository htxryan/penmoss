import { defineConfig } from 'vite';

/**
 * The plugin's service frame (API 2, PEN-391): `app/service.html` and its script, every
 * reference relative, so it loads from wherever the app serves the plugin's folder (P11);
 * Mermaid’s diagram types load as they’re needed, in chunks of their own.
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
