/**
 * The window's search (every notebook's index on this device, T50) for views beside the search
 * overlay: the graph's Filter field and colour groups find their notes with it (PEN-379), so
 * they read the same index rather than building another.
 */
import { useSyncExternalStore } from 'react';
import type { Searcher } from './sources';

let current: Searcher | null = null;
const listeners = new Set<() => void>();

/** Offers `search` to the window's views until the returned function is called. */
export function shareSearch(search: Searcher): () => void {
  current = search;
  for (const listener of listeners) listener();
  return () => {
    if (current !== search) return;
    current = null;
    for (const listener of listeners) listener();
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => current;

/** The window's search, or null before the app has started it. */
export function useSharedSearch(): Searcher | null {
  return useSyncExternalStore(subscribe, read, read);
}
