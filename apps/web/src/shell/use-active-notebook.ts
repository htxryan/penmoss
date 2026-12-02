import { useState } from 'react';
import { useNoteSource, useSourcesState } from '../sources/hooks';
import type { SidebarNotebooks } from './SidebarBody';

/**
 * The git notebooks side by side (T50, A862): the section last used, the open note's (`noteId`),
 * or the Journal notebook's leads; it takes new notes, in `targetFolder`, and answers the tree
 * commands. A note opened from elsewhere (Quick Open, a link) in another notebook leads instead.
 */
export function useActiveNotebook(
  noteId: string | null,
): SidebarNotebooks & { readonly targetFolder: string | null } {
  // Where new notes and folders go: the folder last chosen in the sidebar (null: top level).
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const sourcesState = useSourcesState();
  // A section per notebook, even alone (A828): its name and sync state.
  const shown = sourcesState.all;
  const [current, setCurrent] = useState<string | null>(null);
  const openNoteSource = useNoteSource(noteId ?? '');
  const openNoteSourceId = openNoteSource?.id ?? null;
  const [seenNoteSource, setSeenNoteSource] = useState(openNoteSourceId);
  if (seenNoteSource !== openNoteSourceId) {
    setSeenNoteSource(openNoteSourceId);
    if (openNoteSourceId !== null && current !== null && current !== openNoteSourceId) {
      setCurrent(null);
    }
  }
  const active =
    shown.find((source) => source.id === current) ??
    (noteId !== null ? openNoteSource : null) ??
    sourcesState.journal;
  return {
    shown,
    active,
    current,
    currentFolder,
    targetFolder: active.id !== current ? null : currentFolder,
    onCurrentFolderChange: (sourceId, folderId) => {
      setCurrent(sourceId);
      setCurrentFolder(folderId);
    },
    onActivate: (sourceId) => {
      if (current === sourceId) return;
      setCurrent(sourceId);
      setCurrentFolder(null);
    },
  };
}
