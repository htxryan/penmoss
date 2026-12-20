import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { shippedPlugins } from '@penmoss/plugins/vite';

/**
 * The editor page the Android app serves from its APK through
 * WebViewAssetLoader at https://appassets.androidplatform.net/assets/editor/
 * (T32, A282). Built into the app module's assets, which git ignores; the
 * Gradle build fails with a clear message when it is missing.
 */
export default defineConfig({
  // The plugins shipped with the app as files of the APK beside the pages (PEN-296 P11): their
  // frames load them by URL, Excalidraw's fonts too (PEN-189).
  plugins: [shippedPlugins()],
  // Relative URLs: the asset loader serves the page under /assets/editor/.
  base: './',
  build: {
    outDir: fileURLToPath(new URL('../app/src/main/assets/editor', import.meta.url)),
    emptyOutDir: true,
    // Three pages (T40 P7, A478; T50 G7, A872): the editor, the graph and the git engine, each with a fixed entry name (the
    // Gradle build checks for them); lazy chunks (KaTeX, the codec), the code both
    // share and stylesheets keep hashed names. The APK stores js, css and html uncompressed.
    rollupOptions: {
      input: {
        editor: fileURLToPath(new URL('index.html', import.meta.url)),
        graph: fileURLToPath(new URL('graph.html', import.meta.url)),
        // The git engine page (T50 G7, A872): headless, beside the editor and the graph.
        git: fileURLToPath(new URL('git.html', import.meta.url)),
        // A plugin's item (PEN-296 T4, P6): its own WebView, apart from the editor's page.
        plugin: fileURLToPath(new URL('plugin.html', import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) =>
          ['graph', 'git', 'plugin'].includes(chunk.name) ? `${chunk.name}.js` : 'editor.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
    // Excalidraw's and Mermaid's plugin frames are their own files under plugins/ (PEN-389).
    chunkSizeWarningLimit: 2000,
    // Android System WebView is evergreen Chromium (Android 17 and later update it through Play).
    target: 'es2023',
    sourcemap: false,
  },
});
