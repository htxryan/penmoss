/**
 * The app's own stylesheets for the relay's pages (PEN-193, R12): the tokens, the type roles,
 * buttons and Settings Groups, as the Mac and the web show them. A Worker can't import CSS, so
 * this writes them, and the first run's (Add Notebook), into `src/app-css.gen.ts`; `test/app-css.test.ts` fails when it is stale.
 *
 *   node scripts/app-css.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');
export const SOURCES = [
  'packages/ui/src/app/shell/base.css',
  'packages/ui/src/app/shell/sr-only.css',
  'packages/ui/src/app/shell/type.css',
  'packages/ui/src/app/shell/shell.css',
  'packages/ui/src/app/shell/controls.css',
  'apps/web/src/theme/look-settings.css',
  'packages/ui/src/app/pages/settings.css',
  // Add Notebook's screens are the app's (A1701).
  'apps/web/src/sources/sources.css',
];
export const OUT = join(here, '../src/app-css.gen.ts');

export function generate() {
  const css = SOURCES.map(
    (file) => `/* ${file} */\n${readFileSync(join(root, file), 'utf8')}`,
  ).join('\n');
  return `// Written by scripts/app-css.mjs from the app's stylesheets: don't edit it by hand.\nexport const APP_CSS = ${JSON.stringify(css)};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, generate());
}
