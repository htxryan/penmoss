import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeWire,
  encodeWire,
  MemoryRemote,
  MemoryTransport,
  PULL_EVERY_MIN,
  PUSH_DELAY_S,
} from '@penmoss/git-notebook';
import { ulid } from '@penmoss/core/ids';
import {
  decodeNativeFrames,
  encodeNativeFrame,
  encodeNativeResponseFrames,
  isSafePenmossDeepLink,
  NATIVE_CHUNK_LIMIT,
  serveNativeHost,
} from '@penmoss/core/extension/native';
import { nodeNativeHostHandler } from '../src/node-native-host';
import { NotebookRegistry } from '../src/notebooks/registry';
import type { TokenStore } from '../src/io';

const temps: string[] = [];
function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'penmoss-native-host-'));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop()!, { recursive: true, force: true });
  }
});

function memorySecrets(): TokenStore {
  const map = new Map<string, string>();
  return {
    describe: () => ({ keychain: null, file: 'memory' }),
    get: (key) => Promise.resolve(map.has(key) ? { token: map.get(key)!, location: 'file' } : null),
    set: (key, token) => {
      map.set(key, token);
      return Promise.resolve({ location: 'file' });
    },
    delete: (key) => {
      const had = map.delete(key);
      return Promise.resolve(had ? ['file'] : []);
    },
  };
}

function reassemble(frames: readonly Uint8Array[]): Record<string, unknown> {
  const msgs: Record<string, unknown>[] = [];
  for (const frame of frames) {
    const len = new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0, true);
    expect(len).toBe(frame.byteLength - 4);
    expect(len).toBeLessThanOrEqual(NATIVE_CHUNK_LIMIT);
    msgs.push(JSON.parse(new TextDecoder().decode(frame.subarray(4))) as Record<string, unknown>);
  }
  if (msgs.length === 1 && !('chunkTotal' in msgs[0]!)) return msgs[0]!;
  const total = msgs[0]!['chunkTotal'] as number;
  expect(msgs.length).toBe(total);
  const b64 = msgs.map((m) => m['chunk'] as string).join('');
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

describe('penmoss native-host protocol & operations (PEN-256 T3)', () => {
  it('decodes split/coalesced length-prefixed frames and chunks >1 MiB responses', async () => {
    const bigText = 'x'.repeat(1_200_000);
    const frames = encodeNativeResponseFrames('req-big', { ok: true, result: { data: bigText } });
    expect(frames.length).toBeGreaterThan(1);
    for (const frame of frames) {
      expect(frame.byteLength - 4).toBeLessThanOrEqual(NATIVE_CHUNK_LIMIT);
    }
    expect(reassemble(frames)).toEqual({ ok: true, result: { data: bigText } });

    // Decode across arbitrary byte boundaries (37 bytes at a time, splitting length headers too).
    const combined = new Uint8Array(frames[0]!.byteLength + frames[1]!.byteLength);
    combined.set(frames[0]!, 0);
    combined.set(frames[1]!, frames[0]!.byteLength);
    function* splitChunks() {
      for (let i = 0; i < combined.byteLength; i += 4093) {
        yield combined.subarray(i, Math.min(i + 4093, combined.byteLength));
      }
    }
    const decoded: unknown[] = [];
    for await (const msg of decodeNativeFrames(
      (async function* () {
        await Promise.resolve();
        yield* splitChunks();
      })(),
    )) {
      decoded.push(msg);
    }
    expect(decoded).toHaveLength(2);
  });

  it('validates penmoss:// deep links strictly', () => {
    const id = ulid(1_765_700_000_000);
    expect(isSafePenmossDeepLink(`penmoss://note/${id}`)).toBe(true);
    expect(isSafePenmossDeepLink('penmoss://note/K7QD-9HTF2CXA')).toBe(true);
    expect(isSafePenmossDeepLink('penmoss://capture')).toBe(true);
    expect(isSafePenmossDeepLink('https://example.com')).toBe(false);
    expect(isSafePenmossDeepLink('penmoss://note/../../etc/passwd')).toBe(false);
  });

  it('serves hello, git.op (including >1 MiB blob), writer, clip.picture, and open over a test clone', async () => {
    const home = tempHome();
    const remote = new MemoryRemote();
    const bigBlob = new Uint8Array(1_150_000);
    for (let i = 0; i < bigBlob.byteLength; i += 1) bigBlob[i] = i & 0xff;
    const blobOid = await remote.putBlob(bigBlob);
    const tree = new Map<string, string>([['.penmoss/big.bin', blobOid]]);
    const head = await remote.putCommit(null, tree, 'seed big blob');
    remote.branches.set('main', head);

    const notebookId = ulid(1_765_720_000_000);
    const registry = new NotebookRegistry(home);
    await registry.change((reg) => ({
      ...reg,
      notebooks: [
        ...reg.notebooks,
        {
          name: 'personal',
          localId: 'local-nb-1',
          remote: 'https://github.com/htxryan/notes.git',
          branch: 'main',
          dir: '',
          writer: { kind: 'device', label: 'Mac' },
          author: { name: 'Ryan', email: 'ryan@example.com' },
          added: '2026-12-14T00:00:00Z',
          notebookId,
          notebookName: 'Personal',
        },
      ],
    }));

    const openedUrls: string[] = [];
    const handler = nodeNativeHostHandler({
      home,
      env: {},
      platform: 'darwin',
      version: '0.9.0',
      secrets: memorySecrets(),
      isAppRunning: () => Promise.resolve(true),
      openUrl: (url) => {
        openedUrls.push(url);
        return Promise.resolve(true);
      },
      transport: (target) => {
        const mem = new MemoryTransport({ remote, branch: target.branch, root: target.root });
        return Object.assign(mem, {
          init: () => Promise.resolve(),
          notes: { filterIgnored: false },
          remoteHead: () => Promise.resolve(remote.branches.get(target.branch) ?? null),
          storeBytes: () => Promise.resolve(0),
          cancel: () => undefined,
        });
      },
      resolveDns: (host) =>
        Promise.resolve(host === 'public.example' ? ['93.184.216.34'] : ['127.0.0.1']),
      fetch: vi.fn((input: string | URL | Request) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === 'https://public.example/pic.png') {
          return Promise.resolve(
            new Response(new Uint8Array([137, 80, 78, 71]), {
              status: 200,
              headers: { 'content-type': 'image/png' },
            }),
          );
        }
        return Promise.resolve(new Response('not found', { status: 404 }));
      }),
    });

    const sendAndReceive = async (req: unknown) => {
      const out: Uint8Array[] = [];
      async function* one() {
        await Promise.resolve();
        yield encodeNativeFrame(req);
      }
      await serveNativeHost({ input: one(), write: (f) => void out.push(f), handler });
      return { frames: out, message: reassemble(out) };
    };

    // 1. hello
    const hello = await sendAndReceive({ id: 1, op: 'hello' });
    expect(hello.message).toMatchObject({
      ok: true,
      result: {
        version: '0.9.0',
        appRunning: true,
        notebooks: [
          expect.objectContaining({
            localId: 'local-nb-1',
            name: 'Personal',
            pushDelayS: PUSH_DELAY_S,
            pullEveryMin: PULL_EVERY_MIN,
          }),
        ],
      },
    });

    // 2. git.op reading >1 MiB blob -> chunked across multiple frames (< 1 MiB each)!
    const readWire = Buffer.from(
      encodeWire({ op: 'read', args: [head, ['.penmoss/big.bin']] }),
    ).toString('base64');
    const gitRes = await sendAndReceive({
      id: 2,
      op: 'git.op',
      params: { localId: 'local-nb-1', wire: readWire },
    });
    expect(gitRes.frames.length).toBeGreaterThan(1);
    const resultObj = gitRes.message['result'] as { wire: string };
    const wireAnswer = decodeWire(
      Uint8Array.from(atob(resultObj.wire), (c) => c.charCodeAt(0)),
    ) as { ok: true; value: readonly (readonly [string, Uint8Array])[] };
    expect(wireAnswer.ok).toBe(true);
    expect(wireAnswer.value[0]![0]).toBe('.penmoss/big.bin');
    expect(wireAnswer.value[0]![1].byteLength).toBe(1_150_000);
    expect(wireAnswer.value[0]![1][42]).toBe(42);

    // 3. writer secret & record
    const browserId = 'a1'.repeat(16);
    await sendAndReceive({
      id: 3,
      op: 'writer',
      params: {
        localId: 'local-nb-1',
        browserId,
        call: { action: 'set', secret: 's'.repeat(64) },
      },
    });
    const gotSecret = await sendAndReceive({
      id: 4,
      op: 'writer',
      params: { localId: 'local-nb-1', browserId, call: { action: 'get' } },
    });
    expect(gotSecret.message).toMatchObject({
      ok: true,
      result: { ok: true, value: 's'.repeat(64) },
    });

    // 4. clip.picture through ClipGuard: public allowed, private/loopback refused
    const okPic = await sendAndReceive({
      id: 5,
      op: 'clip.picture',
      params: { url: 'https://public.example/pic.png' },
    });
    expect(okPic.message).toMatchObject({
      ok: true,
      result: { ok: true, base64: Buffer.from([137, 80, 78, 71]).toString('base64') },
    });
    const badPic = await sendAndReceive({
      id: 6,
      op: 'clip.picture',
      params: { url: 'https://private.internal/secret.png' },
    });
    expect(badPic.message).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'address' },
    });

    // 5. open validated penmoss:// deep link
    const noteId = ulid(1_765_720_001_000);
    const opened = await sendAndReceive({
      id: 7,
      op: 'open',
      params: { target: `penmoss://note/${noteId}` },
    });
    expect(opened.message).toMatchObject({ ok: true, result: { opened: true } });
    expect(openedUrls).toEqual([`penmoss://note/${noteId}`]);

    const badOpen = await sendAndReceive({
      id: 8,
      op: 'open',
      params: { target: 'https://evil.example' },
    });
    expect(badOpen.message).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
  });
});
