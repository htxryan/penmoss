/**
 * One search across every notebook this window shows (T50, A826): each notebook's own search
 * service and index on this device, kept for the window's life (T22), and in the Mac app its
 * meaning too (T77).
 */
import { useEffect, useMemo, useState } from 'react';
import { desktop } from '@penmoss/host-api';
import { RESERVED_KEYS } from '../notes';
import { type GitSource, type SourcesState, useSourcesRegistry } from '../sources';
import { NotebookMeaning } from './meaning';
import { SearchService } from './service';
import { shareSearch } from './shared';
import { SourceSearches, SourcesSearch } from './sources';

export function useSourcesSearch(sourcesState: SourcesState): SourcesSearch {
  const registry = useSourcesRegistry();
  // One search service per source for the window's life (a stable map, not render state): each
  // index outlives the overlay (T22).
  const [gitSearches] = useState(
    () =>
      new SourceSearches((source: GitSource) => {
        const sourceNotes = source.notes;
        // In the Mac app, meaning too (T77): the main window feeds the embedding service.
        const bridge = desktop()?.meaning;
        const service = new SearchService({
          store: () => sourceNotes.openLocal(),
          list: () => sourceNotes.list(),
          workspace: () => source.workspace.getState().snapshot,
          reserved: RESERVED_KEYS,
          ...(bridge
            ? {
                meaning: new NotebookMeaning(source.id, bridge, {
                  feed: desktop()?.window === 'main',
                  yieldToPage: () => new Promise((resolve) => setTimeout(resolve, 0)),
                }),
              }
            : {}),
        });
        sourceNotes.lendTexts(() => service.texts());
        return service;
      }),
  );
  const search = useMemo(
    () =>
      new SourcesSearch(() =>
        sourcesState.all.map((source) => ({
          id: source.id,
          name: source.name,
          service: gitSearches.get(source),
        })),
      ),
    [sourcesState, gitSearches],
  );
  // The graph's searches use it too (PEN-379).
  useEffect(() => shareSearch(search), [search]);
  // A removed notebook's search closes, and with it its meaning (A1373). Going, this view lets
  // go of every search, and meaning forgets those whose notebook is gone by then: removing the
  // last notebook unmounts this before it sees the list empty.
  useEffect(() => {
    gitSearches.retain(new Set(sourcesState.all.map((source) => source.id)));
  }, [sourcesState, gitSearches]);
  useEffect(
    () => () => gitSearches.release(new Set(registry.getState().all.map((source) => source.id))),
    [gitSearches, registry],
  );
  // Every notebook's search starts soon after the window does, not at the first search: a big
  // notebook's index takes seconds to read, and in the Mac app the embedding service is fed its
  // notes from launch (T77).
  useEffect(() => {
    if (desktop()?.window !== 'main') return;
    const timer = setTimeout(() => {
      search.refresh().catch((error: unknown) => {
        console.warn('[search] could not read this device’s notes', error);
      });
    }, 3_000);
    return () => clearTimeout(timer);
  }, [search]);
  return search;
}
