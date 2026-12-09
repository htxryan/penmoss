import { defineConfig, type Plugin } from 'vite';

/**
 * Excalidraw's view in an agent's chat (PEN-296 T5): `app/agent-view.html`, one file with its
 * script inline. A chat client shows an MCP App view in a frame that loads nothing from elsewhere
 * (SEP-1865's default CSP allows inline scripts only), so nothing may be a file of its own.
 */
function inlineAll(): Plugin {
  return {
    name: 'penmoss-inline-view',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = Object.values(bundle).find(
        (each) => each.type === 'asset' && each.fileName.endsWith('.html'),
      );
      if (!page || page.type !== 'asset') return;
      let html = String(page.source);
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === 'chunk') {
          const code = file.code.replace(/<\/script/gi, '<\\/script');
          html = html.replace(
            new RegExp(
              `<script[^>]*src="[^"]*${file.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*></script>`,
            ),
            () => `<script type="module">${code}</script>`,
          );
          delete bundle[name];
        } else if (file.type === 'asset' && file.fileName.endsWith('.css')) {
          html = html.replace(
            new RegExp(
              `<link[^>]*href="[^"]*${file.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`,
            ),
            () => `<style>${String(file.source)}</style>`,
          );
          delete bundle[name];
        }
      }
      page.source = html;
    },
  };
}

export default defineConfig({
  root: 'src',
  base: './',
  plugins: [inlineAll()],
  // Excalidraw's Mermaid-to-diagram dialog, never opened here (no-mermaid.ts).
  resolve: {
    alias: [
      {
        find: /^@excalidraw\/mermaid-to-excalidraw$/,
        replacement: new URL('./src/no-mermaid.ts', import.meta.url).pathname,
      },
      // Every language but English, which a drawing's picture doesn't need (no-locale.ts).
      {
        find: /^\.\/locales\/(?!en-)[a-z]{2,3}-[A-Za-z]{2,4}-[A-Z0-9]+\.js$/,
        replacement: new URL('./src/no-locale.ts', import.meta.url).pathname,
      },
      { find: /^mermaid$/, replacement: new URL('./src/no-mermaid.ts', import.meta.url).pathname },
    ],
  },
  build: {
    outDir: '../app',
    emptyOutDir: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 8000,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: {
      input: 'src/agent-view.html',
      output: { inlineDynamicImports: true },
    },
  },
});
