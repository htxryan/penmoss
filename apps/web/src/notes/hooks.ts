import { useContext, useSyncExternalStore } from 'react';
import { SourceContext } from '../sources';
import type { NoteListEntry } from './list';
import type { AppSyncState } from './service-types';
import type { Notes } from './service';

export function useNotes(): Notes {
  const notes = useContext(SourceContext)?.notes ?? null;
  if (!notes) throw new Error('useNotes outside SourceScope');
  return notes;
}

export function useNoteList(): NoteListEntry[] {
  const notes = useNotes();
  return useSyncExternalStore(notes.subscribe, notes.list, notes.list);
}

export function useSyncState(): AppSyncState {
  const notes = useNotes();
  return useSyncExternalStore(notes.subscribeSync, notes.syncState, notes.syncState);
}
