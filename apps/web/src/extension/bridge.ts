/**
 * `window.penmossDesktop` for the browser extension host (PEN-254, A1899).
 *
 * Modelled on `appDesktop()` (`apps/web/src/relay/app-bridge.ts`): installs `platform: 'extension'`
 * with a pluggable `ExtensionBackend` (git ops, writers, clip, analytics) and coordinates changes
 * across extension pages (panel, popup, new tab, options, note) via a `BroadcastChannel`.
 */
import type {
  DesktopAnalyticsStatus,
  DesktopGit,
  GitAnswer,
  PenmossDesktop,
} from '../desktop/bridge';
import type { ExtensionBackend } from './backend';

const CHANNEL_NAME = 'penmoss-extension';

const UNSUPPORTED_IN_EXTENSION: GitAnswer<never> = {
  ok: false,
  error: {
    code: 'unsupported',
    message: 'Manage notebooks in the Penmoss Mac app or on your relay.',
  },
};

interface ExtensionDesktopOptions {
  readonly backend: ExtensionBackend;
  readonly channel?: BroadcastChannel | null;
}

/** Builds `window.penmossDesktop` (`platform: 'extension'`) over a pluggable backend. */
export function extensionDesktop(options: ExtensionDesktopOptions): PenmossDesktop {
  const { backend } = options;
  const tabs =
    options.channel !== undefined
      ? options.channel
      : typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel(CHANNEL_NAME);

  const changed = new Set<() => void>();
  const storeListeners = new Set<(ids?: readonly string[]) => void>();
  const analyticsListeners = new Set<(status: DesktopAnalyticsStatus) => void>();

  const notifyListChanged = () => {
    for (const listener of [...changed]) listener();
  };

  if (tabs) {
    tabs.onmessage = (
      event: MessageEvent<{ kind?: string; ids?: readonly string[] | null; status?: unknown }>,
    ) => {
      if (event.data?.kind === 'stored') {
        for (const listener of [...storeListeners]) listener(event.data.ids ?? undefined);
      } else if (event.data?.kind === 'list') {
        notifyListChanged();
      } else if (event.data?.kind === 'analytics' && event.data.status) {
        for (const listener of [...analyticsListeners]) {
          listener(event.data.status as DesktopAnalyticsStatus);
        }
      }
    };
  }

  const offBackend = backend.onChange?.(() => {
    notifyListChanged();
    tabs?.postMessage({ kind: 'list' });
  });

  const git: DesktopGit = {
    list: async () => [...(await backend.listNotebooks())],
    add: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    remove: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    update: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    setToken: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    purgeCheck: () => Promise.resolve({ ok: true, value: null }),
    restoreCheck: () => Promise.resolve({ ok: true, value: null }),
    purgesToConfirm: () => Promise.resolve({ ok: true, value: [] }),
    writerSecret: (localId, value) => backend.writerSecret(localId, value),
    writers: {
      label: backend.writerLabel,
      resume: (localId) => backend.resumeWriter(localId),
      keep: (localId, record) => backend.keepWriter(localId, record),
    },
    op: (localId, name, args) => backend.gitOp(localId, name, args),
    cancel: async (localId) => {
      await backend.cancel?.(localId);
      return null;
    },
    identity: () => Promise.resolve(null),
    onChange: (listener) => {
      changed.add(listener);
      return () => {
        changed.delete(listener);
      };
    },
    agents: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    disconnectAgent: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    cli: () => Promise.resolve(null),
    installCli: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    removeCli: () => Promise.resolve(UNSUPPORTED_IN_EXTENSION),
    github: {
      repos: () => Promise.resolve(null),
      folders: () => Promise.resolve(null),
      branches: () => Promise.resolve(null),
      owners: () => Promise.resolve(null),
      create: () => Promise.resolve(null),
      gitLogin: () => Promise.resolve(null),
      pluginLatest: () => Promise.resolve(null),
      plugin: () => Promise.resolve(null),
      signIn: {
        status: () => Promise.resolve({ available: false, state: { state: 'idle' }, login: null }),
        start: () => Promise.resolve(null),
        cancel: () => Promise.resolve(null),
        onChange: () => () => undefined,
      },
    },
  };

  return {
    platform: 'extension',
    version: backend.version,
    window: 'main',
    menu: {
      set: () => undefined,
      onCommand: () => () => undefined,
      takePending: () => Promise.resolve(null),
    },
    theme: { set: () => undefined },
    git,
    ...(backend.analytics ? { analytics: backend.analytics } : {}),
    ...(backend.clip ? { clip: backend.clip } : {}),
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
      const flush = () => {
        if (document.visibilityState === 'hidden') void save('flush');
      };
      const close = () => {
        offBackend?.();
        void save('close');
      };
      document.addEventListener('visibilitychange', flush);
      window.addEventListener('pagehide', close);
      return () => {
        document.removeEventListener('visibilitychange', flush);
        window.removeEventListener('pagehide', close);
      };
    },
    onStoreChanged: (listener) => {
      storeListeners.add(listener);
      return () => {
        storeListeners.delete(listener);
      };
    },
    stored: (ids) => {
      tabs?.postMessage({ kind: 'stored', ids });
    },
    onOpenPath: () => () => undefined,
    capture: {
      done: () => undefined,
      onShow: () => () => undefined,
      hotkey: () => Promise.resolve(null),
      setHotkey: () => Promise.resolve(null),
    },
  };
}
