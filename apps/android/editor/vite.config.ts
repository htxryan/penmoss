import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { excalidrawAssets } from '@penmoss/ui/excalidraw-assets';

/**
 * The editor page the Android app serves from its APK through
 * WebViewAssetLoader at https://appassets.androidplatform.net/assets/editor/
 * (T32, A282). Built into the app module's assets, which git ignores; the
 * Gradle build fails with a clear message when it is missing.
 */
export default defineConfig({
  // React for the drawing editor alone (PEN-189): Excalidraw, a lazy chunk loaded the first time
  // a drawing opens; its fonts are files of the build at `excalidraw/fonts/`, as on the Mac.
  plugins: [react(), excalidrawAssets()],
  // Relative URLs: the asset loader serves the page under /assets/editor/.
  base: './',
  build: {
    // A shipped plug-in's frame files stay files the page fetches (PEN-296 T4): inlined, they
    // would be data: URLs, which the plug-in page's CSP doesn't let it fetch.
    assetsInlineLimit: (file: string) => (/\/plugins\/[^/]+\/app\//.test(file) ? false : undefined),
    outDir: fileURLToPath(new URL('../app/src/main/assets/editor', import.meta.url)),
    emptyOutDir: true,
    // Three pages (T40 P7, A478; T50 G7, A872): the editor, the graph and the git engine, each with a fixed entry name (the
    // Gradle build checks for them); lazy chunks (Mermaid, KaTeX, the codec), the code both
    // share and stylesheets keep hashed names. The APK stores js, css and html uncompressed.
    rollupOptions: {
      input: {
        editor: fileURLToPath(new URL('index.html', import.meta.url)),
        graph: fileURLToPath(new URL('graph.html', import.meta.url)),
        // The git engine page (T50 G7, A872): headless, beside the editor and the graph.
        git: fileURLToPath(new URL('git.html', import.meta.url)),
        // A plug-in's item (PEN-296 T4, P6): its own WebView, apart from the editor's page.
        plugin: fileURLToPath(new URL('plugin.html', import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) =>
          ['graph', 'git', 'plugin'].includes(chunk.name) ? `${chunk.name}.js` : 'editor.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
    // Mermaid's layout engines are lazy chunks loaded only when a diagram shows.
    chunkSizeWarningLimit: 2000,
    // Android System WebView is evergreen Chromium (Android 17 and later update it through Play).
    target: 'es2023',
    sourcemap: false,
  },
});
