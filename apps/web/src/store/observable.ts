/**
 * Minimal reactive primitives shared across the web app (`createStore`, `createEmitter`).
 * Kept in `store/` (zero app imports, A1971) so every feature module can use them without cycles.
 */

export interface Store<T> {
  readonly get: () => T;
  readonly set: (next: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/** A single-value reactive store compatible with React's `useSyncExternalStore`. */
export function createStore<T>(initial: T, equal: (a: T, b: T) => boolean = Object.is): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (equal(value, next)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export interface Emitter<T = void> {
  readonly emit: (payload: T) => void;
  readonly subscribe: (listener: (payload: T) => void) => () => void;
  readonly clear: () => void;
  readonly size: number;
}

/** A listener set with snapshot-safe iteration and unsubscribe cleanup. */
export function createEmitter<T = void>(): Emitter<T> {
  const listeners = new Set<(payload: T) => void>();
  return {
    emit: (payload) => {
      for (const listener of [...listeners]) listener(payload);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear: () => {
      listeners.clear();
    },
    get size() {
      return listeners.size;
    },
  };
}
