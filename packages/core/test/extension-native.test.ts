/**
 * Shared WebExtension native messaging protocol tests (PEN-407, A1909).
 * Runs in both Node and Cloudflare workerd (`vitest.workers.config.ts`).
 */
import { describe, expect, it, vi } from 'vitest';
import { ulid } from '../src/ids';
import {
  decodeNativeFrames,
  dispatchNativeHostRequest,
  encodeNativeFrame,
  encodeNativeResponseFrames,
  isNativeChunkFrame,
  isSafePenmossDeepLink,
  NATIVE_CHUNK_LIMIT,
  NATIVE_OPS,
  NativeChunkAssembler,
  serveNativeHost,
  type NativeHostHandler,
  type NativeHostResponseChunk,
} from '../src/extension/native';

function makeHandler(): NativeHostHandler<{ readonly localId: string }, { readonly ok: boolean }> {
  return {
    hello: vi.fn(() =>
      Promise.resolve({ version: '1.2.3', appRunning: true, notebooks: [{ localId: 'nb-1' }] }),
    ),
    gitOp: vi.fn((localId, wire) => Promise.resolve({ wire: `${localId}:${wire}` })),
    writer: vi.fn(() => Promise.resolve({ ok: true })),
    clipPicture: vi.fn((url) => Promise.resolve({ ok: true as const, base64: `img:${url}` })),
    open: vi.fn(() => Promise.resolve({ opened: true })),
    analytics: vi.fn((call: Record<string, unknown>) => Promise.resolve({ recorded: call })),
  };
}

describe('native messaging protocol (@penmoss/core/extension/native)', () => {
  it('lists every native operation supported by the dispatcher', () => {
    expect(NATIVE_OPS).toEqual(['hello', 'git.op', 'writer', 'clip.picture', 'open', 'analytics']);
  });

  it('encodes, decodes across arbitrary byte boundaries, and reassembles chunked responses', async () => {
    const big = 'A'.repeat(4000);
    const frames = encodeNativeResponseFrames('req-1', { ok: true, result: { data: big } }, 1500);
    expect(frames.length).toBeGreaterThan(2);
    for (const frame of frames) {
      expect(frame.byteLength - 4).toBeLessThanOrEqual(1500);
    }

    const totalLen = frames.reduce((sum, f) => sum + f.byteLength, 0);
    const joined = new Uint8Array(totalLen);
    let offset = 0;
    for (const frame of frames) {
      joined.set(frame, offset);
      offset += frame.byteLength;
    }

    const decoded: Record<string, unknown>[] = [];
    for await (const msg of decodeNativeFrames(
      (async function* () {
        await Promise.resolve();
        // Yield 13-byte slices to split both 4-byte length prefixes and JSON payloads.
        for (let i = 0; i < joined.byteLength; i += 13) {
          yield joined.subarray(i, Math.min(i + 13, joined.byteLength));
        }
      })(),
    )) {
      decoded.push(msg as Record<string, unknown>);
    }

    expect(decoded).toHaveLength(frames.length);
    const assembler = new NativeChunkAssembler();
    let reassembled: Record<string, unknown> | null = null;
    for (const msg of decoded) {
      expect(isNativeChunkFrame(msg)).toBe(true);
      reassembled = assembler.push(msg as unknown as NativeHostResponseChunk);
    }
    expect(reassembled).toEqual({ ok: true, result: { data: big } });
  });

  it('rejects malformed frame lengths and invalid chunk headers', async () => {
    const zeroLen = new Uint8Array(4);
    const received: unknown[] = [];
    await expect(async () => {
      for await (const item of decodeNativeFrames(
        (async function* () {
          await Promise.resolve();
          yield zeroLen;
        })(),
      )) {
        received.push(item);
      }
    }).rejects.toThrow(/Invalid native messaging frame length/);
    expect(received).toEqual([]);

    const assembler = new NativeChunkAssembler();
    expect(() => assembler.push({ id: 1, chunkIndex: 2, chunkTotal: 2, chunk: '' })).toThrow(
      /Invalid native chunk header/,
    );
  });

  it('validates penmoss:// deep links strictly', () => {
    expect(isSafePenmossDeepLink(`penmoss://note/${ulid(1_765_700_000_000)}`)).toBe(true);
    expect(isSafePenmossDeepLink('penmoss://note/K7QD-9HTF2CXA')).toBe(true);
    expect(isSafePenmossDeepLink('penmoss://capture')).toBe(true);
    expect(isSafePenmossDeepLink('https://example.com')).toBe(false);
    expect(isSafePenmossDeepLink('penmoss://note/../../etc/passwd')).toBe(false);
  });

  it('dispatches valid operations and returns structured errors for invalid requests', async () => {
    const handler = makeHandler();
    expect(await dispatchNativeHostRequest(null, handler)).toBeNull();
    expect(await dispatchNativeHostRequest({ op: 'hello' }, handler)).toBeNull();

    const hello = await dispatchNativeHostRequest({ id: 1, op: 'hello' }, handler);
    expect(hello).toEqual({
      id: 1,
      body: {
        ok: true,
        result: { version: '1.2.3', appRunning: true, notebooks: [{ localId: 'nb-1' }] },
      },
    });

    const badGit = await dispatchNativeHostRequest({ id: 2, op: 'git.op', params: {} }, handler);
    expect(badGit?.body).toMatchObject({ ok: false, error: { code: 'invalid_request' } });

    const badOpen = await dispatchNativeHostRequest(
      { id: 3, op: 'open', params: { target: 'https://evil.example' } },
      handler,
    );
    expect(badOpen?.body).toMatchObject({ ok: false, error: { code: 'invalid_request' } });

    const unknown = await dispatchNativeHostRequest({ id: 4, op: 'nope' }, handler);
    expect(unknown?.body).toMatchObject({ ok: false, error: { code: 'unknown_op' } });
  });

  it('serves a request/response stream over serveNativeHost', async () => {
    const handler = makeHandler();
    const out: Uint8Array[] = [];
    const reqFrames = [
      encodeNativeFrame({ id: 10, op: 'hello' }),
      encodeNativeFrame({ id: 11, op: 'git.op', params: { localId: 'nb-1', wire: 'abc' } }),
    ];
    await serveNativeHost({
      input: (async function* () {
        await Promise.resolve();
        yield* reqFrames;
      })(),
      write: (frame) => {
        out.push(frame);
      },
      handler,
      maxFrameBytes: NATIVE_CHUNK_LIMIT,
    });
    const replies: unknown[] = [];
    for await (const msg of decodeNativeFrames(
      (async function* () {
        await Promise.resolve();
        yield* out;
      })(),
    )) {
      replies.push(msg);
    }
    expect(replies).toEqual([
      {
        id: 10,
        ok: true,
        result: { version: '1.2.3', appRunning: true, notebooks: [{ localId: 'nb-1' }] },
      },
      { id: 11, ok: true, result: { wire: 'nb-1:abc' } },
    ]);
  });
});
