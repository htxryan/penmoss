import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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

/** Max line budget per source stylesheet (T14 / PEN-416, A1994). */
const MAX_STYLESHEET_LINES = 600;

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

/** Every string, template piece and JSX text a script holds. */
function stringsIn(file, text) {
  const kind = /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const found = [];
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) found.push(node.text);
    else if (ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind));
  return found;
}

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

  it('keeps every source stylesheet at or under 600 lines', () => {
    const violations = [];
    for (const { rel, text } of allCssFiles) {
      const lines = text.trimEnd().split('\n').length;
      if (lines > MAX_STYLESHEET_LINES) {
        violations.push(`${rel}: ${lines} lines (limit ${MAX_STYLESHEET_LINES})`);
      }
    }
    assert.deepEqual(violations, []);
  });

  it('defines no selector in two app packages', () => {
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
      if (pkgs.size > 1) {
        duplicates.push(`${sel} -> ${[...pkgs].sort().join(', ')}`);
      }
    }
    assert.deepEqual(duplicates.sort(), []);
  });

  it("keeps Android's note page to its own few rules over the shared stylesheets (A554, A1283)", () => {
    const read = (path) => readFileSync(join(REPO_ROOT, path), 'utf8');
    const page = read('apps/android/editor/src/main.ts');
    for (const shared of ['@penmoss/ui/app/shell/type.css', '@penmoss/editor/styles.css']) {
      assert.ok(page.includes(`import '${shared}';`), `the page loads ${shared}`);
    }
    const phone = read('apps/android/editor/src/android.css');
    // A WebView gives no full screen of its own, and a pinch in the lightbox is the picture's.
    assert.match(phone, /\.pm-lightbox \.pm-lightbox-full \{\s*display: none;/);
    assert.match(phone, /\.pm-lightbox-stage \{\s*touch-action: none;/);
    // A picture is as wide as the note allows, whatever width the Mac saved, and offers no way to
    // change a width the phone does not use (A1627).
    assert.match(phone, /\.note-body \.pm-image img \{\s*width: auto !important;\s*\}/);
    assert.match(
      phone,
      /\.android-note \.note-body \.pm-image-resize,\s*\.android-note \.note-body \.pm-image-tools label:has\(> \.pm-image-width\) \{\s*display: none;\s*\}/,
    );
  });

  it("keeps a note's title at least 1.15 times its first heading, at every width (A554)", () => {
    const type = readFileSync(join(REPO_ROOT, 'packages/ui/src/app/shell/type.css'), 'utf8');
    const heading = Number(/--pm-note-h1-size:\s*([\d.]+)em;/.exec(type)?.[1]);
    const titles = [
      ...type.matchAll(/--pm-note-title-size:\s*calc\(var\(--pm-note-size, 16px\) \* ([\d.]+)\);/g),
    ].map((match) => Number(match[1]));
    assert.ok(titles.length >= 2);
    for (const title of titles) assert.ok(title >= heading * 1.15, `${title} over ${heading}`);
  });

  it('references every stylesheet class in source code', () => {
    const codeFiles = CODE_SCAN_ROOTS.flatMap((dir) => walkFiles(join(REPO_ROOT, dir), CODE_EXTS));
    const texts = codeFiles.map((f) => readFileSync(f, 'utf8'));
    const corpus = texts.join('\n');
    // A class is named in a string, a template or markup: a variable of the same name isn't a use.
    const quoted = codeFiles.flatMap((f, i) =>
      /\.(html|astro|mdx)$/.test(f) ? [texts[i]] : stringsIn(f, texts[i]),
    );
    const tokens = new Set(quoted.join('\n').match(/[A-Za-z_][A-Za-z0-9_-]*/g) ?? []);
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
      if ([...dynamicPrefixes].some((prefix) => cls.startsWith(prefix))) continue;
      if (!tokens.has(cls)) {
        unused.push(`${cls} (${rel})`);
      }
    }
    assert.deepEqual(unused.sort(), []);
  });
});
