/**
 * Runner runtime helpers: JSX/TypeScript Sucrase loading and transpilation, `<script type="text/babel">`,
 * JSX entry HTML boot, and patching `fetch`/`XMLHttpRequest`/`Worker` for virtual frame files.
 */
import { resolveRef, typeOf } from './paths';
import { rewriteModule } from './rewrite';
import type { UrlMap } from './url-map';

const JSX_TS_FILE = /\.(?:jsx|tsx|ts)$/i;
export const JSX_ENTRY = /\.(?:jsx|tsx)$/i;

export type SucraseTransform = (
  code: string,
  options: {
    transforms: readonly ('jsx' | 'typescript')[];
    jsxRuntime?: 'automatic' | 'classic' | 'preserve';
    production?: boolean;
    filePath?: string;
  },
) => { code: string };

export interface JsRuntime {
  readonly bareImports: ReadonlyMap<string, string> | undefined;
  readonly sucraseTransform: SucraseTransform | null;
  readonly transformModule: ((path: string, source: string) => string) | undefined;
}

export async function loadJsxRuntime(
  runtime: string | undefined,
  entry: string,
  files: ReadonlyMap<string, Uint8Array>,
  port: MessagePort,
): Promise<JsRuntime> {
  const bareImports = runtime
    ? new Map<string, string>([
        ['react', `${runtime}react.js`],
        ['react-dom', `${runtime}react-dom.js`],
        ['react-dom/client', `${runtime}react-dom-client.js`],
        ['react/jsx-runtime', `${runtime}react-jsx-runtime.js`],
        ['lucide-react', `${runtime}lucide-react.js`],
        ['recharts', `${runtime}recharts.js`],
      ])
    : undefined;

  let sucraseTransform: SucraseTransform | null = null;
  const hasJsxOrTs = [...files.keys()].some((p) => JSX_TS_FILE.test(p));
  const entryBytes = files.get(entry);
  const hasBabelScript =
    Boolean(entryBytes && /\.html?$/i.test(entry)) &&
    /<script\b[^>]*\btype\s*=\s*["']text\/babel["']/i.test(new TextDecoder().decode(entryBytes));
  if (runtime && (hasJsxOrTs || hasBabelScript)) {
    try {
      const mod = (await import(/* @vite-ignore */ `${runtime}sucrase.js`)) as {
        transform: SucraseTransform;
      };
      sucraseTransform = mod.transform;
    } catch (err) {
      port.postMessage({
        id: 0,
        method: 'frame.problem',
        params: { kind: 'error', message: `Failed to load JSX runtime: ${String(err)}` },
      });
    }
  }

  const transformModule = sucraseTransform
    ? (path: string, source: string): string => {
        if (!JSX_TS_FILE.test(path)) return source;
        const isTs = /\.tsx?$/i.test(path);
        const isJsx = /\.(?:jsx|tsx)$/i.test(path);
        const transforms: ('jsx' | 'typescript')[] = [];
        if (isTs) transforms.push('typescript');
        if (isJsx) transforms.push('jsx');
        try {
          return sucraseTransform(source, {
            transforms,
            jsxRuntime: 'automatic',
            production: true,
            filePath: path,
          }).code;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          port.postMessage({
            id: 0,
            method: 'frame.problem',
            params: { kind: 'error', message: `${path}: ${msg}` },
          });
          return `throw new SyntaxError(${JSON.stringify(`${path}: ${msg}`)});`;
        }
      }
    : undefined;

  return { bareImports, sucraseTransform, transformModule };
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export function buildJsxEntryHtml(options: {
  readonly entry: string;
  readonly entryUrl: string | null;
  readonly runtime: string;
  readonly bareImports: ReadonlyMap<string, string> | undefined;
  readonly tailwind: boolean | undefined;
}): string {
  const { entry, entryUrl, runtime, bareImports, tailwind } = options;
  const importMap = JSON.stringify({
    imports: Object.fromEntries(bareImports ?? []),
  });
  const tw =
    tailwind !== false
      ? `<script src="${escapeAttr(runtime)}tailwind.js"></script><style type="text/tailwindcss">@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));</style>`
      : '';
  const boot = [
    `import React from ${JSON.stringify(`${runtime}react.js`)};`,
    `import { createRoot } from ${JSON.stringify(`${runtime}react-dom-client.js`)};`,
    `import * as Mod from ${JSON.stringify(entryUrl ?? '')};`,
    `const App = Mod.default ?? Mod.App;`,
    `class PenmossErrorBoundary extends React.Component {`,
    `  constructor(p) { super(p); this.state = { error: null }; }`,
    `  static getDerivedStateFromError(error) { return { error }; }`,
    `  componentDidCatch(error) {`,
    `    const msg = error instanceof Error ? error.message : String(error);`,
    `    void window.penmoss?.call('frame.problem', { kind: 'error', message: msg }).catch(() => {});`,
    `  }`,
    `  render() {`,
    `    if (this.state.error) {`,
    `      return React.createElement('div', { style: { padding: '16px', fontFamily: 'ui-monospace, monospace', color: 'var(--pm-danger, #b3261e)', background: 'var(--pm-raised, #fff)', border: '1px solid var(--pm-border, #dedbd2)', borderRadius: '8px', margin: '16px' } },`,
    `        React.createElement('strong', null, 'Render Error'),`,
    `        React.createElement('pre', { style: { whiteSpace: 'pre-wrap', marginTop: '8px', fontSize: '12px' } }, String(this.state.error?.stack || this.state.error))`,
    `      );`,
    `    }`,
    `    return this.props.children;`,
    `  }`,
    `}`,
    `const el = document.getElementById('root');`,
    `if (typeof App === 'function') {`,
    `  createRoot(el).render(React.createElement(PenmossErrorBoundary, null, React.createElement(App)));`,
    `} else {`,
    `  throw new Error(${JSON.stringify(`${entry} must export a default React component.`)});`,
    `}`,
  ].join('\n');
  const bootUrl = URL.createObjectURL(new Blob([boot], { type: 'text/javascript' }));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><script type="importmap">${importMap}</script>${tw}<style>html,body{margin:0;padding:0;background:var(--pm-bg,#fbfaf7);color:var(--pm-fg,#1f2421);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;}</style></head><body><div id="root"></div><script type="module" src="${escapeAttr(bootUrl)}"></script></body></html>`;
}

/** Transpile any `<script type="text/babel">` (inline or external) with Sucrase before rewriting. */
export function transpileBabelScripts(
  doc: Document,
  options: {
    readonly entry: string;
    readonly files: ReadonlyMap<string, Uint8Array>;
    readonly urls: UrlMap;
    readonly sucraseTransform: SucraseTransform | null;
    readonly port: MessagePort;
  },
): void {
  const { entry, files, urls, sucraseTransform, port } = options;
  for (const s of Array.from(doc.querySelectorAll('script[type="text/babel"]'))) {
    if (sucraseTransform) {
      const srcAttr = s.getAttribute('src');
      let rawCode: string | null = null;
      let scriptPath = entry;
      if (srcAttr) {
        const resolved = resolveRef(entry, srcAttr);
        const target = resolved ? files.get(resolved.path) : undefined;
        if (target) {
          rawCode = new TextDecoder().decode(target);
          scriptPath = resolved!.path;
        }
      } else {
        rawCode = s.textContent ?? '';
      }
      if (rawCode !== null) {
        try {
          const compiled = sucraseTransform(rawCode, {
            transforms: ['jsx', 'typescript'],
            jsxRuntime: 'automatic',
            production: true,
            filePath: scriptPath,
          }).code;
          const rewritten = rewriteModule(compiled, (ref) =>
            urls.resolve(scriptPath, ref, 'module'),
          );
          const blobUrl = URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript' }));
          s.setAttribute('type', 'module');
          s.setAttribute('src', blobUrl);
          s.textContent = '';
          continue;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          port.postMessage({
            id: 0,
            method: 'frame.problem',
            params: { kind: 'error', message: `${scriptPath}: ${msg}` },
          });
        }
      }
    }
    s.setAttribute('type', 'module');
  }
}

/** fetch, XMLHttpRequest and Worker reach the frame's files by their relative paths too. */
export function patchRuntime(urls: UrlMap, root: URL): void {
  const local = (input: string | URL): string | null => {
    let url: URL;
    try {
      url = new URL(input, document.baseURI);
    } catch {
      return null;
    }
    if (!url.href.startsWith(root.href)) return null;
    try {
      return decodeURIComponent(url.pathname.slice(root.pathname.length));
    } catch {
      return null;
    }
  };
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const path = local(input instanceof Request ? input.url : input);
    if (path === null) return realFetch(input, init);
    const bytes = urls.file(path);
    return Promise.resolve(
      bytes
        ? new Response(bytes as BodyInit, { headers: { 'Content-Type': typeOf(path) } })
        : new Response('Not found', { status: 404 }),
    );
  };
  // The page's own open, taken unbound: it is called with each request as `this`.
  const open = Reflect.get(XMLHttpRequest.prototype, 'open') as (
    this: XMLHttpRequest,
    ...args: unknown[]
  ) => void;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    const path = local(url);
    const mapped = path === null ? null : urls.url(path, 'asset');
    open.call(this, method, mapped ?? url, ...rest);
  };
  const RealWorker = window.Worker;
  window.Worker = class extends RealWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      const path = local(url);
      const mapped =
        path === null ? null : urls.url(path, options?.type === 'module' ? 'module' : 'script');
      super(mapped ?? url, options);
    }
  };
}
