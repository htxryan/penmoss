import { describe, expect, it } from 'vitest';
import {
  decodeNativeFrames,
  encodeNativeFrame,
  serveNativeHost,
  type NativeHostHandler,
} from '@penmoss/core/extension/native';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import { detectMacWriterLabel, NativeBackendClient, type NativePort } from '../src/native-backend';

describe('extension native messaging client (PEN-256 T3)', () => {
  it('names each browser on this Mac for git commit writers', () => {
    expect(
      detectMacWriterLabel(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36',
      ),
    ).toBe('Chrome on this Mac');
    expect(
      detectMacWriterLabel(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/142.0.0.0 Edg/142.0.0.0',
      ),
    ).toBe('Edge on this Mac');
    expect(
      detectMacWriterLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Firefox/132.0'),
    ).toBe('Firefox on this Mac');
  });

  it('reassembles chunked >1 MiB responses and fails cleanly on disconnect', async () => {
    const msgListeners = new Set<(m: unknown) => void>();
    const discListeners = new Set<() => void>();

    const port: NativePort = {
      postMessage(raw: unknown) {
        const req = raw as { id: number; op: string };
        if (req.op === 'git.op') {
          const payload = JSON.stringify({ ok: true, result: { wire: 'hello-big-wire-data' } });
          const b64 = btoa(payload);
          const mid = Math.floor(b64.length / 2);
          queueMicrotask(() => {
            for (const l of msgListeners) {
              l({ id: req.id, chunkIndex: 0, chunkTotal: 2, chunk: b64.slice(0, mid) });
              l({ id: req.id, chunkIndex: 1, chunkTotal: 2, chunk: b64.slice(mid) });
            }
          });
          return;
        }
        if (req.op === 'hello') {
          queueMicrotask(() => {
            for (const l of discListeners) l();
          });
        }
      },
      disconnect() {
        for (const l of discListeners) l();
      },
      onMessage: { addListener: (l) => void msgListeners.add(l) },
      onDisconnect: { addListener: (l) => void discListeners.add(l) },
    };

    let disconnected = 0;
    const client = new NativeBackendClient(
      () => port,
      () => {
        disconnected += 1;
      },
    );

    const answer = await client.gitOp('nb-1', 'wire-req');
    expect(answer).toEqual({ wire: 'hello-big-wire-data' });

    await expect(client.hello()).rejects.toThrow(/Disconnected/);
    expect(disconnected).toBe(1);
  });

  it('round-trips direct and chunked frames produced by serveNativeHost (PEN-407)', async () => {
    const msgListeners = new Set<(m: unknown) => void>();
    const discListeners = new Set<() => void>();
    const bigWire = 'w'.repeat(4096);

    const hostHandler: NativeHostHandler<GitNotebookInfo, GitAnswer<unknown>> = {
      hello: () => Promise.resolve({ version: '2.0.0', appRunning: true, notebooks: [] }),
      gitOp: (_localId, wire) => Promise.resolve({ wire: `${wire}:${bigWire}` }),
      writer: () => Promise.resolve({ ok: true, value: 'secret-ok' }),
      clipPicture: (url) => Promise.resolve({ ok: true, base64: `b64:${url}` }),
      open: () => Promise.resolve({ opened: true }),
      analytics: (call) => Promise.resolve({ echoed: call }),
    };

    // Bridge NativePort <-> serveNativeHost using the real length-prefixed wire encoder/decoder
    // and a 1500-byte frame cap so git.op responses exercise multi-chunk reassembly end to end.
    const port: NativePort = {
      postMessage(raw: unknown) {
        const frame = encodeNativeFrame(raw);
        const replyFrames: Uint8Array[] = [];
        void serveNativeHost({
          input: (async function* () {
            await Promise.resolve();
            yield frame;
          })(),
          write: (outFrame) => {
            replyFrames.push(outFrame);
          },
          handler: hostHandler,
          maxFrameBytes: 1500,
        }).then(async () => {
          for await (const decoded of decodeNativeFrames(
            (async function* () {
              await Promise.resolve();
              yield* replyFrames;
            })(),
          )) {
            for (const l of msgListeners) l(decoded);
          }
        });
      },
      disconnect() {
        for (const l of discListeners) l();
      },
      onMessage: { addListener: (l) => void msgListeners.add(l) },
      onDisconnect: { addListener: (l) => void discListeners.add(l) },
    };

    const client = new NativeBackendClient(() => port);
    expect(await client.hello()).toEqual({ version: '2.0.0', appRunning: true, notebooks: [] });
    expect(await client.gitOp('nb-1', 'req')).toEqual({ wire: `req:${bigWire}` });
    expect(await client.writer('nb-1', '0123456789abcdef', { action: 'get' })).toEqual({
      ok: true,
      value: 'secret-ok',
    });
    expect(await client.clipPicture('https://example.com/a.png')).toEqual({
      ok: true,
      base64: 'b64:https://example.com/a.png',
    });
    expect(await client.open('penmoss://capture')).toEqual({ opened: true });
    expect(await client.analytics({ kind: 'ping' })).toEqual({ echoed: { kind: 'ping' } });
    client.disconnect();
  });
});
