/**
 * preview_page (PEN-335, PEN-342 T6): the Mac app's binary, as `penmoss mcp`, runs a page out of
 * sight and tells the agent what happened. The page loads in an offscreen window (never shown on
 * screen, nor in the Dock) with its own throwaway session: its files are served from memory under
 * `penmoss-preview://page/`, with Penmoss theme tokens (`--pm-*`), an in-memory `window.penmoss` +
 * `window.storage` bridge seeded from the page's current CRDT `page-data`, and the offline React/JSX
 * + Tailwind runtime at `__runtime__/`. External requests are refused and listed; uncaught errors
 * and console.error lines come back with a PNG screenshot.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, protocol, session } from 'electron';
import type { ItemPreviewAnswer, ItemPreviewInput } from '@penmoss/git-notebook/local';
import { PENMOSS } from '@penmoss/ui/theme/builtins';
import { themeVariables } from '@penmoss/ui/theme/css';
import { desktopConfig } from './config';
import { bestEffort } from '@penmoss/core/best-effort';

const SCHEME = 'penmoss-preview';
const ORIGIN = `${SCHEME}://page/`;
const RUNTIME_PREFIX = '__runtime__/';
const LOAD_LIMIT_MS = 10_000;
const MAX_LISTED = 50;
const JSX_ENTRY = /\.(?:jsx|tsx)$/i;
const JSX_TS_FILE = /\.(?:jsx|tsx|ts)$/i;

/** Before the app is ready (cli-mode.ts): the scheme resolves relative paths and runs fetch. */
export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
    },
  ]);
}

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  jsx: 'text/javascript; charset=utf-8',
  ts: 'text/javascript; charset=utf-8',
  tsx: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
};

const typeOf = (path: string) =>
  TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

interface PageSettings {
  readonly entry?: unknown;
  readonly runtime?: unknown;
  readonly tailwind?: unknown;
}

function parseSettings(files: Readonly<Record<string, string>>): PageSettings {
  try {
    const parsed = JSON.parse(files['page.json'] ?? '{}') as unknown;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** The page's entry: page.json's `entry`, else index.html, else App.tsx / App.jsx. */
function previewEntry(files: Readonly<Record<string, string>>): string {
  const settings = parseSettings(files);
  if (typeof settings.entry === 'string' && settings.entry.trim() !== '') {
    return settings.entry.trim();
  }
  if (files['index.html'] !== undefined) return 'index.html';
  if (files['App.tsx'] !== undefined) return 'App.tsx';
  if (files['App.jsx'] !== undefined) return 'App.jsx';
  return 'index.html';
}

/** Locates an offline Artifact Runtime file in the bundled web app or repo fallback. */
function readRuntimeAsset(name: string): Buffer | null {
  if (!/^[a-z0-9._-]+$/i.test(name)) return null;
  const webRoot = desktopConfig({
    env: process.env,
    packaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
  }).webRoot;
  const candidates = [
    join(webRoot, 'plugins', 'pages', 'runtime', name),
    join(dirname(fileURLToPath(import.meta.url)), '../../../plugins/pages/app/runtime', name),
  ];
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path);
  }
  return null;
}

function themeCss(variant: 'light' | 'dark'): string {
  const vars = Object.entries(themeVariables(PENMOSS, variant))
    .map(([k, v]) => `${k}:${v};`)
    .join('');
  return `:root{color-scheme:${variant};${vars}}`;
}

/**
 * In-memory `window.penmoss` + Claude `window.storage` preload script seeded from `pageData`
 * so stateful forms and dashboards render cleanly in `preview_page` with zero false errors.
 */
function buildPreviewBridgeScript(input: ItemPreviewInput, variant: 'light' | 'dark'): string {
  const seed = JSON.stringify(
    input.pageData ?? { $schema: 'penmoss-page-data/v1', kv: {}, collections: {} },
  ).replace(/</g, '\\u003c');
  const varsJson = JSON.stringify(themeVariables(PENMOSS, variant));
  return `(function(){
    var snap = ${seed};
    var kv = Object.assign({}, snap.kv || {});
    var sharedKv = Object.assign({}, snap.shared || {});
    var cols = {};
    Object.entries(snap.collections || {}).forEach(function(e){ cols[e[0]] = e[1].slice(); });
    var listeners = new Set();
    var emit = function(ev){ listeners.forEach(function(fn){ try { fn(ev); } catch(_){} }); };
    var bag = function(s){ return s ? sharedKv : kv; };
    var notAllowed = function(what){ var e = new Error('This page needs ' + what); e.name = 'NotAllowed'; e.code = 'not_allowed'; return Promise.reject(e); };
    var penmossStorage = Object.freeze({
      get: function(key, opts){
        if (key === undefined) return Promise.resolve(Object.prototype.hasOwnProperty.call(kv, '$default') ? kv['$default'] : null);
        var b = bag(opts && opts.shared);
        return Promise.resolve(Object.prototype.hasOwnProperty.call(b, key) ? b[key] : null);
      },
      set: function(){
        if (arguments.length <= 1) { kv['$default'] = arguments[0] === undefined ? null : arguments[0]; emit({ keys: ['$default'], sharedKeys: [], collections: [], local: true }); return Promise.resolve(null); }
        var k = String(arguments[0]), v = arguments[1] === undefined ? null : arguments[1], s = Boolean(arguments[2] && arguments[2].shared);
        bag(s)[k] = v;
        emit({ keys: s ? [] : [k], sharedKeys: s ? [k] : [], collections: [], local: true });
        return Promise.resolve(null);
      },
      delete: function(k, opts){
        var s = Boolean(opts && opts.shared), b = bag(s), had = Object.prototype.hasOwnProperty.call(b, k);
        delete b[k];
        if (had) emit({ keys: s ? [] : [k], sharedKeys: s ? [k] : [], collections: [], local: true });
        return Promise.resolve(had);
      },
      list: function(prefix, opts){
        var p = prefix || '', b = bag(opts && opts.shared);
        return Promise.resolve(Object.keys(b).filter(function(k){ return k.startsWith(p); }).sort());
      },
      clear: function(){ kv = {}; sharedKv = {}; cols = {}; emit({ keys: [], sharedKeys: [], collections: [], local: true }); return Promise.resolve(null); },
      collections: function(){ return Promise.resolve(Object.keys(cols).sort()); },
      snapshot: function(){ var out = { $schema: 'penmoss-page-data/v1', kv: Object.assign({}, kv), collections: Object.assign({}, cols) }; if (Object.keys(sharedKv).length > 0) out.shared = Object.assign({}, sharedKv); return Promise.resolve(out); },
      onChange: function(fn){ listeners.add(fn); return function(){ listeners.delete(fn); }; },
      collection: function(name){
        var rowsOf = function(){ return cols[name] || (cols[name] = []); };
        return Object.freeze({
          add: function(fields){
            var now = new Date().toISOString();
            var rec = Object.assign({ id: 'PRV' + Math.random().toString(36).slice(2, 10).toUpperCase(), createdAt: now, updatedAt: now }, fields);
            rowsOf().push(rec);
            emit({ keys: [], sharedKeys: [], collections: [name], local: true });
            return Promise.resolve(rec);
          },
          get: function(id){ return Promise.resolve(rowsOf().find(function(r){ return r.id === id; }) || null); },
          update: function(id, patch){
            var r = rowsOf().find(function(x){ return x.id === id; });
            if (!r) return Promise.reject(new Error('Not found'));
            Object.assign(r, patch, { updatedAt: new Date().toISOString() });
            emit({ keys: [], sharedKeys: [], collections: [name], local: true });
            return Promise.resolve(r);
          },
          delete: function(id){
            var list = rowsOf(), i = list.findIndex(function(x){ return x.id === id; });
            if (i < 0) return Promise.resolve(false);
            list.splice(i, 1);
            emit({ keys: [], sharedKeys: [], collections: [name], local: true });
            return Promise.resolve(true);
          },
          list: function(q){
            var out = rowsOf().slice();
            if (q && q.where) out = out.filter(function(r){ return Object.entries(q.where).every(function(e){ return r[e[0]] === e[1]; }); });
            return Promise.resolve(out);
          },
          watch: function(cb, q){
            var run = function(){ penmossStorage.collection(name).list(q).then(cb); };
            var off = penmossStorage.onChange(function(ev){ if (ev.collections.indexOf(name) >= 0) run(); });
            run();
            return Promise.resolve(off);
          }
        });
      }
    });
    var claudeStorage = Object.freeze({
      get: function(key, shared){
        var s = Boolean(shared), b = bag(s);
        if (!Object.prototype.hasOwnProperty.call(b, key)) return Promise.resolve(null);
        var v = b[key];
        return Promise.resolve({ key: key, value: typeof v === 'string' ? v : JSON.stringify(v), shared: s });
      },
      set: function(key, value, shared){
        var s = Boolean(shared), str = typeof value === 'string' ? value : JSON.stringify(value == null ? null : value);
        bag(s)[key] = str;
        emit({ keys: s ? [] : [key], sharedKeys: s ? [key] : [], collections: [], local: true });
        return Promise.resolve({ key: key, value: str, shared: s });
      },
      delete: function(key, shared){
        var s = Boolean(shared), b = bag(s), had = Object.prototype.hasOwnProperty.call(b, key);
        delete b[key];
        if (had) emit({ keys: s ? [] : [key], sharedKeys: s ? [key] : [], collections: [], local: true });
        return Promise.resolve({ key: key, deleted: had, shared: s });
      },
      list: function(prefix, shared){
        var s = Boolean(shared), p = prefix || '';
        var keys = Object.keys(bag(s)).filter(function(k){ return k.startsWith(p); }).sort();
        var out = { keys: keys, shared: s };
        if (p) out.prefix = p;
        return Promise.resolve(out);
      }
    });
    Object.defineProperty(window, 'storage', { value: claudeStorage, configurable: false, writable: false });
    Object.defineProperty(window, 'penmoss', {
      value: Object.freeze({
        api: 1,
        kind: 'page',
        context: {},
        theme: { dark: ${variant === 'dark'}, vars: ${varsJson} },
        call: function(){ return Promise.resolve(null); },
        on: function(){ return function(){}; },
        storage: penmossStorage,
        chat: Object.freeze({ status: function(){ return Promise.resolve({ connected: false }); }, send: function(){ return Promise.resolve({ sent: false }); } }),
        bases: Object.freeze({ query: function(){ return notAllowed('Read Your Bases'); }, watch: function(){ return notAllowed('Read Your Bases'); } }),
        notes: Object.freeze({ search: function(){ return notAllowed('Search and Read Your Notes'); }, read: function(){ return notAllowed('Search and Read Your Notes'); } }),
        tags: Object.freeze({ list: function(){ return notAllowed('See Your Tags'); } }),
      }),
      configurable: false,
      writable: false
    });
  })();`;
}

function buildRuntimeImportMap(): string {
  const base = `${ORIGIN}${RUNTIME_PREFIX}`;
  return JSON.stringify({
    imports: {
      react: `${base}react.js`,
      'react-dom': `${base}react-dom.js`,
      'react-dom/client': `${base}react-dom-client.js`,
      'react/jsx-runtime': `${base}react-jsx-runtime.js`,
      'lucide-react': `${base}lucide-react.js`,
      recharts: `${base}recharts.js`,
    },
  });
}

function injectPreambleIntoHtml(html: string, preamble: string, variant: 'light' | 'dark'): string {
  const withTheme = html.replace(/<html(\b[^>]*)>/i, `<html$1 data-theme="${variant}">`);
  if (/<head\b[^>]*>/i.test(withTheme)) {
    return withTheme.replace(/<head\b[^>]*>/i, (m) => `${m}\n${preamble}`);
  }
  return `<!doctype html><html data-theme="${variant}"><head>${preamble}</head><body>${withTheme}</body></html>`;
}

function buildJsxPreviewShell(
  entry: string,
  preamble: string,
  variant: 'light' | 'dark',
  tailwind: boolean,
): string {
  const rt = `${ORIGIN}${RUNTIME_PREFIX}`;
  const tw = tailwind
    ? `<script src="${rt}tailwind.js"></script><style type="text/tailwindcss">@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));</style>`
    : '';
  return `<!doctype html>
<html lang="en" data-theme="${variant}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${preamble}
  ${tw}
  <style>html,body{margin:0;padding:0;background:var(--pm-bg);color:var(--pm-fg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;}</style>
</head>
<body>
  <div id="root"></div>
  <script type="module">
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { transform } from '${rt}sucrase.js';
    const files = window.__penmossPreviewFiles;
    const MOD_EXTS = ['.tsx', '.ts', '.jsx', '.js', '.mjs'];
    const BUILTINS = {
      'react': '${rt}react.js',
      'react-dom': '${rt}react-dom.js',
      'react-dom/client': '${rt}react-dom-client.js',
      'react/jsx-runtime': '${rt}react-jsx-runtime.js',
      'lucide-react': '${rt}lucide-react.js',
      'recharts': '${rt}recharts.js',
    };
    const cache = new Map();
    const resolveMod = (from, ref) => {
      if (BUILTINS[ref]) return BUILTINS[ref];
      if (!ref.startsWith('.') && !ref.startsWith('/')) return ref;
      const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
      const parts = (ref.startsWith('/') ? ref.slice(1) : dir + ref).split('/');
      const out = [];
      for (const p of parts) { if (p === '' || p === '.') continue; if (p === '..') out.pop(); else out.push(p); }
      const base = out.join('/');
      if (files[base] !== undefined) return compile(base);
      for (const ext of MOD_EXTS) {
        if (files[base + ext] !== undefined) return compile(base + ext);
        if (files[base + '/index' + ext] !== undefined) return compile(base + '/index' + ext);
      }
      return ref;
    };
    function compile(path) {
      if (cache.has(path)) return cache.get(path);
      const src = files[path] ?? '';
      const isTs = /\\.tsx?$/i.test(path);
      const isJsx = /\\.(?:jsx|tsx)$/i.test(path);
      const transforms = [];
      if (isTs) transforms.push('typescript');
      if (isJsx) transforms.push('jsx');
      let code = transforms.length ? transform(src, { transforms, jsxRuntime: 'automatic', production: true, filePath: path }).code : src;
      code = code.replace(/((?:import|export)\\s+(?:[\\s\\S]*?\\s+from\\s+)?)(["'])([^"']+)\\2/g, (m, pre, q, ref) => pre + q + resolveMod(path, ref) + q);
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      cache.set(path, url);
      return url;
    }
    class ErrorBoundary extends React.Component {
      constructor(p) { super(p); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error }; }
      componentDidCatch(error) { console.error(error?.message || String(error)); }
      render() {
        if (this.state.error) return React.createElement('pre', { style: { padding: '16px', color: 'var(--pm-danger)' } }, String(this.state.error));
        return this.props.children;
      }
    }
    const mod = await import(compile(${JSON.stringify(entry)}));
    const App = mod.default ?? mod.App;
    if (typeof App !== 'function') throw new Error(${JSON.stringify(`${entry} must export a default React component.`)});
    createRoot(document.getElementById('root')).render(React.createElement(ErrorBoundary, null, React.createElement(App)));
  </script>
</body>
</html>`;
}

/** Whether a request stays inside the page (its files, data: and blob: URLs). */
const insidePage = (url: string): boolean =>
  url.startsWith(ORIGIN) ||
  url.startsWith('data:') ||
  url.startsWith('blob:') ||
  url === 'about:blank';

let previews = 0;

/** Runs the page and reports: its errors, what it asked for outside itself, and a picture. */
export async function previewPage(input: ItemPreviewInput): Promise<ItemPreviewAnswer> {
  await app.whenReady();
  const entry = previewEntry(input.files);
  if (input.files[entry] === undefined) return { error: `its entry, ${entry}, is missing` };
  const variant = input.theme === 'dark' ? 'dark' : 'light';
  const settings = parseSettings(input.files);
  const isJsxEntry = JSX_ENTRY.test(entry);
  const hasJsx = Object.keys(input.files).some((p) => JSX_TS_FILE.test(p));
  const hasBabelScript =
    /\.html?$/i.test(entry) &&
    /<script\b[^>]*\btype\s*=\s*["']text\/babel["']/i.test(input.files[entry] ?? '');
  const wantsTailwind =
    settings.tailwind === true ||
    (settings.tailwind !== false && (isJsxEntry || settings.runtime === 'react' || hasBabelScript));
  const needsRuntime =
    isJsxEntry || hasJsx || hasBabelScript || settings.runtime === 'react' || wantsTailwind;

  const babelBootScript = hasBabelScript
    ? `<script type="module">(async()=>{const {transform}=await import(${JSON.stringify(`${ORIGIN}${RUNTIME_PREFIX}sucrase.js`)});for(const s of Array.from(document.querySelectorAll('script[type="text/babel"]'))){const src=s.getAttribute('src');const code=src?await (await fetch(src)).text():(s.textContent||'');const out=transform(code,{transforms:['jsx','typescript'],jsxRuntime:'automatic',production:true,filePath:src||'inline.jsx'}).code;const u=URL.createObjectURL(new Blob([out],{type:'text/javascript'}));await import(u);}})().catch(e=>{console.error(e);});</script>`
    : '';

  const filesScript = isJsxEntry
    ? `<script>window.__penmossPreviewFiles=${JSON.stringify(input.files).replace(/</g, '\\u003c')};</script>`
    : '';
  const preamble = [
    `<style id="penmoss-tokens">${themeCss(variant)}</style>`,
    needsRuntime ? `<script type="importmap">${buildRuntimeImportMap()}</script>` : '',
    `<script>${buildPreviewBridgeScript(input, variant)}</script>`,
    filesScript,
  ]
    .filter(Boolean)
    .join('\n');

  // In memory only (no `persist:`): nothing it stores outlives the preview.
  const ses = session.fromPartition(`penmoss-preview-${process.pid}-${++previews}`, {
    cache: false,
  });
  const errors: string[] = [];
  const blocked = new Set<string>();
  const say = (text: string) => {
    if (errors.length < MAX_LISTED) errors.push(text.slice(0, 2_000));
  };
  ses.protocol.handle(SCHEME, async (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''));
    if (path.startsWith(RUNTIME_PREFIX)) {
      const bytes = readRuntimeAsset(path.slice(RUNTIME_PREFIX.length));
      if (bytes) {
        return new Response(new Uint8Array(bytes), {
          headers: { 'content-type': typeOf(path) },
        });
      }
      say(`${path}: runtime asset not found (404)`);
      return new Response('Not found', { status: 404 });
    }
    if (path === '__preview_jsx_entry__.html' && isJsxEntry) {
      return new Response(buildJsxPreviewShell(entry, preamble, variant, wantsTailwind), {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    const text = input.files[path];
    if (text !== undefined) {
      if (path === entry && /\.html?$/i.test(path)) {
        const extraTw = wantsTailwind
          ? `<script src="${ORIGIN}${RUNTIME_PREFIX}tailwind.js"></script><style type="text/tailwindcss">@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));</style>`
          : '';
        return new Response(
          injectPreambleIntoHtml(text, `${preamble}\n${extraTw}\n${babelBootScript}`, variant),
          {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          },
        );
      }
      return new Response(text, { headers: { 'content-type': typeOf(path) } });
    }
    const bytes = await input.attachment(path);
    if (bytes)
      return new Response(Buffer.from(bytes), { headers: { 'content-type': typeOf(path) } });
    say(`${path}: not found (404)`);
    return new Response('Not found', { status: 404 });
  });
  ses.webRequest.onBeforeRequest((details, callback) => {
    if (insidePage(details.url)) return callback({});
    if (blocked.size < MAX_LISTED) blocked.add(details.url.slice(0, 500));
    callback({ cancel: true });
  });
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const window = new BrowserWindow({
    show: false,
    width: input.width,
    height: input.height,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      offscreen: true,
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  try {
    const contents = window.webContents;
    contents.setWindowOpenHandler(({ url }) => {
      if (blocked.size < MAX_LISTED) blocked.add(url.slice(0, 500));
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (url.startsWith(ORIGIN)) return;
      event.preventDefault();
      if (blocked.size < MAX_LISTED) blocked.add(url.slice(0, 500));
    });
    contents.on('console-message', (event) => {
      if (event.level !== 'error') return;
      const where = event.sourceId
        ? ` (${event.sourceId.replace(ORIGIN, '')}:${event.lineNumber})`
        : '';
      say(`${event.message}${where}`);
    });
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      // A refused request fails with ERR_BLOCKED_BY_CLIENT: listed as blocked already.
      if (code !== -20 && mainFrame)
        say(`${url.replace(ORIGIN, '')} failed to load: ${description}`);
    });
    contents.on('render-process-gone', (_event, details) =>
      say(`the page crashed (${details.reason})`),
    );
    const targetUrl = isJsxEntry
      ? `${ORIGIN}__preview_jsx_entry__.html`
      : `${ORIGIN}${encodeURI(entry)}`;
    const loaded = contents.loadURL(targetUrl).then(
      () => true,
      () => false,
    );
    const inTime = await Promise.race([
      loaded,
      new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), LOAD_LIMIT_MS)),
    ]);
    if (inTime === 'late') say(`it was still loading after ${LOAD_LIMIT_MS / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, input.waitMs));
    const image = window.isDestroyed() ? null : await contents.capturePage();
    const png = image && !image.isEmpty() ? new Uint8Array(image.toPNG()) : null;
    return { errors, blocked: [...blocked], png };
  } finally {
    if (!window.isDestroyed()) window.destroy();
    ses.protocol.unhandle(SCHEME);
    void bestEffort(ses.clearStorageData());
  }
}
