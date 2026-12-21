import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.astro',
  '.wrangler',
  'coverage',
  'test-results',
  'playwright-report',
  'assets',
  'public',
  'out',
  'target',
]);

const CSS_SCAN_ROOTS = [
  'packages/ui/src',
  'packages/editor/src',
  'apps/web/src',
  'apps/android/editor/src',
  'apps/telemetry-dashboard/src',
  'plugins',
  'site/src/styles',
];

const APP_SURFACE_ROOTS = [
  'packages/ui/src',
  'packages/editor/src',
  'apps/web/src',
  'apps/android/editor/src',
];

const CODE_SCAN_ROOTS = ['packages', 'apps', 'plugins', 'site/src', 'scripts'];
const CODE_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.html',
  '.astro',
  '.mdx',
]);

/** Max line budget per source stylesheet (T14 / PEN-416). */
const MAX_STYLESHEET_LINES = 600;

/**
 * Ratcheted allowlist for pre-existing stylesheets > 600 lines (PR 1 of T14).
 * PR 3 of T14 splits every file here and removes this list.
 */
const OVER_LIMIT_ALLOWLIST = new Map([
  ['packages/ui/src/app/blocks.css', 1800],
  ['apps/web/src/sources/sources.css', 1694],
  ['site/src/styles/site.css', 1465],
  ['apps/web/src/bases/base.css', 1263],
  ['apps/telemetry-dashboard/src/client/styles.css', 1239],
  ['packages/ui/src/app/links.css', 1120],
  ['packages/ui/src/app/history/history.css', 880],
  ['packages/ui/src/app/tabs/tabs.css', 878],
  ['apps/web/src/theme/look-settings.css', 874],
  ['packages/ui/src/app/pages/settings.css', 731],
  ['packages/ui/src/app/workspace/tree.css', 723],
  ['packages/ui/src/app/notes/note.css', 713],
  ['site/src/styles/docs.css', 604],
]);

/**
 * Third-party / editor-runtime class prefixes injected outside repo source files.
 */
const EXTERNAL_CLASS_PREFIXES = [
  'ProseMirror',
  'cm-',
  'hljs',
  'katex',
  'leaflet-',
  'maplibregl-',
  'excalidraw',
  'default-sidebar-trigger',
  'selectedCell',
  'mermaid',
  'sl-',
  'astro-',
  'expressive-code',
  'is-',
  'has-',
];

function walkFiles(root, exts, out = []) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (entry.isFile() && exts.has(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function packageOf(relPath) {
  const parts = relPath.split('/');
  if (parts[0] === 'apps' && parts[1] === 'android' && parts[2] === 'editor') {
    return 'apps/android/editor';
  }
  return `${parts[0]}/${parts[1]}`;
}

/** Strips CSS comments while keeping string literals intact. */
function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Extracts normalized rule selectors from a CSS file, ignoring `@keyframes`, `@font-face`,
 * `@property`, `@page`, and `@import`. Descends into `@media`, `@supports`, `@layer`, `@container`.
 */
function extractSelectors(css) {
  const clean = stripCssComments(css);
  const selectors = [];
  let i = 0;
  const n = clean.length;

  const parseBlock = () => {
    while (i < n) {
      while (i < n && /\s/.test(clean[i])) i += 1;
      if (i >= n) break;
      if (clean[i] === '}') {
        i += 1;
        return;
      }
      const start = i;
      let depth = 0;
      let quote = null;
      while (i < n) {
        const ch = clean[i];
        if (quote) {
          if (ch === '\\') {
            i += 2;
            continue;
          }
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '(' || ch === '[') {
          depth += 1;
        } else if (ch === ')' || ch === ']') {
          depth = Math.max(0, depth - 1);
        } else if (depth === 0 && (ch === '{' || ch === ';' || ch === '}')) {
          break;
        }
        i += 1;
      }
      const prelude = clean.slice(start, i).trim();
      const ch = clean[i];
      if (ch === ';') {
        i += 1;
        continue;
      }
      if (ch === '}') {
        i += 1;
        return;
      }
      if (ch !== '{') break;
      i += 1; // consume '{'
      if (prelude.startsWith('@')) {
        const atName = prelude.slice(1).split(/[\s(]/)[0].toLowerCase();
        if (
          atName === 'media' ||
          atName === 'supports' ||
          atName === 'layer' ||
          atName === 'container' ||
          atName === 'scope'
        ) {
          parseBlock();
        } else {
          // Skip @keyframes, @font-face, @property, etc.
          let b = 1;
          while (i < n && b > 0) {
            if (clean[i] === '{') b += 1;
            else if (clean[i] === '}') b -= 1;
            i += 1;
          }
        }
      } else {
        // Split comma-separated selectors respecting parentheses/brackets.
        const parts = [];
        let buf = '';
        let pDepth = 0;
        let q = null;
        for (let k = 0; k < prelude.length; k += 1) {
          const c = prelude[k];
          if (q) {
            buf += c;
            if (c === '\\' && k + 1 < prelude.length) {
              buf += prelude[k + 1];
              k += 1;
            } else if (c === q) {
              q = null;
            }
          } else if (c === '"' || c === "'") {
            q = c;
            buf += c;
          } else if (c === '(' || c === '[') {
            pDepth += 1;
            buf += c;
          } else if (c === ')' || c === ']') {
            pDepth = Math.max(0, pDepth - 1);
            buf += c;
          } else if (c === ',' && pDepth === 0) {
            const norm = buf.replace(/\s+/g, ' ').trim();
            if (norm) parts.push(norm);
            buf = '';
          } else {
            buf += c;
          }
        }
        const tail = buf.replace(/\s+/g, ' ').trim();
        if (tail) parts.push(tail);
        selectors.push(...parts);
        // Skip declaration block (handling nested blocks if any).
        let b = 1;
        while (i < n && b > 0) {
          if (clean[i] === '{') b += 1;
          else if (clean[i] === '}') b -= 1;
          i += 1;
        }
      }
    }
  };

  parseBlock();
  return selectors;
}

/** Extracts `.class-name` tokens from a selector string, ignoring attribute values and decimals. */
function classesInSelector(selector) {
  const withoutAttr = selector.replace(/\[[^\]]*\]/g, '');
  const found = [];
  const re = /(?:^|[^0-9A-Za-z_-])\.(-?[A-Za-z_][A-Za-z0-9_-]*)/g;
  for (let m; (m = re.exec(withoutAttr)) !== null;) {
    found.push(m[1]);
  }
  return found;
}

/**
 * Ratcheted allowlist for pre-existing cross-package duplicate selectors (PR 1 of T14).
 * PR 2 and PR 3 of T14 eliminate these and empty this set.
 */
const DUPLICATE_SELECTOR_ALLOWLIST = new Set([
  '.doc-meta-description',
  '.note-body .pm-image img',
  '.note-body .pm-image-resize',
  '.note-body .pm-toolbar',
  '.plugin-frame',
  '.pm-lightbox-stage',
  '.pm-toolbar',
  '.sb-section-toggle',
  '.settings-sidebar-preview > .sidebar',
  '.settings-tabs',
  '.sidebar',
  'html',
  'body',
]);

/**
 * Ratcheted allowlist for pre-existing unused stylesheet classes (PR 1 of T14).
 * PR 3 of T14 deletes dead rules and empties this set.
 */
const UNUSED_CLASS_ALLOWLIST = new Set([
  'font-field',
  'font-fields',
  'font-sample',
  'fr-another',
  'fr-choice-text',
  'fr-or',
  'note-strip',
  'nset-title',
  'settings-count',
]);

describe('stylesheets invariants (PEN-416 / T14)', () => {
  const allCssFiles = CSS_SCAN_ROOTS.flatMap((dir) =>
    walkFiles(join(REPO_ROOT, dir), new Set(['.css'])),
  )
    .map((file) => ({
      file,
      rel: relative(REPO_ROOT, file).replace(/\\/g, '/'),
      text: readFileSync(file, 'utf8'),
    }))
    .filter(({ rel }) => !rel.includes('/test/') && !rel.includes('/fixtures/'));

  it('keeps every source stylesheet at or under 600 lines (with ratcheted pre-T14 baseline)', () => {
    const violations = [];
    for (const { rel, text } of allCssFiles) {
      const lines = text.trimEnd().split('\n').length;
      const limit = OVER_LIMIT_ALLOWLIST.get(rel) ?? MAX_STYLESHEET_LINES;
      if (lines > limit) {
        violations.push(`${rel}: ${lines} lines (limit ${limit})`);
      }
    }
    assert.deepEqual(violations, []);
  });

  it('defines no selector in two app packages (with ratcheted pre-T14 baseline)', () => {
    const appCss = allCssFiles.filter(({ rel }) =>
      APP_SURFACE_ROOTS.some((root) => rel.startsWith(`${root}/`) || rel === root),
    );
    /** @type {Map<string, Set<string>>} */
    const owners = new Map();
    for (const { rel, text } of appCss) {
      const pkg = packageOf(rel);
      for (const sel of extractSelectors(text)) {
        let set = owners.get(sel);
        if (!set) {
          set = new Set();
          owners.set(sel, set);
        }
        set.add(pkg);
      }
    }
    const duplicates = [];
    for (const [sel, pkgs] of owners) {
      if (pkgs.size > 1 && !DUPLICATE_SELECTOR_ALLOWLIST.has(sel)) {
        duplicates.push(`${sel} -> ${[...pkgs].sort().join(', ')}`);
      }
    }
    assert.deepEqual(duplicates.sort(), []);
  });

  it('references every stylesheet class in source code (with ratcheted pre-T14 baseline)', () => {
    const codeFiles = CODE_SCAN_ROOTS.flatMap((dir) => walkFiles(join(REPO_ROOT, dir), CODE_EXTS));
    const corpus = codeFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
    const tokens = new Set(corpus.match(/[A-Za-z_][A-Za-z0-9_-]*/g) ?? []);
    const dynamicPrefixes = new Set(EXTERNAL_CLASS_PREFIXES);
    for (const m of corpus.matchAll(/([A-Za-z_][A-Za-z0-9_-]*-)\$\{/g)) {
      dynamicPrefixes.add(m[1]);
    }
    for (const m of corpus.matchAll(/['"`]([A-Za-z_][A-Za-z0-9_-]*-)['"`]\s*\+/g)) {
      dynamicPrefixes.add(m[1]);
    }

    const appCss = allCssFiles.filter(({ rel }) => !rel.startsWith('site/'));
    /** @type {Map<string, string>} */
    const defined = new Map();
    for (const { rel, text } of appCss) {
      for (const sel of extractSelectors(text)) {
        for (const cls of classesInSelector(sel)) {
          if (!defined.has(cls)) defined.set(cls, rel);
        }
      }
    }

    const unused = [];
    for (const [cls, rel] of defined) {
      if (UNUSED_CLASS_ALLOWLIST.has(cls)) continue;
      if ([...dynamicPrefixes].some((prefix) => cls.startsWith(prefix))) continue;
      if (!tokens.has(cls)) {
        unused.push(`${cls} (${rel})`);
      }
    }
    assert.deepEqual(unused.sort(), []);
  });
});
