/**
 * Mac native messaging backend client for the Penmoss browser extension (PEN-256 T3, A1909).
 *
 * Talks to `app.penmoss.mac` (`penmoss native-host`) over `runtime.connectNative`, correlates
 * request IDs, reassembles chunked >1 MiB responses (`{ id, chunkIndex, chunkTotal, chunk }`),
 * and reports clean disconnect errors so the extension can fail over to the owner's relay.
 */
import { NATIVE_HOST_NAME } from '@penmoss/core/extension';
import type { ExtensionGitNotebookInfo } from './relay-backend';

export interface NativePort {
  postMessage(message: unknown): void;
  disconnect(): void;
  readonly onMessage: {
    addListener(listener: (message: unknown) => void): void;
    removeListener?(listener: (message: unknown) => void): void;
  };
  readonly onDisconnect: {
    addListener(listener: () => void): void;
    removeListener?(listener: () => void): void;
  };
}

export interface NativeHelloResult {
  readonly version: string;
  readonly appRunning: boolean;
  readonly notebooks: readonly ExtensionGitNotebookInfo[];
}

interface PendingCall {
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  chunks?: (string | undefined)[];
  chunkTotal?: number;
}

const REQUEST_TIMEOUT_MS = 30_000;
const HELLO_TIMEOUT_MS = 4_000;

/** Writer label committed when syncing through Penmoss on this Mac (e.g. "Chrome on this Mac"). */
export function detectMacWriterLabel(userAgent = navigator.userAgent): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Brave/.test(userAgent)
      ? 'Brave'
      : /Vivaldi\//.test(userAgent)
        ? 'Vivaldi'
        : /OPR\//.test(userAgent)
          ? 'Opera'
          : /Firefox\//.test(userAgent)
            ? 'Firefox'
            : /Chrome\//.test(userAgent)
              ? 'Chrome'
              : 'Browser';
  return `${browser} on this Mac`;
}

function decodeBase64Json(base64: string): Record<string, unknown> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

export class NativeBackendClient {
  private port: NativePort | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();

  constructor(
    private readonly connect: (hostName: string) => NativePort | null,
    private readonly onDisconnectNotify?: () => void,
  ) {}

  private ensurePort(): NativePort {
    if (this.port) return this.port;
    const port = this.connect(NATIVE_HOST_NAME);
    if (!port) throw new Error('Native messaging unavailable.');
    this.port = port;
    port.onMessage.addListener((raw) => this.handleMessage(raw));
    port.onDisconnect.addListener(() => {
      if (this.port === port) this.port = null;
      this.failAll(new Error('Disconnected from Penmoss on this Mac.'));
      this.onDisconnectNotify?.();
    });
    return port;
  }

  private handleMessage(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Record<string, unknown>;
    const id = typeof msg['id'] === 'number' ? msg['id'] : null;
    if (id === null) return;
    const entry = this.pending.get(id);
    if (!entry) return;

    if (typeof msg['chunkTotal'] === 'number' && typeof msg['chunkIndex'] === 'number') {
      const total = msg['chunkTotal'];
      const index = msg['chunkIndex'];
      const chunk = typeof msg['chunk'] === 'string' ? msg['chunk'] : '';
      entry.chunkTotal ??= total;
      entry.chunks ??= new Array<string | undefined>(total).fill(undefined);
      entry.chunks[index] = chunk;
      const done = entry.chunks.every((part) => typeof part === 'string');
      if (!done) return;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      try {
        entry.resolve(decodeBase64Json(entry.chunks.join('')));
      } catch (error) {
        entry.reject(error instanceof Error ? error : new Error(String(error)));
      }
      return;
    }

    clearTimeout(entry.timer);
    this.pending.delete(id);
    entry.resolve(msg);
  }

  private failAll(error: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  disconnect(): void {
    if (this.port) {
      try {
        this.port.disconnect();
      } catch {
        // Already disconnected.
      }
      this.port = null;
    }
    this.failAll(new Error('Native host disconnected.'));
  }

  private request<T>(
    op: string,
    params: Record<string, unknown> = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    let port: NativePort;
    try {
      port = this.ensurePort();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Penmoss on this Mac timed out on ${op}.`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (body) => {
          if (body['ok'] === true) {
            resolve(body['result'] as T);
          } else {
            const err = body['error'] as { message?: string } | undefined;
            reject(new Error(err?.message ?? `Native host error on ${op}.`));
          }
        },
        reject,
        timer,
      });
      try {
        port.postMessage({ id, op, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        this.port = null;
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  hello(): Promise<NativeHelloResult> {
    return this.request<NativeHelloResult>('hello', {}, HELLO_TIMEOUT_MS);
  }

  gitOp(localId: string, wire: string): Promise<{ readonly wire: string }> {
    return this.request<{ readonly wire: string }>('git.op', { localId, wire });
  }

  writer(
    localId: string,
    browserId: string,
    call: Record<string, unknown>,
  ): Promise<{
    readonly ok: boolean;
    readonly value?: unknown;
    readonly error?: { readonly code: string; readonly message: string };
  }> {
    return this.request('writer', { localId, browserId, call });
  }

  clipPicture(
    url: string,
  ): Promise<
    | { readonly ok: true; readonly base64: string }
    | { readonly ok: false; readonly reason: string; readonly status?: number }
  > {
    return this.request('clip.picture', { url });
  }

  open(target: string): Promise<{ readonly opened: boolean }> {
    return this.request<{ readonly opened: boolean }>('open', { target });
  }

  analytics(call: Record<string, unknown>): Promise<unknown> {
    return this.request('analytics', { call });
  }
}
