/**
 * WebExtension native messaging wire protocol shared by `penmoss native-host` (`@penmoss/cli`)
 * and the browser extension (`@penmoss/extension`) (PEN-256 T3, PEN-407, A1909).
 *
 * Speaks Chrome and Firefox's standard native messaging wire format: 4-byte unsigned little-endian
 * length prefix followed by UTF-8 JSON bytes. Because browsers cap host → extension messages at
 * 1 MiB, any response whose JSON exceeds `NATIVE_CHUNK_LIMIT` bytes is split into base64 chunks
 * (`{ id, chunkIndex, chunkTotal, chunk }`) and reassembled by `NativeChunkAssembler`.
 */
import { fromBase64, toBase64 } from '../base64';
import { parseDeepLinkUrl } from '../penmoss-links';

/** Outgoing JSON frame limit (bytes), leaving generous headroom below the 1 MiB browser cap. */
export const NATIVE_CHUNK_LIMIT = 700_000;
/** Incoming request frame cap (bytes) to protect against malformed length prefixes. */
const MAX_INCOMING_BYTES = 32 * 1024 * 1024;

/** Every operation supported by the native messaging host. */
export const NATIVE_OPS = [
  'hello',
  'git.op',
  'writer',
  'clip.picture',
  'open',
  'analytics',
] as const;

export type NativeOp = (typeof NATIVE_OPS)[number];

export interface NativeHostRequest {
  readonly id: string | number;
  readonly op: NativeOp;
  readonly params?: Record<string, unknown>;
}

export interface NativeHostResponseChunk {
  readonly id: string | number;
  readonly chunkIndex: number;
  readonly chunkTotal: number;
  readonly chunk: string;
}

export interface NativeHostHello<TNotebook = unknown> {
  readonly version: string;
  readonly appRunning: boolean;
  readonly notebooks: readonly TNotebook[];
}

export type NativeClipPictureResult =
  | { readonly ok: true; readonly base64: string }
  | { readonly ok: false; readonly reason: string; readonly status?: number };

export interface NativeHostHandler<TNotebook = unknown, TWriterAnswer = unknown> {
  hello(): Promise<NativeHostHello<TNotebook>>;
  gitOp(localId: string, wireBase64: string): Promise<{ readonly wire: string }>;
  writer(localId: string, browserId: string, call: Record<string, unknown>): Promise<TWriterAnswer>;
  clipPicture(url: string): Promise<NativeClipPictureResult>;
  open(target: string): Promise<{ readonly opened: boolean }>;
  analytics(call: Record<string, unknown>): Promise<unknown>;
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
  const encodedBody = toBase64(encoder.encode(JSON.stringify(body)));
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

/** Whether a decoded native messaging object is one slice of a chunked response. */
export function isNativeChunkFrame(
  raw: Record<string, unknown>,
): raw is Record<string, unknown> & NativeHostResponseChunk {
  return (
    (typeof raw['id'] === 'string' || typeof raw['id'] === 'number') &&
    typeof raw['chunkTotal'] === 'number' &&
    typeof raw['chunkIndex'] === 'number' &&
    typeof raw['chunk'] === 'string'
  );
}

/**
 * Reassembles chunked host → extension responses (`{ id, chunkIndex, chunkTotal, chunk }`) back
 * into the decoded JSON body once every chunk for a request ID has arrived.
 */
export class NativeChunkAssembler {
  private readonly buffers = new Map<string | number, (string | undefined)[]>();

  /**
   * Feeds one chunk frame. Returns the decoded response object once all chunks for `frame.id`
   * have arrived, or `null` while more chunks are still pending.
   */
  push(frame: NativeHostResponseChunk): Record<string, unknown> | null {
    const { id, chunkIndex, chunkTotal, chunk } = frame;
    if (
      !Number.isInteger(chunkTotal) ||
      chunkTotal <= 0 ||
      !Number.isInteger(chunkIndex) ||
      chunkIndex < 0 ||
      chunkIndex >= chunkTotal
    ) {
      this.buffers.delete(id);
      throw new Error(`Invalid native chunk header (${chunkIndex}/${chunkTotal}).`);
    }
    let parts = this.buffers.get(id);
    if (!parts || parts.length !== chunkTotal) {
      parts = new Array<string | undefined>(chunkTotal).fill(undefined);
      this.buffers.set(id, parts);
    }
    parts[chunkIndex] = chunk;
    if (!parts.every((part) => typeof part === 'string')) return null;
    this.buffers.delete(id);
    return JSON.parse(decoder.decode(fromBase64(parts.join('')))) as Record<string, unknown>;
  }

  /** Drops any partial chunks buffered for `id` (e.g. on timeout). */
  delete(id: string | number): void {
    this.buffers.delete(id);
  }

  /** Drops all partial buffers (e.g. on port disconnect). */
  clear(): void {
    this.buffers.clear();
  }
}

/** Validates an `open` deep-link target (`penmoss://note/<id>` or `penmoss://capture`). */
export function isSafePenmossDeepLink(target: string): boolean {
  return target.startsWith('penmoss://') && parseDeepLinkUrl(target) !== null;
}

/** Dispatches one parsed native messaging request to `handler`. */
export async function dispatchNativeHostRequest<TNotebook = unknown, TWriterAnswer = unknown>(
  raw: unknown,
  handler: NativeHostHandler<TNotebook, TWriterAnswer>,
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
export async function serveNativeHost<TNotebook = unknown, TWriterAnswer = unknown>(options: {
  readonly input: AsyncIterable<Uint8Array>;
  readonly write: (frame: Uint8Array) => Promise<void> | void;
  readonly handler: NativeHostHandler<TNotebook, TWriterAnswer>;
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
