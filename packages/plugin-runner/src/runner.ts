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
import { ready, rewriteDocument } from './rewrite';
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

async function start(data: Start, port: MessagePort): Promise<void> {
  if (data.assets) return startFromAssets(data, data.assets, port);
  await ready;
  const files = new Map(data.files.map(([path, bytes]) => [path, bytes] as const));
  const urls = new UrlMap(files);
  const root = new URL('./', location.href);
  const bridge = makeBridge(port, data);
  // A page's Comment on an Element (PEN-297 T8): the runner picks, never the page's own code.
  if (data.kind === 'page') installPicker(bridge);
  patchRuntime(urls, root);
  Object.defineProperty(window, 'penmoss', { value: bridge, configurable: false, writable: false });
  open(data.entry);

  /** Writes `entry` into this document, its references mapped, with the bridge in place. */
  function open(entry: string, hash?: string): void {
    const bytes = files.get(entry);
    const html = bytes
      ? new TextDecoder().decode(bytes)
      : `<!doctype html><p>${escapeHtml(entry)} isn’t one of this frame’s files.</p>`;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    rewriteDocument(doc, (ref, use) => urls.resolve(entry, ref, use));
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
  return Object.freeze({
    api: API_VERSION,
    kind: data.kind,
    context: data.context,
    get theme() {
      return theme;
    },
    call,
    on,
    /** The frame's own data, kept with its item (`penmoss-data.json`). */
    storage: Object.freeze({
      get: () => call('storage.get'),
      set: (value: unknown) => call('storage.set', { value }),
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
    byId.scrollIntoView();
    return;
  }
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(id)
      : id.replace(/["\\]/g, '\\$&');
  const byName = document.querySelector(`[name="${escaped}"]`);
  if (byName) byName.scrollIntoView();
}

function scrollToFragmentWhenReady(raw: string): void {
  const go = () => scrollToFragment(raw);
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}
