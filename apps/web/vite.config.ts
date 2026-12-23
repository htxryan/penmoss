import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { ports } from '../../scripts/ports.mjs';
import { contentSecurityPolicy } from '@penmoss/host-api/csp';
import { shippedPlugins } from '@penmoss/plugins/vite';
import { frameDevServer } from './frame-dev-server';
import { sharedStylesFirst } from './shared-styles-first';

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The Mac app's page (T29), built into the files the app serves (`task desktop:build`). Since
 * T59 (D49) it is the only build: no server to proxy to, no service worker and no spike page.
 */
export default defineConfig(() => {
  const isExtension = process.env['VITE_PENMOSS_HOST'] === 'extension';
  return {
    // The plugins shipped with the app, as files of its own (PEN-296 P11): Pages, and Excalidraw
    // with its fonts (PEN-28). Left out of the browser extension build (PEN-254, A1900) so the
    // extension zip stays small without 13 MB of Excalidraw CJK fonts.
    plugins: isExtension
      ? [react(), sharedStylesFirst()]
      : [react(), sharedStylesFirst(), shippedPlugins(), frameDevServer()],
    resolve: {
      alias: [
        {
          // The codec (packages/core) uses only the math syntax; the package's entry also has its
          // HTML renderer, which imports KaTeX. Dev pre-bundling kept that KaTeX in the codec's
          // start-up load, and once Excalidraw's Mermaid shared the version it became a file of its
          // own there (PEN-28, blocks.spec.ts's T12): resolve the package to its syntax alone.
          find: /^micromark-extension-math$/,
          replacement: page(
            '../../packages/core/node_modules/micromark-extension-math/lib/syntax.js',
          ),
        },
      ],
    },
    server: {
      // 5173, or this checkout's port block (scripts/ports.mjs).
      port: ports().vite,
      strictPort: true,
    },
    preview: {
      // `vite preview` of a production build runs under the page's own policy (A1038).
      headers: { 'Content-Security-Policy': contentSecurityPolicy() },
    },
    build: {
      // A profile of a big notebook (the Scale workflow) names the code's own functions.
      ...(process.env['PENMOSS_SCALE_PROFILES'] ? { minify: false } : {}),
      rollupOptions: {
        input: { main: page('./index.html') },
      },
    },
  };
});
