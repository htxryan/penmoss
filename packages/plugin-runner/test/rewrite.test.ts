// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { isLocalRef, resolveRef, typeOf } from '../src/paths';
import { ready, rewriteCss, rewriteDocument, rewriteModule, type RefUse } from '../src/rewrite';
import { UrlMap } from '../src/url-map';

beforeAll(() => ready);

describe('paths', () => {
  it('resolves a reference from a file to another file, never above the top', () => {
    expect(resolveRef('index.html', 'app.js')).toEqual({ path: 'app.js', suffix: '' });
    expect(resolveRef('css/site.css', '../fonts/a.woff2?v=3#x')).toEqual({
      path: 'fonts/a.woff2',
      suffix: '?v=3#x',
    });
    expect(resolveRef('a/b/c.js', './d.js')).toEqual({ path: 'a/b/d.js', suffix: '' });
    expect(resolveRef('a/b/c.js', '/top.js')).toEqual({ path: 'top.js', suffix: '' });
    expect(resolveRef('a/b.js', '%20x%20.js')).toEqual({ path: 'a/ x .js', suffix: '' });
    expect(resolveRef('index.html', '../../etc/passwd')).toBeNull();
    for (const ref of [
      'https://x.org/a.js',
      '//cdn.org/a.js',
      'data:,x',
      'blob:x',
      '#top',
      'mailto:a@b',
      'javascript:alert(1)',
      '',
    ]) {
      expect(isLocalRef(ref)).toBe(false);
      expect(resolveRef('index.html', ref)).toBeNull();
    }
    expect(typeOf('a/B.SVG')).toBe('image/svg+xml');
    expect(typeOf('noext')).toBe('application/octet-stream');
  });
});

const names = (map: Record<string, string>) => (ref: string, use: RefUse) =>
  map[`${use}:${ref}`] ?? null;

describe('rewriting', () => {
  it('maps a stylesheet’s url() and @import', () => {
    const css = `@import "base.css"; body { background: url(img/a.png) } .b { background: url('https://x.org/b.png') }`;
    expect(
      rewriteCss(css, names({ 'style:base.css': 'blob:1', 'asset:img/a.png': 'blob:2' })),
    ).toBe(
      `@import "blob:1"; body { background: url("blob:2") } .b { background: url('https://x.org/b.png') }`,
    );
  });

  it('maps a module’s static and literal dynamic imports and new URL(…, import.meta.url)', () => {
    const source = [
      `import { a } from './a.js';`,
      `import './side.js';`,
      `export * from "./b.js";`,
      `const c = await import('./c.js');`,
      `const d = await import(name);`,
      `const img = new URL('./pic.png', import.meta.url);`,
      `import x from 'https://esm.sh/x';`,
      `console.log(import.meta.url);`,
    ].join('\n');
    const out = rewriteModule(
      source,
      names({
        'module:./a.js': 'blob:a',
        'module:./side.js': 'blob:s',
        'module:./b.js': 'blob:b',
        'module:./c.js': 'blob:c',
        'asset:./pic.png': 'blob:p',
      }),
    );
    expect(out).toContain(`from 'blob:a'`);
    expect(out).toContain(`import 'blob:s'`);
    expect(out).toContain(`from "blob:b"`);
    expect(out).toContain(`import("blob:c")`);
    expect(out).toContain('import(name)');
    expect(out).toContain('new URL("blob:p")');
    expect(out).toContain(`from 'https://esm.sh/x'`);
    expect(out).toContain('import.meta.url);');
  });

  it('maps a page’s references, and leaves links between pages for the runner', () => {
    const doc = new DOMParser().parseFromString(
      `<!doctype html><html><head><base href="https://evil.example/">
<link rel="stylesheet" href="site.css"><link rel="icon" href="icon.png">
<script type="module" src="app.js"></script><script src="classic.js"></script>
<script type="module">import './inline.js';</script>
<style>body { background: url(bg.png) }</style></head>
<body><img src="a.png" srcset="a.png 1x, a@2x.png 2x"><a href="about.html">About</a>
<div style="background: url(d.png)"></div><svg><use href="icons.svg#star"></use></svg>
<img src="https://x.org/remote.png"></body></html>`,
      'text/html',
    );
    rewriteDocument(doc, (ref, use) => (ref.startsWith('http') ? null : `blob:${use}/${ref}`));
    const html = doc.documentElement.outerHTML;
    expect(doc.querySelector('base')).toBeNull();
    expect(html).toContain('href="blob:style/site.css"');
    expect(html).toContain('href="blob:asset/icon.png"');
    expect(html).toContain('src="blob:module/app.js"');
    expect(html).toContain('src="blob:script/classic.js"');
    expect(html).toContain(`import 'blob:module/./inline.js'`);
    expect(html).toContain('url("blob:asset/bg.png")');
    expect(html).toContain('srcset="blob:asset/a.png 1x, blob:asset/a@2x.png 2x"');
    expect(html).toContain('href="about.html"');
    expect(html).toContain('url(&quot;blob:asset/d.png&quot;)');
    expect(html).toContain('href="blob:asset/icons.svg#star"');
    expect(html).toContain('src="https://x.org/remote.png"');
  });
});

describe('the URL map', () => {
  const text = (value: string) => new TextEncoder().encode(value);
  const made: { type: string; text: Promise<string> }[] = [];
  const map = () =>
    new UrlMap(
      new Map([
        ['index.html', text('<p>hi</p>')],
        ['js/app.js', text(`import { b } from './lib/b.js'; import '../css/x.css';`)],
        ['js/lib/b.js', text(`import { a } from '../app.js'; export const b = 1;`)],
        ['css/site.css', text(`body { background: url(../img/bg.png) }`)],
        ['img/bg.png', new Uint8Array([1, 2, 3])],
      ]),
      (blob) => {
        made.push({ type: blob.type, text: blob.text() });
        return `blob:${made.length}`;
      },
    );

  it('makes each file once, rewritten for its use, with a fragment kept and a query dropped', async () => {
    made.length = 0;
    const urls = map();
    expect(urls.resolve('index.html', 'css/site.css?v=1', 'style')).toBe('blob:2');
    expect(made[0]!.type).toBe('image/png');
    expect(await made[1]!.text).toBe('body { background: url("blob:1") }');
    expect(urls.resolve('index.html', 'css/site.css', 'style')).toBe('blob:2');
    expect(urls.resolve('index.html', 'img/bg.png#x', 'asset')).toBe('blob:1#x');
    expect(urls.resolve('index.html', 'missing.png', 'asset')).toBeNull();
    expect(urls.resolve('index.html', 'about.html', 'page')).toBeNull();
  });

  it('leaves an import that comes back round as written', async () => {
    made.length = 0;
    const urls = map();
    const app = urls.url('js/app.js', 'module');
    expect(app).toBe(`blob:${made.length}`);
    const b = await made.find((m) => m.type === 'text/javascript')!.text;
    // b.js imports app.js, which was being made: that import stays as written.
    expect(b).toContain(`from '../app.js'`);
  });
});
