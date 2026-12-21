// The design system's stylesheets (scripts/design-system.mjs): the app's in the order the page
// loads them, the site's scoped under .pm-site, and tokens.css.
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SOURCES, read, root } from './sources.mjs';
import { blocks, customProperties, stripComments } from './css.mjs';
import { familyTokens, siteName } from './tokens.mjs';
/** @typedef {import('./sources.mjs').Token} Token */
/** @typedef {import('./sources.mjs').TypeStyle} TypeStyle */
/** @typedef {import('./sources.mjs').Family} Family */

// ---------------------------------------------------------------------------------------------
// The stylesheet

/**
 * The app's stylesheets in the order the page loads them: main.tsx's imports (styles.css's
 * own in its order), then those a screen's module imports when it loads (Settings' pages, the
 * sidebar's notebooks, AI Descriptions…), by path. A package's stylesheet (Excalidraw's) is
 * not the app's.
 */
export function appStylesheets() {
  /** @type {string[]} */
  const out = [];
  // A stylesheet a module imports: by its path, from `@penmoss/ui/app/`, or `@penmoss/editor/styles.css`.
  const imported =
    /^import '((?:\.\.?|@penmoss\/ui\/app)\/[\w/.-]+\.css|@penmoss\/editor\/styles\.css)';/gm;
  const cssImported =
    /^@import '((?:\.\.?|@penmoss\/ui\/app)\/[\w/.-]+\.css|@penmoss\/editor\/styles\.css)';/gm;
  /** @param {string} file @param {string} spec */
  const resolve = (file, spec) =>
    spec === '@penmoss/editor/styles.css'
      ? 'packages/editor/src/styles/index.css'
      : spec.startsWith('@penmoss/ui/app/')
        ? join('packages/ui/src/app', spec.slice('@penmoss/ui/app/'.length))
        : join(dirname(file), spec);
  /** @param {string} path */
  const add = (path) => {
    if (path.endsWith('theme/defaults.css')) return; // The Penmoss theme's colours: tokens.json.
    const text = read(path);
    const imports = [...text.matchAll(cssImported)];
    for (const i of imports) add(resolve(path, String(i[1])));
    const own = stripComments(text).replace(cssImported, '').trim();
    if ((imports.length === 0 || own.length > 0) && !out.includes(path)) out.push(path);
  };
  for (const m of read(SOURCES.appEntry).matchAll(imported)) {
    add(resolve(SOURCES.appEntry, String(m[1])));
  }
  const later = [];
  for (const file of sourceFiles('apps/web/src')) {
    for (const m of read(file).matchAll(imported)) later.push(resolve(file, String(m[1])));
  }
  for (const path of [...new Set(later)].sort()) add(path);
  return out;
}

/**
 * The app's TypeScript sources under `dir`, tests aside, relative to the repository.
 * @param {string} dir
 * @returns {string[]}
 */
function sourceFiles(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out.sort();
}

/**
 * Drops the declarations tokens.json now holds, so a value edited on the page wins.
 * @param {string} css @param {Set<string>} names
 */
function withoutTokens(css, names) {
  return css.replace(/^\s*(--[\w-]+)\s*:[^;]*;[^\n]*\n/gm, (line, name) =>
    names.has(name) ? '' : line,
  );
}

/**
 * The app's dark selectors, keyed on the page's mode, read the system's theme instead.
 * @param {string} css
 */
const appThemeSelectors = (css) =>
  css
    .replace(/(:root|html)\[data-mode=(['"]?)(dark|light)\2\]/g, "$1[data-theme='$3']")
    .replace(/(:root|html):not\(\[data-mode\]\)/g, '$1:not([data-theme])');

/**
 * A site stylesheet nested under `.pm-site`: `html`, `body` and `:root` rules become the wrapper's
 * own, keyframes stay at the top level, and `--pm-*` reads `--site-*`.
 * @param {string} css @param {Set<string>} siteNames
 */
export function scopeSiteCss(css, siteNames) {
  const renamed = css.replace(/var\((--pm-[\w-]+)/g, (all, name) =>
    siteNames.has(name) ? `var(--${siteName(name)}` : all,
  );
  /** @type {string[]} */
  const keyframes = [];
  let body = '';
  let at = 0;
  const text = stripComments(renamed);
  // Walk the top-level rules.
  while (at < text.length) {
    const open = text.indexOf('{', at);
    if (open < 0) break;
    const selector = text.slice(at, open).trim();
    let depth = 0;
    let i = open;
    for (; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}' && --depth === 0) break;
    }
    const block = text.slice(open, i + 1);
    if (selector.startsWith('@keyframes')) keyframes.push(`${selector} ${block}`);
    else {
      const scoped = selector
        .split(',')
        .map((s) => s.trim().replace(/^(html|body|:root)(?=$|[\s:[.])/, '&'))
        .join(',\n  ');
      body += `  ${scoped} ${block}\n`;
    }
    at = i + 1;
  }
  return `${keyframes.join('\n')}\n.pm-site {\n${body}}\n`;
}

/** @param {ReturnType<typeof import('./tokens.mjs').buildTokens>} tokens */
export function buildBundleCss(tokens) {
  const tokenNames = new Set(familyTokens(tokens).map((t) => `--${t.name}`));
  const fonts = [
    `  --pm-font: var(--font-sans);`,
    `  --pm-font-body: var(--font-sans);`,
    `  --pm-mono: var(--font-mono);`,
  ].join('\n');
  const parts = [
    `/* Penmoss — the app's and the site's stylesheets, written by scripts/design-system.mjs from ${tokens.meta.ref}. Colours, sizes and radii come from tokens.json; edit them there. */`,
    `/* The Penmoss theme's fonts (packages/ui/src/theme/builtins.ts). */\n:root {\n${fonts}\n}`,
  ];
  for (const path of appStylesheets()) {
    let css = read(path);
    css = withoutTokens(css, tokenNames);
    css = appThemeSelectors(css).replace(/^@import .*$/gm, '');
    parts.push(`/* ${path} */\n${css.trim()}`);
  }
  const siteNames = new Set(
    customProperties(blocks(read(SOURCES.siteTokens), ':root')).map(([n]) => n),
  );
  for (const path of SOURCES.siteStyles) {
    parts.push(`/* ${path}, under .pm-site */\n${scopeSiteCss(read(path), siteNames).trim()}`);
  }
  return `${parts.join('\n\n')}\n`;
}

// ---------------------------------------------------------------------------------------------
// tokens.css, laid out as the Design System page compiles it, for the first publish (the page
// writes it again whenever someone saves an edit there)

/** @param {ReturnType<typeof import('./tokens.mjs').buildTokens>} tokens */
export function buildTokensCss(tokens) {
  const [first, ...others] = tokens.color.themes.map((t) => t.id);
  /** @param {string} value */
  const css = (value) => (/^\{([\w.-]+)\}$/.test(value) ? `var(--${value.slice(1, -1)})` : value);
  /** @param {Token} t @param {string | undefined} theme @returns {string | null} */
  const valueFor = (t, theme) =>
    typeof t.value === 'string'
      ? theme === first
        ? t.value
        : null
      : (t.value[theme ?? ''] ?? null);
  /** @type {Token[]} */
  const themed = [...tokens.color.tokens, ...tokens.shadow.tokens];
  const lines = [`/* ${tokens.name} — generated from tokens.json */`];
  lines.push(`:root, [data-theme="${first}"] {`);
  for (const t of themed) lines.push(`  --${t.name}: ${css(valueFor(t, first) ?? '')};`);
  lines.push('}');
  for (const theme of others) {
    lines.push(`[data-theme="${theme}"] {`);
    for (const t of themed) {
      const v = valueFor(t, theme);
      if (v !== null) lines.push(`  --${t.name}: ${css(v)};`);
      else if (typeof t.value === 'string' && /^\{/.test(t.value))
        lines.push(`  --${t.name}: ${css(t.value)};`);
    }
    lines.push('}');
  }
  lines.push(':root {');
  for (const [key, family] of Object.entries(tokens)) {
    if (['color', 'shadow', 'type', 'meta'].includes(key)) continue;
    for (const t of /** @type {Family} */ (family).tokens ?? [])
      lines.push(`  --${t.name}: ${t.value};`);
  }
  for (const [key, stack] of Object.entries(tokens.type.families))
    lines.push(`  --font-${key}: ${stack};`);
  lines.push('}');
  for (const group of tokens.type.groups) {
    for (const style of /** @type {TypeStyle[]} */ (group.styles)) {
      const decl = [
        `font-family: var(--font-${style.family ?? group.family})`,
        `font-size: ${style.fontSize}`,
      ];
      if (style.fontWeight) decl.push(`font-weight: ${style.fontWeight}`);
      if (style.lineHeight) decl.push(`line-height: ${style.lineHeight}`);
      lines.push(`.${style.name} { ${decl.join('; ')}; }`);
    }
  }
  return `${lines.join('\n')}\n`;
}
