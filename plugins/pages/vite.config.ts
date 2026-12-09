import { defineConfig } from 'vite';

/**
 * Pages' frame files (PEN-297 T6): `app/viewer.html` (the preview and the Source editor) and its
 * chunks, every reference relative, so they load from wherever the app serves the plug-in's
 * folder (P11). `public/` holds what agents read (the guide and check_page), copied as they are.
 */
export default defineConfig({
  root: 'src',
  base: './',
  publicDir: '../public',
  build: {
    outDir: '../app',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 800,
    rollupOptions: { input: 'src/viewer.html' },
  },
});
