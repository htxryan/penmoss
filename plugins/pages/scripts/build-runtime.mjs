/**
 * Bundles the offline Artifact Runtime (PEN-342 T3) into `plugins/pages/app/runtime/`:
 * - `sucrase.js` (JSX/TSX → ESM transpiler)
 * - `tailwind.js` (Tailwind CSS v4 browser JIT runtime)
 * - `react.js`, `react-dom.js`, `react-dom-client.js`, `react-jsx-runtime.js`,
 *   `lucide-react.js`, `recharts.js` — built together with ESM code splitting so every entry
 *   shares ONE React 19 instance via static ESM chunk imports (no CJS dynamic `require`).
 *
 * Served via Penmoss's shipped-plugin `assets` mechanism (offline on Mac, Android APK, and Relay),
 * and lazy-loaded ONLY by pages that opt into React/JSX or Tailwind.
 */
import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'app', 'runtime');
const require = createRequire(import.meta.url);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const VALID_ID = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED = new Set(['default', '__esModule']);

/** Generates an ESM wrapper that re-exports default + every named export of a CJS module. */
function cjsEsmWrapper(specifier) {
  const mod = require(specifier);
  const names = Object.keys(mod).filter((k) => VALID_ID.test(k) && !RESERVED.has(k));
  const lines = [`import mod from ${JSON.stringify(specifier)};`, 'export default mod;'];
  if (names.length > 0) {
    lines.push(`export const { ${names.join(', ')} } = mod;`);
  }
  return lines.join('\n');
}

const VIRTUAL_ENTRIES = {
  react: cjsEsmWrapper('react'),
  'react-dom': cjsEsmWrapper('react-dom'),
  'react-dom-client': cjsEsmWrapper('react-dom/client'),
  'react-jsx-runtime': cjsEsmWrapper('react/jsx-runtime'),
  'lucide-react': `export * from 'lucide-react';`,
  recharts: `export * from 'recharts';`,
};

const virtualEntriesPlugin = {
  name: 'virtual-runtime-entries',
  setup(build) {
    build.onResolve({ filter: /^penmoss-rt:/ }, (args) => ({
      path: args.path.slice('penmoss-rt:'.length),
      namespace: 'penmoss-rt',
    }));
    build.onLoad({ filter: /.*/, namespace: 'penmoss-rt' }, (args) => ({
      contents: VIRTUAL_ENTRIES[args.path],
      resolveDir: ROOT,
      loader: 'js',
    }));
  },
};

const common = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  define: {
    'process.env.NODE_ENV': '"production"',
  },
};

// 1. React + ecosystem entries built together with ESM splitting (one shared React 19 instance).
await esbuild.build({
  ...common,
  splitting: true,
  outdir: OUT,
  chunkNames: 'chunk-[hash]',
  entryPoints: Object.fromEntries(
    Object.keys(VIRTUAL_ENTRIES).map((name) => [name, `penmoss-rt:${name}`]),
  ),
  plugins: [virtualEntriesPlugin],
});

// 2. Sucrase JSX/TSX transpiler (standalone)
await esbuild.build({
  ...common,
  stdin: {
    contents: `export { transform } from 'sucrase';`,
    resolveDir: ROOT,
    loader: 'js',
  },
  outfile: join(OUT, 'sucrase.js'),
});

// 3. Tailwind CSS v4 browser JIT runtime
const twPath = require.resolve('@tailwindcss/browser');
copyFileSync(twPath, join(OUT, 'tailwind.js'));

for (const name of readdirSync(OUT).sort()) {
  const kb = (statSync(join(OUT, name)).size / 1024).toFixed(1);
  console.log(`  runtime/${name}: ${kb} KB`);
}
