import { defineConfig } from 'vite';

/**
 * The Maps plugin's frame files (PEN-376): `app/map.html` and its chunks, every reference
 * relative, so they load from wherever the app serves the plugin's folder (the Mac's resources,
 * the relay's static files, the APK's assets; P11). MapLibre's worker is built into its own
 * bundle as a blob, which the frame's CSP allows (`worker-src blob:`).
 */
export default defineConfig({
  root: 'src',
  base: './',
  build: {
    outDir: '../app',
    emptyOutDir: true,
    // Every file a file of its own: a frame's CSP allows the plugin's folder, and data: images.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: 'src/map.html' },
  },
});
