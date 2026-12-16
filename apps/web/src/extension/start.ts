/**
 * Extension host bootstrap (PEN-254, A1899): runs before React mounts when
 * `VITE_PENMOSS_HOST=extension`. Resolves the active backend (test/fake backend via
 * `chrome.runtime.sendMessage` or empty offline backend until T2/T3 plug in Relay and Mac
 * native messaging) and installs `window.penmossDesktop`.
 */
import { decodeWire, encodeWire, type WriterRecord } from '@penmoss/git-notebook';
import type { GitAnswer, GitNotebookInfo } from '../desktop/bridge';
import { EXTENSION_WORDS, setHostWords } from '../sources/host-words';
import { emptyExtensionBackend, type ExtensionBackend, type ExtensionBackendKind } from './backend';
import { extensionDesktop } from './bridge';

export type ExtensionPageKind = 'panel' | 'popup' | 'options' | 'newtab' | 'note';

const PAGE_KINDS = new Set<ExtensionPageKind>(['panel', 'popup', 'options', 'newtab', 'note']);

/** Which extension surface this HTML page represents (`<html data-penmoss-page="…">`). */
export function extensionPageKind(): ExtensionPageKind | null {
  if (typeof document === 'undefined') return null;
  const raw = document.documentElement.dataset['penmossPage'];
  return raw && PAGE_KINDS.has(raw as ExtensionPageKind) ? (raw as ExtensionPageKind) : null;
}

interface ExtensionRuntime {
  sendMessage(message: unknown): Promise<unknown>;
  getManifest?(): { readonly version?: string };
}

function browserRuntime(): ExtensionRuntime | null {
  const g = globalThis as {
    chrome?: { runtime?: ExtensionRuntime };
    browser?: { runtime?: ExtensionRuntime };
  };
  return g.browser?.runtime ?? g.chrome?.runtime ?? null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

interface RuntimeStatus {
  readonly kind?: ExtensionBackendKind;
  readonly label?: string;
  readonly writerLabel?: string;
  readonly version?: string;
}

/** Backend talking to the extension's background worker over `runtime.sendMessage`. */
async function runtimeBackend(runtime: ExtensionRuntime): Promise<ExtensionBackend> {
  const version = runtime.getManifest?.().version ?? '0.0.0';
  const status = (await runtime
    .sendMessage({ type: 'penmoss:status' })
    .catch(() => null)) as RuntimeStatus | null;
  const kind: ExtensionBackendKind = status?.kind ?? 'none';
  const label = status?.label ?? 'Not Connected';
  const writerLabel = status?.writerLabel ?? 'Browser Extension';
  return {
    kind,
    label,
    writerLabel,
    version: status?.version ?? version,
    listNotebooks: async () => {
      const answer: unknown = await runtime.sendMessage({ type: 'penmoss:list' }).catch(() => null);
      return Array.isArray(answer) ? (answer as readonly GitNotebookInfo[]) : [];
    },
    gitOp: async (localId, name, args) => {
      const wire = bytesToBase64(encodeWire({ op: name, args }));
      const answer = (await runtime
        .sendMessage({ type: 'penmoss:gitOp', localId, wire })
        .catch(() => null)) as { readonly wire?: string } | null;
      if (!answer?.wire) {
        return { ok: false, error: { code: 'offline', message: 'Extension backend unavailable.' } };
      }
      return decodeWire(base64ToBytes(answer.wire)) as GitAnswer<unknown>;
    },
    writerSecret: async (localId, value) => {
      const answer = (await runtime
        .sendMessage({ type: 'penmoss:writerSecret', localId, value })
        .catch(() => null)) as GitAnswer<string | null> | null;
      return (
        answer ?? {
          ok: false,
          error: { code: 'offline', message: 'Extension backend unavailable.' },
        }
      );
    },
    resumeWriter: async (localId) => {
      const answer = (await runtime
        .sendMessage({ type: 'penmoss:resumeWriter', localId })
        .catch(() => null)) as WriterRecord | null;
      return answer ?? null;
    },
    keepWriter: async (localId, record) => {
      await runtime.sendMessage({ type: 'penmoss:keepWriter', localId, record }).catch(() => null);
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
  setHostWords(EXTENSION_WORDS);
  const runtime = browserRuntime();
  activeBackend = runtime ? await runtimeBackend(runtime) : emptyExtensionBackend();
  window.penmossDesktop = extensionDesktop({ backend: activeBackend });
}
