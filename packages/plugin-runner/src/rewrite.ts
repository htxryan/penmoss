/**
 * Rewriting a frame's files so their relative references reach the other files (PEN-296 T3,
 * P3): a frame has no server behind it, so every reference to one of its files becomes the
 * blob: URL the runner made for that file. These functions only find the references; the
 * runner's `UrlMap` says what each becomes (`Resolve`), or leaves it as it is (null).
 *
 * Mapped: HTML's src, href, srcset, poster, data and SVG's href; CSS's url() and @import;
 * JavaScript modules' static and literal dynamic imports, and `new URL('…', import.meta.url)`.
 * At run time the runner also maps fetch, XMLHttpRequest and Worker. Not mapped: a path built
 * at run time and set on an element (`img.src = name + '.png'`). The author docs list these.
 */
import { init, parse } from 'es-module-lexer/minimal/js';

/** What a reference is for, which decides how its file is prepared. */
export type RefUse = 'module' | 'script' | 'style' | 'asset' | 'page';

/** The URL a reference becomes, or null to leave it as written. */
export type Resolve = (ref: string, use: RefUse) => string | null;

/** Ready before `rewriteModule`: the module lexer compiles once. */
export const ready: Promise<void> = init();

const CSS_URL = /url\(\s*(['"]?)([^'")]*)\1\s*\)/g;
const CSS_IMPORT = /@import\s+(['"])([^'"]+)\1/g;

/** A stylesheet with its url() and @import references mapped. */
export function rewriteCss(css: string, resolve: Resolve): string {
  return css
    .replace(CSS_IMPORT, (whole, quote: string, ref: string) => {
      const url = resolve(ref, 'style');
      return url ? `@import ${quote}${url}${quote}` : whole;
    })
    .replace(CSS_URL, (whole, quote: string, ref: string) => {
      const url = resolve(ref, ref.trim().toLowerCase().endsWith('.css') ? 'style' : 'asset');
      return url ? `url(${quote || '"'}${url}${quote || '"'})` : whole;
    });
}

const NEW_URL = /new\s+URL\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url\s*\)/g;

/** A module with its imports, and its `new URL(…, import.meta.url)` assets, mapped. */
export function rewriteModule(source: string, resolve: Resolve): string {
  let imports: ReturnType<typeof parse>[0];
  try {
    imports = parse(source)[0];
  } catch {
    // Not a module the lexer reads (a syntax error): the browser says what is wrong.
    return source;
  }
  let out = '';
  let at = 0;
  for (const found of imports) {
    // import.meta, and dynamic imports of an expression the lexer can't read: as written.
    if (found.d === -2 || found.n === undefined) continue;
    const url = resolve(found.n, 'module');
    if (!url) continue;
    const dynamic = found.d >= 0;
    out += source.slice(at, found.s) + (dynamic ? JSON.stringify(url) : url);
    at = found.e;
  }
  out += source.slice(at);
  return out.replace(NEW_URL, (whole, _quote: string, ref: string) => {
    const url = resolve(ref, 'asset');
    return url ? `new URL(${JSON.stringify(url)})` : whole;
  });
}

const SRCSET_ITEM = /^\s*(\S+)(\s+.*)?$/;

function rewriteSrcset(value: string, resolve: Resolve): string {
  return value
    .split(',')
    .map((item) => {
      const match = SRCSET_ITEM.exec(item);
      if (!match) return item;
      const url = resolve(match[1]!, 'asset');
      return url ? `${url}${match[2] ?? ''}` : item;
    })
    .join(', ');
}

/** Each attribute that holds a reference, by element, and what it is for. */
const ATTRIBUTES: readonly { selector: string; attr: string; use: (el: Element) => RefUse }[] = [
  {
    selector: 'script[src]',
    attr: 'src',
    use: (el) => {
      const t = el.getAttribute('type');
      return t === 'module' || t === 'text/babel' ? 'module' : 'script';
    },
  },
  { selector: 'link[href]', attr: 'href', use: linkUse },
  {
    selector: 'img[src], source[src], audio[src], video[src], track[src], embed[src]',
    attr: 'src',
    use: () => 'asset',
  },
  { selector: 'input[type="image"][src]', attr: 'src', use: () => 'asset' },
  { selector: 'video[poster]', attr: 'poster', use: () => 'asset' },
  { selector: 'object[data]', attr: 'data', use: () => 'asset' },
  { selector: 'iframe[src]', attr: 'src', use: () => 'page' },
];

function linkUse(el: Element): RefUse {
  const rel = (el.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
  if (rel.includes('stylesheet')) return 'style';
  if (rel.includes('modulepreload')) return 'module';
  return 'asset';
}

/**
 * Maps a parsed page's references in place: attributes, srcset, style attributes, <style>
 * elements, inline module scripts and an inline import map. Links between pages (`<a href>`)
 * stay as written: the runner opens them itself when clicked.
 */
export function rewriteDocument(doc: Document, resolve: Resolve): void {
  for (const base of Array.from(doc.querySelectorAll('base'))) base.remove();
  for (const { selector, attr, use } of ATTRIBUTES) {
    for (const el of Array.from(doc.querySelectorAll(selector))) {
      const url = resolve(el.getAttribute(attr)!, use(el));
      if (url) el.setAttribute(attr, url);
    }
  }
  for (const el of Array.from(doc.querySelectorAll('img[srcset], source[srcset]'))) {
    el.setAttribute('srcset', rewriteSrcset(el.getAttribute('srcset')!, resolve));
  }
  // SVG's <image> and <use>: href, or xlink:href in older files.
  for (const el of Array.from(doc.querySelectorAll('image, use'))) {
    for (const attr of ['href', 'xlink:href']) {
      const value = el.getAttribute(attr);
      if (value === null) continue;
      const url = resolve(value, 'asset');
      if (url) el.setAttribute(attr, url);
    }
  }
  for (const el of Array.from(doc.querySelectorAll('[style]'))) {
    el.setAttribute('style', rewriteCss(el.getAttribute('style')!, resolve));
  }
  for (const el of Array.from(doc.querySelectorAll('style'))) {
    el.textContent = rewriteCss(el.textContent ?? '', resolve);
  }
  for (const el of Array.from(doc.querySelectorAll('script:not([src])'))) {
    const type = el.getAttribute('type');
    if (type === 'module') el.textContent = rewriteModule(el.textContent ?? '', resolve);
    if (type === 'importmap') el.textContent = rewriteImportMap(el.textContent ?? '', resolve);
  }
}

function rewriteImportMap(text: string, resolve: Resolve): string {
  try {
    const map = JSON.parse(text) as { imports?: Record<string, string> };
    for (const [name, target] of Object.entries(map.imports ?? {})) {
      const url = resolve(target, 'module');
      if (url) map.imports![name] = url;
    }
    return JSON.stringify(map);
  } catch {
    return text;
  }
}
