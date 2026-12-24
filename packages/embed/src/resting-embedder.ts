/**
 * An `Embedder` whose model is there only while it is used (A2060, PEN-443). The model takes about
 * 0.6 GB for as long as it is open, and every process that searches by meaning (the app's service,
 * each agent's `penmoss mcp`) kept one open from its start. Here the first text to embed starts it,
 * and once nothing has asked for a while it is closed. Its name, dimensions and floor come from the
 * manifest, so nothing else needs it open.
 */
import type { Embedder } from '@penmoss/core/search';
import { bestEffort } from '@penmoss/core/best-effort';
import type { EmbedderInfo } from './remote-embedder';

/** A model that is open. */
export interface AwakeModel {
  readonly embedder: Embedder;
  close(): Promise<void>;
  /** Settles once it has gone, closed or by itself (a crash): the next text starts another. */
  readonly gone: Promise<void>;
}

export interface RestingEmbedder extends Embedder {
  /** Someone is about to search: starts the model now, so their query need not wait for it. */
  wake(): void;
  close(): Promise<void>;
}

export interface RestAfter {
  /** After a query, or `wake`: more searches usually follow (ms). */
  readonly queryMs: number;
  /** After documents: indexing an edit, with nobody waiting (ms). */
  readonly documentsMs: number;
}

export const REST_AFTER: RestAfter = { queryMs: 60_000, documentsMs: 15_000 };

export function restingEmbedder(
  info: EmbedderInfo,
  start: () => Promise<AwakeModel>,
  restAfter: RestAfter = REST_AFTER,
): RestingEmbedder {
  let model: Promise<AwakeModel> | null = null;
  let using = 0;
  /** The model stays open until then, whatever was asked last (epoch ms). */
  let keepUntil = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const rest = async () => {
    cancel();
    const resting = model;
    model = null;
    if (resting) await bestEffort(resting.then((awake) => awake.close()));
  };
  const awake = (): Promise<AwakeModel> => {
    if (closed) return Promise.reject(new Error('Semantic Search was closed.'));
    if (model) return model;
    const starting = start();
    model = starting;
    const forget = () => {
      if (model !== starting) return;
      cancel();
      model = null;
    };
    void starting.then((opened) => opened.gone.then(forget, forget), forget);
    return starting;
  };
  const use = async <T>(keepMs: number, run: (embedder: Embedder) => Promise<T>): Promise<T> => {
    using++;
    cancel();
    try {
      return await run((await awake()).embedder);
    } finally {
      using--;
      keepUntil = Math.max(keepUntil, Date.now() + keepMs);
      if (using === 0 && model) {
        cancel();
        timer = setTimeout(() => void rest(), Math.max(0, keepUntil - Date.now()));
        timer.unref?.();
      }
    }
  };

  return {
    ...info,
    embedQuery: (text) => use(restAfter.queryMs, (embedder) => embedder.embedQuery(text)),
    embedDocuments: (texts) =>
      texts.length === 0
        ? Promise.resolve([])
        : use(restAfter.documentsMs, (embedder) => embedder.embedDocuments(texts)),
    wake: () => {
      if (!closed) void bestEffort(use(restAfter.queryMs, () => Promise.resolve()));
    },
    close: () => {
      closed = true;
      return rest();
    },
  };
}
