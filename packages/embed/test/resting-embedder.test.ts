import { fakeEmbedder } from '@penmoss/core/search';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restingEmbedder, type AwakeModel } from '../src/resting-embedder';

const { model, dimensions, floor } = fakeEmbedder();
const INFO = { model, dimensions, floor };
const REST = { queryMs: 60_000, documentsMs: 15_000 };

/** Models that open after `opensMs`, counted, each of which can be made to go by itself. */
function models(opensMs = 0) {
  const crashes: Array<() => void> = [];
  let open = 0;
  const start = vi.fn(async (): Promise<AwakeModel> => {
    if (opensMs) await new Promise((resolve) => setTimeout(resolve, opensMs));
    open++;
    let go = () => {};
    const gone = new Promise<void>((resolve) => (go = resolve));
    const end = () => {
      open--;
      go();
    };
    crashes.push(end);
    return { embedder: fakeEmbedder({ delayMs: 100 }), gone, close: () => Promise.resolve(end()) };
  });
  return { start, crash: () => crashes.at(-1)!(), open: () => open };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const after = <T>(ms: number, value: Promise<T>) =>
  vi.advanceTimersByTimeAsync(ms).then(() => value);

describe('an embedder whose model rests (A2060)', () => {
  it('opens the model with the first text, not before', async () => {
    const { start, open } = models();
    const embedder = restingEmbedder(INFO, start, REST);
    expect(embedder).toMatchObject(INFO);
    expect(await embedder.embedDocuments([])).toEqual([]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(start).not.toHaveBeenCalled();
    const query = await after(100, embedder.embedQuery('bread'));
    expect(query).toEqual((await after(0, Promise.resolve(fakeEmbedder().embedQuery('bread'))))!);
    expect(open()).toBe(1);
  });

  it('closes it a while after a query, sooner after documents, and opens it again', async () => {
    const { start, open } = models();
    const embedder = restingEmbedder(INFO, start, REST);
    await after(100, embedder.embedDocuments(['one']));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(open()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(open()).toBe(0);
    await after(100, embedder.embedQuery('one'));
    // Documents after a query do not cut its minute short.
    await after(100, embedder.embedDocuments(['two']));
    await vi.advanceTimersByTimeAsync(59_800);
    expect(open()).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(open()).toBe(0);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('never closes under a request, however long it takes', async () => {
    const { start, open } = models();
    const embedder = restingEmbedder(INFO, start, { queryMs: 10, documentsMs: 10 });
    const first = embedder.embedQuery('one');
    await vi.advanceTimersByTimeAsync(60);
    const second = embedder.embedQuery('two');
    await after(90, first);
    expect(open()).toBe(1);
    await after(10, second);
    await vi.advanceTimersByTimeAsync(10);
    expect(open()).toBe(0);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('wakes ahead of a search, once, and rests when none comes', async () => {
    const { start, open } = models(3_000);
    const embedder = restingEmbedder(INFO, start, REST);
    embedder.wake();
    embedder.wake();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(open()).toBe(1);
    expect(start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(open()).toBe(0);
  });

  it('starts another after one goes by itself, or does not open', async () => {
    const { start, crash, open } = models();
    const embedder = restingEmbedder(INFO, start, REST);
    await after(100, embedder.embedQuery('one'));
    crash();
    await vi.advanceTimersByTimeAsync(0);
    await after(100, embedder.embedQuery('two'));
    expect(start).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    start.mockRejectedValueOnce(new Error('no memory'));
    await expect(embedder.embedQuery('three')).rejects.toThrow('no memory');
    await after(100, embedder.embedQuery('four'));
    expect(open()).toBe(1);
  });

  it('closed, it opens nothing more, and a model still opening is closed too', async () => {
    const { start, open } = models(3_000);
    const embedder = restingEmbedder(INFO, start, REST);
    embedder.wake();
    const closing = embedder.close();
    await after(3_000, closing);
    expect(open()).toBe(0);
    embedder.wake();
    await expect(embedder.embedQuery('one')).rejects.toThrow('closed');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(start).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
