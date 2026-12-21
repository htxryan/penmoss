// The design system's sources (scripts/design-system.mjs): the repository, the theme modules
// packages/ui holds, and the files it reads.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bestEffort } from '../../packages/core/src/best-effort.ts';

export const root = join(import.meta.dirname, '../..');
/** @typedef {{ name: string, value: string | Record<string, string | null>, usage: string }} Token */
/** @typedef {{ name: string, fontSize: string, fontWeight: number, lineHeight?: number, usage: string, family?: string }} TypeStyle */
/** @typedef {{ tokens?: Token[] }} Family */

/** @param {string} path */
export const read = (path) => readFileSync(join(root, path), 'utf8');

// packages/ui is TypeScript with extensionless relative imports: let Node find the `.ts` file.
registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
      const resolved = bestEffort(() => next(`${specifier}.ts`, context));
      if (resolved !== undefined) return resolved;
    }
    return next(specifier, context);
  },
});
const themeDir = join(root, 'packages/ui/src/theme');
export const { BUILT_IN_THEMES, PENMOSS, NOTEBOOK_BADGE_COLOURS, NOTEBOOK_BADGE_INK } =
  await import(pathToFileURL(join(themeDir, 'builtins.ts')).href);
export const { COLOUR_TOKENS, FONT_STACKS, COLOUR_GROUPS } = await import(
  pathToFileURL(join(themeDir, 'tokens.ts')).href
);
export const { mix } = await import(pathToFileURL(join(themeDir, 'colour.ts')).href);
export const { themeVariables } = await import(pathToFileURL(join(themeDir, 'css.ts')).href);

export const SITE_BROCHURE_STYLES = [
  'site/src/styles/site.css',
  'site/src/styles/site-home.css',
  'site/src/styles/site-pages.css',
];

/** The sources, relative to the repository, for meta.paths and the test. */
export const SOURCES = {
  appBase: 'packages/ui/src/app/shell/base.css',
  appType: 'packages/ui/src/app/shell/type.css',
  appEntry: 'apps/web/src/main.tsx',
  siteTokens: 'site/src/styles/tokens.css',
  siteStyles: [
    ...SITE_BROCHURE_STYLES,
    'site/src/styles/docs.css',
    'site/src/styles/docs-content.css',
  ],
  brand: 'scripts/brand-assets.mjs',
  themes: 'packages/ui/src/theme/builtins.ts',
};

export const SITE_CSS = 'site/src/styles/site.css';
export const VARIANTS = /** @type {const} */ (['light', 'dark']);
export const REM = 16;
