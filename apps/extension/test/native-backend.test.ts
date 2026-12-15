import { describe, expect, it } from 'vitest';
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
});
