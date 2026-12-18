/**
 * The runner (PEN-296 T3, P3): the one document every plugin UI and every page runs in, on
 * every platform. It is served under its frame's CSP, in an iframe sandboxed to scripts only
 * (an opaque origin: no cookies, storage or DOM of the app's). It says hello to the app's
 * window with its token, takes the port and files the host answers with, turns the files into
 * blob: URLs, writes the entry page into its own document, and gives the page `window.penmoss`.
 */
import { installPicker } from './picker';
import { dirOf, resolveRef, typeOf } from './paths';
import {
  API_VERSION,
  isStart,
  type Answer,
  type Event,
  type FrameTheme,
  type Hello,
  type Start,
} from './protocol';
import { ready, rewriteDocument, rewriteModule } from './rewrite';
import { UrlMap } from './url-map';
import { seal } from './seal';

interface FrameMeta {
  readonly token: string;
  readonly kind: 'plugin' | 'page';
}

function readMeta(): FrameMeta | null {
  const meta = document.querySelector('meta[name="penmoss-frame"]');
  try {
    return meta ? (JSON.parse(meta.getAttribute('content') ?? '') as FrameMeta) : null;
  } catch {
    return null;
  }
}

const me = readMeta();
const host = window.top;
// Before any page's code: no WebRTC, no frames of its own (seal.ts).
if (me) seal(window);
if (me && host && host !== window) {
  window.addEventListener('message', function onStart(event) {
    // Only the app's own window starts a frame: a viewer can't start the page it shows.
    if (event.source !== host || !isStart(event.data) || !event.ports[0]) return;
    window.removeEventListener('message', onStart);
    void start(event.data, event.ports[0]);
  });
  const hello: Hello = { penmoss: 'hello', api: API_VERSION, token: me.token };
  host.postMessage(hello, '*');
}

const JSX_TS_FILE = /\.(?:jsx|tsx|ts)$/i;
const JSX_ENTRY = /\.(?:jsx|tsx)$/i;

type SucraseTransform = (
  code: string,
  options: {
    transforms: readonly ('jsx' | 'typescript')[];
    jsxRuntime?: 'automatic' | 'classic' | 'preserve';
    production?: boolean;
    filePath?: string;
  },
) => { code: string };

/** Resolves once the page the runner wrote has loaded, its scripts run (`pageWritten`). */
let markLoaded: () => void = () => undefined;
const pageLoaded = new Promise<void>((resolve) => {
  markLoaded = resolve;
});

/** How long after the page loads a request still waits for its handler. */
const HANDLER_GRACE_MS = 1_000;

/** After the page is written: resolves `pageLoaded` when it loads, or at once if it has. */
function pageWritten(): void {
  if (document.readyState === 'complete') markLoaded();
  else window.addEventListener('load', () => markLoaded(), { once: true });
}

async function start(data: Start, port: MessagePort): Promise<void> {
  if (data.assets) return startFromAssets(data, data.assets, port);
  await ready;
  const files = new Map(data.files.map(([path, bytes]) => [path, bytes] as const));
  const runtime = data.runtime;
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
  const entryBytes = files.get(data.entry);
  const hasBabelScript =
    Boolean(entryBytes && /\.html?$/i.test(data.entry)) &&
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

  const urls = new UrlMap(files, {
    ...(transformModule ? { transformModule } : {}),
    ...(bareImports ? { bareImports } : {}),
  });
  const root = new URL('./', location.href);
  const bridge = makeBridge(port, data);
  // A page's Comment on an Element (PEN-297 T8): the runner picks, never the page's own code.
  if (data.kind === 'page') installPicker(bridge);
  patchRuntime(urls, root);
  Object.defineProperty(window, 'penmoss', { value: bridge, configurable: false, writable: false });
  if (data.kind === 'page') {
    Object.defineProperty(window, 'storage', {
      value: makeClaudeStorage(bridge.call),
      configurable: false,
      writable: false,
    });
  }
  open(data.entry);

  /** Writes `entry` into this document, its references mapped, with the bridge in place. */
  function open(entry: string, hash?: string): void {
    const isJsxEntry = Boolean(runtime && JSX_ENTRY.test(entry) && files.has(entry));
    let html: string;
    if (isJsxEntry) {
      const entryUrl = urls.url(entry, 'module');
      const importMap = JSON.stringify({
        imports: Object.fromEntries(bareImports ?? []),
      });
      const tw =
        data.tailwind !== false
          ? `<script src="${escapeAttr(runtime!)}tailwind.js"></script><style type="text/tailwindcss">@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));</style>`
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
      html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><script type="importmap">${importMap}</script>${tw}<style>html,body{margin:0;padding:0;background:var(--pm-bg,#fbfaf7);color:var(--pm-fg,#1f2421);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;}</style></head><body><div id="root"></div><script type="module" src="${escapeAttr(bootUrl)}"></script></body></html>`;
    } else {
      const bytes = files.get(entry);
      html = bytes
        ? new TextDecoder().decode(bytes)
        : `<!doctype html><p>${escapeHtml(entry)} isn’t one of this frame’s files.</p>`;
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (!isJsxEntry) {
      // Transpile any `<script type="text/babel">` (inline or external) with Sucrase before rewriting.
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
              const blobUrl = URL.createObjectURL(
                new Blob([rewritten], { type: 'text/javascript' }),
              );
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
      rewriteDocument(doc, (ref, use) => urls.resolve(entry, ref, use));
      if (runtime && bareImports) {
        const im = doc.createElement('script');
        im.type = 'importmap';
        im.textContent = JSON.stringify({ imports: Object.fromEntries(bareImports) });
        doc.head.prepend(im);
      }
      if (runtime && data.tailwind === true) {
        const twStyle = doc.createElement('style');
        twStyle.setAttribute('type', 'text/tailwindcss');
        twStyle.textContent =
          '@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));';
        doc.head.append(twStyle);
        const twScript = doc.createElement('script');
        twScript.src = `${runtime}tailwind.js`;
        doc.head.append(twScript);
      }
    }
    // Paths a script builds at run time resolve from the entry's folder, as they would on a server.
    const base = doc.createElement('base');
    base.href = new URL(dirOf(entry), root).href;
    doc.head.prepend(base);
    const tokens = doc.createElement('style');
    tokens.id = 'penmoss-tokens';
    tokens.textContent = themeCss(data.theme);
    doc.head.prepend(tokens);
    doc.documentElement.dataset['theme'] = data.theme.dark ? 'dark' : 'light';
    const text = `<!doctype html>\n${doc.documentElement.outerHTML}`;
    // Opening the document erases every listener on it and on the window: they go on after.
    document.open();
    reportProblems(port);
    // A link to another of the frame's pages opens it here; any other link goes to the app.
    document.addEventListener(
      'click',
      (event) => {
        const link = (event.target as Element | null)?.closest?.('a[href]');
        if (!link || event.defaultPrevented) return;
        const href = link.getAttribute('href')!;
        if (href.startsWith('#')) {
          event.preventDefault();
          scrollToFragment(href);
          return;
        }
        event.preventDefault();
        const found = resolveRef(entry, href);
        if (found && files.has(found.path) && typeOf(found.path) === 'text/html') {
          const hashAt = found.suffix.indexOf('#');
          open(found.path, hashAt >= 0 ? found.suffix.slice(hashAt) : undefined);
          return;
        }
        void bridge.call('ui.openLink', { url: new URL(href, document.baseURI).href });
      },
      true,
    );
    document.write(text);
    document.close();
    pageWritten();
    const targetHash = hash ?? (entry === data.entry ? data.fragment : undefined);
    if (targetHash) {
      scrollToFragmentWhenReady(targetHash);
      keepScroll(port, undefined);
    } else {
      keepScroll(port, entry === data.entry ? data.scroll : undefined);
    }
  }
}

/**
 * A page tells the host where it is scrolled, so the next frame its viewer makes (a reload after
 * an edit) opens there; and it opens at `at`, once it has laid out.
 */
function keepScroll(port: MessagePort, at: Start['scroll']): void {
  if (at && (at.x > 0 || at.y > 0)) {
    const go = () => window.scrollTo(at.x, at.y);
    if (document.readyState === 'complete') go();
    else window.addEventListener('load', go, { once: true });
  }
  let timer = 0;
  window.addEventListener(
    'scroll',
    () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        port.postMessage({
          id: 0,
          method: 'frame.scroll',
          params: { x: window.scrollX, y: window.scrollY },
        });
      }, 150);
    },
    { passive: true },
  );
}

/**
 * A shipped plugin (P11): its pages load by URL from its folder on the app's origin, which the
 * frame's CSP allows and nothing else of the app's; relative references resolve there through the
 * document's base, so a page loads only the files it uses.
 */
async function startFromAssets(data: Start, assets: string, port: MessagePort): Promise<void> {
  const bridge = makeBridge(port, data);
  Object.defineProperty(window, 'penmoss', { value: bridge, configurable: false, writable: false });
  await open(data.entry);

  async function open(entry: string, hash?: string): Promise<void> {
    let html = `<!doctype html><p>${escapeHtml(entry)} isn’t one of this frame’s files.</p>`;
    try {
      const response = await fetch(new URL(entry, assets), { credentials: 'omit' });
      if (response.ok) html = await response.text();
    } catch {
      // Not found: the page says so.
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const base = doc.createElement('base');
    base.href = new URL(dirOf(entry), assets).href;
    doc.head.prepend(base);
    const tokens = doc.createElement('style');
    tokens.id = 'penmoss-tokens';
    tokens.textContent = themeCss(data.theme);
    doc.head.prepend(tokens);
    doc.documentElement.dataset['theme'] = data.theme.dark ? 'dark' : 'light';
    const text = `<!doctype html>\n${doc.documentElement.outerHTML}`;
    document.open();
    reportProblems(port);
    document.addEventListener(
      'click',
      (event) => {
        const link = (event.target as Element | null)?.closest?.('a[href]');
        if (!link || event.defaultPrevented) return;
        const href = link.getAttribute('href')!;
        if (href.startsWith('#')) {
          event.preventDefault();
          scrollToFragment(href);
          return;
        }
        event.preventDefault();
        const url = new URL(href, document.baseURI);
        if (url.href.startsWith(assets) && typeOf(url.pathname) === 'text/html') {
          void open(
            decodeURIComponent(url.pathname.slice(new URL(assets).pathname.length)),
            url.hash || undefined,
          );
          return;
        }
        void bridge.call('ui.openLink', { url: url.href });
      },
      true,
    );
    document.write(text);
    document.close();
    pageWritten();
    const targetHash = hash ?? (entry === data.entry ? data.fragment : undefined);
    if (targetHash) scrollToFragmentWhenReady(targetHash);
  }
}

/** The page's `window.penmoss`: calls to the host, events from it, and what it was opened for. */
function makeBridge(port: MessagePort, data: Start) {
  let next = 1;
  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  let theme = data.theme;
  port.onmessage = (event: MessageEvent<Answer | Event>) => {
    const message = event.data;
    if ('id' in message) {
      const call = waiting.get(message.id);
      if (!call) return;
      waiting.delete(message.id);
      if ('error' in message) {
        const error = new Error(message.error.message);
        // A call the page wasn't allowed: NotAllowed, as the guide says (PEN-297 T7).
        if (message.error.code === 'not_allowed') error.name = 'NotAllowed';
        call.reject(Object.assign(error, { code: message.error.code }));
      } else {
        call.resolve(message.result);
      }
      return;
    }
    if (message.event === 'theme') {
      theme = message.data as FrameTheme;
      const style = document.getElementById('penmoss-tokens');
      if (style) style.textContent = themeCss(theme);
      document.documentElement.dataset['theme'] = theme.dark ? 'dark' : 'light';
    } else if (message.event === 'fragment' && typeof message.data === 'string') {
      scrollToFragment(message.data);
    }
    for (const listener of listeners.get(message.event) ?? []) listener(message.data);
  };
  const call = (method: string, params?: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      port.postMessage({ id, method, params });
    });
  const on = (event: string, listener: (data: unknown) => void): (() => void) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  };
  // What the app asks a plugin's service (API 2, PEN-367): a suggester's options, an action's
  // answer. The app sends `request` with an id; the handler's result (or error) goes back as
  // `request.answer`, and a request no handler takes is answered as unknown.
  const handlers = new Map<string, (data: unknown) => unknown>();
  on('request', (raw) => {
    const request = raw as { rid?: unknown; name?: unknown; data?: unknown } | null;
    if (!request || typeof request.rid !== 'number' || typeof request.name !== 'string') return;
    const { rid, name } = request;
    const answer = (reply: Record<string, unknown>) =>
      void call('request.answer', { rid, ...reply }).catch(() => undefined);
    // The app may ask as soon as the frame starts, before the page's script has said what it
    // handles: a request waits for its handler, and is unknown only a moment after the page has
    // loaded without one.
    void handlerFor(name).then(() => {
      const handler = handlers.get(name);
      if (!handler) {
        answer({ error: `No handler for ${name}` });
        return;
      }
      Promise.resolve()
        .then(() => handler(request.data))
        .then(
          (result) => answer({ result: result ?? null }),
          (error: unknown) =>
            answer({ error: error instanceof Error ? error.message : String(error) }),
        );
    });
  });
  const registered = new Map<string, Set<() => void>>();
  const handlerFor = (name: string): Promise<void> => {
    if (handlers.has(name)) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let set = registered.get(name);
      if (!set) registered.set(name, (set = new Set()));
      const done = () => {
        set.delete(done);
        resolve();
      };
      set.add(done);
      void pageLoaded.then(() => setTimeout(done, HANDLER_GRACE_MS));
    });
  };
  const handle = (name: string, handler: (data: unknown) => unknown): (() => void) => {
    handlers.set(name, handler);
    for (const done of [...(registered.get(name) ?? [])]) done();
    return () => {
      if (handlers.get(name) === handler) handlers.delete(name);
    };
  };
  return Object.freeze({
    api: API_VERSION,
    kind: data.kind,
    context: data.context,
    get theme() {
      return theme;
    },
    call,
    on,
    /**
     * The frame's own structured CRDT data (PEN-342 T2): Key-Value entries and field-level
     * Collection records, plus backwards-compatible 0-arg `get()` and 1-arg `set(value)`.
     */
    storage: Object.freeze({
      get: async (key?: string, options?: { shared?: boolean }) => {
        if (key === undefined) return call('storage.get');
        const res = (await call('storage.get', {
          key,
          ...(options?.shared ? { shared: true } : {}),
        })) as { exists: boolean; value: unknown };
        return res.exists ? res.value : null;
      },
      set: (...args: unknown[]) => {
        if (args.length <= 1) {
          return call('storage.set', { value: args[0] });
        }
        const [key, value, options] = args as [string, unknown, { shared?: boolean } | undefined];
        return call('storage.set', {
          key,
          value,
          ...(options?.shared ? { shared: true } : {}),
        });
      },
      delete: (key: string, options?: { shared?: boolean }) =>
        call('storage.delete', { key, ...(options?.shared ? { shared: true } : {}) }),
      list: (prefix?: string, options?: { shared?: boolean }) =>
        call('storage.list', {
          ...(prefix !== undefined ? { prefix } : {}),
          ...(options?.shared ? { shared: true } : {}),
        }),
      clear: () => call('storage.clear'),
      collections: () => call('storage.collections'),
      snapshot: () => call('storage.snapshot'),
      onChange: (
        listener: (event: {
          readonly keys: readonly string[];
          readonly sharedKeys: readonly string[];
          readonly collections: readonly string[];
          readonly local: boolean;
        }) => void,
      ) => on('storage.changed', listener as (data: unknown) => void),
      collection: (name: string) =>
        Object.freeze({
          add: (fields: Record<string, unknown>) =>
            call('storage.collection.add', { collection: name, fields }),
          get: (id: string) => call('storage.collection.get', { collection: name, id }),
          update: (id: string, patch: Record<string, unknown>) =>
            call('storage.collection.update', { collection: name, id, patch }),
          delete: (id: string) => call('storage.collection.delete', { collection: name, id }),
          list: (query?: Record<string, unknown>) =>
            call('storage.collection.list', { collection: name, ...(query ? { query } : {}) }),
          watch: async (
            listener: (rows: unknown[]) => void,
            query?: Record<string, unknown>,
          ): Promise<() => void> => {
            let active = true;
            const load = async () => {
              const rows = (await call('storage.collection.list', {
                collection: name,
                ...(query ? { query } : {}),
              })) as unknown[];
              if (active) listener(rows);
            };
            const off = on('storage.changed', (payload) => {
              const cols = (payload as { collections?: readonly string[] } | null)?.collections;
              if (Array.isArray(cols) && cols.includes(name)) void load().catch(() => undefined);
            });
            await load();
            return () => {
              active = false;
              off();
            };
          },
        }),
    }),
    /** Page Chat bridge (PEN-342 T4): requires `"chat"` in page.json and user approval. */
    chat: Object.freeze({
      status: () => call('chat.status'),
      send: (message: string) => call('chat.send', { message }),
    }),
    /**
     * The notebook's data a page asked for in page.json and was allowed (PEN-297 T7). `watch`
     * calls back with the base's rows now and each time they change; it resolves with a
     * function that stops.
     */
    bases: Object.freeze({
      query: (base: string, view?: string) => call('bases.query', { base, view }),
      watch: async (
        base: string,
        listener: (result: unknown) => void,
        view?: string,
      ): Promise<() => void> => {
        const { watch, result } = (await call('bases.watch', { base, view })) as {
          watch: number;
          result: unknown;
        };
        const off = on('bases.watched', (data) => {
          const event = data as { watch: number; result: unknown };
          if (event.watch === watch) listener(event.result);
        });
        listener(result);
        return () => {
          off();
          void call('bases.unwatch', { watch }).catch(() => undefined);
        };
      },
    }),
    notes: Object.freeze({
      search: (query: string, options?: { limit?: number }) =>
        call('notes.search', { query, limit: options?.limit }),
      read: (id: string) => call('notes.read', { id }),
    }),
    tags: Object.freeze({ list: () => call('tags.list') }),
    /** Answers the app's requests by name (API 2): `suggest:<id>`, `action:<id>`. */
    handle,
    /**
     * A plugin service's editor extension points (API 2): a suggester's options for what was
     * typed after its trigger, and an action's new table, list or selection.
     */
    editor: Object.freeze({
      onSuggest: (id: string, handler: (data: unknown) => unknown) =>
        handle(`suggest:${id}`, handler),
      onAction: (id: string, handler: (data: unknown) => unknown) =>
        handle(`action:${id}`, handler),
    }),
    /** The plugin's settings on this device (API 2), each by id: its value or its default. */
    settings: Object.freeze({ get: () => call('settings.get') }),
  });
}

/** fetch, XMLHttpRequest and Worker reach the frame's files by their relative paths too. */
function patchRuntime(urls: UrlMap, root: URL): void {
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

/** Errors and refused requests go to the host, for the page's strip of problems. */
function reportProblems(port: MessagePort): void {
  window.addEventListener('error', (event) => {
    port.postMessage({
      id: 0,
      method: 'frame.problem',
      params: { kind: 'error', message: String(event.message) },
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    port.postMessage({
      id: 0,
      method: 'frame.problem',
      params: { kind: 'error', message: String(event.reason) },
    });
  });
  document.addEventListener('securitypolicyviolation', (event) => {
    port.postMessage({
      id: 0,
      method: 'frame.problem',
      params: { kind: 'refused', message: event.blockedURI, directive: event.effectiveDirective },
    });
  });
}

function themeCss(theme: FrameTheme): string {
  const vars = Object.entries(theme.vars)
    .filter(([name]) => /^--[a-z0-9-]+$/i.test(name))
    .map(([name, value]) => `${name}: ${value.replace(/[;{}<]/g, '')};`)
    .join(' ');
  return `:root { color-scheme: ${theme.dark ? 'dark' : 'light'}; ${vars} }`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Scrolls to an in-page `#anchor` without letting `<base href>` navigate the runner frame away
 * from its signed URL (PEN-357, PEN-351).
 */
function scrollToFragment(raw: string): void {
  const stripped = raw.startsWith('#') ? raw.slice(1) : raw;
  if (!stripped) {
    window.scrollTo({ top: 0 });
    return;
  }
  let id = stripped;
  try {
    id = decodeURIComponent(stripped);
  } catch {
    // Keep raw fragment if percent-encoding is malformed.
  }
  const byId = document.getElementById(id);
  if (byId) {
    byId.scrollIntoView({ block: 'start' });
    return;
  }
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(id)
      : id.replace(/["\\]/g, '\\$&');
  const byName = document.querySelector(`[name="${escaped}"]`);
  if (byName) byName.scrollIntoView({ block: 'start' });
}

function scrollToFragmentWhenReady(raw: string): void {
  const go = () => scrollToFragment(raw);
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}

/**
 * Claude Artifacts compatible `window.storage` API (PEN-342 T2): backed by the same CRDT KV
 * store as `penmoss.storage`, returning `{ key, value, shared }` / `{ key, deleted, shared }` /
 * `{ keys, prefix?, shared }` shapes so Claude Artifacts run unmodified.
 */
function makeClaudeStorage(call: (method: string, params?: unknown) => Promise<unknown>) {
  return Object.freeze({
    get: async (key: string, shared = false) => {
      const flag = Boolean(shared);
      const res = (await call('storage.get', { key, shared: flag })) as {
        exists: boolean;
        value: unknown;
      };
      if (!res.exists) return null;
      const value = typeof res.value === 'string' ? res.value : JSON.stringify(res.value);
      return { key, value, shared: flag };
    },
    set: async (key: string, value: unknown, shared = false) => {
      const flag = Boolean(shared);
      const str = typeof value === 'string' ? value : JSON.stringify(value ?? null);
      await call('storage.set', { key, value: str, shared: flag });
      return { key, value: str, shared: flag };
    },
    delete: async (key: string, shared = false) => {
      const flag = Boolean(shared);
      const deleted = Boolean(await call('storage.delete', { key, shared: flag }));
      return { key, deleted, shared: flag };
    },
    list: async (prefix?: string, shared = false) => {
      const flag = Boolean(shared);
      const keys = (await call('storage.list', {
        ...(prefix !== undefined ? { prefix } : {}),
        shared: flag,
      })) as string[];
      return {
        keys,
        ...(prefix !== undefined && prefix !== '' ? { prefix } : {}),
        shared: flag,
      };
    },
  });
}
