import { describe, expect, it, vi } from 'vitest';
import { createEmitter, createStore } from '../../src/store/observable';

describe('createStore', () => {
  it('reads, updates, skips equal values, and unsubscribes cleanly', () => {
    const store = createStore(1);
    const seen: number[] = [];
    const off = store.subscribe(() => seen.push(store.get()));

    expect(store.get()).toBe(1);
    store.set(1);
    expect(seen).toEqual([]);

    store.set(2);
    expect(store.get()).toBe(2);
    expect(seen).toEqual([2]);

    off();
    store.set(3);
    expect(store.get()).toBe(3);
    expect(seen).toEqual([2]);
  });

  it('uses a custom equality check and iterates safely when a listener unsubscribes itself', () => {
    const store = createStore({ n: 1 }, (a, b) => a.n === b.n);
    const calls: string[] = [];
    let offA: (() => void) | null = null;
    offA = store.subscribe(() => {
      calls.push('a');
      offA?.();
    });
    store.subscribe(() => calls.push('b'));

    store.set({ n: 1 });
    expect(calls).toEqual([]);

    store.set({ n: 2 });
    expect(calls).toEqual(['a', 'b']);

    store.set({ n: 3 });
    expect(calls).toEqual(['a', 'b', 'b']);
  });
});

describe('createEmitter', () => {
  it('delivers payloads, tracks size, and supports clear()', () => {
    const emitter = createEmitter<string>();
    const fn = vi.fn();
    expect(emitter.size).toBe(0);
    const off = emitter.subscribe(fn);
    expect(emitter.size).toBe(1);

    emitter.emit('hello');
    expect(fn).toHaveBeenCalledWith('hello');

    off();
    expect(emitter.size).toBe(0);
    emitter.emit('after-off');
    expect(fn).toHaveBeenCalledTimes(1);

    emitter.subscribe(fn);
    emitter.clear();
    expect(emitter.size).toBe(0);
    emitter.emit('after-clear');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
