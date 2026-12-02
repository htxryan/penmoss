// Penmoss's design system in Claude (PEN-138, docs/brand.md): the files of the Design System
// artifact that come from the code, written from the real sources so they never drift from them.
//
//   node scripts/design-system.mjs [outDir]      (task design-system; default dist/design-system)
//
// It writes, under <outDir>/project/:
//   - tokens.json: the app's colours from the Penmoss theme (packages/ui/src/theme/builtins.ts),
//     light and dark, with the stylesheet's derived colours (base.css's color-mix) worked out for
//     each; the site's colours (site/src/styles/tokens.css) as `site-*`; the logo's own colours;
//     the type scale and roles (packages/ui/src/app/shell/type.css); the font stacks; sizes, radii,
//     shadows and timings from base.css and site.css.
//   - components/bundle.css: the app's real stylesheets in the order the page loads them, then
//     the site's, nested under `.pm-site` with its tokens renamed `--site-*`, so a preview built
//     from the app's or the site's markup looks as the real thing does.
//   - themes.md: every built-in theme's colours, light and dark.
// The brand book, the component previews and the logo files are kept in the artifact itself;
// docs/brand.md says how to publish these files to it.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUILT_IN_THEMES, COLOUR_TOKENS, root } from './design-system/sources.mjs';
import { buildTokens, familyTokens, tokenName } from './design-system/tokens.mjs';
import { buildBundleCss, buildTokensCss } from './design-system/stylesheets.mjs';
export { SOURCES } from './design-system/sources.mjs';
export { appStylesheets, buildBundleCss, scopeSiteCss } from './design-system/stylesheets.mjs';
export { buildTokens, siteName } from './design-system/tokens.mjs';
export { customProperties, evaluateColourMix, rootProperties } from './design-system/css.mjs';

// ---------------------------------------------------------------------------------------------
// The built-in themes, as a section of the brand book

export function buildThemesMd() {
  const lines = [
    '# Built-in Themes',
    '',
    'The app ships eight themes, each with a light and a dark variant (Settings → Appearance; A241). Penmoss is the default and is the one `tokens.json` holds. Designs show Penmoss unless they are about themes. Every theme sets the same tokens, so a design built on the `pm-*` tokens works in all of them. This section is written by `scripts/design-system.mjs` from `packages/ui/src/theme/builtins.ts`.',
    '',
  ];
  /** @type {{ key: string, css: string[], label: string, group: string }[]} */
  const keys = COLOUR_TOKENS.filter((/** @type {{ group: string }} */ t) =>
    ['surfaces', 'text', 'states'].includes(t.group),
  );
  for (const theme of BUILT_IN_THEMES) {
    lines.push(
      `## ${theme.name}`,
      '',
      `${theme.description}. Note column ${theme.editorWidth} rem.`,
      '',
    );
    lines.push('| Token | Light | Dark |', '| --- | --- | --- |');
    for (const t of keys) {
      lines.push(
        `| \`${tokenName(t.css[0] ?? '')}\` (${t.label}) | \`${theme.light[t.key]}\` | \`${theme.dark[t.key]}\` |`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------

/** @param {string} outDir */
function build(outDir) {
  const tokens = buildTokens();
  const files = {
    'project/tokens.json': `${JSON.stringify(tokens, null, 2)}\n`,
    'project/tokens.css': buildTokensCss(tokens),
    'project/components/bundle.css': buildBundleCss(tokens),
    'project/themes.md': `${buildThemesMd()}\n`,
  };
  for (const [path, text] of Object.entries(files)) {
    const file = join(outDir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return { tokens, files };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const outDir = process.argv[2] ?? join(root, 'dist/design-system');
  const { tokens, files } = build(outDir);
  const count = familyTokens(tokens).length;
  console.log(
    `Wrote ${Object.keys(files).length} files to ${relative(process.cwd(), outDir) || '.'}: ${count} tokens, ${tokens.type.groups.reduce((n, g) => n + g.styles.length, 0)} type styles.`,
  );
}
