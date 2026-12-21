import { fromBase64, toBase64 } from '@penmoss/core/base64';
import { decodeWire, encodeWire } from '@penmoss/git-notebook';
import type { GitNotebookInfo } from '@penmoss/host-api';
import { describe, expect, it, vi } from 'vitest';
import { FakeBackgroundBackend } from '../src/backends/fake';
import { NativeBackgroundBackend } from '../src/backends/native';
import { RelayBackgroundBackend } from '../src/backends/relay';
import { BackendSelector } from '../src/backends/selector';
import { createMemoryStorage } from '../src/browser-api';
import type { NativePort } from '../src/native-backend';

const NOTEBOOK: GitNotebookInfo = {
  localId: 'nb-1',
  notebookId: '01NB0000000000000000000001',
  name: 'Personal',
  create: false,
  remote: 'https://github.com/owner/notes.git',
  repository: 'github.com/owner/notes',
  host: 'github.com',
  branch: 'main',
  dir: '',
  pushDelayS: 12,
  pullEveryMin: 1,
  sign: false,
  author: null,
  hasToken: true,
  filterIgnored: false,
};

function makeFakePort(opts: {
  readonly notebooks?: readonly GitNotebookInfo[];
  readonly failNextOp?: boolean;
}) {
  let failNext = opts.failNextOp ?? false;
  const msgListeners = new Set<(m: unknown) => void>();
  const discListeners = new Set<() => void>();
  const port: NativePort = {
    postMessage(raw: unknown) {
      const req = raw as { id: number; op: string; params?: Record<string, unknown> };
      queueMicrotask(() => {
        if (req.op === 'hello') {
          for (const l of [...msgListeners]) {
            l({
              id: req.id,
              ok: true,
              result: {
                version: '1.2.0',
                appRunning: true,
                notebooks: opts.notebooks ?? [NOTEBOOK],
              },
            });
          }
          return;
        }
        if (failNext) {
          failNext = false;
          for (const l of [...discListeners]) l();
          return;
        }
        if (req.op === 'git.op') {
          const wire = toBase64(encodeWire({ ok: true, value: 'from-mac' }));
          for (const l of [...msgListeners]) l({ id: req.id, ok: true, result: { wire } });
          return;
        }
        if (req.op === 'writer') {
          for (const l of [...msgListeners]) {
            l({ id: req.id, ok: true, result: { ok: true, value: 'mac-secret' } });
          }
          return;
        }
        if (req.op === 'clip.picture') {
          for (const l of [...msgListeners]) {
            l({ id: req.id, ok: true, result: { ok: true, base64: 'bWFj' } });
          }
          return;
        }
        if (req.op === 'open') {
          for (const l of [...msgListeners]) {
            l({ id: req.id, ok: true, result: { opened: true } });
          }
        }
      });
    },
    disconnect() {
      for (const l of [...discListeners]) l();
    },
    onMessage: {
      addListener: (l) => void msgListeners.add(l),
      removeListener: (l) => void msgListeners.delete(l),
    },
    onDisconnect: {
      addListener: (l) => void discListeners.add(l),
      removeListener: (l) => void discListeners.delete(l),
    },
  };
  return {
    port,
    dropNext() {
      failNext = true;
    },
  };
}

describe('BackendSelector priority and Mac → Relay failover', () => {
  it('selects fake > mac > relay > none in priority order', async () => {
    const storage = createMemoryStorage();
    const fake = new FakeBackgroundBackend();
    let portAvailable = false;
    const changes = vi.fn();

    const native = new NativeBackgroundBackend({
      connect: () => (portAvailable ? makeFakePort({}).port : null),
      storage,
      onAvailabilityChanged: changes,
    });
    const relay = new RelayBackgroundBackend({ storage });
    const selector = new BackendSelector({
      version: '0.5.0',
      native,
      relay,
      fake,
      macWriterLabel: () => 'Chrome on this Mac',
      relayWriterLabel: () => 'Chrome on macOS',
    });

    // 1. Neither Mac nor Relay → none
    expect((await selector.status(true)).kind).toBe('none');

    // 2. Relay signed in → relay
    await relay.saveAuth({
      relayUrl: 'https://relay.example',
      token: 'a'.repeat(48),
      login: 'ryan',
      browserId: 'b'.repeat(32),
    });
    const relayStatus = await selector.status(true);
    expect(relayStatus.kind).toBe('relay');
    expect(relayStatus.login).toBe('ryan');

    // 3. Mac native becomes available → mac (keeping relayUrl/login visible)
    portAvailable = true;
    const macStatus = await selector.status(true);
    expect(macStatus.kind).toBe('mac');
    expect(macStatus.macVersion).toBe('1.2.0');
    expect(macStatus.relayUrl).toBe('https://relay.example');
    expect(changes).toHaveBeenCalledTimes(1);

    // 4. Fake seeded → fake wins over everything
    await fake.seed(NOTEBOOK, {}, 'Custom Fake');
    const fakeStatus = await selector.status(true);
    expect(fakeStatus.kind).toBe('fake');
    expect(fakeStatus.label).toBe('Custom Fake');
  });

  it('fails over seamlessly from Mac to Relay when Mac disconnects mid-request', async () => {
    const storage = createMemoryStorage();
    const changes = vi.fn();
    let allowConnect = true;
    const activePort = makeFakePort({});

    const native = new NativeBackgroundBackend({
      connect: () => (allowConnect ? activePort.port : null),
      storage,
      onAvailabilityChanged: changes,
    });

    const mockFetch = vi.fn((input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/app/git/')) {
        return Promise.resolve(
          new Response(encodeWire({ ok: true, value: 'from-relay' }), {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
        );
      }
      if (url.includes('/app/writer')) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, value: 'relay-secret' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (url.includes('/app/clip/picture')) {
        return Promise.resolve(
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
        );
      }
      return Promise.resolve(new Response('', { status: 404 }));
    }) as unknown as typeof fetch;

    const relay = new RelayBackgroundBackend({ storage, fetch: mockFetch });
    await relay.saveAuth({
      relayUrl: 'https://relay.example',
      token: 'a'.repeat(48),
      login: 'ryan',
      browserId: 'b'.repeat(32),
    });

    const selector = new BackendSelector({
      version: '0.5.0',
      native,
      relay,
      macWriterLabel: () => 'Chrome on this Mac',
      relayWriterLabel: () => 'Chrome on macOS',
    });

    // Establish Mac connection
    expect((await selector.status(true)).kind).toBe('mac');
    const reqWire = toBase64(encodeWire({ op: 'fetch', args: [] }));

    // Mac succeeds while connected
    const macGit = await selector.gitOp('nb-1', reqWire);
    expect(decodeWire(fromBase64(macGit.wire))).toEqual({ ok: true, value: 'from-mac' });

    // Mac drops mid-flight during gitOp → fails over transparently to Relay and broadcasts change
    allowConnect = false;
    activePort.dropNext();
    const failoverGit = await selector.gitOp('nb-1', reqWire);
    expect(decodeWire(fromBase64(failoverGit.wire))).toEqual({ ok: true, value: 'from-relay' });
    expect(native.isConnected).toBe(false);
    expect(changes).toHaveBeenCalledTimes(2); // 1 for initial connect, 1 for disconnect

    // Subsequent calls go straight to Relay without hitting native
    expect(await selector.writerSecret('nb-1')).toEqual({ ok: true, value: 'relay-secret' });
    expect(await selector.clipPicture('https://example.com/pic.png')).toEqual({
      ok: true,
      base64: toBase64(new Uint8Array([1, 2, 3])),
    });
  });

  it('clears stored relay auth on 401 from relay gitOp', async () => {
    const storage = createMemoryStorage();
    const native = new NativeBackgroundBackend({
      connect: () => null,
      storage,
      onAvailabilityChanged: () => {},
    });
    const mockFetch = vi.fn(() =>
      Promise.resolve(
        new Response(encodeWire({ ok: false, error: { code: 'auth', message: 'Expired' } }), {
          status: 401,
        }),
      ),
    ) as unknown as typeof fetch;

    const relay = new RelayBackgroundBackend({ storage, fetch: mockFetch });
    await relay.saveAuth({
      relayUrl: 'https://relay.example',
      token: 'a'.repeat(48),
      login: 'ryan',
      browserId: 'b'.repeat(32),
    });
    const selector = new BackendSelector({ version: '0.5.0', native, relay });

    const wire = toBase64(encodeWire({ op: 'fetch', args: [] }));
    await selector.gitOp('nb-1', wire);
    expect(await relay.readAuth()).toBeNull();
  });
});
