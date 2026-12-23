import { useContext, useDeferredValue, useRef, useSyncExternalStore } from 'react';
import { SourceContext } from '../sources';
import type { NoteListEntry } from './list';
import type { AppSyncState } from './service-types';
import type { Notes } from './service';

const EMPTY_COLLISIONS: readonly NoteListEntry[] = [];

export function useNotes(): Notes {
  const notes = useContext(SourceContext)?.notes ?? null;
  if (!notes) throw new Error('useNotes outside SourceScope');
  return notes;
}

export function useNoteList(): NoteListEntry[] {
  const notes = useNotes();
  return useSyncExternalStore(notes.subscribe, notes.list, notes.list);
}

/**
 * The note list for what goes through all of it to show something beside what was just done (a
 * base's rows, the Tags pane, Backlinks, the graph): it follows in a render of its own, so in a
 * big notebook a key, a new note or an opened screen is not held up by them, and changes that come
 * together are worked out once.
 */
export function useDeferredNoteList(): NoteListEntry[] {
  return useDeferredValue(useNoteList());
}

/**
 * One note's list entry, referentially stable across edits to other notes (PEN-408): components
 * showing a single note subscribe here instead of `useNoteList()`.
 */
export function useNoteEntry(id: string): NoteListEntry | undefined {
  const notes = useNotes();
  return useSyncExternalStore(
    notes.subscribe,
    () => notes.entry(id),
    () => notes.entry(id),
  );
}

/**
 * Other live notes sharing `noteKey` with `id`, returning a referentially stable array unless the
 * colliding set or any colliding note's title changes (PEN-408).
 */
export function useKeyCollisions(id: string, noteKey: string | null): readonly NoteListEntry[] {
  const notes = useNotes();
  const prev = useRef<readonly NoteListEntry[]>(EMPTY_COLLISIONS);
  const snapshot = (): readonly NoteListEntry[] => {
    if (!noteKey) {
      prev.current = EMPTY_COLLISIONS;
      return EMPTY_COLLISIONS;
    }
    const next = notes.list().filter((other) => other.id !== id && other.key === noteKey);
    if (next.length === 0) {
      prev.current = EMPTY_COLLISIONS;
      return EMPTY_COLLISIONS;
    }
    const was = prev.current;
    if (
      was.length === next.length &&
      was.every((entry, idx) => entry.id === next[idx]!.id && entry.title === next[idx]!.title)
    ) {
      return was;
    }
    prev.current = next;
    return next;
  };
  return useSyncExternalStore(notes.subscribe, snapshot, snapshot);
}

export function useSyncState(): AppSyncState {
  const notes = useNotes();
  return useSyncExternalStore(notes.subscribeSync, notes.syncState, notes.syncState);
}
