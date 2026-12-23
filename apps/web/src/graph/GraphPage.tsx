/**
 * The graph page (T17, `/graph`, `?note=<id>&local=1` for a local graph).
 * Loaded lazily (App.tsx), with d3-force and its styles, so the shell never
 * pays for it.
 */
import { GraphView } from '@penmoss/ui/graph/GraphView';
import { useDeferredValue, useMemo, useState } from 'react';
import { displayTitle, useDeferredNoteList, useNotes } from '../notes';
import { hasTabs, navigate, notePath, openPath } from '../router';
import { useWorkspaceState } from '../workspace';
import { useSource } from '../sources';
import { GraphInputCache } from './data';
import { useGraphMatches, useGraphSettings } from './settings';
import { graphPath } from './path';
import '@penmoss/ui/app/graph/graph.css';
import { addressOf } from '../address';

export interface GraphPageProps {
  readonly note: string | null;
  readonly local: boolean;
}

export function GraphPage({ note, local }: GraphPageProps) {
  const notes = useNotes();
  // The list changes whenever a note's title or content does; links are read with it.
  const list = useDeferredNoteList();
  const snapshot = useDeferredValue(useWorkspaceState().snapshot);
  const [cache] = useState(() => new GraphInputCache());
  const input = useMemo(
    () =>
      cache.get(notes.localLinks(), {
        folders: snapshot.folders,
        registry: snapshot.notes,
        rootSortMode: snapshot.rootSortMode,
      }),
    // `list` stands for the note store's state, which localLinks reads. The cache keeps the
    // same input (so no new layout) unless notes, titles, links or groups changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, list, snapshot, cache],
  );
  // Filters and colour groups, the notebook's own, as every device shows them (PEN-379).
  const source = useSource();
  const sourceId = source?.id ?? '';
  const [settings, setSettings] = useGraphSettings(source);
  const matches = useGraphMatches(settings, sourceId, list);
  const known = note !== null && input.notes.some((entry) => entry.id === note);
  const title = known ? displayTitle(list.find((entry) => entry.id === note)?.title ?? '') : null;

  return (
    <div className="graph-page">
      <h2 className="sr-only">Graph</h2>
      <GraphView
        notes={input.notes}
        groups={input.groups}
        note={known ? note : null}
        noteTitle={title}
        local={local && known}
        settings={settings}
        onSettingsChange={setSettings}
        matches={matches}
        onLocalChange={(next) => navigate(graphPath(note, next), { replace: true })}
        onOpen={(id, newTab) => {
          // ⌘-click: a tab behind this one in the main window (PEN-140), else the browser's.
          if (newTab && hasTabs()) openPath(notePath(id), 'background');
          else if (newTab) window.open(addressOf(notePath(id)), '_blank', 'noopener');
          else navigate(notePath(id));
        }}
      />
    </div>
  );
}
