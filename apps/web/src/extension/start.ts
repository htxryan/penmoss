/**
 * Extension host bootstrap (PEN-254, A1899; PEN-255, A1901): runs before React mounts when
 * `VITE_PENMOSS_HOST=extension`. Resolves the active backend (test/fake backend or relay over
 * `chrome.runtime.sendMessage`, with Mac native messaging added in T3) and installs
 * `window.penmossDesktop`.
 */
import { fromBase64 as base64ToBytes, toBase64 as bytesToBase64 } from '@penmoss/core/base64';
import { isClipReason, type ClipHost, type ClipPictureAnswer } from '@penmoss/core/clip';
import { decodeWire, encodeWire } from '@penmoss/git-notebook';
import type { DesktopAnalyticsStatus, GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import {
  sendExtensionMessage,
  type ExtensionRuntimeLike,
} from '@penmoss/host-api/extension-messages';
import { browserAnalytics } from '../relay';
import {
  emptyExtensionBackend,
  type ExtensionBackend,
  type ExtensionBackendKind,
  type ExtensionStatusSnapshot,
} from './backend';
import { extensionDesktop } from './bridge';
import { extensionBroadcastHub } from './hub';

export type ExtensionPageKind = 'panel' | 'popup' | 'options' | 'newtab' | 'note';

const PAGE_KINDS = new Set<ExtensionPageKind>(['panel', 'popup', 'options', 'newtab', 'note']);

/** Which extension surface this HTML page represents (`<html data-penmoss-page="…">`). */
export function extensionPageKind(): ExtensionPageKind | null {
  if (typeof document === 'undefined') return null;
  const raw = document.documentElement.dataset['penmossPage'];
  return raw && PAGE_KINDS.has(raw as ExtensionPageKind) ? (raw as ExtensionPageKind) : null;
}

interface ExtensionRuntime extends ExtensionRuntimeLike {
  getManifest?(): { readonly version?: string };
}

function browserRuntime(): ExtensionRuntime | null {
  const g = globalThis as {
    chrome?: { runtime?: ExtensionRuntime };
    browser?: { runtime?: ExtensionRuntime };
  };
  return g.browser?.runtime ?? g.chrome?.runtime ?? null;
}

interface RuntimeStatus {
  readonly kind?: ExtensionBackendKind;
  readonly label?: string;
  readonly writerLabel?: string;
  readonly relayUrl?: string | null;
  readonly login?: string | null;
  readonly macVersion?: string | null;
  readonly macAppRunning?: boolean;
  readonly version?: string;
}

function normalizeStatus(
  raw: RuntimeStatus | null,
  fallbackVersion: string,
): ExtensionStatusSnapshot {
  return {
    kind: raw?.kind ?? 'none',
    label: raw?.label ?? 'Not Connected',
    writerLabel: raw?.writerLabel ?? 'Browser Extension',
    relayUrl: typeof raw?.relayUrl === 'string' ? raw.relayUrl : null,
    login: typeof raw?.login === 'string' ? raw.login : null,
    macVersion: typeof raw?.macVersion === 'string' ? raw.macVersion : null,
    macAppRunning: raw?.macAppRunning === true,
    version: raw?.version ?? fallbackVersion,
  };
}

/** Backend talking to the extension's background worker over `runtime.sendMessage`. */
async function runtimeBackend(runtime: ExtensionRuntime): Promise<ExtensionBackend> {
  const fallbackVersion = runtime.getManifest?.().version ?? '0.0.0';
  const fetchStatus = async (): Promise<ExtensionStatusSnapshot> => {
    const raw = await sendExtensionMessage(runtime, 'penmoss:status').catch(() => null);
    return normalizeStatus(raw, fallbackVersion);
  };

  let snapshot = await fetchStatus();
  const listeners = new Set<() => void>();
  const analyticsListeners = new Set<(status: DesktopAnalyticsStatus) => void>();
  const tabs = extensionBroadcastHub();

  const notifyChanged = () => {
    for (const listener of [...listeners]) listener();
  };

  tabs.subscribe('analytics', (msg) => {
    for (const listener of [...analyticsListeners]) listener(msg.status);
  });
  tabs.subscribe('backend', () => {
    void fetchStatus().then((next) => {
      snapshot = next;
      notifyChanged();
    });
  });

  const clip: ClipHost = {
    page: () => Promise.resolve({ ok: false, reason: 'network' }),
    picture: async (url): Promise<ClipPictureAnswer> => {
      const answer = await sendExtensionMessage(runtime, 'penmoss:clipPicture', { url }).catch(
        () => null,
      );
      if (answer?.ok === true) {
        return { ok: true, bytes: base64ToBytes(answer.base64) };
      }
      const rawReason = answer ? answer.reason : undefined;
      const rawStatus = answer ? answer.status : undefined;
      const reason = isClipReason(rawReason) ? rawReason : 'network';
      return typeof rawStatus === 'number'
        ? { ok: false, reason, status: rawStatus }
        : { ok: false, reason };
    },
  };

  const analytics = browserAnalytics({
    call: async <T>(request: Record<string, unknown>) => {
      const value = await sendExtensionMessage(runtime, 'penmoss:analytics', { call: request });
      if (value === null || value === undefined) {
        throw new Error('Analytics unavailable.');
      }
      return value as T;
    },
    tabs,
    listeners: analyticsListeners,
  });

  return {
    get kind() {
      return snapshot.kind;
    },
    get label() {
      return snapshot.label;
    },
    get writerLabel() {
      return snapshot.writerLabel;
    },
    get relayUrl() {
      return snapshot.relayUrl;
    },
    get login() {
      return snapshot.login;
    },
    get macVersion() {
      return snapshot.macVersion;
    },
    get macAppRunning() {
      return snapshot.macAppRunning;
    },
    get version() {
      return snapshot.version;
    },
    clip,
    analytics,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refreshStatus: async () => {
      snapshot = await fetchStatus();
      notifyChanged();
      return snapshot;
    },
    signInRelay: async (relayUrl) => {
      const answer = await sendExtensionMessage(runtime, 'penmoss:relay:signIn', {
        relayUrl,
      }).catch(() => null);
      if (answer?.ok === true) {
        snapshot = normalizeStatus(answer.status, fallbackVersion);
        tabs.post({ kind: 'backend' });
        tabs.post({ kind: 'list' });
        notifyChanged();
        return { ok: true, status: snapshot };
      }
      return { ok: false, error: answer?.error ?? 'Could not sign in to your relay.' };
    },
    signOutRelay: async () => {
      await sendExtensionMessage(runtime, 'penmoss:relay:signOut').catch(() => null);
      snapshot = await fetchStatus();
      tabs.post({ kind: 'backend' });
      tabs.post({ kind: 'list' });
      notifyChanged();
    },
    openInMac: async (target) => {
      const answer = await sendExtensionMessage(runtime, 'penmoss:open', { target }).catch(
        () => null,
      );
      return answer?.opened === true;
    },
    listNotebooks: async () => {
      const answer: unknown = await sendExtensionMessage(runtime, 'penmoss:list').catch(() => null);
      return Array.isArray(answer) ? (answer as readonly GitNotebookInfo[]) : [];
    },
    gitOp: async (localId, name, args) => {
      const wire = bytesToBase64(encodeWire({ op: name, args }));
      const answer = await sendExtensionMessage(runtime, 'penmoss:gitOp', {
        localId,
        wire,
      }).catch(() => null);
      if (!answer?.wire) {
        return { ok: false, error: { code: 'offline', message: 'Extension backend unavailable.' } };
      }
      return decodeWire(base64ToBytes(answer.wire)) as GitAnswer<unknown>;
    },
    writerSecret: async (localId, value) => {
      const answer = await sendExtensionMessage(runtime, 'penmoss:writerSecret', {
        localId,
        value,
      }).catch(() => null);
      return (
        answer ?? {
          ok: false,
          error: { code: 'offline', message: 'Extension backend unavailable.' },
        }
      );
    },
    resumeWriter: async (localId) => {
      const answer = await sendExtensionMessage(runtime, 'penmoss:resumeWriter', {
        localId,
      }).catch(() => null);
      return answer ?? null;
    },
    keepWriter: async (localId, record) => {
      await sendExtensionMessage(runtime, 'penmoss:keepWriter', { localId, record }).catch(
        () => null,
      );
    },
  };
}

let activeBackend: ExtensionBackend = emptyExtensionBackend();

/** The active extension backend, for extension UI surfaces such as Options and the status bar. */
export function currentExtensionBackend(): ExtensionBackend {
  return activeBackend;
}

/** Installs `window.penmossDesktop` for `VITE_PENMOSS_HOST=extension`. */
export async function startInExtension(): Promise<void> {
  const runtime = browserRuntime();
  activeBackend = runtime ? await runtimeBackend(runtime) : emptyExtensionBackend();
  window.penmossDesktop = extensionDesktop({ backend: activeBackend });
}
