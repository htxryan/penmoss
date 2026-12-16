/**
 * WebExtension native messaging host protocol and dispatcher for `penmoss native-host`
 * (PEN-256 T3, A1909).
 *
 * Speaks Chrome and Firefox's standard native messaging wire format: 4-byte unsigned little-endian
 * length prefix followed by UTF-8 JSON bytes. Because browsers cap host → extension messages at
 * 1 MiB, any response whose JSON exceeds `NATIVE_CHUNK_LIMIT` bytes is automatically split into
 * base64 chunks (`{ id, chunkIndex, chunkTotal, chunk }`) and reassembled by the extension.
 *
 * Operations:
 * - `hello`: app version, whether Penmoss Mac is running, and configured notebooks;
 * - `git.op`: wire-encoded transport op on a `~/.penmoss` clone under `lockNotebook`;
 * - `writer`: per-browser writer secret and record (so each browser commits as its own writer);
 * - `clip.picture`: picture fetch checked by `@penmoss/core/clip-guard`;
 * - `open`: opens a validated `penmoss://note/<id>` or `penmoss://capture` deep link;
 * - `analytics`: records usage events in local `~/.penmoss` analytics as `client: 'extension'`.
 */
import { isShortNoteRef } from '@penmoss/core/note-ref';

/** Outgoing JSON frame limit (bytes), leaving generous headroom below the 1 MiB browser cap. */
export const NATIVE_CHUNK_LIMIT = 700_000;
/** Incoming request frame cap (bytes) to protect against malformed length prefixes. */
const MAX_INCOMING_BYTES = 32 * 1024 * 1024;

const NOTE_ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/i;

export interface NativeHostNotebook {
  readonly localId: string;
  readonly notebookId: string;
  readonly name: string;
  readonly create: boolean;
  readonly remote: string;
  readonly repository: string;
  readonly host: string;
  readonly branch: string;
  readonly dir: string;
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
  readonly sign: boolean;
  readonly author: null;
  readonly hasToken: boolean;
  readonly filterIgnored: boolean;
}

export interface NativeHostHandler {
  hello(): Promise<{
    readonly version: string;
    readonly appRunning: boolean;
    readonly notebooks: readonly NativeHostNotebook[];
  }>;
  gitOp(localId: string, wireBase64: string): Promise<{ readonly wire: string }>;
  writer(
    localId: string,
    browserId: string,
    call: Record<string, unknown>,
  ): Promise<{
    readonly ok: boolean;
    readonly value?: unknown;
    readonly error?: { readonly code: string; readonly message: string };
  }>;
  clipPicture(
    url: string,
  ): Promise<
    | { readonly ok: true; readonly base64: string }
    | { readonly ok: false; readonly reason: string; readonly status?: number }
  >;
  open(target: string): Promise<{ readonly opened: boolean }>;
  analytics(call: Record<string, unknown>): Promise<unknown>;
}

interface NativeHostRequest {
  readonly id: string | number;
  readonly op: string;
  readonly params?: Record<string, unknown>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Encodes one JSON-serialisable object as a length-prefixed native messaging frame. */
export function encodeNativeFrame(payload: unknown): Uint8Array {
  const jsonBytes = encoder.encode(JSON.stringify(payload));
  const frame = new Uint8Array(4 + jsonBytes.byteLength);
  new DataView(frame.buffer).setUint32(0, jsonBytes.byteLength, true);
  frame.set(jsonBytes, 4);
  return frame;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Encodes a response for `id` into one or more length-prefixed frames, chunking into base64
 * slices whenever the direct JSON payload exceeds `maxFrameBytes`.
 */
export function encodeNativeResponseFrames(
  id: string | number,
  body: Record<string, unknown>,
  maxFrameBytes = NATIVE_CHUNK_LIMIT,
): Uint8Array[] {
  const direct = { id, ...body };
  const directJson = encoder.encode(JSON.stringify(direct));
  if (directJson.byteLength <= maxFrameBytes) {
    const frame = new Uint8Array(4 + directJson.byteLength);
    new DataView(frame.buffer).setUint32(0, directJson.byteLength, true);
    frame.set(directJson, 4);
    return [frame];
  }
  const encodedBody = bytesToBase64(encoder.encode(JSON.stringify(body)));
  // Reserve 256 bytes for `{ id, chunkIndex, chunkTotal, chunk: "" }` envelope overhead.
  const sliceSize = Math.max(1024, maxFrameBytes - 256);
  const chunkTotal = Math.ceil(encodedBody.length / sliceSize);
  const frames: Uint8Array[] = [];
  for (let chunkIndex = 0; chunkIndex < chunkTotal; chunkIndex += 1) {
    const chunk = encodedBody.slice(chunkIndex * sliceSize, (chunkIndex + 1) * sliceSize);
    frames.push(encodeNativeFrame({ id, chunkIndex, chunkTotal, chunk }));
  }
  return frames;
}

/** Reads length-prefixed UTF-8 JSON messages from an arbitrary stream of byte chunks. */
export async function* decodeNativeFrames(
  chunks: AsyncIterable<Uint8Array>,
): AsyncIterable<unknown> {
  const pending: Uint8Array[] = [];
  let totalBytes = 0;

  const take = (count: number): Uint8Array => {
    const out = new Uint8Array(count);
    let offset = 0;
    while (offset < count) {
      const head = pending[0]!;
      const need = count - offset;
      if (head.byteLength <= need) {
        out.set(head, offset);
        offset += head.byteLength;
        pending.shift();
      } else {
        out.set(head.subarray(0, need), offset);
        pending[0] = head.subarray(need);
        offset += need;
      }
    }
    totalBytes -= count;
    return out;
  };

  let expectedLength: number | null = null;
  for await (const incoming of chunks) {
    if (incoming.byteLength === 0) continue;
    pending.push(incoming);
    totalBytes += incoming.byteLength;

    for (;;) {
      if (expectedLength === null) {
        if (totalBytes < 4) break;
        const header = take(4);
        const length = new DataView(header.buffer, header.byteOffset, 4).getUint32(0, true);
        if (length === 0 || length > MAX_INCOMING_BYTES) {
          throw new Error(`Invalid native messaging frame length: ${length}`);
        }
        expectedLength = length;
      }
      if (totalBytes < expectedLength) break;
      const bodyBytes = take(expectedLength);
      expectedLength = null;
      yield JSON.parse(decoder.decode(bodyBytes)) as unknown;
    }
  }
}

/** Validates an `open` deep-link target (`penmoss://note/<id>` or `penmoss://capture`). */
export function isSafePenmossDeepLink(target: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (url.protocol !== 'penmoss:') return false;
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'capture' && parts.length === 0) return true;
  if (url.hostname === 'note' && parts.length === 1) {
    try {
      const id = decodeURIComponent(parts[0]!);
      return NOTE_ULID.test(id) || isShortNoteRef(id);
    } catch {
      return false;
    }
  }
  return false;
}

/** Dispatches one parsed native messaging request to `handler`. */
async function dispatchNativeHostRequest(
  raw: unknown,
  handler: NativeHostHandler,
): Promise<{ readonly id: string | number; readonly body: Record<string, unknown> } | null> {
  if (!raw || typeof raw !== 'object') return null;
  const req = raw as Partial<NativeHostRequest>;
  const id = typeof req.id === 'string' || typeof req.id === 'number' ? req.id : null;
  if (id === null) return null;
  const op = typeof req.op === 'string' ? req.op : '';
  const params = req.params && typeof req.params === 'object' ? req.params : {};

  try {
    switch (op) {
      case 'hello': {
        const result = await handler.hello();
        return { id, body: { ok: true, result } };
      }
      case 'git.op': {
        const localId = typeof params['localId'] === 'string' ? params['localId'] : '';
        const wire = typeof params['wire'] === 'string' ? params['wire'] : '';
        if (!localId || !wire) {
          return {
            id,
            body: {
              ok: false,
              error: { code: 'invalid_request', message: 'Missing localId or wire.' },
            },
          };
        }
        const result = await handler.gitOp(localId, wire);
        return { id, body: { ok: true, result } };
      }
      case 'writer': {
        const localId = typeof params['localId'] === 'string' ? params['localId'] : '';
        const browserId = typeof params['browserId'] === 'string' ? params['browserId'] : '';
        const call = params['call'];
        if (!localId || !browserId || !call || typeof call !== 'object') {
          return {
            id,
            body: {
              ok: false,
              error: { code: 'invalid_request', message: 'Invalid writer call.' },
            },
          };
        }
        const result = await handler.writer(localId, browserId, call as Record<string, unknown>);
        return { id, body: { ok: true, result } };
      }
      case 'clip.picture': {
        const url = typeof params['url'] === 'string' ? params['url'] : '';
        if (!url) {
          return {
            id,
            body: { ok: false, error: { code: 'invalid_request', message: 'Missing url.' } },
          };
        }
        const result = await handler.clipPicture(url);
        return { id, body: { ok: true, result } };
      }
      case 'open': {
        const target = typeof params['target'] === 'string' ? params['target'] : '';
        if (!isSafePenmossDeepLink(target)) {
          return {
            id,
            body: {
              ok: false,
              error: { code: 'invalid_request', message: 'Unsupported penmoss:// target.' },
            },
          };
        }
        const result = await handler.open(target);
        return { id, body: { ok: true, result } };
      }
      case 'analytics': {
        const call = params['call'];
        if (!call || typeof call !== 'object') {
          return {
            id,
            body: {
              ok: false,
              error: { code: 'invalid_request', message: 'Missing analytics call.' },
            },
          };
        }
        const result = await handler.analytics(call as Record<string, unknown>);
        return { id, body: { ok: true, result } };
      }
      default:
        return {
          id,
          body: { ok: false, error: { code: 'unknown_op', message: `Unknown operation: ${op}` } },
        };
    }
  } catch (error) {
    return {
      id,
      body: {
        ok: false,
        error: {
          code: 'internal',
          message: error instanceof Error ? error.message : String(error),
        },
      },
    };
  }
}

/** Runs the native messaging request/response loop until stdin closes. */
export async function serveNativeHost(options: {
  readonly input: AsyncIterable<Uint8Array>;
  readonly write: (frame: Uint8Array) => Promise<void> | void;
  readonly handler: NativeHostHandler;
  readonly maxFrameBytes?: number;
}): Promise<void> {
  const maxBytes = options.maxFrameBytes ?? NATIVE_CHUNK_LIMIT;
  for await (const raw of decodeNativeFrames(options.input)) {
    const answered = await dispatchNativeHostRequest(raw, options.handler);
    if (!answered) continue;
    const frames = encodeNativeResponseFrames(answered.id, answered.body, maxBytes);
    for (const frame of frames) {
      await options.write(frame);
    }
  }
}
