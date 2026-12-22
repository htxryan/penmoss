/**
 * The window's search (every notebook's index on this device, T50) for views beside the search
 * overlay: the graph's Filter field and colour groups find their notes with it (PEN-379), so
 * they read the same index rather than building another.
 */
import { useSyncExternalStore } from 'react';
import type { Searcher } from './sources';
import { createEmitter } from '../store';

let current: Searcher | null = null;
const listeners = createEmitter();

/** Offers `search` to the window's views until the returned function is called. */
export function shareSearch(search: Searcher): () => void {
  current = search;
  listeners.emit();
  return () => {
    if (current !== search) return;
    current = null;
    listeners.emit();
  };
}

const subscribe = (listener: () => void) => {
  return listeners.subscribe(listener);
};
const read = () => current;

/** The window's search, or null before the app has started it. */
export function useSharedSearch(): Searcher | null {
  return useSyncExternalStore(subscribe, read, read);
}
