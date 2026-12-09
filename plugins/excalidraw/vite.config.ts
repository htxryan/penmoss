import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { excalidrawAssets } from './excalidraw-assets';

/**
 * The Excalidraw plug-in's frame files (PEN-296 T11): `app/editor.html`, its chunks and the fonts,
 * every reference relative, so they load from wherever the app serves the plug-in's folder (the
 * Mac's resources, the relay's static files, the APK's assets; P11). Excalidraw loads in chunks:
 * a drawing loads only the fonts its text uses.
 */
export default defineConfig({
  root: 'src',
  base: './',
  plugins: [react(), excalidrawAssets()],
  build: {
    outDir: '../app',
    emptyOutDir: true,
    // Every file a file of its own: a frame's CSP allows the plug-in's folder, and data: images.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 3000,
    rollupOptions: { input: 'src/editor.html' },
  },
});
