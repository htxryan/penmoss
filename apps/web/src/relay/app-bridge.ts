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
import type { ClipHost } from '@penmoss/core/clip';
import type { WriterRecord } from '@penmoss/git-notebook';
import {
  RELAY_HOST,
  type AppSession,
  type DesktopAnalytics,
  type DesktopAnalyticsStatus,
  type GitAnswer,
  type GitNotebookInfo,
  type HostGit,
  type HostGitManage,
  type PageEvent,
  type PenmossDesktop,
} from '@penmoss/host-api';
import {
  createTabBroadcastHub,
  RELAY_APP_BROADCAST_CHANNEL,
  type TabBroadcastHub,
} from '@penmoss/host-api/broadcast';
import {
  createRelayAppClient,
  RELAY_BROWSER_CADENCE,
  RELAY_SHARED_CADENCE,
  relayNotebookKey,
  relayNotebookToGitInfo,
} from '@penmoss/host-api/relay-client';
import { relayCall, relayDesktop, type RelayCall, type RelayNotebook } from './bridge';
import { analyticsOs, browserLabel } from '@penmoss/core/browser-label';
import { keepSaving } from './this-browser';
import { bestEffort } from '@penmoss/core/best-effort';
import { createEmitter, type Emitter } from '../store';

export type { AppSession };

/** The notebook's key on the relay (its `placeKey`): its git's address there. */
export const notebookKey = relayNotebookKey;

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
  bestEffort(() => {
    const all = readCadence();
    all[localId] = { ...all[localId], ...patch };
    window.localStorage.setItem(CADENCE_KEY, JSON.stringify(all));
  });
}

/** The relay's notebook as the app's list has one: its local id is its key on the relay. */
function appNotebook(each: RelayNotebook, shared: boolean): GitNotebookInfo {
  const key = notebookKey(each);
  const cadence = shared
    ? RELAY_SHARED_CADENCE
    : { ...RELAY_BROWSER_CADENCE, ...readCadence()[key] };
  return relayNotebookToGitInfo(each, cadence);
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
  const client = createRelayAppClient({
    auth: { kind: 'cookie', csrf: session.csrf },
    fetch: http,
  });
  const call: RelayCall = relayCall(session.csrf, http);
  const relay = relayDesktop(call);
  const label = browser
    ? browserLabel(options.userAgent ?? navigator.userAgent, options.touchPoints ?? 0)
    : 'Shared Computer';
  const inFlight = new Map<string, Set<AbortController>>();

  const started = (localId: string) => {
    const controller = new AbortController();
    const running = inFlight.get(localId) ?? new Set();
    inFlight.set(localId, running.add(controller));
    return { signal: controller.signal, done: () => running.delete(controller) };
  };

  const op = async (localId: string, name: string, args: readonly unknown[]) => {
    const { signal, done } = started(localId);
    try {
      return await client.gitOp(localId, name, args, signal);
    } finally {
      done();
    }
  };

  /** Being read until its stream ends, so a cancel stops the download too. */
  const archive: NonNullable<HostGit['archive']> = async (localId, commit) => {
    const { signal, done } = started(localId);
    const answer = await client.gitArchive(localId, commit, signal);
    if (!answer.ok) {
      done();
      return answer;
    }
    const passed = new TransformStream<Uint8Array, Uint8Array>();
    void bestEffort(answer.value.pipeTo(passed.writable)).finally(done);
    return { ok: true, value: passed.readable };
  };

  const writer = <T>(localId: string, request: Record<string, unknown>) =>
    client.writerCall<T>(localId, browser, request);

  const changed = createEmitter();
  const tabs = createTabBroadcastHub(RELAY_APP_BROADCAST_CHANNEL);
  const listChanged = () => {
    changed.emit();
    tabs.post({ kind: 'list' });
  };

  // Another tab stored records, or changed the list.
  const storeListeners = createEmitter<readonly string[] | undefined>();
  const analyticsListeners = createEmitter<DesktopAnalyticsStatus>();
  tabs.subscribe('analytics', (msg) => {
    analyticsListeners.emit(msg.status);
  });
  tabs.subscribe('stored', (msg) => {
    storeListeners.emit(msg.ids ?? undefined);
  });
  tabs.subscribe('list', () => {
    changed.emit();
  });
  // Another browser or the relay's page may have changed the list meanwhile.
  window.addEventListener('focus', () => {
    changed.emit();
  });

  const git: HostGit = {
    list: async () => (await relay.notebooks()).map((each) => appNotebook(each, !browser)),
    onChange: (listener) => {
      return changed.subscribe(listener);
    },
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
    archive,
    cancel: (localId) => {
      for (const controller of inFlight.get(localId) ?? []) controller.abort();
      return Promise.resolve(null);
    },
  };

  const gitManage: HostGitManage = {
    add: async (input) => {
      const answer = await relay.gitManage.add(input);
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
  };

  const analytics = browser
    ? browserAnalytics({
        call: async <T>(request: Record<string, unknown>, keepalive = false) => {
          const answer = await client.analyticsCall<T>(
            browser,
            analyticsOs(
              options.userAgent ?? navigator.userAgent,
              options.touchPoints ?? navigator.maxTouchPoints,
            ),
            request,
            keepalive,
          );
          if (!answer.ok) throw new Error('The relay keeps no record for this browser.');
          return answer.value;
        },
        tabs,
        listeners: analyticsListeners,
      })
    : null;

  const clip = client.clipHost(session.screenshots === true);

  return {
    host: RELAY_HOST,
    version: session.version,
    window: 'main',
    git,
    gitManage,
    github: relay.github,
    ...(analytics ? { analytics } : {}),
    clip,
    // Plugin frames (PEN-296 T3): the relay signs each frame's grant and serves its runner.
    frames: {
      sign: (request) => client.signFrameGrant(request),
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
      return storeListeners.subscribe(listener);
    },
    stored: (ids) => tabs.post({ kind: 'stored', ids }),
  };
}

/** How long the page's events wait to go to the relay together, and how many go at once. */
const RECORD_EVERY_MS = 2000;
const RECORD_AT = 50;

interface AnalyticsPort {
  call<T>(request: Record<string, unknown>, keepalive?: boolean): Promise<T>;
  readonly tabs: TabBroadcastHub;
  readonly listeners: Emitter<DesktopAnalyticsStatus>;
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
    void bestEffort(port.call({ op: 'record', events, background }, background));
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(true);
  });
  const changed = (status: DesktopAnalyticsStatus) => {
    port.listeners.emit(status);
    port.tabs.post({ kind: 'analytics', status });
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
      return port.listeners.subscribe(listener);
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
  return createRelayAppClient({
    auth: { kind: 'cookie', csrf: own['x-penmoss-csrf'] ?? '' },
    fetch: http,
  }).clipHost(screenshots);
}
