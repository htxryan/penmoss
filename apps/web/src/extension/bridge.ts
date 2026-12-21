/**
 * `window.penmossDesktop` for the browser extension host (PEN-254, A1899).
 *
 * Modelled on `appDesktop()` (`apps/web/src/relay/app-bridge.ts`): installs `host: EXTENSION_HOST`
 * with a pluggable `ExtensionBackend` (git ops, writers, clip, analytics) and coordinates changes
 * across extension pages (panel, popup, new tab, options, note) via a `BroadcastChannel`.
 */
import { EXTENSION_HOST, type HostGit, type PenmossDesktop } from '@penmoss/host-api';
import {
  createTabBroadcastHub,
  EXTENSION_BROADCAST_CHANNEL,
  type BroadcastChannelLike,
} from '@penmoss/host-api/broadcast';
import type { ExtensionBackend } from './backend';
import { extensionBroadcastHub } from './hub';

interface ExtensionDesktopOptions {
  readonly backend: ExtensionBackend;
  readonly channel?: BroadcastChannelLike | null;
}

/** Builds `window.penmossDesktop` (`host: EXTENSION_HOST`) over a pluggable backend. */
export function extensionDesktop(options: ExtensionDesktopOptions): PenmossDesktop {
  const { backend } = options;
  const hub =
    options.channel !== undefined
      ? createTabBroadcastHub(EXTENSION_BROADCAST_CHANNEL, options.channel)
      : extensionBroadcastHub();

  const changed = new Set<() => void>();
  const storeListeners = new Set<(ids?: readonly string[]) => void>();

  const notifyListChanged = () => {
    for (const listener of [...changed]) listener();
  };

  hub.subscribe('stored', (msg) => {
    for (const listener of [...storeListeners]) listener(msg.ids ?? undefined);
  });
  hub.subscribe('list', () => {
    notifyListChanged();
  });

  const offBackend = backend.onChange?.(() => {
    notifyListChanged();
    hub.post({ kind: 'list' });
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
      hub.post({ kind: 'stored', ids });
    },
  };
}
