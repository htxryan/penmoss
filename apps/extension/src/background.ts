/**
 * Extension MV3 background worker / script (PEN-254 T1).
 *
 * Routes runtime messages from extension pages (`panel.html`, `popup.html`, `options.html`,
 * `newtab.html`, `note.html`) to the active backend. In T1, the default backend is empty until
 * T2 (relay) and T3 (Mac native host) plug in, and tests may inject an in-memory fake backend
 * over `penmoss:test:seed` to exercise the full engine inside an unpacked extension.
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

interface ExtensionGlobal {
  readonly chrome?: BrowserApi;
  readonly browser?: BrowserApi;
}

interface BrowserApi {
  readonly runtime?: {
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

async function handleMessage(message: unknown, version: string): Promise<unknown> {
  if (!message || typeof message !== 'object') return null;
  const msg = message as Record<string, unknown>;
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
      return { ok: true };
    }
    case 'penmoss:status': {
      if (fakeNotebooks.size > 0) {
        return {
          kind: 'fake',
          label: fakeLabel ?? 'Test Backend',
          writerLabel: 'Test Extension',
          version,
        };
      }
      return {
        kind: 'none',
        label: 'Not Connected',
        writerLabel: 'Browser Extension',
        version,
      };
    }
    case 'penmoss:list': {
      return [...fakeNotebooks.values()].map((entry) => entry.info);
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
    case 'penmoss:writerSecret': {
      const localId = msg['localId'];
      const value = msg['value'];
      if (typeof localId !== 'string')
        return { ok: false, error: { code: 'invalid', message: '' } };
      const entry = fakeNotebooks.get(localId);
      if (!entry) return { ok: false, error: { code: 'not_found', message: '' } };
      if (typeof value === 'string') entry.secret = value;
      return { ok: true, value: entry.secret };
    }
    case 'penmoss:resumeWriter': {
      const localId = msg['localId'];
      return typeof localId === 'string' ? (fakeNotebooks.get(localId)?.writer ?? null) : null;
    }
    case 'penmoss:keepWriter': {
      const localId = msg['localId'];
      const record = msg['record'] as WriterRecord | undefined;
      if (typeof localId === 'string' && record) {
        const entry = fakeNotebooks.get(localId);
        if (entry) entry.writer = record;
      }
      return { ok: true };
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
    void handleMessage(message, version).then(sendResponse);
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
