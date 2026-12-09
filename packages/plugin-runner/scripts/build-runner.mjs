/**
 * The runner's page (PEN-296 T3, P3): src/runner.ts bundled into one inline script, written as
 * `src/runner.gen.ts` so every platform's server imports the same string (the Mac's main
 * process, the relay Worker, `vite preview`, and Android's assets). `test/runner-gen.test.ts`
 * fails when it is stale.
 *
 *   node scripts/build-runner.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
export const OUT = join(here, '../src/runner.gen.ts');

export async function generate() {
  const result = await build({
    entryPoints: [join(here, '../src/runner.ts')],
    bundle: true,
    format: 'iife',
    minify: true,
    target: 'es2022',
    write: false,
    legalComments: 'none',
  });
  const script = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><!--penmoss-frame-->' +
    `<script>${script}</script></head><body></body></html>`;
  return `// Written by scripts/build-runner.mjs from src/runner.ts: don't edit it by hand.\nexport const RUNNER_HTML = ${JSON.stringify(html)};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, await generate());
}
