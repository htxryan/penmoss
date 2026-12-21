/**
 * Mac native messaging backend client for the Penmoss browser extension (PEN-256 T3, A1909).
 *
 * Talks to `app.penmoss.mac` (`penmoss native-host`) over `runtime.connectNative`, correlates
 * request IDs, reassembles chunked >1 MiB responses via `@penmoss/core/extension/native`,
 * and reports clean disconnect errors so the extension can fail over to the owner's relay.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import { browserName } from '@penmoss/core/browser-label';
import { NATIVE_HOST_NAME } from '@penmoss/core/extension';
import {
  isNativeChunkFrame,
  NativeChunkAssembler,
  type NativeClipPictureResult,
  type NativeHostHello,
  type NativeHostRequest,
  type NativeOp,
} from '@penmoss/core/extension/native';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';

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

export type NativeHelloResult = NativeHostHello<GitNotebookInfo>;

interface PendingCall {
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const REQUEST_TIMEOUT_MS = 30_000;
const HELLO_TIMEOUT_MS = 4_000;

/** Writer label committed when syncing through Penmoss on this Mac (e.g. "Chrome on this Mac"). */
export function detectMacWriterLabel(userAgent = navigator.userAgent): string {
  return `${browserName(userAgent)} on this Mac`;
}

export class NativeBackendClient {
  private port: NativePort | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private readonly chunks = new NativeChunkAssembler();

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

    if (isNativeChunkFrame(msg)) {
      let body: Record<string, unknown> | null;
      try {
        body = this.chunks.push(msg);
      } catch (error) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (!body) return;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.resolve(body);
      return;
    }

    clearTimeout(entry.timer);
    this.pending.delete(id);
    this.chunks.delete(id);
    entry.resolve(msg);
  }

  private failAll(error: Error): void {
    this.chunks.clear();
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  disconnect(): void {
    const port = this.port;
    if (port) {
      bestEffort(() => {
        port.disconnect();
      });
      this.port = null;
    }
    this.failAll(new Error('Native host disconnected.'));
  }

  private request<T>(
    op: NativeOp,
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
        this.chunks.delete(id);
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
        const message: NativeHostRequest = { id, op, params };
        port.postMessage(message);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        this.chunks.delete(id);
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
  ): Promise<GitAnswer<unknown>> {
    return this.request('writer', { localId, browserId, call });
  }

  clipPicture(url: string): Promise<NativeClipPictureResult> {
    return this.request<NativeClipPictureResult>('clip.picture', { url });
  }

  open(target: string): Promise<{ readonly opened: boolean }> {
    return this.request<{ readonly opened: boolean }>('open', { target });
  }

  analytics(call: Record<string, unknown>): Promise<unknown> {
    return this.request('analytics', { call });
  }
}
