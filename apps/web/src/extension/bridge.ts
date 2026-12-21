/**
 * `window.penmossDesktop` for the browser extension host (PEN-254, A1899).
 *
 * Modelled on `appDesktop()` (`apps/web/src/relay/app-bridge.ts`): installs `host: EXTENSION_HOST`
 * with a pluggable `ExtensionBackend` (git ops, writers, clip, analytics) and coordinates changes
 * across extension pages (panel, popup, new tab, options, note) via a `BroadcastChannel`.
 */
import {
  EXTENSION_HOST,
  type DesktopAnalyticsStatus,
  type HostGit,
  type PenmossDesktop,
} from '@penmoss/host-api';
import type { ExtensionBackend } from './backend';

const CHANNEL_NAME = 'penmoss-extension';

interface ExtensionDesktopOptions {
  readonly backend: ExtensionBackend;
  readonly channel?: BroadcastChannel | null;
}

/** Builds `window.penmossDesktop` (`host: EXTENSION_HOST`) over a pluggable backend. */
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

  const git: HostGit = {
    list: async () => [...(await backend.listNotebooks())],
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
    onChange: (listener) => {
      changed.add(listener);
      return () => {
        changed.delete(listener);
      };
    },
  };

  return {
    host: EXTENSION_HOST,
    version: backend.version,
    window: 'main',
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
  };
}
