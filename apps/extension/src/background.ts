/**
 * Extension MV3 background worker / script (PEN-254 T1, PEN-255 T2).
 *
 * Routes runtime messages from extension pages (`panel.html`, `popup.html`, `options.html`,
 * `newtab.html`, `note.html`) to the active backend:
 * 1. In-memory fake backend (when seeded by tests via `penmoss:test:seed`),
 * 2. Owner's Penmoss relay over a 30-day rolling bearer token (T2, `relay-backend.ts`),
 * 3. Empty/offline backend until Mac native host (T3) or relay sign-in is configured.
 */
import {
  decodeWire,
  encodeWire,
  isTransportOp,
  MemoryRemote,
  MemoryTransport,
  runTransportOp,
  type WriterRecord,
} from '@penmoss/git-notebook';
import {
  clearRelayAuth,
  detectExtensionLabel,
  listRelayNotebooks,
  readRelayAuth,
  relayAnalyticsCall,
  relayClipPicture,
  relayGitOp,
  relayWriterCall,
  saveRelayAuth,
  signInToRelay,
  signOutOfRelay,
  type ExtensionIdentityApi,
  type ExtensionStorageArea,
  type StoredRelayAuth,
} from './relay-backend';

interface ExtensionGlobal {
  readonly chrome?: BrowserApi;
  readonly browser?: BrowserApi;
}

interface BrowserApi {
  readonly runtime?: {
    readonly id?: string;
    getManifest(): { readonly version?: string };
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: unknown,
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  };
  readonly storage?: {
    readonly local: ExtensionStorageArea;
  };
  readonly identity?: ExtensionIdentityApi;
  readonly commands?: {
    onCommand: { addListener(listener: (command: string) => void): void };
  };
  readonly sidePanel?: {
    open(options: { readonly windowId: number }): Promise<void>;
  };
  readonly sidebarAction?: {
    open(): Promise<void>;
  };
  readonly windows?: {
    getCurrent(): Promise<{ readonly id?: number }>;
  };
}

interface FakeNotebookState {
  readonly info: Record<string, unknown>;
  readonly branch: string;
  readonly remote: MemoryRemote;
  readonly transport: MemoryTransport;
  secret: string | null;
  writer: WriterRecord | null;
}

const fakeNotebooks = new Map<string, FakeNotebookState>();
let fakeLabel: string | null = null;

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

interface SeedMessage {
  readonly type: 'penmoss:test:seed';
  readonly label?: string;
  readonly notebook: Record<string, unknown> & { readonly localId: string };
  readonly files: Readonly<Record<string, string>>;
}

function memoryStorage(): ExtensionStorageArea {
  const map = new Map<string, unknown>();
  return {
    get: (keys) => {
      const list: readonly string[] = typeof keys === 'string' ? [keys] : keys;
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (map.has(k)) out[k] = map.get(k);
      }
      return Promise.resolve(out);
    },
    set: (items) => {
      for (const [k, v] of Object.entries(items)) map.set(k, v);
      return Promise.resolve();
    },
    remove: (keys) => {
      const list: readonly string[] = typeof keys === 'string' ? [keys] : keys;
      for (const k of list) map.delete(k);
      return Promise.resolve();
    },
  };
}

const fallbackStorage = memoryStorage();

async function handleMessage(
  message: unknown,
  version: string,
  api: BrowserApi | undefined,
): Promise<unknown> {
  if (!message || typeof message !== 'object') return null;
  const msg = message as Record<string, unknown>;
  const storage = api?.storage?.local ?? fallbackStorage;
  const writerLabel = detectExtensionLabel();

  switch (msg['type']) {
    case 'penmoss:test:seed': {
      const seed = msg as unknown as SeedMessage;
      const branch =
        typeof seed.notebook['branch'] === 'string' && seed.notebook['branch']
          ? seed.notebook['branch']
          : 'main';
      const dir =
        typeof seed.notebook['dir'] === 'string' && seed.notebook['dir']
          ? `${seed.notebook['dir'].replace(/^\/+|\/+$/g, '')}/`
          : '';
      const remote = new MemoryRemote();
      const tree = new Map<string, string>();
      for (const [path, b64] of Object.entries(seed.files)) {
        tree.set(path, await remote.putBlob(base64ToBytes(b64)));
      }
      const head = await remote.putCommit(null, tree, 'seed fixture notebook');
      remote.branches.set(branch, head);
      const transport = new MemoryTransport({ remote, branch, root: dir });
      fakeNotebooks.set(seed.notebook.localId, {
        info: seed.notebook,
        branch,
        remote,
        transport,
        secret: null,
        writer: null,
      });
      fakeLabel = seed.label ?? 'Test Backend';
      return { ok: true };
    }
    case 'penmoss:test:history': {
      const localId = msg['localId'];
      if (typeof localId !== 'string') return [];
      const entry = fakeNotebooks.get(localId);
      if (!entry) return [];
      return entry.remote.history(entry.branch).map((c) => ({
        id: c.id,
        message: c.message,
        files: [...c.tree.keys()],
      }));
    }
    case 'penmoss:test:reset': {
      fakeNotebooks.clear();
      fakeLabel = null;
      await clearRelayAuth(storage);
      return { ok: true };
    }
    case 'penmoss:relay:setAuth': {
      const auth = msg['auth'] as StoredRelayAuth | undefined;
      if (!auth?.relayUrl || !auth?.token || !auth?.login || !auth?.browserId) {
        return { ok: false, error: 'Invalid auth payload.' };
      }
      await saveRelayAuth(storage, auth);
      return { ok: true };
    }
    case 'penmoss:relay:signIn': {
      const rawUrl = typeof msg['relayUrl'] === 'string' ? msg['relayUrl'] : '';
      if (!api?.identity) {
        return { ok: false, error: 'Browser identity sign-in is unavailable.' };
      }
      const extensionId = api.runtime?.id ?? '';
      const origin =
        typeof globalThis.location !== 'undefined'
          ? globalThis.location.origin
          : `chrome-extension://${extensionId}`;
      const result = await signInToRelay({
        rawUrl,
        extensionId,
        origin,
        identity: api.identity,
        storage,
        label: writerLabel,
      });
      if (!result.ok) return result;
      return {
        ok: true,
        status: {
          kind: 'relay',
          label: 'Through Your Relay',
          writerLabel,
          relayUrl: result.auth.relayUrl,
          login: result.auth.login,
          version,
        },
      };
    }
    case 'penmoss:relay:signOut': {
      await signOutOfRelay(storage);
      return { ok: true };
    }
    case 'penmoss:status': {
      if (fakeNotebooks.size > 0) {
        return {
          kind: 'fake',
          label: fakeLabel ?? 'Test Backend',
          writerLabel: 'Test Extension',
          relayUrl: null,
          login: null,
          version,
        };
      }
      const relayAuth = await readRelayAuth(storage);
      if (relayAuth) {
        return {
          kind: 'relay',
          label: 'Through Your Relay',
          writerLabel,
          relayUrl: relayAuth.relayUrl,
          login: relayAuth.login,
          version,
        };
      }
      return {
        kind: 'none',
        label: 'Not Connected',
        writerLabel,
        relayUrl: null,
        login: null,
        version,
      };
    }
    case 'penmoss:list': {
      if (fakeNotebooks.size > 0) {
        return [...fakeNotebooks.values()].map((entry) => entry.info);
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) return [];
      const listed = await listRelayNotebooks(relayAuth);
      if (listed.signedOut) await clearRelayAuth(storage);
      return listed.notebooks;
    }
    case 'penmoss:gitOp': {
      const localId = msg['localId'];
      const wire = msg['wire'];
      if (typeof localId !== 'string' || typeof wire !== 'string') {
        return {
          wire: bytesToBase64(
            encodeWire({ ok: false, error: { code: 'invalid', message: 'Invalid git op.' } }),
          ),
        };
      }
      if (fakeNotebooks.size > 0) {
        const entry = fakeNotebooks.get(localId);
        if (!entry) {
          return {
            wire: bytesToBase64(
              encodeWire({
                ok: false,
                error: { code: 'not_found', message: 'Notebook not available.' },
              }),
            ),
          };
        }
        const decoded = decodeWire(base64ToBytes(wire)) as { op?: unknown; args?: unknown };
        if (!isTransportOp(decoded?.op) || !Array.isArray(decoded.args)) {
          return {
            wire: bytesToBase64(
              encodeWire({ ok: false, error: { code: 'invalid', message: 'Unknown git op.' } }),
            ),
          };
        }
        try {
          const value = await runTransportOp(entry.transport, decoded.op, decoded.args);
          return { wire: bytesToBase64(encodeWire({ ok: true, value })) };
        } catch (error) {
          return {
            wire: bytesToBase64(
              encodeWire({
                ok: false,
                error: {
                  code: 'git',
                  message: error instanceof Error ? error.message : String(error),
                },
              }),
            ),
          };
        }
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) {
        return {
          wire: bytesToBase64(
            encodeWire({
              ok: false,
              error: { code: 'offline', message: 'Sign in to your relay to sync.' },
            }),
          ),
        };
      }
      const answer = await relayGitOp(relayAuth, localId, base64ToBytes(wire));
      if (!answer) {
        return {
          wire: bytesToBase64(
            encodeWire({
              ok: false,
              error: {
                code: 'network',
                message: 'The relay can’t be reached. Check your connection.',
              },
            }),
          ),
        };
      }
      if (answer.status === 401) await clearRelayAuth(storage);
      return { wire: bytesToBase64(answer.bytes) };
    }
    case 'penmoss:writerSecret': {
      const localId = msg['localId'];
      const value = msg['value'];
      if (typeof localId !== 'string') {
        return { ok: false, error: { code: 'invalid', message: '' } };
      }
      if (fakeNotebooks.size > 0) {
        const entry = fakeNotebooks.get(localId);
        if (!entry) return { ok: false, error: { code: 'not_found', message: '' } };
        if (typeof value === 'string') entry.secret = value;
        return { ok: true, value: entry.secret };
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) {
        return { ok: false, error: { code: 'offline', message: 'Not connected.' } };
      }
      const call = typeof value === 'string' ? { action: 'set', secret: value } : { action: 'get' };
      return relayWriterCall(relayAuth, localId, call);
    }
    case 'penmoss:resumeWriter': {
      const localId = msg['localId'];
      if (typeof localId !== 'string') return null;
      if (fakeNotebooks.size > 0) return fakeNotebooks.get(localId)?.writer ?? null;
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) return null;
      const answer = await relayWriterCall(relayAuth, localId, { action: 'resume' });
      return answer.ok ? (answer.value ?? null) : null;
    }
    case 'penmoss:keepWriter': {
      const localId = msg['localId'];
      const record = msg['record'] as WriterRecord | undefined;
      if (typeof localId !== 'string' || !record) return { ok: true };
      if (fakeNotebooks.size > 0) {
        const entry = fakeNotebooks.get(localId);
        if (entry) entry.writer = record;
        return { ok: true };
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) return { ok: false };
      await relayWriterCall(relayAuth, localId, { action: 'keep', record });
      return { ok: true };
    }
    case 'penmoss:clipPicture': {
      const url = typeof msg['url'] === 'string' ? msg['url'] : '';
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth || !url) return { ok: false, reason: 'network' };
      const answer = await relayClipPicture(relayAuth, url);
      if (!answer.ok) return answer;
      return { ok: true, base64: bytesToBase64(answer.bytes) };
    }
    case 'penmoss:analytics': {
      const call = msg['call'];
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth || !call || typeof call !== 'object') return null;
      return relayAnalyticsCall(relayAuth, call as Record<string, unknown>);
    }
    default:
      return null;
  }
}

const g = globalThis as ExtensionGlobal;
const api = g.browser ?? g.chrome;

if (api?.runtime) {
  const version = api.runtime.getManifest().version ?? '0.0.0';
  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    void handleMessage(message, version, api).then(sendResponse);
    return true;
  });
}

if (api?.commands) {
  api.commands.onCommand.addListener((command) => {
    if (command !== 'open-panel') return;
    if (api.sidebarAction) {
      void api.sidebarAction.open();
    } else if (api.sidePanel && api.windows) {
      void api.windows.getCurrent().then((win) => {
        if (win.id !== undefined) return api.sidePanel!.open({ windowId: win.id });
        return undefined;
      });
    }
  });
}
