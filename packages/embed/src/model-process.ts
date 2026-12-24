/**
 * The model in a process of its own (A2060, PEN-443), which ends when the model rests. Only that
 * gives its memory back: WebAssembly memory never shrinks, `InferenceSession.release` frees none of
 * it, and after a worker thread ends V8 may keep it for good (measured: 0.7 GB still held after the
 * thread that held it was terminated). It also keeps inference off the thread that answers agents
 * or the page. The host makes the process (Electron's `utilityProcess`, since a packaged app cannot
 * run as Node) and gives each side one end of a channel.
 */
import type { ModelManifest } from './manifest';
import { createOnnxEmbedder } from './onnx-embedder';
import {
  remoteEmbedder,
  serveEmbedder,
  type EmbedPort,
  type EmbedderInfo,
} from './remote-embedder';
import type { AwakeModel } from './resting-embedder';

/** One end of the channel between a model's process and the one that uses it. */
export interface ModelPort extends EmbedPort {
  /** The other end is gone: closed, or its process ended. */
  onClose(listener: () => void): void;
  /** Closes this end, which ends the model's process. */
  close(): void;
}

/** Starts a process that runs `serveModel`; its port. */
export type ModelHost = () => Promise<ModelPort>;

/** What the model's process opens: its first message. */
export interface ModelToOpen {
  readonly dir: string;
  readonly manifest: ModelManifest;
  readonly threads: number;
}

type ModelHello = { readonly ready: EmbedderInfo } | { readonly failed: string };

const isHello = (message: unknown): message is ModelHello =>
  typeof message === 'object' && message !== null && ('ready' in message || 'failed' in message);

const isToOpen = (message: unknown): message is { readonly open: ModelToOpen } =>
  typeof message === 'object' && message !== null && 'open' in message;

/** The model process's end: opens the model it is told to, then serves `EmbedRequest`s. */
export function serveModel(port: EmbedPort, options: { readonly wasmPaths?: string } = {}): void {
  port.on('message', (message) => {
    if (!isToOpen(message)) return;
    createOnnxEmbedder({ ...message.open, ...options }).then(
      (embedder) => {
        serveEmbedder(port, embedder);
        const { model, dimensions, floor } = embedder;
        port.postMessage({ ready: { model, dimensions, floor } } satisfies ModelHello);
      },
      (error: unknown) =>
        port.postMessage({
          failed: error instanceof Error ? error.message : String(error),
        } satisfies ModelHello),
    );
  });
}

/** Starts the model in a process of `host`'s; rejects when it does not open. */
export async function startModel(host: ModelHost, model: ModelToOpen): Promise<AwakeModel> {
  const port = await host();
  const gone = new Promise<void>((resolve) => port.onClose(resolve));
  const hello = await new Promise<ModelHello>((resolve) => {
    port.on('message', (message) => {
      if (isHello(message)) resolve(message);
    });
    // A process that ends before it answers must not leave every caller waiting.
    void gone.then(() => resolve({ failed: 'its process ended before it opened.' }));
    port.postMessage({ open: model });
  });
  if ('failed' in hello) {
    port.close();
    throw new Error(`The model did not open: ${hello.failed}`);
  }
  const embedder = remoteEmbedder(port, hello.ready);
  const stopped = () => embedder.failAll('The embedding model stopped.');
  void gone.then(stopped);
  return {
    embedder,
    gone,
    close: () => {
      port.close();
      stopped();
      return Promise.resolve();
    },
  };
}
