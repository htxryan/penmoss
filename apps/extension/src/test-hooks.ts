/**
 * Test-only background worker hooks for headless extension e2e and unit suites (PEN-407 / T5).
 *
 * Isolates fake notebook seeding, simulated native messaging hosts, test screenshot overrides,
 * localhost fixture clip bypasses, and `penmoss:test:*` / `penmoss:relay:setAuth` messages so
 * production backend/clip code contains zero test logic and PR 5 can strip this module cleanly
 * from store builds.
 */
import { fromBase64 as base64ToBytes, toBase64 as bytesToBase64 } from '@penmoss/core/base64';
import {
  decodeWire,
  encodeWire,
  isTransportOp,
  runTransportOp,
  type WriterRecord,
} from '@penmoss/git-notebook';
import type { GitNotebookInfo } from '@penmoss/host-api';
import type {
  ExtensionClipPageResponse,
  ExtensionClipPictureResponse,
} from '@penmoss/host-api/extension-messages';
import { FakeBackgroundBackend, seedFakeNotebook, type FakeNotebookState } from './backends/fake';
import type { NativeBackgroundBackend } from './backends/native';
import type { RelayBackgroundBackend } from './backends/relay';
import type { BrowserApi, BrowserTabInfo, ContextMenuClickInfo } from './browser-api';
import {
  buildContextMenuPending,
  findTargetHttpTab,
  type ClipController,
  type ClipTestOverrides,
} from './handlers/clip';
import type { NativePort } from './native-backend';
import type { StoredRelayAuth } from './relay-backend';

interface SimulatedNativeHost {
  available: boolean;
  readonly version: string;
  readonly appRunning: boolean;
  readonly notebooks: Map<string, FakeNotebookState>;
  readonly openedTargets: string[];
}

function isLocalhostUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    );
  } catch {
    return false;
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
                  notebooks: [...sim.notebooks.values()].map((e) => e.info),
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

export interface BackgroundTestHooks {
  readonly fake: FakeBackgroundBackend;
  readonly clipOverrides: ClipTestOverrides;
  connectNative(hostName: string): NativePort | null;
  handleMessage(
    message: unknown,
    deps: {
      readonly native: NativeBackgroundBackend;
      readonly relay: RelayBackgroundBackend;
      readonly clip: ClipController;
      readonly broadcastBackendChanged: () => void;
    },
  ): Promise<{ readonly handled: true; readonly response: unknown } | { readonly handled: false }>;
}

export function createTestHooks(api: BrowserApi | undefined): BackgroundTestHooks {
  const fake = new FakeBackgroundBackend();
  let simulatedNative: SimulatedNativeHost | null = null;
  let testScreenshotBase64: string | null = null;

  const isTestMode = () => fake.isActive || simulatedNative !== null;

  const clipOverrides: ClipTestOverrides = {
    getScreenshotBase64: () => testScreenshotBase64,
    async fetchLocalhostPage(url: string): Promise<ExtensionClipPageResponse | null> {
      if (!isTestMode() || !isLocalhostUrl(url)) return null;
      try {
        const response = await fetch(url);
        if (!response.ok) return { ok: false, reason: 'status', status: response.status };
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          ok: true,
          url: response.url || url,
          contentType: response.headers.get('content-type'),
          base64: bytesToBase64(bytes),
        };
      } catch {
        return { ok: false, reason: 'network' };
      }
    },
    async fetchLocalhostPicture(url: string): Promise<ExtensionClipPictureResponse | null> {
      if (!isTestMode() || !isLocalhostUrl(url)) return null;
      try {
        const response = await fetch(url);
        if (!response.ok) return { ok: false, reason: 'status', status: response.status };
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { ok: true, base64: bytesToBase64(bytes) };
      } catch {
        return { ok: false, reason: 'network' };
      }
    },
  };

  return {
    fake,
    clipOverrides,
    connectNative(hostName: string): NativePort | null {
      if (simulatedNative) return makeSimulatedPort(simulatedNative);
      return api?.runtime?.connectNative ? api.runtime.connectNative(hostName) : null;
    },
    async handleMessage(message, { native, relay, clip, broadcastBackendChanged }) {
      if (!message || typeof message !== 'object') return { handled: false };
      const msg = message as Record<string, unknown>;
      switch (msg['type']) {
        case 'penmoss:test:seed': {
          const notebook = msg['notebook'] as GitNotebookInfo;
          const files = msg['files'] as Readonly<Record<string, string>>;
          const label = typeof msg['label'] === 'string' ? msg['label'] : undefined;
          await fake.seed(notebook, files, label);
          return { handled: true, response: { ok: true } };
        }
        case 'penmoss:test:native': {
          const action = msg['action'];
          if (action === 'seed') {
            const notebook = msg['notebook'] as GitNotebookInfo;
            const files = msg['files'] as Readonly<Record<string, string>>;
            const entry = await seedFakeNotebook(notebook, files);
            const notebooks = simulatedNative?.notebooks ?? new Map<string, FakeNotebookState>();
            notebooks.set(notebook.localId, entry);
            simulatedNative = {
              available: true,
              version: typeof msg['version'] === 'string' ? msg['version'] : '0.9.0',
              appRunning: msg['appRunning'] !== false,
              notebooks,
              openedTargets: simulatedNative?.openedTargets ?? [],
            };
            native.reset(false);
            await native.probe(true);
            return { handled: true, response: { ok: true } };
          }
          if (action === 'disconnect') {
            if (simulatedNative) simulatedNative.available = false;
            native.reset(false);
            broadcastBackendChanged();
            return { handled: true, response: { ok: true } };
          }
          if (action === 'reconnect') {
            if (simulatedNative) simulatedNative.available = true;
            native.reset(false);
            await native.probe(true);
            return { handled: true, response: { ok: true } };
          }
          if (action === 'opened') {
            return { handled: true, response: simulatedNative?.openedTargets ?? [] };
          }
          return { handled: true, response: { ok: false } };
        }
        case 'penmoss:test:history': {
          const localId = msg['localId'];
          if (typeof localId !== 'string') return { handled: true, response: [] };
          const entry = fake.getEntry(localId) ?? simulatedNative?.notebooks.get(localId);
          if (!entry) return { handled: true, response: [] };
          return {
            handled: true,
            response: entry.remote.history(entry.branch).map((c) => ({
              id: c.id,
              message: c.message,
              files: [...c.tree.keys()],
            })),
          };
        }
        case 'penmoss:test:files': {
          const localId = msg['localId'];
          if (typeof localId !== 'string') return { handled: true, response: {} };
          const entry = fake.getEntry(localId) ?? simulatedNative?.notebooks.get(localId);
          if (!entry) return { handled: true, response: {} };
          const commits = entry.remote.history(entry.branch);
          const latest = commits[commits.length - 1];
          if (!latest) return { handled: true, response: {} };
          const decoder = new TextDecoder();
          const out: Record<string, string> = {};
          for (const [path, oid] of latest.tree.entries()) {
            const blob = entry.remote.blobs.get(oid);
            if (blob) out[path] = decoder.decode(blob);
          }
          return { handled: true, response: out };
        }
        case 'penmoss:test:reset': {
          fake.reset();
          simulatedNative = null;
          clip.setPending(null);
          testScreenshotBase64 = null;
          native.reset(false);
          await relay.clearAuth();
          return { handled: true, response: { ok: true } };
        }
        case 'penmoss:test:clipScreenshot': {
          testScreenshotBase64 = typeof msg['base64'] === 'string' ? msg['base64'] : null;
          return { handled: true, response: { ok: true } };
        }
        case 'penmoss:test:contextMenu': {
          const info = msg['info'] as ContextMenuClickInfo | undefined;
          const tab = msg['tab'] as BrowserTabInfo | undefined;
          const snapshot = msg['snapshot'] as
            | {
                readonly url: string;
                readonly title: string;
                readonly html: string;
                readonly selection: string;
                readonly width: number;
                readonly height: number;
                readonly cut: boolean;
              }
            | undefined;
          if (!info) return { handled: true, response: { ok: false } };
          const resolvedTab = tab ?? (await findTargetHttpTab(api)) ?? undefined;
          let built = await buildContextMenuPending(api, info, resolvedTab);
          if (built && snapshot && built.kind === 'penmoss.clip-page' && !built.html) {
            built = {
              ...built,
              url: snapshot.url,
              title: snapshot.title,
              html: snapshot.html,
              selection: snapshot.selection,
              width: snapshot.width,
              height: snapshot.height,
              cut: snapshot.cut,
            };
          }
          clip.setPending(built);
          return { handled: true, response: { ok: Boolean(built), pending: built } };
        }
        case 'penmoss:relay:setAuth': {
          const auth = msg['auth'] as StoredRelayAuth | undefined;
          if (!auth?.relayUrl || !auth?.token || !auth?.login || !auth?.browserId) {
            return { handled: true, response: { ok: false, error: 'Invalid auth payload.' } };
          }
          await relay.saveAuth(auth);
          return { handled: true, response: { ok: true } };
        }
        default:
          return { handled: false };
      }
    },
  };
}
