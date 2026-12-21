/**
 * The runner (PEN-296 T3, P3): the one document every plugin UI and every page runs in, on
 * every platform. It is served under its frame's CSP, in an iframe sandboxed to scripts only
 * (an opaque origin: no cookies, storage or DOM of the app's). It says hello to the app's
 * window with its token, takes the port and files the host answers with, turns the files into
 * blob: URLs, writes the entry page into its own document, and gives the page `window.penmoss`.
 */
import { installPicker } from './picker';
import { dirOf, resolveRef, typeOf } from './paths';
import { API_VERSION, isStart, type FrameTheme, type Hello, type Start } from './protocol';
import { ready, rewriteDocument } from './rewrite';
import { makeBridge, makeClaudeStorage } from './runner-api';
import {
  buildJsxEntryHtml,
  JSX_ENTRY,
  loadJsxRuntime,
  patchRuntime,
  transpileBabelScripts,
} from './runner-runtime';
import { seal } from './seal';
import { UrlMap } from './url-map';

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

const bridgeHooks = { themeCss, scrollToFragment };

async function start(data: Start, port: MessagePort): Promise<void> {
  if (data.assets) return startFromAssets(data, data.assets, port);
  await ready;
  const files = new Map(data.files.map(([path, bytes]) => [path, bytes] as const));
  const runtime = data.runtime;
  const { bareImports, sucraseTransform, transformModule } = await loadJsxRuntime(
    runtime,
    data.entry,
    files,
    port,
  );

  const urls = new UrlMap(files, {
    ...(transformModule ? { transformModule } : {}),
    ...(bareImports ? { bareImports } : {}),
  });
  const root = new URL('./', location.href);
  const { bridge, markPageWritten } = makeBridge(port, data, bridgeHooks);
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
      html = buildJsxEntryHtml({
        entry,
        entryUrl: urls.url(entry, 'module'),
        runtime: runtime!,
        bareImports,
        tailwind: data.tailwind,
      });
    } else {
      const bytes = files.get(entry);
      html = bytes
        ? new TextDecoder().decode(bytes)
        : `<!doctype html><p>${escapeHtml(entry)} isn’t one of this frame’s files.</p>`;
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (!isJsxEntry) {
      transpileBabelScripts(doc, { entry, files, urls, sucraseTransform, port });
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
    markPageWritten();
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
  const { bridge, markPageWritten } = makeBridge(port, data, bridgeHooks);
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
    markPageWritten();
    const targetHash = hash ?? (entry === data.entry ? data.fragment : undefined);
    if (targetHash) scrollToFragmentWhenReady(targetHash);
  }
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
