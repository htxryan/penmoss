/**
 * The whole app in a browser, served by a relay at `/app` (PEN-201, A1711): `window.penmossDesktop`
 * over the relay, so the app runs as it does in the Mac app.
 *
 * - The notebook list, Add Notebook, Remove… and Replace Token… are the relay's own (the bridge of
 *   its Notebooks page, `/notebooks/add/call`, bridge.ts).
 * - Git is one call to `/app/git/<notebook>` per transport call (A1708), and a writer's secret and
 *   record are the relay's (`/app/writer`, A1709). A kept browser names itself by an id kept in
 *   this browser; a shared computer is its session.
 * - What another tab stored reaches this one over a BroadcastChannel, as the Mac's windows hear
 *   each other through main.
 * - A kept browser's usage record is the relay's (`/app/analytics`, A1713): the Mac's own host and
 *   store, in an object of the browser's own, so the consent question and Settings → Privacy work
 *   as on a Mac. A shared computer has none, and records nothing.
 * - Web clips (PEN-213, A1765): the relay fetches the page and its pictures (`/app/clip/…`), and
 *   draws it for Save Screenshot when it has Browser Rendering.
 * - What needs the Mac is left off: Send Feedback, search by meaning, AI Descriptions, agents and
 *   the CLI, updates, the menu bar, the capture window (A1037). `menu` and `capture` answer nothing.
 */
import { fromBase64 } from '@penmoss/core/base64';
import {
  isClipReason,
  type ClipHost,
  type ClipPageAnswer,
  type ClipPictureAnswer,
  type ClipRefusal,
  type ClipRenderAnswer,
} from '@penmoss/core/clip';
import { decodeWire, encodeWire, placeKey, type WriterRecord } from '@penmoss/git-notebook';
import type {
  DesktopAnalytics,
  DesktopAnalyticsStatus,
  DesktopGit,
  GitAnswer,
  GitNotebookInfo,
  PageEvent,
  PenmossDesktop,
} from '@penmoss/host-api';
import { relayCall, relayDesktop, type RelayCall, type RelayNotebook } from './bridge';
import { analyticsOs, browserLabel } from '@penmoss/core/browser-label';
import { keepSaving } from './this-browser';

/** What `/app/session` tells the page. */
export interface AppSession {
  readonly login: string;
  readonly csrf: string;
  /** Is This Your Computer?'s answer (A1712), null until it is asked. */
  readonly mode: 'kept' | 'shared' | null;
  readonly relay: string;
  readonly version: string;
  readonly app: string | null;
  /** Whether the relay can draw a clip's page (Browser Rendering): Save Screenshot (PEN-213). */
  readonly screenshots?: boolean;
}

/** How often a browser pushes after edits settle, and pulls (minutes). */
const CADENCE = { pushDelayS: 5, pullEveryMin: 1 } as const;
/** A shared computer keeps nothing past the tab: it pushes at once (A1712). */
const SHARED_CADENCE = { pushDelayS: 1, pullEveryMin: 1 } as const;

/** The notebook's key on the relay (its `placeKey`): its git's address there. */
export const notebookKey = (each: Pick<RelayNotebook, 'repository' | 'branch' | 'dir'>): string =>
  placeKey({
    repository: each.repository.replace(/^github\.com\//, ''),
    branch: each.branch,
    root: each.dir ? `${each.dir}/` : '',
  });

/** Push After and Pull Every, per notebook, as this browser keeps them (Settings → Sync). */
type Cadence = Partial<Record<'pushDelayS' | 'pullEveryMin', number>>;
const CADENCE_KEY = 'penmoss.relayCadence';

function readCadence(): Record<string, Cadence> {
  try {
    const kept = JSON.parse(window.localStorage.getItem(CADENCE_KEY) ?? '{}') as unknown;
    return kept && typeof kept === 'object' ? (kept as Record<string, Cadence>) : {};
  } catch {
    return {};
  }
}

function keepCadence(localId: string, patch: Cadence): void {
  try {
    const all = readCadence();
    all[localId] = { ...all[localId], ...patch };
    window.localStorage.setItem(CADENCE_KEY, JSON.stringify(all));
  } catch {
    // Private mode: the default stays.
  }
}

/** The relay's notebook as the app's list has one: its local id is its key on the relay. */
function appNotebook(each: RelayNotebook, shared: boolean): GitNotebookInfo {
  const key = notebookKey(each);
  return {
    localId: key,
    notebookId: each.notebookId,
    name: each.name,
    create: false,
    remote: each.remote,
    repository: each.repository,
    host: 'github.com',
    branch: each.branch,
    dir: each.dir,
    ...(shared ? SHARED_CADENCE : { ...CADENCE, ...readCadence()[key] }),
    sign: false,
    author: null,
    hasToken: each.hasToken,
    filterIgnored: false,
  };
}

const refusal = (code: string, message: string) =>
  ({ ok: false, error: { code, message } }) as const;

const OFFLINE = refusal('network', 'The relay can’t be reached. Check your connection.');

interface Options {
  readonly session: AppSession;
  /** This browser's id when it keeps its notebooks (T5); null on a shared computer. */
  readonly browser: string | null;
  readonly fetch?: typeof fetch;
  readonly userAgent?: string;
  readonly touchPoints?: number;
}

/** `window.penmossDesktop` for the app at a relay's `/app`. */
export function appDesktop(options: Options): PenmossDesktop {
  const { session, browser } = options;
  const http = options.fetch ?? ((input, init) => fetch(input, init));
  const call: RelayCall = relayCall(session.csrf, http);
  const relay = relayDesktop(call);
  const label = browser
    ? browserLabel(options.userAgent ?? navigator.userAgent, options.touchPoints ?? 0)
    : 'Shared Computer';
  const own = { 'x-penmoss-csrf': session.csrf };
  const inFlight = new Map<string, Set<AbortController>>();

  const op = async (localId: string, name: string, args: readonly unknown[]) => {
    const controller = new AbortController();
    const running = inFlight.get(localId) ?? new Set();
    inFlight.set(localId, running.add(controller));
    try {
      const response = await http(`/app/git/${encodeURIComponent(localId)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { ...own, 'content-type': 'application/octet-stream' },
        body: encodeWire({ op: name, args }),
        signal: controller.signal,
      });
      return decodeWire(new Uint8Array(await response.arrayBuffer())) as GitAnswer<unknown>;
    } catch {
      return controller.signal.aborted ? refusal('cancelled', 'Stopped.') : OFFLINE;
    } finally {
      running.delete(controller);
    }
  };

  const writer = async <T>(localId: string, request: Record<string, unknown>) => {
    try {
      const response = await http('/app/writer', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { ...own, 'content-type': 'application/json' },
        body: JSON.stringify({ notebook: localId, browser, call: request }),
      });
      return (await response.json()) as GitAnswer<T>;
    } catch {
      return OFFLINE;
    }
  };

  const changed = new Set<() => void>();
  const listChanged = () => {
    for (const listener of [...changed]) listener();
    tabs.postMessage({ kind: 'list' });
  };

  // Another tab stored records, or changed the list.
  const tabs = new BroadcastChannel('penmoss-app');
  const storeListeners = new Set<(ids?: readonly string[]) => void>();
  const analyticsListeners = new Set<(status: DesktopAnalyticsStatus) => void>();
  tabs.onmessage = (
    event: MessageEvent<{ kind: string; ids?: readonly string[] | null; status?: unknown }>,
  ) => {
    if (event.data.kind === 'analytics') {
      for (const listener of [...analyticsListeners]) listener(event.data.status as never);
    } else if (event.data.kind === 'stored') {
      for (const listener of [...storeListeners]) listener(event.data.ids ?? undefined);
    } else if (event.data.kind === 'list') {
      for (const listener of [...changed]) listener();
    }
  };
  // Another browser or the relay's page may have changed the list meanwhile.
  window.addEventListener('focus', () => {
    for (const listener of [...changed]) listener();
  });

  const git: DesktopGit = {
    ...relay.git,
    list: async () => (await relay.notebooks()).map((each) => appNotebook(each, !browser)),
    add: async (input) => {
      const answer = await relay.git.add(input);
      const added = answer?.ok ? answer.value : null;
      if (added?.kind === 'added') {
        listChanged();
        const found = (await relay.notebooks()).find(
          (each) => each.notebookId === added.notebook.notebookId,
        );
        if (found) {
          return { ok: true, value: { ...added, notebook: appNotebook(found, !browser) } };
        }
      }
      return answer;
    },
    onChange: (listener) => {
      changed.add(listener);
      return () => changed.delete(listener);
    },
    remove: async (localId) => {
      const answer = await call<GitAnswer<{ readonly notebookId: string }>>('removeNotebook', [
        localId,
      ]);
      if (answer?.ok) listChanged();
      return answer ?? OFFLINE;
    },
    // This browser keeps Push After and Pull Every; the rest is the relay's.
    update: async (localId, patch) => {
      const cadence: Cadence = {};
      if (typeof patch.pushDelayS === 'number') cadence.pushDelayS = patch.pushDelayS;
      if (typeof patch.pullEveryMin === 'number') cadence.pullEveryMin = patch.pullEveryMin;
      if (Object.keys(cadence).length > 0) {
        keepCadence(localId, cadence);
        listChanged();
      }
      const found = (await git.list()).find((each) => each.localId === localId);
      return found ? { ok: true, value: found } : refusal('not_found', 'Not on this relay.');
    },
    setToken: async (localId, token) => {
      const answer = await call<GitAnswer<null>>('setToken', [localId, token]);
      if (answer?.ok) listChanged();
      return answer ?? OFFLINE;
    },
    // The page is the owner's own, with no Touch ID to ask: Delete for Good asks in the page.
    purgeCheck: () => Promise.resolve({ ok: true, value: null }),
    restoreCheck: () => Promise.resolve({ ok: true, value: null }),
    purgesToConfirm: () => Promise.resolve({ ok: true, value: [] }),
    writerSecret: (localId, value) =>
      value === undefined
        ? writer<string | null>(localId, { action: 'get' })
        : writer<null>(localId, { action: 'set', secret: value }),
    writers: {
      label,
      resume: async (localId) => {
        const answer = await writer<WriterRecord | null>(localId, { action: 'resume' });
        return answer.ok ? answer.value : null;
      },
      keep: async (localId, record) => {
        await writer<null>(localId, { action: 'keep', record });
      },
    },
    op,
    cancel: (localId) => {
      for (const controller of inFlight.get(localId) ?? []) controller.abort();
      return Promise.resolve(null);
    },
    identity: () => Promise.resolve(null),
  };

  const analytics = browser
    ? browserAnalytics({
        call: async <T>(request: Record<string, unknown>, keepalive = false) => {
          const response = await http('/app/analytics', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { ...own, 'content-type': 'application/json' },
            body: JSON.stringify({
              browser,
              os: analyticsOs(
                options.userAgent ?? navigator.userAgent,
                options.touchPoints ?? navigator.maxTouchPoints,
              ),
              call: request,
            }),
            keepalive,
          });
          const answer = (await response.json()) as { ok: boolean; value?: T };
          if (!answer.ok) throw new Error('The relay keeps no record for this browser.');
          return answer.value as T;
        },
        tabs,
        listeners: analyticsListeners,
      })
    : null;

  const clip = clipHost(http, own, session.screenshots === true);

  return {
    platform: 'relay',
    version: session.version,
    window: 'main',
    menu: {
      set: () => undefined,
      onCommand: () => () => undefined,
      takePending: () => Promise.resolve(null),
    },
    theme: { set: () => undefined },
    git,
    ...(analytics ? { analytics } : {}),
    clip,
    // Plugin frames (PEN-296 T3): the relay signs each frame's grant and serves its runner.
    frames: {
      sign: async (request) => {
        try {
          const response = await http('/app/frame-grant', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { ...own, 'content-type': 'application/json' },
            body: JSON.stringify(request),
          });
          return response.ok
            ? ((await response.json()) as { readonly url: string; readonly token: string })
            : null;
        } catch {
          return null;
        }
      },
    },
    ...(relay.desktop.githubToken ? { githubToken: relay.desktop.githubToken } : {}),
    clipboard: {
      write: async (data) => {
        try {
          if (data.html && typeof ClipboardItem !== 'undefined') {
            await navigator.clipboard.write([
              new ClipboardItem({
                'text/plain': new Blob([data.text], { type: 'text/plain' }),
                'text/html': new Blob([data.html], { type: 'text/html' }),
              }),
            ]);
          } else {
            await navigator.clipboard.writeText(data.text);
          }
          return true;
        } catch {
          return false;
        }
      },
    },
    onBeforeClose: (save) => {
      // Sign Out… and Keep Notebooks Here save the same way first (this-browser.ts).
      const offSave = keepSaving(save);
      // A tab going away: what is typed is stored, and pushed if the browser lets it finish.
      const flush = () => {
        if (document.visibilityState === 'hidden') void save('flush');
      };
      const close = () => void save('close');
      document.addEventListener('visibilitychange', flush);
      window.addEventListener('pagehide', close);
      return () => {
        offSave();
        document.removeEventListener('visibilitychange', flush);
        window.removeEventListener('pagehide', close);
      };
    },
    onStoreChanged: (listener) => {
      storeListeners.add(listener);
      return () => storeListeners.delete(listener);
    },
    stored: (ids) => tabs.postMessage({ kind: 'stored', ids }),
    onOpenPath: () => () => undefined,
    capture: {
      done: () => undefined,
      onShow: () => () => undefined,
      hotkey: () => Promise.resolve(null),
      setHotkey: () => Promise.resolve(null),
    },
  };
}

/** How long the page's events wait to go to the relay together, and how many go at once. */
const RECORD_EVERY_MS = 2000;
const RECORD_AT = 50;

interface AnalyticsPort {
  call<T>(request: Record<string, unknown>, keepalive?: boolean): Promise<T>;
  readonly tabs: BroadcastChannel;
  readonly listeners: Set<(status: DesktopAnalyticsStatus) => void>;
}

/**
 * Usage analytics for a kept browser: the bridge Settings → Privacy and the consent question use
 * on a Mac, over its record on the relay. Events go in small batches, and at once (asking the
 * relay to send what waits) when the tab is hidden, as a Mac sends when the app goes to the
 * background. There is no log file to show or attach.
 */
export function browserAnalytics(port: AnalyticsPort): DesktopAnalytics {
  let queue: PageEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = (background = false) => {
    if (timer) clearTimeout(timer);
    timer = null;
    const events = queue;
    queue = [];
    if (events.length === 0 && !background) return;
    void port.call({ op: 'record', events, background }, background).catch(() => undefined);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(true);
  });
  const changed = (status: DesktopAnalyticsStatus) => {
    for (const listener of [...port.listeners]) listener(status);
    port.tabs.postMessage({ kind: 'analytics', status });
    return status;
  };
  const status = (request: Record<string, unknown>) =>
    port.call<DesktopAnalyticsStatus>(request).then(changed);
  return {
    record: (events) => {
      queue.push(...events);
      if (queue.length >= RECORD_AT) flush();
      else timer ??= setTimeout(() => flush(), RECORD_EVERY_MS);
    },
    log: () => undefined,
    status: () => port.call({ op: 'status' }),
    onChange: (listener) => {
      port.listeners.add(listener);
      return () => port.listeners.delete(listener);
    },
    answer: (consent) => status({ op: 'answer', consent }),
    setSharing: (on) => status({ op: 'setSharing', on }),
    resetId: () => status({ op: 'resetId' }),
    forget: async () => {
      const result = await port.call<Awaited<ReturnType<DesktopAnalytics['forget']>>>({
        op: 'forget',
      });
      void port.call<DesktopAnalyticsStatus>({ op: 'status' }).then(changed, () => undefined);
      return result;
    },
    page: (query) => port.call({ op: 'page', query }),
    preview: (changes) => port.call({ op: 'preview', changes }),
    setLimits: (changes) => status({ op: 'setLimits', changes }),
    showLogFile: () => Promise.resolve(false),
    reportLogs: () => Promise.resolve({ lines: [], bytes: 0 }),
  };
}

/**
 * Web clips through the relay (PEN-213, A1765): `/app/clip/page` and `/app/clip/picture` answer
 * bytes, a refusal JSON; `render` is there only when the relay can draw a page.
 */
export function clipHost(
  http: typeof fetch,
  own: Record<string, string>,
  screenshots: boolean,
): ClipHost {
  const ask = async (path: string, body: Record<string, unknown>) => {
    try {
      return await http(`/app/clip/${path}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { ...own, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      return null;
    }
  };
  const refusalIn = async (response: Response | null): Promise<ClipRefusal> => {
    const answer = (await response?.json().catch(() => null)) as {
      reason?: unknown;
      status?: unknown;
    } | null;
    if (!isClipReason(answer?.reason)) return { ok: false, reason: 'network' };
    return typeof answer.status === 'number'
      ? { ok: false, reason: answer.reason, status: answer.status }
      : { ok: false, reason: answer.reason };
  };
  const isBytes = (response: Response | null): response is Response =>
    response !== null &&
    response.ok &&
    response.headers.get('content-type') === 'application/octet-stream';
  const host: ClipHost = {
    page: async (url): Promise<ClipPageAnswer> => {
      const response = await ask('page', { url });
      if (!isBytes(response)) return refusalIn(response);
      const header = (name: string) => decodeURIComponent(response.headers.get(name) ?? '');
      return {
        ok: true,
        url: header('x-penmoss-clip-url') || url,
        contentType: header('x-penmoss-clip-type') || null,
        bytes: new Uint8Array(await response.arrayBuffer()),
      };
    },
    picture: async (url): Promise<ClipPictureAnswer> => {
      const response = await ask('picture', { url });
      if (!isBytes(response)) return refusalIn(response);
      return { ok: true, bytes: new Uint8Array(await response.arrayBuffer()) };
    },
  };
  if (!screenshots) return host;
  return {
    ...host,
    render: async (url, want): Promise<ClipRenderAnswer> => {
      const response = await ask('render', { url, html: want.html, screenshot: want.screenshot });
      const answer = (await response?.json().catch(() => null)) as {
        ok?: unknown;
        url?: unknown;
        html?: unknown;
        shot?: { jpeg?: unknown; cut?: unknown } | null;
      } | null;
      if (answer?.ok !== true || typeof answer.url !== 'string') {
        return refusalIn(new Response(JSON.stringify(answer)));
      }
      const jpeg = typeof answer.shot?.jpeg === 'string' ? answer.shot.jpeg : null;
      return {
        ok: true,
        url: answer.url,
        html: typeof answer.html === 'string' ? answer.html : null,
        shot: jpeg
          ? {
              bytes: fromBase64(jpeg),
              cut: answer.shot?.cut === true,
            }
          : null,
      };
    },
  };
}
