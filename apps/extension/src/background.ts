/**
 * Extension MV3 background worker / script (PEN-254 T1, PEN-255 T2, PEN-256 T3).
 *
 * Routes runtime messages from extension pages (`panel.html`, `popup.html`, `options.html`,
 * `newtab.html`, `note.html`) to the active backend in priority order:
 * 1. In-memory fake backend (when seeded by tests via `penmoss:test:seed`),
 * 2. Penmoss for Mac via native messaging (`app.penmoss.mac`, T3 — probed on start and every
 *    minute, failing over seamlessly to Relay if unavailable),
 * 3. Owner's Penmoss relay over a 30-day rolling bearer token (T2, `relay-backend.ts`),
 * 4. Offline/unconnected state.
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
  detectMacWriterLabel,
  NativeBackendClient,
  type NativeHelloResult,
  type NativePort,
} from './native-backend';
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
  type ExtensionGitNotebookInfo,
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
    connectNative?(hostName: string): NativePort;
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

const PROBE_INTERVAL_MS = 60_000;
const MAC_BROWSER_ID_KEY = 'penmoss.macBrowserId';

const fakeNotebooks = new Map<string, FakeNotebookState>();
let fakeLabel: string | null = null;

/** Test-only simulated native messaging host (for headless Chromium e2e failover tests). */
interface SimulatedNativeHost {
  available: boolean;
  readonly version: string;
  readonly appRunning: boolean;
  readonly notebooks: Map<string, FakeNotebookState>;
  readonly openedTargets: string[];
}

let simulatedNative: SimulatedNativeHost | null = null;
let lastMacHello: NativeHelloResult | null = null;
let lastProbeAt = 0;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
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

async function ensureMacBrowserId(storage: ExtensionStorageArea): Promise<string> {
  const stored = await storage.get(MAC_BROWSER_ID_KEY);
  const existing = stored[MAC_BROWSER_ID_KEY];
  if (typeof existing === 'string' && /^[0-9a-f]{32}$/.test(existing)) return existing;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const created = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  await storage.set({ [MAC_BROWSER_ID_KEY]: created });
  return created;
}

function broadcastBackendChanged(): void {
  try {
    const channel = new BroadcastChannel('penmoss-extension');
    channel.postMessage({ kind: 'backend' });
    channel.postMessage({ kind: 'list' });
    channel.close();
  } catch {
    // Ignore if BroadcastChannel is unavailable.
  }
}

function makeSimulatedPort(sim: SimulatedNativeHost): NativePort | null {
  if (!sim.available) return null;
  const msgListeners = new Set<(message: unknown) => void>();
  const discListeners = new Set<() => void>();
  const reply = (payload: unknown) => {
    for (const listener of [...msgListeners]) listener(payload);
  };
  return {
    postMessage(raw: unknown) {
      if (!sim.available) {
        for (const listener of [...discListeners]) listener();
        return;
      }
      const req = raw as { id: number; op: string; params?: Record<string, unknown> };
      const params = req.params ?? {};
      void (async () => {
        try {
          switch (req.op) {
            case 'hello':
              reply({
                id: req.id,
                ok: true,
                result: {
                  version: sim.version,
                  appRunning: sim.appRunning,
                  notebooks: [...sim.notebooks.values()].map(
                    (e) => e.info as unknown as ExtensionGitNotebookInfo,
                  ),
                },
              });
              return;
            case 'git.op': {
              const localId = typeof params['localId'] === 'string' ? params['localId'] : '';
              const wire = typeof params['wire'] === 'string' ? params['wire'] : '';
              const entry = sim.notebooks.get(localId);
              if (!entry) {
                reply({
                  id: req.id,
                  ok: true,
                  result: {
                    wire: bytesToBase64(
                      encodeWire({
                        ok: false,
                        error: { code: 'not_found', message: 'Notebook not found.' },
                      }),
                    ),
                  },
                });
                return;
              }
              const decoded = decodeWire(base64ToBytes(wire)) as { op?: unknown; args?: unknown };
              if (!isTransportOp(decoded?.op) || !Array.isArray(decoded.args)) {
                reply({
                  id: req.id,
                  ok: true,
                  result: {
                    wire: bytesToBase64(
                      encodeWire({ ok: false, error: { code: 'invalid', message: 'Bad op.' } }),
                    ),
                  },
                });
                return;
              }
              const value = await runTransportOp(entry.transport, decoded.op, decoded.args);
              reply({
                id: req.id,
                ok: true,
                result: { wire: bytesToBase64(encodeWire({ ok: true, value })) },
              });
              return;
            }
            case 'writer': {
              const localId = typeof params['localId'] === 'string' ? params['localId'] : '';
              const call = (params['call'] ?? {}) as Record<string, unknown>;
              const entry = sim.notebooks.get(localId);
              if (!entry) {
                reply({
                  id: req.id,
                  ok: true,
                  result: { ok: false, error: { code: 'not_found', message: '' } },
                });
                return;
              }
              if (call['action'] === 'set' && typeof call['secret'] === 'string') {
                entry.secret = call['secret'];
                reply({ id: req.id, ok: true, result: { ok: true, value: entry.secret } });
                return;
              }
              if (call['action'] === 'get') {
                reply({ id: req.id, ok: true, result: { ok: true, value: entry.secret } });
                return;
              }
              if (call['action'] === 'resume') {
                reply({ id: req.id, ok: true, result: { ok: true, value: entry.writer } });
                return;
              }
              if (call['action'] === 'keep' && call['record']) {
                entry.writer = call['record'] as WriterRecord;
                reply({ id: req.id, ok: true, result: { ok: true, value: null } });
                return;
              }
              reply({
                id: req.id,
                ok: true,
                result: { ok: false, error: { code: 'invalid', message: '' } },
              });
              return;
            }
            case 'open': {
              const target = typeof params['target'] === 'string' ? params['target'] : '';
              sim.openedTargets.push(target);
              reply({ id: req.id, ok: true, result: { opened: true } });
              return;
            }
            default:
              reply({ id: req.id, ok: false, error: { code: 'unknown', message: req.op } });
          }
        } catch (error) {
          reply({
            id: req.id,
            ok: false,
            error: {
              code: 'error',
              message: error instanceof Error ? error.message : String(error),
            },
          });
        }
      })();
    },
    disconnect() {
      for (const listener of [...discListeners]) listener();
    },
    onMessage: {
      addListener(listener) {
        msgListeners.add(listener);
      },
      removeListener(listener) {
        msgListeners.delete(listener);
      },
    },
    onDisconnect: {
      addListener(listener) {
        discListeners.add(listener);
      },
      removeListener(listener) {
        discListeners.delete(listener);
      },
    },
  };
}

let nativeClient: NativeBackendClient | null = null;

function getNativeClient(api: BrowserApi | undefined): NativeBackendClient {
  nativeClient ??= new NativeBackendClient(
    (hostName) => {
      if (simulatedNative) return makeSimulatedPort(simulatedNative);
      return api?.runtime?.connectNative ? api.runtime.connectNative(hostName) : null;
    },
    () => {
      if (lastMacHello !== null) {
        lastMacHello = null;
        broadcastBackendChanged();
      }
    },
  );
  return nativeClient;
}

async function probeMacHost(
  api: BrowserApi | undefined,
  force = false,
): Promise<NativeHelloResult | null> {
  if (fakeNotebooks.size > 0) return null;
  const now = Date.now();
  if (!force && lastProbeAt > 0 && now - lastProbeAt < PROBE_INTERVAL_MS) {
    return lastMacHello;
  }
  lastProbeAt = now;
  const previous = lastMacHello !== null;
  try {
    const client = getNativeClient(api);
    lastMacHello = await client.hello();
  } catch {
    lastMacHello = null;
  }
  if (previous !== (lastMacHello !== null)) {
    broadcastBackendChanged();
  }
  return lastMacHello;
}

async function seedEntry(
  notebook: Record<string, unknown> & { readonly localId: string },
  files: Readonly<Record<string, string>>,
): Promise<FakeNotebookState> {
  const branch =
    typeof notebook['branch'] === 'string' && notebook['branch'] ? notebook['branch'] : 'main';
  const dir =
    typeof notebook['dir'] === 'string' && notebook['dir']
      ? `${notebook['dir'].replace(/^\/+|\/+$/g, '')}/`
      : '';
  const remote = new MemoryRemote();
  const tree = new Map<string, string>();
  for (const [path, b64] of Object.entries(files)) {
    tree.set(path, await remote.putBlob(base64ToBytes(b64)));
  }
  const head = await remote.putCommit(null, tree, 'seed fixture notebook');
  remote.branches.set(branch, head);
  const transport = new MemoryTransport({ remote, branch, root: dir });
  return { info: notebook, branch, remote, transport, secret: null, writer: null };
}

async function handleMessage(
  message: unknown,
  version: string,
  api: BrowserApi | undefined,
): Promise<unknown> {
  if (!message || typeof message !== 'object') return null;
  const msg = message as Record<string, unknown>;
  const storage = api?.storage?.local ?? fallbackStorage;
  const relayWriterLabel = detectExtensionLabel();
  const macWriterLabel = detectMacWriterLabel();

  switch (msg['type']) {
    case 'penmoss:test:seed': {
      const seed = msg as unknown as SeedMessage;
      fakeNotebooks.set(seed.notebook.localId, await seedEntry(seed.notebook, seed.files));
      fakeLabel = seed.label ?? 'Test Backend';
      return { ok: true };
    }
    case 'penmoss:test:native': {
      const action = msg['action'];
      if (action === 'seed') {
        const notebook = msg['notebook'] as Record<string, unknown> & { readonly localId: string };
        const files = msg['files'] as Readonly<Record<string, string>>;
        const entry = await seedEntry(notebook, files);
        const notebooks = simulatedNative?.notebooks ?? new Map<string, FakeNotebookState>();
        notebooks.set(notebook.localId, entry);
        simulatedNative = {
          available: true,
          version: typeof msg['version'] === 'string' ? msg['version'] : '0.9.0',
          appRunning: msg['appRunning'] !== false,
          notebooks,
          openedTargets: simulatedNative?.openedTargets ?? [],
        };
        nativeClient?.disconnect();
        nativeClient = null;
        await probeMacHost(api, true);
        return { ok: true };
      }
      if (action === 'disconnect') {
        if (simulatedNative) simulatedNative.available = false;
        nativeClient?.disconnect();
        nativeClient = null;
        lastMacHello = null;
        lastProbeAt = 0;
        broadcastBackendChanged();
        return { ok: true };
      }
      if (action === 'reconnect') {
        if (simulatedNative) simulatedNative.available = true;
        nativeClient?.disconnect();
        nativeClient = null;
        await probeMacHost(api, true);
        return { ok: true };
      }
      if (action === 'opened') {
        return simulatedNative?.openedTargets ?? [];
      }
      return { ok: false };
    }
    case 'penmoss:test:history': {
      const localId = msg['localId'];
      if (typeof localId !== 'string') return [];
      const entry = fakeNotebooks.get(localId) ?? simulatedNative?.notebooks.get(localId);
      if (!entry) return [];
      return entry.remote.history(entry.branch).map((c) => ({
        id: c.id,
        message: c.message,
        files: [...c.tree.keys()],
      }));
    }
    case 'penmoss:test:files': {
      const localId = msg['localId'];
      if (typeof localId !== 'string') return {};
      const entry = fakeNotebooks.get(localId) ?? simulatedNative?.notebooks.get(localId);
      if (!entry) return {};
      const commits = entry.remote.history(entry.branch);
      const latest = commits[commits.length - 1];
      if (!latest) return {};
      const decoder = new TextDecoder();
      const out: Record<string, string> = {};
      for (const [path, oid] of latest.tree.entries()) {
        const blob = entry.remote.blobs.get(oid);
        if (blob) out[path] = decoder.decode(blob);
      }
      return out;
    }
    case 'penmoss:test:reset': {
      fakeNotebooks.clear();
      fakeLabel = null;
      simulatedNative = null;
      nativeClient?.disconnect();
      nativeClient = null;
      lastMacHello = null;
      lastProbeAt = 0;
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
        label: relayWriterLabel,
      });
      if (!result.ok) return result;
      const mac = await probeMacHost(api);
      return {
        ok: true,
        status: mac
          ? {
              kind: 'mac',
              label: 'Through This Mac',
              writerLabel: macWriterLabel,
              relayUrl: result.auth.relayUrl,
              login: result.auth.login,
              macVersion: mac.version,
              macAppRunning: mac.appRunning,
              version,
            }
          : {
              kind: 'relay',
              label: 'Through Your Relay',
              writerLabel: relayWriterLabel,
              relayUrl: result.auth.relayUrl,
              login: result.auth.login,
              macVersion: null,
              macAppRunning: false,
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
          macVersion: null,
          macAppRunning: false,
          version,
        };
      }
      const force = msg['force'] === true;
      const [mac, relayAuth] = await Promise.all([
        probeMacHost(api, force),
        readRelayAuth(storage),
      ]);
      if (mac) {
        return {
          kind: 'mac',
          label: 'Through This Mac',
          writerLabel: macWriterLabel,
          relayUrl: relayAuth?.relayUrl ?? null,
          login: relayAuth?.login ?? null,
          macVersion: mac.version,
          macAppRunning: mac.appRunning,
          version,
        };
      }
      if (relayAuth) {
        return {
          kind: 'relay',
          label: 'Through Your Relay',
          writerLabel: relayWriterLabel,
          relayUrl: relayAuth.relayUrl,
          login: relayAuth.login,
          macVersion: null,
          macAppRunning: false,
          version,
        };
      }
      return {
        kind: 'none',
        label: 'Not Connected',
        writerLabel: relayWriterLabel,
        relayUrl: null,
        login: null,
        macVersion: null,
        macAppRunning: false,
        version,
      };
    }
    case 'penmoss:list': {
      if (fakeNotebooks.size > 0) {
        return [...fakeNotebooks.values()].map((entry) => entry.info);
      }
      const mac = await probeMacHost(api);
      if (mac) return mac.notebooks;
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
      if (lastMacHello) {
        try {
          return await getNativeClient(api).gitOp(localId, wire);
        } catch {
          lastMacHello = null;
          broadcastBackendChanged();
        }
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) {
        return {
          wire: bytesToBase64(
            encodeWire({
              ok: false,
              error: { code: 'offline', message: 'Connect this Mac or sign in to your relay.' },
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
      const call = typeof value === 'string' ? { action: 'set', secret: value } : { action: 'get' };
      if (lastMacHello) {
        try {
          const browserId = await ensureMacBrowserId(storage);
          return await getNativeClient(api).writer(localId, browserId, call);
        } catch {
          lastMacHello = null;
          broadcastBackendChanged();
        }
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) {
        return { ok: false, error: { code: 'offline', message: 'Not connected.' } };
      }
      return relayWriterCall(relayAuth, localId, call);
    }
    case 'penmoss:resumeWriter': {
      const localId = msg['localId'];
      if (typeof localId !== 'string') return null;
      if (fakeNotebooks.size > 0) return fakeNotebooks.get(localId)?.writer ?? null;
      if (lastMacHello) {
        try {
          const browserId = await ensureMacBrowserId(storage);
          const answer = await getNativeClient(api).writer(localId, browserId, {
            action: 'resume',
          });
          return answer.ok ? (answer.value ?? null) : null;
        } catch {
          lastMacHello = null;
          broadcastBackendChanged();
        }
      }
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
      if (lastMacHello) {
        try {
          const browserId = await ensureMacBrowserId(storage);
          await getNativeClient(api).writer(localId, browserId, { action: 'keep', record });
          return { ok: true };
        } catch {
          lastMacHello = null;
          broadcastBackendChanged();
        }
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) return { ok: false };
      await relayWriterCall(relayAuth, localId, { action: 'keep', record });
      return { ok: true };
    }
    case 'penmoss:clipPicture': {
      const url = typeof msg['url'] === 'string' ? msg['url'] : '';
      if (!url) return { ok: false, reason: 'scheme' };
      if (lastMacHello) {
        try {
          return await getNativeClient(api).clipPicture(url);
        } catch {
          lastMacHello = null;
          broadcastBackendChanged();
        }
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) return { ok: false, reason: 'network' };
      const answer = await relayClipPicture(relayAuth, url);
      if (!answer.ok) return answer;
      return { ok: true, base64: bytesToBase64(answer.bytes) };
    }
    case 'penmoss:openPanel': {
      if (api?.sidebarAction) {
        await api.sidebarAction.open().catch(() => null);
        return { ok: true };
      }
      if (api?.sidePanel && api.windows) {
        const win = await api.windows.getCurrent().catch(() => null);
        if (win?.id !== undefined) {
          await api.sidePanel.open({ windowId: win.id }).catch(() => null);
          return { ok: true };
        }
      }
      return { ok: false };
    }
    case 'penmoss:open': {
      const target = typeof msg['target'] === 'string' ? msg['target'] : '';
      if (!target || !lastMacHello) return { opened: false };
      try {
        return await getNativeClient(api).open(target);
      } catch {
        return { opened: false };
      }
    }
    case 'penmoss:analytics': {
      const call = msg['call'];
      if (!call || typeof call !== 'object') return null;
      if (lastMacHello) {
        try {
          return await getNativeClient(api).analytics(call as Record<string, unknown>);
        } catch {
          // Fall through to relay if available.
        }
      }
      const relayAuth = await readRelayAuth(storage);
      if (!relayAuth) return null;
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
  void probeMacHost(api, true);
  setInterval(() => {
    void probeMacHost(api, true);
  }, PROBE_INTERVAL_MS);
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
