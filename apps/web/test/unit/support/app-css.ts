/**
 * The app's own stylesheet as the page gets it (web.md 2.8): `src/styles.css` lists the feature
 * files in cascade order, and this joins them in that order, for tests that read a rule.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_SRC = join(dirname(fileURLToPath(import.meta.url)), '../../../src');
const UI_APP = join(dirname(fileURLToPath(import.meta.url)), '../../../../../packages/ui/src/app');

/** Every file `styles.css` imports, joined in order. */
export function appCss(): string {
  const index = readFileSync(join(WEB_SRC, 'styles.css'), 'utf8');
  const specs = [...index.matchAll(/^@import '([^']+)';/gm)].map((match) => match[1]!);
  if (specs.length === 0) throw new Error('styles.css imports no files');
  return specs
    .map((spec) => {
      if (spec.startsWith('@penmoss/ui/app/')) {
        return readFileSync(join(UI_APP, spec.slice('@penmoss/ui/app/'.length)), 'utf8');
      }
      return readFileSync(join(WEB_SRC, spec), 'utf8');
    })
    .join('\n');
}
