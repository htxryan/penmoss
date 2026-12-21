import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldLease } from '../src/lease-keeper';
import { MeaningIndexer, RoundRobinQueue } from '../src/meaning-indexer';

function makeLease(initiallyHeld = true) {
  let active = initiallyHeld;
  let released = false;
  const lease: HeldLease = {
    held: () => Promise.resolve(active && !released),
    release: () => {
      released = true;
      active = false;
      return Promise.resolve();
    },
  };
  return {
    lease,
    lose: () => {
      active = false;
    },
    get released() {
      return released;
    },
  };
}

describe('MeaningIndexer (PEN-415, A1995)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('acquires the lease, runs slices until caught up, and reacts to lease loss/regain', async () => {
    let current = makeLease(true);
    let allowTake = true;
    const leaseChanges: boolean[] = [];
    let remaining = 2;
    let slices = 0;

    const indexer = new MeaningIndexer({
      takeLease: () => {
        if (!allowTake) return Promise.resolve(undefined);
        current = makeLease(true);
        return Promise.resolve(current.lease);
      },
      leaseRetryMs: 1_000,
      onLeaseChange: (held) => leaseChanges.push(held),
      onSlice: () => {
        slices += 1;
        remaining -= 1;
        return Promise.resolve(remaining > 0 ? 0 : null);
      },
    });

    await indexer.start();
    expect(indexer.held).toBe(true);
    expect(leaseChanges).toEqual([true]);

    // Two slices run back-to-back until remaining reaches 0.
    await vi.advanceTimersByTimeAsync(10);
    expect(slices).toBe(2);

    // Lease lost: next check notices and cancels any queued slice.
    allowTake = false;
    current.lose();
    indexer.schedule(100);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(indexer.held).toBe(false);
    expect(leaseChanges).toEqual([true, false]);
    expect(slices).toBe(2);

    // Lease becomes free again: retry reacquires and runs one slice.
    allowTake = true;
    remaining = 1;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(indexer.held).toBe(true);
    expect(leaseChanges).toEqual([true, false, true]);
    expect(slices).toBe(3);

    await indexer.stop();
    expect(current.released).toBe(true);
  });

  it('coalesces overlapping schedule() calls during an in-flight slice and runs once more', async () => {
    const l = makeLease(true);
    let releaseFirst!: () => void;
    let slices = 0;

    const indexer = new MeaningIndexer({
      takeLease: () => Promise.resolve(l.lease),
      onSlice: async () => {
        slices += 1;
        if (slices === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        return null;
      },
    });

    await indexer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(slices).toBe(1);

    // Multiple schedules arrive while slice 1 is running; earliest delay (0) wins.
    indexer.schedule(500);
    indexer.schedule(0);
    releaseFirst();
    await vi.advanceTimersByTimeAsync(0);
    expect(slices).toBe(2);

    await indexer.stop();
  });

  it('drains an in-flight slice before pause() and stop() resolve', async () => {
    const l = makeLease(true);
    let finishSlice!: () => void;
    let sliceFinished = false;
    let sawStopping = false;

    const indexer = new MeaningIndexer({
      takeLease: () => Promise.resolve(l.lease),
      onSlice: async (ctx) => {
        await new Promise<void>((resolve) => {
          finishSlice = resolve;
        });
        sawStopping = ctx.isStopping();
        sliceFinished = true;
        return 0;
      },
    });

    await indexer.start();
    await vi.advanceTimersByTimeAsync(0);

    let pauseResolved = false;
    const pausing = indexer.pause().then(() => {
      pauseResolved = true;
    });
    await Promise.resolve();
    expect(pauseResolved).toBe(false);

    finishSlice();
    await pausing;
    expect(pauseResolved).toBe(true);
    expect(sliceFinished).toBe(true);
    expect(sawStopping).toBe(true);

    // While paused, schedule() is ignored; resume(true) runs again and stop() drains cleanly.
    indexer.schedule(0);
    await vi.advanceTimersByTimeAsync(100);
    sliceFinished = false;
    indexer.resume(true);
    await vi.advanceTimersByTimeAsync(0);

    let stopResolved = false;
    const stopping = indexer.stop().then(() => {
      stopResolved = true;
    });
    await Promise.resolve();
    expect(stopResolved).toBe(false);
    finishSlice();
    await stopping;
    expect(stopResolved).toBe(true);
    expect(sliceFinished).toBe(true);
    expect(l.released).toBe(true);
  });

  it('reports slice errors and retries after errorRetryMs', async () => {
    const l = makeLease(true);
    const errors: unknown[] = [];
    let attempts = 0;

    const indexer = new MeaningIndexer({
      takeLease: () => Promise.resolve(l.lease),
      errorRetryMs: 5_000,
      onError: (err) => errors.push(err),
      onSlice: () => {
        attempts += 1;
        if (attempts === 1) return Promise.reject(new Error('boom'));
        return Promise.resolve(null);
      },
    });

    await indexer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    expect(errors).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);

    await indexer.stop();
  });
});

describe('RoundRobinQueue', () => {
  it('cycles fairly across waiting keys in order and wraps around', () => {
    const queue = new RoundRobinQueue<string>();
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    queue.add('a');
    queue.add('b');
    queue.add('c');

    const first = queue.next(items, (x) => x.id);
    expect(first?.id).toBe('a');
    queue.markServiced('a');

    const second = queue.next(items, (x) => x.id);
    expect(second?.id).toBe('b');
    queue.markServiced('b');
    queue.delete('b');

    const third = queue.next(items, (x) => x.id);
    expect(third?.id).toBe('c');
    queue.markServiced('c');

    // Wraps back to 'a', skipping removed 'b'.
    const fourth = queue.next(items, (x) => x.id);
    expect(fourth?.id).toBe('a');
  });
});
